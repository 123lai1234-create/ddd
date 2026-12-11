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

/* ── 節日判定（訪客當地公曆日期 → 節日 id） ──────────────────────────
   西曆節日直接比月／日；中秋與春節是農曆節日，公曆日期每年不同，
   這裡用「近年對照表」（2024–2031，日期經公開曆表查核）而非完整
   農曆演算法：查核錨點 2025 中秋 = 10/6、2026 中秋 = 9/25、
   2026 春節 = 2/17。表外年份農曆節日不觸發（西曆節日照常）。
   春節窗口：除夕（初一前 1 天）到初三（初一後 2 天）。 */
const LUNAR_FESTIVAL_DATES = {
    2024: { midAutumn: [9, 17], cny: [2, 10] },
    2025: { midAutumn: [10, 6], cny: [1, 29] },
    2026: { midAutumn: [9, 25], cny: [2, 17] },
    2027: { midAutumn: [9, 15], cny: [2, 6] },
    2028: { midAutumn: [10, 3], cny: [1, 26] },
    2029: { midAutumn: [9, 22], cny: [2, 13] },
    2030: { midAutumn: [9, 12], cny: [2, 3] },
    2031: { midAutumn: [10, 1], cny: [1, 23] },
};

/**
 * 依公曆年月日回傳節日 id：
 * 'christmas'（12/24–25）| 'midautumn'（農曆八月十五）| 'halloween'（10/31）|
 * 'newyear'（12/31–1/1）| 'cny'（春節窗口）| null（平日）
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
    }
    return null;
}
