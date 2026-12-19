/**
 * railmap.js — 首頁不說樂園「台灣鐵道地圖」（軌島式 v1）
 *
 * MapLibre GL（jsDelivr CDN 動態載入）+ OpenFreeMap 免費圖磚（免金鑰）。
 * 資料只打本站 /api/rail/*（Pages Function 代理 TDX，金鑰在 server 端）：
 *   /api/rail/network  車站 + 路線折線
 *   /api/rail/trains   依當日時刻表推算的列車位置（每 20 秒更新）
 *   /api/rail/station  點車站看接下來的班次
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

    map.on('load', async () => {
        try {
            const net = await fetchJson('/api/rail/network');
            for (const s of net.stations || []) state.stationsById.set(s.id, s);

            for (const ride of RAIL_RIDES) {
                if (!map.hasImage('ride-' + ride.id)) {
                    map.addImage('ride-' + ride.id, makeRideBadge(ride), { pixelRatio: 2 });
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

            await refreshTrains();
            refreshTimer = setInterval(() => {
                refreshTrains().catch(() => {
                    if (status) status.textContent = '列車資料暫時更新失敗，稍後自動重試';
                });
            }, 20000);
        } catch (e) {
            onFail((e && e.message) || '鐵道資料載入失敗。');
            return;
        }

        map.on('click', 'trains-badge', (ev) => {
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

        map.on('click', 'rail-stations-dot', async (ev) => {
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

        for (const layer of ['trains-badge', 'rail-stations-dot']) {
            map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
            map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
        }
    });

    map.on('error', () => {
        // 圖磚或 style 的零星錯誤不直接判死；只有地圖完全沒 load 才在 load 逾時處理。
    });

    return {
        map,
        resize() { if (map) map.resize(); },
        destroy() {
            if (refreshTimer) clearInterval(refreshTimer);
            if (animFrame) cancelAnimationFrame(animFrame);
            if (map) map.remove();
        },
    };
}
