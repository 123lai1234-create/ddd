/**
 * park-constellations.js — 四季代表星座的亮星目錄（內嵌資料，不載外部檔案）
 *
 * 收錄 8 組：獵戶座、冬季大三角、夏季大三角、天蠍座、北斗七星、獅子座、
 * 仙后座、飛馬座。座標是 J2000 赤經（時）／赤緯（度），星等是視星等。
 *
 * 定位不靠「依月份換星圖」：每顆星都由 park-astro.js 的 equatorialToAltAz()
 * 用訪客的經緯度＋日期＋當地時間（地方恆星時）換算成高度角／方位角，
 * 所以哪個星座在天上、升到哪、會不會被地平線擋住，全是真的天文結果——
 * 冬天晚上看得到獵戶、夏天它在白天那側；南半球季節自然相反。
 *
 * 資料形狀：
 *   STARS: { id: { zh, en, ra(時), dec(度), mag, tint? } }（tint 是色偏，省略=暖白）
 *   CONSTELLATIONS: [{ id, name: {zh,en,ja}, stars: [id…], lines: [[id,id]…] }]
 *   （大三角這類星群會共用其他星座的星，例如冬季大三角共用獵戶的參宿四。）
 */

import { equatorialToAltAz, sunPosition } from './park-astro.js';

const RAD = Math.PI / 180;

export const STARS = {
    /* ── 獵戶座 Orion ── */
    betelgeuse: { zh: '參宿四', en: 'Betelgeuse', ra: 5.9194, dec: 7.407, mag: 0.5, tint: [1.0, 0.72, 0.45] },
    bellatrix: { zh: '參宿五', en: 'Bellatrix', ra: 5.4189, dec: 6.3497, mag: 1.64 },
    alnitak: { zh: '參宿一', en: 'Alnitak', ra: 5.6793, dec: -1.9428, mag: 1.88 },
    alnilam: { zh: '參宿二', en: 'Alnilam', ra: 5.6036, dec: -1.2019, mag: 1.69 },
    mintaka: { zh: '參宿三', en: 'Mintaka', ra: 5.5334, dec: -0.2992, mag: 2.23 },
    saiph: { zh: '參宿六', en: 'Saiph', ra: 5.7959, dec: -9.6697, mag: 2.09 },
    rigel: { zh: '參宿七', en: 'Rigel', ra: 5.2423, dec: -8.2017, mag: 0.13, tint: [0.78, 0.86, 1.0] },
    meissa: { zh: '參宿增一', en: 'Meissa', ra: 5.5588, dec: 9.9342, mag: 3.33 },
    /* ── 冬季大三角的另外兩角 ── */
    sirius: { zh: '天狼星', en: 'Sirius', ra: 6.7525, dec: -16.7161, mag: -1.46, tint: [0.85, 0.9, 1.0] },
    procyon: { zh: '南河三', en: 'Procyon', ra: 7.655, dec: 5.225, mag: 0.34 },
    /* ── 夏季大三角 ── */
    vega: { zh: '織女星', en: 'Vega', ra: 18.6156, dec: 38.7837, mag: 0.03, tint: [0.8, 0.87, 1.0] },
    deneb: { zh: '天津四', en: 'Deneb', ra: 20.6905, dec: 45.2803, mag: 1.25 },
    altair: { zh: '牛郎星', en: 'Altair', ra: 19.8297, dec: 8.8683, mag: 0.76 },
    /* ── 天蠍座 Scorpius（頭 → 心 → 尾鉤） ── */
    piSco: { zh: '房宿一', en: 'Pi Scorpii', ra: 15.9809, dec: -26.1142, mag: 2.89 },
    dschubba: { zh: '房宿三', en: 'Dschubba', ra: 16.0056, dec: -22.6217, mag: 2.32 },
    acrab: { zh: '房宿四', en: 'Acrab', ra: 16.0906, dec: -19.8056, mag: 2.62 },
    antares: { zh: '心宿二', en: 'Antares', ra: 16.4901, dec: -26.432, mag: 0.96, tint: [1.0, 0.62, 0.38] },
    tauSco: { zh: '心宿增五', en: 'Tau Scorpii', ra: 16.5979, dec: -28.216, mag: 2.82 },
    epsSco: { zh: '尾宿二', en: 'Wei', ra: 16.8361, dec: -34.2932, mag: 2.29 },
    muSco: { zh: '尾宿五', en: 'Mu Scorpii', ra: 16.9097, dec: -38.0472, mag: 3.0 },
    etaSco: { zh: '尾宿六', en: 'Eta Scorpii', ra: 17.2026, dec: -43.2415, mag: 3.33 },
    sargas: { zh: '尾宿七', en: 'Sargas', ra: 17.622, dec: -42.9979, mag: 1.87 },
    iotaSco: { zh: '尾宿增二', en: 'Iota Scorpii', ra: 17.7931, dec: -40.127, mag: 3.03 },
    kappaSco: { zh: '尾宿增三', en: 'Kappa Scorpii', ra: 17.7081, dec: -39.03, mag: 2.39 },
    shaula: { zh: '尾宿八', en: 'Shaula', ra: 17.5601, dec: -37.1038, mag: 1.63 },
    lesath: { zh: '尾宿九', en: 'Lesath', ra: 17.5127, dec: -37.2957, mag: 2.69 },
    /* ── 北斗七星 Big Dipper ── */
    dubhe: { zh: '天樞', en: 'Dubhe', ra: 11.0621, dec: 61.7508, mag: 1.79 },
    merak: { zh: '天璇', en: 'Merak', ra: 11.0307, dec: 56.3824, mag: 2.37 },
    phecda: { zh: '天璣', en: 'Phecda', ra: 11.8972, dec: 53.6947, mag: 2.44 },
    megrez: { zh: '天權', en: 'Megrez', ra: 12.2571, dec: 57.0325, mag: 3.31 },
    alioth: { zh: '玉衡', en: 'Alioth', ra: 12.9005, dec: 55.9598, mag: 1.77 },
    mizar: { zh: '開陽', en: 'Mizar', ra: 13.3988, dec: 54.9253, mag: 2.27 },
    alkaid: { zh: '搖光', en: 'Alkaid', ra: 13.7923, dec: 49.3133, mag: 1.86 },
    /* ── 獅子座 Leo（鐮刀 + 三角） ── */
    rasElased: { zh: '軒轅十三', en: 'Ras Elased', ra: 9.7642, dec: 23.7742, mag: 2.98 },
    adhafera: { zh: '軒轅十一', en: 'Adhafera', ra: 10.2782, dec: 23.4173, mag: 3.33 },
    algieba: { zh: '軒轅十二', en: 'Algieba', ra: 10.3329, dec: 19.8417, mag: 2.01 },
    etaLeo: { zh: '軒轅十五', en: 'Eta Leonis', ra: 10.1222, dec: 16.7628, mag: 3.51 },
    regulus: { zh: '軒轅十四', en: 'Regulus', ra: 10.1395, dec: 11.9672, mag: 1.35 },
    zosma: { zh: '太微右垣二', en: 'Zosma', ra: 11.2351, dec: 20.5237, mag: 2.56 },
    chertan: { zh: '太微右垣四', en: 'Chertan', ra: 11.2373, dec: 15.4297, mag: 3.32 },
    denebola: { zh: '五帝座一', en: 'Denebola', ra: 11.8177, dec: 14.572, mag: 2.11 },
    /* ── 仙后座 Cassiopeia（W） ── */
    caph: { zh: '王良四', en: 'Caph', ra: 0.153, dec: 59.1498, mag: 2.27 },
    schedar: { zh: '王良一', en: 'Schedar', ra: 0.6751, dec: 56.5373, mag: 2.24 },
    gammaCas: { zh: '策', en: 'Gamma Cassiopeiae', ra: 0.9451, dec: 60.7167, mag: 2.47 },
    ruchbah: { zh: '閣道三', en: 'Ruchbah', ra: 1.4303, dec: 60.2353, mag: 2.68 },
    segin: { zh: '閣道增七', en: 'Segin', ra: 1.9066, dec: 63.67, mag: 3.38 },
    /* ── 飛馬座 Pegasus（秋季四邊形 + 馬頸） ── */
    markab: { zh: '室宿一', en: 'Markab', ra: 23.0794, dec: 15.2053, mag: 2.48 },
    scheat: { zh: '室宿二', en: 'Scheat', ra: 23.0629, dec: 28.0828, mag: 2.42 },
    alpheratz: { zh: '壁宿二', en: 'Alpheratz', ra: 0.1398, dec: 29.0906, mag: 2.06 },
    algenib: { zh: '壁宿一', en: 'Algenib', ra: 0.2206, dec: 15.1836, mag: 2.84 },
    biham: { zh: '危宿二', en: 'Biham', ra: 22.17, dec: 6.1978, mag: 3.53 },
    enif: { zh: '危宿三', en: 'Enif', ra: 21.7364, dec: 9.875, mag: 2.39 },
};

/** 星等 → 點大小（天狼星最大、3.5 等最小），給 park3d 的 Points shader 用 */
export function starPointSize(mag) {
    return Math.min(7.2, Math.max(2.6, 5.2 - mag * 0.9));
}

export const CONSTELLATIONS = [
    {
        id: 'orion',
        name: { zh: '獵戶座', en: 'Orion', ja: 'オリオン座' },
        stars: ['meissa', 'bellatrix', 'betelgeuse', 'mintaka', 'alnilam', 'alnitak', 'saiph', 'rigel'],
        lines: [
            ['bellatrix', 'betelgeuse'],
            ['bellatrix', 'meissa'],
            ['meissa', 'betelgeuse'],
            ['bellatrix', 'mintaka'],
            ['betelgeuse', 'alnitak'],
            ['mintaka', 'alnilam'],
            ['alnilam', 'alnitak'],
            ['alnitak', 'saiph'],
            ['mintaka', 'rigel'],
        ],
    },
    {
        id: 'winterTriangle',
        name: { zh: '冬季大三角', en: 'Winter Triangle', ja: '冬の大三角' },
        stars: ['betelgeuse', 'sirius', 'procyon'],
        lines: [
            ['betelgeuse', 'sirius'],
            ['sirius', 'procyon'],
            ['procyon', 'betelgeuse'],
        ],
    },
    {
        id: 'summerTriangle',
        name: { zh: '夏季大三角', en: 'Summer Triangle', ja: '夏の大三角' },
        stars: ['vega', 'deneb', 'altair'],
        lines: [
            ['vega', 'deneb'],
            ['deneb', 'altair'],
            ['altair', 'vega'],
        ],
    },
    {
        id: 'scorpius',
        name: { zh: '天蠍座', en: 'Scorpius', ja: 'さそり座' },
        stars: [
            'piSco', 'dschubba', 'acrab', 'antares', 'tauSco', 'epsSco', 'muSco',
            'etaSco', 'sargas', 'iotaSco', 'kappaSco', 'shaula', 'lesath',
        ],
        lines: [
            ['piSco', 'dschubba'],
            ['dschubba', 'acrab'],
            ['dschubba', 'antares'],
            ['antares', 'tauSco'],
            ['tauSco', 'epsSco'],
            ['epsSco', 'muSco'],
            ['muSco', 'etaSco'],
            ['etaSco', 'sargas'],
            ['sargas', 'iotaSco'],
            ['iotaSco', 'kappaSco'],
            ['kappaSco', 'shaula'],
            ['shaula', 'lesath'],
        ],
    },
    {
        id: 'bigDipper',
        name: { zh: '北斗七星', en: 'Big Dipper', ja: '北斗七星' },
        stars: ['dubhe', 'merak', 'phecda', 'megrez', 'alioth', 'mizar', 'alkaid'],
        lines: [
            ['dubhe', 'merak'],
            ['merak', 'phecda'],
            ['phecda', 'megrez'],
            ['megrez', 'dubhe'],
            ['megrez', 'alioth'],
            ['alioth', 'mizar'],
            ['mizar', 'alkaid'],
        ],
    },
    {
        id: 'leo',
        name: { zh: '獅子座', en: 'Leo', ja: 'しし座' },
        stars: ['rasElased', 'adhafera', 'algieba', 'etaLeo', 'regulus', 'zosma', 'chertan', 'denebola'],
        lines: [
            ['rasElased', 'adhafera'],
            ['adhafera', 'algieba'],
            ['algieba', 'etaLeo'],
            ['etaLeo', 'regulus'],
            ['algieba', 'zosma'],
            ['zosma', 'chertan'],
            ['chertan', 'denebola'],
            ['denebola', 'zosma'],
        ],
    },
    {
        id: 'cassiopeia',
        name: { zh: '仙后座', en: 'Cassiopeia', ja: 'カシオペヤ座' },
        stars: ['caph', 'schedar', 'gammaCas', 'ruchbah', 'segin'],
        lines: [
            ['caph', 'schedar'],
            ['schedar', 'gammaCas'],
            ['gammaCas', 'ruchbah'],
            ['ruchbah', 'segin'],
        ],
    },
    {
        id: 'pegasus',
        name: { zh: '飛馬座', en: 'Pegasus', ja: 'ペガスス座' },
        stars: ['markab', 'scheat', 'alpheratz', 'algenib', 'biham', 'enif'],
        lines: [
            ['markab', 'scheat'],
            ['scheat', 'alpheratz'],
            ['alpheratz', 'algenib'],
            ['algenib', 'markab'],
            ['markab', 'biham'],
            ['biham', 'enif'],
        ],
    },
];

/** 全部目錄星的 id（去重後），park3d 建 Points 時用 */
export const ALL_STAR_IDS = [...new Set(CONSTELLATIONS.flatMap((c) => c.stars))];

/**
 * 算每個星座在給定時刻／地點的狀態：
 *   { constellation, positions: Map<id,{altitude,azimuth}>, allUp, meanAlt }
 * alt/az 是弧度。allUp = 主要星全在地平線上；meanAlt = 平均高度角（弧度）。
 */
export function constellationStates(date, lat, lon) {
    return CONSTELLATIONS.map((c) => {
        const positions = new Map();
        let sum = 0;
        let allUp = true;
        for (const id of c.stars) {
            const s = STARS[id];
            const p = equatorialToAltAz(s.ra * 15 * RAD, s.dec * RAD, date, lat, lon);
            positions.set(id, p);
            sum += p.altitude;
            if (p.altitude <= 0) allUp = false;
        }
        return { constellation: c, positions, allUp, meanAlt: sum / c.stars.length };
    });
}

/**
 * 「目前主打星座」：天夠黑（太陽高度 < −2°）時，從完整升起的星座裡
 * 挑平均高度最高的一組。沒有符合的就回 null（白天／星座都沒升起）。
 */
export function featuredConstellation(date, lat, lon) {
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;
    const sp = sunPosition(date, lat, lon);
    if (sp.altitude / RAD > -2) return null;
    let best = null;
    for (const st of constellationStates(date, lat, lon)) {
        if (!st.allUp || st.meanAlt / RAD < 10) continue;
        if (!best || st.meanAlt > best.meanAlt) best = st;
    }
    return best ? best.constellation : null;
}
