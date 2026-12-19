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
//
// 台北模式（2026-12-20 加，同一個 handler 加 sub 路由，台鐵三條不動）：
// GET /api/rail/metro/network  北捷路網（Station + StationOfLine + Line）
// GET /api/rail/metro/board    北捷即時看板彙總（各站最近班次 + 有車站數）
// GET /api/rail/metro/station?id=<站名或站碼> 某站班次（無即時資料退首末班）
// GET /api/rail/bus/positions  雙北公車即時位置（A1 + A2 最近站牌 join）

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

/* ════════════════ 台北模式：北捷 ════════════════
   端點形狀比照 LINE 機器人 metro.ts／metro-repo.ts 的 2026-12-19 實測查證：
   LiveBoard 的 EstimateTime 單位是「分鐘」（≤0＝即將進站），而且只列
   即將進站的車、查無筆數是常態 → 一律退 FirstLastTimetable 首末班備援。 */

const METRO_FALLBACK_COLORS = {
  BR: "#C48C31", // 文湖
  R: "#E3002C", // 淡水信義
  G: "#008659", // 松山新店
  O: "#F8B61C", // 中和新蘆
  BL: "#0070BD", // 板南
  Y: "#FFDB00", // 環狀
};

function metroColor(lineId, raw) {
  let c = raw ? String(raw).trim() : "";
  if (c && c[0] !== "#") c = "#" + c;
  if (/^#[0-9a-fA-F]{6}$/.test(c)) return c;
  return METRO_FALLBACK_COLORS[lineId] || "#3a2f2a";
}

async function getMetroStationsRaw(env) {
  return cachedJson("tdx/metro/stations", 86400, () =>
    tdxGet(env, "/v2/Rail/Metro/Station/TRTC?$format=JSON"),
  );
}

async function getMetroStationOfLineRaw(env) {
  return cachedJson("tdx/metro/station-of-line", 86400, () =>
    tdxGet(env, "/v2/Rail/Metro/StationOfLine/TRTC?$format=JSON"),
  );
}

async function getMetroLinesRaw(env) {
  // Line 端點拿不到也不要擋主功能：名字退 StationOfLine、顏色退官方色表。
  try {
    return await cachedJson("tdx/metro/lines", 86400, () =>
      tdxGet(env, "/v2/Rail/Metro/Line/TRTC?$format=JSON"),
    );
  } catch {
    return [];
  }
}

/* 站碼 → {id, name, lng, lat}；同名站（轉乘）另外依站名合併成一個點，
   合併點的 id 直接用站名，前端點站時把站名當 id 傳回來查班次。 */
function buildMetroStations(rows) {
  const byId = new Map();
  for (const s of rows || []) {
    const pos = s.StationPosition || {};
    if (!s.StationID || pos.PositionLon == null || pos.PositionLat == null) continue;
    byId.set(String(s.StationID), {
      id: String(s.StationID),
      name: nameZh(s.StationName, String(s.StationID)),
      lng: pos.PositionLon,
      lat: pos.PositionLat,
    });
  }
  const byName = new Map();
  for (const s of byId.values()) {
    let g = byName.get(s.name);
    if (!g) {
      g = { id: s.name, name: s.name, lng: s.lng, lat: s.lat, ids: [], lines: [] };
      byName.set(s.name, g);
    }
    g.ids.push(s.id);
  }
  return { byId, byName };
}

async function handleMetroNetwork(env) {
  const [stationRows, solRows, lineRows] = await Promise.all([
    getMetroStationsRaw(env),
    getMetroStationOfLineRaw(env),
    getMetroLinesRaw(env),
  ]);
  const { byId, byName } = buildMetroStations(stationRows);

  const lineMeta = new Map();
  for (const l of lineRows || []) {
    if (!l.LineID) continue;
    lineMeta.set(String(l.LineID), {
      name: nameZh(l.LineName, String(l.LineID)),
      color: l.LineColor,
    });
  }

  // 同一 LineID 若有多筆 StationOfLine（方向分列），取站數最多的那筆建折線。
  const bestRowByLine = new Map();
  for (const row of solRows || []) {
    const lineId = String(row.LineID || "");
    if (!lineId) continue;
    const prev = bestRowByLine.get(lineId);
    if (!prev || (row.Stations || []).length > (prev.Stations || []).length) {
      bestRowByLine.set(lineId, row);
    }
  }

  const lines = [];
  for (const [lineId, row] of bestRowByLine) {
    const stops = (row.Stations || [])
      .slice()
      .sort((a, b) => (a.Sequence || 0) - (b.Sequence || 0));
    const path = [];
    const names = [];
    for (const st of stops) {
      const s = byId.get(String(st.StationID));
      if (!s) continue;
      path.push([s.lng, s.lat]);
      names.push(s.name);
      const g = byName.get(s.name);
      if (g && !g.lines.includes(lineId)) g.lines.push(lineId);
    }
    if (path.length < 2) continue;
    const meta = lineMeta.get(lineId) || {};
    lines.push({
      id: lineId,
      name: meta.name || nameZh(row.LineName, lineId),
      color: metroColor(lineId, meta.color),
      stations: names,
      path,
    });
  }

  const lineNameById = new Map(lines.map((l) => [l.id, l.name]));
  const stations = [...byName.values()].map((g) => ({
    id: g.id,
    name: g.name,
    lng: g.lng,
    lat: g.lat,
    lines: g.lines.map((id) => lineNameById.get(id) || id),
  }));

  return json(
    { ok: true, stations, lines },
    200,
    "public, max-age=86400, s-maxage=86400",
  );
}

async function getMetroLiveBoard(env) {
  // 看板接不上不擋主功能：失敗就回空表，前端退首末班。
  try {
    const rows = await cachedJson("tdx/metro/live-board", 30, () =>
      tdxGet(env, "/v2/Rail/Metro/LiveBoard/TRTC?$format=JSON"),
    );
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/* LiveBoard 全表依「站名」分組：每站每個方向（終點）只留最近一班。 */
async function buildMetroBoard(env) {
  const [stationRows, board] = await Promise.all([
    getMetroStationsRaw(env),
    getMetroLiveBoard(env),
  ]);
  const { byId } = buildMetroStations(stationRows);
  const byStation = new Map(); // name -> Map(destKey -> entry)
  for (const r of board) {
    const st = byId.get(String(r.StationID || ""));
    if (!st) continue;
    const destName = nameZh(r.DestinationStationName, "");
    const headSign = r.TripHeadSign || (destName ? "往" + destName : "");
    const key = String(r.LineID || "") + "|" + (destName || headSign);
    let dirs = byStation.get(st.name);
    if (!dirs) {
      dirs = new Map();
      byStation.set(st.name, dirs);
    }
    const est = typeof r.EstimateTime === "number" ? r.EstimateTime : null;
    const prev = dirs.get(key);
    if (!prev || (est != null && (prev.estimateMin == null || est < prev.estimateMin))) {
      dirs.set(key, {
        lineId: String(r.LineID || ""),
        headSign,
        destName,
        estimateMin: est,
      });
    }
  }
  const stations = [...byStation.entries()].map(([name, dirs]) => ({
    name,
    next: [...dirs.values()].sort((a, b) => {
      const x = a.estimateMin == null ? 9999 : a.estimateMin;
      const y = b.estimateMin == null ? 9999 : b.estimateMin;
      return x - y;
    }),
  }));
  return { stations, liveStationCount: stations.length };
}

async function handleMetroBoard(env) {
  const { stations, liveStationCount } = await buildMetroBoard(env);
  return json(
    { ok: true, at: new Date().toISOString(), liveStationCount, stations },
    200,
    "public, max-age=30, s-maxage=30",
  );
}

const WEEKDAY_KEYS = [
  "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
];

function taipeiWeekdayIdx() {
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    weekday: "short",
  }).format(new Date());
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}

async function handleMetroStation(env, url) {
  const q = url.searchParams.get("id");
  if (!q) {
    return json({ ok: false, error: "missing_id" }, 400, "no-store");
  }
  const stationRows = await getMetroStationsRaw(env);
  const { byId, byName } = buildMetroStations(stationRows);
  // id 可以是合併站名，也可以是單一站碼。
  let group = byName.get(q);
  if (!group && byId.has(q)) {
    const s = byId.get(q);
    group = byName.get(s.name);
  }
  if (!group) {
    return json({ ok: false, error: "unknown_station" }, 404, "no-store");
  }

  const { stations } = await buildMetroBoard(env);
  const mine = stations.find((s) => s.name === group.name);
  if (mine && mine.next.length) {
    return json(
      { ok: true, station: group.name, next: mine.next },
      200,
      "public, max-age=30, s-maxage=30",
    );
  }

  // 查無即時班次是常態 → 退首末班車，不讓使用者撲空。
  let firstLast = [];
  try {
    const rows = await cachedJson("tdx/metro/first-last", 86400, () =>
      tdxGet(env, "/v2/Rail/Metro/FirstLastTimetable/TRTC?$format=JSON"),
    );
    const wdKey = WEEKDAY_KEYS[taipeiWeekdayIdx()];
    const idSet = new Set(group.ids);
    const seen = new Set();
    for (const r of rows || []) {
      if (!idSet.has(String(r.StationID || ""))) continue;
      if (!r.FirstTrainTime || !r.LastTrainTime) continue;
      const sd = r.ServiceDay || {};
      // 有給 ServiceDay 且今天不服務的跳過；沒給就照收。
      if (Object.keys(sd).length && wdKey && sd[wdKey] === false) continue;
      const destName = nameZh(r.DestinationStationName, "");
      const headSign = r.TripHeadSign || (destName ? "往" + destName : "");
      const key = String(r.LineID || "") + "|" + headSign + "|" + r.FirstTrainTime;
      if (seen.has(key)) continue;
      seen.add(key);
      firstLast.push({
        lineId: String(r.LineID || ""),
        headSign,
        destName,
        first: String(r.FirstTrainTime).slice(0, 5),
        last: String(r.LastTrainTime).slice(0, 5),
      });
    }
  } catch {
    firstLast = [];
  }
  return json(
    { ok: true, station: group.name, next: [], fallback: "firstlast", firstLast },
    200,
    "public, max-age=30, s-maxage=30",
  );
}

/* ════════════════ 台北模式：雙北公車 ════════════════
   A1 RealTimeByFrequency 只有位置沒有下一站；「最近站牌」用 A2
   RealTimeNearStop 以車牌 join 近似（A2EventType 0=停靠中、1=已離站，
   兩種都代表最近的那一站）。欄位一律 $select 修剪，雙北全量很大。 */

const BUS_CITIES = ["Taipei", "NewTaipei"];

async function handleBusPositions(env) {
  const perCity = await Promise.all(
    BUS_CITIES.map(async (city) => {
      try {
        const [a1, a2] = await Promise.all([
          cachedJson("tdx/bus/a1/" + city, 25, () =>
            tdxGet(
              env,
              "/v2/Bus/RealTimeByFrequency/City/" +
                city +
                "?$select=PlateNumb,RouteName,Direction,BusPosition,GPSTime&$format=JSON",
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
        return { a1: Array.isArray(a1) ? a1 : [], a2: Array.isArray(a2) ? a2 : [] };
      } catch {
        return { a1: [], a2: [] };
      }
    }),
  );

  const buses = [];
  for (const { a1, a2 } of perCity) {
    const stopByPlate = new Map();
    for (const r of a2) {
      if (!r.PlateNumb || stopByPlate.has(r.PlateNumb)) continue;
      const stop = nameZh(r.StopName, "");
      if (stop) stopByPlate.set(r.PlateNumb, stop);
    }
    for (const r of a1) {
      const pos = r.BusPosition || {};
      if (!r.PlateNumb || pos.PositionLon == null || pos.PositionLat == null) continue;
      buses.push({
        plate: String(r.PlateNumb),
        route: nameZh(r.RouteName, ""),
        dir: typeof r.Direction === "number" ? r.Direction : null,
        lng: Math.round(pos.PositionLon * 1e5) / 1e5,
        lat: Math.round(pos.PositionLat * 1e5) / 1e5,
        nextStop: stopByPlate.get(r.PlateNumb) || null,
      });
    }
  }
  return json(
    { ok: true, at: new Date().toISOString(), count: buses.length, buses },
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
    if (sub === "network") return await handleNetwork(env);
    if (sub === "trains") return await handleTrains(env);
    if (sub === "station") return await handleStation(env, url);
    if (sub === "metro/network") return await handleMetroNetwork(env);
    if (sub === "metro/board") return await handleMetroBoard(env);
    if (sub === "metro/station") return await handleMetroStation(env, url);
    if (sub === "bus/positions") return await handleBusPositions(env);
    return json({ ok: false, error: "not_found" }, 404, "no-store");
  } catch (e) {
    return json(
      { ok: false, error: "tdx_upstream", message: String((e && e.message) || e) },
      502,
      "no-store",
    );
  }
}
