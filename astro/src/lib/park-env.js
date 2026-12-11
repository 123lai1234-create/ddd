/**
 * park-env.js — 首頁「訪客當地時間 × 當地天氣 × 所在地點」環境解析
 *
 * 用途：index.astro 的氛圍層（舞台漸層、太陽／月亮、問候語、地點標籤）與
 * park3d.js 的 3D 場景（天空、太陽／月亮本體、星星、光線、雲雨雪）共用同一份
 * 環境狀態，避免兩邊各算各的。太陽／月亮的真實位置由 park-astro.js 依
 * 這裡給的 date + lat/lon 計算，所以不同緯度、不同季節看到的天空不一樣。
 *
 * 狀態形狀：{ tod, wx, cloud, temp, source, date, lat, lon, place, lang, preview, greeting, placeLine, constellationLine, festival, festivalLine, solarTerm, termLine, moonLine, dailyLine }
 *   tod:   'dawn' | 'day' | 'dusk' | 'night'（本地時間四段，給氛圍 CSS 與問候語）
 *   wx:    'clear' | 'cloudy' | 'overcast' | 'rain' | 'thunder' | 'snow' | null
 *          null = 天氣還沒查到／查不到 → 只依時間變化，不要擋首頁。
 *   cloud: 0–100 雲量（Open-Meteo cloud_cover；預覽模式用每類的代表值）
 *   temp:  目前氣溫（°C，Open-Meteo temperature_2m；沒有就 null）
 *   date:  「現在」的 epoch ms。預覽模式下是預覽指定的時刻，否則是開啟頁面的當下。
 *   lat/lon: 訪客概略位置（已授權定位 > IP 定位 > 預覽參數 > 預設台北）
 *   place: { name, country } | null（IP 定位回傳的城市／國家；預覽座標時是經緯度字串）
 *   lang:  'zh' | 'en' | 'ja'（依國家判斷，退回瀏覽器語言）
 *   greeting / placeLine: 已依 lang 組好的問候語與地點標籤文字，index.astro 直接套用。
 *
 * 流程：startParkEnv() 先同步發出「只有時間」的狀態（畫面立刻正確），
 * 再非同步解析天氣與地點：Geolocation（僅在瀏覽器已授權時用，不主動跳權限窗）
 * → IP 大致定位（ipwho.is / ipapi.co，順便拿城市與國家）→ 都失敗就預設台北。
 * 天氣查 Open-Meteo（免費、免 key），任何一步失敗都靜默放棄天氣。
 *
 * 驗收用預覽參數（有給就照參數走，一般訪客不會碰到）：
 *   ?tod=dawn|day|dusk|night   四段（映射到代表時刻 06:30 / 12:00 / 18:10 / 22:30）
 *   ?tod=HH:MM                 精確時刻（可驗太陽軌跡）
 *   ?date=YYYY-MM-DD           指定日期（可驗季節與月相）
 *   ?lat=25.03&lon=121.56      指定經緯度；有 lon 時 HH:MM 以「該經度的平均太陽時」
 *                              解讀，這樣截圖裡 12:00 就是當地正午而不是瀏覽器時區的正午
 *   ?wx=clear|cloudy|overcast|rain|thunder|snow
 */

import { featuredConstellation } from './park-constellations.js';
import { festivalOn, solarTermOn, moonIllumination, MOON_PHASE_NAMES, moonPhaseIndex } from './park-astro.js';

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

/** 四段預覽的代表時刻（驗太陽軌跡與月相時用） */
const KIND_TIME = { dawn: [6, 30], day: [12, 0], dusk: [18, 10], night: [22, 30] };

const TAIPEI = { lat: 25.03, lon: 121.56 };
const CACHE_KEY = 'park-env-cache-v2';
const CACHE_TTL = 20 * 60 * 1000;

/* ─── 多語問候與天氣標籤 ───────────────────────────────────────────── */
const GREETINGS = {
    zh: {
        dawn: '早安，今天想先去哪一區？',
        day: '你好，今天想先去哪一區？',
        dusk: '晚安，今天想先去哪一區？',
        night: '夜深了，星星都出來了。',
    },
    en: {
        dawn: 'Good morning — where to first today?',
        day: 'Hello — where to first today?',
        dusk: 'Good evening — where to first today?',
        night: "It's late — the stars are out.",
    },
    ja: {
        dawn: 'おはようございます、今日はどこから？',
        day: 'こんにちは、今日はどこから？',
        dusk: 'こんばんは、今日はどこから？',
        night: '夜更けです、星が出ています。',
    },
};

const WX_LABELS = {
    zh: { clear: '晴', cloudy: '多雲', overcast: '陰', rain: '雨', thunder: '雷雨', snow: '雪' },
    en: { clear: 'Clear', cloudy: 'Cloudy', overcast: 'Overcast', rain: 'Rain', thunder: 'Thunderstorm', snow: 'Snow' },
    ja: { clear: '晴れ', cloudy: '曇り', overcast: '曇天', rain: '雨', thunder: '雷雨', snow: '雪' },
};

function langFromCountry(cc) {
    if (!cc) return null;
    const c = String(cc).toUpperCase();
    if (c === 'TW' || c === 'HK' || c === 'MO' || c === 'CN') return 'zh';
    if (c === 'JP') return 'ja';
    return null;
}

function langFromNavigator() {
    const l = (typeof navigator !== 'undefined' && navigator.language) || '';
    if (l.toLowerCase().startsWith('zh')) return 'zh';
    if (l.toLowerCase().startsWith('ja')) return 'ja';
    return 'en';
}

/** 本地時間 → 四時段：清晨 05–08、白天 08–17、黃昏 17–19、夜晚 19–05 */
export function parkTod(date = new Date()) {
    const h = date.getHours();
    if (h >= 5 && h < 8) return 'dawn';
    if (h >= 8 && h < 17) return 'day';
    if (h >= 17 && h < 19) return 'dusk';
    return 'night';
}

const todKindForHour = (h) => (h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 17 ? 'day' : h >= 17 && h < 19 ? 'dusk' : 'night');

/**
 * 解析預覽參數。回傳 { tod, wx, hhmm, dateStr, lat, lon, active }：
 * tod 是四段名（HH:MM 會換算成對應段），hhmm/dateStr/lat/lon 是原始指定值。
 */
export function readPreview(search) {
    const q = new URLSearchParams(search ?? (typeof window !== 'undefined' ? window.location.search : ''));
    const todRaw = q.get('tod');
    const wx = q.get('wx');
    let tod = null;
    let hhmm = null;
    const m = todRaw && todRaw.match(/^(\d{1,2}):(\d{2})$/);
    if (m) {
        const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
        const min = Math.min(59, Math.max(0, parseInt(m[2], 10)));
        hhmm = { h, m: min };
        tod = todKindForHour(h);
    } else if (TOD_KINDS.includes(todRaw)) {
        tod = todRaw;
    }
    const dateRaw = q.get('date');
    const dateStr = dateRaw && /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : null;
    const latNum = parseFloat(q.get('lat'));
    const lonNum = parseFloat(q.get('lon'));
    const lat = Number.isFinite(latNum) && Math.abs(latNum) <= 90 ? latNum : null;
    const lon = Number.isFinite(lonNum) && Math.abs(lonNum) <= 180 ? lonNum : null;
    return {
        tod,
        wx: WX_KINDS.includes(wx) ? wx : null,
        hhmm,
        dateStr,
        lat,
        lon,
        active: !!(tod || hhmm || dateStr || lat != null || lon != null || wx),
    };
}

/**
 * 把預覽參數組成 epoch ms。沒有任何時間相關參數就回傳 null（用真實現在）。
 * 有 lon 時以該經度的平均太陽時解讀 HH:MM（見檔頭說明）。
 */
export function previewEpoch(preview) {
    if (!preview || (!preview.hhmm && !preview.dateStr && !preview.tod)) return null;
    const now = new Date();
    let y = now.getFullYear();
    let mo = now.getMonth();
    let d = now.getDate();
    if (preview.dateStr) {
        const parts = preview.dateStr.split('-').map(Number);
        y = parts[0];
        mo = parts[1] - 1;
        d = parts[2];
    }
    let hh = now.getHours();
    let mm = now.getMinutes();
    if (preview.hhmm) {
        hh = preview.hhmm.h;
        mm = preview.hhmm.m;
    } else if (preview.tod) {
        [hh, mm] = KIND_TIME[preview.tod];
    }
    if (preview.lon != null) {
        return Date.UTC(y, mo, d, hh, mm) - preview.lon * 4 * 60000;
    }
    return new Date(y, mo, d, hh, mm).getTime();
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

function coordLabel(lat, lon) {
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    const la = `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}`;
    const lo = `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
    return { name: `${la} ${lo}`, country: '' };
}

/** 節日顯示名（標籤用；id 與 park-astro 的 festivalOn 回傳值對應） */
const FESTIVAL_NAMES = {
    christmas: { zh: '聖誕節', en: 'Christmas', ja: 'クリスマス' },
    midautumn: { zh: '中秋節', en: 'Mid-Autumn Festival', ja: '中秋節' },
    halloween: { zh: '萬聖節', en: 'Halloween', ja: 'ハロウィン' },
    newyear: { zh: '跨年', en: "New Year's", ja: '大晦日・元日' },
    cny: { zh: '春節', en: 'Lunar New Year', ja: '春節' },
    lanternfest: { zh: '元宵節', en: 'Lantern Festival', ja: '元宵節' },
    dragonboat: { zh: '端午節', en: 'Dragon Boat Festival', ja: '端午節' },
    qixi: { zh: '七夕', en: 'Qixi Festival', ja: '七夕' },
    chongyang: { zh: '重陽節', en: 'Double Ninth Festival', ja: '重陽節' },
    qingming: { zh: '清明節', en: 'Qingming Festival', ja: '清明節' },
    dongzhi: { zh: '冬至', en: 'Winter Solstice', ja: '冬至' },
    valentines: { zh: '情人節', en: "Valentine's Day", ja: 'バレンタイン' },
    children: { zh: '兒童節', en: "Children's Day", ja: 'こどもの日' },
    mothersday: { zh: '母親節', en: "Mother's Day", ja: '母の日' },
    fathersday: { zh: '父親節', en: "Father's Day", ja: '父の日' },
};

/** 依 lang 與目前狀態組問候語／地點標籤，寫回 env（index.astro 直接取用） */
function decorate(env) {
    const lang = env.lang || 'en';
    env.greeting = (GREETINGS[lang] || GREETINGS.en)[env.tod] || GREETINGS.en.day;
    // 節日／節氣／月相都依「訪客當地日期」判定（預覽座標時用太陽時位移後的
    // UTC 欄位，與下方地點標籤的時刻算法一致）；park3d 依 env.festival 與
    // env.solarTerm 決定場景彩蛋與節氣氛圍。
    let fy;
    let fm;
    let fd;
    if (env.preview && typeof env.lon === 'number') {
        const shifted = new Date(env.date + env.lon * 4 * 60000);
        fy = shifted.getUTCFullYear();
        fm = shifted.getUTCMonth() + 1;
        fd = shifted.getUTCDate();
    } else {
        const d = new Date(env.date);
        fy = d.getFullYear();
        fm = d.getMonth() + 1;
        fd = d.getDate();
    }
    env.festival = festivalOn(fy, fm, fd);
    const festName = env.festival ? FESTIVAL_NAMES[env.festival] : null;
    env.festivalLine = festName ? `❖ ${festName[lang] || festName.en}` : null;
    const term = solarTermOn(fy, fm, fd);
    env.solarTerm = term ? term.id : null;
    env.termLine = null;
    if (term) {
        // 節日與節氣同名同日（清明／冬至）時不重複列名，只留晝長附註
        const sameAsFestival = env.festival === term.id;
        let line = sameAsFestival ? '' : term.name[lang] || term.name.en;
        // 夏至／冬至附註晝長極值，方向依半球（南半球相反）
        const south = typeof env.lat === 'number' && env.lat < 0;
        if (term.id === 'xiazhi' || term.id === 'dongzhi') {
            const longest = (term.id === 'xiazhi') !== south;
            const note = lang === 'zh' ? (longest ? '晝最長' : '晝最短') : lang === 'ja' ? (longest ? '昼が最長' : '昼が最短') : longest ? 'longest day' : 'shortest day';
            line = line ? `${line} · ${note}` : note;
        }
        env.termLine = line || null;
    }
    // 今日月相名：月亮形狀本來就每天不同，標籤讓它在平日也可見
    const phaseName = MOON_PHASE_NAMES[moonPhaseIndex(moonIllumination(new Date(env.date)).phase)];
    env.moonLine = `☾ ${phaseName[lang] || phaseName.en}`;
    // 每日資訊行：節日 ❖／節氣／月相 ☾ 依序拼（平日至少有月相，永遠不空）
    env.dailyLine = [env.festivalLine, env.termLine, env.moonLine].filter(Boolean).join(' · ');
    // 主打星座標籤：天夠黑且有星座完整升起才有；位置還沒解析出來時是 null
    const fc =
        typeof env.lat === 'number' && typeof env.lon === 'number'
            ? featuredConstellation(new Date(env.date), env.lat, env.lon)
            : null;
    env.constellationLine = fc ? `✦ ${fc.name[lang] || fc.name.en}` : null;
    if (!env.place || !env.place.name) {
        env.placeLine = null;
        return env;
    }
    // 標籤上的時刻：預覽座標時顯示「當地太陽時」，平常就是訪客自己的時鐘
    let hh;
    let mm;
    if (env.preview && typeof env.lon === 'number') {
        const shifted = new Date(env.date + env.lon * 4 * 60000);
        hh = shifted.getUTCHours();
        mm = shifted.getUTCMinutes();
    } else {
        const d = new Date(env.date);
        hh = d.getHours();
        mm = d.getMinutes();
    }
    const time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const parts = [env.place.country ? `${env.place.name} · ${env.place.country}` : env.place.name, time];
    if (env.wx) {
        const label = (WX_LABELS[lang] || WX_LABELS.en)[env.wx];
        parts.push(typeof env.temp === 'number' ? `${label} ${Math.round(env.temp)}°C` : label);
    }
    env.placeLine = parts.join(' · ');
    return env;
}

function publish(env) {
    decorate(env);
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

/** IP 定位：順便帶回城市／國家（給地點標籤與語言判斷用） */
async function ipPosition() {
    try {
        const r = await fetchWithTimeout('https://ipwho.is/', 3500);
        const j = await r.json();
        if (j && j.success !== false && typeof j.latitude === 'number' && typeof j.longitude === 'number') {
            return {
                lat: j.latitude,
                lon: j.longitude,
                place: j.city ? { name: j.city, country: j.country || '' } : null,
                cc: j.country_code || null,
            };
        }
    } catch { /* 換下一家 */ }
    try {
        const r = await fetchWithTimeout('https://ipapi.co/json/', 3500);
        const j = await r.json();
        if (j && typeof j.latitude === 'number' && typeof j.longitude === 'number') {
            return {
                lat: j.latitude,
                lon: j.longitude,
                place: j.city ? { name: j.city, country: j.country_name || '' } : null,
                cc: j.country_code || null,
            };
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

function writeCache(env) {
    try {
        sessionStorage.setItem(
            CACHE_KEY,
            JSON.stringify({
                wx: env.wx,
                cloud: env.cloud,
                temp: env.temp,
                lat: env.lat,
                lon: env.lon,
                place: env.place,
                lang: env.lang,
                ts: Date.now(),
            }),
        );
    } catch { /* 無痕模式等：不快取也沒關係 */ }
}

async function resolveWeather(env) {
    if (!env.preview) {
        const cached = readCache();
        if (cached) {
            env.wx = cached.wx;
            env.cloud = cached.cloud;
            env.temp = typeof cached.temp === 'number' ? cached.temp : null;
            if (typeof cached.lat === 'number') env.lat = cached.lat;
            if (typeof cached.lon === 'number') env.lon = cached.lon;
            if (cached.place) env.place = cached.place;
            if (cached.lang) env.lang = cached.lang;
            env.source = 'open-meteo-cache';
            publish(env);
            return;
        }
    }
    try {
        let pos = null;
        if (typeof env.lat === 'number' && typeof env.lon === 'number') {
            pos = { lat: env.lat, lon: env.lon }; // 預覽座標：位置已定，不再打定位 API
        } else {
            const geo = await geoPosition();
            if (geo) {
                pos = geo;
            } else {
                const ip = await ipPosition();
                if (ip) {
                    pos = ip;
                    if (ip.place) env.place = ip.place;
                    const lang = langFromCountry(ip.cc);
                    if (lang) env.lang = lang;
                }
            }
            if (!pos) pos = TAIPEI;
            env.lat = pos.lat;
            env.lon = pos.lon;
        }
        if (env.wx) {
            publish(env); // 預覽已指定天氣：只補位置給太陽軌跡，不打天氣 API
            return;
        }
        const url =
            'https://api.open-meteo.com/v1/forecast?latitude=' +
            pos.lat.toFixed(4) +
            '&longitude=' +
            pos.lon.toFixed(4) +
            '&current=weather_code,cloud_cover,temperature_2m&forecast_days=1';
        const r = await fetchWithTimeout(url, 4500);
        const j = await r.json();
        const wx = wxFromCode(j?.current?.weather_code);
        if (!wx) {
            publish(env); // 至少把地點／位置發布出去（標籤與太陽位置都用得到）
            return;
        }
        env.wx = wx;
        env.cloud = typeof j.current.cloud_cover === 'number' ? j.current.cloud_cover : WX_DEFAULT_CLOUD[wx];
        env.temp = typeof j.current.temperature_2m === 'number' ? j.current.temperature_2m : null;
        env.source = 'open-meteo';
        if (!env.preview) writeCache(env);
        publish(env);
    } catch {
        // 靜默：首頁照常，只是沒有天氣變化；位置若已取得，太陽軌跡仍照常
        publish(env);
    }
}

/**
 * 啟動環境解析（index.astro 呼叫一次）。
 * 同步回傳目前狀態並發出第一次事件；天氣與地點查到後會再發一次事件。
 */
export function startParkEnv() {
    if (window.__parkEnvStarted) return window.__parkEnv;
    window.__parkEnvStarted = true;
    const preview = readPreview();
    const epoch = previewEpoch(preview);
    const date = epoch != null ? new Date(epoch) : new Date();
    const env = {
        tod: preview.tod || parkTod(date),
        wx: preview.wx,
        cloud: preview.wx ? WX_DEFAULT_CLOUD[preview.wx] : null,
        temp: null,
        source: preview.active ? 'preview' : 'clock',
        date: date.getTime(),
        lat: preview.lat,
        lon: preview.lon,
        place: preview.lat != null || preview.lon != null ? coordLabel(preview.lat ?? TAIPEI.lat, preview.lon ?? TAIPEI.lon) : null,
        lang: langFromNavigator(),
        preview: preview.active,
    };
    if (typeof env.lat !== 'number' && typeof env.lon !== 'number' && preview.active && preview.tod) {
        // 只給 tod 的預覽：地點維持未知 → 之後由定位流程補（park3d 會先用預設台北）
    }
    publish(env);
    if (!preview.wx) resolveWeather(env);
    else if (typeof env.lat !== 'number') resolveWeather(env); // 有 wx 預覽但沒座標：仍要補位置給太陽軌跡
    return env;
}
