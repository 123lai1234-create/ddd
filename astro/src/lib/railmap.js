/**
 * railmap.js — 首頁不說樂園「台灣鐵道地圖」（軌島式 v1）
 *
 * MapLibre GL（jsDelivr CDN 動態載入）+ OpenFreeMap 免費圖磚（免金鑰）。
 * 資料只打本站 /api/rail/*（Pages Function 代理 TDX，金鑰在 server 端）：
 *   /api/rail/network  車站 + 路線折線
 *   /api/rail/trains   依當日時刻表推算的列車位置（每 20 秒更新）
 *   /api/rail/station  點車站看接下來的班次
 *
 * 台北模式（2026-12-20 加）：同一張地圖切換圖層組，台鐵邏輯零改動。
 *   /api/rail/metro/network  北捷路網（官方線色）
 *   /api/rail/metro/board    北捷即時看板彙總（狀態列站數）＋ trains[]：
 *                            後端用看板推估的行駛列車（正要進哪站、從哪站來、
 *                            約幾分鐘到），前端放回線上讓它往站的方向推進
 *   /api/rail/metro/station  點捷運站看班次（無即時資料退首末班）
 *   /api/rail/bus/positions  雙北公車即時位置（每 25 秒更新）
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

/* 公車徽章：橘色圓角方塊＋公車圖示，跟台鐵的設施徽章同一套畫法。
   低 zoom 用圓點就好（300 台糊成一團），放大才換徽章看得出是公車。 */
function makeBusBadge() {
    const size = 72;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const r = 18;
    ctx.beginPath();
    ctx.roundRect(6, 6, size - 12, size - 12, r);
    ctx.fillStyle = '#e07b24';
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

    const state = {
        stationsById: new Map(),
        prevTrains: new Map(), // no -> {lng, lat}（上一輪位置，補間起點）
        curTrains: new Map(), // no -> {lng, lat, raw}
        animStart: 0,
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
        if (animFrame) cancelAnimationFrame(animFrame);
        renderTrains(true);
        if (status) {
            status.textContent = '目前 ' + (data.trains || []).length + ' 班車在路上 · 每 20 秒更新';
        }
    }

    /* ── 台北模式（捷運＋公車）：跟台鐵共用同一張地圖與同一個刷新計時器，
       靠 layout visibility 切換圖層組，台鐵圖層邏輯完全不動。 ── */
    let mode = 'tra';
    const tpe = {
        networkLoaded: false,
        networkLoading: false,
        boardLoaded: false,
        liveCount: 0,
        busTotal: 0,
        busShown: 0,
        lastBuses: [],
        stationCoord: new Map(), // 站名 -> [lng, lat]（列車定位用）
        lineNameById: new Map(),
        trains: new Map(), // key -> {from, to, f0, anchorAt, raw, prevPos}
        trainFrame: null,
    };
    const TRA_LAYERS = ['rail-lines-casing', 'rail-lines-core', 'rail-stations-dot', 'rail-stations-label', 'trains-badge'];
    const TPE_LAYERS = ['tpe-lines-casing', 'tpe-lines-core', 'tpe-stations-dot', 'tpe-stations-label', 'tpe-buses-dot', 'tpe-buses-badge', 'tpe-trains-badge'];

    function setLayerVis(ids, v) {
        for (const id of ids) {
            if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
        }
    }

    function applyModeVisibility() {
        setLayerVis(TRA_LAYERS, mode === 'tra' ? 'visible' : 'none');
        setLayerVis(TPE_LAYERS, mode === 'tpe' ? 'visible' : 'none');
    }

    function updateTpeStatus() {
        if (!status || mode !== 'tpe') return;
        const zoom = map.getZoom();
        const n = zoom < 12 ? tpe.busTotal : tpe.busShown;
        const metroTxt = tpe.boardLoaded
            ? '捷運 ' + tpe.liveCount + ' 站有車進站中'
            : '捷運班次載入中';
        let txt = '目前 ' + n + ' 台公車在路上 · ' + metroTxt + ' · 每 25 秒更新';
        if (zoom < 12) txt += '（放大地圖看公車）';
        status.textContent = txt;
    }

    function renderBuses() {
        const src = map.getSource('tpe-buses');
        if (!src) return;
        let list = [];
        if (map.getZoom() >= 12) {
            const b = map.getBounds();
            list = tpe.lastBuses.filter((x) =>
                x.lng >= b.getWest() && x.lng <= b.getEast() &&
                x.lat >= b.getSouth() && x.lat <= b.getNorth());
            if (list.length > 300) list = list.slice(0, 300);
        }
        tpe.busShown = list.length;
        src.setData({
            type: 'FeatureCollection',
            features: list.map((x) => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [x.lng, x.lat] },
                properties: {
                    plate: x.plate, route: x.route || '',
                    dir: x.dir == null ? -1 : x.dir, nextStop: x.nextStop || '',
                },
            })),
        });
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
                    station: tr.raw.station || '',
                    estimateMin: tr.raw.estimateMin == null ? -1 : tr.raw.estimateMin,
                },
            });
        }
        src.setData({ type: 'FeatureCollection', features });
    }

    function tickMetroTrains() {
        if (mode !== 'tpe') {
            tpe.trainFrame = null;
            return;
        }
        renderMetroTrains();
        tpe.trainFrame = requestAnimationFrame(tickMetroTrains);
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
        if (!tpe.trainFrame && mode === 'tpe') {
            tpe.trainFrame = requestAnimationFrame(tickMetroTrains);
        }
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
            tpe.stationCoord = new Map((net.stations || []).map((s) => [s.name, [s.lng, s.lat]]));
            tpe.lineNameById = new Map((net.lines || []).map((l) => [l.id, l.name]));
            for (const l of net.lines || []) {
                if (!map.hasImage('metro-' + l.id)) {
                    map.addImage('metro-' + l.id, makeMetroBadge(l.color), { pixelRatio: 2 });
                }
            }
            tpe.networkLoaded = true;
            if (tpe.pendingTrains) anchorMetroTrains();
        } catch (e) {
            if (status && mode === 'tpe') status.textContent = '捷運路網載入失敗，稍後自動重試';
        } finally {
            tpe.networkLoading = false;
        }
    }

    async function refreshTpe() {
        await loadTpeNetwork();
        const [board, bus] = await Promise.all([
            fetchJson('/api/rail/metro/board').catch(() => null),
            fetchJson('/api/rail/bus/positions'),
        ]);
        if (board) {
            tpe.boardLoaded = true;
            tpe.liveCount = board.liveStationCount || 0;
            tpe.pendingTrains = board.trains || [];
            anchorMetroTrains();
        }
        tpe.lastBuses = bus.buses || [];
        tpe.busTotal = tpe.lastBuses.length;
        renderBuses();
        updateTpeStatus();
    }

    function startRefreshLoop() {
        if (refreshTimer) clearInterval(refreshTimer);
        const period = mode === 'tpe' ? 25000 : 20000;
        refreshTimer = setInterval(() => {
            if (document.hidden) return; // 分頁隱藏時跳過，不浪費 TDX 額度
            const fn = mode === 'tpe' ? refreshTpe : refreshTrains;
            fn().catch(() => {
                if (status) {
                    status.textContent = mode === 'tpe'
                        ? '捷運／公車資料暫時更新失敗，稍後自動重試'
                        : '列車資料暫時更新失敗，稍後自動重試';
                }
            });
        }, period);
    }

    function setMode(next) {
        if (next !== 'tra' && next !== 'tpe') return;
        const changed = next !== mode;
        mode = next;
        if (!map) return;
        applyModeVisibility();
        if (!changed) return;
        if (mode === 'tpe') {
            map.flyTo({ center: [121.53, 25.05], zoom: 12, duration: 900 });
            loadTpeNetwork();
            refreshTpe().catch(() => {});
        } else {
            map.fitBounds([[118.05, 21.85], [122.35, 25.45]], { padding: 12, duration: 900 });
            refreshTrains().catch(() => {});
        }
        startRefreshLoop();
    }

    map.on('load', async () => {
        try {
            const net = await fetchJson('/api/rail/network').catch(() => ({ ok: true, stations: [], lines: [] }));
            for (const s of net.stations || []) state.stationsById.set(s.id, s);

            for (const ride of RAIL_RIDES) {
                if (!map.hasImage('ride-' + ride.id)) {
                    map.addImage('ride-' + ride.id, makeRideBadge(ride), { pixelRatio: 2 });
                }
            }
            if (!map.hasImage('bus-badge')) {
                map.addImage('bus-badge', makeBusBadge(), { pixelRatio: 2 });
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

            /* 台北模式圖層組：先建空 source、visibility 關著，
               切到 tpe 才 setData + 打開（台鐵圖層維持原本行為）。 */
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
                    'circle-color': '#e07b24',
                    'circle-stroke-color': '#3a2f2a',
                    'circle-stroke-width': 1,
                },
            });
            map.addLayer({
                id: 'tpe-buses-badge', type: 'symbol', source: 'tpe-buses',
                minzoom: 13.5,
                layout: {
                    visibility: 'none',
                    'icon-image': 'bus-badge',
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

            applyModeVisibility();
            if (mode === 'tpe') {
                await loadTpeNetwork();
                await refreshTpe().catch(() => {});
            } else {
                await refreshTrains().catch(() => {
                    if (status) status.textContent = '列車資料暫時載入失敗，自動重試中…';
                });
            }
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
            new maplibregl.Popup({ offset: 22, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML(
                    '<div class="rail-pop">' +
                    '<p class="rail-pop-title">' + esc(p.no) + ' 次 · ' + esc(p.type) + '</p>' +
                    '<p>' + esc(p.from) + ' → ' + esc(p.to) + '</p>' +
                    '<p>' + where + ' · ' + delay + '</p>' +
                    '<p class="rail-pop-ride">這班車載著：' + ride.emoji + ' ' + esc(ride.name) + '</p>' +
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
            new maplibregl.Popup({ offset: 12, closeOnClick: true })
                .setLngLat(f.geometry.coordinates)
                .setHTML(
                    '<div class="rail-pop">' +
                    '<p class="rail-pop-title">🚌 ' + esc(p.route) + (dirTxt ? '（' + dirTxt + '）' : '') + '</p>' +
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
            if (mode !== 'tpe') return;
            renderBuses(); // 視窗變了：重算範圍內的公車
            updateTpeStatus();
        });

        for (const layer of ['trains-badge', 'rail-stations-dot', 'tpe-stations-dot', 'tpe-buses-dot', 'tpe-buses-badge', 'tpe-trains-badge']) {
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
        getMode() { return mode; },
        resize() { if (map) map.resize(); },
        destroy() {
            if (refreshTimer) clearInterval(refreshTimer);
            if (animFrame) cancelAnimationFrame(animFrame);
            if (tpe.trainFrame) cancelAnimationFrame(tpe.trainFrame);
            if (map) map.remove();
        },
    };
}
