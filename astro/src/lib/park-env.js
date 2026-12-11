/**
 * park-env.js — 首頁「訪客當地時間 × 當地天氣」環境解析
 *
 * 用途：index.astro 的氛圍層（舞台漸層、太陽／月亮、問候語）與 park3d.js 的
 * 3D 場景（光線、天空霧、雲、雨雪）共用同一份環境狀態，避免兩邊各算各的。
 *
 * 狀態形狀：{ tod, wx, cloud, source }
 *   tod:   'dawn' | 'day' | 'dusk' | 'night'（瀏覽器本地時間四段）
 *   wx:    'clear' | 'cloudy' | 'overcast' | 'rain' | 'thunder' | 'snow' | null
 *          null = 天氣還沒查到／查不到 → 只依時間變化，不要擋首頁。
 *   cloud: 0–100 雲量（Open-Meteo cloud_cover；預覽模式用每類的代表值）
 *
 * 流程：startParkEnv() 先同步發出「只有時間」的狀態（畫面立刻正確），
 * 再非同步解析天氣：Geolocation（僅在瀏覽器已授權時用，不主動跳權限窗）
 * → IP 大致定位（ipwho.is / ipapi.co）→ 都失敗就預設台北。
 * 天氣查 Open-Meteo（免費、免 key），任何一步失敗都靜默放棄天氣。
 *
 * 驗收用預覽參數：?tod=dawn|day|dusk|night&wx=clear|cloudy|overcast|rain|thunder|snow
 * 有給就完全照參數走、不打任何 API，一般訪客不會碰到。
 */

export const TOD_KINDS = ['dawn', 'day', 'dusk', 'night'];
export const WX_KINDS = ['clear', 'cloudy', 'overcast', 'rain', 'thunder', 'snow'];

/** 每類天氣的代表雲量（預覽模式、或 API 沒給 cloud_cover 時用） */
export const WX_DEFAULT_CLOUD = {
    clear: 5,
    cloudy: 45,
    overcast: 85,
    rain: 90,
    thunder: 95,
    snow: 80,
};

const TAIPEI = { lat: 25.03, lon: 121.56 };
const CACHE_KEY = 'park-env-cache-v1';
const CACHE_TTL = 20 * 60 * 1000;

/** 本地時間 → 四時段：清晨 05–08、白天 08–17、黃昏 17–19、夜晚 19–05 */
export function parkTod(date = new Date()) {
    const h = date.getHours();
    if (h >= 5 && h < 8) return 'dawn';
    if (h >= 8 && h < 17) return 'day';
    if (h >= 17 && h < 19) return 'dusk';
    return 'night';
}

export function readPreview(search) {
    const q = new URLSearchParams(search ?? (typeof window !== 'undefined' ? window.location.search : ''));
    const tod = q.get('tod');
    const wx = q.get('wx');
    return {
        tod: TOD_KINDS.includes(tod) ? tod : null,
        wx: WX_KINDS.includes(wx) ? wx : null,
    };
}

/** WMO weather_code → 六類（Open-Meteo current.weather_code） */
export function wxFromCode(code) {
    if (code == null || Number.isNaN(code)) return null;
    if (code === 0) return 'clear';
    if (code === 1 || code === 2) return 'cloudy';
    if (code === 3 || code === 45 || code === 48) return 'overcast'; // 陰／霧
    if (code === 95 || code === 96 || code === 99) return 'thunder';
    if (code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86) return 'snow';
    if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain';
    return 'cloudy';
}

function publish(env) {
    window.__parkEnv = env;
    window.dispatchEvent(new CustomEvent('park-env', { detail: env }));
}

function fetchWithTimeout(url, ms) {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), ms);
    return fetch(url, { signal: ctrl.signal }).finally(() => window.clearTimeout(timer));
}

/** 已授權才用精確定位；'prompt' 狀態不主動跳權限窗，直接退 IP 定位（城市級夠用了） */
async function geoPosition() {
    if (!('geolocation' in navigator)) return null;
    try {
        if (navigator.permissions?.query) {
            const st = await navigator.permissions.query({ name: 'geolocation' });
            if (st.state !== 'granted') return null;
        }
    } catch {
        return null;
    }
    return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
            () => resolve(null),
            { timeout: 3500, maximumAge: 30 * 60 * 1000 },
        );
    });
}

async function ipPosition() {
    try {
        const r = await fetchWithTimeout('https://ipwho.is/', 3500);
        const j = await r.json();
        if (j && j.success !== false && typeof j.latitude === 'number' && typeof j.longitude === 'number') {
            return { lat: j.latitude, lon: j.longitude };
        }
    } catch { /* 換下一家 */ }
    try {
        const r = await fetchWithTimeout('https://ipapi.co/json/', 3500);
        const j = await r.json();
        if (j && typeof j.latitude === 'number' && typeof j.longitude === 'number') {
            return { lat: j.latitude, lon: j.longitude };
        }
    } catch { /* 用預設 */ }
    return null;
}

function readCache() {
    try {
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const c = JSON.parse(raw);
        if (!c || Date.now() - c.ts > CACHE_TTL || !WX_KINDS.includes(c.wx)) return null;
        return c;
    } catch {
        return null;
    }
}

function writeCache(wx, cloud) {
    try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ wx, cloud, ts: Date.now() }));
    } catch { /* 無痕模式等：不快取也沒關係 */ }
}

async function resolveWeather(env) {
    const cached = readCache();
    if (cached) {
        env.wx = cached.wx;
        env.cloud = cached.cloud;
        env.source = 'open-meteo-cache';
        publish(env);
        return;
    }
    try {
        const pos = (await geoPosition()) || (await ipPosition()) || TAIPEI;
        const url =
            'https://api.open-meteo.com/v1/forecast?latitude=' +
            pos.lat.toFixed(4) +
            '&longitude=' +
            pos.lon.toFixed(4) +
            '&current=weather_code,cloud_cover&forecast_days=1';
        const r = await fetchWithTimeout(url, 4500);
        const j = await r.json();
        const wx = wxFromCode(j?.current?.weather_code);
        if (!wx) return; // 查不到就維持「只有時間」
        env.wx = wx;
        env.cloud = typeof j.current.cloud_cover === 'number' ? j.current.cloud_cover : WX_DEFAULT_CLOUD[wx];
        env.source = 'open-meteo';
        writeCache(env.wx, env.cloud);
        publish(env);
    } catch {
        // 靜默：首頁照常，只是沒有天氣變化
    }
}

/**
 * 啟動環境解析（index.astro 呼叫一次）。
 * 同步回傳目前狀態並發出第一次事件；天氣查到後會再發一次事件。
 */
export function startParkEnv() {
    if (window.__parkEnvStarted) return window.__parkEnv;
    window.__parkEnvStarted = true;
    const preview = readPreview();
    const env = {
        tod: preview.tod || parkTod(),
        wx: preview.wx,
        cloud: preview.wx ? WX_DEFAULT_CLOUD[preview.wx] : null,
        source: preview.tod || preview.wx ? 'preview' : 'clock',
    };
    publish(env);
    if (!preview.wx) resolveWeather(env);
    return env;
}
