// 台鐵即時地圖 API（首頁不說樂園・台灣鐵道地圖 v1）
//
// GET /api/rail/network        車站清單 + 路線折線（Station + StationOfLine）
// GET /api/rail/trains         依當日時刻表推算的列車目前位置（＋TrainLiveBoard 誤點）
// GET /api/rail/station?id=xxx 某站接下來的班次
//
// 金鑰只放 server 端環境變數 TDX_CLIENT_ID / TDX_CLIENT_SECRET（Pages secret），
// 前端只打本站 API。缺金鑰 → 503，前端顯示文字備援。
// 回應都帶 Cache-Control，讓 Cloudflare 邊緣幫忙擋 TDX 額度：
// network 1 天、station 60 秒、trains 20 秒。

const TDX_BASE = "https://tdx.transportdata.tw/api/basic";
const TOKEN_URL =
  "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";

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

/* 用 Cache API 把 TDX 回應在邊緣留一段時間。TDX 免費額度很緊
   （連打幾次就 429），車站/路線這種幾乎不變的資料絕對不能每次請求
   都重打；時刻表留 120 秒、誤點留 45 秒、車站與路線留 1 天。 */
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

async function getTimetable(env) {
  return cachedJson("tdx/daily-timetable", 120, () =>
    tdxGet(env, "/v2/Rail/TRA/DailyTimetable/Today?$format=JSON"),
  );
}

async function getStations(env) {
  const rows = await cachedJson("tdx/stations", 86400, () =>
    tdxGet(env, "/v2/Rail/TRA/Station?$format=JSON"),
  );
  const map = new Map();
  for (const s of rows || []) {
    const pos = s.StationPosition || {};
    if (pos.PositionLon == null || pos.PositionLat == null) continue;
    map.set(String(s.StationID), {
      id: String(s.StationID),
      name: (s.StationName && s.StationName.Zh_tw) || String(s.StationID),
      lng: pos.PositionLon,
      lat: pos.PositionLat,
    });
  }
  return map;
}

function nameZh(obj, fallback) {
  return (obj && (obj.Zh_tw || obj.En)) || fallback || "";
}

async function handleNetwork(env) {
  const [stationMap, lineRows] = await Promise.all([
    getStations(env),
    cachedJson("tdx/station-of-line", 86400, () =>
      tdxGet(env, "/v2/Rail/TRA/StationOfLine?$format=JSON"),
    ),
  ]);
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
  return json(
    {
      ok: true,
      stations: [...stationMap.values()],
      lines: [...linesById.values()],
    },
    200,
    "public, max-age=86400, s-maxage=86400",
  );
}

function timeToMin(t) {
  if (!t) return null;
  const [h, m] = String(t).split(":").map((x) => parseInt(x, 10));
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

/* 一列車在時刻 t（分鐘）的位置：找它停靠站序中包住 t 的區間，
   在兩站座標間用時間比例線性插值（軌島式班表推算）。 */
function trainPosition(train, stationMap, t) {
  const stops = [];
  for (const st of train.StopTimes || []) {
    const s = stationMap.get(String(st.StationID));
    if (!s) continue;
    stops.push({
      station: s,
      arr: timeToMin(st.ArrivalTime),
      dep: timeToMin(st.DepartureTime),
    });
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

async function getLiveBoard(env) {
  // 誤點接不上不擋主功能：失敗就回空表。
  try {
    const rows = await cachedJson("tdx/train-live-board", 45, () =>
      tdxGet(env, "/v2/Rail/TRA/TrainLiveBoard?$format=JSON"),
    );
    const map = new Map();
    for (const r of rows || []) {
      map.set(String(r.TrainNo), {
        delay: Number(r.DelayTime) || 0,
        stationName: nameZh(r.StationName, ""),
      });
    }
    return map;
  } catch {
    return new Map();
  }
}

async function handleTrains(env) {
  const [stationMap, timetable, live] = await Promise.all([
    getStations(env),
    getTimetable(env),
    getLiveBoard(env),
  ]);
  const nowMin = taipeiNowMin();
  const trains = [];
  for (const train of timetable || []) {
    const info = train.DailyTrainInfo || train.TrainInfo || {};
    // 凌晨時段會有前一服務日跨夜車：先用今天分鐘數找，找不到再 +1440 試。
    let pos = trainPosition(train, stationMap, nowMin);
    if (!pos && nowMin < 300) pos = trainPosition(train, stationMap, nowMin + 1440);
    if (!pos) continue;
    const no = String(info.TrainNo || "");
    const liveInfo = live.get(no);
    trains.push({
      no,
      type: nameZh(info.TrainTypeName, ""),
      from: nameZh(info.StartingStationName, ""),
      to: nameZh(info.EndingStationName, ""),
      lng: Math.round(pos.lng * 1e5) / 1e5,
      lat: Math.round(pos.lat * 1e5) / 1e5,
      status: pos.status,
      atStation: pos.atStation,
      nextStation: pos.nextStation,
      delay: liveInfo ? liveInfo.delay : null,
    });
  }
  return json(
    { ok: true, at: new Date().toISOString(), count: trains.length, trains },
    200,
    "public, max-age=20, s-maxage=20",
  );
}

async function handleStation(env, url) {
  const id = url.searchParams.get("id");
  if (!id) {
    return json({ ok: false, error: "missing_id" }, 400, "no-store");
  }
  const [timetable, live] = await Promise.all([
    getTimetable(env),
    getLiveBoard(env),
  ]);
  const nowMin = taipeiNowMin();
  const deps = [];
  for (const train of timetable || []) {
    const info = train.DailyTrainInfo || train.TrainInfo || {};
    for (const st of train.StopTimes || []) {
      if (String(st.StationID) !== String(id)) continue;
      const dep = timeToMin(st.DepartureTime);
      if (dep == null) continue;
      // 跨夜車的時間可能 >= 1440；跟 nowMin 比較時一起正規化。
      let rel = dep;
      if (rel - nowMin > 720) rel -= 1440;
      if (rel - nowMin < -720 && nowMin < 300) rel += 1440;
      if (rel < nowMin - 5) continue;
      const no = String(info.TrainNo || "");
      const liveInfo = live.get(no);
      deps.push({
        no,
        type: nameZh(info.TrainTypeName, ""),
        to: nameZh(info.EndingStationName, ""),
        dep: st.DepartureTime ? String(st.DepartureTime).slice(0, 5) : "",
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

export async function onRequestGet(context) {
  const { env } = context;
  const url = new URL(context.request.url);
  if (!env.TDX_CLIENT_ID || !env.TDX_CLIENT_SECRET) return notConfigured();
  const sub = url.pathname.replace(/^\/api\/rail\/?/, "");
  try {
    if (sub === "network") return await handleNetwork(env);
    if (sub === "trains") return await handleTrains(env);
    if (sub === "station") return await handleStation(env, url);
    return json({ ok: false, error: "not_found" }, 404, "no-store");
  } catch (e) {
    return json(
      { ok: false, error: "tdx_upstream", message: String((e && e.message) || e) },
      502,
      "no-store",
    );
  }
}
