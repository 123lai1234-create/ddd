/* =========================================================================
   GEARBOX mechanism: two-stage spur-gear reducer, 9:1, for a drone gimbal
   drive module. One driver variable: the input shaft angle.
   Stage 1: 12T pinion -> 36T gear (3:1). Stage 2: 14T pinion -> 42T gear
   (3:1), the 14T sharing the intermediate shaft with the 36T.
   Total 9:1, output turns the same way as the input (two external meshes).
   Control story: a self-designed dev board (MCU + motor driver + encoder
   interface). PWM generation and encoder counting sit in the board's
   Verilog chip logic; the firmware sets duty, direction and target speed.
   ========================================================================= */
import { HUES, D2R, mod } from '../kit.js';

// ---------- gear data (module is constant, pitch radius ~ teeth) ----------
const Z1 = 12, Z2 = 36, Z3 = 14, Z4 = 42;      // tooth counts
const TOOTHH = 0.06;                            // gearGeometry tooth depth
const pitch = (z) => 0.025 * z;                 // pitch radius: 0.30/0.90/0.35/1.05
const tipR = (z) => pitch(z) + TOOTHH / 2;      // gearGeometry r = tip radius
const RATIO = (Z2 / Z1) * (Z4 / Z3);            // 9

// ---------- shaft centres in the (y, z) plane; shafts run along x ----------
const C_INT = { y: 0, z: 0 };
const U = (() => { const v = { y: 0.474, z: 0.880 }; const n = Math.hypot(v.y, v.z); return { y: v.y / n, z: v.z / n }; })();
const C_IN = { y: C_INT.y + (pitch(Z1) + pitch(Z2)) * U.y, z: C_INT.z + (pitch(Z1) + pitch(Z2)) * U.z };
const C_OUT = { y: C_INT.y - (pitch(Z3) + pitch(Z4)) * U.y, z: C_INT.z - (pitch(Z3) + pitch(Z4)) * U.z };

// ---------- meshing phase ----------
// kit.gearGeometry: tooth tips sit at shape angle a in [0, pi/(2T)) of each
// pitch period, and after its rotateY the shape angle a lands at world
// (y,z) angle beta = a - pi/2. So at rotation.x = 0 a gear's tooth-tip
// centres are at beta = c(T) + n * 2pi/T, c(T) = pi/(4T) - pi/2.
// External mesh on the line of centres (direction lam, A -> B) stays meshed
// for all time iff  zA*(gA + cA - lam) + zB*(gB + cB + pi/zB - lam - pi) = 0.
// The K constants below are that condition solved at the reference angle.
const cT = (T) => Math.PI / (4 * T) - Math.PI / 2;
const LAM12 = Math.atan2(C_INT.z - C_IN.z, C_INT.y - C_IN.y);   // input -> intermediate
const LAM34 = Math.atan2(C_OUT.z - C_INT.z, C_OUT.y - C_INT.y); // intermediate -> output
const K2 = LAM12 + Math.PI - cT(Z2) - Math.PI / Z2 - (Z1 / Z2) * (cT(Z1) - LAM12);
const K4 = LAM34 + Math.PI - cT(Z4) - Math.PI / Z4 - (Z3 / Z4) * (cT(Z3) - LAM34);
// spin angles (radians) as closed-form functions of the input angle a (rad)
const gIn = (a) => a;
const gMid = (a) => -(Z1 / Z2) * a + K2;
const gOut = (a) => -(Z3 / Z4) * gMid(a) + K4;                  // = a/9 + const

// ---------- firmware / dev-board design values (stated, not measured) ----------
const MAXRPM = 3000;      // input speed at 100% PWM duty (linear model)
const PPR = 12;            // encoder pulses per input-shaft revolution
const DEG_PER_PULSE_OUT = 360 / (PPR * RATIO);   // 3.33 deg of output per pulse

export default {
  id: 'gearbox',
  meta: {
    pageTitle: '無人機雲台驅動模組｜9:1 減速齒輪組互動示意',
    fig: 'Fig. 02',
    caption: '無人機雲台驅動模組 · 兩段直齒輪減速 9:1 · 自製開發板控制 · 互動示意',
    title: '讓雲台穩住畫面的 <em>9:1 減速齒輪組</em>',
    lede: '本頁是「Verilog 晶片設計 → 開發板設計 → 機構設計 → 無人機」一條龍的機構加控制層。控制跑在自製開發板上：韌體讀 IMU、算 PID、定目標轉速；PWM 產生與編碼器計數由板上 Verilog 邏輯即時處理。動力經兩段齒輪減速 9:1，換成九倍扭矩慢推雲台軸，機身晃動時穩住鏡頭。本頁為互動示意，數值皆設計值非實測；RTL 波形與整機頁之後另頁補。',
    titleBlock: { title: '雲台驅動模組 · 兩段減速齒輪組', dwg: 'GMB-9X1-001' },
    alt: '無人機雲台 9:1 減速齒輪組互動 3D 示意',
    layout: 'sheet',
  },
  cycle: 360,
  start: 20,
  phases: [
    { name: '輸入段嚙合', nick: '輸入', list: '輸入段', short: 'INPUT', key: '主動齒輪帶大齒輪', color: HUES.blue,
      text: '開發板送出 PWM 驅動直流馬達，12 齒主動齒輪咬住中間軸的 36 齒大齒輪，齒數比 3:1。轉速先降到三分之一，扭矩放大為三倍（理想值）。' },
    { name: '中間軸傳遞', nick: '傳遞', list: '中間軸', short: 'RELAY', key: '同軸接力傳遞', color: HUES.ochre,
      text: '36 齒大齒輪與 14 齒小齒輪鎖在同一根中間軸上，轉速相同，動力在此接力。個頭小的小齒輪把降速後的動力送進最後一段，是兩段式減速做得緊湊的關鍵。' },
    { name: '輸出段嚙合', nick: '輸出', list: '輸出段', short: 'OUTPUT', key: '輸出齒輪推雲台', color: HUES.red,
      text: '14 齒小齒輪再咬住 42 齒輸出齒輪，又減速 3:1，總減速比 9:1。輸出轉速只剩九分之一，扭矩放大九倍（理想值），轉向與輸入相同，慢推雲台相機做精細補償。' },
  ],
  instances: { count: 1, label: '齒輪組', short: 'Gearbox', offset: [0] },
  driver: {
    inputLabel: 'PWM 佔空比',
    inputHint: '開發板韌體設定佔空比，板上 Verilog 邏輯以 20 kHz 產生 PWM 波形驅動馬達。佔空比對轉速採線性示意，實際馬達有死區與壓降。',
    input: 0.35,
    start: 0,
    target: (x) => x * MAXRPM,
    inputFormat: (x) => `${Math.round(x * 100)} % · 目標 ${Math.round(x * MAXRPM)} rpm`,
    inertia: 0.9,
    degPerSec: (rpm) => rpm * 6,
  },
  speeds: [120, 60, 12],
  speed: 60,
  gauge: { max: MAXRPM, red: 2700, minor: 100, major: 500, label: '輸入轉速', unit: 'rpm', value: (s) => s.rate, readout: (v) => Math.round(v) },
  plot: { label: '輸出軸角度 vs 輸入軸角度', x: (phi) => phi / 360, y: (phi) => phi / RATIO, yUnit: '°', xTicks: ['0°', '輸入軸角度', '360°'], yMin: 40 },
  chart: { label: '動力流向 · 輸入軸一圈', note: '三個階段其實同時運轉，這張圖帶你沿著動力走一遍。開發板控制迴路 500 Hz，PWM 20 kHz（設計值）。', markers: [{ at: 120, kind: 'tick' }, { at: 240, kind: 'tick' }] },
  layers: [{ key: 'casing', label: '箱體', on: true }],
  actions: [
    { label: '正轉', run(state) { state.mech.dir = 1; } },
    { label: '反轉', run(state) { state.mech.dir = -1; } },
    { label: '編碼器歸零', run(state) { if (state.mech.va !== undefined) state.mech.zero = state.mech.va; } },
  ],
  view: {
    target: [0, -0.41, -0.46],
    dir: [6, 2.4, 4.2],
    radius: 3.6,
    minDist: 4, maxDist: 30,
    box: [[-1.7, -2.1, -2.6], [1.35, 1.25, 1.7]],
  },
  compactCallouts: [3, 4, 6, 7, 11, 12],

  build(kit, api) {
    const { THREE, part, ghost, M, toon, xCyl, gearGeometry, scene } = kit;
    const root = new THREE.Group();
    scene.add(root);
    const state = api.state;
    state.mech.dir = 1;

    const redMat = toon('#e5482f');
    const gearMats = [toon('#c3ccd8'), toon('#b7c5d8'), toon('#c3ccd8'), toon('#aebdd2')];
    const gearBase = gearMats.map((m) => m.color.clone());
    const hueCols = [new THREE.Color(HUES.blue), new THREE.Color(HUES.ochre), new THREE.Color(HUES.red)];
    const stageGears = [[0, 1], [1, 2], [2, 3]];   // which gear materials each phase lights up

    const shaftGrp = (c) => { const g = new THREE.Group(); g.position.set(0, c.y, c.z); root.add(g); return g; };
    const mark = (r, x) => { const m = part(new THREE.BoxGeometry(0.03, r, 0.055), redMat, { edges: false, outline: false }); m.position.set(x, r / 2, 0); return m; };

    // ----- input shaft: motor shaft, 12T gear, encoder disc -----
    const inG = shaftGrp(C_IN);
    const inShaft = part(xCyl(0.09, 2.3), M.steel); inShaft.position.x = 0.05; inG.add(inShaft);
    const gear1 = part(gearGeometry(tipR(Z1), Z1, 0.34, 0.10, TOOTHH), gearMats[0]);
    gear1.position.x = -0.30; inG.add(gear1);
    inG.add(mark(tipR(Z1) - 0.04, -0.30 + 0.19));
    const encDisc = new THREE.Group(); encDisc.position.x = 1.02; inG.add(encDisc);
    encDisc.add(part(xCyl(0.30, 0.06), M.dark));
    for (let k = 0; k < PPR; k++) {
      const a = (k / PPR) * Math.PI * 2;
      const slot = part(new THREE.BoxGeometry(0.075, 0.11, 0.05), M.rubber, { edges: false, outline: false });
      slot.position.set(0, Math.cos(a) * 0.235, Math.sin(a) * 0.235);
      slot.rotation.x = -a;
      encDisc.add(slot);
    }

    // ----- intermediate shaft: 36T gear + 14T pinion, one shaft -----
    const midG = shaftGrp(C_INT);
    midG.add(part(xCyl(0.09, 1.7), M.steel));
    const gear2 = part(gearGeometry(tipR(Z2), Z2, 0.36, 0.10, TOOTHH), gearMats[1]);
    gear2.position.x = -0.30; midG.add(gear2);
    midG.add(mark(tipR(Z2) - 0.04, -0.30 + 0.20));
    const gear3 = part(gearGeometry(tipR(Z3), Z3, 0.30, 0.10, TOOTHH), gearMats[2]);
    gear3.position.x = 0.30; midG.add(gear3);
    midG.add(mark(tipR(Z3) - 0.04, 0.30 + 0.17));

    // ----- output shaft: 42T gear + gimbal camera -----
    const outG = shaftGrp(C_OUT);
    const outShaft = part(xCyl(0.11, 2.1), M.steel); outShaft.position.x = 0.10; outG.add(outShaft);
    const gear4 = part(gearGeometry(tipR(Z4), Z4, 0.36, 0.12, TOOTHH), gearMats[3]);
    gear4.position.x = 0.30; outG.add(gear4);
    outG.add(mark(tipR(Z4) - 0.04, 0.30 + 0.20));
    const camArm = part(new THREE.BoxGeometry(0.09, 0.46, 0.09), M.dark);
    camArm.position.set(1.02, 0.23, 0); outG.add(camArm);
    const camBody = new THREE.Group(); camBody.position.set(1.02, 0.56, 0); outG.add(camBody);
    camBody.add(part(new THREE.BoxGeometry(0.17, 0.27, 0.32), M.alloy));
    const lens = part(new THREE.CylinderGeometry(0.075, 0.085, 0.12, 24), M.dark);
    lens.position.y = 0.19; camBody.add(lens);

    // ----- static: motor, encoder sensor, bearings, housing, base -----
    const motor = new THREE.Group(); motor.position.set(0, C_IN.y, C_IN.z); root.add(motor);
    const mBody = part(xCyl(0.34, 0.55), M.dark); mBody.position.x = -1.24; motor.add(mBody);
    const mCap = part(xCyl(0.22, 0.12), M.rubber); mCap.position.x = -1.57; motor.add(mCap);
    const mRing = part(xCyl(0.36, 0.06), M.steel); mRing.position.x = -0.95; motor.add(mRing);
    const mBox = part(new THREE.BoxGeometry(0.22, 0.13, 0.26), M.rubber); mBox.position.set(-1.24, 0.38, 0); motor.add(mBox);

    const sensor = part(new THREE.BoxGeometry(0.11, 0.13, 0.17), M.dark);
    sensor.position.set(1.02, C_IN.y + 0.335, C_IN.z); root.add(sensor);
    const led = part(new THREE.BoxGeometry(0.05, 0.05, 0.05), redMat, { edges: false, outline: false });
    led.position.set(1.02, C_IN.y + 0.27, C_IN.z + 0.10); root.add(led);

    for (const c of [C_IN, C_INT, C_OUT]) {
      for (const bx of [-0.64, 0.64]) {
        const b = part(xCyl(c === C_OUT ? 0.19 : 0.17, 0.09), M.dark);
        b.position.set(bx, c.y, c.z); root.add(b);
      }
    }
    const housing = ghost(new THREE.BoxGeometry(1.36, 3.04, 4.06));
    housing.position.set(0, -0.41, -0.46); root.add(housing);
    const base = part(new THREE.BoxGeometry(1.6, 0.08, 4.3), M.alloy);
    base.position.set(0, -2.02, -0.46); root.add(base);

    // pose: everything is a closed-form function of the virtual shaft angle.
    // va accumulates theta deltas times the firmware direction, so reversing
    // direction (or scrubbing back) turns the whole train consistently, and
    // the encoder count is read off va exactly like a real counter would.
    function pose(theta, dt, state) {
      const m = state.mech;
      if (m.va === undefined) { m.va = theta; m.lastTheta = theta; m.zero = theta; m.enc = 0; m.lastPhase = -1; }
      m.va += (m.dir ?? 1) * (theta - m.lastTheta);
      m.lastTheta = theta;
      const a = m.va * D2R;
      inG.rotation.x = gIn(a);
      midG.rotation.x = gMid(a);
      outG.rotation.x = gOut(a);
      m.enc = Math.round((m.va - m.zero) * PPR / 360);
      const ph = api.phaseOf(mod(theta, 360));
      if (ph !== m.lastPhase) {
        m.lastPhase = ph;
        gearMats.forEach((mat, i) => {
          mat.color.copy(gearBase[i]);
          if (stageGears[ph].includes(i)) mat.color.lerp(hueCols[ph], 0.45);
        });
      }
    }

    return {
      root,
      pose,
      setLayer(key, on) { if (key === 'casing') housing.visible = on; },
      callouts: [
        { n: 1, name: '直流馬達', at: (v) => v.set(-1.24, C_IN.y + 0.34, C_IN.z) },
        { n: 2, name: '輸入軸', at: (v) => v.set(-0.80, C_IN.y + 0.09, C_IN.z) },
        { n: 3, name: '主動齒輪 · 12 齒', at: (v) => v.set(-0.30, C_IN.y + tipR(Z1), C_IN.z) },
        { n: 4, name: '從動大齒輪 · 36 齒', at: (v) => v.set(-0.30, C_INT.y + 0.20, C_INT.z + tipR(Z2)) },
        { n: 5, name: '中間軸', at: (v) => v.set(0, C_INT.y + 0.09, C_INT.z) },
        { n: 6, name: '同軸小齒輪 · 14 齒', at: (v) => v.set(0.30, C_INT.y + tipR(Z3), C_INT.z) },
        { n: 7, name: '輸出齒輪 · 42 齒', at: (v) => v.set(0.30, C_OUT.y - 0.72, C_OUT.z - 0.78) },
        { n: 8, name: '輸出軸', at: (v) => v.set(0.82, C_OUT.y + 0.11, C_OUT.z) },
        { n: 9, name: '軸承', at: (v) => v.set(0.64, C_OUT.y + 0.19, C_OUT.z) },
        { n: 10, name: '箱體', at: (v) => v.set(0.68, 1.11, 0.40) },
        { n: 11, name: '編碼器 · 12 PPR', at: (v) => v.set(1.02, C_IN.y + 0.30, C_IN.z) },
        { n: 12, name: '雲台相機', at: (v) => camBody.localToWorld(v.set(0, 0, 0)) },
      ],
      readouts: [
        { label: '輸入轉速', value: ({ s }) => `${Math.round(s.rate * (s.mech.dir ?? 1))} rpm` },
        { label: '輸出轉速', value: ({ s }) => `${(s.rate * (s.mech.dir ?? 1) / RATIO).toFixed(1)} rpm` },
        { label: '輸出扭矩倍率', value: () => ({ text: '×9（理想值）', cls: 'on' }) },
        { label: '編碼器計數 · Verilog 計數器', value: ({ s }) => `${s.mech.enc ?? 0} 脈衝` },
        { label: '輸出軸角度（回授）', value: ({ s }) => `${mod((s.mech.enc ?? 0) * DEG_PER_PULSE_OUT, 360).toFixed(1)}°` },
      ],
    };
  },
};
