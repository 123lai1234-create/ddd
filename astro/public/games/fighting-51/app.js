import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const ARENA = { minX: -3.35, maxX: 3.35, minGap: 0.74 };
const ROUND_TIME = 60;
const WINS_NEEDED = 2;

// Kick uses the real retargeted 'Kick' clip (milestone 3 pipeline). Special is
// still a PLACEHOLDER: it reuses the Punch clip as a heavy variant until the
// character-specific special clips land in a later milestone.
const ATTACKS = {
  punch: {
    clip: 'Punch', timeScale: 2.2, damage: 6, range: 1.3,
    active: [0.36, 0.58], knockback: 0.16, hitstun: 0.42,
    energyOnHit: 14, energyOnTaken: 9, heavy: false, placeholder: false,
  },
  kick: {
    clip: 'Kick', timeScale: 1.6, damage: 12, range: 1.5,
    active: [0.38, 0.62], knockback: 0.48, hitstun: 0.58,
    energyOnHit: 18, energyOnTaken: 12, heavy: true, placeholder: false,
  },
  special: {
    clip: 'Punch', timeScale: 1.5, damage: 22, range: 1.78,
    active: [0.34, 0.68], knockback: 0.78, hitstun: 0.72,
    energyOnHit: 0, energyOnTaken: 6, heavy: true, placeholder: true, cost: 100,
  },
};

// Roster for milestone 3. Chinese names / English codes follow the site
// roster (PIXEL_GUESTS in chatbot-main.js). Accent colors double as the
// select-screen color chips and the HP bar colors.
const ROSTER = {
  vampire: { zh: '吸血鬼', en: 'VAMPIRE', accent: 0xe23b3b, css: '#e23b3b', file: './assets/vampire-fight4.glb' },
  hacker: { zh: '黑客', en: 'HACKER', accent: 0x35d46a, css: '#35d46a', file: './assets/hacker-fight4.glb' },
  leader: { zh: '團長', en: 'LEADER', accent: 0xffc233, css: '#ffc233', file: './assets/leader-fight4.glb' },
  sniper: { zh: '狙擊手', en: 'SNIPER', accent: 0x19b8a6, css: '#19b8a6', file: './assets/sniper-fight4.glb' },
  veteran: { zh: '鐵血老兵', en: 'VETERAN', accent: 0xff7a29, css: '#ff7a29', file: './assets/veteran-fight4.glb' },
};
const ROSTER_IDS = Object.keys(ROSTER);

const canvas = document.querySelector('#game-canvas');
const loadingStatus = document.querySelector('#loading-status');
const startButton = document.querySelector('#start-button');
const startPanel = document.querySelector('#select-panel');
const resultPanel = document.querySelector('#result-panel');
const winnerTitle = document.querySelector('#winner-title');
const winnerDetail = document.querySelector('#winner-detail');
const announcement = document.querySelector('#announcement');
const impactLabel = document.querySelector('#impact-label');
const flash = document.querySelector('#flash');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b16);
scene.fog = new THREE.Fog(0x070b16, 9, 21);

const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
camera.position.set(0, 1.55, 6.4);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.position.z = camera.aspect < 0.8 ? 7.6 : 6.4;
  camera.position.y = camera.aspect < 0.8 ? 1.75 : 1.55;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Three-point lighting: warm key (with shadows), cool fill, amber rim.
const hemi = new THREE.HemisphereLight(0xbdd3ff, 0x2a2018, 0.7);
scene.add(hemi);
const keyLight = new THREE.DirectionalLight(0xffd9a0, 2.6);
keyLight.position.set(3, 6, 4.5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -6;
keyLight.shadow.camera.right = 6;
keyLight.shadow.camera.top = 6;
keyLight.shadow.camera.bottom = -3;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x7fa8ff, 0.7);
fillLight.position.set(-4, 3, 3);
scene.add(fillLight);
const frontLight = new THREE.DirectionalLight(0xfff4e0, 0.55);
frontLight.position.set(0, 2.2, 6);
scene.add(frontLight);
const rimLight = new THREE.PointLight(0xffb340, 22, 10, 1.8);
rimLight.position.set(0, 2.6, -1.8);
scene.add(rimLight);

function material(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.04, ...options });
}
function box(width, height, depth, color, x, y, z, options = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material(color, options));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}
function canvasTexture(size, draw, repeatX = 1, repeatY = 1) {
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  draw(cv.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function asphaltTexture() {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = '#232830'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 5200; i++) {
      const v = 22 + Math.random() * 42;
      g.fillStyle = `rgb(${v | 0},${(v + 4) | 0},${(v + 10) | 0})`;
      g.fillRect(Math.random() * s, Math.random() * s, 1.6, 1.6);
    }
    for (let i = 0; i < 260; i++) {
      const v = 70 + Math.random() * 60;
      g.fillStyle = `rgba(${v | 0},${v | 0},${(v - 8) | 0},0.5)`;
      g.fillRect(Math.random() * s, Math.random() * s, 1.2, 1.2);
    }
  }, 7, 4);
}
function facadeTexture(base, litRatio) {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = base; g.fillRect(0, 0, s, s);
    const cols = 8, rows = 12, cw = s / cols, ch = s / rows;
    for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
      if (Math.random() < litRatio) {
        g.fillStyle = Math.random() < 0.72 ? '#ffca7a' : '#bfd9ff';
        g.globalAlpha = 0.55 + Math.random() * 0.45;
      } else {
        g.fillStyle = '#0a0e18'; g.globalAlpha = 1;
      }
      g.fillRect(x * cw + 3, y * ch + 4, cw - 6, ch - 8);
    }
    g.globalAlpha = 1;
  });
}
function stripeTexture(colorA, colorB) {
  return canvasTexture(128, (g, s) => {
    const w = s / 6;
    for (let i = 0; i < 6; i++) { g.fillStyle = i % 2 ? colorA : colorB; g.fillRect(i * w, 0, w, s); }
  }, 2, 1);
}

function makeStage() {
  // --- Ground: procedural asphalt --------------------------------------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 14),
    new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.97, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.16, 1.4);
  ground.receiveShadow = true;
  scene.add(ground);

  // --- Arena mat: dark pad, amber ring + boundary lines -----------------
  const mat = box(8.6, 0.16, 2.7, 0x1c2733, 0, -0.08, 0.22, { roughness: 0.92 });
  mat.receiveShadow = true;
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x8a5f00, emissive: 0xffb52e, emissiveIntensity: 1.05, roughness: 0.6 });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.52, 1.7, 72), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.006, 0.22);
  ring.receiveShadow = true;
  scene.add(ring);
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c0, emissive: 0x55503e, emissiveIntensity: 0.35, roughness: 0.7 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0x8a5f00, emissive: 0xffb52e, emissiveIntensity: 0.75, roughness: 0.6 });
  const mkLine = (w, d, x, z, m) => {
    const line = new THREE.Mesh(new THREE.BoxGeometry(w, 0.012, d), m);
    line.position.set(x, 0.006, z);
    line.receiveShadow = true;
    scene.add(line);
  };
  mkLine(8.6, 0.07, 0, 1.5, edgeMat);
  mkLine(8.6, 0.07, 0, -1.06, edgeMat);
  mkLine(0.07, 2.5, -4.24, 0.22, lineMat);
  mkLine(0.07, 2.5, 4.24, 0.22, lineMat);
  mkLine(0.05, 2.5, 0, 0.22, lineMat);

  // --- Distant skyline silhouettes with lit windows ---------------------
  const facades = [facadeTexture('#0b1120', 0.34), facadeTexture('#0d1322', 0.26), facadeTexture('#0a0f1c', 0.4)];
  [[-7.4, 3.1, 5.6, -6.4, 0], [-3.4, 4.3, 7.2, -7.2, 1], [1.2, 3.6, 6.2, -6.8, 2], [5.6, 4.6, 7.8, -7.4, 0], [8.6, 2.8, 5.0, -6.2, 1]].forEach(([x, w, h, z, fi]) => {
    const b = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, 0.4),
      new THREE.MeshStandardMaterial({ map: facades[fi], roughness: 0.95 }),
    );
    b.position.set(x, h / 2 - 0.16, z);
    scene.add(b);
  });

  // --- Night-market booths with striped canopies -------------------------
  const boothColors = [0x7c2d26, 0x145c50, 0x8a641c, 0x274b63, 0x6b2d43];
  const stripePairs = [['#a03a30', '#e8ddc8'], ['#1b6e5e', '#e8ddc8'], ['#a87e22', '#efe3c2'], ['#33586e', '#dfe5ea']];
  [-4.35, -2.6, 2.6, 4.35].forEach((x, i) => {
    box(1.2, 1.05, 0.6, boothColors[i], x, 0.36, -2.1);
    box(1.3, 0.14, 0.72, 0x3a2e22, x, 0.95, -2.08);
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, 0.05, 0.95),
      new THREE.MeshStandardMaterial({ map: stripeTexture(...stripePairs[i]), roughness: 0.85 }),
    );
    canopy.position.set(x, 1.32, -2.02);
    canopy.rotation.x = -0.32;
    canopy.castShadow = true;
    scene.add(canopy);
    box(0.7, 0.4, 0.06, 0xffd166, x, 0.62, -1.78, { emissive: 0x8a5a00, emissiveIntensity: 1.3 });
  });

  // --- Lamp poles ---------------------------------------------------------
  [-3.4, 3.4].forEach((x) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 2.6, 10), material(0x30383a));
    pole.position.set(x, 1.14, -1.55);
    pole.castShadow = true;
    scene.add(pole);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 12), material(0xffc233, { emissive: 0xff9d00, emissiveIntensity: 2.6 }));
    bulb.position.set(x, 2.52, -1.55);
    scene.add(bulb);
  });

  // --- String lights (sagging catenaries + warm bulbs) --------------------
  const bulbGeo = new THREE.SphereGeometry(0.045, 10, 8);
  const bulbMats = [0xffc46b, 0xff9d5c, 0xffe3a1].map((c) => new THREE.MeshBasicMaterial({ color: c }));
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x05070a });
  function stringLights(x1, x2, y, z, sag) {
    const mid = new THREE.Vector3((x1 + x2) / 2, y - sag, z);
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(x1, y, z), mid, new THREE.Vector3(x2, y, z),
    );
    const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.008, 5), wireMat);
    scene.add(wire);
    const count = Math.floor((x2 - x1) / 0.42);
    for (let i = 1; i < count; i++) {
      const bulb = new THREE.Mesh(bulbGeo, bulbMats[i % bulbMats.length]);
      bulb.position.copy(curve.getPoint(i / count)).y -= 0.055;
      scene.add(bulb);
    }
  }
  stringLights(-5.4, 5.4, 3.05, -2.6, 0.55);
  stringLights(-4.6, 4.6, 2.55, -1.35, 0.45);

  // --- Ferris wheel: emissive rim + light bulbs ---------------------------
  const wheel = new THREE.Group();
  wheel.position.set(0, 3.15, -3.1);
  const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.04, 10, 72), material(0xd9a441, { emissive: 0x8a5f00, emissiveIntensity: 0.9 }));
  wheel.add(wheelRing);
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.022, 8, 56), material(0xb8892f, { emissive: 0x6b4300, emissiveIntensity: 0.7 }));
  wheel.add(innerRing);
  const wheelBulbGeo = new THREE.SphereGeometry(0.05, 10, 8);
  const wheelBulbMats = [0xffd166, 0xff8c5c, 0xfff3c4].map((c) => new THREE.MeshBasicMaterial({ color: c }));
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const bulb = new THREE.Mesh(wheelBulbGeo, wheelBulbMats[i % wheelBulbMats.length]);
    bulb.position.set(Math.cos(angle) * 1.5, Math.sin(angle) * 1.5, 0.06);
    wheel.add(bulb);
  }
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.92, 6), material(0x87917f));
    spoke.rotation.z = angle;
    wheel.add(spoke);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.12), material(boothColors[i % boothColors.length], { emissive: boothColors[i % boothColors.length], emissiveIntensity: 0.35 }));
    cabin.position.set(Math.cos(angle) * 1.5, Math.sin(angle) * 1.5, 0.05);
    wheel.add(cabin);
  }
  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
  wheel.add(hub);
  scene.add(wheel);
  // Support towers (static, outside the rotating group).
  [-0.85, 0.85].forEach((x) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 3.3, 8), material(0x39424a));
    leg.position.set(x, 1.5, -3.1);
    leg.rotation.z = x > 0 ? 0.26 : -0.26;
    scene.add(leg);
  });
  return wheel;
}
const ferrisWheel = makeStage();

const effects = [];
function spawnHitEffect(x, y, color, scale = 1, label = '') {
  const group = new THREE.Group();
  group.position.set(x, y, 0.35);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.22 * scale, 0.018 * scale, 8, 36),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }),
  );
  group.add(ring);
  for (let i = 0; i < 7; i++) {
    const shard = new THREE.Mesh(
      new THREE.BoxGeometry(0.16 * scale, 0.035 * scale, 0.035 * scale),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }),
    );
    const angle = (i / 7) * Math.PI * 2;
    shard.position.set(Math.cos(angle) * 0.2 * scale, Math.sin(angle) * 0.2 * scale, 0);
    shard.rotation.z = angle;
    group.add(shard);
  }
  scene.add(group);
  effects.push({ group, t: 0, duration: 0.28, scale });
  if (label) {
    impactLabel.textContent = label;
    impactLabel.classList.add('show');
    window.setTimeout(() => impactLabel.classList.remove('show'), 240);
  }
}
function updateEffects(dt) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const fx = effects[i];
    fx.t += dt;
    const p = fx.t / fx.duration;
    if (fx.sheet) {
      const idx = Math.min(fx.entry.frames - 1, Math.floor(fx.t * fx.entry.fps * fx.entry.def.speed));
      const col = idx % fx.entry.cols;
      const row = Math.floor(idx / fx.entry.cols);
      fx.tex.offset.set(col / fx.entry.cols, 1 - (row + 1) / fx.rows);
      if (p >= 1) {
        scene.remove(fx.sprite);
        fx.tex.dispose();
        fx.sprite.material.dispose();
        effects.splice(i, 1);
      }
      continue;
    }
    fx.group.scale.setScalar(1 + p * 2.3 * fx.scale);
    fx.group.rotation.z += dt * 5;
    fx.group.traverse((child) => {
      if (child.material) child.material.opacity = Math.max(0, 0.95 * (1 - p));
    });
    if (p >= 1) {
      scene.remove(fx.group);
      effects.splice(i, 1);
    }
  }
}

// --- pixelfx sprite-sheet effects (MIT, github.com/patch-gg/pixelfx) ---
// Sheets are pre-rendered from the pixelfx library and played back as
// three.js sprites in front of the fighters. If a sheet has not loaded
// yet the spawn is skipped, so the game never breaks on a slow network.
const SHEET_FX = {
  spark: { file: 'hit-spark', height: 0.62, speed: 1, maxFrames: 16 },
  crit: { file: 'crit-hit', height: 0.95, speed: 1, maxFrames: 28 },
  boom: { file: 'small-explosion', height: 1.75, speed: 1.35, maxFrames: 58 },
  pow: { file: 'cartoon-pow', height: 1.05, speed: 1, maxFrames: 33 },
  circle: { file: 'magic-circle-cast', height: 2.35, speed: 1.5, maxFrames: 118 },
};
const sheetFxCache = {};
function loadSheetFx(kind) {
  if (sheetFxCache[kind]) return sheetFxCache[kind];
  const def = SHEET_FX[kind];
  const entry = { def, ready: false, frames: 0, cols: 1, fw: 1, fh: 1, pivot: [0.5, 0.5], fps: 30, texture: null };
  sheetFxCache[kind] = entry;
  fetch(`./assets/fx/${def.file}.json`)
    .then((r) => r.json())
    .then((data) => {
      const meta = data.meta.pixelfx;
      entry.frames = Math.min(meta.frames, def.maxFrames);
      entry.cols = meta.columns;
      entry.fw = meta.frameSize[0];
      entry.fh = meta.frameSize[1];
      entry.fps = meta.fps || 30;
      entry.pivot = [meta.pivot[0] / entry.fw, 1 - meta.pivot[1] / entry.fh];
      entry.texture = new THREE.TextureLoader().load(`./assets/fx/${def.file}.png`, () => { entry.ready = true; });
      entry.texture.colorSpace = THREE.SRGBColorSpace;
      entry.texture.magFilter = THREE.NearestFilter;
    })
    .catch(() => {});
  return entry;
}
Object.keys(SHEET_FX).forEach(loadSheetFx);

function spawnSheetEffect(kind, x, y, scale = 1) {
  const entry = loadSheetFx(kind);
  if (!entry.ready || !entry.texture) return;
  const rows = Math.ceil(entry.frames / entry.cols);
  const tex = entry.texture.clone();
  tex.needsUpdate = true;
  tex.repeat.set(1 / entry.cols, 1 / rows);
  tex.offset.set(0, 1 - 1 / rows);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  const h = entry.def.height * scale;
  sprite.scale.set(h * (entry.fw / entry.fh), h, 1);
  sprite.center.set(entry.pivot[0], entry.pivot[1]);
  sprite.position.set(x, y, 0.55);
  scene.add(sprite);
  effects.push({ sheet: true, sprite, tex, entry, rows, t: 0, duration: entry.frames / (entry.fps * entry.def.speed) });
}

function makeInput() {
  return { held: Object.create(null), queued: new Set() };
}
const inputs = { p1: makeInput(), p2: makeInput() };
function pressAction(player, action, down) {
  const input = inputs[player];
  if (!input) return;
  input.held[action] = down;
  if (down) input.queued.add(action);
}
function bindKeyboard() {
  const map = {
    KeyA: ['p1', 'left'], KeyD: ['p1', 'right'], KeyW: ['p1', 'jump'],
    KeyF: ['p1', 'punch'], KeyG: ['p1', 'kick'], KeyS: ['p1', 'guard'], KeyH: ['p1', 'special'],
    ArrowLeft: ['p2', 'left'], ArrowRight: ['p2', 'right'], ArrowUp: ['p2', 'jump'], ArrowDown: ['p2', 'guard'],
    Numpad1: ['p2', 'punch'], Numpad2: ['p2', 'kick'], Numpad3: ['p2', 'special'], Numpad0: ['p2', 'guard'],
  };
  window.addEventListener('keydown', (event) => {
    const binding = map[event.code];
    if (!binding) return;
    event.preventDefault();
    const [player, action] = binding;
    if (!event.repeat) inputs[player].queued.add(action);
    inputs[player].held[action] = true;
  });
  window.addEventListener('keyup', (event) => {
    const binding = map[event.code];
    if (!binding) return;
    event.preventDefault();
    const [player, action] = binding;
    inputs[player].held[action] = false;
  });
  window.addEventListener('blur', () => {
    for (const input of Object.values(inputs)) {
      input.held = Object.create(null);
      input.queued.clear();
    }
  });
}
bindKeyboard();

document.querySelectorAll('.touch-btn').forEach((button) => {
  const { player, action } = button.dataset;
  const down = (event) => {
    event.preventDefault();
    button.classList.add('pressed');
    pressAction(player, action, true);
  };
  const up = (event) => {
    event.preventDefault();
    button.classList.remove('pressed');
    pressAction(player, action, false);
  };
  button.addEventListener('pointerdown', down);
  button.addEventListener('pointerup', up);
  button.addEventListener('pointercancel', up);
  button.addEventListener('pointerleave', up);
});
if (window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch-on');
document.querySelector('#touch-toggle').addEventListener('click', () => document.body.classList.toggle('touch-on'));

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./vendor/three/addons/libs/draco/gltf/');
const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

class Fighter {
  constructor(config) {
    this.id = config.id;
    this.charId = config.charId;
    this.displayName = ROSTER[config.charId].zh;
    this.accent = ROSTER[config.charId].accent;
    this.accentCss = ROSTER[config.charId].css;
    this.input = inputs[config.id];
    this.root = new THREE.Group();
    this.model = null;
    this.mixer = null;
    this.actions = Object.create(null);
    this.currentAction = null;
    this.currentClip = '';
    this.x = config.startX;
    this.y = 0;
    this.facing = config.facing;
    this.hp = 100;
    this.energy = 0;
    this.wins = 0;
    this.state = 'idle';
    this.stateT = 0;
    this.stateDuration = 0;
    this.attack = null;
    this.attackType = '';
    this.hasHit = false;
    this.jumpDuration = 0.76;
    this.opponent = null;
    scene.add(this.root);
  }

  async load(url) {
    const gltf = await gltfLoader.loadAsync(url);
    this.model = gltf.scene;
    this.root.add(this.model);
    this.model.traverse((child) => {
      if (child.isMesh || child.isSkinnedMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) this.actions[clip.name] = this.mixer.clipAction(clip);

    // Normalize from the *skinned* bounding box: Box3.setFromObject uses the
    // raw geometry box, which for these rigs sits far from where the bones
    // actually render the body. SkinnedMesh.computeBoundingBox accounts for
    // the bone transforms, so measure with it, scale, then re-measure and
    // shift the model so its feet rest on y=0 and its center is at x/z=0.
    const measure = () => {
      const b = new THREE.Box3();
      this.model.updateMatrixWorld(true);
      this.model.traverse((child) => {
        if (child.isSkinnedMesh) {
          child.computeBoundingBox();
          if (child.boundingBox) b.union(child.boundingBox.clone().applyMatrix4(child.matrixWorld));
        }
      });
      return b;
    };
    const size = new THREE.Vector3();
    measure().getSize(size);
    const scale = 1.78 / Math.max(size.y, 0.001);
    this.model.scale.multiplyScalar(scale);
    const grounded = measure();
    const groundedCenter = new THREE.Vector3();
    grounded.getCenter(groundedCenter);
    this.model.position.x -= groundedCenter.x;
    this.model.position.z -= groundedCenter.z;
    this.model.position.y -= grounded.min.y;
    this.resetToStart();
    this.play('idle', { loop: 'repeat', fade: 0 });
  }

  unloadModel() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.actions = Object.create(null);
    this.currentAction = null;
    this.currentClip = '';
    if (this.model) {
      this.root.remove(this.model);
      this.model.traverse((child) => {
        if (child.isMesh || child.isSkinnedMesh) {
          child.geometry?.dispose();
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of materials) {
            if (!m) continue;
            for (const key of Object.keys(m)) {
              if (m[key]?.isTexture) m[key].dispose();
            }
            m.dispose();
          }
        }
      });
      this.model = null;
    }
  }

  async setCharacter(charId) {
    if (!ROSTER[charId]) throw new Error(`unknown character: ${charId}`);
    if (charId === this.charId && this.model) return;
    this.unloadModel();
    this.charId = charId;
    this.displayName = ROSTER[charId].zh;
    this.accent = ROSTER[charId].accent;
    this.accentCss = ROSTER[charId].css;
    await this.load(ROSTER[charId].file);
  }

  clipDuration(name) {
    return this.actions[name]?.getClip().duration || 0.8;
  }

  play(name, options = {}) {
    const next = this.actions[name];
    if (!next) return;
    const loop = options.loop || 'repeat';
    if (this.currentAction === next && loop === 'repeat' && next.isRunning()) {
      next.timeScale = options.timeScale || 1;
      return;
    }
    if (this.currentAction && this.currentAction !== next) this.currentAction.fadeOut(options.fade ?? 0.1);
    next.enabled = true;
    next.reset();
    next.setLoop(loop === 'once' ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = loop === 'once';
    next.timeScale = options.timeScale || 1;
    if (options.startAt !== undefined) next.time = options.startAt;
    next.fadeIn(options.fade ?? 0.1);
    next.play();
    this.currentAction = next;
    this.currentClip = name;
  }

  resetToStart() {
    this.hp = 100;
    this.energy = 0;
    this.x = this.id === 'p1' ? -1.55 : 1.55;
    this.y = 0;
    this.facing = this.id === 'p1' ? 1 : -1;
    this.state = 'idle';
    this.stateT = 0;
    this.stateDuration = 0;
    this.attack = null;
    this.attackType = '';
    this.hasHit = false;
    this.input.queued.clear();
    this.syncTransform();
    if (this.actions.idle) this.play('idle', { loop: 'repeat', fade: 0.05 });
  }

  syncTransform() {
    this.root.position.set(this.x, this.y, 0);
    this.root.rotation.y = this.facing > 0 ? Math.PI / 2 : -Math.PI / 2;
  }

  get free() {
    return ['idle', 'walk', 'guard'].includes(this.state);
  }
  get busy() {
    return !this.free;
  }
  consume(action) {
    if (!this.input.queued.has(action)) return false;
    this.input.queued.delete(action);
    return true;
  }

  startAttack(type) {
    const def = ATTACKS[type];
    if (!def || !this.free || game.phase !== 'fight') return false;
    if (def.cost && this.energy < def.cost) return false;
    if (def.cost) {
      this.energy = 0;
      flash.style.background = this.accentCss;
      flash.style.opacity = '0.28';
      window.setTimeout(() => { flash.style.opacity = '0'; }, 90);
      spawnHitEffect(this.x + this.facing * 0.72, 1.12, this.accent, 1.65, '必殺！');
      spawnSheetEffect('circle', this.x, 0.02, 1);
    }
    this.state = 'attack';
    this.stateT = 0;
    this.attack = def;
    this.attackType = type;
    this.hasHit = false;
    this.stateDuration = this.clipDuration(def.clip) / def.timeScale;
    this.play(def.clip, { loop: 'once', timeScale: def.timeScale, fade: 0.05 });
    return true;
  }

  startJump() {
    if (!this.free || game.phase !== 'fight') return;
    this.state = 'jump';
    this.stateT = 0;
    this.stateDuration = this.jumpDuration;
    const timeScale = this.clipDuration('Jump') / this.jumpDuration;
    this.play('Jump', { loop: 'once', timeScale, fade: 0.05 });
  }

  startHit(attacker, def, blocked) {
    const rawDamage = def.damage;
    const damage = blocked ? Math.max(1, Math.round(rawDamage * 0.1)) : rawDamage;
    this.hp = Math.max(0, this.hp - damage);
    this.energy = Math.min(100, this.energy + (blocked ? 5 : def.energyOnTaken));
    attacker.energy = Math.min(100, attacker.energy + (blocked ? Math.round(def.energyOnHit / 2) : def.energyOnHit));
    const impactX = (this.x + attacker.x) / 2;
    spawnHitEffect(impactX, 1.08 + this.y, blocked ? 0xd8d2bd : this.accent, blocked ? 0.75 : (def.heavy ? 1.2 : 0.9), blocked ? '格擋' : (def.heavy ? '重擊！' : '命中'));
    if (!blocked) {
      if (def === ATTACKS.special) spawnSheetEffect('boom', impactX, 0.35 + this.y, 1.15);
      else if (def.heavy) spawnSheetEffect('crit', impactX, 1.08 + this.y, 1);
      else spawnSheetEffect('spark', impactX, 1.08 + this.y, 1);
    }
    this.x += attacker.facing * def.knockback * (blocked ? 0.35 : 1);
    this.x = THREE.MathUtils.clamp(this.x, ARENA.minX, ARENA.maxX);

    if (this.hp <= 0) {
      spawnSheetEffect('pow', impactX, 1.3 + this.y, 1.3);
      this.startDown(true);
      game.finishRound(attacker, 'K.O.');
      return;
    }
    if (blocked) return;
    if (def.heavy) {
      this.startDown(false);
    } else {
      this.state = 'hit';
      this.stateT = 0;
      this.stateDuration = Math.min(0.58, this.clipDuration('Hit') / 1.25);
      this.play('Hit', { loop: 'once', timeScale: 1.25, fade: 0.03 });
    }
  }

  startDown(final) {
    this.state = final ? 'ko' : 'down';
    this.stateT = 0;
    this.y = 0;
    this.stateDuration = Math.min(1.25, this.clipDuration('Down') / 1.45);
    this.play('Down', { loop: 'once', timeScale: 1.45, fade: 0.04 });
  }

  startGetup() {
    this.state = 'getup';
    this.stateT = 0;
    this.stateDuration = 0.52;
    const duration = this.clipDuration('Down');
    this.play('Down', { loop: 'once', timeScale: -duration / this.stateDuration, startAt: duration, fade: 0.02 });
  }

  startWin() {
    this.state = 'win';
    this.stateT = 0;
    this.stateDuration = this.clipDuration('Win');
    this.play('Win', { loop: 'once', timeScale: 1, fade: 0.08 });
  }

  tryQueuedActions() {
    if (this.consume('special')) this.startAttack('special');
    else if (this.consume('kick')) this.startAttack('kick');
    else if (this.consume('punch')) this.startAttack('punch');
    else if (this.consume('jump')) this.startJump();
  }

  update(dt) {
    this.stateT += dt;
    if (!this.opponent) return;

    if (game.phase === 'fight') this.tryQueuedActions();

    if (this.state === 'attack' && this.attack) {
      const progress = this.stateDuration ? this.stateT / this.stateDuration : 1;
      const [start, end] = this.attack.active;
      if (!this.hasHit && progress >= start && progress <= end) {
        const distance = Math.abs(this.opponent.x - this.x);
        const verticalGap = Math.abs(this.opponent.y - this.y);
        const targetVulnerable = !['down', 'getup', 'ko', 'win'].includes(this.opponent.state);
        if (targetVulnerable && distance <= this.attack.range && verticalGap < 0.72) {
          this.hasHit = true;
          const blocked = this.opponent.state === 'guard' && this.opponent.y === 0;
          this.opponent.startHit(this, this.attack, blocked);
        }
      }
      if (this.stateT >= this.stateDuration) {
        this.state = 'idle';
        this.attack = null;
        this.play('idle', { loop: 'repeat', fade: 0.08 });
      }
    } else if (this.state === 'hit') {
      if (this.stateT >= this.stateDuration) {
        this.state = 'idle';
        this.play('idle', { loop: 'repeat', fade: 0.08 });
      }
    } else if (this.state === 'down') {
      if (this.stateT >= this.stateDuration) this.startGetup();
    } else if (this.state === 'getup') {
      if (this.stateT >= this.stateDuration) {
        this.state = 'idle';
        this.play('idle', { loop: 'repeat', fade: 0.06 });
      }
    } else if (this.state === 'jump') {
      const progress = Math.min(1, this.stateT / this.stateDuration);
      this.y = Math.sin(progress * Math.PI) * 0.82;
      const move = (this.input.held.right ? 1 : 0) - (this.input.held.left ? 1 : 0);
      if (move) this.x += move * 2.05 * dt;
      if (progress >= 1) {
        this.y = 0;
        this.state = 'idle';
        this.play('idle', { loop: 'repeat', fade: 0.06 });
      }
    } else if (this.free && game.phase === 'fight') {
      if (this.input.held.guard) {
        if (this.state !== 'guard') {
          this.state = 'guard';
          this.play('Guard', { loop: 'repeat', timeScale: 1.05, fade: 0.05 });
        }
      } else {
        const move = (this.input.held.right ? 1 : 0) - (this.input.held.left ? 1 : 0);
        if (move) {
          this.state = 'walk';
          this.x += move * 2.2 * dt;
          this.play('walk', { loop: 'repeat', timeScale: 1.45, fade: 0.06 });
        } else if (this.state !== 'idle') {
          this.state = 'idle';
          this.play('idle', { loop: 'repeat', fade: 0.06 });
        }
      }
    }

    this.x = THREE.MathUtils.clamp(this.x, ARENA.minX, ARENA.maxX);
    if (this.state !== 'jump') this.y = 0;
    this.syncTransform();
    if (this.mixer) this.mixer.update(dt);
  }
}

const fighters = {
  p1: new Fighter({ id: 'p1', charId: 'vampire', startX: -1.55, facing: 1 }),
  p2: new Fighter({ id: 'p2', charId: 'hacker', startX: 1.55, facing: -1 }),
};
fighters.p1.opponent = fighters.p2;
fighters.p2.opponent = fighters.p1;

const game = {
  loaded: false,
  phase: 'loading',
  round: 1,
  timer: ROUND_TIME,
  introT: 0,
  roundEndT: 0,
  roundWinner: null,
  matchWinner: null,
  aiMode: true,
  selection: { p1: 'vampire', p2: 'random' },
  announcementT: 0,
  finishRound(winner, reason) {
    if (this.phase !== 'fight') return;
    this.phase = 'roundEnd';
    this.roundEndT = 0;
    this.roundWinner = winner;
    this.matchWinner = null;
    if (winner) winner.wins += 1;
    showAnnouncement(reason);
    updateHud();
  },
};

function showAnnouncement(text, duration = 900) {
  announcement.textContent = text;
  announcement.classList.add('show');
  window.clearTimeout(showAnnouncement._timer);
  showAnnouncement._timer = window.setTimeout(() => announcement.classList.remove('show'), duration);
}

function setMode(aiMode) {
  game.aiMode = aiMode;
  document.querySelector('#mode-ai').classList.toggle('active', aiMode);
  document.querySelector('#mode-2p').classList.toggle('active', !aiMode);
  inputs.p2.queued.clear();
  inputs.p2.held = Object.create(null);
  if (aiMode) {
    if (game.selection.p2 !== 'random') game.selection.p2 = 'random';
  } else if (game.selection.p2 === 'random') {
    game.selection.p2 = ROSTER_IDS.find((id) => id !== game.selection.p1) || 'hacker';
  }
  renderSelection();
}
document.querySelector('#mode-ai').addEventListener('click', () => setMode(true));
document.querySelector('#mode-2p').addEventListener('click', () => setMode(false));

// --- Character select -------------------------------------------------
function buildSelectCards() {
  for (const side of ['p1', 'p2']) {
    const grid = document.querySelector(`#${side}-cards`);
    grid.innerHTML = '';
    if (side === 'p2') {
      const randomCard = document.createElement('button');
      randomCard.type = 'button';
      randomCard.className = 'char-card random-card';
      randomCard.dataset.side = 'p2';
      randomCard.dataset.char = 'random';
      randomCard.innerHTML = '<span class="chip chip-random"></span><span class="char-row"><span class="char-face char-face-random">?</span><span class="char-names"><span class="char-zh">隨機</span><span class="char-en">RANDOM</span></span></span>';
      randomCard.addEventListener('click', () => applyPick('p2', 'random'));
      grid.appendChild(randomCard);
    }
    for (const id of ROSTER_IDS) {
      const def = ROSTER[id];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'char-card';
      card.dataset.side = side;
      card.dataset.char = id;
      card.innerHTML = `<span class="chip" style="background:${def.css}"></span><span class="char-row"><img class="char-face" src="./assets/portraits/${id}.webp" alt="${def.zh}立繪" loading="lazy"><span class="char-names"><span class="char-zh">${def.zh}</span><span class="char-en">${def.en}</span></span></span>`;
      card.addEventListener('click', () => applyPick(side, id));
      grid.appendChild(card);
    }
  }
}

function renderSelection() {
  for (const side of ['p1', 'p2']) {
    const picked = game.selection[side];
    document.querySelectorAll(`.char-card[data-side="${side}"]`).forEach((card) => {
      const isPicked = card.dataset.char === picked;
      card.classList.toggle('selected', isPicked);
      const locked = side === 'p2' && game.aiMode && card.dataset.char !== 'random';
      card.disabled = locked;
      card.classList.toggle('locked', locked);
    });
    const label = document.querySelector(`#${side}-pick-name`);
    if (picked === 'random') label.textContent = '隨機 RANDOM';
    else if (ROSTER[picked]) label.textContent = `${ROSTER[picked].zh} ${ROSTER[picked].en}`;
  }
}

function applyPick(side, charId) {
  if (side === 'p2' && game.aiMode && charId !== 'random') return;
  game.selection[side] = charId;
  renderSelection();
}

function applyFighterPanels() {
  for (const side of ['p1', 'p2']) {
    const fighter = fighters[side];
    const def = ROSTER[fighter.charId];
    const nameEl = document.querySelector(`#${side}-name`);
    nameEl.innerHTML = side === 'p1'
      ? `${def.zh} <small>${def.en}</small>`
      : `<small>${def.en}</small> ${def.zh}`;
    document.querySelector(`#${side}-panel`).setAttribute('aria-label', `${def.zh}狀態`);
    document.querySelector(`#${side}-hp`).style.background = def.css;
  }
}

function resolveAiPick() {
  if (game.selection.p2 !== 'random') return;
  const pool = ROSTER_IDS.filter((id) => id !== game.selection.p1);
  game.selection.p2 = pool[Math.floor(Math.random() * pool.length)];
}

function resetRound() {
  fighters.p1.resetToStart();
  fighters.p2.resetToStart();
  game.timer = ROUND_TIME;
  game.introT = 0;
  game.roundEndT = 0;
  game.roundWinner = null;
  game.phase = 'intro';
  showAnnouncement(`ROUND ${game.round}`, 850);
  updateHud();
}
let matchStarting = false;
async function startMatch() {
  if (!game.loaded || matchStarting) return;
  matchStarting = true;
  startButton.disabled = true;
  try {
    if (game.aiMode) resolveAiPick();
    renderSelection();
    for (const side of ['p1', 'p2']) {
      const target = game.selection[side];
      if (fighters[side].charId !== target) {
        loadingStatus.textContent = `正在載入${ROSTER[target].zh}…`;
        await fighters[side].setCharacter(target);
      }
    }
    applyFighterPanels();
    fighters.p1.wins = 0;
    fighters.p2.wins = 0;
    game.round = 1;
    game.matchWinner = null;
    resultPanel.hidden = true;
    startPanel.hidden = true;
    resetRound();
  } catch (error) {
    console.error(error);
    loadingStatus.textContent = `載入失敗：${error.message || error}`;
  } finally {
    matchStarting = false;
    startButton.disabled = false;
  }
}
startButton.addEventListener('click', startMatch);
document.querySelector('#rematch-button').addEventListener('click', startMatch);

function backToSelect() {
  if (!game.loaded) return;
  fighters.p1.wins = 0;
  fighters.p2.wins = 0;
  game.round = 1;
  game.matchWinner = null;
  game.roundWinner = null;
  fighters.p1.resetToStart();
  fighters.p2.resetToStart();
  if (game.aiMode) game.selection.p2 = 'random';
  renderSelection();
  applyFighterPanels();
  updateHud();
  resultPanel.hidden = true;
  startPanel.hidden = false;
  game.phase = 'select';
}
document.querySelector('#select-button').addEventListener('click', backToSelect);

function updateHud() {
  const p1 = fighters.p1;
  const p2 = fighters.p2;
  document.querySelector('#p1-hp').style.width = `${p1.hp}%`;
  document.querySelector('#p2-hp').style.width = `${p2.hp}%`;
  document.querySelector('#p1-hp-text').textContent = Math.ceil(p1.hp);
  document.querySelector('#p2-hp-text').textContent = Math.ceil(p2.hp);
  document.querySelector('#p1-energy').style.width = `${p1.energy}%`;
  document.querySelector('#p2-energy').style.width = `${p2.energy}%`;
  document.querySelector('#timer').textContent = Math.max(0, Math.ceil(game.timer));
  document.querySelector('#round-label').textContent = `ROUND ${game.round}`;
  document.querySelectorAll('#p1-pips .pip').forEach((pip, i) => pip.classList.toggle('won', i < p1.wins));
  document.querySelectorAll('#p2-pips .pip').forEach((pip, i) => pip.classList.toggle('won', i < p2.wins));
}

const ai = { decisionT: 0, moveDir: 0, moveT: 0, guardT: 0 };
function updateAI(dt) {
  const bot = fighters.p2;
  const human = fighters.p1;
  const input = inputs.p2;
  input.held.left = false;
  input.held.right = false;
  input.held.guard = false;
  if (!game.aiMode || game.phase !== 'fight' || !bot.free) return;

  ai.decisionT -= dt;
  ai.moveT -= dt;
  ai.guardT -= dt;
  const distance = Math.abs(human.x - bot.x);
  const toward = human.x < bot.x ? 'left' : 'right';
  const away = human.x < bot.x ? 'right' : 'left';
  const lowHp = bot.hp <= 35;
  const aggression = lowHp ? 0.22 : 0.1;

  if (ai.guardT > 0) input.held.guard = true;
  if (ai.moveT > 0) input.held[ai.moveDir] = true;
  else if (distance > 1.18) input.held[toward] = true;

  if (ai.decisionT > 0) return;
  ai.decisionT = (lowHp ? 0.17 : 0.25) + Math.random() * 0.16;

  if (human.state === 'attack' && distance < 2.05 && Math.random() < 0.52) {
    ai.guardT = 0.34 + Math.random() * 0.18;
    input.held.guard = true;
    return;
  }
  if (bot.energy >= 100 && distance <= 1.72) {
    input.queued.add('special');
    return;
  }
  if (distance > 1.24) {
    ai.moveDir = toward;
    ai.moveT = 0.28 + Math.random() * 0.25;
    if (Math.random() < 0.08) input.queued.add('jump');
    return;
  }
  if (distance < 0.82 && Math.random() < 0.3) {
    ai.moveDir = away;
    ai.moveT = 0.22;
    return;
  }
  const roll = Math.random();
  const punchChance = 0.52 + aggression;
  if (roll < punchChance) input.queued.add('punch');
  else if (roll < punchChance + 0.28) input.queued.add('kick');
  else if (roll < punchChance + 0.36) input.queued.add('jump');
  else {
    ai.guardT = 0.3;
    input.held.guard = true;
  }
}

function enforceSpacing() {
  const p1 = fighters.p1;
  const p2 = fighters.p2;
  const delta = p2.x - p1.x;
  if (Math.abs(delta) < ARENA.minGap) {
    const push = (ARENA.minGap - Math.abs(delta)) / 2;
    const direction = delta >= 0 ? 1 : -1;
    p1.x -= direction * push;
    p2.x += direction * push;
    p1.x = THREE.MathUtils.clamp(p1.x, ARENA.minX, ARENA.maxX);
    p2.x = THREE.MathUtils.clamp(p2.x, ARENA.minX, ARENA.maxX);
  }
  if (game.phase === 'fight' || game.phase === 'intro') {
    p1.facing = p2.x >= p1.x ? 1 : -1;
    p2.facing = p1.x >= p2.x ? 1 : -1;
  }
}

function updateGame(dt) {
  if (game.phase === 'intro') {
    game.introT += dt;
    if (game.introT >= 1.05) {
      game.phase = 'fight';
      showAnnouncement('FIGHT!', 620);
    }
  } else if (game.phase === 'fight') {
    game.timer -= dt;
    if (game.timer <= 0) {
      game.timer = 0;
      const winner = fighters.p1.hp === fighters.p2.hp ? null : (fighters.p1.hp > fighters.p2.hp ? fighters.p1 : fighters.p2);
      game.finishRound(winner, winner ? 'TIME UP' : 'DRAW');
    }
  } else if (game.phase === 'roundEnd') {
    game.roundEndT += dt;
    if (game.roundWinner && game.roundEndT > 0.55 && game.roundWinner.state !== 'win' && game.roundWinner.hp > 0) {
      game.roundWinner.startWin();
    }
    if (game.roundEndT >= 2.35) {
      if (game.roundWinner && game.roundWinner.wins >= WINS_NEEDED) {
        game.phase = 'matchEnd';
        game.matchWinner = game.roundWinner;
        resultPanel.style.borderColor = ROSTER[game.matchWinner.charId].css;
        winnerTitle.style.color = ROSTER[game.matchWinner.charId].css;
        winnerTitle.textContent = `${game.matchWinner.displayName}獲勝`;
        winnerDetail.textContent = `以 ${fighters.p1.wins} : ${fighters.p2.wins} 拿下三戰兩勝。`;
        resultPanel.hidden = false;
      } else {
        game.round += 1;
        resetRound();
      }
    }
  }
  updateHud();
}

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  ferrisWheel.rotation.z += dt * 0.07;
  updateAI(dt);
  fighters.p1.update(dt);
  fighters.p2.update(dt);
  enforceSpacing();
  fighters.p1.syncTransform();
  fighters.p2.syncTransform();
  updateGame(dt);
  updateEffects(dt);
  const midpoint = (fighters.p1.x + fighters.p2.x) / 2;
  camera.position.x += ((midpoint * 0.16) - camera.position.x) * 0.06;
  camera.lookAt(midpoint * 0.22, 1.02, 0);
  renderer.render(scene, camera);
}
animate();

async function loadFighters() {
  try {
    buildSelectCards();
    renderSelection();
    loadingStatus.textContent = '正在載入吸血鬼…';
    await fighters.p1.load(ROSTER.vampire.file);
    loadingStatus.textContent = '正在載入黑客…';
    await fighters.p2.load(ROSTER.hacker.file);
    game.loaded = true;
    game.phase = 'select';
    loadingStatus.textContent = '選好角色後按「開始對戰」。';
    startButton.disabled = false;
    applyFighterPanels();
    updateHud();
  } catch (error) {
    console.error(error);
    game.phase = 'loadError';
    loadingStatus.textContent = `載入失敗：${error.message || error}`;
    window.__fightGameLoadError = String(error?.stack || error);
  }
}
loadFighters();

function snapshot() {
  const f = (fighter) => ({
    char: fighter.charId,
    hp: fighter.hp, energy: Math.round(fighter.energy), wins: fighter.wins,
    state: fighter.state, x: Number(fighter.x.toFixed(3)), y: Number(fighter.y.toFixed(3)),
    clip: fighter.currentClip,
  });
  return {
    loaded: game.loaded,
    phase: game.phase,
    round: game.round,
    timer: Number(game.timer.toFixed(2)),
    aiMode: game.aiMode,
    selection: { ...game.selection },
    winner: game.matchWinner?.id || game.roundWinner?.id || null,
    p1: f(fighters.p1),
    p2: f(fighters.p2),
  };
}

// Test hooks are intentionally explicit so the headless verifier can drive a
// complete match through the same state machine and keyboard action queue.
window.__fightGame = {
  snapshot,
  startMatch,
  backToSelect,
  setMode,
  fighters,
  test: {
    select(p1Char, p2Char) {
      if (p1Char) game.selection.p1 = p1Char;
      if (p2Char) game.selection.p2 = p2Char;
      renderSelection();
    },
    setHp(id, value) { fighters[id].hp = THREE.MathUtils.clamp(value, 0, 100); updateHud(); },
    setEnergy(id, value) { fighters[id].energy = THREE.MathUtils.clamp(value, 0, 100); updateHud(); },
    setPosition(id, x) { fighters[id].x = THREE.MathUtils.clamp(x, ARENA.minX, ARENA.maxX); fighters[id].syncTransform(); },
    queue(id, action) { inputs[id].queued.add(action); },
    hold(id, action, down) { inputs[id].held[action] = down; },
  },
};
