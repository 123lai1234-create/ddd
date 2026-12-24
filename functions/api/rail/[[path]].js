// 台鐵／北捷／公車即時地圖 API（首頁不說樂園・台灣鐵道地圖）
//
// GET /api/rail/network 車站清單 + 路線折線（Station + StationOfLine）
// GET /api/rail/trains 依當日時刻表推算的列車目前位置（＋TrainLiveBoard 誤點）
// GET /api/rail/station?id=xxx 某站接下來的班次
// GET /api/rail/metro/network 全台捷運路網（北捷/桃捷/新北/台中/高雄＋輕軌）（Station + StationOfLine + Line）
// GET /api/rail/metro/board 全台捷運即時看板彙總（各站最近班次 + 推估行駛列車）
// GET /api/rail/metro/station?id=<站名或站碼> 某站班次（無即時資料退首末班）
// GET /api/rail/bus/positions 雙北公車即時位置（A1 + A2 最近站牌 join）
// GET /api/rail/bus/positions?city=<TDX City> 單一縣市公車即時位置
//   （2026-12-24 全台擴張：逐市獨立快照 bus:positions:<City>，城市代碼
//   照 TDX CityBus 枚舉共 22 市；不帶 city 時雙北合併行為完全不變）
//
//
// 使用者下令：所有 API 資料先進後端資料庫，前端再從資料庫取，不再每次
// 即時轉打上游。本檔的端點一律只讀 Neon 的 rail_snapshots（見
// functions/_lib/rail-db.js）；TDX 同步由 getRailSnapshot 的
// stale-while-revalidate 觸發：過期先供舊資料、背景刷新寫回 DB，
// 同步失敗有退避（TDX 429 窗口期只會讓資料舊一點，不會缺線缺班次）。
// 金鑰只放 server 端環境變數 TDX_CLIENT_ID / TDX_CLIENT_SECRET。
// 缺金鑰 → 503，前端顯示文字備援。DATABASE_URL 未設定時
// getRailSnapshot 會降級直打（緊急路徑），正常情況一律走 DB。

import { getRailSnapshot, readRailSnapshotMeta } from "../../_lib/rail-db.js";
import { METRO_NETWORK_BAKED } from "../../_lib/metro-network-baked.js";

const TDX_BASE = "https://tdx.transportdata.tw/api/basic";
const TOKEN_URL =
  "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";

/* 各資料集的新鮮期（秒）：靜態長、即時短。 */
const SNAPSHOT_TTL = {
  "tra:network": 86400,
  "tra:timetable": 21600, // 當日時刻表一天才換一次：拉長到 6 小時，一次同步成功就穩一整天，也躲 TDX 對這個重資料集的嚴格限流
  "tra:liveboard": 45,
  "metro:network": 86400,
  "metro:network2": 86400,
  "metro:network3": 86400,
  // 全台擴張（2026-12-22）：站碼/線碼改營運者命名空間（KRTC:R 等），
  // payload 形狀與舊快照不相容 → 換新快照鍵，舊鍵留著不讀。
  "metro:network5": 86400,
  "metro:board2": 30,
  "metro:firstlast2": 86400,
  "bus:positions": 25,
};

let tokenCache = { token: null, exp: 0 };

function json(data, status, cacheControl) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}

function notConfigured() {
  return json(
    {
      ok: false,
      error: "tdx_not_configured",
      message: "鐵道資料尚未完成設定（TDX 金鑰未注入），請稍後再試。",
    },
    503,
    "no-store",
  );
}

async function getToken(env) {
  const now = Date.now();
  if (tokenCache.token && tokenCache.exp > now + 30000) return tokenCache.token;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: env.TDX_CLIENT_ID,
    client_secret: env.TDX_CLIENT_SECRET,
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error("tdx token " + res.status);
  const data = await res.json();
  tokenCache = {
    token: data.access_token,
    exp: now + (Number(data.expires_in) || 3600) * 1000,
  };
  return tokenCache.token;
}

async function tdxGet(env, path) {
  const token = await getToken(env);
  const res = await fetch(TDX_BASE + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
  });
  if (!res.ok) throw new Error("tdx " + path + " " + res.status);
  return res.json();
}

/* 同步 loader 內層再墊一層 Cache API：同一 isolate 短時間內的重複同步
（冷啟動並發、退避重試）先吃邊緣快取，少打 TDX 額度。 */
async function cachedJson(key, ttlSeconds, loader) {
  const cacheKey = new Request("https://rail.internal/" + key);
  let cache = null;
  try {
    cache = typeof caches !== "undefined" ? caches.default : null;
  } catch {
    cache = null;
  }
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit.json();
  }
  const data = await loader();
  if (cache) {
    const stored = new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "max-age=" + ttlSeconds,
      },
    });
    await cache.put(cacheKey, stored.clone()).catch(() => {});
  }
  return data;
}

function nameZh(obj, fallback) {
  return (obj && (obj.Zh_tw || obj.En)) || fallback || "";
}

function timeToMin(t) {
  if (!t) return null;
  const [h, m] = String(t)
    .split(":")
    .map((x) => parseInt(x, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function taipeiNowMin() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  let h = 0;
  let m = 0;
  for (const p of parts) {
    if (p.type === "hour") h = parseInt(p.value, 10) % 24;
    if (p.type === "minute") m = parseInt(p.value, 10);
  }
  return h * 60 + m;
}

/* ════════════════ 台鐵：同步 loaders ════════════════ */

async function getTraStationsRaw(env) {
  return cachedJson("tdx/stations", 86400, () =>
    tdxGet(env, "/v2/Rail/TRA/Station?$format=JSON"),
  );
}

/* tra:network payload：{ stations: [{id,name,lng,lat}], lines: [{id,name,stations,path}]} */
async function loadTraNetwork(env) {
  const [stationRows, lineRows] = await Promise.all([
    getTraStationsRaw(env),
    cachedJson("tdx/station-of-line", 86400, () =>
      tdxGet(env, "/v2/Rail/TRA/StationOfLine?$format=JSON"),
    ),
  ]);
  const stationMap = new Map();
  for (const s of stationRows || []) {
    const pos = s.StationPosition || {};
    if (pos.PositionLon == null || pos.PositionLat == null) continue;
    stationMap.set(String(s.StationID), {
      id: String(s.StationID),
      name: nameZh(s.StationName, String(s.StationID)),
      lng: pos.PositionLon,
      lat: pos.PositionLat,
    });
  }
  const linesById = new Map();
  for (const row of lineRows || []) {
    const lineId = String(row.LineID || "");
    if (!lineId) continue;
    // 同一條線有 0/1 兩個方向的 StationOfLine，只取第一筆方向建折線。
    if (linesById.has(lineId) && row.Direction !== 0) continue;
    const stops = (row.Stations || [])
      .slice()
      .sort((a, b) => (a.Sequence || 0) - (b.Sequence || 0));
    const path = [];
    const ids = [];
    for (const st of stops) {
      const s = stationMap.get(String(st.StationID));
      if (!s) continue;
      ids.push(s.id);
      path.push([s.lng, s.lat]);
    }
    if (path.length >= 2) {
      linesById.set(lineId, {
        id: lineId,
        name: nameZh(row.LineName, lineId),
        stations: ids,
        path,
      });
    }
  }
  return { stations: [...stationMap.values()], lines: [...linesById.values()] };
}

/* tra:timetable payload：{ trains: [{no,type,from,to,stops:[{id,arr,dep,depText}]}]}
arr/dep 是分鐘數（可 >=1440，跨夜車），depText 是原始 HH:MM 供車站班次顯示。 */

/* ── 台鐵 ODS 備援（免金鑰、無額度）：data.gov.tw 上台鐵官方每日時刻表 JSON ──
   TDX 兩個時刻表資料集都被限流時用它組今天的班表。ODS 檔案結構：
   { TrainInfos: [{ Train, CarClass, LineDir, TimeInfos: [{Station, Order,
   ARRTime, DEPTime}] }] }，清單頁列出各日期檔案（提前約 60 天放檔）。
   車種名照台鐵 ODS 開發手冊的 CarClass 碼表；不載客碼（12xx 等）整班略過；
   跨午夜照停靠順序、時刻倒退就 +1440。站碼與 TDX 同一套 4 碼（1001 併 1000）。 */
const ODS_LIST_URL =
  "https://ods.railway.gov.tw/tra-ods-web/ods/download/dataResource/railway_schedule/JSON/list";

function odsTypeName(code) {
  switch (code) {
    case "1101": return "太魯閣";
    case "1107": return "普悠瑪";
    case "110G": case "110H": case "110K": return "新自強";
    case "1131": case "1135": return "區間";
    case "1132": return "區間快";
    case "1130": return "電車";
    case "1140": return "普快";
    case "1141": return "柴快";
  }
  if (/^110[A-Z0-9]$/.test(code)) return "自強";
  if (/^111\d$/.test(code)) return "莒光";
  if (/^112\d$/.test(code)) return "復興";
  if (/^115\d$/.test(code)) return "普通車";
  if (/^11[35]\d$/.test(code)) return "區間";
  return "列車";
}

async function loadTraTimetableOds(env) {
  const listHtml = await cachedJson("ods/schedule-list", 3600, async () => {
    const res = await fetch(ODS_LIST_URL);
    if (!res.ok) throw new Error("ods list " + res.status);
    return res.text();
  });
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const pv = {};
  for (const part of parts) pv[part.type] = part.value;
  const ymd = pv.year + pv.month + pv.day;
  let fileUrl = null;
  for (const m of String(listHtml).matchAll(
    /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>\s*(\d{8})\.json\s*<\/a>/gi,
  )) {
    if (m[2] === ymd) {
      fileUrl = new URL(m[1], ODS_LIST_URL).href;
      break;
    }
  }
  if (!fileUrl) throw new Error("ods: no schedule file for " + ymd);
  const raw = await cachedJson("ods/schedule-" + ymd, 21600, async () => {
    const res = await fetch(fileUrl);
    if (!res.ok) throw new Error("ods file " + res.status);
    return res.json();
  });
  const net = await loadTraNetwork(env).catch(() => null);
  const nameById = new Map(
    ((net && net.stations) || []).map((st) => [st.id, st.name]),
  );
  const trains = [];
  for (const row of (raw && raw.TrainInfos) || []) {
    const carClass = String(row.CarClass || "");
    if (/^12\d\d$/.test(carClass) || carClass === "4200" || carClass === "5230")
      continue; // 不載客（貨車/迴送等），不畫上地圖
    const sorted = [...(row.TimeInfos || [])].sort(
      (a, b) => Number(a.Order) - Number(b.Order),
    );
    let dayOffset = 0;
    let previous = 0;
    const minute = (t) => {
      const v = timeToMin(String(t || "").slice(0, 5));
      if (v == null) return null;
      if (v < previous) dayOffset += 1440;
      previous = v;
      return v + dayOffset;
    };
    const stops = [];
    for (const st of sorted) {
      let id = String(st.Station);
      if (id === "1001") id = "1000"; // 臺北-環島併入臺北
      if (id === "1998" || id === "5998" || id === "5999") continue; // 調車場/基地
      stops.push({
        id,
        arr: minute(st.ARRTime),
        dep: minute(st.DEPTime),
        depText: st.DEPTime ? String(st.DEPTime).slice(0, 5) : "",
      });
    }
    if (stops.length < 2) continue;
    trains.push({
      no: String(row.Train || ""),
      type: odsTypeName(carClass),
      from: nameById.get(stops[0].id) || "",
      to: nameById.get(stops[stops.length - 1].id) || "",
      stops,
    });
  }
  if (trains.length < 100) throw new Error("ods: timetable too small");
  return { trains };
}

async function loadTraTimetable(env) {
  let rows = null;
  try {
    rows = await cachedJson("tdx/daily-timetable", 21600, () =>
      tdxGet(env, "/v2/Rail/TRA/DailyTimetable/Today?$format=JSON"),
    );
  } catch {
    rows = null;
  }
  if (!Array.isArray(rows)) {
    // 備援一：台鐵 ODS 官方每日時刻表（免金鑰、無 TDX 額度問題）。
    try {
      return await loadTraTimetableOds(env);
    } catch {
      /* ODS 也失敗才往下用固定班表 */
    }
    // 備援二：DailyTimetable 被 TDX 限流（429）時改用 GeneralTimetable（固定週班表，
    // 另一個資料集、額度獨立）組今天的車：照今天星期幾過濾 ServiceDays。
    // 代價：臨時加班車/假日調整不會出現；DailyTimetable 抓得到時永遠優先用它。
    const gt = await cachedJson("tdx/general-timetable", 21600, () =>
      tdxGet(env, "/v2/Rail/TRA/GeneralTimetable?$format=JSON"),
    );
    const dow = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Taipei",
        weekday: "short",
      }).format(new Date()),
    );
    const dayKeys = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const todayKey = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Taipei",
      weekday: "long",
    }).format(new Date());
    rows = (gt || []).filter((t) => {
      const sd = t.ServiceDays || t.GeneralTrainInfo?.ServiceDays;
      if (!sd) return true;
      if (typeof sd[todayKey] === "number") return sd[todayKey] === 1;
      return true;
    });
    void dow;
    void dayKeys;
  }
  const trains = [];
  for (const train of rows || []) {
    const info = train.DailyTrainInfo || train.GeneralTrainInfo || train.TrainInfo || {};
    const stops = [];
    for (const st of train.StopTimes || []) {
      stops.push({
        id: String(st.StationID),
        arr: timeToMin(st.ArrivalTime),
        dep: timeToMin(st.DepartureTime),
        depText: st.DepartureTime ? String(st.DepartureTime).slice(0, 5) : "",
      });
    }
    trains.push({
      no: String(info.TrainNo || ""),
      type: nameZh(info.TrainTypeName, ""),
      from: nameZh(info.StartingStationName, ""),
      to: nameZh(info.EndingStationName, ""),
      stops,
    });
  }
  return { trains };
}

/* tra:liveboard payload：{ delays: { 車次: {delay, stationName} } }
   注意：上游失敗要讓它 throw（同步失敗→退避、供舊快照），不能吞成空表
   當成功同步——那會把上一份好的誤點資料洗掉。 */
const LINE_BOT_BASE = "https://line-bot-api-sxhz.onrender.com";

async function loadLiveboardViaBot(env) {
  const secret = env.BOARDS_SECRET;
  if (!secret) throw new Error("no BOARDS_SECRET");
  const res = await fetch(LINE_BOT_BASE + "/api/rail/liveboard", {
    headers: { "X-Boards-Secret": secret, Accept: "application/json" },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error("bot liveboard " + res.status);
  const data = await res.json();
  const delays = (data && data.delays) || {};
  if (!Object.keys(delays).length) throw new Error("bot liveboard empty");
  return { delays };
}

async function loadTraLiveboard(env) {
  // v2 端點若已下線/回空表，改試 v3（TDX 即時看板現行版）；兩邊形狀都相容：
  // 可能是陣列、也可能包在 TrainLiveBoards 裡。兩邊都失敗或都空 → throw，
  // 讓快照層保留上一份好的誤點資料、不要洗掉（見上方註解）。
  const pick = (rows) =>
    Array.isArray(rows)
      ? rows
      : (rows && (rows.TrainLiveBoards || rows.trainLiveBoards)) || [];
  let list = [];
  try {
    list = pick(
      await cachedJson("tdx/train-live-board", 45, () =>
        tdxGet(env, "/v2/Rail/TRA/TrainLiveBoard?$format=JSON"),
      ),
    );
  } catch {
    list = [];
  }
  if (!list.length) {
    try {
      list = pick(
        await cachedJson("tdx/train-live-board-v3", 45, () =>
          tdxGet(env, "/v3/Rail/TRA/TrainLiveBoard?$format=JSON"),
        ),
      );
    } catch {
      list = [];
    }
  }
  if (!list.length) {
    // 最後備援：借 LINE 機器人那組 TDX app（額度獨立、還活著）拿誤點。
    // 機器人後端 /api/rail/liveboard 用 BOARDS_SECRET 把關（跟 /boards 同一把），
    // 回的 delays 已是 { 車次: {delay, stationName} } 形狀，直接用。
    const bridged = await loadLiveboardViaBot(env).catch(() => null);
    if (bridged) return bridged;
    throw new Error("tdx liveboard empty (v2+v3+bot)");
  }
  const delays = {};
  for (const r of list) {
    delays[String(r.TrainNo)] = {
      delay: Number(r.DelayTime) || 0,
      stationName: nameZh(r.StationName, ""),
    };
  }
  return { delays };
}

/* 一列車在時刻 t（分鐘）的位置：找它停靠站序中包住 t 的區間，
在兩站座標間用時間比例線性插值（軌島式班表推算）。 */
function trainPosition(train, stationMap, t) {
  const stops = [];
  for (const st of train.stops || []) {
    const s = stationMap.get(st.id);
    if (!s) continue;
    stops.push({ station: s, arr: st.arr, dep: st.dep });
  }
  if (stops.length < 2) return null;
  for (let i = 0; i < stops.length; i++) {
    const cur = stops[i];
    if (cur.arr != null && cur.dep != null && t >= cur.arr && t <= cur.dep) {
      return {
        lng: cur.station.lng,
        lat: cur.station.lat,
        status: "stopped",
        atStation: cur.station.name,
        nextStation: stops[i + 1] ? stops[i + 1].station.name : null,
      };
    }
    const nxt = stops[i + 1];
    if (!nxt || cur.dep == null || nxt.arr == null) continue;
    if (t >= cur.dep && t <= nxt.arr) {
      const span = nxt.arr - cur.dep;
      const f = span > 0 ? (t - cur.dep) / span : 0;
      return {
        lng: cur.station.lng + (nxt.station.lng - cur.station.lng) * f,
        lat: cur.station.lat + (nxt.station.lat - cur.station.lat) * f,
        status: "moving",
        atStation: null,
        nextStation: nxt.station.name,
      };
    }
  }
  return null;
}

async function handleNetwork(env, ctx) {
  const snap = await getRailSnapshot(
    env,
    ctx,
    "tra:network",
    SNAPSHOT_TTL["tra:network"],
    () => loadTraNetwork(env),
  );
  return json(
    { ok: true, stations: snap.data.stations, lines: snap.data.lines },
    200,
    "public, max-age=300, s-maxage=86400",
  );
}

async function handleTrains(env, ctx) {
  const [net, tt, live] = await Promise.all([
    getRailSnapshot(env, ctx, "tra:network", SNAPSHOT_TTL["tra:network"], () =>
      loadTraNetwork(env),
    ),
    getRailSnapshot(
      env,
      ctx,
      "tra:timetable",
      SNAPSHOT_TTL["tra:timetable"],
      () => loadTraTimetable(env),
    ),
    getRailSnapshot(
      env,
      ctx,
      "tra:liveboard",
      SNAPSHOT_TTL["tra:liveboard"],
      () => loadTraLiveboard(env),
      { optional: true },
    ),
  ]);
  const stationMap = new Map((net.data.stations || []).map((s) => [s.id, s]));
  const delays = (live.data && live.data.delays) || {};
  const nowMin = taipeiNowMin();
  const trains = [];
  for (const train of (tt.data && tt.data.trains) || []) {
    // 凌晨時段會有前一服務日跨夜車：先用今天分鐘數找，找不到再 +1440 試。
    let pos = trainPosition(train, stationMap, nowMin);
    if (!pos && nowMin < 300)
      pos = trainPosition(train, stationMap, nowMin + 1440);
    if (!pos) continue;
    const liveInfo = delays[train.no];
    trains.push({
      no: train.no,
      type: train.type,
      from: train.from,
      to: train.to,
      lng: Math.round(pos.lng * 1e5) / 1e5,
      lat: Math.round(pos.lat * 1e5) / 1e5,
      status: pos.status,
      atStation: pos.atStation,
      nextStation: pos.nextStation,
      delay: liveInfo ? liveInfo.delay : null,
    });
  }
  return json(
    {
      ok: true,
      at: new Date(tt.updatedMs || Date.now()).toISOString(),
      count: trains.length,
      trains,
    },
    200,
    "public, max-age=20, s-maxage=20",
  );
}

async function handleStation(env, ctx, url) {
  const id = url.searchParams.get("id");
  if (!id) {
    return json({ ok: false, error: "missing_id" }, 400, "no-store");
  }
  const [tt, live] = await Promise.all([
    getRailSnapshot(
      env,
      ctx,
      "tra:timetable",
      SNAPSHOT_TTL["tra:timetable"],
      () => loadTraTimetable(env),
    ),
    getRailSnapshot(
      env,
      ctx,
      "tra:liveboard",
      SNAPSHOT_TTL["tra:liveboard"],
      () => loadTraLiveboard(env),
      { optional: true },
    ),
  ]);
  const delays = (live.data && live.data.delays) || {};
  const nowMin = taipeiNowMin();
  const deps = [];
  for (const train of (tt.data && tt.data.trains) || []) {
    for (const st of train.stops || []) {
      if (st.id !== String(id)) continue;
      const dep = st.dep;
      if (dep == null) continue;
      // 跨夜車的時間可能 >= 1440；跟 nowMin 比較時一起正規化。
      let rel = dep;
      if (rel - nowMin > 720) rel -= 1440;
      if (rel - nowMin < -720 && nowMin < 300) rel += 1440;
      if (rel < nowMin - 5) continue;
      const liveInfo = delays[train.no];
      deps.push({
        no: train.no,
        type: train.type,
        to: train.to,
        dep: st.depText,
        depMin: rel,
        delay: liveInfo ? liveInfo.delay : null,
      });
    }
  }
  deps.sort((a, b) => a.depMin - b.depMin);
  return json(
    { ok: true, stationId: String(id), departures: deps.slice(0, 8) },
    200,
    "public, max-age=60, s-maxage=60",
  );
}

/* ════════════════ 台北模式：北捷 ════════════════
   端點形狀比照 LINE 機器人 metro.ts／metro-repo.ts 的 2026-12-19 實測查證：
   LiveBoard 的 EstimateTime 單位是「分鐘」（≤0＝即將進站），而且只列
   即將進站的車、查無筆數是常態 → 一律退 FirstLastTimetable 首末班備援。 */

const METRO_LINE_NAMES = {
  BR: "文湖線",
  R: "淡水信義線",
  G: "松山新店線",
  O: "中和新蘆線",
  BL: "板南線",
  Y: "環狀線",
  A: "機場線",
  LB: "三鶯線",
  V: "淡海輕軌",
  K: "安坑輕軌",
};

/* 全台擴張後線碼會跨家重複（北捷 R/O/G 與高雄紅/橘、台中綠同碼），
   名字與顏色一律先查營運者專屬表，再退北捷舊表。 */
const METRO_LINE_NAMES_BY_OP = {
  KRTC: { R: "紅線", O: "橘線" },
  KLRT: { C: "環狀輕軌" },
  TMRT: { G: "綠線", 1: "綠線" },
};

const METRO_FALLBACK_COLORS = {
  BR: "#C48C31", // 文湖
  R: "#E3002C", // 淡水信義
  G: "#008659", // 松山新店
  O: "#F8B61C", // 中和新蘆
  BL: "#0070BD", // 板南
  Y: "#FFDB00", // 環狀（新北捷運）
  A: "#8246AF", // 桃園機場線（桃捷紫）
  V: "#7AB648", // 淡海輕軌（新北捷運）
  K: "#B56576", // 安坑輕軌（新北捷運）
};

const METRO_FALLBACK_COLORS_BY_OP = {
  KRTC: { R: "#E3002C", O: "#F8B61C" }, // 高雄紅線/橘線
  KLRT: { C: "#7AC74F" }, // 高雄環狀輕軌
  TMRT: { G: "#8DC63F", 1: "#8DC63F" }, // 台中綠線
};

/* 全台捷運/輕軌營運者（2026-12-22 使用者下令全台都要）：
   TRTC 北捷、TYMC 桃捷、NTMC 新北捷運（環狀線）、NTDLRT 淡海輕軌、
   NTALRT 安坑輕軌、KRTC 高雄捷運、KLRT 高雄輕軌、TMRT 台中捷運。
   TDX 端點形狀各家一致（同為 Metro API），差別只在誰有即時看板：
   抓不到的那家就只有路網＋首末班，不假裝有即時車。
   站碼與線碼跨家會重複（高雄 R01 與北捷 R 碼、台中市政府站與台北
   市政府站同名），所以內部一律用「營運者:原碼」命名空間，同名站
   只在座標相近（轉乘站）時才合併成一個點。 */
const METRO_OPERATORS = [
  "TRTC",
  "TYMC",
  "NTMC",
  "NTDLRT",
  "NTALRT",
  "KRTC",
  "KLRT",
  "TMRT",
];

function metroKey(op, id) {
  return op + ":" + id;
}

function metroLineName(op, lineId) {
  const byOp = METRO_LINE_NAMES_BY_OP[op];
  if (byOp && byOp[lineId]) return byOp[lineId];
  if (op === "TMRT") return "綠線"; // 台中目前只有綠線，LineID 寫法以 TDX 為準
  if (op === "KLRT") return "環狀輕軌";
  return METRO_LINE_NAMES[lineId] || lineId;
}

function metroColor(op, lineId, raw) {
  let c = raw ? String(raw).trim() : "";
  if (c && c[0] !== "#") c = "#" + c;
  if (/^#[0-9a-fA-F]{6}$/.test(c)) return c;
  const byOp = METRO_FALLBACK_COLORS_BY_OP[op];
  if (byOp && byOp[lineId]) return byOp[lineId];
  if (op === "TMRT") return "#8DC63F";
  if (op === "KLRT") return "#7AC74F";
  return METRO_FALLBACK_COLORS[lineId] || "#3a2f2a";
}

async function getMetroStationsRaw(env, op) {
  return cachedJson("tdx/metro/stations/" + op, 86400, () =>
    tdxGet(env, "/v2/Rail/Metro/Station/" + op + "?$format=JSON"),
  );
}

async function getMetroStationOfLineRaw(env, op) {
  return cachedJson("tdx/metro/station-of-line/" + op, 86400, () =>
    tdxGet(env, "/v2/Rail/Metro/StationOfLine/" + op + "?$format=JSON"),
  );
}

async function getMetroLinesRaw(env, op) {
  // Line 端點拿不到也不要擋主功能：名字退 StationOfLine、顏色退官方色表。
  try {
    return await cachedJson("tdx/metro/lines/" + op, 86400, () =>
      tdxGet(env, "/v2/Rail/Metro/Line/" + op + "?$format=JSON"),
    );
  } catch {
    return [];
  }
}

/* 各家各抓各的：一家上游失敗只少那一家，全滅才回 null 讓上層退避。 */
async function fetchMetroByOperator(env, getter) {
  // 循序抓、失敗隔 700ms 重試一次：多家同時併發打 TDX 會被限流（429），
  // 2026-12-21 實證併發版只活一家、還把殘缺路網寫進快照蓋掉好資料。
  const per = [];
  for (const op of METRO_OPERATORS) {
    let rows = null;
    try {
      rows = await getter(env, op);
    } catch {
      rows = null;
    }
    if (rows === null) {
      await new Promise((r) => setTimeout(r, 700));
      try {
        rows = await getter(env, op);
      } catch {
        rows = null;
      }
    }
    per.push(rows);
  }
  return per.some((x) => x !== null) ? per : null;
}

/* fetchMetroByOperator 的有界版本：每家只試一次、不等重試。
   給「橋接失敗後直打 TDX」的備援路徑用——那條路徑前面已經花掉
   橋接的 subrequest，必須把總 fetch 次數壓在單次 invocation
   上限（免費版 50）之內，不能再用帶重試的版本（8 家 × 3 資料集
   × 重試會衝到 40+ 次，再加 DB 存取就爆，a20771f 上線實測
   502 Too many subrequests 的成因就是直打版 fetch 太多）。 */
async function fetchMetroByOperatorOnce(env, getter) {
  const per = [];
  for (const op of METRO_OPERATORS) {
    let rows = null;
    try {
      rows = await getter(env, op);
    } catch {
      rows = null;
    }
    per.push(rows);
  }
  return per.some((x) => x !== null) ? per : null;
}

/* per 陣列與 METRO_OPERATORS 同序；組裝前把營運者標到每一列上，
   下游所有站碼/線碼都用 metroKey(op, 原碼) 區分跨家重複。 */
function tagMetroPer(per) {
  return (per || []).map((rows, i) =>
    Array.isArray(rows)
      ? rows.map((r) => ({ ...r, _op: METRO_OPERATORS[i] }))
      : null,
  );
}

function mergeMetroRows(per, keyOf) {
  const seen = new Set();
  const out = [];
  for (const rows of per || []) {
    for (const r of rows || []) {
      const k = keyOf ? keyOf(r) : null;
      if (k != null) {
        if (seen.has(k)) continue;
        seen.add(k);
      }
      out.push(r);
    }
  }
  return out;
}

/* 營運者:站碼 → {key, op, rawId, name, lng, lat}；同名且座標相近的站
   （轉乘站，跨營運者也算）合併成一個點；同名但相距很遠（台北市政府
   vs 台中市政府）是不同站，各自成點、id 加營運者後綴區分。
   合併點 id 前端點站時原樣傳回來查班次。 */
function buildMetroStations(rows) {
  const byId = new Map();
  for (const s of rows || []) {
    const pos = s.StationPosition || {};
    if (!s.StationID || pos.PositionLon == null || pos.PositionLat == null)
      continue;
    const key = metroKey(s._op, String(s.StationID));
    byId.set(key, {
      key,
      op: s._op,
      rawId: String(s.StationID),
      name: nameZh(s.StationName, String(s.StationID)),
      lng: pos.PositionLon,
      lat: pos.PositionLat,
    });
  }
  const groups = [];
  const groupOf = new Map(); // 營運者:站碼 -> 合併點
  for (const s of byId.values()) {
    let g = groups.find(
      (x) =>
        x.name === s.name &&
        Math.abs(x.lng - s.lng) < 0.02 &&
        Math.abs(x.lat - s.lat) < 0.02,
    );
    if (!g) {
      const sameName = groups.some((x) => x.name === s.name);
      let id = sameName ? s.name + "@" + s.op : s.name;
      if (groups.some((x) => x.id === id)) id = id + "@" + s.rawId;
      g = { id, name: s.name, lng: s.lng, lat: s.lat, ids: [], lines: [] };
      groups.push(g);
    }
    g.ids.push(s.key);
    groupOf.set(s.key, g);
  }
  return { byId, groups, groupOf };
}

/* metro:network payload：{ stations: [{id,name,lng,lat,lines,ids}], lines: [{id,name,color,stations,path}] }
   線 id 是營運者:線碼（KRTC:R），ids 是該合併站的營運者:站碼群
   （metro/station 查首末班要用，前端不顯示）。 */
/* 跟 LINE 機器人借捷運原始列（比照台鐵誤點的 loadLiveboardViaBot）。
   機器人端 GET /api/rail/metro-raw 回 { per: { OP: {stations,
   stationOfLine, lines, liveBoard} } }，一次回整包八家，原始列形狀
   跟 TDX 直打相同，下游組裝邏輯共用；機器人端有自己的快取
   （靜態 1 小時、看板 25 秒），Render 也沒有 subrequest 上限。
   2026-12-22 起這條是捷運同步的「主路徑」而不是備援：Pages 單次
   invocation 的 subrequest 上限是 50（免費版），本站自己循序抓
   8 家 × 3~4 資料集再加失敗重試會直接撞上限（a20771f 上線實測
   /api/rail/metro/network 502 Too many subrequests、快照永遠寫不
   進去）；改成跟機器人借整包後，一次同步只花 1 次 subrequest。
   注意：機器人端 METRO_BRIDGE_OPS 必須同步含 KRTC/KLRT/TMRT，
   否則這條路徑組不出全台路網、完整性門檻會擋下並退直打備援。 */
async function loadMetroRawViaBot(env) {
  const secret = env.BOARDS_SECRET;
  if (!secret) throw new Error("bot metro bridge not configured");
  const res = await fetch(
    "https://line-bot-api-sxhz.onrender.com/api/rail/metro-raw",
    {
      headers: { "X-Boards-Secret": secret },
      signal: AbortSignal.timeout(120000),
    },
  );
  if (!res.ok) throw new Error("bot metro-raw " + res.status);
  const data = await res.json();
  if (!data || !data.per) throw new Error("bot metro-raw bad shape");
  return data.per;
}

function metroPerArrays(per, key) {
  return METRO_OPERATORS.map((op) => {
    const rows = per && per[op] ? per[op][key] : null;
    return Array.isArray(rows) ? rows : null;
  });
}

async function loadMetroNetwork(env) {
  // 主路徑：跟機器人借整包原始列（1 次 subrequest，見
  // loadMetroRawViaBot 上方註解）。組不完整（機器人端某家抓失敗）
  // 也會在 buildMetroNetwork 的完整性門檻 throw，一併落到備援。
  try {
    const per = await loadMetroRawViaBot(env);
    return buildMetroNetwork(
      metroPerArrays(per, "stations"),
      metroPerArrays(per, "stationOfLine"),
      metroPerArrays(per, "lines"),
    );
  } catch {
    /* 橋接拿不到或組不完整 → 退直打 TDX（有界版本） */
  }
  // 備援：直打 TDX，但每家每資料集只試一次（fetchMetroByOperatorOnce），
  // fetch 次數有上限：token 1 + 8 家 × 3 資料集 = 25，加上橋接 1 次
  // 與快照層 DB 存取約 4 次，單次 invocation worst case 約 30 次，
  // 不會再撞 50 的 subrequest 上限。
  const stPer = await fetchMetroByOperatorOnce(env, (e, op) =>
    getMetroStationsRaw(e, op),
  );
  const solPer = await fetchMetroByOperatorOnce(env, (e, op) =>
    getMetroStationOfLineRaw(e, op),
  );
  const linePer = await fetchMetroByOperatorOnce(env, (e, op) =>
    getMetroLinesRaw(e, op),
  );
  // 組不完整就 throw：快照層會保留上一份好資料、不覆寫；冷啟動無
  // 舊資料時由 handler 退離線備援路網。不在 loader 裡墊 baked，
  // 避免把只有北部的舊路網寫進快照、蓋掉全台版好資料。
  return buildMetroNetwork(stPer, solPer, linePer);
}

function buildMetroNetwork(stPer, solPer, linePer) {
  if (!stPer && !solPer) throw new Error("tdx metro network unavailable");
  const stationRows = mergeMetroRows(tagMetroPer(stPer), (s) =>
    metroKey(s._op, String(s.StationID || "")),
  );
  const solRows = mergeMetroRows(tagMetroPer(solPer), null);
  const lineRows = mergeMetroRows(tagMetroPer(linePer), (l) =>
    metroKey(l._op, String(l.LineID || "")),
  );
  const { byId, groups, groupOf } = buildMetroStations(stationRows);

  const lineMeta = new Map();
  for (const l of lineRows || []) {
    if (!l.LineID) continue;
    lineMeta.set(metroKey(l._op, String(l.LineID)), {
      name: nameZh(l.LineName, ""),
      color: l.LineColor,
    });
  }

  // 同一條線若有多筆 StationOfLine（方向分列），取站數最多的那筆建折線。
  const bestRowByLine = new Map();
  for (const row of solRows || []) {
    if (!row.LineID) continue;
    const lineKey = metroKey(row._op, String(row.LineID));
    const prev = bestRowByLine.get(lineKey);
    if (!prev || (row.Stations || []).length > (prev.Stations || []).length) {
      bestRowByLine.set(lineKey, row);
    }
  }

  const lines = [];
  for (const [lineKey, row] of bestRowByLine) {
    const stops = (row.Stations || [])
      .slice()
      .sort((a, b) => (a.Sequence || 0) - (b.Sequence || 0));
    const path = [];
    const names = [];
    for (const st of stops) {
      const s = byId.get(metroKey(row._op, String(st.StationID)));
      if (!s) continue;
      path.push([s.lng, s.lat]);
      names.push(s.name);
      const g = groupOf.get(s.key);
      if (g && !g.lines.includes(lineKey)) g.lines.push(lineKey);
    }
    if (path.length < 2) continue;
    const meta = lineMeta.get(lineKey) || {};
    lines.push({
      id: lineKey,
      name:
        meta.name ||
        nameZh(row.LineName, "") ||
        metroLineName(row._op, String(row.LineID)),
      color: metroColor(row._op, String(row.LineID), meta.color),
      stations: names,
      path,
    });
  }

  // 完整性門檻：全台路網至少 10 條線、200 個合併站，且高雄（KRTC）與
  // 台中（TMRT）都要在——少了中南部視同同步失敗 → throw，讓快照層退避
  // 並保留上一份好資料，不要把殘缺路網寫進快照蓋掉全台版
  // （2026-12-21 只剩機場線 22 站蓋掉好路網的教訓）。
  const hasKrtc = lines.some((l) => l.id.startsWith("KRTC:"));
  const hasTmrt = lines.some((l) => l.id.startsWith("TMRT:"));
  if (lines.length < 10 || groups.length < 200 || !hasKrtc || !hasTmrt) {
    throw new Error(
      "metro network incomplete: " +
        groups.length +
        " stations/" +
        lines.length +
        " lines krtc=" +
        hasKrtc +
        " tmrt=" +
        hasTmrt,
    );
  }

  const lineNameById = new Map(lines.map((l) => [l.id, l.name]));
  const stations = groups.map((g) => ({
    id: g.id,
    name: g.name,
    lng: g.lng,
    lat: g.lat,
    lines: g.lines.map((id) => lineNameById.get(id) || id),
    ids: g.ids,
  }));

  return { stations, lines };
}

async function getMetroLiveBoardRaw(env, op) {
  // 回 null 代表「這一家上游失敗/無此資料集」，跟「成功但沒班次（深夜）」的
  // 空陣列分開：同步層要靠這個區別決定覆寫還是退避（見 loadMetroBoard）。
  try {
    const rows = await cachedJson("tdx/metro/live-board/" + op, 30, () =>
      tdxGet(env, "/v2/Rail/Metro/LiveBoard/" + op + "?$format=JSON"),
    );
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

/* LiveBoard 全表依合併站 id 分組：每站每個方向（終點）只留最近一班。
   同名不同城的站 id 不同（市政府 vs 市政府@TMRT），不會互撞。 */
function groupMetroBoard(boardRows, byId, groupOf) {
  const byStation = new Map(); // 合併站 id -> {name, dirs: Map}
  for (const r of boardRows) {
    const st = byId.get(metroKey(r._op, String(r.StationID || "")));
    if (!st) continue;
    const g = groupOf.get(st.key);
    if (!g) continue;
    const destName = nameZh(r.DestinationStationName, "");
    const headSign = r.TripHeadSign || (destName ? "往" + destName : "");
    const lineKey = metroKey(r._op, String(r.LineID || ""));
    const key = lineKey + "|" + (destName || headSign);
    let entry = byStation.get(g.id);
    if (!entry) {
      entry = { name: g.name, dirs: new Map() };
      byStation.set(g.id, entry);
    }
    const est = typeof r.EstimateTime === "number" ? r.EstimateTime : null;
    const prev = entry.dirs.get(key);
    if (
      !prev ||
      (est != null && (prev.estimateMin == null || est < prev.estimateMin))
    ) {
      entry.dirs.set(key, {
        lineId: lineKey,
        headSign,
        destName,
        estimateMin: est,
      });
    }
  }
  return byStation;
}

function boardStationsList(byStation) {
  return [...byStation.entries()].map(([id, entry]) => ({
    id,
    name: entry.name,
    next: [...entry.dirs.values()].sort((a, b) => {
      const x = a.estimateMin == null ? 9999 : a.estimateMin;
      const y = b.estimateMin == null ? 9999 : b.estimateMin;
      return x - y;
    }),
  }));
}

/* ── 行駛中列車推估 ──
   LiveBoard 沒有列車位置，只有「下一班往 X 的車約 N 分鐘後到 S 站」。
   同一班車會在它即將停靠的連續幾站都出現（越接近終點、分鐘數越大），
   所以把同線同方向的看板條目依「到終點的站距」串成鏈：分鐘數隨站距
   遞減、每站增加約 0.5–4.5 分的，就是同一班車。鏈頭（最先抵達的那站）
   就是這班車現在正要進的站，前一站用鄰接圖找（支援中和新蘆線分岔）。
   這是看板推估、不是真 GPS，精度就是「在哪兩站之間」。
   圖的節點是合併站 id（同名不同城分開），終點站名在該線圖內反查 id。 */

/* 每線的合併站鄰接圖：所有 StationOfLine 列（含兩方向與分岔支線）相鄰站連邊。 */
function buildMetroAdjacency(solRows, byId, groupOf) {
  const byLine = new Map(); // 營運者:線碼 -> Map(合併站 id -> Set(合併站 id))
  const nameByNode = new Map(); // 合併站 id -> 站名
  for (const row of solRows || []) {
    if (!row.LineID) continue;
    const lineKey = metroKey(row._op, String(row.LineID));
    const stops = (row.Stations || [])
      .slice()
      .sort((a, b) => (a.Sequence || 0) - (b.Sequence || 0));
    const ids = [];
    for (const st of stops) {
      const s = byId.get(metroKey(row._op, String(st.StationID)));
      if (!s) continue;
      const g = groupOf.get(s.key);
      if (!g) continue;
      ids.push(g.id);
      nameByNode.set(g.id, g.name);
    }
    let graph = byLine.get(lineKey);
    if (!graph) {
      graph = new Map();
      byLine.set(lineKey, graph);
    }
    for (let i = 0; i < ids.length; i++) {
      if (!graph.has(ids[i])) graph.set(ids[i], new Set());
      if (i > 0) graph.get(ids[i]).add(ids[i - 1]);
      if (i < ids.length - 1) graph.get(ids[i]).add(ids[i + 1]);
    }
  }
  return { byLine, nameByNode };
}

function bfsDist(graph, from, to) {
  if (from === to) return 0;
  if (!graph.has(from) || !graph.has(to)) return null;
  const dist = new Map([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    const d = dist.get(cur);
    for (const nb of graph.get(cur) || []) {
      if (dist.has(nb)) continue;
      if (nb === to) return d + 1;
      dist.set(nb, d + 1);
      queue.push(nb);
    }
  }
  return null;
}

function buildMetroTrains(byStation, adjacency, colorByLine) {
  const { byLine: adjacencyByLine, nameByNode } = adjacency;
  // 依 (營運者:線碼, destName) 重新分組看板條目。
  const groups = new Map();
  for (const [stationId, entry] of byStation) {
    for (const e of entry.dirs.values()) {
      if (e.estimateMin == null || !e.destName) continue;
      const key = e.lineId + "|" + e.destName;
      let g = groups.get(key);
      if (!g) {
        g = {
          lineId: e.lineId,
          destName: e.destName,
          headSign: e.headSign,
          entries: [],
        };
        groups.set(key, g);
      }
      g.entries.push({
        station: stationId,
        stationName: entry.name,
        est: e.estimateMin,
      });
    }
  }

  const trains = [];
  for (const g of groups.values()) {
    const graph = adjacencyByLine.get(g.lineId);
    if (!graph) continue;
    // 終點站名 → 該線圖內的合併站 id（同名站在同線內只會有一站）。
    let destId = null;
    for (const nodeId of graph.keys()) {
      if (nameByNode.get(nodeId) === g.destName) {
        destId = nodeId;
        break;
      }
    }
    if (!destId) continue;
    const entries = [];
    for (const e of g.entries) {
      const d = bfsDist(graph, e.station, destId);
      if (d == null) continue;
      entries.push({ ...e, dist: d });
    }
    // 離終點最遠的先處理（列車最先抵達它），同站距取分鐘小者。
    entries.sort((a, b) => b.dist - a.dist || a.est - b.est);

    const chains = []; // 每鏈 stops 依 dist 遞減（行進順序）
    for (const e of entries) {
      let best = null;
      let bestScore = Infinity;
      for (const ch of chains) {
        const last = ch.stops[ch.stops.length - 1];
        const steps = last.dist - e.dist;
        if (steps <= 0) continue;
        const lo = last.est + steps * 0.5 - 0.5;
        const hi = last.est + steps * 4.5 + 0.5;
        if (e.est < lo || e.est > hi) continue;
        const score = Math.abs(e.est - (last.est + steps * 2));
        if (score < bestScore) {
          bestScore = score;
          best = ch;
        }
      }
      if (best) best.stops.push(e);
      else chains.push({ stops: [e] });
    }

    const op = g.lineId.split(":")[0];
    const rawLineId = g.lineId.slice(op.length + 1);
    for (const ch of chains.slice(0, 8)) {
      const head = ch.stops[0]; // 最先抵達的站＝列車正在接近的站
      // 前一站：鄰居中「到終點站距 = head.dist + 1」者（分岔匯流也唯一）。
      let prevStation = null;
      for (const nb of graph.get(head.station) || []) {
        if (bfsDist(graph, nb, destId) === head.dist + 1) {
          prevStation = nb;
          break;
        }
      }
      trains.push({
        lineId: g.lineId,
        color:
          colorByLine.get(g.lineId) ||
          metroColor(op, rawLineId, null),
        destName: g.destName,
        headSign: g.headSign || "往" + g.destName,
        station: head.station,
        stationName: head.stationName,
        estimateMin: head.est,
        prevStation,
        prevStationName: prevStation ? nameByNode.get(prevStation) : null,
      });
      if (trains.length >= 160) break;
    }
    if (trains.length >= 160) break;
  }
  return trains;
}

/* metro:board payload：{ liveStationCount, stations: [{id,name,next}], trains: [...] }
   trains[].station / prevStation 是合併站 id（前端用 id 查座標），
   顯示名看 stationName / prevStationName。 */
async function loadMetroBoard(env) {
  // 主路徑同 loadMetroNetwork：跟機器人借整包（含 liveBoard，
  // 機器人端快取 25 秒），1 次 subrequest 解決。舊版直打是
  // 8 家 × 4 資料集再加看板重試、最壞 56 次 fetch，跟 network
  // 一樣會撞 subrequest 上限。
  try {
    const per = await loadMetroRawViaBot(env);
    return buildMetroBoard(
      metroPerArrays(per, "stations"),
      metroPerArrays(per, "stationOfLine"),
      metroPerArrays(per, "lines"),
      metroPerArrays(per, "liveBoard"),
    );
  } catch {
    /* 橋接拿不到或組不起來 → 退直打 TDX（有界版本） */
  }
  // 備援：直打 TDX 有界版——每家每資料集只試一次、看板不重試：
  // token 1 + 8 家 × 4 資料集 = 33，加上橋接 1 次與 DB 存取約
  // 4 次，worst case 約 38 次，仍在上限內。
  const stPer = await fetchMetroByOperatorOnce(env, (e, op) =>
    getMetroStationsRaw(e, op),
  );
  const solPer = await fetchMetroByOperatorOnce(env, (e, op) =>
    getMetroStationOfLineRaw(e, op),
  );
  const linePer = await fetchMetroByOperatorOnce(env, (e, op) =>
    getMetroLinesRaw(e, op),
  );
  const boardPer = [];
  for (const op of METRO_OPERATORS) {
    boardPer.push(await getMetroLiveBoardRaw(env, op));
  }
  return buildMetroBoard(stPer, solPer, linePer, boardPer);
}

function buildMetroBoard(stPer, solPer, linePer, boardPer) {
  const stationRows = mergeMetroRows(tagMetroPer(stPer), (s) =>
    metroKey(s._op, String(s.StationID || "")),
  );
  const solRows = mergeMetroRows(tagMetroPer(solPer), null);
  const lineRows = mergeMetroRows(tagMetroPer(linePer), (l) =>
    metroKey(l._op, String(l.LineID || "")),
  );
  // 各家看板全滅 → 整份同步失敗（退避＋供舊快照），絕不把好資料洗成 0 站。
  // 這正是舊架構「捷運 0 站有車進站中」的成因：429 被吞成空看板還照樣回給前端。
  // 只滅一家（例如該家在 TDX 沒有 LiveBoard 資料集）→ 那家沒即時車、照實呈現。
  if (boardPer.every((x) => x === null)) {
    throw new Error("tdx metro liveboard unavailable");
  }
  const boardRows = mergeMetroRows(tagMetroPer(boardPer), null);
  const { byId, groupOf } = buildMetroStations(stationRows);
  const byStation = groupMetroBoard(boardRows, byId, groupOf);
  const stations = boardStationsList(byStation);

  const colorByLine = new Map();
  for (const l of lineRows || []) {
    if (!l.LineID) continue;
    colorByLine.set(
      metroKey(l._op, String(l.LineID)),
      metroColor(l._op, String(l.LineID), l.LineColor),
    );
  }
  const adjacency = buildMetroAdjacency(solRows, byId, groupOf);
  const trains = buildMetroTrains(byStation, adjacency, colorByLine);

  return { liveStationCount: stations.length, stations, trains };
}

/* metro:firstlast payload：{ rows: [{stationId, lineId, destName, headSign, first, last, serviceDay}] }
   stationId / lineId 都是營運者命名空間（KRTC:R01 / KRTC:R）。 */
async function loadMetroFirstLast(env) {
  // 主路徑（2026-12-24 改，同 loadMetroNetwork/loadMetroBoard）：跟
  // LINE 機器人橋接借 FirstLastTimetable 原始列（機器人端 metro-raw
  // 的 per[op].firstLast，額度獨立、近靜態走它自己的 6h 快取），
  // 1 次 subrequest 解決。舊版是唯一還繞過橋接、用本站 TDX app 直打
  // 的 loader：那組 app 對捷運資料集限流最兇，南部站（高雄/台中，
  // 多半無即時看板）點站必走首末班路徑，直打失敗 → 快照同步 throw
  // → 整支端點 502（使用者回報的「南部站時刻表 502」）。
  try {
    const per = await loadMetroRawViaBot(env);
    const flPer = metroPerArrays(per, "firstLast");
    if (flPer.some((x) => x !== null)) return buildMetroFirstLast(flPer);
  } catch {
    /* 橋接拿不到 → 退直打 TDX 備援 */
  }
  // 備援：直打 TDX 有界版（每家只試一次、不重試）：token 1 + 8 家
  // = 9 次 fetch，加橋接 1 次與 DB 存取，worst case 遠低於上限。
  const per = await fetchMetroByOperatorOnce(env, (e, op) =>
    cachedJson("tdx/metro/first-last/" + op, 86400, () =>
      tdxGet(e, "/v2/Rail/Metro/FirstLastTimetable/" + op + "?$format=JSON"),
    ),
  );
  if (!per) throw new Error("tdx metro firstlast unavailable");
  return buildMetroFirstLast(per);
}

function buildMetroFirstLast(per) {
  const rows = mergeMetroRows(tagMetroPer(per), null);
  const out = [];
  for (const r of rows || []) {
    if (!r.StationID || !r.FirstTrainTime || !r.LastTrainTime) continue;
    const destName = nameZh(r.DestinationStationName, "");
    out.push({
      stationId: metroKey(r._op, String(r.StationID)),
      lineId: metroKey(r._op, String(r.LineID || "")),
      destName,
      headSign: r.TripHeadSign || (destName ? "往" + destName : ""),
      first: String(r.FirstTrainTime).slice(0, 5),
      last: String(r.LastTrainTime).slice(0, 5),
      serviceDay: r.ServiceDay || {},
    });
  }
  return { rows: out };
}

/* 取捷運路網快照。同步全滅又沒有舊快照（冷啟動連續失敗）時，
   getRailSnapshot 會 throw——這裡接住、改供離線備援路網（只有
   北部），讓端點回 200 而不是 502：地圖至少有北部的線可畫，
   中南部等上游恢復、下一次同步成功就自動補上。備援只在 handler
   即時供出、不寫進快照，所以永遠不會蓋掉 DB 裡的全台版好資料。 */
async function getMetroNetworkSnapshot(env, ctx) {
  try {
    const snap = await getRailSnapshot(
      env,
      ctx,
      "metro:network5",
      SNAPSHOT_TTL["metro:network5"],
      () => loadMetroNetwork(env),
    );
    return { data: snap.data, degraded: false };
  } catch {
    return {
      data: JSON.parse(JSON.stringify(METRO_NETWORK_BAKED)),
      degraded: true,
    };
  }
}

async function handleMetroNetwork(env, ctx) {
  const snap = await getMetroNetworkSnapshot(env, ctx);
  return json(
    {
      ok: true,
      stations: snap.data.stations,
      lines: snap.data.lines,
      ...(snap.degraded ? { degraded: "offline-fallback" } : {}),
    },
    200,
    snap.degraded
      ? "public, max-age=60, s-maxage=60"
      : "public, max-age=300, s-maxage=86400",
  );
}

async function handleMetroBoard(env, ctx) {
  const snap = await getRailSnapshot(
    env,
    ctx,
    "metro:board2",
    SNAPSHOT_TTL["metro:board2"],
    () => loadMetroBoard(env),
  );
  return json(
    {
      ok: true,
      at: new Date(snap.updatedMs || Date.now()).toISOString(),
      liveStationCount: snap.data.liveStationCount,
      stations: snap.data.stations,
      trains: snap.data.trains || [],
    },
    200,
    "public, max-age=30, s-maxage=30",
  );
}

const WEEKDAY_KEYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function taipeiWeekdayIdx() {
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    weekday: "short",
  }).format(new Date());
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}

async function handleMetroStation(env, ctx, url) {
  const q = url.searchParams.get("id");
  if (!q) {
    return json({ ok: false, error: "missing_id" }, 400, "no-store");
  }
  const net = await getMetroNetworkSnapshot(env, ctx);
  const group = (net.data.stations || []).find(
    (s) => s.id === q || (s.ids || []).includes(q),
  );
  if (!group) {
    return json({ ok: false, error: "unknown_station" }, 404, "no-store");
  }

  // 看板同步失敗（冷啟動＋上游全滅）不要整支 502：當作查無即時班次，
  // 繼續往下退首末班（比照 getMetroNetworkSnapshot 的降級哲學）。
  const board = await getRailSnapshot(
    env,
    ctx,
    "metro:board2",
    SNAPSHOT_TTL["metro:board2"],
    () => loadMetroBoard(env),
  ).catch(() => null);
  const mine = ((board && board.data.stations) || []).find(
    (s) => s.id === group.id || s.name === group.name,
  );
  if (mine && mine.next.length) {
    return json(
      { ok: true, station: group.name, next: mine.next },
      200,
      "public, max-age=30, s-maxage=30",
    );
  }

  // 查無即時班次是常態 → 退首末班車，不讓使用者撲空。首末班同步
  // 也失敗時回空表（前端顯示「首末班資料未提供」），不要 502。
  const fl = await getRailSnapshot(
    env,
    ctx,
    "metro:firstlast2",
    SNAPSHOT_TTL["metro:firstlast2"],
    () => loadMetroFirstLast(env),
  ).catch(() => ({ data: { rows: [] } }));
  const wdKey = WEEKDAY_KEYS[taipeiWeekdayIdx()];
  const idSet = new Set(group.ids || []);
  const seen = new Set();
  const firstLast = [];
  for (const r of (fl.data && fl.data.rows) || []) {
    if (!idSet.has(r.stationId)) continue;
    const sd = r.serviceDay || {};
    // 有給 ServiceDay 且今天不服務的跳過；沒給就照收。
    if (Object.keys(sd).length && wdKey && sd[wdKey] === false) continue;
    const key = r.lineId + "|" + r.headSign + "|" + r.first;
    if (seen.has(key)) continue;
    seen.add(key);
    firstLast.push({
      lineId: r.lineId,
      headSign: r.headSign,
      destName: r.destName,
      first: r.first,
      last: r.last,
    });
  }
  return json(
    {
      ok: true,
      station: group.name,
      next: [],
      fallback: "firstlast",
      firstLast,
    },
    200,
    "public, max-age=30, s-maxage=30",
  );
}

/* ════════════════ 台北模式：雙北公車 ════════════════
   A1 RealTimeByFrequency 只有位置沒有下一站；「最近站牌」用 A2
   RealTimeNearStop 以車牌 join 近似（A2EventType 0=停靠中、1=已離站，
   兩種都代表最近的那一站）。欄位一律 $select 修剪，雙北全量很大。 */

const BUS_CITIES = ["Taipei", "NewTaipei"];

/* 全台公車城市（2026-12-24 擴張）：TDX CityBus RealTimeByFrequency 的
   City 枚舉全 22 市（照 TDX OAS 規格）。?city= 只接受這份清單內的代碼；
   逐市資料有無由 TDX 各縣市 feed 決定——feed 不存在/回空的城市，
   loader 失敗走快照退避、前端該市圖層安靜空白，不影響其他城市。 */
const BUS_CITY_ALL = [
  "Taipei",
  "NewTaipei",
  "Taoyuan",
  "Taichung",
  "Tainan",
  "Kaohsiung",
  "Keelung",
  "Hsinchu",
  "HsinchuCounty",
  "Chiayi",
  "ChiayiCounty",
  "ChanghuaCounty",
  "MiaoliCounty",
  "YunlinCounty",
  "NantouCounty",
  "PingtungCounty",
  "YilanCounty",
  "HualienCounty",
  "TaitungCounty",
  "PenghuCounty",
  "KinmenCounty",
  "LienchiangCounty",
];

/* 公車分類（照雙北路線命名慣例；前端依 cat 分色＋圖例）：
   幹線→trunk、紅藍綠棕橘+數字（捷運接駁）→shuttle、小字頭（小巴）→mini、
   市民小巴/M 字頭→citizen、F 字頭（新巴士）→free、N 字頭（夜間）→night、
   4 碼數字（國道/公路客運）→highway、9 字頭 3 碼（快速公車）→express、
   其餘→normal。實測註記（2026-12-21 快照 2,878 台）：市民小巴在 TDX 裡是
   全名「市民小巴N」不是 M 字頭，故以全名優先、M 字頭保留給其他縣市；
   雙北 feed 只有市區公車，國道客運不在內（highway 恆 0）、
   夜間公車白天無車（night 白天 0），兩條規則仍留著、晚上自動生效。
   2026-12-24 全台擴張後其他縣市沿用同一套分類：各縣市路線命名不同，
   對不上規則的一律 normal；高雄紅/橘/綠字頭接駁、台中 9 字頭等會自然
   落進 shuttle/express，屬預期行為，不逐市另做對照表。 */
function busCategory(route) {
  const r = String(route || "");
  if (r.includes("幹線")) return "trunk";
  if (/^[紅藍綠棕橘]\d/.test(r)) return "shuttle";
  if (r.startsWith("小")) return "mini";
  if (r.startsWith("市民小巴") || /^M/i.test(r)) return "citizen";
  if (/^F/i.test(r)) return "free";
  if (/^N/i.test(r)) return "night";
  if (/^\d{4}$/.test(r)) return "highway";
  if (/^9\d{2}$/.test(r)) return "express";
  return "normal";
}

/* 單一城市的 A1（定時位置）+ A2（最近站牌）feed；失敗直接 throw，
   由呼叫端決定整批失敗還是逐市隔離。邊緣快取 25 秒的紀律沿用雙北現行值。 */
async function fetchCityBusFeed(env, city) {
  const [a1, a2] = await Promise.all([
    cachedJson("tdx/bus/a1/" + city, 25, () =>
      tdxGet(
        env,
        "/v2/Bus/RealTimeByFrequency/City/" +
          city +
          "?$select=PlateNumb,RouteName,Direction,BusPosition,GPSTime,Speed,Azimuth&$format=JSON",
      ),
    ),
    cachedJson("tdx/bus/a2/" + city, 25, () =>
      tdxGet(
        env,
        "/v2/Bus/RealTimeNearStop/City/" +
          city +
          "?$select=PlateNumb,StopName,A2EventType&$format=JSON",
      ),
    ),
  ]);
  return {
    a1: Array.isArray(a1) ? a1 : [],
    a2: Array.isArray(a2) ? a2 : [],
  };
}

/* A1 列 join A2 最近站牌 → payload 的 buses 列。seenPlates 跨城市共用：
   聯營路線可能同車牌出現在兩市 feed，去重只留第一筆。 */
function buildCityBuses(city, a1, a2, seenPlates) {
  const buses = [];
  const stopByPlate = new Map();
  for (const r of a2) {
    if (!r.PlateNumb || stopByPlate.has(r.PlateNumb)) continue;
    const stop = nameZh(r.StopName, "");
    if (stop) stopByPlate.set(r.PlateNumb, stop);
  }
  for (const r of a1) {
    const pos = r.BusPosition || {};
    if (!r.PlateNumb || pos.PositionLon == null || pos.PositionLat == null)
      continue;
    if (seenPlates.has(String(r.PlateNumb))) continue;
    seenPlates.add(String(r.PlateNumb));
    buses.push({
      plate: String(r.PlateNumb),
      city,
      route: nameZh(r.RouteName, ""),
      dir: typeof r.Direction === "number" ? r.Direction : null,
      lng: Math.round(pos.PositionLon * 1e5) / 1e5,
      lat: Math.round(pos.PositionLat * 1e5) / 1e5,
      nextStop: stopByPlate.get(r.PlateNumb) || null,
      // 速度（km/h）與方位角（0–359，北為 0）：給前端在樣本間隔內沿方位
      // 小幅外推用；TDX 沒給或非數字就 null，前端會退回純補間不外推。
      speed: typeof r.Speed === "number" ? Math.round(r.Speed) : null,
      azimuth: typeof r.Azimuth === "number" ? Math.round(r.Azimuth) : null,
      cat: busCategory(nameZh(r.RouteName, "")),
    });
  }
  return buses;
}

/* bus:positions payload：{ count, buses: [{plate, route, dir, lng, lat, nextStop, speed, azimuth, cat}] } */
async function loadBusPositions(env) {
  let cityFailed = false;
  const perCity = await Promise.all(
    BUS_CITIES.map(async (city) => {
      try {
        return await fetchCityBusFeed(env, city);
      } catch {
        cityFailed = true;
        return { a1: [], a2: [] };
      }
    }),
  );

  if (cityFailed) throw new Error("tdx bus upstream unavailable");
  const buses = [];
  const seenPlates = new Set();
  for (let ci = 0; ci < perCity.length; ci++) {
    buses.push(
      ...buildCityBuses(
        BUS_CITIES[ci],
        perCity[ci].a1,
        perCity[ci].a2,
        seenPlates,
      ),
    );
  }
  return { count: buses.length, buses };
}

/* 單一縣市版 loader（?city= 用）：該市 feed 失敗就 throw，
   getRailSnapshot 會走退避、舊快照照供；冷啟動又失敗才 502，
   前端逐市 catch 後該市留白，不拖累其他城市。 */
async function loadBusPositionsCity(env, city) {
  const { a1, a2 } = await fetchCityBusFeed(env, city);
  const buses = buildCityBuses(city, a1, a2, new Set());
  return { count: buses.length, buses };
}

async function handleBusPositions(env, ctx, url) {
  const city = url ? url.searchParams.get("city") : null;
  if (city) {
    if (!BUS_CITY_ALL.includes(city)) {
      return json({ ok: false, error: "bad_city" }, 400, "no-store");
    }
    const snap = await getRailSnapshot(
      env,
      ctx,
      "bus:positions:" + city,
      SNAPSHOT_TTL["bus:positions"],
      () => loadBusPositionsCity(env, city),
    );
    return json(
      {
        ok: true,
        city,
        at: new Date(snap.updatedMs || Date.now()).toISOString(),
        count: snap.data.count,
        buses: snap.data.buses,
      },
      200,
      "public, max-age=20, s-maxage=20",
    );
  }
  const snap = await getRailSnapshot(
    env,
    ctx,
    "bus:positions",
    SNAPSHOT_TTL["bus:positions"],
    () => loadBusPositions(env),
  );
  return json(
    {
      ok: true,
      at: new Date(snap.updatedMs || Date.now()).toISOString(),
      count: snap.data.count,
      buses: snap.data.buses,
    },
    200,
    "public, max-age=20, s-maxage=20",
  );
}

export async function onRequestGet(context) {
  const { env } = context;
  const url = new URL(context.request.url);
  if (!env.TDX_CLIENT_ID || !env.TDX_CLIENT_SECRET) return notConfigured();
  const sub = url.pathname.replace(/^\/api\/rail\/?/, "");
  try {
    if (sub === "debug")
      return json(
        {
          ok: true,
          snapshots: await readRailSnapshotMeta(env, [
            "tra:network",
            "tra:timetable",
            "tra:liveboard",
            "bus:positions",
            ...BUS_CITY_ALL.map((c) => "bus:positions:" + c),
            "metro:network",
            "metro:network2",
            "metro:network3",
            "metro:network5",
            "metro:board2",
          ]),
        },
        200,
        "no-store",
      );
    if (sub === "network") return await handleNetwork(env, context);
    if (sub === "trains") return await handleTrains(env, context);
    if (sub === "station") return await handleStation(env, context, url);
    if (sub === "metro/network") return await handleMetroNetwork(env, context);
    if (sub === "metro/board") return await handleMetroBoard(env, context);
    if (sub === "metro/station")
      return await handleMetroStation(env, context, url);
    if (sub === "bus/positions")
      return await handleBusPositions(env, context, url);
    return json({ ok: false, error: "not_found" }, 404, "no-store");
  } catch (e) {
    return json(
      {
        ok: false,
        error: "tdx_upstream",
        message: String((e && e.message) || e),
      },
      502,
      "no-store",
    );
  }
}
