/**
 * park-astro.js — 太陽／月亮的真實天文計算（SunCalc 公式自實作，不載外部函式庫）
 *
 * 給 park3d.js 算場景裡太陽、月亮的即時位置與月相用：
 *   sunPosition(date, lat, lon)      → { altitude, azimuth }（弧度）
 *   moonPosition(date, lat, lon)     → { altitude, azimuth, distance }
 *   moonIllumination(date)           → { fraction, phase, angle }
 *
 * azimuth 沿用 SunCalc 慣例：從「南方」起算、往西為正（弧度）。
 * 轉成羅盤方位（北=0、東=π/2）要 +π；轉 three.js 場景方向見 park3d.js 的 dirFromAltAz()。
 *
 * 因為用的是絕對時間（Date）+ 經緯度，結果自然跟著緯度與季節變：
 * 熱帶近直射、高緯度低斜、南北半球季節相反；極圈永晝／永夜時太陽整天
 * 在地平線同一側（高度角不跨零），呼叫端用高度角驅動光線就不會壞掉。
 *
 * 月相 phase：0 = 朔（新月）、0.25 = 上弦、0.5 = 望（滿月）、0.75 = 下弦。
 * fraction 是被照亮的比例（0–1）。月相全地球同日同形，差別只在升落時間
 * 與亮面朝向（南半球左右相反，由呼叫端翻面處理）。
 */

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397; // 黃赤交角
const SUN_DIST_KM = 149598000;

const toJulian = (date) => date.valueOf() / DAY_MS - 0.5 + J1970;
const toDays = (date) => toJulian(date) - J2000;

function solarMeanAnomaly(d) {
    return RAD * (357.5291 + 0.98560028 * d);
}

function eclipticLongitude(M) {
    const center = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
    const perihelion = RAD * 102.9372;
    return M + center + perihelion + Math.PI;
}

function declination(l, b = 0) {
    return Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l));
}

function rightAscension(l, b = 0) {
    return Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l));
}

function siderealTime(d, lw) {
    return RAD * (280.16 + 360.9856235 * d) - lw;
}

function solarCoords(d) {
    const M = solarMeanAnomaly(d);
    const L = eclipticLongitude(M);
    return { dec: declination(L), ra: rightAscension(L) };
}

function moonCoords(d) {
    const L = RAD * (218.316 + 13.176396 * d); // 月亮平均黃經
    const M = RAD * (134.963 + 13.064993 * d); // 月亮平均近點角
    const F = RAD * (93.272 + 13.22935 * d); // 月亮平均角距離
    const l = L + RAD * 6.289 * Math.sin(M); // 黃經
    const b = RAD * 5.128 * Math.sin(F); // 黃緯
    const dist = 385001 - 20905 * Math.cos(M); // 地月距離（km）
    return { ra: rightAscension(l, b), dec: declination(l, b), dist };
}

function azimuthFromSouth(H, phi, dec) {
    return Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
}

function altitudeOf(H, phi, dec) {
    return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
}

/** 太陽位置：altitude 高度角（弧度，地平線 = 0），azimuth 從南方起算往西為正 */
export function sunPosition(date, lat, lon) {
    const lw = RAD * -lon;
    const phi = RAD * lat;
    const d = toDays(date);
    const c = solarCoords(d);
    const H = siderealTime(d, lw) - c.ra;
    return { altitude: altitudeOf(H, phi, c.dec), azimuth: azimuthFromSouth(H, phi, c.dec) };
}

/** 月亮位置（含視差造成的大氣折射近似修正，跟 SunCalc 同式） */
export function moonPosition(date, lat, lon) {
    const lw = RAD * -lon;
    const phi = RAD * lat;
    const d = toDays(date);
    const c = moonCoords(d);
    const H = siderealTime(d, lw) - c.ra;
    let h = altitudeOf(H, phi, c.dec);
    h += (RAD * 0.017) / Math.tan(h + (RAD * 10.26) / (h + RAD * 5.1));
    return { altitude: h, azimuth: azimuthFromSouth(H, phi, c.dec), distance: c.dist };
}

/**
 * 任意天體的赤道座標 → 地平座標（給星座亮星定位用，park-constellations.js）。
 * ra／dec 用弧度（dec 北天極為正）；回傳與 sunPosition 相同的慣例：
 * altitude 高度角（弧度），azimuth 從南方起算往西為正。
 * 內部走地方恆星時（LST = 恆星時 − 赤經 = 時角），所以同一顆星在不同
 * 日期／時間／經度會落在不同方位，季節與南北半球差異自然成立。
 */
export function equatorialToAltAz(ra, dec, date, lat, lon) {
    const lw = RAD * -lon;
    const phi = RAD * lat;
    const d = toDays(date);
    const H = siderealTime(d, lw) - ra;
    return { altitude: altitudeOf(H, phi, dec), azimuth: azimuthFromSouth(H, phi, dec) };
}

/** 太陽視黃經（度，0–360）：春分點 = 0、夏至 = 90、秋分 = 180、冬至 = 270。節氣就是它的 15° 刻度。
    注意：eclipticLongitude() 的近日點黃經是 J2000 定值，沒算歲差＋拱線進動
    （ϖ 每日約 +0.0000471°），到 2026 年會累積約 −0.45°（≈ 節氣晚算半天到一天，
    實測冬至／立春會落錯日）。這裡只對「黃經」用途補上進動修正，日月位置
    計算維持原式不動（那邊的精度需求不同、且已驗證過）。 */
export function solarLongitudeDeg(date) {
    const d = toDays(date);
    const L = eclipticLongitude(solarMeanAnomaly(d)) / RAD + 0.0000471 * d;
    return ((L % 360) + 360) % 360;
}

/** 月相：fraction 照亮比例、phase 0–1（0 朔／0.25 上弦／0.5 望／0.75 下弦）、angle 亮緣方位角 */
export function moonIllumination(date) {
    const d = toDays(date);
    const s = solarCoords(d);
    const m = moonCoords(d);
    const phi = Math.acos(
        Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra),
    );
    const inc = Math.atan2(SUN_DIST_KM * Math.sin(phi), m.dist - SUN_DIST_KM * Math.cos(phi));
    const angle = Math.atan2(
        Math.cos(s.dec) * Math.sin(s.ra - m.ra),
        Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra),
    );
    return {
        fraction: (1 + Math.cos(inc)) / 2,
        phase: 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI,
        angle,
    };
}

/* ── 二十四節氣 ─────────────────────────────────────────────────────
   節氣 = 太陽視黃經每 15° 一個刻度（立春 315°、春分 0°、夏至 90°…）。
   這裡不用對照表：直接用上面 SunCalc 同源公式算黃經，看「今天之內」
   黃經有沒有跨過刻度，跨過的那個刻度就是今天的節氣（以訪客當地日為準）。
   已用 2026 全年 24 節氣逐一對公開曆表驗證（台灣時區）：23 個落在
   正確日期；冬至的時刻是 12/21 20:50 UTC = 台灣 12/22 04:50，所以
   台灣的冬至日是 12/22，算法在 UTC+8 給 12/22 與天文時刻一致
   （若用 UTC 日界則給 12/21，差一天來自時區而非算法）。
   fx 是給場景的輕量氛圍提示：drizzle 細雨／mist 晨霧／frost 霜色／
   snow 飄雪／warm 暖調，其餘 null 只換標籤與微染色（tint）。 */
export const SOLAR_TERMS = [
    { id: 'lichun', lon: 315, name: { zh: '立春', en: 'Start of Spring', ja: '立春' }, fx: null, tint: 0x9fd08a },
    { id: 'yushui', lon: 330, name: { zh: '雨水', en: 'Rain Water', ja: '雨水' }, fx: 'drizzle', tint: 0x9db8c8 },
    { id: 'jingzhe', lon: 345, name: { zh: '驚蟄', en: 'Awakening of Insects', ja: '啓蟄' }, fx: null, tint: 0xa8c686 },
    { id: 'chunfen', lon: 0, name: { zh: '春分', en: 'Spring Equinox', ja: '春分' }, fx: null, tint: 0xb5d99a },
    { id: 'qingming', lon: 15, name: { zh: '清明', en: 'Qingming', ja: '清明' }, fx: 'drizzle', tint: 0x9fb08e },
    { id: 'guyu', lon: 30, name: { zh: '穀雨', en: 'Grain Rain', ja: '穀雨' }, fx: 'drizzle', tint: 0x8fae7d },
    { id: 'lixia', lon: 45, name: { zh: '立夏', en: 'Start of Summer', ja: '立夏' }, fx: null, tint: 0x7fb069 },
    { id: 'xiaoman', lon: 60, name: { zh: '小滿', en: 'Grain Buds', ja: '小満' }, fx: null, tint: 0x74a75e },
    { id: 'mangzhong', lon: 75, name: { zh: '芒種', en: 'Grain in Ear', ja: '芒種' }, fx: null, tint: 0x86b06a },
    { id: 'xiazhi', lon: 90, name: { zh: '夏至', en: 'Summer Solstice', ja: '夏至' }, fx: null, tint: 0xf2d06b },
    { id: 'xiaoshu', lon: 105, name: { zh: '小暑', en: 'Minor Heat', ja: '小暑' }, fx: null, tint: 0xe8b45a },
    { id: 'dashu', lon: 120, name: { zh: '大暑', en: 'Major Heat', ja: '大暑' }, fx: null, tint: 0xe09f4e },
    { id: 'liqiu', lon: 135, name: { zh: '立秋', en: 'Start of Autumn', ja: '立秋' }, fx: null, tint: 0xd9a05b },
    { id: 'chushu', lon: 150, name: { zh: '處暑', en: 'End of Heat', ja: '処暑' }, fx: null, tint: 0xd29a52 },
    { id: 'bailu', lon: 165, name: { zh: '白露', en: 'White Dew', ja: '白露' }, fx: 'mist', tint: 0xcfd4c2 },
    { id: 'qiufen', lon: 180, name: { zh: '秋分', en: 'Autumn Equinox', ja: '秋分' }, fx: null, tint: 0xc97e3f },
    { id: 'hanlu', lon: 195, name: { zh: '寒露', en: 'Cold Dew', ja: '寒露' }, fx: 'mist', tint: 0xb9c0b4 },
    { id: 'shuangjiang', lon: 210, name: { zh: '霜降', en: "Frost's Descent", ja: '霜降' }, fx: 'frost', tint: 0xd8dee2 },
    { id: 'lidong', lon: 225, name: { zh: '立冬', en: 'Start of Winter', ja: '立冬' }, fx: null, tint: 0xa8b6c4 },
    { id: 'xiaoxue', lon: 240, name: { zh: '小雪', en: 'Minor Snow', ja: '小雪' }, fx: 'snow', tint: 0xdfe6ee },
    { id: 'daxue', lon: 255, name: { zh: '大雪', en: 'Major Snow', ja: '大雪' }, fx: 'snow', tint: 0xe8eef4 },
    { id: 'dongzhi', lon: 270, name: { zh: '冬至', en: 'Winter Solstice', ja: '冬至' }, fx: 'warm', tint: 0xf0b269 },
    { id: 'xiaohan', lon: 285, name: { zh: '小寒', en: 'Minor Cold', ja: '小寒' }, fx: null, tint: 0xc4d2e0 },
    { id: 'dahan', lon: 300, name: { zh: '大寒', en: 'Major Cold', ja: '大寒' }, fx: null, tint: 0xbcccda },
];
export const SOLAR_TERM_BY_ID = Object.fromEntries(SOLAR_TERMS.map((t) => [t.id, t]));

/**
 * 傳入「訪客當地」年月日，若當天是節氣日回傳節氣物件，否則 null。
 * 用當地 00:00 → 次日 00:00 之間黃經是否跨過 15° 刻度判定（一天最多跨一個）。
 */
export function solarTermOn(y, m, d) {
    const l0 = solarLongitudeDeg(new Date(y, m - 1, d, 0, 0, 0));
    let l1 = solarLongitudeDeg(new Date(y, m - 1, d, 24, 0, 0));
    if (l1 < l0) l1 += 360; // 跨春分點 360→0 的換日
    const i0 = Math.floor(l0 / 15);
    const i1 = Math.floor(l1 / 15);
    if (i1 <= i0) return null;
    const lon = (i1 * 15) % 360;
    return SOLAR_TERMS.find((t) => t.lon === lon) || null;
}

/** 月相八分名（依 phase 0–1 切八段，段中心依序是 朔／眉／上弦／盈凸／望／虧凸／下弦／殘） */
export const MOON_PHASE_NAMES = [
    { zh: '新月', en: 'New Moon', ja: '新月' },
    { zh: '眉月', en: 'Waxing Crescent', ja: '三日月' },
    { zh: '上弦月', en: 'First Quarter', ja: '上弦の月' },
    { zh: '盈凸月', en: 'Waxing Gibbous', ja: '十三夜' },
    { zh: '滿月', en: 'Full Moon', ja: '満月' },
    { zh: '虧凸月', en: 'Waning Gibbous', ja: '十六夜' },
    { zh: '下弦月', en: 'Last Quarter', ja: '下弦の月' },
    { zh: '殘月', en: 'Waning Crescent', ja: '有明月' },
];
export function moonPhaseIndex(phase) {
    return ((Math.round(phase * 8) % 8) + 8) % 8;
}

/**
 * 「當地季節年」的日序（連續值 0–365.25）：以北半球曆日為基準，
 * 南半球 +半年，讓 80 ≈ 當地春分、172 ≈ 當地夏至、266 ≈ 當地秋分、
 * 355 ≈ 當地冬至，不論訪客在哪個半球都成立。給植被顏色與季節粒子用。
 */
export function seasonLocalDoy(date, lat) {
    const start = Date.UTC(date.getFullYear(), 0, 0);
    const doy = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / DAY_MS;
    const frac = (date.getHours() * 60 + date.getMinutes()) / 1440;
    let v = doy + frac + (lat < 0 ? 182.625 : 0);
    v %= 365.25;
    if (v < 0) v += 365.25;
    return v;
}

/* ── 節日判定（訪客當地公曆日期 → 節日 id） ──────────────────────────
   西曆節日直接比月／日；農曆節日（春節／中秋／端午／七夕／重陽）公曆
   日期每年不同，用「近年對照表」（2024–2031）而非完整農曆演算法。
   查核依據（2026-12 多源對照）：
   - 春節／中秋：公開曆表，錨點 2025 中秋 = 10/6、2026 中秋 = 9/25、2026 春節 = 2/17。
   - 端午：timeanddate（中／台兩頁一致）＋ travelchinaguide ＋ chineselunarcalendar.org 三源一致。
   - 七夕：chineselunarcalendar.org ＋ chinesecalendaratlas ＋ jadealmanac 三源一致。
   - 重陽：timeanddate ＋ chineselunarcalendar.org ＋ 香港天文台曆表（fengshui-zen 轉錄）三源一致。
   - 元宵（農曆正月十五）不另列表：恆等於初一 + 14 天，由 cny 日期直接推算
     （回推驗證：2024 → 2/24、2025 → 2/12、2026 → 3/3，皆與公開曆表相符）。
   表外年份農曆節日不觸發（西曆與節氣節日照常）。
   春節窗口：除夕（初一前 1 天）到初三（初一後 2 天）。
   清明與冬至是節氣日：走 solarTermOn() 的天文算法，不查表。
   母親節 = 5 月第二個週日（算法：5 月第一個週日 + 7 天）。
   同日撞期優先序：既有五大節日 ＞ 農曆新節日 ＞ 清明／冬至 ＞ 西曆小節日。 */
const LUNAR_FESTIVAL_DATES = {
    2024: { midAutumn: [9, 17], cny: [2, 10], dragonBoat: [6, 10], qixi: [8, 10], chongyang: [10, 11] },
    2025: { midAutumn: [10, 6], cny: [1, 29], dragonBoat: [5, 31], qixi: [8, 29], chongyang: [10, 29] },
    2026: { midAutumn: [9, 25], cny: [2, 17], dragonBoat: [6, 19], qixi: [8, 19], chongyang: [10, 18] },
    2027: { midAutumn: [9, 15], cny: [2, 6], dragonBoat: [6, 9], qixi: [8, 8], chongyang: [10, 8] },
    2028: { midAutumn: [10, 3], cny: [1, 26], dragonBoat: [5, 28], qixi: [8, 26], chongyang: [10, 26] },
    2029: { midAutumn: [9, 22], cny: [2, 13], dragonBoat: [6, 16], qixi: [8, 16], chongyang: [10, 16] },
    2030: { midAutumn: [9, 12], cny: [2, 3], dragonBoat: [6, 5], qixi: [8, 5], chongyang: [10, 5] },
    2031: { midAutumn: [10, 1], cny: [1, 23], dragonBoat: [6, 24], qixi: [8, 24], chongyang: [10, 24] },
};

/**
 * 依公曆年月日回傳節日 id（撞期依上方優先序）：
 * 'christmas'（12/24–25）| 'midautumn'（農曆八月十五）| 'halloween'（10/31）|
 * 'newyear'（12/31–1/1）| 'cny'（春節窗口）| 'lanternfest'（元宵）|
 * 'dragonboat'（端午）| 'qixi'（七夕）| 'chongyang'（重陽）|
 * 'qingming'（清明節氣日）| 'dongzhi'（冬至節氣日）|
 * 'valentines'（2/14）| 'children'（4/4）| 'mothersday'（5 月第二個週日）|
 * 'fathersday'（8/8）| null（平日）
 */
export function festivalOn(y, m, d) {
    if (m === 12 && (d === 24 || d === 25)) return 'christmas';
    if (m === 10 && d === 31) return 'halloween';
    if ((m === 12 && d === 31) || (m === 1 && d === 1)) return 'newyear';
    const row = LUNAR_FESTIVAL_DATES[y];
    if (row) {
        if (row.midAutumn[0] === m && row.midAutumn[1] === d) return 'midautumn';
        const diff = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, row.cny[0] - 1, row.cny[1])) / DAY_MS);
        if (diff >= -1 && diff <= 2) return 'cny';
        if (diff === 14) return 'lanternfest'; // 元宵 = 初一 + 14 天
        if (row.dragonBoat[0] === m && row.dragonBoat[1] === d) return 'dragonboat';
        if (row.qixi[0] === m && row.qixi[1] === d) return 'qixi';
        if (row.chongyang[0] === m && row.chongyang[1] === d) return 'chongyang';
    }
    const term = solarTermOn(y, m, d);
    if (term && term.id === 'qingming') return 'qingming';
    if (term && term.id === 'dongzhi') return 'dongzhi';
    if (m === 2 && d === 14) return 'valentines';
    if (m === 4 && d === 4) return 'children';
    if (m === 5) {
        // 母親節：5 月第二個週日 = 第一個週日（1–7 日中 weekday=0 者）+ 7 天
        const firstDow = new Date(y, 4, 1).getDay();
        const secondSunday = (firstDow === 0 ? 1 : 8 - firstDow) + 7;
        if (d === secondSunday) return 'mothersday';
    }
    if (m === 8 && d === 8) return 'fathersday';
    return null;
}
