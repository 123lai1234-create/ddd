// 垃圾車（清運點 + 即時車輛）——2026-12-21 使用者核准，地圖圖層＋
// LINE 查詢共用這一支。照「DB 先行」：清運點全量同步進
// rail_snapshots（key 'garbage:points'，24h TTL），端點只讀快照再篩；
// 即時車輛快照 60 秒（key 'garbage:live'）。上游都是免金鑰開放資料：
//   台北市 data.taipei「垃圾清運路線」CSV（班表式，無即時 GPS）
//   新北市 data.ntpc.gov.tw「垃圾車清運路線」JSON（每日更新）
//   新北市 data.ntpc.gov.tw「垃圾清運車輛所在位置」JSON（每 2 分鐘）
// 2026-12-24 全台擴張（使用者核准）：新來源逐一隔離，任一失敗只跳過
// 該市、不拖垮雙北：
//   台南市 data.tainan.gov.tw SOA「臺南市垃圾清運點資料」JSON（約 14k 點）
//   台南市 data.tainan.gov.tw SOA「臺南市垃圾車GPS資料」JSON（即時車）
//   台中市 datacenter「臺中市垃圾清運及資源回收車動態資訊」JSON（即時車）
//   高雄市 data.kcg.gov.tw 逐區「垃圾清運路線及時間」JSON（清運點；
//     無逐點收運日，都會區比照台北全市遮罩、山區三區 g=0 只進 DB 不畫點）
//   宜蘭縣 opendata.ilepb.gov.tw「宜蘭垃圾車APP清運點」CSV（垃圾/回收同班）
//
// 端點（GET /api/garbage）：
//   ?mode=points&bbox=lng0,lat0,lng1,lat1  視窗內清運點（上限 1200，附 total）
//   ?mode=live                             出勤中車輛（新北/台中/台南）
//   ?mode=nearest&lat=&lng=&limit=3        最近清運點＋今天/下一班（LINE 用）
//
// 清運點正規化欄位：{c:'T'|'N'|'TN'|'KH'|'YL', d 行政區, v 里, n 地點,
//   la, lo, r 路線, t 到達 'HH:MM', t2 離開（僅台北）, g/rc/fs 星期遮罩
//   （bit0=週一…bit6=週日，g 垃圾、rc 回收、fs 廚餘；遮罩 0 表示無資料
//   不要亂 claim；高雄山區三區 g=0 是「班表不同、第一版不畫點」的標記）}

import { getRailSnapshot } from "../_lib/rail-db.js";

const NTPC_ROUTES =
  "https://data.ntpc.gov.tw/api/datasets/EDC3AD26-8AE7-4916-A00B-BC6048D19BF8/json";
const NTPC_LIVE =
  "https://data.ntpc.gov.tw/api/datasets/28AB4122-60E1-4065-98E5-ABCCB69AACA6/json";
const TPE_CSV =
  "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=a6e90031-7ec4-4089-afb5-361a4efe7202";
const TN_POINTS_API =
  "https://soa.tainan.gov.tw/Api/Service/Get/84df8cd6-8741-41ed-919c-5105a28ecd6d";
const TN_LIVE_API =
  "https://soa.tainan.gov.tw/Api/Service/Get/2c8a70d5-06f2-4353-9e92-c40d33bcd969";
const TC_LIVE_DL =
  "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=c923ad20-2ec6-43b9-b3ab-54527e99f7bc";
const YL_POINTS_CSV =
  "https://opendata.ilepb.gov.tw/ILEPB04004?format=csv&media=file";
const KH_API = "https://openapi.kcg.gov.tw/Api/Service/Get/";
/* 高雄逐區資料集（data.gov.tw 107033 起逐區一集，資源 UUID 與
   data.kcg.gov.tw/File/DirectDownload 同一顆）。2026-12-24 列舉自
   data.gov.tw 各區資料集頁（掃 106980–107180，共 30 區）；缺的區
   （前鎮、永安、大社、阿蓮、美濃、內門、六龜、桃源、茂林、那瑪夏）
   查無同名資料集頁，未列。 */
const KH_DISTRICTS = [
  ["前金區", "1ab01cc5-13f1-435c-b3df-55ba1899f7fc"],
  ["苓雅區", "6cb25697-b1e3-4dad-9221-3348e42950d2"],
  ["梓官區", "1bbbf953-5758-4d93-97ab-601cac7353b7"],
  ["燕巢區", "eb2de68e-6a47-4635-b059-3eab7948d8a7"],
  ["茄萣區", "f313b733-ce41-40d3-8dab-62145770f763"],
  ["林園區", "53fa3c3d-19a6-4bed-b864-9ae8e3734f7b"],
  ["杉林區", "e983ab14-395e-438d-858c-b5da32592c10"],
  ["南鳳山區", "13d70f9a-b426-4b6e-a056-fd611171a645"],
  ["岡山區", "4c170a24-5124-48a0-ba2f-3d3870a6bfc6"],
  ["甲仙區", "28d23cf4-4b41-43d7-ad2e-57ab1b13470f"],
  ["仁武區", "9854e42e-f38e-416c-915b-df480a102a12"],
  ["左營區", "229f7031-13a9-410b-9586-3ce04539dd62"],
  ["田寮區", "7392cdeb-d7fe-4913-a528-ff7fea13c031"],
  ["北鳳山區", "7650abef-10ae-43b8-b584-a678fbfb43cd"],
  ["小港區", "2e9d826c-756b-47be-8ee0-1406329bc319"],
  ["大樹區", "4a8ff3de-043e-40c3-8337-8f9d30a82375"],
  ["大寮區", "ef7e61e0-1e88-4b74-bf26-84defbb32917"],
  ["三民東區", "a1e813f1-ae52-4b22-9fa7-e15512e41186"],
  ["三民西區", "7ce09ffa-17e1-4f1a-ab72-3d55ca95b2e5"],
  ["鹽埕區", "cc1a20ad-5731-46c2-ae8c-4375e138bf2c"],
  ["彌陀區", "b35ae5f6-c622-4a42-9a7b-08adfc43dea0"],
  ["橋頭區", "0c7c97e7-2b7f-4bec-bc1d-0cbfbff346f3"],
  ["旗津區", "885c8c43-3c72-4c45-ab9a-8f466ef3ec98"],
  ["旗山區", "11b45c9e-d5ef-4abc-a970-82a03d4fe758"],
  ["鼓山區", "89cdab3d-b395-46cc-a1d3-086b3f195e32"],
  ["路竹區", "888f41a8-e5cd-4ae5-8855-86e746fa52dc"],
  ["楠梓區", "3bf0099f-c848-4983-b238-d99ce9632cec"],
  ["新興區", "6bbc7e64-054b-4df0-a7f2-5789d1801496"],
  ["湖內區", "5888b615-2c27-411f-9153-15e1fae45bb6"],
  ["鳥松區", "eb7ef936-6cc3-41f7-9c2f-934fdb503802"],
];
/* 高雄山區三區班表與都會區不同（HWMS 實證），第一版只進 DB 不畫點。 */
const KH_MOUNTAIN = new Set(["桃源區", "茂林區", "那瑪夏區"]);
const CITY_NAME = { T: "臺北市", N: "新北市", TN: "臺南市", KH: "高雄市", YL: "宜蘭縣" };

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const DAY_LABEL = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
// 台北固定停收週三、週日（CSV 無星期欄，照環保局行之有年的班表）
const TPE_GARBAGE_MASK = (1 << 0) | (1 << 1) | (1 << 3) | (1 << 4) | (1 << 5);
// 高雄都會區同樣週三、週日停收（HWMS 都會路線實證多為一二四五六）
const KH_GARBAGE_MASK = TPE_GARBAGE_MASK;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function fetchUp(url, asText) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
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

/* 中文星期字串 → 遮罩："一、二、四、六"、"週一、週四"、"1,4"、"每日"。 */
const CN_DAY_BIT = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 };
function maskOfDays(s) {
  const str = String(s || "");
  if (!str) return 0;
  if (str.includes("每日") || str.includes("每天")) return 0x7f;
  let m = 0;
  for (const ch of str) {
    if (CN_DAY_BIT[ch] !== undefined) m |= 1 << CN_DAY_BIT[ch];
    else if (ch >= "1" && ch <= "7") m |= 1 << (Number(ch) - 1);
  }
  return m;
}

/* 欄位大小寫/中英混雜的上游 → 依序取第一個非空值。 */
function pick(obj, ...keys) {
  for (const k of keys) {
    const v = obj ? obj[k] : undefined;
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return "";
}

function normTime(s) {
  const m = String(s || "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return m[1].padStart(2, "0") + ":" + m[2];
}

/* 全台服務範圍（含澎湖/金門/連江）；雙北既有點位不受影響。 */
function inServiceArea(la, lo) {
  return la > 21.8 && la < 26.4 && lo > 118.0 && lo < 122.1;
}

/* 逐市行政區範圍守門：來源資料有同名街道 geocoding 誤配（高雄點被配到
   台北同名街道），全台範圍擋不住；逐市再擋一層，範圍外直接丟棄。 */
const CITY_BBOX = {
  KH: { la: [22.45, 23.50], lo: [120.05, 121.10] },
  TN: { la: [22.55, 23.45], lo: [119.95, 120.70] },
  YL: { la: [24.25, 25.12], lo: [121.15, 122.05] },
};
function inCityBBox(city, la, lo) {
  const b = CITY_BBOX[city];
  if (!b) return true;
  return la >= b.la[0] && la <= b.la[1] && lo >= b.lo[0] && lo <= b.lo[1];
}

function round5(v) {
  return Math.round(v * 1e5) / 1e5;
}

/* 台南清運點：AREA/ROUTEID/ROUTEORDER/VILLAGE/POINTNAME/TIME/
   LONGITUDE/LATITUDE/WORKDAY/RECYCLEDAY；無廚餘欄 → fs=0、無 t2。 */
async function buildTainanPoints() {
  const raw = await fetchUp(TN_POINTS_API);
  const rows = Array.isArray(raw) ? raw : raw && raw.data; // SOA 實際回包封 {data:[...]}（2026-12-24 桌機實測）
  if (!Array.isArray(rows)) return [];
  const pts = [];
  for (const r of rows) {
    const la = parseFloat(pick(r, "LATITUDE", "latitude"));
    const lo = parseFloat(pick(r, "LONGITUDE", "longitude"));
    const t = normTime(pick(r, "TIME", "time"));
    if (!Number.isFinite(la) || !Number.isFinite(lo) || !t || !inServiceArea(la, lo) || !inCityBBox("TN", la, lo)) continue;
    pts.push({
      c: "TN", d: pick(r, "AREA", "area"), v: pick(r, "VILLAGE", "village"),
      n: pick(r, "POINTNAME", "pointname"),
      la: round5(la), lo: round5(lo),
      r: pick(r, "ROUTEID", "routeid") ? "路線 " + pick(r, "ROUTEID", "routeid") : "",
      t, g: maskOfDays(pick(r, "WORKDAY", "workday")),
      rc: maskOfDays(pick(r, "RECYCLEDAY", "recycleday")), fs: 0,
    });
  }
  return pts;
}

/* 高雄清運點：逐區資料集（Seq/責任區/車次/回收日/停留時間/停留地點/
   行政區/村里/經度/緯度）。無逐點收運日 → 都會區全市遮罩、山區三區
   g=0 只進 DB；回收日欄解析成 rc，解析不到就 0（不亂 claim）。 */
async function buildKaohsiungPoints() {
  const chunks = await Promise.all(KH_DISTRICTS.map(async ([district, rid]) => {
    try {
      const data = await fetchUp(KH_API + rid);
      const rows = Array.isArray(data) ? data
        : (data && Array.isArray(data.data) ? data.data : []);
      const pts = [];
      for (const r of rows) {
        const la = parseFloat(pick(r, "緯度", "LATITUDE", "latitude"));
        const lo = parseFloat(pick(r, "經度", "LONGITUDE", "longitude"));
        const t = normTime(pick(r, "停留時間", "TIME", "time"));
        if (!Number.isFinite(la) || !Number.isFinite(lo) || !t || !inServiceArea(la, lo) || !inCityBBox("KH", la, lo)) continue;
        const d = pick(r, "行政區") || district;
        pts.push({
          c: "KH", d, v: pick(r, "村里"), n: pick(r, "停留地點"),
          la: round5(la), lo: round5(lo),
          r: pick(r, "車次") || pick(r, "責任區"), t,
          g: KH_MOUNTAIN.has(d) ? 0 : KH_GARBAGE_MASK,
          rc: maskOfDays(pick(r, "回收日")), fs: 0,
        });
      }
      return pts;
    } catch {
      return []; // 單區失敗只跳過該區
    }
  }));
  return chunks.flat();
}

/* 宜蘭清運點：CSV（星期,鄉鎮市,站序,表定時間,車號,路線名稱,清運點
   名稱,緯度,經度），一列 = 一站點的一個收運日；同站點同時間跨日合
   併成一筆、g 由星期欄（1=週一…7=週日）組成。垃圾與回收同班次（縣
   府資料只有一個星期欄）→ rc=g；無廚餘欄 → fs=0。座標原生 WGS84。 */
async function buildYilanPoints() {
  const text = await fetchUp(YL_POINTS_CSV, true);
  const rows = parseCsv(text.replace(/^\ufeff/, ""));
  const byKey = new Map();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.length < 9) continue;
    const day = parseInt(r[0], 10);
    const la = parseFloat(r[7]);
    const lo = parseFloat(r[8]);
    const t = normTime(r[3]);
    if (!(day >= 1 && day <= 7) || !Number.isFinite(la) || !Number.isFinite(lo) ||
        !t || !inServiceArea(la, lo) || !inCityBBox("YL", la, lo)) continue;
    const key = [r[1], r[5], r[2], r[6], r[3]].join("|");
    let p = byKey.get(key);
    if (!p) {
      p = {
        c: "YL", d: String(r[1] || "").replace(/清潔隊$/, ""), v: "",
        n: r[6] || "", la: round5(la), lo: round5(lo),
        r: r[5] || "", t, g: 0, rc: 0, fs: 0,
      };
      byKey.set(key, p);
    }
    p.g |= 1 << (day - 1);
    p.rc = p.g;
  }
  return [...byKey.values()];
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
      if (!Number.isFinite(la) || !Number.isFinite(lo) || !t || !inServiceArea(la, lo)) continue;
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
    if (!Number.isFinite(la) || !Number.isFinite(lo) || !t || !inServiceArea(la, lo)) continue;
    pts.push({
      c: "T", d: r[0] || "", v: r[1] || "", n: r[9] || "",
      la: Math.round(la * 1e5) / 1e5, lo: Math.round(lo * 1e5) / 1e5,
      r: ((r[5] || "") + " " + (r[6] || "")).trim(), t, t2,
      g: TPE_GARBAGE_MASK, rc: 0, fs: 0,
    });
  }
  // 全台擴張來源：逐一隔離，失敗只跳過該市（雙北語意不變）。
  const extra = await Promise.all([
    buildTainanPoints().catch(() => []),
    buildKaohsiungPoints().catch(() => []),
    buildYilanPoints().catch(() => []),
  ]);
  for (const arr of extra) pts.push(...arr);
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

async function buildNtpcLive() {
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
        city: "新北市" + (r.cityname || ""), la, lo, time: r.time || "",
      });
    }
    if (rows.length < 1000) break;
  }
  return trucks;
}

/* 台中即時車：lineid/car/time/location/X/Y。座標系守門——只收 WGS84
   經緯度範圍的值；若上游是 TWD97 平面座標（數十萬級）會整批被濾掉、
   該市即時車為空，不畫錯點（2026-12-24 本機環境連不上 datacenter
   抽樣，改由程式端守門＋部署後逐市驗筆數）。 */
async function buildTaichungLive() {
  const data = await fetchUp(TC_LIVE_DL);
  const rows = Array.isArray(data) ? data
    : (data && Array.isArray(data.data) ? data.data : []);
  const trucks = [];
  for (const r of rows) {
    const lo = parseFloat(pick(r, "X", "x"));
    const la = parseFloat(pick(r, "Y", "y"));
    if (!Number.isFinite(la) || !Number.isFinite(lo) ||
        la < 21.5 || la > 26.5 || lo < 118 || lo > 122.5) continue;
    trucks.push({
      car: pick(r, "car", "CAR"), line: pick(r, "lineid", "LINEID"),
      loc: pick(r, "location", "LOCATION"), city: "臺中市",
      la, lo, time: pick(r, "time", "TIME"),
    });
  }
  return trucks;
}

/* 台南即時車：linid/car/time/location/x/y（WGS84，已抽樣驗證）。 */
async function buildTainanLive() {
  const raw = await fetchUp(TN_LIVE_API);
  const rows = Array.isArray(raw) ? raw : raw && raw.data; // 同上，SOA 包封
  if (!Array.isArray(rows)) return [];
  const trucks = [];
  for (const r of rows) {
    const lo = parseFloat(pick(r, "x", "X"));
    const la = parseFloat(pick(r, "y", "Y"));
    if (!Number.isFinite(la) || !Number.isFinite(lo) ||
        la < 21.5 || la > 26.5 || lo < 118 || lo > 122.5) continue;
    trucks.push({
      car: pick(r, "car", "CAR"), line: pick(r, "linid", "LINEID"),
      loc: pick(r, "location", "LOCATION"), city: "臺南市",
      la, lo, time: pick(r, "time", "TIME"),
    });
  }
  return trucks;
}

async function buildLive() {
  const [ntpc, tc, tn] = await Promise.all([
    buildNtpcLive(),
    buildTaichungLive().catch(() => []),
    buildTainanLive().catch(() => []),
  ]);
  return { trucks: [...ntpc, ...tc, ...tn], at: Date.now() };
}

/* 桌機種子中繼（LINE 後端）：CF 抓不到的來源（台南/高雄/宜蘭清運點、
   台中/台南即時車）改由桌機（台灣 IP）抓取正規化後送進中繼，這裡讀回
   併入。種子是政府公開資料的轉載；中繼或桌機不在時自動缺席、不影響
   雙北。2026-12-24 使用者核准此架構。 */
const SEED_URL = "https://line-bot-api-sxhz.onrender.com/api/garbage-seed.json";
const SEED_POINT_CITIES = new Set(["TN", "KH", "YL"]);
async function loadSeed() {
  const d = await fetchUp(SEED_URL);
  return {
    points: Array.isArray(d.points) ? d.points : [],
    pointsAt: d.pointsAt || null,
    trucks: Array.isArray(d.trucks) ? d.trucks : [],
    liveAt: d.liveAt || null,
  };
}
async function readSeed(env, context) {
  const s = await getRailSnapshot(env, context, "garbage:seed", 300, loadSeed, { optional: true });
  return s.data || null;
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
      const snap = await getRailSnapshot(env, context, "garbage:live:v2", 60, buildLive, { optional: true });
      if (!snap.data) return json({ ok: false, error: "live unavailable" }, 503);
      let trucks = snap.data.trucks;
      const seed = await readSeed(env, context);
      // 種子即時車只認 10 分鐘內的新鮮度：桌機關機就自動缺席。
      if (seed && seed.liveAt && Date.now() - seed.liveAt < 10 * 60 * 1000 && seed.trucks.length) {
        trucks = trucks.concat(seed.trucks);
      }
      return json({ ok: true, at: snap.data.at, trucks });
    }
    const snap = await getRailSnapshot(env, context, "garbage:points:v3", 86400, buildPoints);
    const seed = await readSeed(env, context);
    let all = seed && seed.points.length
      ? snap.data.points.concat(seed.points.filter((p) => SEED_POINT_CITIES.has(p.c)))
      : snap.data.points;
    // 種子城市（台南/高雄/宜蘭）的點位同時存在於快照與種子裡，concat 會重複兩份：
    // 以 (c, la, lo, n, t) 複合鍵去重，避免點位重疊與 total 筆數灌水。
    {
      const seen = new Set();
      all = all.filter((p) => {
        const k = `${p.c}|${p.la}|${p.lo}|${p.n}|${p.t}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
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
        timeLeave: p.t2 || null, city: CITY_NAME[p.c] || "",
        dist, ...pointStatus(p, now),
      }));
      return json({ ok: true, results });
    }
    return json({ ok: false, error: "unknown mode" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 503);
  }
}
