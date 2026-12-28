/**
 * 首頁水族館設定檔（唯一資料來源）
 *
 * AquariumTank.astro（名牌/導覽牌）與 src/lib/aquarium.js（游動/場景）
 * 都只讀這份設定，不要把物種或展缸寫死在程式裡。
 *
 * ── 新物種上架流程（模型到位後）──
 * 1. 把烘焙好的 GLB 放進 astro/public/models/aquarium/<id>.glb
 *    （檔名必須等於該物種的 id；長軸 X、頭朝 +X、中心原點、全長 1）
 * 2. 在下面 SPECIES 找到該物種：model 改 true、inTank 改 true
 * 3. url/page 還沒定的物種先保持 null —— 名牌會顯示「→ 即將登場」
 *    （TODO：連結對照由主對話決定後再補）
 *
 * 欄位說明：
 * - x/y：名牌初始位置（缸寬/高 %），JS 接手後由游動位置覆蓋
 * - visual：2D 向量退回畫法的造型參數（3D 模型未載入時用）＋ 3D 波浪頻率
 * - swim：depth 深度 0 遠～1 近、yBand 活動高度帶、dir 初始朝向
 * - decor3d：程序化 three.js 造景（aquarium3d.js 依 type 生成，不用模型檔）
 *   x 為缸寬比例 0~1、z 為前後深度（負=遠）、s 為尺度倍率
 */

export const TANKS = [
    {
        id: 'stream', no: 'A', name: '台灣溪流區', en: 'TAIWAN STREAM',
        desc: '台灣溪流與池塘的魚蝦：吳郭魚、香魚、石斑，還有在水草間忙進忙出的米蝦。',
        water: ['#1a8593', '#116b7a', '#0a4a5c'],
        fog: '#2b7d8c',
        beam: 0.06,
        substrate: { color: '#d9c69c', h: 26 },
        particle: 'bubble',
        plants: {
            color: 'rgba(46,125,91,0.9)',
            xs: [0.05, 0.19, 0.46, 0.71, 0.93],
            blades: 4, hMin: 54, hVar: 40,
        },
        rocks2d: [{ x: 0.31, r: 30 }, { x: 0.60, r: 22 }, { x: 0.84, r: 36 }],
        decor3d: [
            { type: 'rock', x: 0.12, z: -34, s: 1.1 },
            { type: 'rock', x: 0.55, z: -42, s: 0.8 },
            { type: 'rock', x: 0.88, z: -26, s: 1.3 },
            { type: 'kelp', x: 0.30, z: -30, s: 0.9 },
            { type: 'kelp', x: 0.76, z: -38, s: 1.1 },
        ],
    },
    {
        id: 'reef', no: 'B', name: '珊瑚礁區', en: 'CORAL REEF',
        desc: '熱帶珊瑚礁：鹿角珊瑚與海葵圍成的礁石群，是小丑魚和海馬的家。',
        water: ['#1b9aaa', '#0f7d95', '#0a5570'],
        fog: '#2b7d8c',
        beam: 0.09,
        substrate: { color: '#e6d7ae', h: 24 },
        particle: 'bubble',
        plants: { color: 'rgba(46,125,91,0)', xs: [], blades: 0, hMin: 0, hVar: 0 },
        rocks2d: [],
        decor3d: [
            { type: 'rock', x: 0.16, z: -30, s: 1.5 },
            { type: 'rock', x: 0.50, z: -44, s: 1.9 },
            { type: 'rock', x: 0.84, z: -28, s: 1.3 },
            { type: 'coral', x: 0.34, z: -18, s: 1.5, color: '#e8875e' },
            { type: 'coral', x: 0.66, z: -22, s: 1.7, color: '#e2799b' },
            { type: 'brain', x: 0.52, z: -12, s: 1.35 },
            { type: 'anemone', x: 0.22, z: -8, s: 1.4 },
            { type: 'anemone', x: 0.80, z: -14, s: 1.1 },
            { type: 'shell', x: 0.42, z: 6, s: 0.9 },
            { type: 'shell', x: 0.70, z: 10, s: 0.7 },
            { type: 'starfish', x: 0.58, z: 14, s: 1.0 },
            { type: 'starfish', x: 0.10, z: 8, s: 0.8 },
            { type: 'kelp', x: 0.93, z: -34, s: 1.2 },
        ],
    },
    {
        id: 'tropical', no: 'C', name: '熱帶觀賞區', en: 'TROPICAL',
        desc: '水草缸的經典陣容：孔雀魚、紅蓮燈與神仙魚，在沉木與水草之間穿梭。',
        water: ['#2b9085', '#17685f', '#0a453f'],
        fog: '#2e7d74',
        beam: 0.05,
        substrate: { color: '#8a7355', h: 26 },
        particle: 'bubble',
        plants: {
            color: 'rgba(38,140,84,0.92)',
            xs: [0.04, 0.16, 0.34, 0.55, 0.78, 0.95],
            blades: 5, hMin: 74, hVar: 52,
        },
        rocks2d: [{ x: 0.44, r: 20 }, { x: 0.90, r: 26 }],
        decor3d: [
            { type: 'driftwood', x: 0.30, z: -20, s: 1.2 },
            { type: 'driftwood', x: 0.74, z: -30, s: 0.9 },
            { type: 'rock', x: 0.58, z: -36, s: 0.9 },
            { type: 'kelp', x: 0.10, z: -24, s: 1.3 },
            { type: 'kelp', x: 0.88, z: -18, s: 1.1 },
        ],
    },
    {
        id: 'deep', no: 'D', name: '深海區', en: 'DEEP SEA',
        desc: '陽光到不了的深藍：只有微光浮游生物與自帶燈籠的魚，在黑暗裡一閃一閃。',
        water: ['#0d3355', '#07203c', '#020a18'],
        fog: '#123a5c',
        beam: 0,
        substrate: { color: '#0a1826', h: 22 },
        particle: 'snow',
        plants: { color: 'rgba(46,125,91,0)', xs: [], blades: 0, hMin: 0, hVar: 0 },
        rocks2d: [],
        decor3d: [
            { type: 'rock', x: 0.18, z: -30, s: 1.6, color: '#1c2f42' },
            { type: 'rock', x: 0.82, z: -36, s: 1.9, color: '#16283c' },
            { type: 'glow', x: 0.30, z: -6, s: 1.0 },
            { type: 'glow', x: 0.52, z: -16, s: 0.7 },
            { type: 'glow', x: 0.68, z: -2, s: 1.2 },
            { type: 'glow', x: 0.42, z: -24, s: 0.55 },
            { type: 'glow', x: 0.88, z: -12, s: 0.8 },
        ],
    },
];

export const SPECIES = [
    /* ═══ A 台灣溪流區（既有 8 種，連結對照不可改） ═══ */
    { id: 'tilapia', tank: 'stream', name: '吳郭魚', latin: 'Oreochromis mossambicus', page: '不說農場', url: '/games/farm', emoji: '🐟', x: 22, y: 36, model: true, inTank: true,
      visual: { kind: 'fish', len: 98, wid: 31, cruise: 34, body: '#7d8b74', belly: '#b3bfa4', tail: '#c96f4a', pattern: 'bars' },
      swim: { depth: 0.92, yBand: [0.18, 0.62], dir: 1 } },
    { id: 'bream', tank: 'stream', name: '台灣鯛', latin: 'Oreochromis spp.', page: '生醫實驗室', url: '/bio-lab', emoji: '🐠', x: 58, y: 27, model: true, inTank: true,
      visual: { kind: 'fish', len: 88, wid: 31, cruise: 38, body: '#dfa08c', belly: '#f4d3c2', tail: '#c97a5e', pattern: 'none' },
      swim: { depth: 0.55, yBand: [0.14, 0.55], dir: -1 } },
    { id: 'eel', tank: 'stream', name: '鰻魚', latin: 'Anguilla japonica', page: '韌體一條龍', url: '/firmware', emoji: '🐟', x: 74, y: 50, model: true, inTank: true,
      visual: { kind: 'fish', len: 165, wid: 13, cruise: 30, body: '#55553c', belly: '#74744f', tail: '#55553c', pattern: 'eel', segs: 13, waveAmp: 2.1, waveFreq: 6.5 },
      swim: { depth: 0.50, yBand: [0.32, 0.70], dir: -1 } },
    { id: 'ayu', tank: 'stream', name: '香魚', latin: 'Plecoglossus altivelis', page: '音樂 MV', url: '/music', emoji: '🐟', x: 38, y: 17, model: true, inTank: true,
      visual: { kind: 'fish', len: 74, wid: 17, cruise: 47, body: '#9db98d', belly: '#d3e0bf', tail: '#87a878', pattern: 'line' },
      swim: { depth: 0.18, yBand: [0.11, 0.44], dir: 1 } },
    { id: 'grouper', tank: 'stream', name: '石斑', latin: 'Epinephelus spp.', page: '作品頁', url: '/works', emoji: '🐠', x: 85, y: 30, model: true, inTank: true,
      visual: { kind: 'fish', len: 100, wid: 41, cruise: 26, body: '#8a6f4d', belly: '#b89c6e', tail: '#77572f', pattern: 'spots' },
      swim: { depth: 0.30, yBand: [0.15, 0.50], dir: -1 } },
    { id: 'crystal', tank: 'stream', name: '水晶蝦', latin: 'Caridina cantonensis', page: '3D 畫廊', url: '/3d-gallery', emoji: '🦐', x: 30, y: 68, model: true, inTank: true,
      visual: { kind: 'shrimp', len: 58, cruise: 15, body: '#eae3d3', band: '#d94f3d', claw: null, waveFreq: 11 },
      swim: { depth: 0.85, yBand: [0.52, 0.84], dir: 1 } },
    { id: 'prawn', tank: 'stream', name: '泰國蝦', latin: 'Macrobrachium rosenbergii', page: '遊戲區', url: '/games', emoji: '🦐', x: 66, y: 76, model: true, inTank: true,
      visual: { kind: 'shrimp', len: 90, cruise: 14, body: '#7787a3', band: '#5d6f8c', claw: '#5b7fb8', waveFreq: 11 },
      swim: { depth: 0.62, yBand: [0.60, 0.88], dir: -1 } },
    { id: 'rice', tank: 'stream', name: '米蝦', latin: 'Neocaridina davidi', page: 'LINE 機器人', url: '/life', emoji: '🦐', x: 50, y: 53, model: true, inTank: true,
      visual: { kind: 'shrimp', len: 42, cruise: 17, body: 'rgba(216,158,90,0.78)', band: 'rgba(186,128,66,0.85)', claw: null, waveFreq: 11 },
      swim: { depth: 0.35, yBand: [0.30, 0.60], dir: 1 } },

    /* ═══ A 台灣溪流區（補強名單，模型生成中） ═══ */
    // TODO 連結對照：url/page 待主對話決定
    { id: 'milkfish', tank: 'stream', name: '虱目魚', latin: 'Chanos chanos', page: null, url: null, emoji: '🐟', x: 46, y: 24, model: false, inTank: false,
      visual: { kind: 'fish', len: 104, wid: 24, cruise: 40, body: '#aebfc2', belly: '#e3ecec', tail: '#7e979e', pattern: 'line' },
      swim: { depth: 0.66, yBand: [0.14, 0.52], dir: 1 } },
    { id: 'shoveljaw', tank: 'stream', name: '苦花', latin: 'Onychostoma barbatulum', page: null, url: null, emoji: '🐟', x: 64, y: 44, model: false, inTank: false,
      visual: { kind: 'fish', len: 76, wid: 20, cruise: 34, body: '#8b9077', belly: '#cfd2ba', tail: '#767c60', pattern: 'none' },
      swim: { depth: 0.42, yBand: [0.24, 0.62], dir: -1 } },
    { id: 'zacco', tank: 'stream', name: '溪哥', latin: 'Zacco platypus', page: null, url: null, emoji: '🐟', x: 28, y: 22, model: false, inTank: false,
      visual: { kind: 'fish', len: 62, wid: 15, cruise: 46, body: '#b6c3a5', belly: '#e6ecd8', tail: '#93a67e', pattern: 'bars' },
      swim: { depth: 0.28, yBand: [0.12, 0.46], dir: 1 } },
    { id: 'paradise', tank: 'stream', name: '蓋斑鬥魚', latin: 'Macropodus opercularis', page: null, url: null, emoji: '🐠', x: 80, y: 64, model: false, inTank: false,
      visual: { kind: 'fish', len: 52, wid: 20, cruise: 22, body: '#b8574a', belly: '#d98d76', tail: '#4a7d9c', pattern: 'bars' },
      swim: { depth: 0.58, yBand: [0.36, 0.74], dir: -1 } },
    { id: 'firered', tank: 'stream', name: '極火蝦', latin: 'Neocaridina davidi', page: null, url: null, emoji: '🦐', x: 40, y: 74, model: false, inTank: false,
      visual: { kind: 'shrimp', len: 40, cruise: 16, body: '#c93a2e', band: '#a02c22', claw: null, waveFreq: 11 },
      swim: { depth: 0.48, yBand: [0.52, 0.86], dir: 1 } },
    { id: 'bluevelvet', tank: 'stream', name: '藍絲絨蝦', latin: 'Neocaridina davidi', page: null, url: null, emoji: '🦐', x: 58, y: 80, model: false, inTank: false,
      visual: { kind: 'shrimp', len: 40, cruise: 16, body: '#3f6fb5', band: '#2f568e', claw: null, waveFreq: 11 },
      swim: { depth: 0.72, yBand: [0.55, 0.88], dir: -1 } },
    { id: 'golden', tank: 'stream', name: '黃金米蝦', latin: 'Neocaridina davidi', page: null, url: null, emoji: '🦐', x: 72, y: 70, model: false, inTank: false,
      visual: { kind: 'shrimp', len: 40, cruise: 16, body: '#e3ac33', band: '#c78f22', claw: null, waveFreq: 11 },
      swim: { depth: 0.38, yBand: [0.50, 0.84], dir: 1 } },

    /* ═══ B 珊瑚礁區（模型生成中） ═══ */
    // TODO 連結對照：url/page 待主對話決定
    { id: 'clownfish', tank: 'reef', name: '小丑魚', latin: 'Amphiprion ocellaris', page: null, url: null, emoji: '🐠', x: 26, y: 58, model: false, inTank: false,
      visual: { kind: 'fish', len: 56, wid: 24, cruise: 30, body: '#e8842c', belly: '#f6a54e', tail: '#e8842c', pattern: 'bars' },
      swim: { depth: 0.78, yBand: [0.42, 0.78], dir: 1 } },
    { id: 'seahorse', tank: 'reef', name: '海馬', latin: 'Hippocampus spp.', page: null, url: null, emoji: '🐴', x: 84, y: 62, model: false, inTank: false,
      visual: { kind: 'fish', len: 54, wid: 20, cruise: 10, body: '#c9a44e', belly: '#e0c47c', tail: '#b08d3c', pattern: 'none' },
      swim: { depth: 0.55, yBand: [0.40, 0.80], dir: -1 } },
    { id: 'bluetang', tank: 'reef', name: '藍倒吊', latin: 'Paracanthurus hepatus', page: null, url: null, emoji: '🐠', x: 62, y: 30, model: false, inTank: false,
      visual: { kind: 'fish', len: 84, wid: 34, cruise: 38, body: '#2e5fa3', belly: '#4878b8', tail: '#e8c33a', pattern: 'none' },
      swim: { depth: 0.62, yBand: [0.16, 0.54], dir: -1 } },
    { id: 'marineangel', tank: 'reef', name: '海水神仙魚', latin: 'Pomacanthus spp.', page: null, url: null, emoji: '🐠', x: 44, y: 42, model: false, inTank: false,
      visual: { kind: 'fish', len: 88, wid: 40, cruise: 28, body: '#54606e', belly: '#7e8b99', tail: '#e8c33a', pattern: 'bars' },
      swim: { depth: 0.36, yBand: [0.20, 0.58], dir: 1 } },

    /* ═══ C 熱帶觀賞區（模型生成中） ═══ */
    // TODO 連結對照：url/page 待主對話決定
    { id: 'guppy', tank: 'tropical', name: '孔雀魚', latin: 'Poecilia reticulata', page: null, url: null, emoji: '🐠', x: 30, y: 30, model: false, inTank: false,
      visual: { kind: 'fish', len: 46, wid: 14, cruise: 36, body: '#9aa5a8', belly: '#ccd2cd', tail: '#d96f3c', pattern: 'spots' },
      swim: { depth: 0.70, yBand: [0.14, 0.50], dir: 1 } },
    { id: 'cardinal', tank: 'tropical', name: '紅蓮燈', latin: 'Paracheirodon axelrodi', page: null, url: null, emoji: '🐟', x: 55, y: 48, model: false, inTank: false,
      visual: { kind: 'fish', len: 34, wid: 10, cruise: 40, body: '#c93a3a', belly: '#e8e4da', tail: '#c93a3a', pattern: 'line' },
      swim: { depth: 0.45, yBand: [0.30, 0.62], dir: -1 } },
    { id: 'angelfish', tank: 'tropical', name: '神仙魚', latin: 'Pterophyllum scalare', page: null, url: null, emoji: '🐠', x: 72, y: 36, model: false, inTank: false,
      visual: { kind: 'fish', len: 72, wid: 44, cruise: 24, body: '#c8cdd2', belly: '#e8ebee', tail: '#9aa1a8', pattern: 'bars' },
      swim: { depth: 0.58, yBand: [0.18, 0.56], dir: -1 } },
    { id: 'discus', tank: 'tropical', name: '七彩神仙', latin: 'Symphysodon discus', page: null, url: null, emoji: '🐠', x: 44, y: 58, model: false, inTank: false,
      visual: { kind: 'fish', len: 80, wid: 52, cruise: 20, body: '#c96f4a', belly: '#e09a76', tail: '#b85c38', pattern: 'bars' },
      swim: { depth: 0.34, yBand: [0.26, 0.64], dir: 1 } },

    /* ═══ D 深海區（模型生成中；2D 退回畫法為近似魚形，正式造型以 3D 模型為準） ═══ */
    // TODO 連結對照：url/page 待主對話決定
    { id: 'jellyfish', tank: 'deep', name: '水母', latin: 'Aurelia spp.', page: null, url: null, emoji: '🪼', x: 38, y: 34, model: false, inTank: false,
      visual: { kind: 'fish', len: 58, wid: 40, cruise: 8, body: '#cfe4ee', belly: '#eef7fa', tail: '#cfe4ee', pattern: 'none' },
      swim: { depth: 0.50, yBand: [0.16, 0.60], dir: 1 } },
    { id: 'lanternfish', tank: 'deep', name: '燈籠魚', latin: 'Myctophum spp.', page: null, url: null, emoji: '🐟', x: 66, y: 52, model: false, inTank: false,
      visual: { kind: 'fish', len: 60, wid: 16, cruise: 26, body: '#3d5a78', belly: '#7e97ad', tail: '#2c435c', pattern: 'spots' },
      swim: { depth: 0.44, yBand: [0.30, 0.68], dir: -1 } },
];

export const TANK_MAP = Object.fromEntries(TANKS.map((t) => [t.id, t]));
export const SPECIES_MAP = Object.fromEntries(SPECIES.map((s) => [s.id, s]));
export const speciesInTank = (tankId) => SPECIES.filter((s) => s.tank === tankId && s.inTank);
export const speciesOfTank = (tankId) => SPECIES.filter((s) => s.tank === tankId);
