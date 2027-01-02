/* ════════════════════════════════════════════════════════════════
   臺北街頭 v1 — 北科周邊街區場景＋基本騎乘
   three.js 用站內既有 vendor 模組（/games/vendor，r160），比照
   little-town 的懶載入方式。地圖為風格化簡化版：路網相對位置
   照真實街廓，地標造型取意象，不用任何外部素材。
   ════════════════════════════════════════════════════════════════ */

const bootEl = document.getElementById('boot');
const bootMsg = document.getElementById('boot-msg');
let THREE;
try {
  THREE = await import('/games/vendor/three/three.module.js');
} catch (e) {
  bootMsg.textContent = '3D 引擎載入失敗，請檢查網路後重新整理。';
  throw e;
}

/* ── 工具 ─────────────────────────────────────────────── */
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261228);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* ── 世界佈局（單位：公尺。+X 東、+Z 南、北邊是 -Z） ── */
const WORLD = { minX: -520, maxX: 360, minZ: -280, maxZ: 270 };
const ROADS_EW = [ // 東西向：zc 中心線、w 路寬
  { name: '市民大道', zc: -185, w: 30 },
  { name: '八德路二段', zc: -62, w: 24 },
  { name: '', zc: 58, w: 14 },
  { name: '忠孝東路三段', zc: 172, w: 38 },
];
const ROADS_NS = [ // 南北向
  { name: '新生南路', xc: -262, w: 26 },
  { name: '', xc: -118, w: 14 },
  { name: '建國南路', xc: 238, w: 30 },
];
const CAMPUS = { minX: -90, maxX: 215, minZ: -42, maxZ: 152 }; // 北科大校區
const HUASHAN = { minX: -460, maxX: -290, minZ: -95, maxZ: 45 }; // 華山園區

const colliders = []; // {minX,maxX,minZ,maxZ}
function addCollider(minX, maxX, minZ, maxZ) { colliders.push({ minX, maxX, minZ, maxZ }); }

/* ── 渲染器／場景 ─────────────────────────────────────── */
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9c8dc);
scene.fog = new THREE.Fog(0xa9c8dc, 200, 640);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 1200);

const hemi = new THREE.HemisphereLight(0xcfe4f2, 0x67705c, 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d8, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -95; sun.shadow.camera.right = 95;
sun.shadow.camera.top = 95; sun.shadow.camera.bottom = -95;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 320;
sun.shadow.bias = -0.0006;
scene.add(sun); scene.add(sun.target);

const MAT = {
  lambert: (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts }),
};

/* ── 貼圖（全部程序化 canvas，無外部素材） ───────────── */
function makeCanvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}
/* 一般樓房：底色＋窗格 */
function buildingTexture(base, win = '#2e3944') {
  return makeCanvas(128, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const cols = 6, rows = 11, cw = w / cols, ch = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const lit = rng() < 0.16;
      g.fillStyle = lit ? '#ffd98a' : win;
      g.fillRect(i * cw + 3, j * ch + 4, cw - 6, ch - 8);
    }
  });
}
/* 紅磚（華山平磚牆） */
function brickTexture() {
  return makeCanvas(256, 128, (g, w, h) => {
    g.fillStyle = '#9c4a38'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(216,196,175,.55)'; g.lineWidth = 2;
    const bh = 16, bw = 42;
    for (let y = 0; y <= h; y += bh) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let r = 0; r < h / bh; r++) {
      const off = (r % 2) * bw / 2;
      for (let x = off; x <= w; x += bw) { g.beginPath(); g.moveTo(x, r * bh); g.lineTo(x, r * bh + bh); g.stroke(); }
    }
    g.fillStyle = '#33404c';
    for (let i = 0; i < 4; i++) g.fillRect(24 + i * 60, 44, 30, 52);
    g.strokeStyle = '#e8ddc9'; g.lineWidth = 3;
    for (let i = 0; i < 4; i++) g.strokeRect(24 + i * 60, 44, 30, 52);
  });
}
/* 紅樓：紅磚＋拱窗 */
function redHouseTexture() {
  return makeCanvas(512, 192, (g, w, h) => {
    g.fillStyle = '#a34d3a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(216,196,175,.4)'; g.lineWidth = 2;
    for (let y = 0; y <= h; y += 14) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let f = 0; f < 2; f++) {
      const y0 = 18 + f * 92;
      for (let i = 0; i < 7; i++) {
        const x = 22 + i * 68;
        g.fillStyle = '#f0e6d2';
        g.beginPath();
        g.moveTo(x, y0 + 66); g.lineTo(x, y0 + 22);
        g.arc(x + 17, y0 + 22, 17, Math.PI, 0);
        g.lineTo(x + 34, y0 + 66); g.closePath(); g.fill();
        g.fillStyle = '#2c3844'; g.fillRect(x + 4, y0 + 24, 26, 40);
      }
    }
  });
}
/* 招牌字板 */
function signTexture(text, bg, fg = '#ffffff', accentBar = null) {
  return makeCanvas(1024, 144, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    if (accentBar) { g.fillStyle = accentBar; g.fillRect(0, 0, 26, h); }
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 84px "Noto Sans TC","PingFang TC",sans-serif';
    g.fillText(text, w / 2 + (accentBar ? 13 : 0), h / 2 + 4);
  });
}

/* ── 地面（整張街區畫在一張 canvas 上：道路／標線／斑馬線／綠地） ── */
const GW = 2048, GH = 1280;
const SX = GW / (WORLD.maxX - WORLD.minX), SZ = GH / (WORLD.maxZ - WORLD.minZ);
const gx = (x) => (x - WORLD.minX) * SX;
const gz = (z) => (z - WORLD.minZ) * SZ;
const groundTex = makeCanvas(GW, GH, (g) => {
  g.fillStyle = '#96938b'; g.fillRect(0, 0, GW, GH); // 街廓／人行道底色
  // 校園與華山綠地
  g.fillStyle = '#6fa860';
  g.fillRect(gx(CAMPUS.minX), gz(CAMPUS.minZ), (CAMPUS.maxX - CAMPUS.minX) * SX, (CAMPUS.maxZ - CAMPUS.minZ) * SZ);
  g.fillRect(gx(HUASHAN.minX), gz(HUASHAN.minZ), (HUASHAN.maxX - HUASHAN.minX) * SX, (HUASHAN.maxZ - HUASHAN.minZ) * SZ);
  // 校園步道（十字＋校門廣場）
  g.fillStyle = '#b9b3a4';
  g.fillRect(gx(52), gz(CAMPUS.minZ), 16 * SX, (CAMPUS.maxZ - CAMPUS.minZ) * SZ);
  g.fillRect(gx(CAMPUS.minX), gz(84), (CAMPUS.maxX - CAMPUS.minX) * SX, 14 * SZ);
  g.fillRect(gx(30), gz(118), 130 * SX, 30 * SZ); // 校門廣場
  // 操場跑道（環形）
  g.strokeStyle = '#b0603f'; g.lineWidth = 8.5 * SX;
  g.beginPath();
  const tcx = gx(158), tcz = gz(52), trx = 30 * SX, trz = 26 * SZ;
  g.ellipse(tcx, tcz, trx, trz, 0, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 2;
  g.beginPath(); g.ellipse(tcx, tcz, trx - 8, trz - 8, 0, 0, Math.PI * 2); g.stroke();
  // 華山大草坪小徑
  g.fillStyle = '#b9b3a4';
  g.fillRect(gx(HUASHAN.minX), gz(-8), (HUASHAN.maxX - HUASHAN.minX) * SX, 8 * SZ);

  // 道路本體
  const roadRects = [];
  for (const r of ROADS_EW) roadRects.push([WORLD.minX, r.zc - r.w / 2, WORLD.maxX, r.zc + r.w / 2]);
  for (const r of ROADS_NS) roadRects.push([r.xc - r.w / 2, WORLD.minZ, r.xc + r.w / 2, WORLD.maxZ]);
  g.fillStyle = '#3a3d42';
  for (const [x0, z0, x1, z1] of roadRects) g.fillRect(gx(x0), gz(z0), (x1 - x0) * SX, (z1 - z0) * SZ);

  // 車道線
  function dashesH(z, x0, x1) { // 水平道路的橫向虛線
    g.fillStyle = '#d7dade';
    for (let x = x0; x < x1 - 3; x += 7.5) g.fillRect(gx(x), gz(z) - 1.5, 3 * SX, 3);
  }
  function dashesV(x, z0, z1) {
    g.fillStyle = '#d7dade';
    for (let z = z0; z < z1 - 3; z += 7.5) g.fillRect(gx(x) - 1.5, gz(z), 3, 3 * SZ);
  }
  function doubleYellowH(z) {
    g.fillStyle = '#d8a920';
    g.fillRect(0, gz(z - 0.55), GW, 2.4); g.fillRect(0, gz(z + 0.55), GW, 2.4);
  }
  function doubleYellowV(x) {
    g.fillStyle = '#d8a920';
    g.fillRect(gx(x - 0.55), 0, 2.4, GH); g.fillRect(gx(x + 0.55), 0, 2.4, GH);
  }
  for (const r of ROADS_EW) {
    if (r.w >= 24) { doubleYellowH(r.zc); dashesH(r.zc - r.w / 4, WORLD.minX, WORLD.maxX); dashesH(r.zc + r.w / 4, WORLD.minX, WORLD.maxX); }
  }
  for (const r of ROADS_NS) {
    if (r.w >= 24) { doubleYellowV(r.xc); dashesV(r.xc - r.w / 4, WORLD.minZ, WORLD.maxZ); dashesV(r.xc + r.w / 4, WORLD.minZ, WORLD.maxZ); }
  }
  // 斑馬線：主要路口四向＋校門口
  function zebraH(cx, zc, w) { // 橫越東西向道路（斑紋沿 X 排列）
    g.fillStyle = '#e8eaec';
    for (let x = cx - w / 2 + 1; x < cx + w / 2 - 1.4; x += 2.6) g.fillRect(gx(x), gz(zc - 6.5), 1.4 * SX, 13 * SZ);
  }
  function zebraV(zc, xc, w) {
    g.fillStyle = '#e8eaec';
    for (let z = zc - w / 2 + 1; z < zc + w / 2 - 1.4; z += 2.6) g.fillRect(gx(xc - 6.5), gz(z), 13 * SX, 1.4 * SZ);
  }
  for (const ew of ROADS_EW) for (const ns of ROADS_NS) {
    if (ew.w >= 24 && ns.w >= 24) {
      zebraH(ns.xc - ns.w / 2 - 4.5, ew.zc, ew.w - 6);
      zebraH(ns.xc + ns.w / 2 + 4.5, ew.zc, ew.w - 6);
      zebraV(ew.zc - ew.w / 2 - 4.5, ns.xc, ns.w - 6);
      zebraV(ew.zc + ew.w / 2 + 4.5, ns.xc, ns.w - 6);
    }
  }
  zebraH(60, 172, 30); // 校門口斑馬線
});
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(WORLD.maxX - WORLD.minX, WORLD.maxZ - WORLD.minZ),
  new THREE.MeshLambertMaterial({ map: groundTex })
);
ground.rotation.x = -Math.PI / 2;
ground.position.set((WORLD.minX + WORLD.maxX) / 2, 0, (WORLD.minZ + WORLD.maxZ) / 2);
ground.receiveShadow = true;
scene.add(ground);

/* ── 建築 ─────────────────────────────────────────────── */
const roofMat = MAT.lambert(0x55524c);
function addBuilding(x, z, w, d, h, tex, opts = {}) {
  const side = new THREE.MeshLambertMaterial({ map: tex });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
    [side, side, roofMat, roofMat, side, side]);
  mesh.position.set(x, h / 2, z);
  mesh.castShadow = true; mesh.receiveShadow = true;
  scene.add(mesh);
  if (opts.collide !== false) addCollider(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
  if (opts.tank) { // 屋頂水塔小箱
    const t = new THREE.Mesh(new THREE.BoxGeometry(w * 0.22, 2.2, d * 0.22), MAT.lambert(0x7c766b));
    t.position.set(x + w * 0.2, h + 1.1, z - d * 0.15);
    t.castShadow = true; scene.add(t);
  }
  return mesh;
}
const cityTexes = ['#b8ab98', '#9aa3ab', '#a89a88', '#8d9a90', '#b09a8c', '#a3a8ad'].map(c => buildingTexture(c));

/* 程序化街廓填充（避開道路、地標與校園/華山） */
const BLOCKS = [
  { x0: -470, x1: -290, z0: -248, z1: -208, hMin: 12, hMax: 30 },
  { x0: -240, x1: -135, z0: -248, z1: -208, hMin: 14, hMax: 34 },
  { x0: -100, x1: 210, z0: -248, z1: -208, hMin: 14, hMax: 36 },
  { x0: 272, x1: 338, z0: -248, z1: -208, hMin: 16, hMax: 40 },
  { x0: -470, x1: -292, z0: -162, z1: -104, hMin: 10, hMax: 24 },
  { x0: -102, x1: 212, z0: -164, z1: -82, hMin: 16, hMax: 44 },  // 八德路商圈
  { x0: 270, x1: 338, z0: -162, z1: -84, hMin: 14, hMax: 36 },
  { x0: -462, x1: -294, z0: 72, z1: 144, hMin: 10, hMax: 26 },
  { x0: -244, x1: -132, z0: 72, z1: 144, hMin: 12, hMax: 30 },   // 忠孝新生商圈
  { x0: 270, x1: 338, z0: -70, z1: 144, hMin: 14, hMax: 38 },
  { x0: -462, x1: -294, z0: 200, z1: 252, hMin: 10, hMax: 26 },
  { x0: -244, x1: -132, z0: 200, z1: 252, hMin: 12, hMax: 30 },
  { x0: -100, x1: 212, z0: 200, z1: 252, hMin: 12, hMax: 32 },
  { x0: 270, x1: 338, z0: 200, z1: 252, hMin: 14, hMax: 34 },
];
for (const b of BLOCKS) {
  const cellW = 30, cellD = 30;
  for (let x = b.x0 + cellW / 2; x < b.x1 - 8; x += cellW) {
    for (let z = b.z0 + cellD / 2; z < b.z1 - 8; z += cellD) {
      if (rng() < 0.14) continue; // 留一點空地呼吸
      const w = 15 + rng() * 9, d = 14 + rng() * 9;
      const h = b.hMin + rng() * (b.hMax - b.hMin);
      addBuilding(x + (rng() - 0.5) * 4, z + (rng() - 0.5) * 4, w, d, h,
        cityTexes[Math.floor(rng() * cityTexes.length)], { tank: rng() < 0.3 });
    }
  }
}

/* ── 地標 ─────────────────────────────────────────────── */
const labels = [];
function addLabel(x, y, z, name, sub) {
  const el = document.createElement('div');
  el.className = 'tag';
  el.innerHTML = `${name}<small>${sub}</small>`;
  document.body.appendChild(el);
  labels.push({ el, pos: new THREE.Vector3(x, y, z) });
}
function gableRoof(w, d, h, color) { // 三角屋頂（棱柱）
  const shape = new THREE.Shape();
  shape.moveTo(-d / 2, 0); shape.lineTo(d / 2, 0); shape.lineTo(0, h); shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
  geo.rotateY(Math.PI / 2); geo.translate(-w / 2, 0, 0);
  const m = new THREE.Mesh(geo, MAT.lambert(color));
  m.castShadow = true;
  return m;
}

/* 北科大：校門＋紅樓＋校舍 */
{
  const gateSign = new THREE.Mesh(new THREE.BoxGeometry(19, 2.4, 0.7),
    new THREE.MeshLambertMaterial({ map: signTexture('國立臺北科技大學', '#1e3d33', '#ffffff', '#ffc400') }));
  gateSign.position.set(60, 5.6, 150); scene.add(gateSign);
  const pillarMat = MAT.lambert(0x8a8578);
  for (const px of [50.2, 69.8]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.4, 5.6, 1.4), pillarMat);
    p.position.set(px, 2.8, 150); p.castShadow = true; scene.add(p);
    addCollider(px - 0.7, px + 0.7, 149.3, 150.7);
  }
  // 校園圍牆（南側，校門兩旁）
  const wallMat = MAT.lambert(0x9a958a);
  for (const [wx, ww] of [[5, 88], [150, 128]]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 1.6, 0.6), wallMat);
    wall.position.set(wx, 0.8, 150.5); wall.castShadow = true; scene.add(wall);
  }
  addCollider(-39, 49.5, 150.2, 150.8); addCollider(70.5, 214, 150.2, 150.8);
  // 紅樓
  const redTex = redHouseTexture();
  const redSide = new THREE.MeshLambertMaterial({ map: redTex });
  const red = new THREE.Mesh(new THREE.BoxGeometry(30, 10, 11), [redSide, redSide, roofMat, roofMat, redSide, redSide]);
  red.position.set(18, 5, 92); red.castShadow = true; red.receiveShadow = true; scene.add(red);
  const redRoof = gableRoof(30, 11.8, 3.6, 0x4c4a48); redRoof.position.set(18, 10, 92); scene.add(redRoof);
  addCollider(3, 33, 86.5, 97.5);
  // 校舍群
  addBuilding(128, 18, 34, 16, 17, cityTexes[1]);
  addBuilding(168, 118, 26, 15, 13, cityTexes[0]);
  addBuilding(-48, 40, 20, 14, 11, cityTexes[3]);
  addBuilding(96, 128, 22, 13, 9, cityTexes[2]);
  addLabel(60, 9.5, 150, '國立臺北科技大學', 'NTUT');
  addLabel(18, 16, 92, '北科紅樓', '歷史建築');
}
/* 華山 1914：磚造廠房＋煙囪＋草坪 */
{
  const bt = brickTexture();
  const hall1 = addBuilding(-398, -58, 74, 17, 10, bt);
  const r1 = gableRoof(74, 18, 4, 0x5a4a42); r1.position.set(-398, 10, -58); scene.add(r1);
  addBuilding(-398, 16, 62, 15, 9, bt);
  const r2 = gableRoof(62, 16, 3.6, 0x5a4a42); r2.position.set(-398, 9, 16); scene.add(r2);
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.6, 34, 14), MAT.lambert(0x9c4a38));
  chimney.position.set(-338, 17, -48); chimney.castShadow = true; scene.add(chimney);
  const chTop = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.25, 3.4, 14), MAT.lambert(0x4c4a48));
  chTop.position.set(-338, 33, -48); scene.add(chTop);
  addCollider(-340.6, -335.4, -50.6, -45.4);
  addLabel(-375, 19, -25, '華山 1914', '文創園區');
}
/* 光華商場＋三創（市民大道南側、八德路口一帶） */
{
  const gh = addBuilding(-222, -126, 46, 34, 24, buildingTexture('#7d94a6'));
  const ghSign = new THREE.Mesh(new THREE.BoxGeometry(40, 3.4, 0.8),
    new THREE.MeshLambertMaterial({ map: signTexture('光華數位新天地', '#20506e') }));
  ghSign.position.set(-222, 22.5, -108.6); scene.add(ghSign);
  addLabel(-222, 29, -126, '光華商場', '光華數位新天地');

  const sc = addBuilding(-160, -124, 38, 34, 27, buildingTexture('#3a4048', '#9fb4c4'));
  const scRoof = new THREE.Mesh(new THREE.BoxGeometry(30, 3.2, 26), MAT.lambert(0x2c3138));
  scRoof.position.set(-160, 28.6, -124); scRoof.rotation.y = 0.5; scRoof.castShadow = true; scene.add(scRoof);
  const scSign = new THREE.Mesh(new THREE.BoxGeometry(34, 3.4, 0.8),
    new THREE.MeshLambertMaterial({ map: signTexture('三創生活園區', '#22262b', '#ffffff', '#ffc400') }));
  scSign.position.set(-160, 25, -106.6); scene.add(scSign);
  addLabel(-160, 32, -124, '三創生活園區', 'SYNTREND');
}

/* ── 高架道路（新生高架／建國高架：橋面＋橋墩，可從下方穿過） ── */
function viaduct(xc) {
  const grp = new THREE.Group();
  const deckMat = MAT.lambert(0x8b8f94);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(17, 1.7, 520), deckMat);
  deck.position.set(xc, 10.6, -5); deck.castShadow = true; deck.receiveShadow = true; grp.add(deck);
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, 520), MAT.lambert(0x6f747a));
    rail.position.set(xc + s * 8.2, 12, -5); grp.add(rail);
  }
  const pillarMat = MAT.lambert(0x7e8288);
  for (let z = -255; z <= 250; z += 42) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.5, 9.8, 12), pillarMat);
    p.position.set(xc, 4.9, z); p.castShadow = true; grp.add(p);
    addCollider(xc - 1.5, xc + 1.5, z - 1.5, z + 1.5);
  }
  scene.add(grp);
}
viaduct(-262);
viaduct(238);

/* ── 樹（InstancedMesh） ──────────────────────────────── */
{
  const spots = [];
  const treeRow = (x0, z0, x1, z1, step) => {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), n = Math.floor(len / step);
    for (let i = 0; i <= n; i++) spots.push([x0 + dx * i / n + (rng() - 0.5) * 2, z0 + dz * i / n + (rng() - 0.5) * 2]);
  };
  treeRow(-480, 146, 210, 146, 17);   // 忠孝東路北側人行道
  treeRow(-480, 198, 210, 198, 19);   // 忠孝東路南側
  treeRow(-480, -84, 210, -84, 18);   // 八德路南側
  treeRow(-282, -160, -282, 140, 18); // 新生西側
  treeRow(216, -160, 216, 140, 18);   // 建國西側（校園東界）
  for (let i = 0; i < 26; i++) spots.push([CAMPUS.minX + 8 + rng() * (CAMPUS.maxX - CAMPUS.minX - 16), CAMPUS.minZ + 8 + rng() * (CAMPUS.maxZ - CAMPUS.minZ - 16)]);
  for (let i = 0; i < 12; i++) spots.push([HUASHAN.minX + 12 + rng() * 140, HUASHAN.minZ + 10 + rng() * (HUASHAN.maxZ - HUASHAN.minZ - 20)]);
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 1.7, 6);
  const folGeo = new THREE.IcosahedronGeometry(1.75, 1);
  const trunks = new THREE.InstancedMesh(trunkGeo, MAT.lambert(0x6b4a33), spots.length);
  const fols = new THREE.InstancedMesh(folGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), spots.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3();
  const greens = [new THREE.Color(0x4e7d3a), new THREE.Color(0x5d8f43), new THREE.Color(0x6fa04e)];
  spots.forEach(([x, z], i) => {
    const s = 0.85 + rng() * 0.5;
    pv.set(x, 0.85 * s, z); sc.set(s, s, s); m4.compose(pv, q, sc); trunks.setMatrixAt(i, m4);
    pv.set(x, (1.7 + 1.15) * s, z); m4.compose(pv, q, sc); fols.setMatrixAt(i, m4);
    fols.setColorAt(i, greens[i % 3]);
  });
  trunks.castShadow = true; fols.castShadow = true;
  scene.add(trunks); scene.add(fols);
}

/* ── 路燈 ─────────────────────────────────────────────── */
{
  const poleMat = MAT.lambert(0x565b61);
  const headMat = MAT.lambert(0xd8d3c3);
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.12, 7, 6);
  const headGeo = new THREE.BoxGeometry(1.6, 0.18, 0.4);
  function lamp(x, z, dirX) {
    const p = new THREE.Mesh(poleGeo, poleMat); p.position.set(x, 3.5, z); scene.add(p);
    const hd = new THREE.Mesh(headGeo, headMat); hd.position.set(x + dirX * 0.7, 7, z); scene.add(hd);
  }
  for (let x = -470; x <= 330; x += 44) { if (Math.abs(x - 60) > 14) lamp(x, 150, 0); lamp(x + 22, 194, 0); }
  for (let x = -470; x <= 330; x += 48) { lamp(x, -80, 0); }
  for (let z = -160; z <= 140; z += 46) { lamp(-247, z, 1); lamp(221, z, -1); }
}

/* ── 停放汽車（簡單幾何，街道生活感） ────────────────── */
{
  const carColors = [0xb8b4ac, 0x707880, 0x8c4a42, 0x4a5d74, 0x3f3f3f, 0xc7cdd2];
  function car(x, z, rotY, color) {
    const grp = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.55, 4.3), MAT.lambert(color));
    body.position.y = 0.55; body.castShadow = true; grp.add(body);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 2.1), MAT.lambert(0x2c343c));
    cab.position.set(0, 1.05, -0.2); grp.add(cab);
    const wg = new THREE.CylinderGeometry(0.33, 0.33, 0.14, 10); wg.rotateZ(Math.PI / 2);
    const wm = MAT.lambert(0x1d2023);
    for (const [wx, wz] of [[-0.85, 1.35], [0.85, 1.35], [-0.85, -1.35], [0.85, -1.35]]) {
      const w = new THREE.Mesh(wg, wm); w.position.set(wx, 0.33, wz); grp.add(w);
    }
    grp.position.set(x, 0, z); grp.rotation.y = rotY;
    scene.add(grp);
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const hx = Math.abs(0.95 * c) + Math.abs(2.2 * s), hz = Math.abs(0.95 * s) + Math.abs(2.2 * c);
    addCollider(x - hx, x + hx, z - hz, z + hz);
  }
  let ci = 0;
  for (let x = -450; x <= 200; x += 26) { if (rng() < 0.72) car(x, 188.5, Math.PI / 2, carColors[ci++ % carColors.length]); }
  for (let x = -440; x <= 180; x += 30) { if (rng() < 0.6) car(x, -79.5, Math.PI / 2, carColors[ci++ % carColors.length]); }
  for (let z = -140; z <= 120; z += 30) { if (rng() < 0.55) car(-243, z, 0, carColors[ci++ % carColors.length]); }
}

/* ── 機車＋騎士（簡單幾何組裝） ───────────────────────── */
function limb(from, to, r, mat) {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
  m.position.copy(from).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  return m;
}
const bike = new THREE.Group();
const frontAsm = new THREE.Group();
{
  const bodyMat = MAT.lambert(0xd2483e);       // 信號紅車身
  const darkMat = MAT.lambert(0x26292e);
  const chromeMat = MAT.lambert(0xb9bec4);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.13, 18); wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.14, 12); hubGeo.rotateZ(Math.PI / 2);

  const rearWheel = new THREE.Group();
  const rw = new THREE.Mesh(wheelGeo, darkMat); rw.castShadow = true; rearWheel.add(rw);
  rearWheel.add(new THREE.Mesh(hubGeo, chromeMat));
  rearWheel.position.set(0, 0.34, -0.58); bike.add(rearWheel);
  bike.userData.rearWheel = rearWheel;

  const fw = new THREE.Mesh(wheelGeo, darkMat); fw.castShadow = true; frontAsm.add(fw);
  frontAsm.add(new THREE.Mesh(hubGeo, chromeMat));
  const fork = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.08), chromeMat);
  fork.position.set(0, 0.32, -0.03); fork.rotation.x = 0.22; frontAsm.add(fork);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.54, 8), darkMat);
  bar.rotation.z = Math.PI / 2; bar.position.set(0, 0.82, -0.13); frontAsm.add(bar);
  for (const s of [-1, 1]) {
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6), darkMat);
    stalk.position.set(s * 0.3, 0.98, -0.12); stalk.rotation.z = s * -0.35; frontAsm.add(stalk);
    const mir = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.09, 0.03), darkMat);
    mir.position.set(s * 0.36, 1.12, -0.12); frontAsm.add(mir);
  }
  frontAsm.position.set(0, 0.34, 0.60);
  bike.add(frontAsm);

  const add = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx;
    m.castShadow = true; bike.add(m); return m;
  };
  add(new THREE.BoxGeometry(0.4, 0.07, 0.66), darkMat, 0, 0.3, -0.02);            // 腳踏板
  add(new THREE.BoxGeometry(0.46, 0.44, 0.74), bodyMat, 0, 0.62, -0.42);          // 後車身
  add(new THREE.BoxGeometry(0.4, 0.11, 0.8), darkMat, 0, 0.9, -0.28);             // 座墊
  add(new THREE.BoxGeometry(0.48, 0.82, 0.09), bodyMat, 0, 0.78, 0.42, -0.16);    // 前擋板
  add(new THREE.BoxGeometry(0.3, 0.1, 0.05), MAT.lambert(0xb03024), 0, 0.74, -0.81); // 尾燈
  add(new THREE.BoxGeometry(0.44, 0.36, 0.42), MAT.lambert(0x35393f), 0, 1.12, -0.68); // 後置物箱
  const headlight = new THREE.Mesh(new THREE.CircleGeometry(0.085, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff3b0 }));
  headlight.position.set(0, 0.98, 0.475); headlight.rotation.x = -0.16; bike.add(headlight);

  /* 騎士（獨立子群組：下車步行時隱藏，改顯示 walker 角色） */
  const rider = new THREE.Group(); bike.add(rider);
  bike.userData.rider = rider;
  const addR = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx;
    m.castShadow = true; rider.add(m); return m;
  };
  const jacket = MAT.lambert(0x3f6f5f), pants = MAT.lambert(0x3a3f45), skin = MAT.lambert(0xe8b98d);
  const torso = addR(new THREE.BoxGeometry(0.42, 0.58, 0.24), jacket, 0, 1.34, -0.17, 0.13);
  torso.castShadow = true;
  const head = new THREE.Group(); head.position.set(0, 1.74, -0.11); rider.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skin); head.add(skull);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
    MAT.lambert(0xf2f0e9));
  helmet.position.y = 0.025; helmet.castShadow = true; head.add(helmet);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.06, 0.03), darkMat);
  visor.position.set(0, 0.01, 0.135); head.add(visor);
  for (const s of [-1, 1]) {
    rider.add(limb(new THREE.Vector3(s * 0.25, 1.52, -0.13), new THREE.Vector3(s * 0.24, 1.18, 0.44), 0.055, jacket)); // 手臂
    rider.add(limb(new THREE.Vector3(s * 0.11, 1.02, -0.14), new THREE.Vector3(s * 0.18, 0.64, 0.26), 0.075, pants));  // 大腿
    rider.add(limb(new THREE.Vector3(s * 0.18, 0.64, 0.26), new THREE.Vector3(s * 0.18, 0.36, 0.0), 0.06, pants));    // 小腿
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.26), darkMat);
    shoe.position.set(s * 0.18, 0.33, 0.05); rider.add(shoe);
  }
}
scene.add(bike);

/* ── 步行角色（階段 1a：下車後操控的同一位騎士，脫安全帽版） ──
   手腳用樞軸群組掛在肩／髖，靠 rotation.x 擺動做走路循環。 */
const walker = new THREE.Group();
const walkParts = {};
{
  const jacket = MAT.lambert(0x3f6f5f), pants = MAT.lambert(0x3a3f45),
    skin = MAT.lambert(0xe8b98d), dark = MAT.lambert(0x26292e), hairM = MAT.lambert(0x2a2320);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.24), jacket);
  torso.position.y = 1.24; torso.castShadow = true; walker.add(torso);
  const headG = new THREE.Group(); headG.position.y = 1.66; walker.add(headG);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skin);
  skull.castShadow = true; headG.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.133, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM);
  hair.position.y = 0.018; hair.castShadow = true; headG.add(hair);
  const mkLimb = (x, y, len, r, mat) => {
    const g = new THREE.Group(); g.position.set(x, y, 0);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.85, len, 8), mat);
    m.position.y = -len / 2; m.castShadow = true; g.add(m);
    walker.add(g); return g;
  };
  walkParts.armL = mkLimb(-0.27, 1.47, 0.58, 0.055, jacket);
  walkParts.armR = mkLimb(0.27, 1.47, 0.58, 0.055, jacket);
  walkParts.legL = mkLimb(-0.11, 0.96, 0.92, 0.075, pants);
  walkParts.legR = mkLimb(0.11, 0.96, 0.92, 0.075, pants);
  for (const leg of [walkParts.legL, walkParts.legR]) {
    const sh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.26), dark);
    sh.position.set(0, -0.92, 0.05); sh.castShadow = true; leg.add(sh);
  }
}
walker.visible = false;
scene.add(walker);

/* ── 輸入 ─────────────────────────────────────────────── */
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.code === 'KeyR' && !law.arrested) resetBike();
  if (e.code === 'KeyE' && !e.repeat && !law.arrested) toggleRide();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

const touchState = { steer: 0, gas: false, brake: false };
if (window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) {
  document.body.classList.add('touch');
}
{
  const stick = document.getElementById('stick');
  const knob = stick.querySelector('.knob');
  let stickId = null;
  const setKnob = (dx) => { knob.style.transform = `translate(${clamp(dx, -34, 34)}px, 0)`; };
  const stickMove = (e) => {
    const r = stick.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    touchState.steer = clamp(dx / 40, -1, 1);
    setKnob(dx);
  };
  stick.addEventListener('pointerdown', (e) => { stickId = e.pointerId; stick.setPointerCapture(stickId); stickMove(e); e.preventDefault(); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) stickMove(e); });
  const stickEnd = (e) => { if (e.pointerId === stickId) { stickId = null; touchState.steer = 0; setKnob(0); } };
  stick.addEventListener('pointerup', stickEnd);
  stick.addEventListener('pointercancel', stickEnd);
  const bindPedal = (id, prop) => {
    const el = document.getElementById(id);
    el.addEventListener('pointerdown', (e) => { touchState[prop] = true; el.setPointerCapture(e.pointerId); e.preventDefault(); });
    const off = () => { touchState[prop] = false; };
    el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off);
  };
  bindPedal('btn-gas', 'gas');
  bindPedal('btn-brake', 'brake');
  const rideBtn = document.getElementById('btn-ride');
  rideBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!law.arrested) toggleRide();
  });
}

/* ── 騎乘狀態 ─────────────────────────────────────────── */
const SPAWN = { x: 60, z: 184, heading: Math.PI }; // 忠孝東路上、正對校門口往北
const bikeState = { x: SPAWN.x, z: SPAWN.z, heading: SPAWN.heading, v: 0, steerVis: 0 };
function resetBike() {
  bikeState.x = SPAWN.x; bikeState.z = SPAWN.z; bikeState.heading = SPAWN.heading; bikeState.v = 0;
  if (playerState.mode === 'walk') { placePlayerBesideBike(); snapCamBehind(playerState.x, playerState.z, playerState.heading, 5.4, 2.7); syncWalkerMesh(); }
}
document.getElementById('btn-reset').addEventListener('click', resetBike);

/* ── 步行狀態（階段 1a）：mode 'ride' 騎車／'walk' 步行 ── */
const playerState = { mode: 'ride', x: SPAWN.x, z: SPAWN.z, heading: SPAWN.heading, y: 0, vy: 0, walkPhase: 0, speed: 0 };
function placePlayerBesideBike() { // 下車點：車身左側 1.15 m，再用步行半徑解碰撞
  const s = bikeState;
  const lx = Math.cos(s.heading), lz = -Math.sin(s.heading);
  const [px, pz] = resolveCollisions(s.x + lx * 1.15, s.z + lz * 1.15, R_WALK);
  playerState.x = px; playerState.z = pz; playerState.heading = s.heading;
  playerState.y = 0; playerState.vy = 0; playerState.speed = 0;
}
function snapCamBehind(x, z, heading, back, up) { // 切換模式時把鏡頭直接放到身後，避免大幅甩鏡
  camPos.set(x - Math.sin(heading) * back, up, z - Math.cos(heading) * back);
}
function syncWalkerMesh() {
  walker.position.set(playerState.x, playerState.y, playerState.z);
  walker.rotation.y = playerState.heading;
}
function toggleRide() {
  if (law.arrested) return;
  const s = bikeState, p = playerState;
  const btn = document.getElementById('btn-ride');
  if (p.mode === 'ride') { // ── 下車 ──
    s.v = 0; s.steerVis = 0; // 機車熄火停在原地
    placePlayerBesideBike();
    p.mode = 'walk';
    bike.userData.rider.visible = false;
    walker.visible = true;
    syncWalkerMesh();
    if (cops.length) despawnCops(); // 警察不追步行者：追捕中的警車散去（通緝星數保留，上車後重新追捕）
    snapCamBehind(p.x, p.z, p.heading, 5.4, 2.7);
    if (btn) btn.textContent = '上車';
    toast('🚶 下車步行', 'WASD 移動・Shift 衝刺・空白鍵 跳躍', true);
  } else { // ── 上車 ──
    if (Math.hypot(p.x - s.x, p.z - s.z) > 2.8) { toast('🛵 離機車太遠', '走回機車旁才能上車'); return; }
    p.mode = 'ride';
    bike.userData.rider.visible = true;
    walker.visible = false;
    snapCamBehind(s.x, s.z, s.heading, 9.6, 4.3);
    if (btn) btn.textContent = '下車';
  }
  refreshModeHint();
}
function updateWalk(dt) {
  const p = playerState;
  /* 相機相對方向：相機→玩家為「前」，其垂直方向為「右」 */
  let fx = p.x - camPos.x, fz = p.z - camPos.z;
  const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
  const rx = -fz, rz = fx;
  let ix = 0, iz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp') || touchState.gas) { ix += fx; iz += fz; }
  if (keys.has('KeyS') || keys.has('ArrowDown') || touchState.brake) { ix -= fx; iz -= fz; }
  if (keys.has('KeyA') || keys.has('ArrowLeft')) { ix -= rx; iz -= rz; }
  if (keys.has('KeyD') || keys.has('ArrowRight')) { ix += rx; iz += rz; }
  if (touchState.steer) { ix += rx * touchState.steer; iz += rz * touchState.steer; }
  const il = Math.hypot(ix, iz);
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const targetSpeed = il > 0.01 ? (sprint ? 6.4 : 3.2) : 0;
  if (il > 0.01) {
    ix /= il; iz /= il;
    const diff = wrapAngle(Math.atan2(ix, iz) - p.heading);
    p.heading += clamp(diff, -11 * dt, 11 * dt);
  }
  p.speed = lerp(p.speed, targetSpeed, 1 - Math.exp(-dt * 10));
  if (p.speed > 0.05 && il > 0.01) {
    const [nx2, nz2] = resolveCollisions(p.x + ix * p.speed * dt, p.z + iz * p.speed * dt, R_WALK);
    p.x = nx2; p.z = nz2;
  }
  /* 跳躍（空白鍵） */
  if (keys.has('Space') && p.y === 0) p.vy = 4.8;
  if (p.y > 0 || p.vy > 0) {
    p.vy -= 13.5 * dt;
    p.y += p.vy * dt;
    if (p.y <= 0) { p.y = 0; p.vy = 0; }
  }
  /* 走路擺動（手腳反向擺；跳躍中收腿；靜止回正） */
  if (p.y > 0) {
    walkParts.legL.rotation.x = lerp(walkParts.legL.rotation.x, 0.38, 0.25);
    walkParts.legR.rotation.x = lerp(walkParts.legR.rotation.x, -0.22, 0.25);
    walkParts.armL.rotation.x = lerp(walkParts.armL.rotation.x, 0.3, 0.25);
    walkParts.armR.rotation.x = lerp(walkParts.armR.rotation.x, 0.3, 0.25);
  } else if (p.speed > 0.15) {
    p.walkPhase += dt * p.speed * 2.7;
    const sw = Math.sin(p.walkPhase) * 0.55 * clamp(p.speed / 3.2, 0.35, 1.25);
    walkParts.legL.rotation.x = sw; walkParts.legR.rotation.x = -sw;
    walkParts.armL.rotation.x = -sw * 0.75; walkParts.armR.rotation.x = sw * 0.75;
  } else {
    for (const k of ['legL', 'legR', 'armL', 'armR'])
      walkParts[k].rotation.x = lerp(walkParts[k].rotation.x, 0, 1 - Math.exp(-dt * 12));
  }
  syncWalkerMesh();
}
/* 模式提示牌（畫面下方中央）：顯示目前模式與 E 鍵動作 */
const modeHintEl = document.getElementById('mode-hint');
let modeHintTxt = '';
function refreshModeHint() {
  const touch = document.body.classList.contains('touch');
  let t;
  if (playerState.mode === 'ride') {
    t = touch ? '點「下車」鈕下車步行' : '<b>E</b> 下車步行';
  } else {
    const near = Math.hypot(playerState.x - bikeState.x, playerState.z - bikeState.z) <= 2.8;
    t = touch
      ? (near ? '🚶 步行中 · 點「上車」鈕上車' : '🚶 步行中 · 回機車旁點「上車」')
      : (near ? '🚶 步行中 · <b>E</b> 上車' : '🚶 步行中 · 回機車旁按 <b>E</b> 上車');
  }
  if (t !== modeHintTxt) { modeHintTxt = t; modeHintEl.innerHTML = t; }
}

const R_BIKE = 0.85;
const R_WALK = 0.38; // 步行半徑（階段 1a）：比機車小，人能貼牆走、車不行
function resolveCollisions(px, pz, r = R_BIKE) {
  let hit = false;
  for (const c of colliders) {
    const nx = clamp(px, c.minX, c.maxX), nz = clamp(pz, c.minZ, c.maxZ);
    const dx = px - nx, dz = pz - nz, d2 = dx * dx + dz * dz;
    if (d2 > r * r) continue;
    hit = true;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      px = nx + (dx / d) * r; pz = nz + (dz / d) * r;
    } else {
      const pl = px - c.minX, pr = c.maxX - px, pt = pz - c.minZ, pb = c.maxZ - pz;
      const m = Math.min(pl, pr, pt, pb);
      if (m === pl) px = c.minX - r; else if (m === pr) px = c.maxX + r;
      else if (m === pt) pz = c.minZ - r; else pz = c.maxZ + r;
    }
  }
  px = clamp(px, WORLD.minX + 6, WORLD.maxX - 6);
  pz = clamp(pz, WORLD.minZ + 6, WORLD.maxZ - 6);
  return [px, pz, hit];
}
function roadNameAt(x, z) {
  if (x >= CAMPUS.minX && x <= CAMPUS.maxX && z >= CAMPUS.minZ && z <= CAMPUS.maxZ) return '北科大校園';
  for (const r of ROADS_NS) if (r.name && Math.abs(x - r.xc) <= r.w / 2 + 2) return r.name;
  for (const r of ROADS_EW) if (r.name && Math.abs(z - r.zc) <= r.w / 2 + 2) return r.name;
  return '北科周邊街區';
}

/* ── HUD ──────────────────────────────────────────────── */
const speedNum = document.getElementById('speed-num');
const roadNameEl = document.getElementById('road-name');
const projV = new THREE.Vector3();
function updateLabels() {
  const w = window.innerWidth, h = window.innerHeight;
  for (const L of labels) {
    projV.copy(L.pos).project(camera);
    const dist = camera.position.distanceTo(L.pos);
    if (projV.z > 1 || projV.z < -1 || dist > 320) { L.el.style.display = 'none'; continue; }
    L.el.style.display = 'block';
    L.el.style.left = ((projV.x * 0.5 + 0.5) * w) + 'px';
    L.el.style.top = ((-projV.y * 0.5 + 0.5) * h) + 'px';
  }
}

/* ════════════════════════════════════════════════════════
   執法系統（第二步）：紅綠燈＋測速照相＋罰款＋通緝星數＋警察追捕
   ════════════════════════════════════════════════════════ */
let T = 0; // 遊戲內累計秒數（主迴圈每幀累加）
const SPEED_LIMIT_KMH = 50;
const FINE_RED = 1800, FINE_SPEED = 1200;
const law = {
  fines: 0, count: 0, stars: 0,
  lastViolationT: -999, escapeT: 0, decayT: 0, arrestT: 0, lastSpawnT: -999,
  arrested: false, pendingPay: 0, log: [],
};
/* 錢包（第三步）：外送收入進這裡，被逮捕結算時罰款從這裡扣 */
const wallet = { balance: 500 };
const walletNumEl = document.getElementById('wallet-num');
function updateWalletHud() { walletNumEl.textContent = wallet.balance.toLocaleString('en-US'); }
const starsOnEl = document.getElementById('stars-on');
const starsOffEl = document.getElementById('stars-off');
const fineNumEl = document.getElementById('fine-num');
const toastsEl = document.getElementById('toasts');
const flashEl = document.getElementById('flash');
const arrestEl = document.getElementById('arrest');
const arrestDetailEl = document.getElementById('arrest-detail');
function updateLawHud() {
  starsOnEl.textContent = '★'.repeat(law.stars);
  starsOffEl.textContent = '☆'.repeat(5 - law.stars);
  fineNumEl.textContent = law.fines.toLocaleString('en-US');
}
function toast(title, sub = '', good = false) {
  const d = document.createElement('div');
  d.className = 'toast plaque' + (good ? ' good' : '');
  d.innerHTML = `${title}${sub ? `<small>${sub}</small>` : ''}`;
  toastsEl.appendChild(d);
  while (toastsEl.children.length > 3) toastsEl.firstChild.remove();
  setTimeout(() => {
    d.style.transition = 'opacity .4s'; d.style.opacity = '0';
    setTimeout(() => d.remove(), 420);
  }, 3400);
}
function flash() {
  flashEl.style.transition = 'none'; flashEl.style.opacity = '0.9';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    flashEl.style.transition = 'opacity .55s'; flashEl.style.opacity = '0';
  }));
}
function addViolation(type) {
  const amount = type === 'red' ? FINE_RED : FINE_SPEED;
  law.fines += amount; law.count += 1;
  law.stars = Math.min(5, law.stars + 1);
  law.lastViolationT = T; law.escapeT = 0; law.decayT = 0;
  law.log.push({ type, amount, t: Math.round(T * 10) / 10 });
  if (type === 'red') toast('🚨 闖紅燈', `罰 NT$ ${amount.toLocaleString('en-US')}・通緝 +1 星`);
  else { flash(); toast('📸 測速照相・超速', `罰 NT$ ${amount.toLocaleString('en-US')}・通緝 +1 星`); }
  updateLawHud();
}

/* ── 紅綠燈（四個主要路口，EW/NS 兩相位輪替） ── */
const LAMP_ON = { red: 0xff2d1e, yellow: 0xffc400, green: 0x2ee66b };
const LAMP_OFF = { red: 0x40120d, yellow: 0x40360a, green: 0x0f3319 };
const poleMatS = MAT.lambert(0x3c4147);
const INTERSECTIONS = [];
function signalHead() {
  const grp = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.5, 0.32), MAT.lambert(0x1d2023));
  box.castShadow = true; grp.add(box);
  const lamps = {};
  for (const [name, ly] of [['red', 0.48], ['yellow', 0], ['green', -0.48]]) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.17, 20),
      new THREE.MeshBasicMaterial({ color: LAMP_OFF[name] }));
    m.position.set(0, ly, 0.17); grp.add(m); lamps[name] = m;
  }
  return { grp, lamps };
}
function setHead(head, color) {
  for (const name of ['red', 'yellow', 'green'])
    head.lamps[name].material.color.setHex(name === color ? LAMP_ON[name] : LAMP_OFF[name]);
}
function buildIntersection(ew, ns, idx) {
  const xc = ns.xc, zc = ew.zc;
  const inter = { xc, zc, ewW: ew.w, nsW: ns.w, offset: idx * 5, override: null, heads: [], phaseKey: '', inside: false, lastRunT: -999 };
  // 對角兩根燈桿（東北角＋西南角），每桿兩面號誌：EW 面＋NS 面，涵蓋四個來向
  const corners = [
    { x: xc + ns.w / 2 + 1.4, z: zc - ew.w / 2 - 1.4, ewRot: -Math.PI / 2, nsRot: 0 },
    { x: xc - ns.w / 2 - 1.4, z: zc + ew.w / 2 + 1.4, ewRot: Math.PI / 2, nsRot: Math.PI },
  ];
  for (const c of corners) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 5.4, 8), poleMatS);
    pole.position.set(c.x, 2.7, c.z); pole.castShadow = true; scene.add(pole);
    addCollider(c.x - 0.25, c.x + 0.25, c.z - 0.25, c.z + 0.25);
    for (const [axis, rot] of [['EW', c.ewRot], ['NS', c.nsRot]]) {
      const head = signalHead();
      head.grp.position.set(c.x + Math.sin(rot) * 0.28, 5.6, c.z + Math.cos(rot) * 0.28);
      head.grp.rotation.y = rot;
      scene.add(head.grp);
      inter.heads.push({ lamps: head.lamps, axis });
    }
  }
  // 停止線（四個來向各一條白線，與斑馬線前緣對齊）
  const slMat = MAT.lambert(0xe8eaec);
  const mkLine = (w, d, x, z) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), slMat);
    p.rotation.x = -Math.PI / 2; p.position.set(x, 0.02, z); scene.add(p);
  };
  mkLine(0.55, ew.w - 6, xc - ns.w / 2 - 7.2, zc);
  mkLine(0.55, ew.w - 6, xc + ns.w / 2 + 7.2, zc);
  mkLine(ns.w - 6, 0.55, xc, zc - ew.w / 2 - 7.2);
  mkLine(ns.w - 6, 0.55, xc, zc + ew.w / 2 + 7.2);
  INTERSECTIONS.push(inter);
}
{
  const ewZ = ROADS_EW.find(r => r.name.startsWith('忠孝'));
  const ewB = ROADS_EW.find(r => r.name.startsWith('八德'));
  const nsX = ROADS_NS.find(r => r.name.startsWith('新生'));
  const nsJ = ROADS_NS.find(r => r.name.startsWith('建國'));
  let i = 0;
  for (const ew of [ewZ, ewB]) for (const ns of [nsX, nsJ]) buildIntersection(ew, ns, i++);
}
function phaseAt(inter) {
  if (inter.override) return inter.override;
  const t = (((T + inter.offset) % 24) + 24) % 24;
  if (t < 9) return { ew: 'green', ns: 'red' };
  if (t < 11) return { ew: 'yellow', ns: 'red' };
  if (t < 12) return { ew: 'red', ns: 'red' };
  if (t < 21) return { ew: 'red', ns: 'green' };
  if (t < 23) return { ew: 'red', ns: 'yellow' };
  return { ew: 'red', ns: 'red' };
}
function updateLights() {
  for (const inter of INTERSECTIONS) {
    const ph = phaseAt(inter);
    const key = ph.ew + '/' + ph.ns;
    if (key === inter.phaseKey) continue;
    inter.phaseKey = key;
    for (const h of inter.heads) setHead(h, h.axis === 'EW' ? ph.ew : ph.ns);
  }
}
/* 闖紅燈：進入路口框的那一刻，來向車道是紅燈才記（綠燈進、紅燈出不罰） */
function checkRedLight(px, pz) {
  const s = bikeState;
  for (const inter of INTERSECTIONS) {
    const minX = inter.xc - inter.nsW / 2 - 1, maxX = inter.xc + inter.nsW / 2 + 1;
    const minZ = inter.zc - inter.ewW / 2 - 1, maxZ = inter.zc + inter.ewW / 2 + 1;
    const inside = s.x > minX && s.x < maxX && s.z > minZ && s.z < maxZ;
    if (inside && !inter.inside && Math.abs(s.v) > 1.5 && T - inter.lastRunT > 6) {
      let axis = null;
      if (px <= minX || px >= maxX) axis = 'EW';
      else if (pz <= minZ || pz >= maxZ) axis = 'NS';
      if (axis) {
        const ph = phaseAt(inter);
        if ((axis === 'EW' ? ph.ew : ph.ns) === 'red') { inter.lastRunT = T; addViolation('red'); }
      }
    }
    inter.inside = inside;
  }
}

/* ── 測速照相（忠孝東路、八德路各一支） ── */
const CAMERAS = [];
function buildCamera(x, z, rotY, road) {
  const grp = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 5.2, 8), poleMatS);
  pole.position.y = 2.6; pole.castShadow = true; grp.add(pole);
  const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 1.1), MAT.lambert(0xd8d3c3));
  headBox.position.y = 5.2; headBox.castShadow = true; grp.add(headBox);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 0.08),
    new THREE.MeshLambertMaterial({ map: signTexture('測速照相', '#b3372c', '#ffffff') }));
  sign.position.y = 3.9; grp.add(sign);
  grp.position.set(x, 0, z); grp.rotation.y = rotY;
  scene.add(grp);
  addCollider(x - 0.3, x + 0.3, z - 0.3, z + 0.3);
  addLabel(x, 7.4, z, '測速照相', '速限 50 km/h');
  CAMERAS.push({ x, zc: road.zc, w: road.w, inside: false });
}
buildCamera(-40, 150.2, 0, ROADS_EW[3]);      // 忠孝東路北側人行道
buildCamera(60, -46.8, Math.PI, ROADS_EW[1]); // 八德路南側人行道
function checkCameras() {
  const s = bikeState;
  const kmh = Math.abs(s.v) * 3.6;
  for (const cam of CAMERAS) {
    const inside = Math.abs(s.x - cam.x) <= 13 && Math.abs(s.z - cam.zc) <= cam.w / 2;
    if (inside && !cam.inside && kmh > SPEED_LIMIT_KMH) addViolation('speed');
    cam.inside = inside;
  }
}

/* ── 警察機車（白車身＋藍腰帶＋紅藍警示燈閃爍） ── */
const cops = [];
const copLampR = new THREE.MeshBasicMaterial({ color: 0xff2213 });
const copLampB = new THREE.MeshBasicMaterial({ color: 0x11308f });
function buildPoliceBike() {
  const grp = new THREE.Group();
  const white = MAT.lambert(0xeef0f2), navy = MAT.lambert(0x22355e), dark = MAT.lambert(0x26292e);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.13, 16); wheelGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  for (const wz of [0.58, -0.58]) {
    const w = new THREE.Mesh(wheelGeo, dark);
    w.position.set(0, 0.34, wz); w.castShadow = true; grp.add(w); wheels.push(w);
  }
  const add = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; grp.add(m); return m;
  };
  add(new THREE.BoxGeometry(0.46, 0.44, 1.2), white, 0, 0.6, -0.1);
  add(new THREE.BoxGeometry(0.47, 0.16, 1.0), MAT.lambert(0x2456c8), 0, 0.62, -0.1);
  add(new THREE.BoxGeometry(0.4, 0.11, 0.8), dark, 0, 0.9, -0.28);
  add(new THREE.BoxGeometry(0.48, 0.82, 0.09), white, 0, 0.78, 0.42).rotation.x = -0.16;
  add(new THREE.BoxGeometry(0.44, 0.36, 0.42), white, 0, 1.12, -0.68);
  add(new THREE.BoxGeometry(0.05, 0.3, 0.05), dark, 0, 1.42, -0.68);
  const lr = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.12), copLampR);
  lr.position.set(-0.13, 1.6, -0.68); grp.add(lr);
  const lb = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.12), copLampB);
  lb.position.set(0.13, 1.6, -0.68); grp.add(lb);
  const jacket = navy, pants = MAT.lambert(0x2c3242), skin = MAT.lambert(0xe8b98d);
  add(new THREE.BoxGeometry(0.42, 0.58, 0.24), jacket, 0, 1.34, -0.17).rotation.x = 0.13;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skin);
  skull.position.set(0, 1.74, -0.11); skull.castShadow = true; grp.add(skull);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), white);
  helmet.position.set(0, 1.765, -0.11); helmet.castShadow = true; grp.add(helmet);
  for (const sd of [-1, 1]) {
    grp.add(limb(new THREE.Vector3(sd * 0.25, 1.52, -0.13), new THREE.Vector3(sd * 0.24, 1.18, 0.44), 0.055, jacket));
    grp.add(limb(new THREE.Vector3(sd * 0.11, 1.02, -0.14), new THREE.Vector3(sd * 0.18, 0.64, 0.26), 0.075, pants));
    grp.add(limb(new THREE.Vector3(sd * 0.18, 0.64, 0.26), new THREE.Vector3(sd * 0.18, 0.36, 0.0), 0.06, pants));
  }
  grp.userData.wheels = wheels;
  return grp;
}
const SPAWN_SPOTS = [];
for (const r of ROADS_EW) for (let x = -460; x <= 330; x += 55) SPAWN_SPOTS.push([x, r.zc]);
for (const r of ROADS_NS) for (let z = -240; z <= 240; z += 55) SPAWN_SPOTS.push([r.xc, z]);
function spawnCop() {
  const s = bikeState;
  const inRange = SPAWN_SPOTS.filter(([x, z]) => {
    const d = Math.hypot(x - s.x, z - s.z); return d >= 45 && d <= 78;
  });
  const sameRoad = inRange.filter(([x, z]) => Math.abs(z - s.z) < 20 || Math.abs(x - s.x) < 20);
  const pool = sameRoad.length ? sameRoad : inRange;
  const [x, z] = pool.length ? pool[Math.floor(Math.random() * pool.length)] : [s.x - 55, s.z];
  const mesh = buildPoliceBike();
  mesh.position.set(x, 0, z);
  scene.add(mesh);
  const cop = { mesh, x, z, heading: Math.atan2(s.x - x, s.z - z), v: 0 };
  mesh.rotation.y = cop.heading;
  cops.push(cop);
}
function removeCop(i) { scene.remove(cops[i].mesh); cops.splice(i, 1); }
function despawnCops() { for (const c of cops) scene.remove(c.mesh); cops.length = 0; }
function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
function updatePolice(dt) {
  const s = bikeState;
  const target = law.stars === 0 ? 0 : law.stars <= 2 ? 1 : law.stars <= 4 ? 2 : 3;
  if (cops.length < target && T - law.lastSpawnT > 3) { spawnCop(); law.lastSpawnT = T; }
  while (cops.length > target) {
    let fi = 0, fd = -1;
    cops.forEach((c, i) => { const d = Math.hypot(c.x - s.x, c.z - s.z); if (d > fd) { fd = d; fi = i; } });
    removeCop(fi);
  }
  const ph = Math.floor(T * 5) % 2 === 0;
  copLampR.color.setHex(ph ? 0xff2213 : 0x571109);
  copLampB.color.setHex(ph ? 0x11308f : 0x3370ff);
  const copMax = 16.5 + law.stars * 1.3; // 星數越高，警車越快
  let minDist = Infinity;
  for (const c of cops) {
    const dist = Math.hypot(s.x - c.x, s.z - c.z);
    minDist = Math.min(minDist, dist);
    const lead = clamp(dist / 30, 0, 0.5); // 預瞄玩家前方，追起來不死板
    const ax = s.x + Math.sin(s.heading) * s.v * lead - c.x;
    const az = s.z + Math.cos(s.heading) * s.v * lead - c.z;
    const desired = Math.atan2(ax, az);
    const diff = wrapAngle(desired - c.heading);
    c.heading += clamp(diff, -2.0 * dt, 2.0 * dt);
    let targetV = copMax;
    if (dist < 6) targetV = Math.min(copMax, Math.abs(s.v) + 2.5);
    else if (dist < 14) targetV = Math.min(copMax, Math.abs(s.v) + 5);
    c.v += clamp(targetV - c.v, -14 * dt, 8.5 * dt);
    const [rx, rz, hit] = resolveCollisions(
      c.x + Math.sin(c.heading) * c.v * dt, c.z + Math.cos(c.heading) * c.v * dt);
    if (hit) c.v *= 0.45;
    c.x = rx; c.z = rz;
    c.mesh.position.set(c.x, 0, c.z);
    c.mesh.rotation.y = c.heading;
    c.mesh.rotation.z = -clamp(diff, -0.5, 0.5) * clamp(Math.abs(c.v) / 12, 0, 1) * 0.6;
    const spin = (c.v / 0.34) * dt;
    for (const w of c.mesh.userData.wheels) w.rotation.x += spin;
  }
  return minDist;
}

/* ── 通緝結算：逮捕／逃逸／緩降 ── */
function clearWanted(msg) {
  law.stars = 0; law.escapeT = 0; law.decayT = 0; law.arrestT = 0;
  despawnCops(); updateLawHud();
  if (msg) toast('✅ 通緝解除', msg, true);
}
function doArrest() {
  law.arrested = true;
  law.pendingPay = Math.min(wallet.balance, law.fines); // 扣到 0 為止，不負數
  const lines = [
    `違規 ${law.count} 次・罰款合計 NT$ ${law.fines.toLocaleString('en-US')}`,
    `從錢包扣除 NT$ ${law.pendingPay.toLocaleString('en-US')}（餘額 NT$ ${(wallet.balance - law.pendingPay).toLocaleString('en-US')}）`,
  ];
  if (law.fines > law.pendingPay) lines.push('餘額不足，不足部分一筆勾銷。');
  if (job.phase === 'deliver') lines.push('手上的外送訂單已取消。');
  arrestDetailEl.innerHTML = lines.join('<br>');
  arrestEl.classList.add('on');
}
function dismissArrest() {
  wallet.balance -= law.pendingPay || 0;
  law.pendingPay = 0;
  law.arrested = false; law.fines = 0; law.count = 0;
  arrestEl.classList.remove('on');
  if (job.phase === 'deliver') cancelJob('');
  clearWanted('');
  resetBike(); updateLawHud(); updateWalletHud();
}
document.getElementById('btn-pay').addEventListener('click', dismissArrest);

function updateLaw(dt) {
  updateLights();
  if (law.arrested) return;
  if (playerState.mode === 'walk') return; // 步行中：測速照相、闖紅燈、警察追捕/逮捕全不觸發（號誌燈照常輪替）
  checkCameras();
  checkRedLight(bikeState.px ?? bikeState.x, bikeState.pz ?? bikeState.z);
  const minDist = updatePolice(dt);
  if (law.stars > 0 && minDist < 3.5) { // 貼身攔查：近距離持續約 2 秒 → 被逮捕
    law.arrestT += dt;
    if (law.arrestT >= 2) { doArrest(); return; }
  } else law.arrestT = Math.max(0, law.arrestT - dt * 2);
  if (law.stars > 0) {
    if (cops.length > 0 && minDist > 90) { // 拉開距離並脫離追捕 → 逃逸成功
      law.escapeT += dt;
      if (law.escapeT >= 4) { clearWanted('你甩掉了警察'); return; }
    } else law.escapeT = 0;
    if (T - law.lastViolationT > 10 && minDist > 70) { // 一段時間沒再犯 → 星數緩降
      law.decayT += dt;
      if (law.decayT >= 6) {
        law.decayT = 0; law.stars -= 1; updateLawHud();
        if (law.stars === 0) { despawnCops(); toast('✅ 通緝解除', '一段時間沒有再違規', true); }
      }
    } else law.decayT = 0;
  }
}
updateLawHud();

/* ════════════════════════════════════════════════════════
   外送任務＋錢包（第三步）：取餐點接單 → 導航送達 → 報酬入帳
   罰款在被逮捕結算時從錢包扣（見 dismissArrest）；送餐中被
   逮捕，手上訂單一併取消。任務計時在被逮捕期間凍結。
   ════════════════════════════════════════════════════════ */
const PICKUPS = [ // 取餐點：ring 是接單光圈中心，shop 是店面本體位置
  { name: '永和豆漿', x: -330, z: -46, shopX: -330, shopZ: -36, signBg: '#8c2f1b', signFg: '#ffffff' },
  { name: '麥當勞', x: -222, z: -84, shopX: -222, shopZ: -99, signBg: '#b3271e', signFg: '#ffc400' },
  { name: '一芳水果茶', x: -160, z: -84, shopX: -160, shopZ: -99, signBg: '#1e5c46', signFg: '#ffffff' },
];
const DESTS = [ // 送達點：既有地標周邊，皆在現有地圖範圍內
  { name: '北科大校門口', x: 60, z: 160 },
  { name: '北科大・紅樓前', x: 30, z: 108 },
  { name: '華山文創園區', x: -360, z: 24 },
  { name: '光華商場', x: -238, z: -96 },
  { name: '三創生活園區', x: -140, z: -98 },
  { name: '台北車站方向', x: -455, z: 165 },
];
addLabel(-455, 11, 165, '往台北車站', '忠孝西路');

function flatRing(rIn, rOut, color, opacity) {
  const m = new THREE.Mesh(new THREE.RingGeometry(rIn, rOut, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}
/* 取餐店面（小店舖＋招牌＋名牌）與接單光圈 */
const pickupGroup = new THREE.Group(); scene.add(pickupGroup);
const pickupRings = [];
for (const p of PICKUPS) {
  const body = new THREE.Mesh(new THREE.BoxGeometry(13, 5.6, 5),
    new THREE.MeshLambertMaterial({ map: buildingTexture('#c9b394') }));
  body.position.set(p.shopX, 2.8, p.shopZ); body.castShadow = true; scene.add(body);
  const faceDir = p.z > p.shopZ ? 1 : -1; // 招牌朝光圈／街道那一面
  const sign = new THREE.Mesh(new THREE.BoxGeometry(11, 1.6, 0.3),
    new THREE.MeshLambertMaterial({ map: signTexture(p.name, p.signBg, p.signFg) }));
  sign.position.set(p.shopX, 4.6, p.shopZ + faceDir * 2.7); scene.add(sign);
  addCollider(p.shopX - 6.5, p.shopX + 6.5, p.shopZ - 2.5, p.shopZ + 2.5);
  addLabel(p.shopX, 8.4, p.shopZ, p.name, '外送取餐點');
  const ring = flatRing(5.2, 6.1, 0x57b25e, 0.85);
  ring.position.set(p.x, 0.06, p.z); pickupGroup.add(ring);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 32),
    new THREE.MeshBasicMaterial({ color: 0x57b25e, transparent: true, opacity: 0, depthWrite: false }));
  disc.rotation.x = -Math.PI / 2; disc.position.set(p.x, 0.05, p.z); pickupGroup.add(disc);
  pickupRings.push({ shop: p, ring, disc, x: p.x, z: p.z });
}
/* 送達光柱＋光圈（只在送餐中顯示） */
const destGroup = new THREE.Group(); scene.add(destGroup);
const beamMat = new THREE.MeshBasicMaterial({ color: 0xffc400, transparent: true, opacity: 0.3,
  blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.7, 72, 20, 1, true), beamMat);
beam.position.y = 36; destGroup.add(beam);
const destRing = flatRing(5.2, 6.2, 0xffc400, 0.9);
destRing.position.y = 0.06; destGroup.add(destRing);
destGroup.visible = false;

const job = {
  phase: 'idle', shop: null, dest: null,
  dist: 0, base: 0, limit: 0, elapsed: 0,
  dwell: 0, dwellShop: null, done: 0, lastPay: 0, lastLate: false,
};
const jobCard = document.getElementById('job-card');
const jobMainEl = document.getElementById('job-main');
const jobSubEl = document.getElementById('job-sub');
const navArrow = document.getElementById('nav-arrow');
const navArrEl = navArrow.querySelector('.arr');
const quoteFor = (d) => 60 + Math.ceil(d / 100) * 15;                    // 基本費＋距離加成
const timeLimitFor = (d) => clamp(Math.round(d / 9 + 20), 40, 240);      // 約以 32 km/h 均速估時＋緩衝
function fmtTime(sec) {
  sec = Math.max(0, Math.ceil(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
function updateJobCard(distNow) {
  if (job.phase !== 'deliver') {
    if (job.dwellShop) {
      jobMainEl.textContent = `取餐中・${job.dwellShop.name}`;
      jobSubEl.textContent = `停留在光圈內… ${Math.round(clamp(job.dwell, 0, 1) * 100)}%`;
      jobSubEl.classList.remove('late');
    } else {
      jobMainEl.textContent = '前往取餐點接單';
      jobSubEl.textContent = '永和豆漿・麥當勞・一芳水果茶（綠圈）';
      jobSubEl.classList.remove('late');
    }
    return;
  }
  const d = distNow !== undefined ? distNow
    : Math.hypot(bikeState.x - job.dest.x, bikeState.z - job.dest.z);
  const remain = job.limit - job.elapsed;
  jobMainEl.textContent = `送達：${job.dest.name}`;
  if (remain >= 0) {
    jobSubEl.textContent = `距離 ${Math.round(d)} m・剩餘 ${fmtTime(remain)}・報酬 NT$ ${job.base}`;
    jobSubEl.classList.remove('late');
  } else {
    jobSubEl.textContent = `距離 ${Math.round(d)} m・已超時 ${fmtTime(-remain)}・報酬減半`;
    jobSubEl.classList.add('late');
  }
}
function startJob(shop) {
  const pool = DESTS.filter(d => Math.hypot(d.x - shop.x, d.z - shop.z) >= 120); // 太近的單不接
  const dest = pool[Math.floor(Math.random() * pool.length)];
  job.shop = shop; job.dest = dest;
  job.dist = Math.round(Math.hypot(dest.x - shop.x, dest.z - shop.z));
  job.base = quoteFor(job.dist);
  job.limit = timeLimitFor(job.dist);
  job.elapsed = 0; job.dwell = 0; job.dwellShop = null; job.phase = 'deliver';
  destGroup.position.set(dest.x, 0, dest.z);
  destGroup.visible = true; pickupGroup.visible = false;
  jobCard.classList.add('active');
  toast('🛵 接單成功', `送到「${dest.name}」・預估報酬 NT$ ${job.base}`);
  updateJobCard();
}
function endJob() {
  job.phase = 'idle'; job.shop = null; job.dest = null;
  job.elapsed = 0; job.dwell = 0; job.dwellShop = null;
  destGroup.visible = false; pickupGroup.visible = true;
  jobCard.classList.remove('active');
  navArrow.style.display = 'none';
  updateJobCard();
}
function completeJob() {
  const onTime = job.elapsed <= job.limit;
  let pay, note;
  if (onTime) { pay = Math.round(job.base * 1.2); note = '準時送達・獎勵 +20%'; }
  else { pay = Math.floor(job.base / 2); note = '逾時送達・報酬減半'; }
  wallet.balance += pay;
  job.done += 1; job.lastPay = pay; job.lastLate = !onTime;
  toast('✅ 送達完成', `${note}・入帳 NT$ ${pay.toLocaleString('en-US')}`, true);
  endJob(); updateWalletHud();
}
function cancelJob(msg) {
  if (msg) toast('✖ 訂單取消', msg);
  endJob();
}
const _navV = new THREE.Vector3();
function updateNavArrow() {
  if (job.phase !== 'deliver') { navArrow.style.display = 'none'; return; }
  _navV.set(job.dest.x, 1.5, job.dest.z);
  const dist = camera.position.distanceTo(_navV);
  _navV.project(camera);
  const onScreen = _navV.z < 1 && Math.abs(_navV.x) < 0.9 && Math.abs(_navV.y) < 0.85;
  if (onScreen && dist < 260) { navArrow.style.display = 'none'; return; } // 光柱看得到就不擋路
  _navV.set(job.dest.x, 1.5, job.dest.z);
  const local = camera.worldToLocal(_navV); // 相機空間：-Z 前方、+X 右方
  const ang = Math.atan2(local.x, -local.z);
  const R = Math.min(window.innerWidth, window.innerHeight) * 0.36;
  navArrow.style.display = 'flex';
  navArrow.style.transform =
    `translate(${window.innerWidth / 2 + Math.sin(ang) * R}px, ${window.innerHeight / 2 - Math.cos(ang) * R}px)`;
  navArrEl.style.transform = `rotate(${ang}rad)`;
}
function updateJob(dt) {
  const s = bikeState;
  const pulse = 1 + Math.sin(T * 3.2) * 0.045;
  for (const r of pickupRings) r.ring.scale.setScalar(pulse);
  if (job.phase === 'idle') {
    let inside = null;
    for (const r of pickupRings) {
      if (Math.hypot(s.x - r.x, s.z - r.z) <= 6.1) { inside = r; break; }
    }
    if (inside && !law.arrested) {
      if (job.dwellShop !== inside.shop) { job.dwellShop = inside.shop; job.dwell = 0; }
      job.dwell += dt;
      inside.disc.material.opacity = 0.12 + 0.45 * clamp(job.dwell, 0, 1);
      if (job.dwell >= 1) {
        for (const r of pickupRings) r.disc.material.opacity = 0;
        startJob(inside.shop);
      }
    } else {
      job.dwell = 0; job.dwellShop = null;
      for (const r of pickupRings) r.disc.material.opacity = 0;
    }
  } else if (job.phase === 'deliver') {
    if (!law.arrested) job.elapsed += dt; // 被逮捕期間計時凍結，結算時訂單直接取消
    destRing.scale.setScalar(pulse);
    beamMat.opacity = 0.26 + Math.sin(T * 4) * 0.08;
    const d = Math.hypot(s.x - job.dest.x, s.z - job.dest.z);
    if (!law.arrested && d <= 6.2) completeJob();
    else if (job.elapsed > job.limit * 2) cancelJob('逾時太久，客人取消了訂單');
    else updateJobCard(d);
  }
  if (job.phase === 'idle') updateJobCard();
  updateNavArrow();
}
updateWalletHud(); updateJobCard();

/* ── QA 掛鉤（?qa=1 才啟用，供自動駕駛實測讀狀態） ── */
if (new URLSearchParams(location.search).has('qa')) {
  const errs = [];
  window.addEventListener('error', (e) => errs.push(String(e.message || e.error || 'unknown')));
  window.__TR = {
    bike: bikeState, law, cops, lights: INTERSECTIONS, cams: CAMERAS, errs,
    wallet, job, pickups: PICKUPS, dests: DESTS,
    player: playerState, toggleRide,
    placePlayer(x, z, h) { // 傳送玩家並把鏡頭同步放到身後（維持步行相機相對輸入的前提）
      playerState.x = x; playerState.z = z; playerState.heading = h;
      camPos.set(x - Math.sin(h) * 5.4, 2.7, z - Math.cos(h) * 5.4);
    },
    setBalance(n) { wallet.balance = n; updateWalletHud(); },
    doArrest,
    get T() { return T; },
    fastMode() { // 關陰影＋降解析度，讓 headless 軟體渲染跑得動（只影響 QA 副本）
      sun.castShadow = false;
      renderer.setPixelRatio(0.5);
      renderer.setSize(480, 270);
    },
    fullMode() { // 截圖前還原全尺寸渲染（只影響 QA 副本）
      sun.castShadow = true;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(window.innerWidth, window.innerHeight);
    },
    teleport(x, z, h, v = 0) {
      bikeState.x = x; bikeState.z = z; bikeState.heading = h; bikeState.v = v;
      bikeState.px = x; bikeState.pz = z;
    },
    forceLights(ew, ns) { for (const it of INTERSECTIONS) it.override = ew ? { ew, ns } : null; },
    placeCop(x, z, h) {
      if (!cops[0]) return;
      cops[0].x = x; cops[0].z = z; cops[0].heading = h; cops[0].v = Math.abs(bikeState.v);
      cops[0].mesh.position.set(x, 0, z); cops[0].mesh.rotation.y = h;
    },
    dismissArrest, addViolation,
  };
}

/* ── 主迴圈 ───────────────────────────────────────────── */
const camPos = new THREE.Vector3(SPAWN.x + 2, 4.4, SPAWN.z + 10);
const clock = new THREE.Clock();
let booted = false;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  T += dt;
  const s = bikeState;

  /* 輸入彙整（被逮捕時凍結） */
  const throttleIn = (!law.arrested && (keys.has('KeyW') || keys.has('ArrowUp') || touchState.gas)) ? 1 : 0;
  const brakeIn = !law.arrested && (keys.has('KeyS') || keys.has('ArrowDown') || touchState.brake);
  let steerIn = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) steerIn -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) steerIn += 1;
  if (touchState.steer) steerIn = touchState.steer;
  if (law.arrested) steerIn = 0;
  steerIn = clamp(steerIn, -1, 1);

  let targetFov = 58;
  if (playerState.mode === 'walk') {
    /* ── 步行模式：人物移動＋近距離跟隨鏡頭 ── */
    updateWalk(dt);
    const p = playerState;
    const wfx = Math.sin(p.heading), wfz = Math.cos(p.heading);
    const wtx = p.x - wfx * 5.4, wtz = p.z - wfz * 5.4;
    const wk = 1 - Math.exp(-dt * 4.2);
    camPos.x += (wtx - camPos.x) * wk;
    camPos.z += (wtz - camPos.z) * wk;
    camPos.y += (2.7 - camPos.y) * wk;
    camera.position.copy(camPos);
    camera.lookAt(p.x + wfx * 3.2, 1.35 + p.y, p.z + wfz * 3.2);
  } else {
  /* 動力（街機手感） */
  const ACCEL = 10.5, MAXV = 23, MAXREV = 4.5, BRAKE = 17;
  if (throttleIn) s.v += ACCEL * dt;
  if (brakeIn) {
    if (s.v > 0.2) s.v -= BRAKE * dt;
    else s.v = Math.max(s.v - ACCEL * 0.55 * dt, -MAXREV);
  }
  s.v -= s.v * (throttleIn ? 0.12 : 0.5) * dt;      // 阻力
  if (!throttleIn && !brakeIn) s.v -= Math.sign(s.v) * Math.min(Math.abs(s.v), 1.1 * dt); // 引擎煞車到停
  s.v = clamp(s.v, -MAXREV, MAXV);
  if (Math.abs(s.v) < 0.02 && !throttleIn && !brakeIn) s.v = 0;

  /* 轉向（腳踏車模型簡化：轉向角隨速度收斂） */
  const maxSteer = 0.46 / (1 + Math.abs(s.v) * 0.085);
  const steerAngle = steerIn * maxSteer;
  s.steerVis = lerp(s.steerVis, steerAngle, 1 - Math.exp(-dt * 10));
  if (Math.abs(s.v) > 0.01) s.heading -= (s.v / 1.25) * Math.tan(s.steerVis) * dt;

  /* 位移＋碰撞 */
  s.px = s.x; s.pz = s.z; // 前一幀位置（闖紅燈判定用）
  const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  let nx = s.x + fx * s.v * dt, nz = s.z + fz * s.v * dt;
  const [rx, rz, hit] = resolveCollisions(nx, nz);
  if (hit) s.v *= 0.35;
  s.x = rx; s.z = rz;

  /* 機車姿態 */
  bike.position.set(s.x, 0, s.z);
  bike.rotation.set(0, s.heading, 0);
  bike.rotation.z = -s.steerVis * clamp(Math.abs(s.v) / 12, 0, 1) * 0.85 * Math.sign(s.v || 1);
  frontAsm.rotation.y = -s.steerVis;
  const spin = (s.v / 0.34) * dt;
  bike.userData.rearWheel.rotation.x += spin;
  frontAsm.children[0].rotation.x += spin;

  /* 追尾鏡頭 */
  const back = 9.6, up = 4.3;
  const tx = s.x - fx * back, tz = s.z - fz * back;
  const k = 1 - Math.exp(-dt * 3.4);
  camPos.x += (tx - camPos.x) * k;
  camPos.z += (tz - camPos.z) * k;
  camPos.y += (up - camPos.y) * k;
  camera.position.copy(camPos);
  camera.lookAt(s.x + fx * 5.5, 1.25, s.z + fz * 5.5);
  targetFov = 58 + clamp(Math.abs(s.v) / MAXV, 0, 1) * 7;
  }
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = lerp(camera.fov, targetFov, 0.08);
    camera.updateProjectionMatrix();
  }

  /* 太陽跟隨（陰影範圍）：跟目前操控的主體（騎車＝機車、步行＝玩家） */
  const foc = playerState.mode === 'walk' ? playerState : s;
  sun.position.set(foc.x + 55, 88, foc.z + 28);
  sun.target.position.set(foc.x, 0, foc.z);

  /* HUD */
  speedNum.textContent = String(Math.round((playerState.mode === 'walk' ? playerState.speed : Math.abs(s.v)) * 3.6));
  const rn = roadNameAt(foc.x, foc.z);
  if (roadNameEl.textContent !== rn) roadNameEl.textContent = rn;
  updateLabels();
  updateLaw(dt);
  if (playerState.mode === 'ride') updateJob(dt); // 步行時外送計時凍結（比照被逮捕期間的既有設計）
  refreshModeHint();

  renderer.render(scene, camera);
  if (!booted) { booted = true; bootEl.classList.add('hide'); }
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
