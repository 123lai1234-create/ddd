/**
 * railmap.js — 首頁不說樂園「台灣鐵道地圖」（軌島式 v1）
 *
 * MapLibre GL（jsDelivr CDN 動態載入）+ OpenFreeMap 免費圖磚（免金鑰）。
 * 資料只打本站 /api/rail/*（Pages Function 代理 TDX，金鑰在 server 端）：
 *   /api/rail/network  車站 + 路線折線
 *   /api/rail/trains   依當日時刻表推算的列車位置（每 20 秒更新）
 *   /api/rail/station  點車站看接下來的班次
 *
 * 單一地圖（2026-12-21 改版）：台鐵全時顯示；捷運/輕軌/公車圖層依縮放
 * 自動出現——zoom ≥ 10.5 顯示捷運圖層、公車點 zoom ≥ 12 才畫（徽章 ≥13.5），
 * 拉遠自動隱藏，沒有模式切換。工具列是視角快跳（全台鈕＋城市下拉：
 * 2026-12-24 加城市切換、2026-12-27 擴充到公車資料涵蓋的全部縣市）。
 *   /api/rail/metro/network  捷運/輕軌路網（全台：北/桃/新北/台中/高雄，官方線色）
 *   /api/rail/metro/board    即時看板彙總（狀態列站數）＋ trains[]：
 *                            後端用看板推估的行駛列車（正要進哪站、從哪站來、
 *                            約幾分鐘到），前端放回線上讓它往站的方向推進；
 *                            某家在 TDX 沒有即時看板時，那家只有路網沒有車
 *   /api/rail/metro/station  點捷運站看班次（無即時資料退首末班）
 *   /api/rail/bus/positions  雙北公車即時位置（每 25 秒更新，前端以 plate 為
 *   /api/rail/bus/positions?city=<TDX City>  其他縣市公車（2026-12-24
 *   全台擴張：前端照地圖中心逐市載入、合併顯示，見 BUS_CITY_GROUPS）
 *                            單位補間滑行，樣本帶速度/方位時到點後外推 ≤15 秒）
 *
 * 趣味點（使用者點子）：每班車「載著」一樣遊樂設施，標記是帶設施 emoji 的
 * 圓徽章；哪班車載哪樣用車次編號雜湊穩定決定，同一班車永遠同一樣。
 *
 * 任何失敗（CDN 擋、WebGL 不可用、API 503/錯誤）→ 呼叫 onFail 顯示文字備援，
 * 不留一塊壞掉的地圖在首頁。
 */

const MAPLIBRE_JS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js';
const MAPLIBRE_CSS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css';
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/* 遊樂設施清單：跟首頁樂園同一組語彙，徽章小圖示不搶路線視覺。 */
export const RAIL_RIDES = [
    { id: 'ferris', emoji: '🎡', name: '摩天輪' },
    { id: 'carousel', emoji: '🎠', name: '旋轉木馬' },
    { id: 'coaster', emoji: '🎢', name: '雲霄飛車' },
    { id: 'pirate', emoji: '🏴‍☠️', name: '海盜船' },
    { id: 'teacup', emoji: '☕', name: '咖啡杯' },
    { id: 'balloon', emoji: '🎈', name: '熱氣球' },
];

/* 火車載的設施 → 站內頁面：跟首頁 3D 樂園同一組連結（樂園裡點設施
   也是跳同一個 url）。對照優先從同頁 DOM 的 .ride[data-ride-id] 錨點讀，
   樂園改連結時 popup 自動同步；讀不到才用這份備援。樂園沒有對應頁的
   海盜船/咖啡杯不在表裡 → popup 維持純文字。 */
const RIDE_URL_FALLBACK = {
    ferris: '/stock',
    carousel: '/about#notes',
    coaster: '/bio-lab/#protein-mpnn',
    balloon: '/music',
};

function rideUrlMap() {
    const map = { ...RIDE_URL_FALLBACK };
    for (const a of document.querySelectorAll('.ride[data-ride-id]')) {
        const id = a.getAttribute('data-ride-id');
        const href = a.getAttribute('href');
        if (id && href) map[id] = href;
    }
    return map;
}

/* 車次編號 → 設施：簡單字串雜湊，穩定不亂跳。 */
export function rideForTrain(no) {
    const s = String(no || '');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return RAIL_RIDES[h % RAIL_RIDES.length];
}

let maplibrePromise = null;
function loadMaplibre() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    if (maplibrePromise) return maplibrePromise;
    maplibrePromise = new Promise((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = MAPLIBRE_CSS;
        document.head.appendChild(link);
        const script = document.createElement('script');
        script.src = MAPLIBRE_JS;
        script.onload = () => (window.maplibregl ? resolve(window.maplibregl) : reject(new Error('maplibre empty')));
        script.onerror = () => reject(new Error('maplibre load failed'));
        document.head.appendChild(script);
    });
    return maplibrePromise;
}

/* 把 emoji 畫成圓徽章（紙色底 + 墨線邊），註冊成 MapLibre icon。
   徽章 72px（@2x 概念 = 36 邏輯 px），symbol layer 依 zoom 顯示 20–32px，
   手機上點得到、看得清，又不至於蓋住路線。 */
function makeRideBadge(ride) {
    const size = 72;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fffdf6';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3a2f2a';
    ctx.stroke();
    ctx.font = '38px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ride.emoji, size / 2, size / 2 + 3);
    return ctx.getImageData(0, 0, size, size);
}

/* 公車分類（後端照路線名給 cat）：標籤＋代表色，跟火車分車種同一個概念。
   顏色是實心色、彼此分得開；一般公車沿用原本的橘色當基準色。 */
export const BUS_CATS = {
    trunk: { label: '幹線公車', color: '#d43d2a' },
    shuttle: { label: '捷運接駁', color: '#00897b' },
    mini: { label: '小巴', color: '#6d4c41' },
    citizen: { label: '市民小巴', color: '#7b1fa2' },
    free: { label: '新巴士', color: '#ec407a' },
    night: { label: '夜間公車', color: '#37474f' },
    highway: { label: '國道客運', color: '#2e7d32' },
    express: { label: '快速公車', color: '#1565c0' },
    normal: { label: '一般公車', color: '#e07b24' },
};

/* 照 cat 組 MapLibre match 表達式：valueFor(code, catDef) 給每一類的值。 */
function busCatMatch(valueFor, fallback) {
    const expr = ['match', ['get', 'cat']];
    for (const [code, c] of Object.entries(BUS_CATS)) expr.push(code, valueFor(code, c));
    expr.push(fallback);
    return expr;
}

/* 公車徽章：分類色圓角方塊＋公車圖示，跟台鐵的設施徽章同一套畫法，每類一張。
   低 zoom 用圓點就好（300 台糊成一團），放大才換徽章看得出是公車。 */
function makeBusBadge(color) {
    const size = 72;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const r = 18;
    ctx.beginPath();
    ctx.roundRect(6, 6, size - 12, size - 12, r);
    ctx.fillStyle = color || '#e07b24';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3a2f2a';
    ctx.stroke();
    ctx.font = '36px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🚌', size / 2, size / 2 + 3);
    return ctx.getImageData(0, 0, size, size);
}

/* 垃圾車徽章配色：idle 今天沒車/已過（灰）、today 今天還會來（琥珀）、
   soon 30 分內（橘紅）、live 新北出勤中（深紅）。 */
const TRUCK_BADGES = { idle: '#a8a29e', today: '#f08c00', soon: '#e8590c', live: '#d9480f' };

/* 垃圾車徽章：跟公車徽章同一套畫法（分類色圓角方塊＋車輛圖示），
   顏色照清運點的急迫度分三級＋出勤車一張，取代原本的純色圓點。 */
function makeTruckBadge(color) {
    const size = 72;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.roundRect(3, 3, size - 6, size - 6, 18);
    ctx.fillStyle = color || '#f08c00';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#3a2f2a';
    ctx.stroke();
    /* 台灣垃圾車（2026-12-23 使用者指定上網參考實車照片重畫）：環保局
       黃色平頭車——車頭跟車廂幾乎同高、前臉平、大擋風玻璃，車廂後上方
       有黑色升降機構、後下方是投入口。本機三種尺寸目視驗過才換上。 */
    const ink = '#3a2f2a';
    const yel = '#f7b500';
    const yelD = '#d99a00';
    ctx.fillStyle = yel; // 車廂
    ctx.beginPath(); ctx.roundRect(10, 13, 33, 33, 3); ctx.fill();
    ctx.strokeStyle = yelD; ctx.lineWidth = 2.5; // 車廂側板線
    ctx.beginPath(); ctx.moveTo(13, 29); ctx.lineTo(40, 29); ctx.stroke();
    ctx.fillStyle = ink; // 後方升降機構黑殼
    ctx.beginPath(); ctx.roundRect(6, 15, 7, 17, 2); ctx.fill();
    ctx.beginPath(); // 後斗投入口陰影
    ctx.moveTo(10, 46); ctx.lineTo(17, 37); ctx.lineTo(17, 46); ctx.closePath(); ctx.fill();
    ctx.fillStyle = yel; // 平頭駕駛艙
    ctx.beginPath();
    ctx.moveTo(45, 16); ctx.lineTo(60, 16); ctx.lineTo(64, 22); ctx.lineTo(64, 46); ctx.lineTo(45, 46); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = yelD; ctx.lineWidth = 2; // 車廂與車頭接縫
    ctx.beginPath(); ctx.moveTo(44, 18); ctx.lineTo(44, 44); ctx.stroke();
    ctx.fillStyle = '#cfe8ef'; // 大擋風玻璃
    ctx.beginPath();
    ctx.moveTo(48.5, 20.5); ctx.lineTo(58, 20.5); ctx.lineTo(60.5, 27); ctx.lineTo(48.5, 27); ctx.closePath(); ctx.fill();
    ctx.fillStyle = ink; // 車頭下格柵帶
    ctx.fillRect(59.5, 37, 4.5, 6);
    ctx.fillRect(6, 46, 58, 4.5); // 底盤黑帶
    [[17, 53.5], [55, 53.5]].forEach(([x, y]) => { // 車輪
        ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(x, y, 6.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#e8e2d4'; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
    });
    return ctx.getImageData(0, 0, size, size);
}

/* 捷運列車徽章：線色圓底＋列車圖示，每線一張（顏色由路網資料給）。 */
function makeMetroBadge(color) {
    const size = 72;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.fillStyle = color || '#3a2f2a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fffdf6';
    ctx.stroke();
    ctx.font = '34px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🚇', size / 2, size / 2 + 3);
    return ctx.getImageData(0, 0, size, size);
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

async function fetchJson(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    let data = null;
    try { data = await res.json(); } catch { /* 非 JSON 就當失敗 */ }
    if (!res.ok || !data || data.ok !== true) {
        const msg = (data && data.message) || ('HTTP ' + res.status);
        throw new Error(msg);
    }
    return data;
}

export async function initRailMap(els) {
    const { container, status, onFail } = els;
    let map = null;
    let refreshTimer = null;
    let animFrame = null;

    try {
        const maplibregl = await loadMaplibre();
        map = new maplibregl.Map({
            container,
            style: STYLE_URL,
            // 全島入鏡（含北端的臺北與南端的屏東），不靠固定 center/zoom 猜
            bounds: [[118.05, 21.85], [122.35, 25.45]],
            fitBoundsOptions: { padding: 12 },
            minZoom: 6,
            maxZoom: 15,
            attributionControl: { compact: true },
        });
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    } catch (e) {
        onFail('地圖元件載入失敗（網路或 WebGL 不可用）。');
        return null;
    }

    /* 減少動態偏好：公車退回 25 秒跳點、不起滑行 tick（跟 park3d.js 同一套判斷）。 */
    const reducedMotion = !!(
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    const BUS_GLIDE_MS = 25000; // 公車滑行的預設長度（＝樣本刷新週期）

    /* 設施→頁面對照：進地圖時從同頁樂園錨點讀一次（讀不到用備援表）。 */
    const rideUrls = rideUrlMap();

    const state = {
        stationsById: new Map(),
        prevTrains: new Map(), // no -> {lng, lat}（上一輪位置，補間起點）
        curTrains: new Map(), // no -> {lng, lat, raw}
        animStart: 0,
        trainCount: 0,
    };

    function trainFeature(t, lng, lat) {
        const ride = rideForTrain(t.no);
        return {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [lng, lat] },
            properties: {
                no: t.no, type: t.type || '', from: t.from || '', to: t.to || '',
                status: t.status, atStation: t.atStation || '', nextStation: t.nextStation || '',
                delay: t.delay == null ? -1 : t.delay,
                ride: ride.id, rideEmoji: ride.emoji, rideName: ride.name,
            },
        };
    }

    function renderTrains(animate) {
        const src = map.getSource('trains');
        if (!src) return;
        const now = performance.now();
        const k = animate ? Math.min(1, (now - state.animStart) / 900) : 1;
        const features = [];
        for (const [no, target] of state.curTrains) {
            const prev = state.prevTrains.get(no) || target;
            const lng = prev.lng + (target.lng - prev.lng) * k;
            const lat = prev.lat + (target.lat - prev.lat) * k;
            features.push(trainFeature(target.raw, lng, lat));
        }
        src.setData({ type: 'FeatureCollection', features });
        if (k < 1) animFrame = requestAnimationFrame(() => renderTrains(true));
    }

    async function refreshTrains() {
        const data = await fetchJson('/api/rail/trains');
        const prev = new Map();
        for (const [no, p] of state.curTrains) prev.set(no, { lng: p.lng, lat: p.lat });
        const next = new Map();
        for (const t of data.trains || []) {
            next.set(t.no, { lng: t.lng, lat: t.lat, raw: t });
            if (!prev.has(t.no)) prev.set(t.no, { lng: t.lng, lat: t.lat });
        }
        state.prevTrains = prev;
        state.curTrains = next;
        state.animStart = performance.now();
        state.trainCount = (data.trains || []).length;
        if (animFrame) cancelAnimationFrame(animFrame);
        renderTrains(true);
        updateStatus();
    }

    /* ── 捷運/輕軌（全台）＋公車（全台，2026-12-24 由雙北擴張）：跟台鐵
       共用同一張地圖。圖層組靠縮放自動開關（zoom ≥ TPE_MIN_ZOOM 才
       顯示），沒有模式狀態；公車資料照地圖中心逐市載入（BUS_CITY_GROUPS），
       拉近任一城市立刻有東西看。 ── */
    const TPE_MIN_ZOOM = 10.5; // 捷運/公車圖層出現的門檻（公車點本身 zoom≥12 才畫）
    let tpeActive = false; // 目前縮放下捷運/公車圖層是否顯示中（tick 的啟停看它）
    let view = 'tra'; // 最後選的視角快跳（'tra' 全台 / 城市 key 見 CITY_VIEWS），只記給 getMode 相容
    const tpe = {
        networkLoaded: false,
        networkLoading: false,
        boardLoaded: false,
        liveCount: 0,
        busTotal: 0,
        busShown: 0,
        busCat: 'all', // 下拉選單選的分類，'all' = 全部
        busOn: true, // 工具列「公車」鈕：關掉就把公車圖層整組藏起來（資料照常更新，重開立刻有）
        lastBuses: [],
        busShownList: [], // 目前顯示中的公車樣本（視窗/上限由 renderBuses 決定，tick 只補間這批）
        busMotion: new Map(), // plate -> {fromLng, fromLat, toLng, toLat, t0, t1, speed, azimuth}
        busFrame: null,
        busLastSampleAt: 0, // 上一輪公車樣本抵達時間（推算本輪滑行長度）
        busByGroup: new Map(), // 公車城市群組 key -> {buses, at}（逐市快取，見 BUS_CITY_GROUPS）
        busLabel: '雙北', // 狀態列的公車範圍標籤（照目前涵蓋的群組算）
        stationCoord: new Map(), // 合併站 id -> [lng, lat]（列車定位用；同名不同城 id 不同）
        lineNameById: new Map(),
        trains: new Map(), // key -> {from, to, f0, anchorAt, raw, prevPos}
        trainFrame: null,
    };
    const TPE_LAYERS = ['tpe-lines-casing', 'tpe-lines-core', 'tpe-stations-dot', 'tpe-stations-label', 'tpe-buses-dot', 'tpe-buses-badge', 'tpe-trains-badge'];
    const BUS_LAYERS = ['tpe-buses-dot', 'tpe-buses-badge'];

    /* 公車城市群組（2026-12-24 全台擴張）：後端 ?city= 逐市給資料，前端
       照地圖中心判斷涵蓋到哪幾群、逐群載入後合併進 lastBuses，徽章/分類/
       滑行全部沿用既有機制。'tpe' 群組走不帶參數的雙北合併端點（行為與
       擴張前完全相同）；cities 為 null 代表合併端點、其餘照 TDX City 代碼
       逐市打（同名市＋縣合併成一群，如新竹市＋新竹縣）。中心座標只用來
       判斷涵蓋範圍（約 ±0.55° 經度／±0.45° 緯度），跨市邊界會同時載
       兩群、車牌去重，寧可多載不要漏掉邊界上的車。 */
    const BUS_CITY_GROUPS = [
        { key: 'tpe', label: '雙北', center: [121.55, 25.05], cities: null },
        { key: 'Taoyuan', label: '桃園', center: [121.30, 24.99], cities: ['Taoyuan'] },
        { key: 'Taichung', label: '台中', center: [120.68, 24.14], cities: ['Taichung'] },
        { key: 'Tainan', label: '台南', center: [120.20, 22.99], cities: ['Tainan'] },
        { key: 'Kaohsiung', label: '高雄', center: [120.31, 22.62], cities: ['Kaohsiung'] },
        { key: 'Keelung', label: '基隆', center: [121.74, 25.13], cities: ['Keelung'] },
        { key: 'Hsinchu', label: '新竹', center: [120.97, 24.80], cities: ['Hsinchu', 'HsinchuCounty'] },
        { key: 'Chiayi', label: '嘉義', center: [120.45, 23.48], cities: ['Chiayi', 'ChiayiCounty'] },
        { key: 'ChanghuaCounty', label: '彰化', center: [120.54, 24.05], cities: ['ChanghuaCounty'] },
        { key: 'MiaoliCounty', label: '苗栗', center: [120.82, 24.56], cities: ['MiaoliCounty'] },
        { key: 'YunlinCounty', label: '雲林', center: [120.43, 23.71], cities: ['YunlinCounty'] },
        { key: 'NantouCounty', label: '南投', center: [120.99, 23.97], cities: ['NantouCounty'] },
        { key: 'PingtungCounty', label: '屏東', center: [120.49, 22.67], cities: ['PingtungCounty'] },
        { key: 'YilanCounty', label: '宜蘭', center: [121.75, 24.76], cities: ['YilanCounty'] },
        { key: 'HualienCounty', label: '花蓮', center: [121.60, 23.97], cities: ['HualienCounty'] },
        { key: 'TaitungCounty', label: '台東', center: [121.15, 22.75], cities: ['TaitungCounty'] },
        { key: 'PenghuCounty', label: '澎湖', center: [119.58, 23.57], cities: ['PenghuCounty'] },
        { key: 'KinmenCounty', label: '金門', center: [118.32, 24.44], cities: ['KinmenCounty'] },
        { key: 'LienchiangCounty', label: '連江', center: [119.95, 26.16], cities: ['LienchiangCounty'] },
    ];

    /* ── 垃圾車圖層：預設關，工具列「垃圾車」鈕才開。2026-12-23 使用者
       指定「有正在跑的才顯示」：有即時 GPS 的城市（新北、台中、台南）
       只看即時車、不畫清運點（滿圖都是點看不出哪台在跑）；沒有即時
       GPS 的城市（台北、高雄、宜蘭）改畫清運點——只畫「今天接下來
       會到」的點（含正在停靠的），點圖示看預定抵達時間；查住家附近
       完整班表走 LINE 生活選單。2026-12-24 全台擴張：清運點城市與
       即時車城市分工見 GARBAGE_POINT_CITIES / GARBAGE_LIVE_CITIES；
       台南清運點只進 DB 給 LINE 查、地圖不畫（比照新北）。 ── */
    const garbage = { on: false, points: [], shownPts: 0, trucks: [], timer: null, loading: false };
    const GARBAGE_LAYERS = ['garbage-points-dot', 'garbage-trucks-dot'];
    const GARBAGE_POINT_CITIES = new Set(['T', 'KH', 'YL']); // 畫清運點的城市
    const GARBAGE_LIVE_CITIES = new Set(['N', 'TN']);        // 有即時車、不畫點的城市
    const GARBAGE_CITY_NAME = { T: '臺北市', N: '新北市', TN: '臺南市', KH: '高雄市', YL: '宜蘭縣' };

    function taipeiNowParts() {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Taipei', weekday: 'short',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        }).formatToParts(new Date());
        const get = (t) => (parts.find((x) => x.type === t) || {}).value;
        const wd = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[get('weekday')];
        return { wd, minutes: parseInt(get('hour'), 10) * 60 + parseInt(get('minute'), 10) };
    }

    /* 下一班還有幾分鐘（今天還會來才有值，否則 -1）；跟後端 pointStatus 同邏輯。 */
    function garbageNextMin(p, now) {
        if (!(p.g & (1 << now.wd))) return -1;
        const [h, m] = p.t.split(':').map(Number);
        const diff = h * 60 + m - now.minutes;
        return diff >= 0 ? diff : -1;
    }

    /* 沒有即時車可看的城市改顯示清運點（使用者 2026-12-24 指定）：
       今天接下來會到的點全部顯示（不再只限 30 分內），加上正在停靠的
       （抵達～離開之間，只有台北點有 t2 離開時間）；今天已過的、今天
       不收的不畫，免得滿圖都是沒用的點。 */
    function garbageUpcoming(p, now) {
        if (!(p.g & (1 << now.wd))) return false;
        const [h, m] = p.t.split(':').map(Number);
        const diff = h * 60 + m - now.minutes;
        if (diff >= 0) return true;
        if (p.t2) {
            const [h2, m2] = p.t2.split(':').map(Number);
            return now.minutes <= h2 * 60 + m2;
        }
        return false;
    }

    async function loadGarbagePoints() {
        if (!garbage.on || !map || !map.getSource('garbage-points') || garbage.loading) return;
        if (map.getZoom() < 12) {
            garbage.points = [];
            garbage.shownPts = 0;
            map.getSource('garbage-points').setData({ type: 'FeatureCollection', features: [] });
            updateStatus();
            return;
        }
        garbage.loading = true;
        try {
            const b = map.getBounds();
            const pad = 0.01;
            const bbox = [b.getWest() - pad, b.getSouth() - pad, b.getEast() + pad, b.getNorth() + pad]
                .map((v) => v.toFixed(5)).join(',');
            const d = await fetchJson('/api/garbage?mode=points&bbox=' + bbox);
            garbage.points = d.points || [];
            const now = taipeiNowParts();
            // 只畫「清運點城市」（台北/高雄/宜蘭）今天接下來的點；有即時
            // 車的城市（新北/台南）點不畫、看即時車就好（2026-12-23 使用
            // 者定調），popup 共用同一份 garbage.points。
            const features = garbage.points.flatMap((pt) => {
                if (!GARBAGE_POINT_CITIES.has(pt.c) || !garbageUpcoming(pt, now)) return [];
                const nm = garbageNextMin(pt, now);
                // 停靠中的點 nextMin<0，顯示成「馬上到」的橘紅色
                return [{
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [pt.lo, pt.la] },
                    properties: { nextMin: nm < 0 ? 0 : nm },
                }];
            });
            garbage.shownPts = features.length;
            map.getSource('garbage-points').setData({ type: 'FeatureCollection', features });
        } catch { /* 失敗就維持舊點，下一次 moveend 再試 */ }
        garbage.loading = false;
        updateStatus();
    }

    async function loadGarbageTrucks() {
        if (!garbage.on || !map || !map.getSource('garbage-trucks')) return;
        try {
            const d = await fetchJson('/api/garbage?mode=live');
            garbage.trucks = d.trucks || [];
            map.getSource('garbage-trucks').setData({
                type: 'FeatureCollection',
                features: garbage.trucks.map((t) => ({
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [t.lo, t.la] },
                    properties: { car: t.car, line: t.line, loc: t.loc, city: t.city, time: t.time },
                })),
            });
        } catch { /* 即時車失敗不吵，下一輪再試 */ }
        updateStatus();
    }

    function setGarbage(on) {
        garbage.on = Boolean(on);
        if (!map || !map.getLayer('garbage-points-dot')) return;
        setLayerVis(GARBAGE_LAYERS, garbage.on ? 'visible' : 'none');
        if (garbage.timer) { clearInterval(garbage.timer); garbage.timer = null; }
        if (garbage.on) {
            loadGarbageTrucks();
            loadGarbagePoints();
            garbage.timer = setInterval(() => {
                if (document.hidden) return;
                loadGarbageTrucks();
                loadGarbagePoints(); // 時間往前走，「接下來」的點集合跟著變
            }, 60000);
        }
        updateStatus();
    }

    /* 工具列「公車」開關：只切圖層可見性，公車資料與滑行 tick 照常跑，
       重新打開不用等下一輪資料。 */
    function setBus(on) {
        tpe.busOn = Boolean(on);
        syncTpeVisibility();
        updateStatus();
    }

    function setLayerVis(ids, v) {
        for (const id of ids) {
            if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
        }
    }

    /* 依目前 zoom 同步捷運/公車圖層的開關：進門檻就補畫公車、啟動兩個 tick；
       退出就只關圖層（tick 下一幀自己停）。load 完與每次 moveend 都呼叫。 */
    function syncTpeVisibility() {
        if (!map || !map.getLayer('tpe-lines-core')) return;
        const active = map.getZoom() >= TPE_MIN_ZOOM;
        tpeActive = active;
        setLayerVis(TPE_LAYERS, active ? 'visible' : 'none');
        setLayerVis(BUS_LAYERS, active && tpe.busOn ? 'visible' : 'none');
        if (active) {
            renderBuses();
            ensureBusTick();
            ensureMetroTick();
        }
        updateLegend();
    }

    /* 統一狀態列：永遠顯示火車；視野進到台北範圍才加上捷運/公車現況。 */
    function updateStatus() {
        if (!status) return;
        let txt = '目前 ' + state.trainCount + ' 班火車在路上';
        if (tpeActive) {
            const zoom = map.getZoom();
            const n = zoom < 12 ? tpe.busTotal : tpe.busShown;
            const metroTxt = tpe.boardLoaded
                ? '捷運 ' + tpe.liveCount + ' 站有車進站中'
                : '捷運班次載入中';
            txt += ' · ' + metroTxt + ' · ' + tpe.busLabel + '公車 ' + n + ' 台在路上';
            if (zoom < 12) txt += '（再放大看公車）';
        }
        if (garbage.on) {
            txt += garbage.trucks.length
                ? ' · 垃圾車 ' + garbage.trucks.length + ' 台出勤中'
                : ' · 垃圾車目前無出勤（即時）';
            // 放大到清運點門檻（zoom ≥ 12）就固定顯示筆數，0 個也照實
            // 寫（例：台北週三/週日不收運），不要沒數字讓人以為壞掉。
            if (map && map.getZoom() >= 12) txt += ' · 今日接下來清運點 ' + garbage.shownPts + ' 個';
            else if (garbage.shownPts) txt += ' · 今日接下來清運點 ' + garbage.shownPts + ' 個';
        }
        txt += ' · 每 20 秒更新';
        status.textContent = txt;
        updateLegend();
    }

    /* 公車分類下拉選單（2026-12-21 使用者回報標籤列太亂，改選單）：放在
       底部資訊列裡跟狀態同列（2026-12-24 精簡），選項帶台數；選了分類地圖就只畫那一類（renderBuses 過濾），
       預設「全部公車」。台數照目前視野內的全部公車算（不受分類過濾影響）；
       選單正被操作（focus 中）時不重建選項，避免手機上選到一半被刷新刷掉。 */
    let legendEl = null;
    let legendSel = null;
    let legendSig = '';
    function updateLegend() {
        if (!status || !status.parentNode) return;
        if (!legendEl) {
            legendEl = document.createElement('div');
            // 底部資訊列精簡後（2026-12-24）下拉跟狀態同列：橫排小字、
            // 不再另起一列；select 字體維持 16px 防 iOS 聚焦自動放大。
            legendEl.style.cssText = 'display:none;align-items:center;gap:4px;font-size:12px;color:#5a4f45;white-space:nowrap;';
            const label = document.createElement('label');
            label.textContent = '公車分類 ';
            legendSel = document.createElement('select');
            legendSel.style.cssText = 'font-size:16px;color:#3a2f2a;background:#fffdf6;border:1.4px solid #3a2f2a;border-radius:8px;padding:4px 6px;max-width:52vw;min-height:40px;pointer-events:auto;';
            legendSel.setAttribute('aria-label', '公車分類篩選');
            legendSel.addEventListener('change', () => {
                tpe.busCat = legendSel.value;
                renderBuses();
                updateStatus();
            });
            legendEl.appendChild(label);
            legendEl.appendChild(legendSel);
            status.parentNode.insertBefore(legendEl, status.nextSibling);
        }
        if (!tpeActive || !tpe.busOn || !tpe.lastBuses.length) { legendEl.style.display = 'none'; return; }
        let pool = tpe.lastBuses;
        if (map && map.getZoom() >= 12) {
            const b = map.getBounds();
            pool = pool.filter((x) => x.lng >= b.getWest() && x.lng <= b.getEast() && x.lat >= b.getSouth() && x.lat <= b.getNorth());
        }
        const counts = new Map();
        for (const b of pool) {
            const cat = b.cat && BUS_CATS[b.cat] ? b.cat : 'normal';
            counts.set(cat, (counts.get(cat) || 0) + 1);
        }
        if (!counts.size) { legendEl.style.display = 'none'; return; }
        const sig = pool.length + '|' + [...counts.entries()].map(([k, v]) => k + ':' + v).join('|');
        if (sig !== legendSig && document.activeElement !== legendSel) {
            legendSig = sig;
            const cur = tpe.busCat;
            legendSel.innerHTML = '';
            const all = document.createElement('option');
            all.value = 'all';
            all.textContent = '全部公車（' + pool.length + ' 台）';
            legendSel.appendChild(all);
            for (const [code, c] of Object.entries(BUS_CATS)) {
                if (!counts.has(code)) continue;
                const o = document.createElement('option');
                o.value = code;
                o.textContent = c.label + '（' + counts.get(code) + ' 台）';
                legendSel.appendChild(o);
            }
            legendSel.value = (cur === 'all' || counts.has(cur)) ? cur : 'all';
            if (legendSel.value !== cur) tpe.busCat = legendSel.value;
        }
        legendEl.style.display = 'flex';
    }

    /* 公車滑行：樣本每 25 秒才來一次，直接 setData 會瞬移。這裡比照捷運
       列車的做法，每台車（plate）保存一段運動 {from→to, t0→t1}，rAF 每幀
       補間；新樣本抵達時 from 取「當下補間中的位置」，刷新週期忽長忽短
       也不會跳。到達 to 之後，若樣本帶速度＋方位（TDX A1 的 Speed/Azimuth），
       沿方位小幅外推、最多 15 秒，等下一輪樣本接手；沒帶就不外推、停在原地。
       顯示集合（視窗內、上限 300）仍由 renderBuses 在刷新/moveend 時決定，
       tick 只補間這批的座標，不每幀重算全量過濾。 */
    function busPosAt(m, now) {
        if (now <= m.t0) return [m.fromLng, m.fromLat];
        if (now < m.t1) {
            const k = (now - m.t0) / (m.t1 - m.t0);
            return [m.fromLng + (m.toLng - m.fromLng) * k, m.fromLat + (m.toLat - m.fromLat) * k];
        }
        if (m.speed > 0 && m.azimuth != null) {
            const extraSec = Math.min(15, (now - m.t1) / 1000);
            if (extraSec > 0) {
                const distM = (m.speed / 3.6) * extraSec; // km/h → m
                const rad = (m.azimuth * Math.PI) / 180; // 方位角：北為 0、順時針
                const dLat = (distM * Math.cos(rad)) / 111320;
                const dLng = (distM * Math.sin(rad)) / (111320 * Math.cos((m.toLat * Math.PI) / 180));
                return [m.toLng + dLng, m.toLat + dLat];
            }
        }
        return [m.toLng, m.toLat];
    }

    function updateBusMotion(now) {
        // 本輪滑行長度＝上一輪樣本的實際間隔（夾在 4–40 秒）；第一輪用預設 25 秒
        const glideMs = tpe.busLastSampleAt
            ? Math.min(40000, Math.max(4000, now - tpe.busLastSampleAt))
            : BUS_GLIDE_MS;
        tpe.busLastSampleAt = now;
        const seen = new Set();
        for (const b of tpe.lastBuses) {
            seen.add(b.plate);
            const old = tpe.busMotion.get(b.plate);
            const target = {
                toLng: b.lng,
                toLat: b.lat,
                speed: typeof b.speed === 'number' ? b.speed : 0,
                azimuth: typeof b.azimuth === 'number' ? b.azimuth : null,
            };
            if (old && old.toLng === b.lng && old.toLat === b.lat) {
                // 樣本沒變（上游快照凍結或車真的沒動）：不要重啟滑行時鐘，
                // 不然每輪刷新都把 t1 往後推、外推永遠等不到啟動。
                // 只更新速度/方位，讓到點後的沿方位外推能照常接手。
                old.speed = target.speed;
                old.azimuth = target.azimuth;
                continue;
            }
            if (!old || reducedMotion) {
                // 新車（或減少動態模式）：直接落在樣本點，不滑行
                tpe.busMotion.set(b.plate, { ...target, fromLng: b.lng, fromLat: b.lat, t0: now, t1: now });
            } else {
                const [clng, clat] = busPosAt(old, now);
                // 樣本跳太遠（>約 1 公里，實測有單台 GPS 樣本瞬移 1.6 公里的
                // 異常）就直接落點，不要橫越半個市區滑過去
                const snap = Math.abs(b.lng - clng) > 0.01 || Math.abs(b.lat - clat) > 0.01;
                tpe.busMotion.set(b.plate, {
                    ...target,
                    fromLng: snap ? b.lng : clng,
                    fromLat: snap ? b.lat : clat,
                    t0: now,
                    t1: snap ? now : now + glideMs,
                });
            }
        }
        for (const plate of tpe.busMotion.keys()) {
            if (!seen.has(plate)) tpe.busMotion.delete(plate);
        }
    }

    function drawBuses() {
        const src = map.getSource('tpe-buses');
        if (!src) return;
        const now = performance.now();
        src.setData({
            type: 'FeatureCollection',
            features: tpe.busShownList.map((x) => {
                const m = tpe.busMotion.get(x.plate);
                const [lng, lat] = m ? busPosAt(m, now) : [x.lng, x.lat];
                return {
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [lng, lat] },
                    properties: {
                        plate: x.plate, route: x.route || '',
                        dir: x.dir == null ? -1 : x.dir, nextStop: x.nextStop || '',
                        cat: x.cat && BUS_CATS[x.cat] ? x.cat : 'normal',
                    },
                };
            }),
        });
    }

    function renderBuses() {
        if (!map.getSource('tpe-buses')) return;
        let list = [];
        if (map.getZoom() >= 12) {
            const b = map.getBounds();
            list = tpe.lastBuses.filter((x) =>
                x.lng >= b.getWest() && x.lng <= b.getEast() &&
                x.lat >= b.getSouth() && x.lat <= b.getNorth());
            if (tpe.busCat !== 'all') {
                list = list.filter((x) => (x.cat && BUS_CATS[x.cat] ? x.cat : 'normal') === tpe.busCat);
            }
            if (list.length > 300) list = list.slice(0, 300);
        }
        tpe.busShown = list.length;
        tpe.busShownList = list;
        drawBuses();
    }

    function tickBuses() {
        if (!tpeActive) {
            tpe.busFrame = null;
            return;
        }
        drawBuses();
        tpe.busFrame = requestAnimationFrame(tickBuses);
    }

    function ensureBusTick() {
        if (reducedMotion) return;
        if (!tpe.busFrame && tpeActive) {
            tpe.busFrame = requestAnimationFrame(tickBuses);
        }
    }

    /* 捷運列車位置是後端用即時看板推估的（trains[]：正要進 station 站、
       從 prevStation 方向來、約 estimateMin 分鐘到）。前端把它放回線路上：
       起始位置依「還剩幾分鐘」在前站→本站之間取比例，之後用 rAF 讓它
       以每分鐘約 1/2.2 站距的速度繼續往本站推進，到站就停住等下輪資料。
       這是看板推估不是真 GPS，popup 會照實講。 */
    function metroTrainPos(tr, now) {
        const elapsedMin = (now - tr.anchorAt) / 60000;
        const f = Math.min(1, tr.f0 + elapsedMin / 2.2);
        return [
            tr.from[0] + (tr.to[0] - tr.from[0]) * f,
            tr.from[1] + (tr.to[1] - tr.from[1]) * f,
        ];
    }

    function renderMetroTrains() {
        const src = map.getSource('tpe-trains');
        if (!src) return;
        const now = performance.now();
        const features = [];
        for (const [key, tr] of tpe.trains) {
            const target = metroTrainPos(tr, now);
            const prev = tr.prevPos || target;
            const k = Math.min(1, (now - tr.anchorAt) / 900);
            const lng = prev[0] + (target[0] - prev[0]) * k;
            const lat = prev[1] + (target[1] - prev[1]) * k;
            tr.renderPos = [lng, lat];
            features.push({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [lng, lat] },
                properties: {
                    key,
                    lineId: tr.raw.lineId,
                    lineName: tpe.lineNameById.get(tr.raw.lineId) || tr.raw.lineId,
                    headSign: tr.raw.headSign || '',
                    destName: tr.raw.destName || '',
                    station: tr.raw.stationName || tr.raw.station || '',
                    estimateMin: tr.raw.estimateMin == null ? -1 : tr.raw.estimateMin,
                },
            });
        }
        src.setData({ type: 'FeatureCollection', features });
    }

    function tickMetroTrains() {
        if (!tpeActive) {
            tpe.trainFrame = null;
            return;
        }
        renderMetroTrains();
        tpe.trainFrame = requestAnimationFrame(tickMetroTrains);
    }

    function ensureMetroTick() {
        if (!tpe.trainFrame && tpeActive) {
            tpe.trainFrame = requestAnimationFrame(tickMetroTrains);
        }
    }

    function anchorMetroTrains() {
        const list = tpe.pendingTrains || [];
        if (!tpe.networkLoaded) return; // 路網還沒來：等 loadTpeNetwork 完成再錨
        const now = performance.now();
        const next = new Map();
        for (const t of list) {
            const to = tpe.stationCoord.get(t.station);
            if (!to) continue;
            const from = (t.prevStation && tpe.stationCoord.get(t.prevStation)) || to;
            const key = t.lineId + '|' + t.destName + '|' + t.station;
            const old = tpe.trains.get(key);
            const est = t.estimateMin;
            next.set(key, {
                raw: t,
                from,
                to,
                f0: est == null ? 1 : Math.min(1, Math.max(0.05, 1 - est / 2.2)),
                anchorAt: now,
                prevPos: old ? old.renderPos || null : null,
            });
        }
        tpe.trains = next;
        renderMetroTrains();
        ensureMetroTick();
    }

    async function loadTpeNetwork() {
        if (tpe.networkLoaded || tpe.networkLoading) return;
        if (!map.getSource('tpe-lines')) return; // 地圖還沒 load：load 完會再呼叫
        tpe.networkLoading = true;
        try {
            const net = await fetchJson('/api/rail/metro/network');
            map.getSource('tpe-lines').setData({
                type: 'FeatureCollection',
                features: (net.lines || []).map((l) => ({
                    type: 'Feature',
                    geometry: { type: 'LineString', coordinates: l.path },
                    properties: { id: l.id, name: l.name, color: l.color },
                })),
            });
            map.getSource('tpe-stations').setData({
                type: 'FeatureCollection',
                features: (net.stations || []).map((s) => ({
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
                    properties: { id: s.id, name: s.name, lines: (s.lines || []).join('、') },
                })),
            });
            tpe.stationCoord = new Map((net.stations || []).map((s) => [s.id, [s.lng, s.lat]]));
            tpe.lineNameById = new Map((net.lines || []).map((l) => [l.id, l.name]));
            for (const l of net.lines || []) {
                if (!map.hasImage('metro-' + l.id)) {
                    map.addImage('metro-' + l.id, makeMetroBadge(l.color), { pixelRatio: 2 });
                }
            }
            tpe.networkLoaded = true;
            if (tpe.pendingTrains) anchorMetroTrains();
        } catch (e) {
            if (status && tpeActive) status.textContent = '捷運路網載入失敗，稍後自動重試';
        } finally {
            tpe.networkLoading = false;
        }
    }

    /* 目前地圖中心涵蓋到的公車城市群組。拉遠到全台（zoom 未進門檻）
       只預載雙北，維持擴張前的行為；進門檻後照中心涵蓋範圍逐群載，
       一個群組都沒涵蓋到（外海等）也退回雙北，不要整片空白。 */
    function wantedBusGroups() {
        if (!map || map.getZoom() < TPE_MIN_ZOOM) return [BUS_CITY_GROUPS[0]];
        const c = map.getCenter();
        const hit = BUS_CITY_GROUPS.filter((g) =>
            Math.abs(c.lng - g.center[0]) <= 0.55 && Math.abs(c.lat - g.center[1]) <= 0.45);
        return hit.length ? hit : [BUS_CITY_GROUPS[0]];
    }

    /* 逐群組載入公車（18 秒內有新鮮快取就不重打，節奏對齊 20 秒刷新
       迴圈），合併進 lastBuses（車牌去重）。單一群組失敗只跳過該群組：
       有舊資料留舊的、沒有就空白，不報錯、不拖累其他城市。
       回傳本輪是否有任何群組真的抓到新資料（moveend 決定要不要重畫）。 */
    async function loadBusGroups() {
        const wanted = wantedBusGroups();
        tpe.busLabel = wanted.map((g) => g.label).join('・');
        const now = Date.now();
        let fetched = false;
        await Promise.all(wanted.map(async (g) => {
            const cur = tpe.busByGroup.get(g.key);
            if (cur && now - cur.at < 18000) return;
            try {
                let buses;
                if (!g.cities) {
                    const d = await fetchJson('/api/rail/bus/positions');
                    buses = d.buses || [];
                } else {
                    const parts = await Promise.all(g.cities.map((c) =>
                        fetchJson('/api/rail/bus/positions?city=' + c)
                            .then((d) => d.buses || [])
                            .catch(() => [])));
                    buses = parts.flat();
                }
                tpe.busByGroup.set(g.key, { buses, at: Date.now() });
                fetched = true;
            } catch { /* 該群組維持舊資料（沒有就空白） */ }
        }));
        const seen = new Set();
        const merged = [];
        for (const g of BUS_CITY_GROUPS) {
            const e = tpe.busByGroup.get(g.key);
            if (!e) continue;
            for (const b of e.buses) {
                if (seen.has(b.plate)) continue;
                seen.add(b.plate);
                merged.push(b);
            }
        }
        tpe.lastBuses = merged;
        tpe.busTotal = merged.length;
        return fetched;
    }

    async function refreshTpe() {
        await loadTpeNetwork();
        const [board] = await Promise.all([
            fetchJson('/api/rail/metro/board').catch(() => null),
            loadBusGroups(),
        ]);
        if (board) {
            tpe.boardLoaded = true;
            tpe.liveCount = board.liveStationCount || 0;
            tpe.pendingTrains = board.trains || [];
            anchorMetroTrains();
        }
        updateBusMotion(performance.now());
        renderBuses();
        ensureBusTick();
        updateStatus();
    }

    /* 單一刷新迴圈：火車（20 秒）與捷運/公車一起更新，不再分模式。 */
    async function refreshAll() {
        await Promise.allSettled([refreshTrains(), refreshTpe()]);
        updateStatus();
    }

    function startRefreshLoop() {
        if (refreshTimer) clearInterval(refreshTimer);
        refreshTimer = setInterval(() => {
            if (document.hidden) return; // 分頁隱藏時跳過，不浪費 TDX 額度
            refreshAll().catch(() => {
                if (status) status.textContent = '資料暫時更新失敗，稍後自動重試';
            });
        }, 20000);
    }

    /* 城市視角（2026-12-24 新增城市切換）：flyTo 的目標中心與 zoom。
       zoom 一律 ≥ 12：捷運/輕軌圖層門檻 10.5、公車點 12，跳過去就直接
       聚焦該市的捷運/公車圖層，不用再手動放大。基隆沒有捷運，12.5
       看台鐵＋市區街廓。2026-12-27 擴充：中心座標與 BUS_CITY_GROUPS
       對齊，下拉補齊公車資料涵蓋的全部縣市（切過去 moveend 會照新
       中心逐市補載公車、照新 bbox 重抓垃圾車清運點）。 */
    const CITY_VIEWS = {
        kee: { center: [121.74, 25.13], zoom: 12.5 }, // 基隆
        tpe: { center: [121.55, 25.03], zoom: 12 }, // 雙北
        tyn: { center: [121.30, 24.99], zoom: 12 }, // 桃園
        hsc: { center: [120.97, 24.80], zoom: 12 }, // 新竹
        mil: { center: [120.82, 24.56], zoom: 12 }, // 苗栗
        txg: { center: [120.68, 24.14], zoom: 12 }, // 台中
        chg: { center: [120.54, 24.05], zoom: 12 }, // 彰化
        nan: { center: [120.99, 23.97], zoom: 12 }, // 南投
        yun: { center: [120.43, 23.71], zoom: 12 }, // 雲林
        cyi: { center: [120.45, 23.48], zoom: 12 }, // 嘉義
        tnn: { center: [120.20, 22.99], zoom: 12 }, // 台南
        khh: { center: [120.31, 22.62], zoom: 12 }, // 高雄
        pth: { center: [120.49, 22.67], zoom: 12 }, // 屏東
        ila: { center: [121.75, 24.76], zoom: 12 }, // 宜蘭
        hua: { center: [121.60, 23.97], zoom: 12 }, // 花蓮
        ttt: { center: [121.15, 22.75], zoom: 12 }, // 台東
        pen: { center: [119.58, 23.57], zoom: 12 }, // 澎湖
        kin: { center: [118.32, 24.44], zoom: 12 }, // 金門
        lie: { center: [119.95, 26.16], zoom: 12 }, // 連江
    };

    /* 視角快跳（RailMap.astro 工具列的全台鈕＋城市下拉呼叫它，名稱沿用
       setMode 相容）：只移動相機，不切任何圖層——捷運/公車圖層由
       syncTpeVisibility 依 zoom 在 moveend 自動開關，資料本來就是全台
       一份，聚焦城市＝相機跳過去＋圖層依新 zoom 自動亮起。 */
    function setMode(next) {
        if (next === 'tra') {
            view = 'tra';
            if (!map) return;
            map.fitBounds([[118.05, 21.85], [122.35, 25.45]], { padding: 12, duration: 1200 });
            return;
        }
        const city = CITY_VIEWS[next];
        if (!city) return;
        view = next;
        if (!map) return;
        map.flyTo({ center: city.center, zoom: city.zoom, duration: 1200 });
    }

    map.on('load', async () => {
        /* 紙雕風格同步到鐵道地圖（2026-12-23 使用者指定「沒有應用在我的鐵路上」）：
           樂園這次輪到「紙雕小鎮」主題時，底圖一起換紙色——陸地奶油紙、水域紙藍、
           綠地紙綠、建築暖紙色。主題序與 park3d 的 PARK_THEMES 同步（同一個
           localStorage 索引，樂園 init 時已寫好本訪次的值）。 */
        try {
            const themeIds = ['sakura', 'summer', 'dusk', 'night', 'xmas', 'dawn', 'paper'];
            const ti = parseInt(localStorage.getItem('donttalk-park-theme') || '', 10);
            if (Number.isFinite(ti) && themeIds[ti % themeIds.length] === 'paper') {
                for (const layer of map.getStyle().layers) {
                    const lid = layer.id || '';
                    try {
                        if (layer.type === 'background') map.setPaintProperty(lid, 'background-color', '#f3ead9');
                        else if (/water/.test(lid) && layer.type === 'fill') map.setPaintProperty(lid, 'fill-color', '#a9cbe8');
                        else if (/(wood|grass|park|forest|landcover)/.test(lid) && layer.type === 'fill') map.setPaintProperty(lid, 'fill-color', '#cfe3bd');
                        else if (/building/.test(lid) && layer.type === 'fill') map.setPaintProperty(lid, 'fill-color', '#e8d9bd');
                        else if (/(land|earth)/.test(lid) && layer.type === 'fill') map.setPaintProperty(lid, 'fill-color', '#f6eeda');
                    } catch { /* 單層屬性不合就跳過，不擋地圖 */ }
                }
            }
        } catch { /* 讀不到主題就用原底圖 */ }
        try {
            const net = await fetchJson('/api/rail/network').catch(() => ({ ok: true, stations: [], lines: [] }));
            for (const s of net.stations || []) state.stationsById.set(s.id, s);

            for (const ride of RAIL_RIDES) {
                if (!map.hasImage('ride-' + ride.id)) {
                    map.addImage('ride-' + ride.id, makeRideBadge(ride), { pixelRatio: 2 });
                }
            }
            for (const [code, c] of Object.entries(BUS_CATS)) {
                if (!map.hasImage('bus-badge-' + code)) {
                    map.addImage('bus-badge-' + code, makeBusBadge(c.color), { pixelRatio: 2 });
                }
            }
            for (const [name, color] of Object.entries(TRUCK_BADGES)) {
                if (!map.hasImage('truck-badge-' + name)) {
                    map.addImage('truck-badge-' + name, makeTruckBadge(color), { pixelRatio: 2 });
                }
            }

            map.addSource('rail-lines', {
                type: 'geojson',
                data: {
                    type: 'FeatureCollection',
                    features: (net.lines || []).map((l) => ({
                        type: 'Feature',
                        geometry: { type: 'LineString', coordinates: l.path },
                        properties: { id: l.id, name: l.name },
                    })),
                },
            });
            map.addLayer({
                id: 'rail-lines-casing', type: 'line', source: 'rail-lines',
                layout: { 'line-cap': 'round', 'line-join': 'round' },
                paint: { 'line-color': '#fffdf6', 'line-width': 3.4, 'line-opacity': 0.9 },
            });
            map.addLayer({
                id: 'rail-lines-core', type: 'line', source: 'rail-lines',
                layout: { 'line-cap': 'round', 'line-join': 'round' },
                paint: { 'line-color': '#c44536', 'line-width': 1.7 },
            });

            map.addSource('rail-stations', {
                type: 'geojson',
                data: {
                    type: 'FeatureCollection',
                    features: (net.stations || []).map((s) => ({
                        type: 'Feature',
                        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
                        properties: { id: s.id, name: s.name },
                    })),
                },
            });
            map.addLayer({
                id: 'rail-stations-dot', type: 'circle', source: 'rail-stations',
                paint: {
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2, 10, 4.5, 14, 7],
                    'circle-color': '#fffdf6',
                    'circle-stroke-color': '#3a2f2a',
                    'circle-stroke-width': 1.4,
                },
            });
            map.addLayer({
                id: 'rail-stations-label', type: 'symbol', source: 'rail-stations',
                minzoom: 9,
                layout: {
                    'text-field': ['get', 'name'],
                    'text-size': 12,
                    'text-offset': [0, 1.1],
                    'text-anchor': 'top',
                    'text-font': ['Noto Sans Regular'],
                },
                paint: {
                    'text-color': '#3a2f2a',
                    'text-halo-color': '#faf6ec',
                    'text-halo-width': 1.4,
                },
            });

            map.addSource('trains', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'trains-badge', type: 'symbol', source: 'trains',
                layout: {
                    'icon-image': ['concat', 'ride-', ['get', 'ride']],
                    // 徽章原圖 72px@2x = 36 邏輯 px；全島視角 ~20px、放大到 32px，
                    // 手機上點得到又不至於蓋住路線
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.55, 10, 0.75, 14, 0.9],
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true,
                },
            });

            /* 捷運/公車圖層組：先建空 source、visibility 關著，
               syncTpeVisibility 依 zoom 決定開關（台鐵圖層全時顯示）。 */
            map.addSource('tpe-lines', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'tpe-lines-casing', type: 'line', source: 'tpe-lines',
                layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
                paint: {
                    'line-color': '#fffdf6',
                    'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.4, 14, 5.4],
                    'line-opacity': 0.95,
                },
            });
            map.addLayer({
                id: 'tpe-lines-core', type: 'line', source: 'tpe-lines',
                layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
                paint: {
                    'line-color': ['get', 'color'],
                    'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.9, 14, 3.4],
                },
            });
            map.addSource('tpe-stations', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'tpe-stations-dot', type: 'circle', source: 'tpe-stations',
                layout: { visibility: 'none' },
                paint: {
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 3.2, 14, 6],
                    'circle-color': '#fffdf6',
                    'circle-stroke-color': '#3a2f2a',
                    'circle-stroke-width': 1.4,
                },
            });
            map.addLayer({
                id: 'tpe-stations-label', type: 'symbol', source: 'tpe-stations',
                minzoom: 11,
                layout: {
                    visibility: 'none',
                    'text-field': ['get', 'name'],
                    'text-size': 11.5,
                    'text-offset': [0, 1.05],
                    'text-anchor': 'top',
                    'text-font': ['Noto Sans Regular'],
                },
                paint: {
                    'text-color': '#3a2f2a',
                    'text-halo-color': '#faf6ec',
                    'text-halo-width': 1.4,
                },
            });
            map.addSource('tpe-buses', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'tpe-buses-dot', type: 'circle', source: 'tpe-buses',
                maxzoom: 13.5,
                layout: { visibility: 'none' },
                paint: {
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.4, 13, 3.4, 15, 4.6],
                    'circle-color': busCatMatch((code, c) => c.color, BUS_CATS.normal.color),
                    'circle-stroke-color': '#3a2f2a',
                    'circle-stroke-width': 1,
                },
            });
            map.addLayer({
                id: 'tpe-buses-badge', type: 'symbol', source: 'tpe-buses',
                minzoom: 13.5,
                layout: {
                    visibility: 'none',
                    'icon-image': busCatMatch((code) => 'bus-badge-' + code, 'bus-badge-normal'),
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 13.5, 0.5, 15.5, 0.72],
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true,
                },
            });
            map.addSource('tpe-trains', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'tpe-trains-badge', type: 'symbol', source: 'tpe-trains',
                minzoom: 10.5,
                layout: {
                    visibility: 'none',
                    'icon-image': ['concat', 'metro-', ['get', 'lineId']],
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 10.5, 0.5, 14, 0.8],
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true,
                },
            });

            map.addSource('garbage-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'garbage-points-dot', type: 'symbol', source: 'garbage-points',
                minzoom: 12,
                layout: {
                    visibility: 'none',
                    'icon-image': ['case',
                        ['<', ['get', 'nextMin'], 0], 'truck-badge-idle',
                        ['<=', ['get', 'nextMin'], 30], 'truck-badge-soon',
                        'truck-badge-today'],
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.42, 16, 0.75],
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true,
                },
            });
            map.addSource('garbage-trucks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
            map.addLayer({
                id: 'garbage-trucks-dot', type: 'symbol', source: 'garbage-trucks',
                minzoom: 11,
                layout: {
                    visibility: 'none',
                    'icon-image': 'truck-badge-live',
                    'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.85, 15, 1.2],
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true,
                },
            });

            syncTpeVisibility();
            await refreshTrains().catch(() => {
                if (status) status.textContent = '列車資料暫時載入失敗，自動重試中…';
            });
            refreshTpe().catch(() => {}); // 捷運路網＋看板＋公車跟著一起載，不擋火車
            startRefreshLoop();
        } catch (e) {
            // 資料或圖層建立的未預期錯誤不要整張地圖判死：onFail 只留給
            // 地圖元件本身（CDN/WebGL）壞掉的情況。狀態列講清楚、
            // 下方 handlers 照常註冊、刷新迴圈照常重試。
            if (status) status.textContent = '地圖資料載入失敗，自動重試中…';
            try { startRefreshLoop(); } catch { /* 迴圈起不來就算了 */ }
        }

        function onClickLayer(id, fn) {
            if (map.getLayer(id)) map.on('click', id, fn);
        }

        onClickLayer('garbage-points-dot', (ev) => {
            const f = ev.features && ev.features[0];
            if (!f) return;
            const [lng, lat] = f.geometry.coordinates;
            const here = garbage.points.filter((pt) =>
                Math.abs(pt.lo - lng) < 0.00022 && Math.abs(pt.la - lat) < 0.00022);
            if (!here.length) return;
            const now = taipeiNowParts();
            const rows = here.slice(0, 6).map((pt) => {
                const nm = garbageNextMin(pt, now);
                let serving = false;
                if (pt.c === 'T' && pt.t2 && (pt.g & (1 << now.wd))) {
                    const [sh, sm] = pt.t.split(':').map(Number);
                    const [eh, em] = pt.t2.split(':').map(Number);
                    serving = now.minutes >= sh * 60 + sm && now.minutes <= eh * 60 + em;
                }
                const when = serving
                    ? '正在停靠（' + pt.t + '–' + pt.t2 + '）'
                    : (nm >= 0
                        ? (nm <= 0 ? '就是現在' : '今天 ' + pt.t + '（約 ' + nm + ' 分鐘後）')
                        : ((pt.g & (1 << now.wd)) ? '今天 ' + pt.t + '（已過）' : '今天不收，下一班 ' + pt.t));
                return '<li><b>' + esc(pt.r || '清運路線') + '</b> ' + esc(when) + '</li>';
            }).join('');
            const head = here[0];
            new maplibregl.Popup({ offset: 14, closeOnClick: true }).setLngLat([lng, lat]).setHTML(
                '<div class="rail-pop"><p class="rail-pop-title">垃圾清運點</p>' +
                '<p>' + esc(head.n || '') + '</p>' +
                '<p>' + esc((GARBAGE_CITY_NAME[head.c] || '') + head.d + (head.v ? ' ' + head.v : '')) + '</p>' +
                '<ul class="rail-pop-list">' + rows + '</ul>' +
                (here.length > 6 ? '<p>同地點還有 ' + (here.length - 6) + ' 班</p>' : '') +
                '</div>',
            ).addTo(map);
        });

        onClickLayer('garbage-trucks-dot', (ev) => {
            const f = ev.features && ev.features[0];
            if (!f) return;
            const pr = f.properties || {};
            new maplibregl.Popup({ offset: 14, closeOnClick: true }).setLngLat(f.geometry.coordinates).setHTML(
                '<div class="rail-pop"><p class="rail-pop-title">垃圾車 ' + esc(pr.car || '') + '</p>' +
                '<p>' + esc((pr.city || '') + ' · 路線 ' + (pr.line || '')) + '</p>' +
                (pr.loc ? '<p>' + esc(pr.loc) + '</p>' : '') +
                (pr.time ? '<p>位置更新：' + esc(String(pr.time).slice(11, 16)) + '</p>' : '') +
                '</div>',
            ).addTo(map);
        });

        onClickLayer('trains-badge', (ev) => {
            const f = ev.features && ev.features[0];
            if (!f) return;
            const p = f.properties;
            const ride = RAIL_RIDES.find((r) => r.id === p.ride) || { emoji: '', name: '' };
            const where = p.status === 'stopped'
                ? '停靠中：' + esc(p.atStation) + '站'
                : '下一站：' + esc(p.nextStation);
            const delay = Number(p.delay) >= 0
                ? (Number(p.delay) === 0 ? '準點' : '誤點 ' + p.delay + ' 分')
                : '誤點資料未提供';
            const rideUrl = rideUrls[ride.id];
            const rideHtml = rideUrl
                ? '<p class="rail-pop-ride">這班車載著：<a href="' + esc(rideUrl) + '" style="color:#0b6fa4;text-decoration:underline;display:inline-block;padding:10px 6px;margin:-8px 0;">' + ride.emoji + ' ' + esc(ride.name) + ' ›</a></p>'
                : '<p class="rail-pop-ride">這班車載著：' + ride.emoji + ' ' + esc(ride.name) + '</p>';
            new maplibregl.Popup({ offset: 22, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML(
                    '<div class="rail-pop">' +
                    '<p class="rail-pop-title">' + esc(p.no) + ' 次 · ' + esc(p.type) + '</p>' +
                    '<p>' + esc(p.from) + ' → ' + esc(p.to) + '</p>' +
                    '<p>' + where + ' · ' + delay + '</p>' +
                    rideHtml +
                    '</div>',
                )
                .addTo(map);
        });

        onClickLayer('rail-stations-dot', async (ev) => {
            // 火車正壓在車站上時，火車優先（它在視覺最上層），不要跳兩張卡
            const trainHit = map.queryRenderedFeatures(ev.point, { layers: ['trains-badge'] });
            if (trainHit.length) return;
            const f = ev.features && ev.features[0];
            if (!f) return;
            const { id, name } = f.properties;
            const popup = new maplibregl.Popup({ offset: 14, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML('<div class="rail-pop"><p class="rail-pop-title">' + esc(name) + '站</p><p>班次載入中…</p></div>')
                .addTo(map);
            try {
                const data = await fetchJson('/api/rail/station?id=' + encodeURIComponent(id));
                const rows = (data.departures || []).map((d) =>
                    '<li><b>' + esc(d.dep) + '</b> ' + esc(d.no) + ' 次 ' + esc(d.type) +
                    ' → ' + esc(d.to) +
                    (d.delay ? ' <span class="rail-pop-delay">誤點 ' + d.delay + ' 分</span>' : '') + '</li>',
                ).join('');
                popup.setHTML(
                    '<div class="rail-pop"><p class="rail-pop-title">' + esc(name) + '站 · 接下來的班次</p>' +
                    (rows ? '<ul class="rail-pop-list">' + rows + '</ul>' : '<p>今日已無更多班次</p>') +
                    '</div>',
                );
            } catch (e) {
                popup.setHTML('<div class="rail-pop"><p class="rail-pop-title">' + esc(name) + '站</p><p>班次暫時載入失敗</p></div>');
            }
        });

        const busPopup = (ev) => {
            // 捷運列車壓在公車上時，列車優先（它在視覺最上層）
            if (map.getLayer('tpe-trains-badge')) {
                const trainHit = map.queryRenderedFeatures(ev.point, { layers: ['tpe-trains-badge'] });
                if (trainHit.length) return;
            }
            const f = ev.features && ev.features[0];
            if (!f) return;
            const p = f.properties;
            const dirTxt = Number(p.dir) === 0 ? '去程' : Number(p.dir) === 1 ? '返程' : '';
            const catLabel = (BUS_CATS[p.cat] || BUS_CATS.normal).label;
            new maplibregl.Popup({ offset: 12, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML(
                    '<div class="rail-pop">' +
                    '<p class="rail-pop-title">🚌 ' + esc(p.route) + ' · ' + esc(catLabel) + (dirTxt ? '（' + dirTxt + '）' : '') + '</p>' +
                    '<p>車牌：' + esc(p.plate) + '</p>' +
                    '<p>最近站牌：' + (p.nextStop ? esc(p.nextStop) : '資料未提供') + '</p>' +
                    '</div>',
                )
                .addTo(map);
        };

        onClickLayer('tpe-buses-dot', busPopup);
        onClickLayer('tpe-buses-badge', busPopup);

        onClickLayer('tpe-trains-badge', (ev) => {
            const f = ev.features && ev.features[0];
            if (!f) return;
            const p = f.properties;
            const when = Number(p.estimateMin) < 0 ? '時間未提供'
                : Number(p.estimateMin) <= 0 ? '即將進站'
                : '約 ' + p.estimateMin + ' 分鐘後進站';
            new maplibregl.Popup({ offset: 16, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML(
                    '<div class="rail-pop">' +
                    '<p class="rail-pop-title">🚇 ' + esc(p.lineName) + ' · ' + esc(p.headSign) + '</p>' +
                    '<p>下一站：' + esc(p.station) + '（' + when + '）</p>' +
                    '<p>位置依即時看板推估，不是真實 GPS</p>' +
                    '</div>',
                )
                .addTo(map);
        });

        onClickLayer('tpe-stations-dot', async (ev) => {
            // 公車或列車正壓在車站上時，它們優先（在視覺最上層）
            const busHit = map.queryRenderedFeatures(ev.point, {
                layers: ['tpe-buses-dot', 'tpe-buses-badge', 'tpe-trains-badge'].filter((id) => map.getLayer(id)),
            });
            if (busHit.length) return;
            const f = ev.features && ev.features[0];
            if (!f) return;
            const { id, name, lines } = f.properties;
            const popup = new maplibregl.Popup({ offset: 14, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML('<div class="rail-pop"><p class="rail-pop-title">' + esc(name) + '站</p><p>班次載入中…</p></div>')
                .addTo(map);
            try {
                const data = await fetchJson('/api/rail/metro/station?id=' + encodeURIComponent(id));
                let body;
                if (data.fallback === 'firstlast') {
                    const rows = (data.firstLast || []).map((d) =>
                        '<li><b>' + esc(d.headSign || ('往' + d.destName)) + '</b> 首班 ' + esc(d.first) + '、末班 ' + esc(d.last) + '</li>',
                    ).join('');
                    body = '<p>目前沒有即時班次，先看首末班車：</p>' +
                        (rows ? '<ul class="rail-pop-list">' + rows + '</ul>' : '<p>首末班資料未提供</p>');
                } else {
                    const rows = (data.next || []).map((d) => {
                        const when = d.estimateMin == null ? '時間未提供'
                            : d.estimateMin <= 0 ? '即將進站' : '約 ' + d.estimateMin + ' 分';
                        return '<li><b>' + esc(d.headSign || ('往' + d.destName)) + '</b> ' + when + '</li>';
                    }).join('');
                    body = rows ? '<ul class="rail-pop-list">' + rows + '</ul>' : '<p>目前沒有即時班次資料</p>';
                }
                popup.setHTML(
                    '<div class="rail-pop"><p class="rail-pop-title">' + esc(name) + '站 · 接下來的班次</p>' +
                    (lines ? '<p>' + esc(lines) + '</p>' : '') + body +
                    '</div>',
                );
            } catch (e) {
                popup.setHTML('<div class="rail-pop"><p class="rail-pop-title">' + esc(name) + '站</p><p>班次暫時載入失敗</p></div>');
            }
        });

        map.on('moveend', () => {
            syncTpeVisibility(); // 縮放跨過門檻就開/關捷運公車圖層
            renderBuses(); // 視窗變了：重算範圍內的公車
            // 移到新城市：立刻補載該市公車（18 秒內已載過的群組會跳過），
            // 不必等下一輪 20 秒刷新；真的抓到新資料才重算滑行與狀態。
            loadBusGroups().then((fetched) => {
                if (!fetched) return;
                updateBusMotion(performance.now());
                renderBuses();
                updateStatus();
            }).catch(() => {});
            if (garbage.on) loadGarbagePoints(); // 視窗變了：重抓範圍內的清運點
            updateStatus();
        });

        for (const layer of ['trains-badge', 'rail-stations-dot', 'tpe-stations-dot', 'tpe-buses-dot', 'tpe-buses-badge', 'tpe-trains-badge', 'garbage-points-dot', 'garbage-trucks-dot']) {
            if (!map.getLayer(layer)) continue;
            map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
            map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
        }
    });

    map.on('error', () => {
        // 圖磚或 style 的零星錯誤不直接判死；只有地圖完全沒 load 才在 load 逾時處理。
    });

    return {
        map,
        setMode,
        setGarbage,
        setBus,
        getMode() { return view; },
        resize() { if (map) map.resize(); },
        destroy() {
            if (refreshTimer) clearInterval(refreshTimer);
            if (garbage.timer) clearInterval(garbage.timer);
            if (animFrame) cancelAnimationFrame(animFrame);
            if (tpe.trainFrame) cancelAnimationFrame(tpe.trainFrame);
            if (tpe.busFrame) cancelAnimationFrame(tpe.busFrame);
            if (map) map.remove();
        },
    };
}
