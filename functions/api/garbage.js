// 垃圾車（雙北清運點 + 新北即時車輛）——2026-12-21 使用者核准，地圖圖層＋
// LINE 查詢共用這一支。照「DB 先行」：清運點全量（約 3 萬筆）同步進
// rail_snapshots（key 'garbage:points'，24h TTL），端點只讀快照再篩；
// 即時車輛快照 60 秒（key 'garbage:live'）。上游都是免金鑰開放資料：
//   台北市 data.taipei「垃圾清運路線」CSV（班表式，無即時 GPS）
//   新北市 data.ntpc.gov.tw「垃圾車清運路線」JSON（每日更新）
//   新北市 data.ntpc.gov.tw「垃圾清運車輛所在位置」JSON（每 2 分鐘）
//
// 端點（GET /api/garbage）：
//   ?mode=points&bbox=lng0,lat0,lng1,lat1  視窗內清運點（上限 1200，附 total）
//   ?mode=live                             新北出勤中車輛
//   ?mode=nearest&lat=&lng=&limit=3        最近清運點＋今天/下一班（LINE 用）
//
// 清運點正規化欄位：{c:'T'|'N', d 行政區, v 里, n 地點, la, lo, r 路線,
//   t 到達 'HH:MM', t2 離開（僅台北）, g/rc/fs 星期遮罩（bit0=週一…bit6=週日，
//   g 垃圾、rc 回收、fs 廚餘；台北只有 g，rc/fs=0 表示無資料不要亂 claim）}

import { getRailSnapshot } from "../_lib/rail-db.js";

const NTPC_ROUTES =
  "https://data.ntpc.gov.tw/api/datasets/EDC3AD26-8AE7-4916-A00B-BC6048D19BF8/json";
const NTPC_LIVE =
  "https://data.ntpc.gov.tw/api/datasets/28AB4122-60E1-4065-98E5-ABCCB69AACA6/json";
const TPE_CSV =
  "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=a6e90031-7ec4-4089-afb5-361a4efe7202";

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const DAY_LABEL = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
// 台北固定停收週三、週日（CSV 無星期欄，照環保局行之有年的班表）
const TPE_GARBAGE_MASK = (1 << 0) | (1 << 1) | (1 << 3) | (1 << 4) | (1 << 5);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function fetchUp(url, asText) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "user-agent": "donttalk-garbage-sync/1.0" },
    });
    if (!res.ok) throw new Error("upstream " + res.status);
    return asText ? await res.text() : await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function maskOf(row, prefix) {
  let m = 0;
  for (let i = 0; i < 7; i++) if (row[prefix + DAYS[i]] === "Y") m |= 1 << i;
  return m;
}

function normTime(s) {
  const m = String(s || "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return m[1].padStart(2, "0") + ":" + m[2];
}

function inTaipeiArea(la, lo) {
  return la > 21.9 && la < 25.4 && lo > 119.9 && lo < 122.1;
}

async function buildPoints() {
  const pts = [];
  // 新北全量約 26.6k = 3 頁；平行抓 4 頁（第 4 頁回空陣列），不要循序等。
  const [ntpcPages, tpeText] = await Promise.all([
    Promise.all([0, 1, 2, 3].map((page) =>
      fetchUp(NTPC_ROUTES + "?page=" + page + "&size=10000").catch(() => []))),
    fetchUp(TPE_CSV, true),
  ]);
  for (const rows of ntpcPages) {
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      const la = parseFloat(r.latitude);
      const lo = parseFloat(r.longitude);
      const t = normTime(r.time);
      if (!Number.isFinite(la) || !Number.isFinite(lo) || !t || !inTaipeiArea(la, lo)) continue;
      pts.push({
        c: "N", d: r.city || "", v: r.village || "", n: r.name || "",
        la: Math.round(la * 1e5) / 1e5, lo: Math.round(lo * 1e5) / 1e5,
        r: r.linename || "", t,
        g: maskOf(r, "garbage"), rc: maskOf(r, "recycling"), fs: maskOf(r, "foodscraps"),
      });
    }
  }
  // 台北：CSV（欄位：行政區、里別、分隊、局編、車號、路線、車次、抵達、離開、地點、經度、緯度）
  const text = tpeText.replace(/^\ufeff/, "");
  const rows = parseCsv(text);
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.length < 12) continue;
    const la = parseFloat(r[11]);
    const lo = parseFloat(r[10]);
    const t = normTime(String(r[7]).padStart(4, "0").replace(/^(\d{2})(\d{2})$/, "$1:$2"));
    const t2 = normTime(String(r[8]).padStart(4, "0").replace(/^(\d{2})(\d{2})$/, "$1:$2"));
    if (!Number.isFinite(la) || !Number.isFinite(lo) || !t || !inTaipeiArea(la, lo)) continue;
    pts.push({
      c: "T", d: r[0] || "", v: r[1] || "", n: r[9] || "",
      la: Math.round(la * 1e5) / 1e5, lo: Math.round(lo * 1e5) / 1e5,
      r: ((r[5] || "") + " " + (r[6] || "")).trim(), t, t2,
      g: TPE_GARBAGE_MASK, rc: 0, fs: 0,
    });
  }
  if (pts.length < 1000) throw new Error("points too few: " + pts.length);
  return { points: pts, builtAt: Date.now() };
}

/* 極小 CSV 解析（支援引號與引號內逗號/換行）。 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ",") {
      row.push(cur); cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      rows.push(row); row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

async function buildLive() {
  const trucks = [];
  for (let page = 0; page < 4; page++) {
    const rows = await fetchUp(NTPC_LIVE + "?page=" + page + "&size=1000");
    if (!Array.isArray(rows) || !rows.length) break;
    for (const r of rows) {
      const la = parseFloat(r.latitude);
      const lo = parseFloat(r.longitude);
      if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
      trucks.push({
        car: r.car || "", line: r.lineid || "", loc: r.location || "",
        city: r.cityname || "", la, lo, time: r.time || "",
      });
    }
    if (rows.length < 1000) break;
  }
  return { trucks, at: Date.now() };
}

/* 台北時間的星期（週一=0）與當日分鐘數。 */
function taipeiNow() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei", weekday: "short",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  const wd = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[get("weekday")];
  return { wd, minutes: parseInt(get("hour"), 10) * 60 + parseInt(get("minute"), 10) };
}

function timeToMin(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/* 一個清運點在「現在」看的資訊：今天收不收、下一班何時。 */
function pointStatus(p, now) {
  const gToday = Boolean(p.g & (1 << now.wd));
  const rcToday = p.rc ? Boolean(p.rc & (1 << now.wd)) : null;
  const fsToday = p.fs ? Boolean(p.fs & (1 << now.wd)) : null;
  const tm = timeToMin(p.t);
  let next = null;
  if (gToday && tm >= now.minutes) {
    next = { label: "今天", time: p.t, inMin: tm - now.minutes };
  } else {
    for (let d = 1; d <= 7; d++) {
      const w = (now.wd + d) % 7;
      if (p.g & (1 << w)) {
        next = { label: d === 1 ? "明天" : DAY_LABEL[w], time: p.t, inMin: null };
        break;
      }
    }
  }
  return { gToday, rcToday, fsToday, next };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode") || "points";
  try {
    if (mode === "live") {
      const snap = await getRailSnapshot(env, context, "garbage:live", 60, buildLive, { optional: true });
      if (!snap.data) return json({ ok: false, error: "live unavailable" }, 503);
      return json({ ok: true, at: snap.data.at, trucks: snap.data.trucks });
    }
    const snap = await getRailSnapshot(env, context, "garbage:points", 86400, buildPoints);
    const all = snap.data.points;
    if (mode === "points") {
      const bbox = (url.searchParams.get("bbox") || "").split(",").map(Number);
      if (bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) {
        return json({ ok: false, error: "bbox required" }, 400);
      }
      const [w, s, e, n] = bbox;
      const inside = all.filter((p) => p.lo >= w && p.lo <= e && p.la >= s && p.la <= n);
      return json({ ok: true, total: inside.length, points: inside.slice(0, 1200) });
    }
    if (mode === "nearest") {
      const lat = parseFloat(url.searchParams.get("lat"));
      const lng = parseFloat(url.searchParams.get("lng"));
      const limit = Math.min(5, Math.max(1, parseInt(url.searchParams.get("limit") || "3", 10) || 3));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return json({ ok: false, error: "lat/lng required" }, 400);
      }
      const now = taipeiNow();
      const scored = [];
      for (const p of all) {
        const dLa = (p.la - lat) * 111320;
        const dLo = (p.lo - lng) * 111320 * Math.cos((lat * Math.PI) / 180);
        const dist = Math.round(Math.hypot(dLa, dLo));
        if (dist <= 3000) scored.push({ p, dist });
      }
      scored.sort((a, b) => a.dist - b.dist);
      const results = scored.slice(0, limit).map(({ p, dist }) => ({
        name: p.n, district: p.d, village: p.v, route: p.r, time: p.t,
        timeLeave: p.t2 || null, city: p.c === "T" ? "臺北市" : "新北市",
        dist, ...pointStatus(p, now),
      }));
      return json({ ok: true, results });
    }
    return json({ ok: false, error: "unknown mode" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 503);
  }
}
