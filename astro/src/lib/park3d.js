/**
 * park3d.js — 不說樂園首頁的 three.js 3D 場景
 *
 * 設計取向：紙模型（paper diorama）。所有零件都是紙色 Lambert 材質 + 墨線外框
 * （inverted hull），沒有金屬、沒有環境貼圖，燈光只有一盞會投影的平行光 + 半球光，
 * 讓 3D 場景跟首頁原本的「米色紙 + 墨線」2D 插畫是同一套視覺語言，
 * 而不是常見的塑膠感 PBR 場景。
 *
 * 互動：
 *   - 滑鼠拖曳旋轉、滾輪縮放（OrbitControls；限制俯仰角、不開放平移）
 *   - 點設施 → 導頁；hover → 設施放大 + 標籤抬亮
 *   - 標籤就是原本的 .ride <a>（同一批 DOM 節點搬到舞台上），所以 SEO / Pagefind /
 *     鍵盤操作跟 2D 版一模一樣；WebGL 不可用時整段不啟動，2D 卡片原樣留著。
 *
 * 動畫：摩天輪轉、吊艙保持水平；熱氣球浮動；旋轉木馬轉＋馬上下；雲霄飛車沿軌跑；
 *       鐘塔走真實時間；城堡旗子飄；實驗小屋冒煙。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { parkTod, readPreview, previewEpoch, WX_DEFAULT_CLOUD } from './park-env.js';
import { sunPosition, moonPosition, moonIllumination, equatorialToAltAz, seasonLocalDoy, SOLAR_TERM_BY_ID } from './park-astro.js';
import { STARS, CONSTELLATIONS, ALL_STAR_IDS, starPointSize } from './park-constellations.js';

/* ─── 色票（直接抄首頁 2D 插畫用的那組） ───────────────────────────── */
const INK = 0x3a2f2a;
const PAPER = 0xfaf6ec;
const CREAM = 0xf1e9d8;
const PATH = 0xe9dfc9;
const WOOD = 0xc89b6d;
const GOLD = 0xf9c74f;
const WATER = 0xa8dadc;
const LEAF = 0x6a8c4f;
const TRUNK = 0x8b5a3c;
const RED = 0xc44536;

const OUTLINE_MAT = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
/* 樹冠專用材質（不走 lam() 快取）：顏色由季節系統逐幀連續改寫
   （春粉櫻→夏濃綠→秋橘紅→冬枯色），所以全島樹冠共用這一張、一起變。 */
const FOLIAGE_MAT = new THREE.MeshLambertMaterial({ color: LEAF });
const HIT_MAT = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const UP = new THREE.Vector3(0, 1, 0);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/* ─── 材質 / 幾何小工具 ───────────────────────────────────────────── */
const mats = new Map();
function lam(color) {
    const key = typeof color === 'number' ? color : color.getHex();
    let m = mats.get(key);
    if (!m) {
        m = new THREE.MeshLambertMaterial({ color: key });
        mats.set(key, m);
    }
    return m;
}

/** 把幾何沿「平滑後的法線」往外推 t，做成 inverted hull 外框（等厚、不會在轉角破洞） */
function hull(geometry, t) {
    const g = geometry.clone();
    for (const name of Object.keys(g.attributes)) {
        if (name !== 'position') g.deleteAttribute(name);
    }
    g.clearGroups();
    const merged = mergeVertices(g, 1e-3);
    merged.computeVertexNormals();
    const p = merged.attributes.position;
    const n = merged.attributes.normal;
    for (let i = 0; i < p.count; i++) {
        p.setXYZ(i, p.getX(i) + n.getX(i) * t, p.getY(i) + n.getY(i) * t, p.getZ(i) + n.getZ(i) * t);
    }
    p.needsUpdate = true;
    return merged;
}

function flat(geometry) {
    if (!geometry.index) return geometry; // IcosahedronGeometry 這類本來就是 non-indexed
    const g = geometry.toNonIndexed();
    g.computeVertexNormals();
    return g;
}

/**
 * 一個零件 = 網格 + 墨線外框。
 * @param {THREE.BufferGeometry} geometry
 * @param {number|THREE.Color} color
 * @param {{ink?: number, cast?: boolean, receive?: boolean, faceted?: boolean}} [o]
 */
function part(geometry, color, o = {}) {
    const { ink = 0.03, cast = true, receive = true, faceted = false } = o;
    const geo = faceted ? flat(geometry) : geometry;
    const mesh = new THREE.Mesh(geo, lam(color));
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    if (ink) {
        const outline = new THREE.Mesh(hull(geo, ink), OUTLINE_MAT);
        outline.castShadow = false;
        outline.receiveShadow = false;
        mesh.add(outline);
    }
    return mesh;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 20) => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r, h, seg = 20) => new THREE.ConeGeometry(r, h, seg);
const sphere = (r, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
const torus = (r, tube, tubular = 48, radial = 8) => new THREE.TorusGeometry(r, tube, radial, tubular);

/** 兩點之間的細圓柱（支架、繩子、支柱） */
function strut(a, b, r, color, o = {}) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const m = part(cyl(r, r, len, 8), color, { ink: 0, ...o });
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(UP, dir.normalize());
    return m;
}

/** 角色立繪（沿用 2D 版同一批 PNG），載入失敗就保持隱藏，不會出現白色方塊 */
const texLoader = new THREE.TextureLoader();
function doll(name, size = 1.2) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    s.center.set(0.5, 0);
    s.scale.set(size, size, 1);
    s.visible = false;
    texLoader.load(
        `/images/characters/${name}.png`,
        (t) => {
            t.colorSpace = THREE.SRGBColorSpace;
            s.material.map = t;
            s.material.needsUpdate = true;
            s.visible = true;
        },
        undefined,
        () => {},
    );
    return s;
}

/** 會飄的旗子（平面頂點每幀做正弦位移） */
function makeFlag(color, w = 0.8, h = 0.42) {
    const geo = new THREE.PlaneGeometry(w, h, 8, 1);
    geo.translate(w / 2, 0, 0);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
    const base = Float32Array.from(geo.attributes.position.array);
    mesh.userData.wave = (t) => {
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
            const x = base[i * 3];
            p.setZ(i, Math.sin(x * 5 - t * 5) * 0.08 * (x / w));
        }
        p.needsUpdate = true;
        geo.computeVertexNormals();
    };
    return mesh;
}

/** 旋轉體（熱氣球、頂棚）：profile 從下往上、兩端收在軸上才會是封閉體 */
function lathe(points, segments) {
    return new THREE.LatheGeometry(
        points.map(([x, y]) => new THREE.Vector2(x, y)),
        segments,
    );
}

/** 替 LatheGeometry 逐片上色（每一片一個材質 → 清楚的直條紋） */
function striped(geometry, segments, colors) {
    const steps = geometry.attributes.position.count / (segments + 1) - 1;
    const list = [];
    for (let i = 0; i < segments; i++) {
        geometry.addGroup(i * steps * 6, steps * 6, i);
        list.push(lam(colors[i % colors.length]));
    }
    const mesh = new THREE.Mesh(geometry, list);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const outline = new THREE.Mesh(hull(geometry, 0.04), OUTLINE_MAT);
    outline.castShadow = false;
    mesh.add(outline);
    return mesh;
}

/* ─── 七個設施 ───────────────────────────────────────────────────── */

/** 股票摩天輪 */
function buildFerris(c) {
    const g = new THREE.Group();
    const hubY = 4.0;
    const R = 2.7;
    const half = 0.32;

    const base = part(box(3.6, 0.2, 1.6), CREAM);
    base.position.y = 0.1;
    g.add(base);
    for (const z of [-0.52, 0.52]) {
        g.add(strut(V(-1.5, 0.2, z), V(0, hubY, z), 0.08, INK));
        g.add(strut(V(1.5, 0.2, z), V(0, hubY, z), 0.08, INK));
    }
    const axle = part(cyl(0.22, 0.22, 1.3, 14), c.color);
    axle.rotation.x = Math.PI / 2;
    axle.position.y = hubY;
    g.add(axle);

    const wheel = new THREE.Group();
    wheel.position.y = hubY;
    g.add(wheel);
    for (const z of [-half, half]) {
        const rim = part(torus(R, 0.045, 64), INK, { ink: 0 });
        rim.position.z = z;
        wheel.add(rim);
        const inner = part(torus(R * 0.5, 0.028, 40), INK, { ink: 0 });
        inner.position.z = z;
        wheel.add(inner);
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            wheel.add(strut(V(0, 0, z), V(Math.cos(a) * R, Math.sin(a) * R, z), 0.024, INK));
        }
    }

    // 輪廓燈：前圈 16 顆彩色燈泡＋輪轂暖燈，跟著輪子一起轉（入夜才亮，見 lampFx）
    const rimMats = [c.fx.mats.red, c.fx.mats.gold, c.fx.mats.green, c.fx.mats.blue];
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        c.fx.bulb(wheel, Math.cos(a) * R, Math.sin(a) * R, half + 0.03, 0.075, rimMats[i % 4]);
    }
    c.fx.bulb(wheel, 0, 0, half + 0.1, 0.11, c.fx.mats.warm, 1.3);

    const cabColors = [c.color, c.soft, GOLD, PAPER];
    const cabs = [];
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const pivot = new THREE.Group();
        pivot.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
        wheel.add(pivot);
        const cab = new THREE.Group();
        pivot.add(cab);
        const bar = part(cyl(0.028, 0.028, 0.46, 6), INK, { ink: 0 });
        bar.position.y = -0.23;
        cab.add(bar);
        const body = part(box(0.7, 0.42, 0.6), cabColors[i % cabColors.length]);
        body.position.y = -0.68;
        cab.add(body);
        cabs.push(cab);
    }
    const rider = doll('corgi', 0.95);
    rider.position.set(0, -0.5, 0);
    cabs[0].add(rider);

    return {
        group: g,
        height: hubY + R + 0.5,
        radius: 3.0,
        cabs,
        update(t) {
            wheel.rotation.z = t * 0.22;
            for (const cab of cabs) cab.rotation.z = -wheel.rotation.z;
        },
    };
}

/** 音樂熱氣球 */
function buildBalloon(c) {
    const g = new THREE.Group();
    const float = new THREE.Group();
    float.position.y = 2.05;
    g.add(float);

    const env = striped(
        lathe(
            [
                [0, 0],
                [0.5, 0.12],
                [0.95, 0.6],
                [1.2, 1.25],
                [1.22, 1.85],
                [1.0, 2.45],
                [0.62, 2.95],
                [0.25, 3.2],
                [0, 3.26],
            ],
            16,
        ),
        16,
        [c.color, c.soft],
    );
    float.add(env);

    const skirt = part(cyl(0.42, 0.5, 0.22, 16), c.color);
    skirt.position.y = -0.08;
    float.add(skirt);

    const basket = part(box(0.95, 0.6, 0.95), WOOD);
    basket.position.y = -1.4;
    float.add(basket);
    const rim = part(box(1.03, 0.08, 1.03), INK, { ink: 0 });
    rim.position.y = -1.08;
    float.add(rim);
    const burner = part(cyl(0.12, 0.12, 0.2, 10), GOLD, { ink: 0.02 });
    burner.position.y = -0.82;
    float.add(burner);
    for (const [x, z] of [
        [-0.4, -0.4],
        [0.4, -0.4],
        [-0.4, 0.4],
        [0.4, 0.4],
    ]) {
        float.add(strut(V(x * 0.95, -1.05, z * 0.95), V(x, 0.12, z), 0.022, INK));
    }
    // 吊籃微光：籃內一顆暖燈（跟著氣球一起浮沉）
    c.fx.bulb(float, 0, -0.98, 0, 0.085, c.fx.mats.warm, 0.95);

    const rider = doll('cat', 1.1);
    rider.position.set(0, -1.12, 0);
    float.add(rider);

    return {
        group: g,
        height: 5.9,
        radius: 1.5,
        float,
        update(t) {
            float.position.y = 2.05 + Math.sin(t * 0.9) * 0.32;
            float.rotation.z = Math.sin(t * 0.6) * 0.035;
            float.rotation.x = Math.cos(t * 0.5) * 0.025;
        },
    };
}

/** 部落格旋轉木馬 */
function buildCarousel(c) {
    const g = new THREE.Group();
    const base = part(cyl(2.25, 2.35, 0.24, 36), CREAM);
    base.position.y = 0.12;
    g.add(base);

    const spin = new THREE.Group();
    g.add(spin);
    const deck = part(cyl(2.05, 2.05, 0.14, 36), c.soft);
    deck.position.y = 0.31;
    spin.add(deck);
    const pole = part(cyl(0.16, 0.16, 2.3, 12), PAPER);
    pole.position.y = 1.5;
    spin.add(pole);

    const canopy = striped(
        lathe(
            [
                [0, 2.5],
                [2.45, 2.5],
                [2.45, 2.62],
                [1.5, 3.05],
                [0.55, 3.32],
                [0.12, 3.42],
                [0, 3.44],
            ],
            16,
        ),
        16,
        [c.color, PAPER],
    );
    spin.add(canopy);
    const trim = part(torus(2.45, 0.06, 48), INK, { ink: 0 });
    trim.rotation.x = Math.PI / 2;
    trim.position.y = 2.56;
    spin.add(trim);

    // 頂棚燈串：改用會發光的金色燈材（入夜亮起）；另加 4 顆光暈點綴
    const bulbs = new THREE.InstancedMesh(sphere(0.075, 8, 6), c.fx.mats.gold, 14);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        m4.makeTranslation(Math.cos(a) * 2.45, 2.42, Math.sin(a) * 2.45);
        bulbs.setMatrixAt(i, m4);
    }
    spin.add(bulbs);
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        c.fx.bulb(spin, Math.cos(a) * 2.45, 2.42, Math.sin(a) * 2.45, 0.02, c.fx.mats.gold, 1.5);
    }

    const finial = part(sphere(0.15, 12, 10), GOLD, { ink: 0.025 });
    finial.position.y = 3.55;
    spin.add(finial);

    const horses = [];
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const x = Math.cos(a) * 1.5;
        const z = Math.sin(a) * 1.5;
        const p = part(cyl(0.035, 0.035, 2.1, 6), GOLD, { ink: 0 });
        p.position.set(x, 1.45, z);
        spin.add(p);

        const horse = new THREE.Group();
        const body = part(new THREE.CapsuleGeometry(0.17, 0.42, 4, 10), i % 2 ? PAPER : c.color, { ink: 0.025 });
        body.rotation.x = Math.PI / 2;
        horse.add(body);
        const head = part(box(0.16, 0.32, 0.2), i % 2 ? PAPER : c.color, { ink: 0.025 });
        head.position.set(0, 0.26, 0.34);
        head.rotation.x = -0.35;
        horse.add(head);
        horse.position.set(x, 1.0, z);
        horse.rotation.y = -a;
        spin.add(horse);
        horses.push({ mesh: horse, phase: i * 1.1 });
    }

    const rider = doll('philosopher', 1.25);
    rider.position.set(0, 0.4, 0.95);
    spin.add(rider);

    return {
        group: g,
        height: 3.9,
        radius: 2.45,
        spin,
        update(t) {
            spin.rotation.y = t * 0.45;
            for (const h of horses) h.mesh.position.y = 1.0 + Math.sin(t * 2.2 + h.phase) * 0.14;
        },
    };
}

/** 蛋白質雲霄飛車 */
function buildCoaster(c) {
    const g = new THREE.Group();
    const curve = new THREE.CatmullRomCurve3(
        [
            V(-2.5, 0.45, 1.5),
            V(-1.2, 0.45, 2.2),
            V(0.7, 1.1, 2.1),
            V(2.2, 2.5, 1.3),
            V(2.5, 3.5, 0.0),
            V(1.5, 2.1, -1.5),
            V(0.0, 0.8, -2.2),
            V(-1.5, 1.9, -2.0),
            V(-2.5, 3.0, -0.9),
            V(-2.7, 1.5, 0.5),
        ],
        true,
        'catmullrom',
        0.5,
    );

    const rail = part(new THREE.TubeGeometry(curve, 140, 0.075, 6, true), c.color, { ink: 0.02 });
    g.add(rail);

    const TIES = 64;
    const ties = new THREE.InstancedMesh(box(0.52, 0.05, 0.12), lam(INK), TIES);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const Z = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < TIES; i++) {
        const u = i / TIES;
        curve.getPointAt(u, p);
        curve.getTangentAt(u, tan);
        q.setFromUnitVectors(Z, tan);
        m4.compose(p, q, new THREE.Vector3(1, 1, 1));
        ties.setMatrixAt(i, m4);
    }
    g.add(ties);

    for (let i = 0; i < 12; i++) {
        curve.getPointAt(i / 12, p);
        if (p.y > 0.7) g.add(strut(V(p.x, 0, p.z), V(p.x, p.y - 0.06, p.z), 0.045, INK));
    }

    const cart = new THREE.Group();
    const body = part(box(0.62, 0.34, 1.0), c.soft);
    body.position.y = 0.3;
    cart.add(body);
    const nose = part(box(0.5, 0.2, 0.22), c.color);
    nose.position.set(0, 0.24, 0.56);
    cart.add(nose);
    for (const [x, z] of [
        [-0.34, 0.32],
        [0.34, 0.32],
        [-0.34, -0.32],
        [0.34, -0.32],
    ]) {
        const w = part(cyl(0.11, 0.11, 0.08, 12), INK, { ink: 0 });
        w.rotation.z = Math.PI / 2;
        w.position.set(x, 0.12, z);
        cart.add(w);
    }
    const rider = doll('robot', 1.0);
    rider.position.set(0, 0.42, -0.08);
    cart.add(rider);
    g.add(cart);

    const ahead = new THREE.Vector3();
    return {
        group: g,
        height: 4.5,
        radius: 3.0,
        cart,
        update(t) {
            const u = (t * 0.085) % 1;
            curve.getPointAt(u, p);
            curve.getTangentAt(u, tan);
            cart.position.copy(p);
            cart.position.y += 0.09;
            cart.lookAt(ahead.copy(p).add(tan));
        },
    };
}

/** 面試鐘塔 */
function buildTower(c) {
    const g = new THREE.Group();
    const plinth = part(box(1.7, 0.4, 1.7), CREAM);
    plinth.position.y = 0.2;
    g.add(plinth);
    const shaft = part(box(1.15, 4.4, 1.15), c.soft);
    shaft.position.y = 2.6;
    g.add(shaft);
    const belt = part(box(1.32, 0.14, 1.32), INK, { ink: 0 });
    belt.position.y = 4.85;
    g.add(belt);
    const head = part(box(1.5, 1.5, 1.5), PAPER);
    head.position.y = 5.65;
    g.add(head);

    const hands = [];
    for (let i = 0; i < 4; i++) {
        const face = new THREE.Group();
        face.position.y = 5.65;
        face.rotation.y = (i * Math.PI) / 2;
        const dial = part(cyl(0.5, 0.5, 0.06, 28), PAPER, { ink: 0 });
        dial.rotation.x = Math.PI / 2;
        dial.position.z = 0.76;
        face.add(dial);
        const ring = part(torus(0.5, 0.035, 28), INK, { ink: 0 });
        ring.position.z = 0.79;
        face.add(ring);
        // 鐘面入夜發暖光（指針在光碟前面，剪影照樣讀得到時間）
        const dialGlow = new THREE.Mesh(new THREE.CircleGeometry(0.47, 28), c.fx.mats.window);
        dialGlow.position.z = 0.8;
        face.add(dialGlow);
        const hour = part(box(0.06, 0.26, 0.03).translate(0, 0.13, 0), INK, { ink: 0 });
        hour.position.z = 0.82;
        face.add(hour);
        const minute = part(box(0.045, 0.38, 0.03).translate(0, 0.19, 0), INK, { ink: 0 });
        minute.position.z = 0.83;
        face.add(minute);
        const second = part(box(0.02, 0.42, 0.02).translate(0, 0.21, 0), RED, { ink: 0 });
        second.position.z = 0.84;
        face.add(second);
        hands.push({ hour, minute, second });
        g.add(face);
    }

    const roof = part(cone(1.2, 1.5, 4), c.color, { faceted: true });
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 7.15;
    g.add(roof);
    const cap = part(sphere(0.12, 12, 10), GOLD, { ink: 0.025 });
    cap.position.y = 7.95;
    g.add(cap);

    for (let i = 0; i < 3; i++) {
        const w = part(box(0.3, 0.42, 0.05), INK, { ink: 0 });
        w.position.set(0, 1.3 + i * 1.1, 0.585);
        g.add(w);
        c.fx.window(g, 0, 1.3 + i * 1.1, 0.615, 0.26, 0.38);
    }

    const now = new Date();
    return {
        group: g,
        height: 8.4,
        radius: 1.2,
        update() {
            const d = new Date();
            const s = d.getSeconds() + d.getMilliseconds() / 1000;
            const m = d.getMinutes() + s / 60;
            const h = (d.getHours() % 12) + m / 60;
            for (const hand of hands) {
                hand.second.rotation.z = -(s / 60) * Math.PI * 2;
                hand.minute.rotation.z = -(m / 60) * Math.PI * 2;
                hand.hour.rotation.z = -(h / 12) * Math.PI * 2;
            }
        },
    };
}

/** 基因城堡 */
function buildCastle(c) {
    const g = new THREE.Group();
    const keep = part(box(2.6, 1.7, 2.0), c.soft);
    keep.position.y = 0.85;
    g.add(keep);
    const gate = part(box(0.7, 0.9, 0.08), INK, { ink: 0 });
    gate.position.set(0, 0.45, 1.02);
    g.add(gate);
    const arch = part(cyl(0.35, 0.35, 0.08, 18), INK, { ink: 0 });
    arch.rotation.x = Math.PI / 2;
    arch.position.set(0, 0.9, 1.02);
    g.add(arch);

    const merlons = new THREE.InstancedMesh(box(0.26, 0.24, 0.26), lam(c.soft), 14);
    const m4 = new THREE.Matrix4();
    let n = 0;
    for (const z of [0.87, -0.87]) {
        for (let i = 0; i < 7; i++) {
            m4.makeTranslation(-1.2 + i * 0.4, 1.82, z);
            merlons.setMatrixAt(n++, m4);
        }
    }
    g.add(merlons);

    for (const [x, z, h] of [
        [-1.5, -0.9, 2.5],
        [1.5, -0.9, 2.5],
        [0, -1.25, 3.5],
    ]) {
        const t = part(cyl(0.45, 0.5, h, 14), PAPER);
        t.position.set(x, h / 2, z);
        g.add(t);
        const r = part(cone(0.64, 0.95, 14), c.color);
        r.position.set(x, h + 0.47, z);
        g.add(r);
    }
    const pole = part(cyl(0.03, 0.03, 0.9, 6), INK, { ink: 0 });
    pole.position.set(0, 4.85, -1.25);
    g.add(pole);
    const flag = makeFlag(c.soft);
    flag.position.set(0.03, 5.05, -1.25);
    g.add(flag);

    for (const x of [-0.75, 0.75]) {
        const w = part(box(0.3, 0.34, 0.06), PAPER, { ink: 0 });
        w.position.set(x, 1.15, 1.02);
        g.add(w);
        c.fx.window(g, x, 1.15, 1.06, 0.26, 0.3);
    }
    // 城門上的門燈
    c.fx.bulb(g, 0, 1.42, 1.12, 0.07, c.fx.mats.warm, 1.1);

    return {
        group: g,
        height: 5.6,
        radius: 2.1,
        update(t) {
            flag.userData.wave(t);
        },
    };
}

/** NGS 實驗小屋 */
function buildLab(c) {
    const g = new THREE.Group();
    const body = part(box(3.0, 1.35, 2.0), c.soft);
    body.position.y = 0.675;
    g.add(body);

    // 山牆屋頂：屋脊沿 X（左右），正面看得到朝前的斜面，比較像房子
    const shape = new THREE.Shape();
    shape.moveTo(-1.15, 0);
    shape.lineTo(1.15, 0);
    shape.lineTo(0, 1.05);
    shape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: 3.3, bevelEnabled: false });
    roofGeo.rotateY(Math.PI / 2);
    roofGeo.translate(-1.65, 0, 0);
    const roof = part(roofGeo, c.color);
    roof.position.y = 1.35;
    g.add(roof);

    const chimney = part(box(0.36, 1.0, 0.36), PAPER);
    chimney.position.set(0.85, 2.0, -0.3);
    g.add(chimney);
    const cap = part(box(0.46, 0.1, 0.46), INK, { ink: 0 });
    cap.position.set(0.85, 2.55, -0.3);
    g.add(cap);

    const puffs = [];
    for (let i = 0; i < 4; i++) {
        const s = part(sphere(0.2 + i * 0.03, 12, 10), PAPER, { cast: false });
        s.material = s.material.clone();
        s.material.transparent = true;
        g.add(s);
        puffs.push({ mesh: s, phase: i * 0.25 });
    }

    for (const x of [-0.85, 0.85]) {
        const w = part(box(0.55, 0.55, 0.06), PAPER, { ink: 0 });
        w.position.set(x, 0.75, 1.0);
        g.add(w);
        c.fx.window(g, x, 0.75, 1.045, 0.5, 0.5);
        const b1 = part(box(0.55, 0.045, 0.08), INK, { ink: 0 });
        b1.position.set(x, 0.75, 1.02);
        g.add(b1);
        const b2 = part(box(0.045, 0.55, 0.08), INK, { ink: 0 });
        b2.position.set(x, 0.75, 1.02);
        g.add(b2);
    }
    const door = part(box(0.5, 0.85, 0.06), INK, { ink: 0 });
    door.position.set(0, 0.43, 1.0);
    g.add(door);

    return {
        group: g,
        height: 3.9,
        radius: 2.1,
        update(t) {
            for (let i = 0; i < puffs.length; i++) {
                const p = puffs[i];
                const k = (t * 0.33 + p.phase) % 1;
                p.mesh.position.set(0.85 + Math.sin(k * 3 + i) * 0.14, 2.7 + k * 1.5, -0.3);
                p.mesh.scale.setScalar(0.6 + k * 0.9);
                p.mesh.material.opacity = 0.85 * (1 - k);
            }
        },
    };
}

/** 手搖咖啡杯：中央茶壺＋轉盤，四個杯子邊公轉邊自轉 */
function buildTeacups(c) {
    const g = new THREE.Group();
    const base = part(cyl(1.62, 1.72, 0.16, 36), CREAM);
    base.position.y = 0.08;
    g.add(base);

    const spin = new THREE.Group();
    g.add(spin);
    const platter = part(cyl(1.5, 1.5, 0.1, 36), c.soft);
    platter.position.y = 0.21;
    spin.add(platter);

    // 中央茶壺：壺身（旋轉體）＋壺嘴＋壺蓋
    const pot = part(
        lathe(
            [
                [0, 0],
                [0.34, 0],
                [0.45, 0.18],
                [0.47, 0.38],
                [0.36, 0.58],
                [0.2, 0.66],
                [0, 0.68],
            ],
            24,
        ),
        c.color,
    );
    pot.position.y = 0.26;
    spin.add(pot);
    const spout = strut(V(0.34, 0.66, 0), V(0.64, 0.92, 0), 0.07, c.color);
    spin.add(spout);
    const lid = part(sphere(0.13, 12, 10), GOLD, { ink: 0.025 });
    lid.position.y = 1.0;
    spin.add(lid);

    // 四個杯子：杯壁用「外上→過唇→內下」的剖面做出開口，裡面盛茶湯
    const cupProfile = [
        [0, 0],
        [0.26, 0],
        [0.31, 0.07],
        [0.35, 0.36],
        [0.37, 0.42],
        [0.32, 0.42],
        [0.29, 0.14],
        [0, 0.12],
    ];
    const cupColors = [c.color, PAPER, c.soft, PAPER];
    const cups = [];
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const cupSpin = new THREE.Group();
        cupSpin.position.set(Math.cos(a) * 1.02, 0.26, Math.sin(a) * 1.02);
        const saucer = part(cyl(0.42, 0.3, 0.05, 24), PAPER, { ink: 0.02 });
        saucer.position.y = 0.03;
        cupSpin.add(saucer);
        const cup = part(lathe(cupProfile, 22), cupColors[i]);
        cup.position.y = 0.05;
        cupSpin.add(cup);
        const tea = part(cyl(0.29, 0.29, 0.03, 20), 0x9c6642, { ink: 0, cast: false });
        tea.position.y = 0.4;
        cupSpin.add(tea);
        spin.add(cupSpin);
        cups.push(cupSpin);
    }
    const rider = doll('pig', 0.85);
    rider.position.set(0, 0.3, 0);
    cups[0].add(rider);

    return {
        group: g,
        height: 1.5,
        radius: 1.72,
        cups,
        update(t) {
            spin.rotation.y = t * 0.55;
            for (let i = 0; i < cups.length; i++) cups[i].rotation.y = -t * 1.7 + i * 1.3;
        },
    };
}

/** 遊戲海盜船：兩側 A 架吊著船身，沿橫軸前後擺盪 */
function buildPirate(c) {
    const g = new THREE.Group();
    const base = part(cyl(1.95, 2.05, 0.14, 36), CREAM);
    base.position.y = 0.07;
    g.add(base);

    for (const zs of [-1.02, 1.02]) {
        g.add(strut(V(-0.85, 0.1, zs), V(0, 2.25, zs), 0.07, c.color));
        g.add(strut(V(0.85, 0.1, zs), V(0, 2.25, zs), 0.07, c.color));
        g.add(strut(V(-0.85, 0.1, zs), V(0.85, 0.1, zs), 0.05, c.color));
    }
    const axle = part(cyl(0.06, 0.06, 2.3, 10), INK, { ink: 0 });
    axle.rotation.x = Math.PI / 2;
    axle.position.y = 2.25;
    g.add(axle);

    const swing = new THREE.Group();
    swing.position.y = 2.25;
    g.add(swing);
    for (const zs of [-0.8, 0.8]) {
        const arm = part(box(0.09, 1.15, 0.09), c.color);
        arm.position.set(0, -0.55, zs);
        swing.add(arm);
    }

    const ship = new THREE.Group();
    ship.position.y = -1.12;
    swing.add(ship);
    const hull = part(box(2.9, 0.55, 0.95), c.color);
    hull.position.y = 0.28;
    ship.add(hull);
    const bowL = part(box(0.62, 0.5, 0.9), c.color);
    bowL.position.set(-1.6, 0.52, 0);
    bowL.rotation.z = 0.5;
    ship.add(bowL);
    const bowR = part(box(0.62, 0.5, 0.9), c.color);
    bowR.position.set(1.6, 0.52, 0);
    bowR.rotation.z = -0.5;
    ship.add(bowR);
    const rail = part(box(3.0, 0.1, 1.02), c.soft);
    rail.position.y = 0.6;
    ship.add(rail);
    const deck = part(box(2.7, 0.08, 0.8), WOOD);
    deck.position.y = 0.66;
    ship.add(deck);
    const cabin = part(box(0.7, 0.5, 0.8), c.soft);
    cabin.position.set(-1.05, 0.93, 0);
    ship.add(cabin);
    const mast = part(cyl(0.045, 0.055, 1.7, 8), WOOD, { ink: 0.02 });
    mast.position.set(0.25, 1.5, 0);
    ship.add(mast);
    const yard = part(cyl(0.035, 0.035, 1.05, 8), WOOD, { ink: 0 });
    yard.rotation.x = Math.PI / 2;
    yard.position.set(0.25, 1.98, 0);
    ship.add(yard);
    const sail = part(box(0.04, 0.95, 0.78), PAPER, { ink: 0.025 });
    sail.position.set(0.25, 1.46, 0);
    ship.add(sail);
    const flag = makeFlag(RED, 0.55, 0.3);
    flag.position.set(0.25, 2.44, 0);
    ship.add(flag);
    const rider = doll('crystal', 0.95);
    rider.position.set(0.78, 0.7, 0);
    ship.add(rider);

    return {
        group: g,
        height: 3.75,
        radius: 1.95,
        ship,
        update(t) {
            swing.rotation.z = Math.sin(t * 0.85) * 0.3;
            flag.userData.wave(t);
        },
    };
}

/** 禁閉鬼屋：歪斜小屋＋枯樹＋柵欄，吸血鬼在門口迎客，招牌隨風晃 */
function buildHaunted(c) {
    const g = new THREE.Group();
    const body = part(box(1.5, 1.05, 1.2), c.soft);
    body.position.y = 0.53;
    g.add(body);
    const upper = part(box(1.15, 0.75, 0.95), c.soft);
    upper.position.set(-0.1, 1.42, 0);
    upper.rotation.z = 0.03;
    g.add(upper);
    const roof = part(cone(1.12, 0.72, 4), c.color);
    roof.position.set(-0.1, 2.15, 0);
    roof.rotation.y = Math.PI / 4;
    g.add(roof);
    const chimney = part(box(0.2, 0.55, 0.2), c.color);
    chimney.position.set(0.28, 2.2, 0.1);
    chimney.rotation.z = -0.12;
    g.add(chimney);
    const door = part(box(0.34, 0.62, 0.05), INK, { ink: 0.015 });
    door.position.set(0.18, 0.31, 0.61);
    g.add(door);
    for (const [x, y] of [[-0.42, 0.68], [0.5, 1.45], [-0.38, 1.45]]) {
        const win = part(box(0.2, 0.24, 0.04), GOLD, { ink: 0.015 });
        win.position.set(x, y, y > 1 ? 0.49 : 0.61);
        g.add(win);
    }
    // 門廊：兩根細柱＋斜屋簷
    for (const sx of [-0.08, 0.48]) {
        const post = part(cyl(0.03, 0.03, 0.85, 8), INK, { ink: 0 });
        post.position.set(sx, 0.43, 0.95);
        g.add(post);
    }
    const porch = part(box(0.85, 0.05, 0.55), c.color);
    porch.position.set(0.2, 0.92, 0.82);
    porch.rotation.x = 0.28;
    g.add(porch);
    // 枯樹：主幹＋三根歪枝
    const tree = new THREE.Group();
    tree.add(strut(V(0, 0, 0), V(0.06, 1.15, 0), 0.055, INK));
    tree.add(strut(V(0.06, 1.15, 0), V(-0.34, 1.55, 0.05), 0.035, INK));
    tree.add(strut(V(0.06, 1.15, 0), V(0.38, 1.48, -0.06), 0.03, INK));
    tree.add(strut(V(0.06, 0.8, 0), V(-0.3, 1.1, -0.04), 0.028, INK));
    tree.position.set(-1.15, 0, 0.55);
    g.add(tree);
    // 柵欄
    for (let i = 0; i < 4; i++) {
        const picket = part(box(0.07, 0.42, 0.03), PAPER, { ink: 0.015 });
        picket.position.set(0.72 + (i % 2) * 0.16, 0.21, 0.78 - Math.floor(i / 2) * 1.5);
        picket.rotation.y = i % 2 ? 0 : Math.PI / 2;
        g.add(picket);
    }
    // 招牌（會晃）
    const signPivot = new THREE.Group();
    signPivot.position.set(1.05, 1.05, 0.75);
    const signPost = part(cyl(0.035, 0.045, 1.05, 8), TRUNK, { ink: 0.015 });
    signPost.position.set(1.05, 0.53, 0.75);
    g.add(signPost);
    const signArm = part(box(0.5, 0.05, 0.05), TRUNK, { ink: 0.015 });
    signArm.position.set(0.82, 1.03, 0.75);
    g.add(signArm);
    const sign = part(box(0.42, 0.3, 0.04), c.color);
    sign.position.set(0, -0.24, 0);
    signPivot.add(sign);
    signPivot.position.set(0.66, 1.0, 0.75);
    g.add(signPivot);
    const host = doll('vampire', 0.95);
    host.position.set(0.55, 0.02, 0.85);
    g.add(host);
    return {
        group: g,
        height: 2.55,
        radius: 1.6,
        update(t) {
            signPivot.rotation.z = Math.sin(t * 1.4) * 0.14;
            host.position.y = 0.02 + Math.sin(t * 1.8) * 0.03;
        },
    };
}

/** 環島小火車：橢圓軌道上繞圈的小火車（車頭＋兩節客車），附小月台 */
function buildTrain(c) {
    const g = new THREE.Group();
    const R = 1.38;
    const ZS = 0.74;
    for (const rr of [R - 0.09, R + 0.09]) {
        const rail = part(torus(rr, 0.028, 40, 6), INK, { ink: 0, cast: false });
        rail.rotation.x = Math.PI / 2;
        rail.scale.set(1, ZS, 1);
        rail.position.y = 0.09;
        g.add(rail);
    }
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const tie = part(box(0.1, 0.03, 0.34), TRUNK, { ink: 0, cast: false });
        tie.position.set(Math.cos(a) * R, 0.05, Math.sin(a) * R * ZS);
        tie.rotation.y = -a;
        g.add(tie);
    }
    function makeCar(bodyColor, riderName) {
        const car = new THREE.Group();
        const base = part(box(0.46, 0.1, 0.8), bodyColor);
        base.position.y = 0.16;
        car.add(base);
        for (const [w, d, x, z] of [[0.46, 0.05, 0, 0.38], [0.46, 0.05, 0, -0.38], [0.05, 0.8, 0.21, 0], [0.05, 0.8, -0.21, 0]]) {
            const side = part(box(w, 0.26, d), bodyColor);
            side.position.set(x, 0.32, z);
            car.add(side);
        }
        for (const [x, z] of [[-0.2, 0.26], [0.2, 0.26], [-0.2, -0.26], [0.2, -0.26]]) {
            const w = part(cyl(0.09, 0.09, 0.06, 10), INK, { ink: 0 });
            w.rotation.z = Math.PI / 2;
            w.position.set(x, 0.09, z);
            car.add(w);
        }
        if (riderName) {
            const r = doll(riderName, 0.8);
            r.position.set(0, 0.22, 0);
            car.add(r);
        }
        return car;
    }
    const loco = new THREE.Group();
    const lbase = part(box(0.48, 0.12, 1.05), c.color);
    lbase.position.y = 0.17;
    loco.add(lbase);
    const boiler = part(cyl(0.17, 0.17, 0.6, 14), c.color);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.42, 0.14);
    loco.add(boiler);
    const cab = part(box(0.46, 0.44, 0.34), c.soft);
    cab.position.set(0, 0.45, -0.33);
    loco.add(cab);
    const stack = part(cone(0.11, 0.22, 10), INK, { ink: 0.015 });
    stack.position.set(0, 0.68, 0.36);
    loco.add(stack);
    const dome = part(sphere(0.1, 10, 8), GOLD, { ink: 0.015 });
    dome.position.set(0, 0.6, 0.05);
    loco.add(dome);
    for (const [x, z] of [[-0.21, 0.34], [0.21, 0.34], [-0.21, -0.34], [0.21, -0.34]]) {
        const w = part(cyl(0.1, 0.1, 0.06, 10), INK, { ink: 0 });
        w.rotation.z = Math.PI / 2;
        w.position.set(x, 0.1, z);
        loco.add(w);
    }
    g.add(loco);
    const car1 = makeCar(c.soft, 'chef');
    const car2 = makeCar(c.color, 'boy');
    g.add(car1);
    g.add(car2);
    // 月台＋站牌
    const platform = part(box(0.95, 0.14, 0.55), CREAM);
    platform.position.set(0.1, 0.07, 1.62);
    g.add(platform);
    const signPost = part(cyl(0.03, 0.04, 0.95, 8), TRUNK, { ink: 0.015 });
    signPost.position.set(-0.28, 0.48, 1.62);
    g.add(signPost);
    const flag = makeFlag(c.color, 0.5, 0.26);
    flag.position.set(-0.28, 0.86, 1.62);
    g.add(flag);
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    function place(obj, u) {
        const a = u * Math.PI * 2;
        pt.set(Math.cos(a) * R, 0.06, Math.sin(a) * R * ZS);
        tan.set(-Math.sin(a) * R, 0, Math.cos(a) * R * ZS).normalize();
        obj.position.copy(pt);
        obj.lookAt(pt.x + tan.x, 0.06, pt.z + tan.z);
    }
    return {
        group: g,
        height: 1.05,
        radius: 1.95,
        update(t) {
            const u = (t * 0.045) % 1;
            place(loco, u);
            place(car1, (u - 0.105 + 1) % 1);
            place(car2, (u - 0.21 + 1) % 1);
            flag.userData.wave(t);
        },
    };
}

/** 觀景燈塔：紅白條紋塔身＋旋轉燈光，基座有礁石 */
function buildLighthouse(c) {
    const g = new THREE.Group();
    for (const [x, z, s] of [[-0.75, 0.45, 0.34], [0.7, 0.6, 0.26], [0.15, 0.85, 0.2]]) {
        const rock = part(new THREE.IcosahedronGeometry(s, 0), 0x8a8f98, { ink: 0.03, faceted: true });
        rock.position.set(x, s * 0.4, z);
        g.add(rock);
    }
    const bands = [
        [0.36, 0.46, 0.66, PAPER],
        [0.315, 0.37, 0.58, c.color],
        [0.275, 0.325, 0.58, PAPER],
        [0.24, 0.285, 0.52, c.color],
    ];
    let y = 0;
    for (const [rt, rb, h, col] of bands) {
        const seg = part(cyl(rt, rb, h, 18), col);
        seg.position.y = y + h / 2;
        g.add(seg);
        y += h;
    }
    const deck = part(cyl(0.44, 0.44, 0.09, 18), INK, { ink: 0.015 });
    deck.position.y = y + 0.05;
    g.add(deck);
    const lampRoom = part(cyl(0.21, 0.21, 0.36, 12), GOLD, { ink: 0.02 });
    lampRoom.position.y = y + 0.28;
    g.add(lampRoom);
    const roof = part(cone(0.36, 0.38, 14), c.color);
    roof.position.y = y + 0.65;
    g.add(roof);
    const beamPivot = new THREE.Group();
    beamPivot.position.y = y + 0.28;
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffe9a3, transparent: true, opacity: 0.32, depthWrite: false });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.55, 2.4, 12, 1, true), beamMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.x = 1.35;
    beamPivot.add(beam);
    g.add(beamPivot);
    const door = part(box(0.24, 0.42, 0.04), INK, { ink: 0.015 });
    door.position.set(0, 0.21, 0.45);
    g.add(door);
    return {
        group: g,
        height: 3.35,
        radius: 1.15,
        update(t) {
            beamPivot.rotation.y = t * 0.7;
        },
    };
}

/** DJ 旋轉鞦韆：中央柱＋條紋頂棚，椅子隨旋轉向外甩 */
function buildSwings(c) {
    const g = new THREE.Group();
    const base = part(cyl(1.5, 1.62, 0.14, 30), CREAM);
    base.position.y = 0.07;
    g.add(base);
    const pole = part(cyl(0.09, 0.13, 2.0, 12), c.color);
    pole.position.y = 1.1;
    g.add(pole);
    const top = new THREE.Group();
    top.position.y = 2.12;
    g.add(top);
    const canopy = striped(lathe([[0, 0.34], [0.5, 0.3], [1.05, 0.12], [1.5, -0.08], [1.56, -0.16]], 12), 12, [c.color, PAPER]);
    top.add(canopy);
    const finial = part(sphere(0.11, 10, 8), GOLD, { ink: 0.02 });
    finial.position.y = 0.42;
    top.add(finial);
    const chairProto = new THREE.Group();
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const pivot = new THREE.Group();
        pivot.position.set(Math.cos(a) * 1.28, -0.1, Math.sin(a) * 1.28);
        const axis = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
        pivot.quaternion.setFromAxisAngle(axis, 0.5);
        const chair = chairProto.clone();
        for (const sx of [-0.13, 0.13]) {
            const chain = strut(V(sx, 0, 0), V(sx, -0.72, 0), 0.014, INK, { cast: false });
            chair.add(chain);
        }
        const seat = part(box(0.36, 0.05, 0.3), i % 2 ? c.soft : c.color, { ink: 0.02 });
        seat.position.y = -0.75;
        chair.add(seat);
        const back = part(box(0.36, 0.3, 0.05), i % 2 ? c.soft : c.color, { ink: 0.02 });
        back.position.set(0, -0.58, -0.14);
        chair.add(back);
        pivot.add(chair);
        top.add(pivot);
    }
    const dj = doll('qing', 0.85);
    dj.position.set(1.28, 1.18, 0);
    g.add(dj);
    return {
        group: g,
        height: 2.6,
        radius: 1.65,
        update(t) {
            top.rotation.y = t * 0.85;
            dj.position.y = 1.18 + Math.sin(t * 2.2) * 0.04;
        },
    };
}

/** 生活市集：三個條紋棚攤位＋木箱木桶＋串燈，廚師坐鎮 */
function buildMarket(c) {
    const g = new THREE.Group();
    function stall(angle, dist, awnColor, goods) {
        const s = new THREE.Group();
        s.position.set(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);
        s.rotation.y = -angle + Math.PI;
        const counter = part(box(1.05, 0.5, 0.48), WOOD);
        counter.position.y = 0.25;
        s.add(counter);
        for (const sx of [-0.48, 0.48]) {
            const post = part(cyl(0.03, 0.03, 1.25, 8), TRUNK, { ink: 0.01 });
            post.position.set(sx, 0.63, -0.18);
            s.add(post);
        }
        for (let i = 0; i < 4; i++) {
            const stripe = part(box(0.29, 0.045, 0.72), i % 2 ? PAPER : awnColor, { ink: 0.012 });
            stripe.position.set(-0.44 + i * 0.29, 1.3, 0.02);
            stripe.rotation.x = -0.32;
            s.add(stripe);
        }
        goods.forEach((col, i) => {
            const item = part(sphere(0.075, 10, 8), col, { ink: 0.015 });
            item.position.set(-0.3 + i * 0.2, 0.56, 0.05);
            s.add(item);
        });
        return s;
    }
    g.add(stall(-0.6, 0.95, c.color, [RED, GOLD, LEAF]));
    g.add(stall(0.35, 1.05, c.soft, [GOLD, RED, GOLD]));
    g.add(stall(1.25, 0.9, c.color, [LEAF, GOLD, RED]));
    for (const [x, z, ry] of [[-1.35, -0.7, 0.4], [-1.15, -0.95, 0.9]]) {
        const crate = part(box(0.34, 0.34, 0.34), WOOD);
        crate.position.set(x, 0.17, z);
        crate.rotation.y = ry;
        g.add(crate);
    }
    const barrel = part(cyl(0.21, 0.25, 0.52, 12), TRUNK);
    barrel.position.set(1.45, 0.26, -0.75);
    g.add(barrel);
    // 串燈：兩根高柱＋一串小燈泡（兩段折線取垂感）
    for (const sx of [-1.5, 1.5]) {
        const post = part(cyl(0.035, 0.045, 1.85, 8), TRUNK, { ink: 0.015 });
        post.position.set(sx, 0.93, 0.9);
        g.add(post);
    }
    g.add(strut(V(-1.5, 1.83, 0.9), V(0, 1.58, 0.9), 0.012, INK, { cast: false }));
    g.add(strut(V(0, 1.58, 0.9), V(1.5, 1.83, 0.9), 0.012, INK, { cast: false }));
    for (let i = 0; i < 5; i++) {
        const fx = -1.2 + i * 0.6;
        const fy = 1.58 + Math.abs(fx) * 0.21 - 0.1;
        const bulb = part(sphere(0.05, 8, 6), GOLD, { ink: 0, cast: false });
        bulb.position.set(fx, fy, 0.9);
        g.add(bulb);
    }
    const chef = doll('chef', 1.0);
    chef.position.set(0.3, 0.02, -1.15);
    g.add(chef);
    return {
        group: g,
        height: 1.95,
        radius: 1.95,
        update(t) {
            chef.position.y = 0.02 + Math.sin(t * 1.6) * 0.03;
        },
    };
}

const BUILDERS = {
    ferris: buildFerris,
    balloon: buildBalloon,
    carousel: buildCarousel,
    coaster: buildCoaster,
    tower: buildTower,
    castle: buildCastle,
    lab: buildLab,
    teacups: buildTeacups,
    pirate: buildPirate,
    haunted: buildHaunted,
    train: buildTrain,
    lighthouse: buildLighthouse,
    swings: buildSwings,
    market: buildMarket,
};

/* 島上的配置：高的放後面（-Z），矮的放前面，預設視角才不會互相擋住。
   2026-12-22 新增咖啡杯／海盜船後，整體略往外擴（×1.1）、島也放大（×1.12）。 */
const LAYOUT = {
    ferris: { x: -6.4, z: -5.0, rot: 0.35, scale: 0.92 },
    tower: { x: 0.4, z: -8.8, rot: 0, scale: 1 },
    lighthouse: { x: 6.4, z: -5.2, rot: 0, scale: 1 },
    balloon: { x: -9.3, z: 0.8, rot: 0, scale: 1 },
    coaster: { x: 8.6, z: 0.9, rot: 0, scale: 0.9 },
    haunted: { x: -2.4, z: -4.2, rot: 0.3, scale: 1 },
    market: { x: 3.3, z: -3.6, rot: -0.2, scale: 1 },
    carousel: { x: -4.6, z: 3.2, rot: 0, scale: 1 },
    lab: { x: 4.2, z: 3.8, rot: 0, scale: 1 },
    swings: { x: -8.9, z: 5.6, rot: 0, scale: 1 },
    pirate: { x: 9.0, z: 5.2, rot: -0.55, scale: 0.85 },
    teacups: { x: 0.6, z: 9.2, rot: 0, scale: 0.95 },
    train: { x: 5.6, z: 8.2, rot: -0.5, scale: 1 },
};

/* ─── 島、廣場、樹 ───────────────────────────────────────────────── */
// 噴泉上半（柱／碗／水滴）：聖誕期間聖誕樹立在水池中央，這三件先藏起來免得穿出樹身
const fountainTopParts = [];
function buildIsland() {
    const g = new THREE.Group();

    const island = part(
        lathe(
            [
                // 剖面一定要由下往上、兩端收在軸上：LatheGeometry 的面朝向是
                // 「phi 方向 × 剖面方向」，由上往下寫會讓頂面朝下、從上面看不到。
                [0, -0.7],
                [12.32, -0.62],
                [12.54, -0.22],
                [12.26, 0],
                [0, 0],
            ],
            64,
        ),
        PAPER,
        { ink: 0.045, cast: false },
    );
    g.add(island);

    const road = new THREE.Mesh(new THREE.RingGeometry(3.0, 4.1, 56), lam(PATH));
    road.rotation.x = -Math.PI / 2;
    road.position.y = 0.012;
    road.receiveShadow = true;
    g.add(road);

    const plaza = part(cyl(2.7, 2.75, 0.1, 44), PAPER, { ink: 0.025 });
    plaza.position.y = 0.05;
    g.add(plaza);

    const basin = part(cyl(1.15, 1.2, 0.3, 28), CREAM);
    basin.position.y = 0.25;
    g.add(basin);
    const water = part(cyl(1.0, 1.0, 0.06, 28), WATER, { ink: 0, cast: false });
    water.position.y = 0.4;
    g.add(water);
    const column = part(cyl(0.14, 0.18, 0.7, 12), PAPER, { ink: 0.025 });
    column.position.y = 0.75;
    g.add(column);
    const bowl = part(cyl(0.45, 0.2, 0.14, 20), PAPER, { ink: 0.025 });
    bowl.position.y = 1.15;
    g.add(bowl);
    const drop = part(sphere(0.14, 12, 10), WATER, { ink: 0.025 });
    drop.position.y = 1.32;
    g.add(drop);
    fountainTopParts.push(column, bowl, drop);

    const spots = [
        [245, 8.7, 1.0],
        [296, 8.8, 0.85],
        [345, 8.6, 1.05],
        [33, 8.8, 0.9],
        [89, 8.7, 1.0],
        [147, 8.6, 0.95],
        [195, 8.8, 0.9],
        [271, 4.4, 0.75],
        [110, 4.3, 0.7],
        [20, 4.4, 0.75],
    ];
    for (const [deg, r, s] of spots) {
        const a = (deg * Math.PI) / 180;
        const tree = new THREE.Group();
        const trunk = part(cyl(0.08, 0.1, 0.55, 8), TRUNK, { ink: 0.02 });
        trunk.position.y = 0.275;
        tree.add(trunk);
        const crown = part(new THREE.IcosahedronGeometry(0.46, 1), LEAF, { ink: 0.03, faceted: true });
        crown.material = FOLIAGE_MAT;
        crown.position.y = 0.85;
        tree.add(crown);
        const crown2 = part(new THREE.IcosahedronGeometry(0.3, 1), LEAF, { ink: 0.03, faceted: true });
        crown2.material = FOLIAGE_MAT;
        crown2.position.set(0.16, 1.22, 0.05);
        tree.add(crown2);
        tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        tree.scale.setScalar(s);
        tree.rotation.y = deg;
        g.add(tree);
    }

    return g;
}

/* ─── 啟動 ───────────────────────────────────────────────────────── */
export function initPark3D() {
    const section = document.querySelector('.park-map');
    const stage = section && section.querySelector('[data-park-stage]');
    const canvas = stage && stage.querySelector('[data-park-canvas]');
    if (!section || !stage || !canvas) return false;

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
        });
    } catch (err) {
        return false; // 沒有 WebGL → 維持 2D 卡片，呼叫端顯示備援提示
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.classList.add('park-map--3d');

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 2, 0.5, 200);

    /* ── 每次進來不同風格（2026-12-23 使用者指定）：6 套主題輪替，
       用 localStorage 記住上次那套、每次載入換下一套（第一次隨機）。
       一套主題＝天空時刻（釘住太陽位置）＋樹冠色＋設施色票（寫回 DOM
       CSS 變數，3D 與標籤同色）；聖誕主題額外把聖誕樹叫出來（與日期
       版聖誕並存，日期到了一樣有樹）。預覽模式不釘天空（env 優先）。 */
    const PARK_THEMES = [
        { id: 'sakura', name: '櫻花春日', skyHour: 10.2, foliage: 0xf0a8bc, palette: [['#f28bb4', '#fbd3e0'], ['#7fc8a9', '#d8efe2'], ['#f6c453', '#fdeec3'], ['#8fb8dd', '#d9e9f7'], ['#c3a6e0', '#e9def7'], ['#f49f7a', '#ffe0d1']] },
        { id: 'summer', name: '夏日晴空', skyHour: 13.5, foliage: 0x4e7d3a, palette: [['#e4572e', '#ffd9c7'], ['#17a398', '#c9efe9'], ['#f2b01e', '#ffedbe'], ['#2e86de', '#d3e7fd'], ['#d64570', '#ffd3e0'], ['#38b24d', '#d3f3da']] },
        { id: 'dusk', name: '金秋黃昏', skyHour: 17.6, foliage: 0xc96f2e, palette: [['#b3541e', '#f3d9b0'], ['#8c5a2b', '#ecd9b8'], ['#a63d40', '#f0cfc0'], ['#6b7f3e', '#e2e5c3'], ['#7a4a21', '#ecd3ae'], ['#935116', '#f3ddba']] },
        { id: 'night', name: '星空夜市', skyHour: 20.4, foliage: 0x2e4a3a, palette: [['#e05260', '#ffd9d9'], ['#2aa198', '#d2f0ec'], ['#f2a541', '#ffe9c4'], ['#5b8dd9', '#d9e8fb'], ['#e07a3f', '#ffdfc9'], ['#7fb069', '#e6f2d8']] },
        { id: 'xmas', name: '聖誕雪夜', skyHour: 16.8, foliage: 0x9db89a, palette: [['#c0392b', '#f6d9d3'], ['#1e7d4f', '#d3edda'], ['#d4a017', '#fbeec2'], ['#c0392b', '#f6d9d3'], ['#1e7d4f', '#d3edda'], ['#b8860b', '#f7ecc8']] },
        { id: 'dawn', name: '清晨薄霧', skyHour: 6.9, foliage: 0x7fae5f, palette: [['#7fb2d9', '#e3f0fa'], ['#f2c14e', '#fdf0cd'], ['#e88ca0', '#fbe0e6'], ['#7fc8a9', '#ddf2e7'], ['#a8b8e8', '#e6ebfb'], ['#f0a868', '#fdebd7']] },
        // 紙雕小鎮（2026-12-23 使用者指定加進來）：照《紙雕小鎮》遊戲的紙色——
        // 珊瑚、奶油黃、薄荷綠、天空藍、玫瑰粉，樹冠換紙感淺綠，天空釘在明亮的早上。
        { id: 'paper', name: '紙雕小鎮', skyHour: 9.8, foliage: 0x8fbf6f, palette: [['#e8836f', '#fbe3da'], ['#f2c14e', '#fdf0cd'], ['#8fc1a9', '#e2f0e8'], ['#87b5d6', '#e0edf7'], ['#e8a2b4', '#fae6ec'], ['#f0a868', '#fdebd7']] },
    ];
    const PARK_THEME = (() => {
        let idx = Math.floor(Math.random() * PARK_THEMES.length);
        try {
            const prev = parseInt(localStorage.getItem('donttalk-park-theme') || '', 10);
            if (Number.isFinite(prev)) idx = (prev + 1) % PARK_THEMES.length;
            localStorage.setItem('donttalk-park-theme', String(idx));
        } catch { /* 無痕模式等：拿不到 storage 就用隨機 */ }
        const t = PARK_THEMES[idx];
        const d = new Date();
        d.setHours(Math.floor(t.skyHour), Math.round((t.skyHour % 1) * 60), 0, 0);
        return { ...t, skyDate: d };
    })();
    {
        const chip = document.createElement('div');
        chip.className = 'park-theme-chip';
        chip.textContent = '這次風格：' + PARK_THEME.name;
        section.appendChild(chip);
    }

    const hemi = new THREE.HemisphereLight(0xfffaf0, 0xe8dcc6, 1.7);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.55);
    sun.position.set(8, 16, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -14;
    sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 14;
    sun.shadow.camera.bottom = -14;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 60;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);

    /* ── 時間 × 天氣環境 ──────────────────────────────────────────────
       狀態由 park-env.js 解析（本地時鐘 + Open-Meteo + 概略定位），這裡把狀態
       變成天空、太陽／月亮本體、星星、光線、霧、雲與雨雪。太陽／月亮位置由
       park-astro.js 依「絕對時間 × 經緯度」即時計算（連續軌跡、不是四段跳變），
       色盤則依太陽高度角連續混色：白天／金色時段（清晨或黃昏）／夜晚三組錨點
       依權重混合，所以高緯度冬天的低太陽、熱帶的近直射、南半球的反季節
       都會自然呈現；極圈永晝／永夜時高度角整天不跨零，權重就停在對應那側。
       天氣查到後會再收到一次 'park-env' 事件補上；查不到就維持只有時間變化。 */
    scene.fog = new THREE.Fog(0xf6efe2, 70, 160);

    const DEG = Math.PI / 180;
    const smoothstep = (a, b, x) => {
        const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
        return t * t * (3 - 2 * t);
    };

    /* 四組色盤錨點（day / dawn / dusk / night）。位置不再寫死在色盤裡：
       主光源位置一律由天文計算給，色盤只管顏色、強度與霧。 */
    const TOD_PALETTES = {
        dawn: { sunColor: 0xffd9a8, sunI: 1.2, hemiSky: 0xfff1dd, hemiGround: 0xe8dcc6, hemiI: 1.35, fog: 0xf3e0c2, fogNear: 55, fogFar: 135, skyTop: 0x8fb0dd, skyHorizon: 0xf8ddb0, glow: 0xffbe78, cloud: 0xffe9d2 },
        day: { sunColor: 0xfff4e0, sunI: 1.55, hemiSky: 0xfffaf0, hemiGround: 0xe8dcc6, hemiI: 1.7, fog: 0xf6efe2, fogNear: 70, fogFar: 160, skyTop: 0x6ea3da, skyHorizon: 0xf3ecd9, glow: 0xfff0c0, cloud: 0xffffff },
        dusk: { sunColor: 0xffab7a, sunI: 1.1, hemiSky: 0xffe3c4, hemiGround: 0xdcc4a4, hemiI: 1.2, fog: 0xf0bd96, fogNear: 50, fogFar: 125, skyTop: 0x595c96, skyHorizon: 0xffa25e, glow: 0xff8a3d, cloud: 0xffc2a0 },
        night: { sunColor: 0x9db8e8, sunI: 0.5, hemiSky: 0x8d9cc0, hemiGround: 0x3c3a4e, hemiI: 0.55, fog: 0x33324a, fogNear: 45, fogFar: 115, skyTop: 0x0e0e26, skyHorizon: 0x2e2c48, glow: 0x8fa8d8, cloud: 0x43466a },
    };
    const SKY_COLOR_KEYS = ['sunColor', 'hemiSky', 'hemiGround', 'fog', 'skyTop', 'skyHorizon', 'glow', 'cloud'];
    const SKY_NUM_KEYS = ['sunI', 'hemiI', 'fogNear', 'fogFar'];

    /** 太陽高度角 → 三組色盤的混合權重；金色時段依太陽方位（東=dawn／西=dusk）選錨點 */
    function skyWeights(altDeg, compassAzDeg) {
        return {
            day: smoothstep(6, 16, altDeg),
            golden: smoothstep(-7, -1, altDeg) * (1 - smoothstep(1, 7, altDeg)),
            night: 1 - smoothstep(-8, -2, altDeg),
            goldenKind: compassAzDeg < 180 ? 'dawn' : 'dusk',
        };
    }

    const _mixC = new THREE.Color();
    function mixSky(w) {
        const parts = [
            [TOD_PALETTES.day, w.day],
            [TOD_PALETTES[w.goldenKind], w.golden],
            [TOD_PALETTES.night, w.night],
        ];
        let total = w.day + w.golden + w.night;
        if (total < 1e-4) {
            parts.push([TOD_PALETTES.night, 1]);
            total = 1;
        }
        const colors = {};
        const nums = {};
        for (const key of SKY_COLOR_KEYS) {
            const c = new THREE.Color(0, 0, 0);
            for (const [p, wt] of parts) {
                _mixC.setHex(p[key]);
                c.r += _mixC.r * wt;
                c.g += _mixC.g * wt;
                c.b += _mixC.b * wt;
            }
            c.multiplyScalar(1 / total);
            colors[key] = c;
        }
        for (const key of SKY_NUM_KEYS) {
            let v = 0;
            for (const [p, wt] of parts) v += p[key] * wt;
            nums[key] = v / total;
        }
        return { colors, nums };
    }

    /* ── 季節植被：樹冠顏色依「當地季節日序」在關鍵幀之間連續插值 ──
       關鍵幀（localDoy：80≈當地春分、172≈夏至、266≈秋分、355≈冬至）：
       冬枯 → 初春嫩綠 → 櫻粉（短暫）→ 新綠 → 夏濃綠 → 初秋轉黃 →
       楓橘 → 楓紅 → 晚秋褐 → 冬枯。沒有四段硬切，跨半球由
       seasonLocalDoy() 先把日序平移半年，所以南半球自動相反。 */
    const FOLIAGE_STOPS = [
        [0, 0x77683f], [45, 0x71804a], [62, 0x7fae56], [80, 0x9cc46e],
        [95, 0xe3a6bd], [108, 0xa9bf62], [120, 0x79b657], [150, 0x5d9046],
        [172, 0x4e7d3a], [220, 0x55803f], [250, 0x69934a], [275, 0x9a9a48],
        [295, 0xd9822b], [312, 0xc25e33], [325, 0xa34d33], [345, 0x84643f], [365.25, 0x77683f],
    ];
    const _folA = new THREE.Color();
    const _folB = new THREE.Color();
    function foliageColorAt(sdoy, out) {
        let i = 0;
        while (i < FOLIAGE_STOPS.length - 2 && sdoy > FOLIAGE_STOPS[i + 1][0]) i++;
        const [d0, c0] = FOLIAGE_STOPS[i];
        const [d1, c1] = FOLIAGE_STOPS[i + 1];
        const t = Math.min(1, Math.max(0, (sdoy - d0) / (d1 - d0)));
        _folA.setHex(c0);
        _folB.setHex(c1);
        return out.copy(_folA).lerp(_folB, t * t * (3 - 2 * t));
    }
    /** 梯形窗：[a 起升, b 全強, c 衰減始, d 歸零] → 0–1（給季節粒子強度用） */
    function seasonWindow(x, a, b, c, d) {
        return smoothstep(a, b, x) * (1 - smoothstep(c, d, x));
    }
    /** 環狀距離（給跨年冬窗用，日序在 0/365.25 接縫處不斷裂） */
    function circDist(x, target) {
        const dd = Math.abs(x - target) % 365.25;
        return Math.min(dd, 365.25 - dd);
    }

    /** 高度角 + 方位角（SunCalc 慣例：南起算）→ 場景方向。場景約定：+X 東、-Z 北、+Z 南 */
    function dirFromAltAz(alt, azSouth, out) {
        const az = azSouth + Math.PI; // 轉羅盤方位：北 = 0、東 = π/2、南 = π
        const cosAlt = Math.cos(alt);
        out.set(Math.sin(az) * cosAlt, Math.sin(alt), -Math.cos(az) * cosAlt);
        return out;
    }

    /* ── 天空穹頂：漸層 + 地平線晚霞光帶（shader，不載外部貼圖） ── */
    const skyUniforms = {
        topColor: { value: new THREE.Color(0x6ea3da) },
        horizonColor: { value: new THREE.Color(0xf3ecd9) },
        glowColor: { value: new THREE.Color(0xfff0c0) },
        glowDir: { value: new THREE.Vector3(0, 1, 0) },
        glowStrength: { value: 0 },
    };
    const skyDome = new THREE.Mesh(
        new THREE.SphereGeometry(88, 32, 16),
        new THREE.ShaderMaterial({
            side: THREE.BackSide,
            depthWrite: false,
            uniforms: skyUniforms,
            vertexShader: `
                varying vec3 vDir;
                void main() {
                    vDir = position;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader: `
                uniform vec3 topColor;
                uniform vec3 horizonColor;
                uniform vec3 glowColor;
                uniform vec3 glowDir;
                uniform float glowStrength;
                varying vec3 vDir;
                void main() {
                    vec3 dir = normalize(vDir);
                    float h = dir.y;
                    float t = pow(clamp((h + 0.22) / 0.5, 0.0, 1.0), 0.75);
                    vec3 col = mix(horizonColor, topColor, t);
                    if (h < 0.0) col *= 1.0 - 0.18 * clamp(-h * 3.0, 0.0, 1.0);
                    vec3 flatDir = normalize(vec3(dir.x, 0.0, dir.z) + vec3(0.001, 0.0, 0.0));
                    vec3 flatGlow = normalize(vec3(glowDir.x, 0.0, glowDir.z) + vec3(0.001, 0.0, 0.0));
                    float az = max(dot(flatDir, flatGlow), 0.0);
                    float band = exp(-abs(h) * 5.0);
                    col += glowColor * (pow(az, 3.0) * band * glowStrength);
                    float sd = max(dot(dir, normalize(glowDir)), 0.0);
                    col += glowColor * (pow(sd, 20.0) * glowStrength * 0.3);
                    gl_FragColor = vec4(col, 1.0);
                    #include <colorspace_fragment>
                }`,
        }),
    );
    skyDome.frustumCulled = false;
    scene.add(skyDome);

    /* ── 太陽本體：canvas 畫的光暈 + 圓盤 + 墨線圈（紙模型語彙、零外部資源） ── */
    function makeSunTexture() {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 256;
        const ctx = cv.getContext('2d');
        const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
        g.addColorStop(0, 'rgba(255,238,190,0.85)');
        g.addColorStop(0.3, 'rgba(255,220,150,0.35)');
        g.addColorStop(1, 'rgba(255,215,140,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 256);
        ctx.beginPath();
        ctx.arc(128, 128, 45, 0, Math.PI * 2);
        ctx.fillStyle = '#fff6da';
        ctx.fill();
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(58,47,42,0.9)';
        ctx.stroke();
        const t = new THREE.CanvasTexture(cv);
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
    }
    const sunSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: makeSunTexture(), transparent: true, depthWrite: false, fog: false }),
    );
    sunSprite.visible = false;
    scene.add(sunSprite);

    /* ── 月亮本體：canvas 依月相逐次重畫（盈虧的 terminator 是半橢圓） ──
       北半球視角：上弦月亮右邊、下弦月亮左邊；南半球 flip 左右相反。 */
    const moonCanvas = document.createElement('canvas');
    moonCanvas.width = moonCanvas.height = 256;
    const moonTex = new THREE.CanvasTexture(moonCanvas);
    moonTex.colorSpace = THREE.SRGBColorSpace;
    let moonTexKey = -1;
    function drawMoonPhase(phase, flip) {
        const ctx = moonCanvas.getContext('2d');
        const cx = 128;
        const cy = 128;
        const r = 46;
        ctx.clearRect(0, 0, 256, 256);
        const g = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, 126);
        g.addColorStop(0, 'rgba(190,205,240,0.30)');
        g.addColorStop(1, 'rgba(190,205,240,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 256);
        ctx.save();
        if (flip) {
            ctx.translate(256, 0);
            ctx.scale(-1, 1);
        }
        // 未亮部：淡淡的地球光圓盤
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(168,182,214,0.30)';
        ctx.fill();
        // 亮部：外緣半圓 + terminator 半橢圓（k = cos(2π·phase)：朔 1、弦 0、望 -1）
        const k = Math.cos(2 * Math.PI * phase);
        const rx = Math.max(0.001, Math.abs(k) * r);
        ctx.beginPath();
        if (phase <= 0.5) {
            ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false); // 右半圓（上弦側）
            ctx.ellipse(cx, cy, rx, r, 0, Math.PI / 2, -Math.PI / 2, k > 0);
        } else {
            ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, true); // 左半圓（下弦側）
            ctx.ellipse(cx, cy, rx, r, 0, Math.PI / 2, -Math.PI / 2, k < 0);
        }
        ctx.closePath();
        ctx.fillStyle = '#f6ead2';
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = 'rgba(58,47,42,0.85)';
        ctx.stroke();
        moonTex.needsUpdate = true;
    }
    const moonSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: moonTex, transparent: true, depthWrite: false, fog: false }),
    );
    moonSprite.scale.set(12.5, 12.5, 1);
    moonSprite.visible = false;
    scene.add(moonSprite);

    /* ── 星場：Points + 小 shader（亮度不一、部分閃爍；reduced-motion 不閃） ── */
    const starUniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uTwinkle: { value: reduced ? 0 : 1 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    };
    const starField = (() => {
        const N = 1000;
        const pos = new Float32Array(N * 3);
        const size = new Float32Array(N);
        const phase = new Float32Array(N);
        const v = new THREE.Vector3();
        for (let i = 0; i < N; i++) {
            do {
                v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
            } while (v.lengthSq() > 1 || v.lengthSq() < 0.04);
            v.normalize();
            if (v.y < 0.03) v.y = Math.abs(v.y) + 0.03;
            v.normalize().multiplyScalar(84);
            pos[i * 3] = v.x;
            pos[i * 3 + 1] = v.y;
            pos[i * 3 + 2] = v.z;
            size[i] = Math.random() < 0.12 ? 2.8 + Math.random() * 1.2 : 1.2 + Math.random() * 0.9;
            phase[i] = Math.random() * 100;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
        const mat = new THREE.ShaderMaterial({
            uniforms: starUniforms,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            vertexShader: `
                attribute float aSize;
                attribute float aPhase;
                uniform float uTime;
                uniform float uTwinkle;
                uniform float uPixelRatio;
                varying float vTw;
                void main() {
                    vec4 mv = modelViewMatrix * vec4(position, 1.0);
                    float tw = 1.0 - uTwinkle * 0.4 * (0.5 + 0.5 * sin(uTime * (0.9 + fract(aPhase * 7.31) * 1.6) + aPhase * 39.0));
                    vTw = tw;
                    gl_PointSize = aSize * uPixelRatio * tw;
                    gl_Position = projectionMatrix * mv;
                }`,
            fragmentShader: `
                uniform float uOpacity;
                varying float vTw;
                void main() {
                    float d = length(gl_PointCoord - 0.5);
                    float a = smoothstep(0.5, 0.06, d) * uOpacity * vTw;
                    if (a < 0.004) discard;
                    gl_FragColor = vec4(1.0, 0.99, 0.94, a);
                    #include <colorspace_fragment>
                }`,
        });
        const pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false;
        pts.visible = false;
        scene.add(pts);
        return pts;
    })();

    /* ── 星座：目錄亮星用真實天文定位（RA/Dec → 地方恆星時 → 高度/方位），
       不是貼星圖。每幀在 updateSky() 裡重算位置；連線用 LineSegments，
       只在該星座主要星全升上地平線且天夠黑時淡入（加色混合，黑色=不可見）。 ── */
    const constUniforms = {
        uTime: { value: 0 },
        uTwinkle: { value: reduced ? 0 : 1 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    };
    const constStarIndex = new Map(ALL_STAR_IDS.map((id, i) => [id, i]));
    const CONST_R = 82; // 比隨機星場（84）略近、比日月 sprite（76）遠
    const cPos = new Float32Array(ALL_STAR_IDS.length * 3);
    const cAlpha = new Float32Array(ALL_STAR_IDS.length);
    const constGeo = new THREE.BufferGeometry();
    {
        const size = new Float32Array(ALL_STAR_IDS.length);
        const phase = new Float32Array(ALL_STAR_IDS.length);
        const color = new Float32Array(ALL_STAR_IDS.length * 3);
        ALL_STAR_IDS.forEach((id, i) => {
            const s = STARS[id];
            size[i] = starPointSize(s.mag);
            phase[i] = (i * 37.7) % 100;
            const t = s.tint || [1.0, 0.99, 0.94];
            color[i * 3] = t[0];
            color[i * 3 + 1] = t[1];
            color[i * 3 + 2] = t[2];
        });
        constGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3).setUsage(THREE.DynamicDrawUsage));
        constGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
        constGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
        constGeo.setAttribute('aAlpha', new THREE.BufferAttribute(cAlpha, 1).setUsage(THREE.DynamicDrawUsage));
        constGeo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    }
    const constPoints = new THREE.Points(
        constGeo,
        new THREE.ShaderMaterial({
            uniforms: constUniforms,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            vertexShader: `
                attribute float aSize;
                attribute float aPhase;
                attribute float aAlpha;
                attribute vec3 aColor;
                uniform float uTime;
                uniform float uTwinkle;
                uniform float uPixelRatio;
                varying float vA;
                varying vec3 vC;
                void main() {
                    vec4 mv = modelViewMatrix * vec4(position, 1.0);
                    float tw = 1.0 - uTwinkle * 0.22 * (0.5 + 0.5 * sin(uTime * (0.9 + fract(aPhase * 7.31) * 1.6) + aPhase * 39.0));
                    vA = aAlpha * tw;
                    vC = aColor;
                    gl_PointSize = aSize * uPixelRatio * tw;
                    gl_Position = projectionMatrix * mv;
                }`,
            fragmentShader: `
                varying float vA;
                varying vec3 vC;
                void main() {
                    float d = length(gl_PointCoord - 0.5);
                    float a = smoothstep(0.5, 0.05, d) * vA;
                    if (a < 0.004) discard;
                    gl_FragColor = vec4(vC, a);
                    #include <colorspace_fragment>
                }`,
        }),
    );
    constPoints.frustumCulled = false;
    constPoints.visible = false;
    scene.add(constPoints);

    // 連線：每段兩端點，顏色逐幀依「星座完整度 × 天黑程度」寫入（加色混合下黑=隱形）
    const constSegments = [];
    for (const c of CONSTELLATIONS) {
        for (const [a, b] of c.lines) constSegments.push({ c, a, b });
    }
    const linePos = new Float32Array(constSegments.length * 6);
    const lineCol = new Float32Array(constSegments.length * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3).setUsage(THREE.DynamicDrawUsage));
    lineGeo.setAttribute('color', new THREE.BufferAttribute(lineCol, 3).setUsage(THREE.DynamicDrawUsage));
    const constLines = new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        }),
    );
    constLines.frustumCulled = false;
    constLines.visible = false;
    scene.add(constLines);

    const _cDir = new THREE.Vector3();
    function updateConstellations(date, starOp) {
        const show = starOp > 0.015;
        constPoints.visible = show;
        constLines.visible = show;
        if (!show) return;
        // 每顆目錄星：RA/Dec → 高度/方位 → 場景位置；地平線附近淡出
        const altById = new Map();
        for (const id of ALL_STAR_IDS) {
            const s = STARS[id];
            const p = equatorialToAltAz(s.ra * 15 * DEG, s.dec * DEG, date, skyLat, skyLon);
            altById.set(id, p.altitude);
            dirFromAltAz(p.altitude, p.azimuth, _cDir);
            const i = constStarIndex.get(id);
            cPos[i * 3] = _cDir.x * CONST_R;
            cPos[i * 3 + 1] = _cDir.y * CONST_R;
            cPos[i * 3 + 2] = _cDir.z * CONST_R;
            cAlpha[i] = smoothstep(-1.5, 3.5, p.altitude / DEG) * Math.min(1, starOp * 1.25);
        }
        constGeo.attributes.position.needsUpdate = true;
        constGeo.attributes.aAlpha.needsUpdate = true;
        // 連線：星座最低星還在地平線下就不畫；整體亮度跟星場同一個 starOp（雲雨一起遮）
        const gateByConst = new Map();
        for (const c of CONSTELLATIONS) {
            let minAlt = Infinity;
            for (const id of c.stars) minAlt = Math.min(minAlt, altById.get(id) / DEG);
            gateByConst.set(c, smoothstep(-0.5, 4, minAlt) * starOp);
        }
        constSegments.forEach((seg, k) => {
            const gate = gateByConst.get(seg.c) || 0;
            const ia = constStarIndex.get(seg.a);
            const ib = constStarIndex.get(seg.b);
            linePos[k * 6] = cPos[ia * 3];
            linePos[k * 6 + 1] = cPos[ia * 3 + 1];
            linePos[k * 6 + 2] = cPos[ia * 3 + 2];
            linePos[k * 6 + 3] = cPos[ib * 3];
            linePos[k * 6 + 4] = cPos[ib * 3 + 1];
            linePos[k * 6 + 5] = cPos[ib * 3 + 2];
            const r = 0.34 * gate;
            const g = 0.44 * gate;
            const b = 0.72 * gate;
            lineCol[k * 6] = r;
            lineCol[k * 6 + 1] = g;
            lineCol[k * 6 + 2] = b;
            lineCol[k * 6 + 3] = r;
            lineCol[k * 6 + 4] = g;
            lineCol[k * 6 + 5] = b;
        });
        lineGeo.attributes.position.needsUpdate = true;
        lineGeo.attributes.color.needsUpdate = true;
    }


    /* ── 節日彩蛋：全部程式內建產生（低多邊形＋canvas 自繪 sprite，不載外部素材）。
       哪天是節日由 park-env 依訪客當地日期判定（env.festival），這裡只負責
       「怎麼呈現」：地面擺設整天在，天上飛的（雪橇／嫦娥／蝙蝠／煙火）要等
       太陽落下才出現；平日 festivalId 是 null、整組不顯示。
       reduced-motion：festClock 不推進 → 飛的停在半途靜態呈現，煙火不放。 ── */
    let festivalId = null;
    let termId = null;
    let festClock = 0;
    let lastSunAltDeg = 90;
    let lastMoonAltDeg = -90;

    function makeGlowTexture() {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 128;
        const ctx = cv.getContext('2d');
        const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(0.35, 'rgba(255,255,255,0.42)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(cv);
    }
    const glowTex = makeGlowTexture();
    // 節日彩蛋的光暈要跟著園區燈光一起開關（見 applyLampLevel）：在這裡登記，
    // 入夜 lampLevel=1 才全亮、白天 lampLevel=0 自動熄掉。
    const festGlowMats = [];
    function glowSprite(color, scale, opacity) {
        const s = new THREE.Sprite(
            new THREE.SpriteMaterial({
                map: glowTex,
                color,
                transparent: true,
                opacity,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            }),
        );
        s.scale.set(scale, scale, 1);
        return s;
    }
    const SILHOUETTE = new THREE.MeshBasicMaterial({ color: 0x141b31 });

    // ── 聖誕：雪橇（夜）＋聖誕樹（整天） ──
    const santaGroup = (() => {
        const g = new THREE.Group();
        const red = new THREE.MeshBasicMaterial({ color: 0x9c2b23 });
        const white = new THREE.MeshBasicMaterial({ color: 0xe9edf5 });
        function reindeer(front) {
            const d = new THREE.Group();
            const body = new THREE.Mesh(box(0.34, 0.4, 0.9), SILHOUETTE);
            body.position.y = 0.62;
            d.add(body);
            for (const [lx, lz, rot] of [
                [-0.11, 0.3, 0.5],
                [0.11, 0.3, 0.5],
                [-0.11, -0.3, -0.5],
                [0.11, -0.3, -0.5],
            ]) {
                const leg = new THREE.Mesh(box(0.07, 0.55, 0.07), SILHOUETTE);
                leg.position.set(lx, 0.28, lz);
                leg.rotation.x = rot;
                d.add(leg);
            }
            const neck = new THREE.Mesh(box(0.15, 0.5, 0.15), SILHOUETTE);
            neck.position.set(0, 0.95, 0.48);
            neck.rotation.x = -0.55;
            d.add(neck);
            const head = new THREE.Mesh(box(0.19, 0.2, 0.44), SILHOUETTE);
            head.position.set(0, 1.18, 0.66);
            d.add(head);
            for (const s of [-1, 1]) {
                const antler = new THREE.Mesh(cone(0.03, 0.4, 6), SILHOUETTE);
                antler.position.set(0.09 * s, 1.42, 0.58);
                antler.rotation.z = -0.5 * s;
                d.add(antler);
            }
            if (front) {
                const nose = new THREE.Mesh(sphere(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff4038 }));
                nose.position.set(0, 1.16, 0.9);
                d.add(nose);
                const glow = glowSprite(0xff5040, 1.1, 0.85);
                glow.position.copy(nose.position);
                d.add(glow);
                festGlowMats.push({ mat: glow.material, base: 0.85 });
            }
            return d;
        }
        const deerA = reindeer(true);
        deerA.position.z = 2.3;
        g.add(deerA);
        const deerB = reindeer(false);
        deerB.position.z = 1.15;
        g.add(deerB);
        const sleigh = new THREE.Group();
        const tub = new THREE.Mesh(box(0.9, 0.42, 1.5), SILHOUETTE);
        tub.position.y = 0.45;
        sleigh.add(tub);
        const back = new THREE.Mesh(box(0.9, 0.55, 0.12), SILHOUETTE);
        back.position.set(0, 0.85, -0.72);
        back.rotation.x = 0.25;
        sleigh.add(back);
        const runner = new THREE.Mesh(box(1.02, 0.06, 2.0), SILHOUETTE);
        runner.position.y = 0.06;
        sleigh.add(runner);
        const curl = new THREE.Mesh(cone(0.09, 0.5, 8), SILHOUETTE);
        curl.position.set(0, 0.22, 1.05);
        curl.rotation.x = 2.2;
        sleigh.add(curl);
        const sack = new THREE.Mesh(sphere(0.3, 10, 8), red);
        sack.scale.set(1, 0.8, 1);
        sack.position.set(0.15, 0.85, -0.35);
        sleigh.add(sack);
        const santaBody = new THREE.Mesh(cone(0.36, 0.85, 12), red);
        santaBody.position.set(0, 1.0, -0.55);
        sleigh.add(santaBody);
        const beard = new THREE.Mesh(cone(0.16, 0.4, 10), white);
        beard.position.set(0, 1.32, -0.38);
        beard.rotation.x = 2.9;
        sleigh.add(beard);
        const sHead = new THREE.Mesh(sphere(0.19, 12, 10), SILHOUETTE);
        sHead.position.set(0, 1.52, -0.5);
        sleigh.add(sHead);
        const hat = new THREE.Mesh(cone(0.17, 0.42, 10), red);
        hat.position.set(0, 1.78, -0.52);
        hat.rotation.x = 0.35;
        sleigh.add(hat);
        sleigh.position.z = -1.1;
        g.add(sleigh);
        // 紅光軌跡：身後一片漸層光帶（canvas 漸層貼圖、加色混合）
        const trailCv = document.createElement('canvas');
        trailCv.width = 256;
        trailCv.height = 16;
        const tctx = trailCv.getContext('2d');
        const tg = tctx.createLinearGradient(0, 0, 256, 0);
        tg.addColorStop(0, 'rgba(255,70,50,0)');
        tg.addColorStop(1, 'rgba(255,70,50,0.55)');
        tctx.fillStyle = tg;
        tctx.fillRect(0, 0, 256, 16);
        const trail = new THREE.Mesh(
            new THREE.PlaneGeometry(9, 0.55),
            new THREE.MeshBasicMaterial({
                map: new THREE.CanvasTexture(trailCv),
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                side: THREE.DoubleSide,
            }),
        );
        trail.rotation.x = -Math.PI / 2;
        trail.rotation.z = Math.PI / 2;
        trail.position.set(0, 0.5, -6.4);
        g.add(trail);
        g.scale.setScalar(1.35);
        g.visible = false;
        scene.add(g);
        return g;
    })();

    const xmasTree = (() => {
        const g = new THREE.Group();
        const trunk = part(cyl(0.13, 0.19, 0.7, 10), 0x7a5230);
        trunk.position.y = 0.35;
        g.add(trunk);
        const tiers = [
            [1.08, 1.15, 1.05],
            [0.82, 1.0, 1.75],
            [0.54, 0.85, 2.38],
        ];
        for (const [r, h, y] of tiers) {
            const c = part(cone(r, h, 14), 0x2e6b3e);
            c.position.y = y;
            g.add(c);
        }
        const ornColors = [0xff5252, 0xffd166, 0x6ec3ff, 0xff8fab];
        const ornSpots = [
            [0.62, 0.95, 0.55], [-0.7, 1.0, 0.4], [0.3, 0.9, -0.75], [-0.35, 1.15, -0.6],
            [0.5, 1.62, 0.35], [-0.48, 1.7, 0.3], [0.15, 1.6, -0.55], [0.3, 2.25, 0.25], [-0.28, 2.3, -0.2],
        ];
        const orns = [];
        ornSpots.forEach(([x, y, z], i) => {
            const o = new THREE.Mesh(sphere(0.075, 8, 8), new THREE.MeshBasicMaterial({ color: ornColors[i % 4] }));
            o.position.set(x, y, z);
            o.userData.base = new THREE.Color(ornColors[i % 4]);
            g.add(o);
            orns.push(o);
        });
        const star = new THREE.Mesh(cone(0.17, 0.36, 4), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
        star.position.y = 2.95;
        g.add(star);
        const glow = glowSprite(0xffd166, 0.9, 0.6);
        glow.position.y = 2.95;
        g.add(glow);
        festGlowMats.push({ mat: glow.material, base: 0.6 });
        // 粒子光帶：沿樹身螺旋的亮點（粒子聖誕樹的動態感；150 點、加色混合，成本低）
        const sparkN = 150;
        const sparkPos = new Float32Array(sparkN * 3);
        const sparkCol = new Float32Array(sparkN * 3);
        const sparkPalette = [new THREE.Color(0xffd166), new THREE.Color(0xff5252), new THREE.Color(0xfff3d6), new THREE.Color(0x6ec3ff)];
        for (let i = 0; i < sparkN; i++) {
            const t = i / sparkN;
            const y = 0.72 + t * 2.05;
            const r = 1.18 * (1 - (y - 0.6) / 2.7) + 0.05;
            const a = t * Math.PI * 10 + 0.6;
            sparkPos[i * 3] = Math.cos(a) * r;
            sparkPos[i * 3 + 1] = y;
            sparkPos[i * 3 + 2] = Math.sin(a) * r;
            const c = sparkPalette[i % sparkPalette.length];
            sparkCol[i * 3] = c.r;
            sparkCol[i * 3 + 1] = c.g;
            sparkCol[i * 3 + 2] = c.b;
        }
        const sparkGeo = new THREE.BufferGeometry();
        sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
        sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
        const sparkles = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
            size: 0.085, map: glowTex, vertexColors: true, transparent: true,
            depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
        }));
        g.add(sparkles);
        g.userData.xmas = { star, orns, sparkles };
        // 立在島中央噴泉水池裡（2026-12-22 他指定）：樹底半徑 1.08 剛好收進池緣 1.15 內
        g.position.set(0, 0.38, 0);
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // ── 中秋：嫦娥＋玉兔剪影 sprite（飛向月亮） ──
    const changeSprite = (() => {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 256;
        const ctx = cv.getContext('2d');
        // 身後一圈淡淡月暈，剪影在深色夜空裡才讀得出來
        const halo = ctx.createRadialGradient(118, 118, 8, 118, 118, 118);
        halo.addColorStop(0, 'rgba(198,214,255,0.20)');
        halo.addColorStop(1, 'rgba(198,214,255,0)');
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = '#1d2a4a';
        ctx.strokeStyle = '#1d2a4a';
        // 衣袖與裙擺
        ctx.beginPath();
        ctx.moveTo(104, 78);
        ctx.bezierCurveTo(70, 96, 52, 150, 44, 208);
        ctx.bezierCurveTo(80, 196, 96, 210, 118, 224);
        ctx.bezierCurveTo(128, 186, 130, 130, 128, 84);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(126, 84);
        ctx.bezierCurveTo(152, 92, 168, 112, 176, 138);
        ctx.bezierCurveTo(152, 138, 136, 122, 128, 104);
        ctx.closePath();
        ctx.fill();
        // 頭與髮髻
        ctx.beginPath();
        ctx.arc(112, 62, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(118, 46, 6, 0, Math.PI * 2);
        ctx.fill();
        // 飄帶
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(122, 96);
        ctx.bezierCurveTo(160, 84, 190, 66, 214, 40);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(124, 112);
        ctx.bezierCurveTo(158, 110, 186, 100, 206, 84);
        ctx.stroke();
        // 玉兔（月光白、搗藥）：在嫦娥右下方
        ctx.fillStyle = '#e9edf8';
        ctx.beginPath();
        ctx.ellipse(186, 196, 15, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(197, 180, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(193, 158, 3.2, 13, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(203, 157, 3.2, 13, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(160, 198, 4, 14);
        ctx.beginPath();
        ctx.moveTo(154, 212);
        ctx.lineTo(172, 212);
        ctx.lineTo(168, 224);
        ctx.lineTo(158, 224);
        ctx.closePath();
        ctx.fill();
        const tex = new THREE.CanvasTexture(cv);
        const s = new THREE.Sprite(
            new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 }),
        );
        s.scale.set(9, 9, 1);
        s.visible = false;
        scene.add(s);
        return s;
    })();

    // ── 燈籠（中秋琥珀／春節紅，共用一組） ──
    const lanternMat = new THREE.MeshBasicMaterial({ color: 0xff9a3c });
    const lanternGroup = (() => {
        const g = new THREE.Group();
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + 0.39;
            const one = new THREE.Group();
            const body = new THREE.Mesh(sphere(0.3, 12, 10), lanternMat);
            body.scale.y = 0.8;
            one.add(body);
            const cap = new THREE.Mesh(cyl(0.13, 0.13, 0.07, 8), SILHOUETTE);
            cap.position.y = 0.27;
            one.add(cap);
            const glow = glowSprite(0xffffff, 1.35, 0.4);
            glow.material = glow.material.clone();
            glow.material.color.setHex(0xff9a3c);
            one.add(glow);
            festGlowMats.push({ mat: glow.material, base: 0.4 });
            one.position.set(Math.cos(a) * 9.6, 2.3, Math.sin(a) * 9.6);
            one.userData.baseY = 2.3;
            one.userData.phase = i * 0.9;
            g.add(one);
        }
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // ── 萬聖節：南瓜燈＋蝙蝠 ──
    const pumpkinGroup = (() => {
        const g = new THREE.Group();
        const dark = new THREE.MeshBasicMaterial({ color: 0x1d1420 });
        const spots = [
            [6.5, 6.8], [-7.4, 4.6], [-5.2, -7.6], [8.2, -3.4], [2.8, 9.0],
        ];
        for (const [x, z] of spots) {
            const p = new THREE.Group();
            const body = part(sphere(0.55, 14, 12), 0xe07b24);
            body.scale.y = 0.78;
            body.position.y = 0.43;
            p.add(body);
            const stem = part(cone(0.09, 0.24, 8), 0x5a4632);
            stem.position.y = 0.92;
            p.add(stem);
            for (const s of [-1, 1]) {
                const eye = new THREE.Mesh(cone(0.1, 0.18, 4), dark);
                eye.position.set(0.17 * s, 0.55, 0.5);
                eye.rotation.x = Math.PI / 2;
                p.add(eye);
            }
            const mouth = new THREE.Mesh(box(0.36, 0.08, 0.04), dark);
            mouth.position.set(0, 0.3, 0.52);
            p.add(mouth);
            const glow = glowSprite(0xff9a3c, 1.6, 0.4);
            glow.position.set(0, 0.45, 0.75);
            p.add(glow);
            festGlowMats.push({ mat: glow.material, base: 0.4 });
            p.position.set(x, 0, z);
            p.lookAt(x * 2, 0, z * 2);
            g.add(p);
        }
        g.visible = false;
        scene.add(g);
        return g;
    })();

    const batGroup = (() => {
        const g = new THREE.Group();
        const wingMat = new THREE.MeshBasicMaterial({ color: 0x191426, side: THREE.DoubleSide });
        for (let i = 0; i < 4; i++) {
            const bat = new THREE.Group();
            const body = new THREE.Mesh(box(0.16, 0.1, 0.32), wingMat);
            bat.add(body);
            const wings = [];
            for (const s of [-1, 1]) {
                const pivot = new THREE.Group();
                const wingGeo = new THREE.PlaneGeometry(0.62, 0.24);
                wingGeo.translate(0.31, 0, 0);
                const wing = new THREE.Mesh(wingGeo, wingMat);
                pivot.add(wing);
                pivot.position.x = 0.08 * s;
                if (s < 0) pivot.rotation.y = Math.PI;
                bat.add(pivot);
                wings.push(pivot);
            }
            bat.userData = {
                r: 13 + i * 1.8,
                h: 8.5 + (i % 3) * 1.1,
                speed: (0.13 + i * 0.03) * (i % 2 ? -1 : 1),
                phase: i * 1.7,
                wings,
            };
            g.add(bat);
        }
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // ── 跨年煙火：單一 Points 池（480 粒）輪流放 ──
    const FW_MAX = 480;
    const fwPos = new Float32Array(FW_MAX * 3);
    const fwCol = new Float32Array(FW_MAX * 3);
    const fwVel = new Float32Array(FW_MAX * 3);
    const fwLife = new Float32Array(FW_MAX);
    const fwMaxLife = new Float32Array(FW_MAX);
    const fwBaseCol = new Float32Array(FW_MAX * 3);
    for (let i = 0; i < FW_MAX; i++) fwPos[i * 3 + 1] = -999;
    const fwGeo = new THREE.BufferGeometry();
    fwGeo.setAttribute('position', new THREE.BufferAttribute(fwPos, 3).setUsage(THREE.DynamicDrawUsage));
    fwGeo.setAttribute('color', new THREE.BufferAttribute(fwCol, 3).setUsage(THREE.DynamicDrawUsage));
    const fwPoints = new THREE.Points(
        fwGeo,
        new THREE.PointsMaterial({
            size: 0.7,
            vertexColors: true,
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        }),
    );
    fwPoints.frustumCulled = false;
    fwPoints.visible = false;
    scene.add(fwPoints);
    let fwCursor = 0;
    let fwWait = 1.2;
    const FW_COLORS = [0xffd166, 0xff6b6b, 0x7be495, 0x6ec3ff, 0xff8fab, 0xffffff];
    const _fwDir = new THREE.Vector3();
    const _fwC = new THREE.Color();
    function spawnFirework() {
        dirFromAltAz((10 + Math.random() * 10) * DEG, (Math.random() * 2.4 - 1.2), _fwDir);
        _fwC.setHex(FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)]);
        const cx = _fwDir.x * 60;
        const cy = _fwDir.y * 60;
        const cz = _fwDir.z * 60;
        for (let n = 0; n < 80; n++) {
            const i = fwCursor;
            fwCursor = (fwCursor + 1) % FW_MAX;
            const th = Math.random() * Math.PI * 2;
            const ph = Math.acos(2 * Math.random() - 1);
            const sp = 3.4 + Math.random() * 2.4;
            fwVel[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
            fwVel[i * 3 + 1] = Math.cos(ph) * sp + 1.2;
            fwVel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
            fwPos[i * 3] = cx;
            fwPos[i * 3 + 1] = cy;
            fwPos[i * 3 + 2] = cz;
            fwBaseCol[i * 3] = _fwC.r;
            fwBaseCol[i * 3 + 1] = _fwC.g;
            fwBaseCol[i * 3 + 2] = _fwC.b;
            fwLife[i] = fwMaxLife[i] = 1.5 + Math.random() * 0.9;
        }
    }

    /* ── 擴充節日（第二批）：沿用既有系統拼裝——sprite／glow／part 紙模型／Points 池，
       不為每個節日寫新引擎。位置與動畫在 updateFestivals() 裡統一處理。 ── */

    // 情人節：愛心 sprite（canvas 自繪）緩緩上升
    const heartsGroup = (() => {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 128;
        const ctx = cv.getContext('2d');
        ctx.translate(64, 62);
        ctx.beginPath();
        ctx.moveTo(0, 34);
        ctx.bezierCurveTo(-52, 2, -40, -38, -14, -38);
        ctx.bezierCurveTo(-4, -38, 0, -30, 0, -24);
        ctx.bezierCurveTo(0, -30, 4, -38, 14, -38);
        ctx.bezierCurveTo(40, -38, 52, 2, 0, 34);
        ctx.closePath();
        ctx.fillStyle = '#f272a1';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(58,47,42,0.85)';
        ctx.stroke();
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        const g = new THREE.Group();
        const spots = [
            [-6.2, 3.4], [5.4, 5.8], [-2.4, 7.6], [7.8, 0.6], [-8.4, -1.8], [3.1, -6.4],
            [-4.8, -5.2], [8.6, -4.4], [0.8, 8.8], [-7.6, 6.2], [6.4, -7.8], [-1.2, -8.6],
        ];
        spots.forEach(([x, z], i) => {
            const s = new THREE.Sprite(
                new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 }),
            );
            const sc = 0.55 + (i % 4) * 0.14;
            s.scale.set(sc, sc, 1);
            s.userData = { x, z, off: i * 0.83, sway: 0.4 + (i % 3) * 0.2 };
            g.add(s);
        });
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // 元宵：燈謎牌（小木牌掛在廣場邊，canvas 寫「謎」字）＋燈籠組共用（見 updateFestivals）
    const riddleGroup = (() => {
        const cv = document.createElement('canvas');
        cv.width = 128;
        cv.height = 96;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#f7ead2';
        ctx.fillRect(0, 0, 128, 96);
        ctx.strokeStyle = '#3a2f2a';
        ctx.lineWidth = 5;
        ctx.strokeRect(4, 4, 120, 88);
        ctx.fillStyle = '#b23a2e';
        ctx.font = 'bold 52px serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('謎', 64, 52);
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        const g = new THREE.Group();
        for (const deg of [35, 145, 215, 325]) {
            const a = (deg * Math.PI) / 180;
            const one = new THREE.Group();
            const post = part(cyl(0.04, 0.05, 1.6, 8), TRUNK, { ink: 0 });
            post.position.y = 0.8;
            one.add(post);
            const board = new THREE.Mesh(
                new THREE.PlaneGeometry(0.66, 0.5),
                new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }),
            );
            board.position.y = 1.45;
            one.add(board);
            one.position.set(Math.cos(a) * 4.75, 0, Math.sin(a) * 4.75);
            one.lookAt(0, 0, 0);
            g.add(one);
        }
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // 兒童節：彩旗串（兩條）＋彩色氣球
    const buntingGroup = (() => {
        const g = new THREE.Group();
        const flagColors = [0xc44536, 0xf9c74f, 0x6a8c4f, 0x4a7fb5, 0xf272a1];
        const triShape = new THREE.Shape();
        triShape.moveTo(-0.17, 0);
        triShape.lineTo(0.17, 0);
        triShape.lineTo(0, -0.38);
        triShape.closePath();
        const triGeo = new THREE.ShapeGeometry(triShape);
        function stringOf(p0, p1, sag, n) {
            const pts = [];
            for (let i = 0; i <= 16; i++) {
                const t = i / 16;
                const p = p0.clone().lerp(p1, t);
                p.y -= Math.sin(t * Math.PI) * sag;
                pts.push(p);
            }
            const rope = new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(pts),
                new THREE.LineBasicMaterial({ color: INK }),
            );
            g.add(rope);
            for (let i = 1; i < n; i++) {
                const t = i / n;
                const p = p0.clone().lerp(p1, t);
                p.y -= Math.sin(t * Math.PI) * sag;
                const f = new THREE.Mesh(triGeo, new THREE.MeshBasicMaterial({ color: flagColors[i % 5], side: THREE.DoubleSide }));
                f.position.copy(p);
                g.add(f);
            }
        }
        stringOf(V(-6.8, 3.6, 6.4), V(6.8, 3.6, 6.4), 0.7, 11);
        stringOf(V(-7.6, 3.3, -3.4), V(7.6, 3.3, -3.4), 0.6, 11);
        g.visible = false;
        scene.add(g);
        return g;
    })();
    const balloonGroup = (() => {
        const g = new THREE.Group();
        const colors = [0xc44536, 0xf9c74f, 0x4a7fb5, 0xf272a1, 0x6a8c4f, 0xff8c42];
        const spots = [
            [-5.6, 4.4], [6.2, 3.2], [-3.4, -6.2], [4.6, -5.4], [0.4, 7.4], [-7.8, -0.6],
        ];
        spots.forEach(([x, z], i) => {
            const b = new THREE.Group();
            const body = part(sphere(0.34, 12, 10), colors[i % 6], { ink: 0.025 });
            body.scale.y = 1.15;
            body.position.y = 2.5;
            b.add(body);
            b.add(strut(V(0, 0, 0), V(0, 2.2, 0), 0.012, INK));
            b.position.set(x, 0, z);
            b.userData = { phase: i * 1.13 };
            g.add(b);
        });
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // 母親節康乃馨（粉）／重陽菊花（黃）：廣場邊一圈小花球，共用 builder
    function flowerRing(radius, count, c1, c2, y = 0.16) {
        const g = new THREE.Group();
        for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2 + 0.2;
            const f = part(new THREE.IcosahedronGeometry(0.15 + (i % 3) * 0.03, 0), i % 2 ? c1 : c2, {
                ink: 0.015,
                faceted: true,
                cast: false,
            });
            f.position.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
            g.add(f);
        }
        g.visible = false;
        scene.add(g);
        return g;
    }
    const carnationGroup = flowerRing(3.35, 16, 0xf2a7c3, 0xe77fa2);
    const chrysGroup = flowerRing(5.7, 18, 0xf2c230, 0xe8a91c);

    // 端午：龍舟（前景水面滑過）＋粽子艾草小擺設
    const boatWater = (() => {
        // 島前緣水道：貼在島頂前緣的弧形水帶（預設視角取景內，船才看得到）
        const m = new THREE.Mesh(
            new THREE.RingGeometry(7.55, 9.62, 48, 1, Math.PI * 1.5 - 0.52, 1.04),
            new THREE.MeshLambertMaterial({ color: WATER, transparent: true, opacity: 0.88 }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.set(0, 0.02, 0);
        m.visible = false;
        scene.add(m);
        return m;
    })();
    const boatGroup = (() => {
        const g = new THREE.Group();
        const hullM = part(box(4.8, 0.42, 0.78), 0xb8452c, { ink: 0.03 });
        hullM.position.y = 0.32;
        g.add(hullM);
        const trim = part(box(4.85, 0.09, 0.82), GOLD, { ink: 0 });
        trim.position.y = 0.5;
        g.add(trim);
        for (const s of [-1, 1]) {
            const tip = part(cone(0.24, 1.0, 8), 0xb8452c, { ink: 0.025 });
            tip.position.set(2.75 * s, 0.62, 0);
            tip.rotation.z = -1.05 * s;
            g.add(tip);
        }
        // 龍頭（船頭，朝 +X 行進方向）
        const head = new THREE.Group();
        const snout = part(box(0.55, 0.3, 0.34), 0x3f7d4e, { ink: 0.03 });
        snout.position.set(0.1, 0.15, 0);
        head.add(snout);
        const jaw = part(box(0.42, 0.1, 0.3), 0xc44536, { ink: 0.02 });
        jaw.position.set(0.14, -0.08, 0);
        head.add(jaw);
        for (const s of [-1, 1]) {
            const horn = part(cone(0.06, 0.42, 6), GOLD, { ink: 0 });
            horn.position.set(-0.18, 0.38, 0.12 * s);
            horn.rotation.z = 0.5;
            head.add(horn);
            const eye = new THREE.Mesh(sphere(0.055, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
            eye.position.set(0.05, 0.28, 0.19 * s);
            head.add(eye);
        }
        const crest = part(sphere(0.13, 8, 8), 0xc44536, { ink: 0.02 });
        crest.position.set(-0.12, 0.34, 0);
        head.add(crest);
        head.position.set(3.15, 0.78, 0);
        g.add(head);
        // 鼓手與槳手（簡化小圓點）＋鼓
        const drum = part(cyl(0.2, 0.2, 0.24, 10), 0xc44536, { ink: 0.02 });
        drum.rotation.x = Math.PI / 2;
        drum.position.set(1.9, 0.72, 0);
        g.add(drum);
        for (let i = 0; i < 5; i++) {
            for (const s of [-1, 1]) {
                const p = part(sphere(0.11, 8, 8), i % 2 ? 0x4a7fb5 : 0xf9c74f, { ink: 0.015, cast: false });
                p.position.set(1.2 - i * 0.62, 0.66, 0.3 * s);
                g.add(p);
            }
        }
        g.position.set(0, 0.04, 8.6);
        g.scale.setScalar(0.85);
        g.visible = false;
        scene.add(g);
        return g;
    })();
    const zongziGroup = (() => {
        const g = new THREE.Group();
        const plate = part(cyl(0.52, 0.42, 0.09, 14), PAPER, { ink: 0.02 });
        plate.position.y = 0.05;
        g.add(plate);
        for (const [x, z, r] of [[-0.16, 0.08, 0.4], [0.18, 0.12, 2.2], [0.02, -0.2, 1.2]]) {
            const z1 = part(cone(0.21, 0.34, 4), 0x5d8a44, { ink: 0.02 });
            z1.position.set(x, 0.26, z);
            z1.rotation.y = r;
            g.add(z1);
        }
        for (let i = 0; i < 3; i++) {
            const herb = part(cone(0.07, 0.5, 6), 0x74985a, { ink: 0.01, cast: false });
            herb.position.set(0.75, 0.25, -0.3 + i * 0.28);
            herb.rotation.z = 0.16 * (i - 1);
            g.add(herb);
        }
        g.position.set(5.9, 0.02, 4.6);
        g.visible = false;
        scene.add(g);
        return g;
    })();

    // 七夕：鵲橋——一道星塵弧跨過夜空（位置固定在穹頂，亮度在 updateFestivals 依夜色調）
    const bridgePts = (() => {
        const N = 150;
        const pos = new Float32Array(N * 3);
        const v = new THREE.Vector3();
        for (let i = 0; i < N; i++) {
            const t = i / (N - 1);
            const az = -1.15 + 2.3 * t;
            const alt = (16 + 40 * Math.sin(t * Math.PI)) * (Math.PI / 180);
            dirFromAltAz(alt, az, v);
            v.multiplyScalar(80);
            pos[i * 3] = v.x + (Math.random() - 0.5) * 2.4;
            pos[i * 3 + 1] = Math.max(2, v.y + (Math.random() - 0.5) * 2.0);
            pos[i * 3 + 2] = v.z + (Math.random() - 0.5) * 2.4;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(
            geo,
            new THREE.PointsMaterial({
                color: 0xcfe0ff,
                size: 0.55,
                transparent: true,
                opacity: 0,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            }),
        );
        pts.frustumCulled = false;
        pts.visible = false;
        scene.add(pts);
        return pts;
    })();

    // 冬至：湯圓碗（廣場邊小桌上，暖光登記進 festGlowMats 跟園燈一起亮）
    const tangyuanGroup = (() => {
        const g = new THREE.Group();
        const stool = part(box(0.7, 0.3, 0.7), WOOD, { ink: 0.02 });
        stool.position.y = 0.15;
        g.add(stool);
        const bowl = part(cyl(0.42, 0.24, 0.26, 14), 0xc44536, { ink: 0.025 });
        bowl.position.y = 0.43;
        g.add(bowl);
        for (const [x, z] of [[-0.14, 0.05], [0.12, -0.08], [0.02, 0.14], [-0.05, -0.15], [0.16, 0.12]]) {
            const ball = part(sphere(0.095, 10, 8), 0xfffaf0, { ink: 0.01, cast: false });
            ball.position.set(x, 0.56, z);
            g.add(ball);
        }
        const glow = glowSprite(0xffc98a, 1.5, 0.45);
        glow.position.y = 0.7;
        g.add(glow);
        festGlowMats.push({ mat: glow.material, base: 0.45 });
        g.position.set(2.4, 0.02, 7.4);
        g.visible = false;
        scene.add(g);
        return g;
    })();

    /* ── 季節粒子池（春花瓣／秋落葉／冬飄雪共用一個 Points 池，模式互斥取最強者）──
       模式與強度在 updateSky 依「當地季節日序 × 緯度 × 天氣」連續算；位置在 step()
       更新（下落＋搖擺）。reduced-motion 時整池隱藏（跟雨雪粒子同一慣例）。 */
    const SEASON_N = 240;
    const seasonPos = new Float32Array(SEASON_N * 3);
    const seasonSeed = new Float32Array(SEASON_N);
    for (let i = 0; i < SEASON_N; i++) {
        const r = Math.sqrt(Math.random()) * 12;
        const a = Math.random() * Math.PI * 2;
        seasonPos[i * 3] = Math.cos(a) * r;
        seasonPos[i * 3 + 1] = Math.random() * 12;
        seasonPos[i * 3 + 2] = Math.sin(a) * r;
        seasonSeed[i] = Math.random() * 100;
    }
    const seasonGeo = new THREE.BufferGeometry();
    seasonGeo.setAttribute('position', new THREE.BufferAttribute(seasonPos, 3).setUsage(THREE.DynamicDrawUsage));
    const seasonMat = new THREE.PointsMaterial({
        color: 0xf6c9d8,
        size: 0.32,
        transparent: true,
        opacity: 0,
        depthWrite: false,
    });
    const seasonPts = new THREE.Points(seasonGeo, seasonMat);
    seasonPts.frustumCulled = false;
    seasonPts.visible = false;
    scene.add(seasonPts);
    let seasonMode = null; // 'petal' | 'leaf' | 'snow'
    let seasonStrength = 0;

    /* ── 夏夜螢火蟲（獨立小池，加色混合、低空漂移＋整體明暗呼吸）── */
    const FLY_N = 56;
    const flyPos = new Float32Array(FLY_N * 3);
    const flySeed = new Float32Array(FLY_N);
    for (let i = 0; i < FLY_N; i++) {
        const r = 3 + Math.random() * 7.5;
        const a = Math.random() * Math.PI * 2;
        flyPos[i * 3] = Math.cos(a) * r;
        flyPos[i * 3 + 1] = 0.4 + Math.random() * 1.9;
        flyPos[i * 3 + 2] = Math.sin(a) * r;
        flySeed[i] = Math.random() * 100;
    }
    const flyGeo = new THREE.BufferGeometry();
    flyGeo.setAttribute('position', new THREE.BufferAttribute(flyPos, 3).setUsage(THREE.DynamicDrawUsage));
    const flyMat = new THREE.PointsMaterial({
        color: 0xd8f79a,
        size: 0.3,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const flyPts = new THREE.Points(flyGeo, flyMat);
    flyPts.frustumCulled = false;
    flyPts.visible = false;
    scene.add(flyPts);
    let flyStrength = 0;

    const _fDir = new THREE.Vector3();
    const _fDir2 = new THREE.Vector3();
    /** 每幀（或 applyEnv 後以 dt=0）更新彩蛋的可見性與位置 */
    function updateFestivals(dt) {
        festClock += dt;
        const isXmas = festivalId === 'christmas';
        const isMid = festivalId === 'midautumn';
        const isCny = festivalId === 'cny';
        const isHalloween = festivalId === 'halloween';
        const isNewYear = festivalId === 'newyear';
        const isLantern = festivalId === 'lanternfest';
        const isVal = festivalId === 'valentines';
        const isChildren = festivalId === 'children';
        const isMothers = festivalId === 'mothersday';
        const isBoat = festivalId === 'dragonboat';
        const isQixi = festivalId === 'qixi';
        const isChongyang = festivalId === 'chongyang';
        const isDongzhi = festivalId === 'dongzhi';

        santaGroup.visible = isXmas && lastSunAltDeg < 0.5;
        if (santaGroup.visible) {
            const p = ((festClock / 52) + 0.3) % 1;
            const azS = -1.25 + 2.5 * p;
            const alt = (8 + 3.5 * Math.sin(p * Math.PI)) * DEG;
            dirFromAltAz(alt, azS, _fDir);
            santaGroup.position.copy(_fDir).multiplyScalar(52);
            const p2 = p + 0.004;
            dirFromAltAz((8 + 3.5 * Math.sin(p2 * Math.PI)) * DEG, -1.25 + 2.5 * p2, _fDir2);
            _fDir2.multiplyScalar(52);
            santaGroup.lookAt(_fDir2);
        }
        const xmasOn = isXmas || PARK_THEME.id === 'xmas';
        xmasTree.visible = xmasOn;
        for (const fp of fountainTopParts) fp.visible = !xmasOn; // 樹佔水池中央時藏起噴泉柱
        if (xmasOn) {
            // 粒子光帶緩轉、樹頂星旋轉、吊飾呼吸閃爍；festClock 在 reduced-motion 時不推進 → 全靜態
            const xu = xmasTree.userData.xmas;
            if (xu) {
                xu.sparkles.rotation.y = festClock * 0.45;
                xu.star.rotation.y = festClock * 0.9;
                for (let i = 0; i < xu.orns.length; i++) {
                    const s = 0.72 + 0.28 * Math.sin(festClock * 2.2 + i * 1.93);
                    xu.orns[i].material.color.copy(xu.orns[i].userData.base).multiplyScalar(s);
                }
            }
        }

        changeSprite.visible = isMid && lastMoonAltDeg > 2 && lastSunAltDeg < 2;
        if (changeSprite.visible) {
            const p = ((festClock / 60) + 0.45) % 1;
            const ease = p * p * (3 - 2 * p);
            _fDir.copy(moonDir);
            // 朝月亮的方位飛，但高度夾在樂園鏡頭拍得到的範圍（月亮太高時取其方位、低空掠向它）
            _fDir.y = Math.min(Math.max(_fDir.y, 0.05), 0.21);
            _fDir.normalize();
            _fDir2.set(_fDir.x, 0.1, _fDir.z).normalize();
            _fDir2.lerp(_fDir, ease).normalize();
            changeSprite.position.copy(_fDir2).multiplyScalar(54);
            changeSprite.material.opacity = Math.pow(Math.sin(p * Math.PI), 0.7) * 0.96;
        }

        lanternGroup.visible = isMid || isCny || isLantern;
        if (lanternGroup.visible) {
            for (const one of lanternGroup.children) {
                one.position.y = one.userData.baseY + Math.sin(festClock * 1.3 + one.userData.phase) * 0.08;
            }
        }
        riddleGroup.visible = isLantern;

        // 情人節愛心：各自錯相位緩緩上升、到頂淡出再循環（reduced 時 festClock 凍結＝靜態）
        heartsGroup.visible = isVal;
        if (isVal) {
            for (const s of heartsGroup.children) {
                const u = s.userData;
                const cyc = (festClock * 0.09 + u.off) % 1;
                s.position.set(u.x + Math.sin(festClock * 0.8 + u.off * 9) * u.sway, 0.8 + cyc * 5.2, u.z);
                s.material.opacity = 0.9 * Math.sin(cyc * Math.PI);
            }
        }

        buntingGroup.visible = isChildren;
        balloonGroup.visible = isChildren;
        if (isChildren) {
            for (const b of balloonGroup.children) {
                b.position.y = Math.sin(festClock * 0.9 + b.userData.phase) * 0.22;
                b.rotation.z = Math.sin(festClock * 0.6 + b.userData.phase) * 0.05;
            }
        }

        carnationGroup.visible = isMothers;
        chrysGroup.visible = isChongyang;

        // 端午龍舟：前景水面由西向東滑過、繞圈重來；船身隨 festClock 輕晃
        boatWater.visible = isBoat;
        boatGroup.visible = isBoat;
        if (isBoat) {
            // 沿島前緣水道來回航行（三角波往返，船頭跟著轉向）
            const ph = (festClock * 0.055) % 2;
            const fwd = ph < 1;
            const th = -0.48 + (fwd ? ph : 2 - ph) * 0.96;
            boatGroup.position.set(Math.sin(th) * 8.6, 0.04 + Math.sin(festClock * 1.7) * 0.02, Math.cos(th) * 8.6);
            boatGroup.rotation.set(0, th + (fwd ? 0 : Math.PI), Math.sin(festClock * 1.3) * 0.02);
        }
        zongziGroup.visible = isBoat;

        // 七夕鵲橋：入夜才亮（太陽落下後），亮度微微呼吸
        bridgePts.visible = isQixi && lastSunAltDeg < 0.5;
        if (bridgePts.visible) {
            bridgePts.material.opacity = 0.42 + 0.15 * Math.sin(festClock * 0.7);
        }

        tangyuanGroup.visible = isDongzhi;

        pumpkinGroup.visible = isHalloween;
        batGroup.visible = isHalloween && lastSunAltDeg < 7;
        if (batGroup.visible) {
            for (const bat of batGroup.children) {
                const u = bat.userData;
                const a = festClock * u.speed + u.phase;
                bat.position.set(Math.cos(a) * u.r, u.h + Math.sin(festClock * 0.9 + u.phase) * 0.5, Math.sin(a) * u.r);
                _fDir.set(Math.cos(a + 0.1 * Math.sign(u.speed)) * u.r, bat.position.y, Math.sin(a + 0.1 * Math.sign(u.speed)) * u.r);
                bat.lookAt(_fDir);
                const flap = Math.sin(festClock * 10 + u.phase) * 0.7;
                u.wings[0].rotation.z = flap;
                u.wings[1].rotation.z = flap;
            }
        }

        fwPoints.visible = isNewYear && lastSunAltDeg < -2;
        if (fwPoints.visible) {
            if (dt > 0) {
                fwWait -= dt;
                if (fwWait <= 0) {
                    spawnFirework();
                    fwWait = 2.4 + Math.random() * 1.4;
                }
                for (let i = 0; i < FW_MAX; i++) {
                    if (fwLife[i] <= 0) continue;
                    fwLife[i] -= dt;
                    if (fwLife[i] <= 0) {
                        fwPos[i * 3 + 1] = -999;
                        continue;
                    }
                    fwVel[i * 3 + 1] -= 2.0 * dt;
                    const drag = 1 - 0.35 * dt;
                    fwVel[i * 3] *= drag;
                    fwVel[i * 3 + 1] *= drag;
                    fwVel[i * 3 + 2] *= drag;
                    fwPos[i * 3] += fwVel[i * 3] * dt;
                    fwPos[i * 3 + 1] += fwVel[i * 3 + 1] * dt;
                    fwPos[i * 3 + 2] += fwVel[i * 3 + 2] * dt;
                    const f = fwLife[i] / fwMaxLife[i];
                    fwCol[i * 3] = fwBaseCol[i * 3] * f;
                    fwCol[i * 3 + 1] = fwBaseCol[i * 3 + 1] * f;
                    fwCol[i * 3 + 2] = fwBaseCol[i * 3 + 2] * f;
                }
                fwGeo.attributes.position.needsUpdate = true;
                fwGeo.attributes.color.needsUpdate = true;
            }
        }
    }

    // 雲：幾坨壓扁的白球（紙模型語彙、不加墨線），雲量決定透明度與是否出現
    const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
    const cloudGroup = new THREE.Group();
    for (const [x, y, z, s] of [
        [-7.5, 11.5, -5.5, 1.6],
        [4.5, 12.5, -7.5, 2.0],
        [8.5, 11.0, 2.5, 1.4],
        [-3.0, 12.0, 5.5, 1.8],
        [0.5, 13.0, -1.5, 1.3],
        [-9.0, 11.8, 3.0, 1.2],
    ]) {
        const puff = new THREE.Group();
        for (const [ox, oz, os] of [
            [0, 0, 1],
            [0.9, 0.15, 0.7],
            [-0.85, -0.1, 0.75],
        ]) {
            const m = new THREE.Mesh(sphere(0.62, 12, 9), cloudMat);
            m.position.set(ox, 0, oz);
            m.scale.set(os, os * 0.55, os);
            puff.add(m);
        }
        puff.position.set(x, y, z);
        puff.scale.setScalar(s);
        cloudGroup.add(puff);
    }
    cloudGroup.visible = false;
    scene.add(cloudGroup);

    // 雨／雪粒子（Points，量小、不載任何額外資源）
    function makePrecip(count, size, color, opacity) {
        const pos = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            pos[i * 3] = (Math.random() - 0.5) * 26;
            pos[i * 3 + 1] = Math.random() * 14;
            pos[i * 3 + 2] = (Math.random() - 0.5) * 26;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(
            geo,
            new THREE.PointsMaterial({ color, size, transparent: true, opacity, depthWrite: false }),
        );
        pts.visible = false;
        pts.frustumCulled = false;
        scene.add(pts);
        return pts;
    }
    const rainPts = makePrecip(900, 0.21, 0xa8c4dc, 0.7);
    const snowPts = makePrecip(420, 0.17, 0xffffff, 0.85);

    let wxKind = null;
    let envTemp = null; // 訪客當地氣溫（park-env 給；季節雪強度用）
    let drizzleOn = false; // 清明／雨水／穀雨的細雨（借用雨粒子池、低透明＋慢落速）
    let lampLevel = 0; // 園區燈光亮度 0–1（updateSky 依太陽高度角連續算，applyLampLevel 套用）
    let lampPrecip = 0; // 雨雪程度 0–1（燈暈擴散用）
    let hemiBaseI = 1.7;
    let flashT = -1;
    let flashWait = 5;
    let flashBoost = 0;
    /* 天空狀態：位置（park-env 給，預設台北）、雲量、以及時間模式。
       skyFrozen = 預覽模式 → 時間釘在 env.date；否則每幀用真實時鐘連續推進。 */
    let skyLat = 25.03;
    let skyLon = 121.56;
    let cloudCover = 0;
    let skyFrozen = false;
    let skyDate = new Date();
    const sunDir = new THREE.Vector3(0, 1, 0);
    const moonDir = new THREE.Vector3(0, 1, 0);
    const lightPos = new THREE.Vector3();

    /** 依給定時刻重算整個天空：太陽／月亮位置與本體、主光來源、色盤混合、星星、雲色 */
    function updateSky(date) {
        const sp = sunPosition(date, skyLat, skyLon);
        const mp = moonPosition(date, skyLat, skyLon);
        const illum = moonIllumination(date);
        const altDeg = sp.altitude / DEG;
        const moonAltDeg = mp.altitude / DEG;
        const compassAz = ((sp.azimuth / DEG + 180) % 360 + 360) % 360;
        dirFromAltAz(sp.altitude, sp.azimuth, sunDir);
        dirFromAltAz(mp.altitude, mp.azimuth, moonDir);
        const wts = skyWeights(altDeg, compassAz);
        const mix = mixSky(wts);
        lastSunAltDeg = altDeg;
        lastMoonAltDeg = moonAltDeg;
        // 萬聖節傍晚起：天空與霧往紫色偏一點（只動這次的混合結果，不碰色盤本體）
        if (festivalId === 'halloween') {
            const tint = (1 - smoothstep(-4, 7, altDeg)) * 0.38;
            if (tint > 0.003) {
                mix.colors.skyTop.lerp(_mixC.setHex(0x35205e), tint);
                mix.colors.skyHorizon.lerp(_mixC.setHex(0x4a2a5e), tint);
                mix.colors.fog.lerp(_mixC.setHex(0x3a2a52), tint);
            }
        }
        // 擴充節日的氛圍染色（同樣只動這次的混合結果）：情人節粉、父親節暖、
        // 重陽秋橘、清明灰綠、冬至暖橘；節氣再疊一層自己的微染色。
        if (festivalId === 'valentines') {
            mix.colors.skyTop.lerp(_mixC.setHex(0xd98bb0), 0.10);
            mix.colors.skyHorizon.lerp(_mixC.setHex(0xffc7da), 0.18);
            mix.colors.fog.lerp(_mixC.setHex(0xf3c4d4), 0.16);
        } else if (festivalId === 'fathersday') {
            mix.colors.skyHorizon.lerp(_mixC.setHex(0xd9a05b), 0.12);
            mix.colors.fog.lerp(_mixC.setHex(0xd9a05b), 0.10);
        } else if (festivalId === 'chongyang') {
            mix.colors.skyHorizon.lerp(_mixC.setHex(0xd9822b), 0.14);
            mix.colors.fog.lerp(_mixC.setHex(0xd9822b), 0.12);
        } else if (festivalId === 'qingming') {
            mix.colors.skyTop.lerp(_mixC.setHex(0x8a9a86), 0.20);
            mix.colors.fog.lerp(_mixC.setHex(0x93a48c), 0.22);
        } else if (festivalId === 'dongzhi') {
            mix.colors.skyHorizon.lerp(_mixC.setHex(0xf0b269), 0.12);
            mix.colors.glow.lerp(_mixC.setHex(0xffb45e), 0.20);
        }
        const termFx = termId ? SOLAR_TERM_BY_ID[termId] : null;
        if (termFx && termFx.tint) mix.colors.fog.lerp(_mixC.setHex(termFx.tint), 0.10);
        const cloudDim = 1 - 0.5 * (cloudCover / 100);

        // 天空穹頂：漸層 + 光暈朝向（白天跟太陽、深夜跟月亮）
        skyUniforms.topColor.value.copy(mix.colors.skyTop);
        skyUniforms.horizonColor.value.copy(mix.colors.skyHorizon);
        if (altDeg > -7) {
            skyUniforms.glowDir.value.copy(sunDir);
            skyUniforms.glowColor.value.copy(mix.colors.glow);
            skyUniforms.glowStrength.value = (0.3 + wts.golden * 1.2) * (1 - cloudCover / 130);
        } else {
            skyUniforms.glowDir.value.copy(moonDir);
            skyUniforms.glowColor.value.copy(mix.colors.glow);
            skyUniforms.glowStrength.value = 0.16 * illum.fraction;
        }

        scene.fog.color.copy(mix.colors.fog);
        scene.fog.near = Math.max(30, mix.nums.fogNear - cloudCover * 0.18);
        scene.fog.far = Math.max(70, mix.nums.fogFar - cloudCover * 0.35);
        // 白露／寒露／霜降的清晨：霧收近一點（晨霧感），太陽高起來就散
        if (termFx && termFx.fx === 'mist' && altDeg > -2 && altDeg < 14) {
            scene.fog.near *= 0.7;
            scene.fog.far *= 0.78;
        }

        hemi.color.copy(mix.colors.hemiSky);
        hemi.groundColor.copy(mix.colors.hemiGround);
        hemiBaseI = mix.nums.hemiI * (1 - 0.25 * (cloudCover / 100));
        hemi.intensity = hemiBaseI + flashBoost;

        /* 主光（唯一投影光）：太陽還在地平線附近以上就用太陽，入夜換月亮。
           交接點 alt ≈ -2.2° 時太陽光強已被 sunVis 壓到 0，不會跳變；
           光源高度夾下限 0.05，避免太陽貼地平線時光從地下打上來。 */
        if (altDeg > -2.2) {
            lightPos.copy(sunDir);
            lightPos.y = Math.max(lightPos.y, 0.05);
            sun.position.copy(lightPos).multiplyScalar(34);
            sun.color.copy(mix.colors.sunColor);
            sun.intensity = mix.nums.sunI * cloudDim * smoothstep(-2.2, 0.8, altDeg);
        } else {
            lightPos.copy(moonDir);
            lightPos.y = Math.max(lightPos.y, 0.05);
            sun.position.copy(lightPos).multiplyScalar(34);
            sun.color.setHex(0xa9c2ee);
            sun.intensity = (0.16 + 0.5 * illum.fraction) * smoothstep(-1.5, 3.5, moonAltDeg) * (1 - 0.35 * (cloudCover / 100));
        }

        // 太陽本體：貼地平線時變大、變橘紅；沉下去就淡出
        const sunOp = smoothstep(-2.6, -0.6, altDeg);
        sunSprite.visible = sunOp > 0.01;
        if (sunSprite.visible) {
            sunSprite.position.copy(sunDir).multiplyScalar(76);
            sunSprite.material.opacity = sunOp;
            const low = 1 - smoothstep(0, 16, altDeg);
            const s = 15 * (1 + 0.38 * low);
            sunSprite.scale.set(s, s, 1);
            sunSprite.material.color.setHex(0xffffff).lerp(_mixC.setHex(0xff9550), low * 0.75);
        }

        // 月亮本體：太陽落下後才浮現；月相貼圖只在相位真的變了才重畫
        const moonOp = smoothstep(-2, 0.5, moonAltDeg) * (1 - smoothstep(-0.5, 5, altDeg));
        moonSprite.visible = moonOp > 0.01;
        if (moonSprite.visible) {
            moonSprite.position.copy(moonDir).multiplyScalar(76);
            moonSprite.material.opacity = moonOp;
            const key = Math.round(illum.phase * 240) + (skyLat < 0 ? 1000 : 0);
            if (key !== moonTexKey) {
                moonTexKey = key;
                drawMoonPhase(illum.phase, skyLat < 0);
            }
        }

        // 星星：黃昏（alt < 1°）開始浮現、深夜全亮；壞天氣被雲遮掉
        const starVis = 1 - smoothstep(-7, 1, altDeg);
        const occlusion =
            wxKind === 'overcast' ? 0.1
            : wxKind === 'rain' ? 0.04
            : wxKind === 'thunder' ? 0.06
            : wxKind === 'snow' ? 0.18
            : wxKind === 'cloudy' ? 0.55
            : 1;
        const starOp = starVis * occlusion * (1 - (cloudCover / 100) * 0.55);
        starField.visible = starOp > 0.015;
        if (starField.visible) starUniforms.uOpacity.value = starOp * 0.95;

        // 星座亮星與連線：跟星場共用同一個可見度（雲雨雪一起遮），位置每幀真算
        updateConstellations(date, starOp);

        // 雲坨跟著時段染色（白天白、黃昏粉橘、夜晚深藍）
        cloudMat.color.copy(mix.colors.cloud);

        // 園區燈光：太陽高度 6° 開始微亮、−3° 全亮（黃昏連續 ramp、白天全關）
        lampLevel = 1 - smoothstep(-3, 6, altDeg);
        lampPrecip =
            wxKind === 'rain' || wxKind === 'thunder' ? 1 : wxKind === 'snow' ? 0.8 : (cloudCover / 100) * 0.3;
        applyLampLevel();

        /* ── 每日變化層：季節植被＋季節粒子＋螢火蟲 ──
           全部由「當地季節日序」（半球已校正）連續驅動，平日也成立。 */
        const sdoy = seasonLocalDoy(date, skyLat);
        // 樹冠顏色：季節色階為底，清明疊新綠、霜降疊霜白、積雪時再疊雪白
        foliageColorAt(sdoy, FOLIAGE_MAT.color);
        if (PARK_THEME.foliage) FOLIAGE_MAT.color.lerp(_mixC.setHex(PARK_THEME.foliage), 0.55);
        if (festivalId === 'qingming') FOLIAGE_MAT.color.lerp(_mixC.setHex(0x86b06a), 0.3);
        if (termFx && termFx.fx === 'frost') FOLIAGE_MAT.color.lerp(_mixC.setHex(0xdde4e2), 0.28);
        // 季節粒子三模式取最強：春花瓣（櫻窗）、秋落葉（楓窗）、冬飄雪（冬窗×緯度/天氣）
        const petalStr = seasonWindow(sdoy, 76, 90, 106, 124);
        const leafStr = seasonWindow(sdoy, 266, 290, 320, 342);
        const winterStr = 1 - smoothstep(26, 52, circDist(sdoy, 355));
        const latSnow = Math.min(1, Math.max(0.12, (Math.abs(skyLat) - 16) / 26));
        let snowStr = winterStr * (wxKind === 'snow' ? 1 : latSnow * (envTemp != null && envTemp > 12 ? 0.25 : 1));
        if (termFx && termFx.fx === 'snow') snowStr = Math.max(snowStr, 0.7);
        if (termFx && termFx.fx === 'frost') FOLIAGE_MAT.color.lerp(_mixC.setHex(0xeef2ee), snowStr * 0.18);
        let mode = null;
        let str = 0;
        if (petalStr > str) { mode = 'petal'; str = petalStr; }
        if (leafStr > str) { mode = 'leaf'; str = leafStr; }
        if (snowStr > str) { mode = 'snow'; str = snowStr; }
        if (mode !== seasonMode) {
            seasonMode = mode;
            if (mode === 'petal') { seasonMat.color.setHex(0xf6c9d8); seasonMat.size = 0.34; }
            if (mode === 'leaf') { seasonMat.color.setHex(0xd9822b); seasonMat.size = 0.36; }
            if (mode === 'snow') { seasonMat.color.setHex(0xffffff); seasonMat.size = 0.22; }
        }
        seasonStrength = str;
        // 天氣本身在下雪時不疊季節雪（避免雙倍粒子）；reduced 時整池不顯示
        seasonPts.visible = !reduced && seasonMode != null && seasonStrength > 0.03 && !(seasonMode === 'snow' && wxKind === 'snow');
        seasonMat.opacity = (seasonMode === 'snow' ? 0.9 : 0.85) * seasonStrength;
        if (seasonMode === 'snow') FOLIAGE_MAT.color.lerp(_mixC.setHex(0xeef2ee), snowStr * 0.22);
        // 螢火蟲：當地夏季夜晚，亮度跟 lampLevel（入夜程度）走
        flyStrength = seasonWindow(sdoy, 148, 175, 222, 248) * lampLevel;
        flyPts.visible = !reduced && flyStrength > 0.03;
    }

    function applyEnv(env) {
        if (!env || !env.tod) return;
        if (typeof env.lat === 'number') skyLat = env.lat;
        if (typeof env.lon === 'number') skyLon = env.lon;
        skyFrozen = !!env.preview;
        if (env.date) skyDate = new Date(env.date);
        const cloud = env.cloud != null ? env.cloud : env.wx ? WX_DEFAULT_CLOUD[env.wx] : 0;
        cloudCover = cloud;
        cloudGroup.visible = cloud > 12;
        cloudMat.opacity = 0.3 + 0.62 * (cloud / 100);
        wxKind = env.wx;
        envTemp = typeof env.temp === 'number' ? env.temp : null;
        termId = env.solarTerm || null;
        flashT = -1;
        flashBoost = 0;
        // 節日彩蛋：先定節日，細雨與燈籠顏色都依它（中秋琥珀／春節紅／元宵金）
        festivalId = env.festival || null;
        const termFx0 = termId ? SOLAR_TERM_BY_ID[termId] : null;
        drizzleOn = festivalId === 'qingming' || (termFx0 != null && termFx0.fx === 'drizzle');
        // reduced-motion：不顯示粒子（雪的飄移與雨的落下都在 step() 裡，迴圈本來就不跑）
        rainPts.visible = !reduced && (wxKind === 'rain' || wxKind === 'thunder' || drizzleOn);
        rainPts.material.opacity = drizzleOn && wxKind !== 'rain' && wxKind !== 'thunder' ? 0.32 : 0.7;
        snowPts.visible = !reduced && wxKind === 'snow';
        if (festivalId === 'midautumn' || festivalId === 'cny' || festivalId === 'lanternfest') {
            const lc = festivalId === 'cny' ? 0xff4545 : festivalId === 'lanternfest' ? 0xffc46b : 0xff9a3c;
            lanternMat.color.setHex(lc);
            for (const one of lanternGroup.children) {
                for (const ch of one.children) if (ch.isSprite) ch.material.color.setHex(lc);
            }
        }
        updateSky(skyFrozen ? skyDate : new Date());
        updateFestivals(0);
        if (reduced) renderOnce();
    }

    // 只鋪在島的外緣一圈：鋪太大張的話，後排高設施（鐘塔、摩天輪）的影子會
    // 落在「島外的空白處」，看起來像一塊灰板浮在紙上。
    const ground = new THREE.Mesh(new THREE.CircleGeometry(10.8, 56), new THREE.ShadowMaterial({ opacity: 0.16 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.72;
    ground.receiveShadow = true;
    scene.add(ground);

    const world = new THREE.Group();
    scene.add(world);
    world.add(buildIsland());

    /* ── 園區燈光：emissive 燈泡＋光暈 sprite 為主，真正的 PointLight 只用 1 盞
       （島中央上空的暖光，負責把整座島的表面在入夜後微微抬亮）。
       所有燈泡共用少數材質，開燈＝改這幾個材質的 emissiveIntensity／opacity；
       亮度曲線在 updateSky 依太陽高度角連續算（lampLevel：+6° 全關、−3° 全亮），
       這裡只負責套用。無呼吸／閃爍，reduced-motion 也完全靜態。
       雨雪夜晚 lampPrecip 讓光暈略擴散（只放大 sprite，不上反射探針）。 ── */
    const lampMats = {
        warm: new THREE.MeshLambertMaterial({ color: 0x6b5a38, emissive: 0xffb45e, emissiveIntensity: 0 }),
        window: new THREE.MeshLambertMaterial({ color: 0x3d4457, emissive: 0xffc978, emissiveIntensity: 0 }),
        red: new THREE.MeshLambertMaterial({ color: 0x5e2a26, emissive: 0xff5a4a, emissiveIntensity: 0 }),
        gold: new THREE.MeshLambertMaterial({ color: 0x6b5a38, emissive: 0xffc46b, emissiveIntensity: 0 }),
        green: new THREE.MeshLambertMaterial({ color: 0x2e4a38, emissive: 0x7be495, emissiveIntensity: 0 }),
        blue: new THREE.MeshLambertMaterial({ color: 0x2c3e57, emissive: 0x6ec3ff, emissiveIntensity: 0 }),
    };
    const lampGlowMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffc98a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    const lampGlows = [];
    function lampGlow(parent, x, y, z, scale) {
        const s = new THREE.Sprite(lampGlowMat);
        s.position.set(x, y, z);
        s.scale.set(scale, scale, 1);
        parent.add(s);
        lampGlows.push({ sprite: s, base: scale });
        return s;
    }
    const lampFx = {
        mats: lampMats,
        bulb(parent, x, y, z, r, mat, glowScale = 0) {
            const m = new THREE.Mesh(sphere(r, 10, 8), mat);
            m.position.set(x, y, z);
            parent.add(m);
            if (glowScale) lampGlow(parent, x, y, z, glowScale);
            return m;
        },
        window(parent, x, y, z, w, h) {
            const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lampMats.window);
            m.position.set(x, y, z);
            parent.add(m);
            return m;
        },
    };
    const parkLight = new THREE.PointLight(0xffc98a, 0, 30, 1.6);
    parkLight.position.set(0, 7.5, 0);
    scene.add(parkLight);

    function applyLampLevel() {
        const L = lampLevel;
        lampMats.warm.emissiveIntensity = L * 1.5;
        lampMats.window.emissiveIntensity = L * 1.3;
        lampMats.red.emissiveIntensity = L * 1.5;
        lampMats.gold.emissiveIntensity = L * 1.5;
        lampMats.green.emissiveIntensity = L * 1.5;
        lampMats.blue.emissiveIntensity = L * 1.5;
        lampGlowMat.opacity = 0.5 * L;
        const ds = 1 + 0.35 * lampPrecip * L;
        for (const e of lampGlows) e.sprite.scale.set(e.base * ds, e.base * ds, 1);
        parkLight.intensity = L * 60;
        // 節日彩蛋的燈（燈籠／南瓜／聖誕樹星／魯道夫鼻）納入同一套開燈邏輯
        for (const e of festGlowMats) e.mat.opacity = e.base * L;
    }

    /* 設施：資料直接從 DOM 的 .ride 讀，顏色讀 CSS 變數 → 單一真相來源還是在 index.astro */
    const rides = [];
    const proxies = [];
    let rideIdx = 0;
    for (const el of section.querySelectorAll('.ride')) {
        const id = el.dataset.rideId;
        const build = BUILDERS[id];
        const spot = LAYOUT[id];
        if (!build || !spot) continue;
        if (PARK_THEME.palette) {
            const pair = PARK_THEME.palette[rideIdx % PARK_THEME.palette.length];
            el.style.setProperty('--ride-color', pair[0]);
            el.style.setProperty('--ride-soft', pair[1]);
        }
        rideIdx++;
        const cs = getComputedStyle(el);
        const color = new THREE.Color(cs.getPropertyValue('--ride-color').trim() || '#888888');
        const soft = new THREE.Color(cs.getPropertyValue('--ride-soft').trim() || '#cccccc');
        const ride = build({ color, soft, fx: lampFx });
        ride.id = id;
        ride.el = el;
        ride.url = el.getAttribute('href');
        ride.hover = 0;
        ride.chipW = 0;
        ride.chipH = 0;

        const holder = new THREE.Group();
        holder.position.set(spot.x, 0, spot.z);
        holder.rotation.y = spot.rot;
        holder.scale.setScalar(spot.scale);
        holder.add(ride.group);

        const padColor = new THREE.Color(PAPER).lerp(soft, 0.45);
        const pad = part(cyl(ride.radius + 0.25, ride.radius + 0.3, 0.08, 36), padColor, { ink: 0.025 });
        pad.position.y = 0.04;
        holder.add(pad);

        const hit = new THREE.Mesh(cyl(ride.radius, ride.radius, ride.height, 14), HIT_MAT);
        hit.position.y = ride.height / 2;
        hit.userData.ride = ride;
        holder.add(hit);
        proxies.push(hit);

        ride.holder = holder;
        ride.anchor = new THREE.Vector3(0, ride.height, 0);
        world.add(holder);
        rides.push(ride);
    }

    /* 園區路燈：沿路環 6 柱（細柱＋暖色燈頭＋光暈），跟設施燈共用 lampFx 開燈邏輯 */
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const post = new THREE.Group();
        const pole = part(cyl(0.045, 0.06, 1.9, 8), INK, { ink: 0 });
        pole.position.y = 0.95;
        post.add(pole);
        const capTop = part(cone(0.17, 0.13, 10), INK, { ink: 0 });
        capTop.position.y = 2.08;
        post.add(capTop);
        lampFx.bulb(post, 0, 1.93, 0, 0.11, lampMats.warm, 1.5);
        post.position.set(Math.cos(a) * 4.6, 0, Math.sin(a) * 4.6);
        world.add(post);
    }

    /* ── 隨機訪客：每次載入從 51 隻角色隨機挑 5 隻進樂園玩 ──
       不是站著不動：在手挑的安全路網上散步（走路循環＋依螢幕方向翻面），
       六種遊樂設施（摩天輪/旋轉木馬/咖啡杯/海盜船/雲霄飛車/熱氣球）都會真的
       搭上去玩一輪再下來，建築型景點（鐘塔/城堡/實驗室）會走進設施墊區內
       停留參觀。站位/路網照 LAYOUT 設施座標挑空地與走道，不穿設施本體。 */
    const GUEST_IDS = [
        'arsonist', 'ashen', 'assassin', 'bartender', 'berserker', 'bodyguard', 'bomb', 'boss', 'boy', 'butcher',
        'chair', 'chef', 'chemist', 'climber', 'courier', 'detective', 'diver', 'exorcist', 'fatty', 'fatty2',
        'gambler', 'geneFreak', 'gourmet', 'hacker', 'herbalist', 'hunter', 'janitor', 'leader', 'locker', 'lucky',
        'medic', 'mediocre', 'merc', 'miner', 'paramedic', 'qing', 'quilt', 'runner', 'scavenger', 'sentinel',
        'shade', 'sniper', 'sock', 'survivor', 'tamer', 'tin', 'torch', 'trucker', 'tycoon', 'vampire',
        'veteran', 'witch',
    ];
    // 節點與路段一律離島心 ≥3.0：中央廣場圓盤半徑 2.7、頂面高 0.10（比遊客
    // 腳底 0.03 高），舊節點 A/J 貼在盤緣、路段 A↔J 切過盤緣，遊客走到盤後/
    // 盤緣時下半身會被圓盤頂面吃掉（2026-12-23 使用者實拍回報）。A 往外移到
    // 環狀道路外側、J 移到道路上，所有路段與中心的最近距離都 ≥3.0。
    const GUEST_NODES = {
        A: [0.2, -4.35], B: [-4.2, -0.8], C: [4.5, -0.7], D: [-1.6, 3.2],
        E: [2.2, 3.1], F: [-5.4, 2.6], J: [3.6, -0.6],
    };
    const GUEST_EDGES = {
        A: ['B', 'C', 'J'], B: ['A', 'D', 'F'], C: ['A', 'J'], D: ['B', 'E', 'F'],
        E: ['D', 'J'], F: ['B', 'D'], J: ['A', 'C', 'E'],
    };
    const RIDE_HOME_NODE = {
        ferris: 'B', tower: 'A', castle: 'C', balloon: 'B', coaster: 'C',
        carousel: 'D', lab: 'E', teacups: 'E', pirate: 'E',
    };
    const rideStops = {};
    for (const r of rides) {
        const c = r.holder.position;
        const len = Math.hypot(c.x, c.z) || 1;
        const back = (r.radius + 1.1) / len;
        // visit：建築型景點（鐘塔/城堡/實驗室）沒有座位，改走進設施墊區內
        // （離設施中心 radius+0.3，同一條往島心的放射線上）停留參觀，
        // 不要只站在墊區外的入口看（2026-12-23 使用者回報遊客沒去玩設施）。
        const backV = (r.radius + 0.3) / len;
        rideStops[r.id] = {
            ride: r, home: RIDE_HOME_NODE[r.id],
            point: [c.x * (1 - back), c.z * (1 - back)],
            visit: [c.x * (1 - backV), c.z * (1 - backV)],
        };
    }
    // 可搭乘設施的座位表：obj 是會動的部件（杯子/船身/列車/吊籃），
    // pos/scale 是該部件本地座標（比照各設施內建人偶的站位與大小）。
    const BOARD = {
        teacups: { dur: 11, seats: (r) => (r.cups ? [1, 2, 3].map((i) => ({ obj: r.cups[i], pos: [0, 0.3, 0], scale: 0.8 })) : []) },
        pirate: { dur: 12, seats: (r) => (r.ship ? [{ obj: r.ship, pos: [-0.45, 0.7, 0], scale: 0.95 }] : []) },
        coaster: { dur: 12, seats: (r) => (r.cart ? [{ obj: r.cart, pos: [0, 0.4, 0.3], scale: 0.7 }] : []) },
        balloon: { dur: 13, seats: (r) => (r.float ? [{ obj: r.float, pos: [0.24, -1.12, 0.05], scale: 0.85 }] : []) },
    };
    const BOARDABLE = ['carousel', 'ferris', 'teacups', 'pirate', 'coaster', 'balloon'];
    const seatTaken = new Map();
    function claimSeat(rideId, seatIdx) {
        const key = rideId + ':' + seatIdx;
        if (seatTaken.has(key)) return null;
        seatTaken.set(key, true);
        return key;
    }
    const guests = [];
    {
        const ids = [...GUEST_IDS];
        for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [ids[i], ids[j]] = [ids[j], ids[i]];
        }
        const nodeKeys = Object.keys(GUEST_NODES);
        const shadowGeo = new THREE.CircleGeometry(0.46, 20);
        const shadowMat = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0.2, depthWrite: false });
        for (let k = 0; k < 5; k++) {
            const node = nodeKeys[k % nodeKeys.length];
            const [gx, gz] = GUEST_NODES[node];
            const tex = texLoader.load(`/games/handheld-51/sprites/${ids[k]}.png`, (t) => {
                t.colorSpace = THREE.SRGBColorSpace;
            });
            tex.repeat.set(0.25, 1 / 6);
            tex.offset.set(0.25, 0);
            const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
            spr.center.set(0.5, 0);
            // 1.45：對照場景比例（路燈 1.93、設施人偶 0.95–1.25）。舊版 2.3 是
            // 2026-12-23 為了可見度加過頭，跟聖誕樹差不多高，使用者實拍回報太大。
            spr.scale.set(1.45, 1.45, 1);
            spr.position.set(gx, 0.03, gz);
            const shadow = new THREE.Mesh(shadowGeo, shadowMat);
            shadow.rotation.x = -Math.PI / 2;
            shadow.position.set(gx, 0.02, gz);
            world.add(shadow);
            world.add(spr);
            guests.push({
                spr, tex, shadow, node, state: 'idle', timer: 1 + Math.random() * 3,
                path: [], goal: null, phase: Math.random() * Math.PI * 2, rideT: 0, cab: null,
            });
        }
    }
    const camRight = new THREE.Vector3();
    const tmpV = new THREE.Vector3();
    function guestSetFrame(gu, mode, elapsed, vx, vz) {
        if (mode === 'walk') {
            const fr = Math.floor(elapsed * 7) % 4;
            camRight.setFromMatrixColumn(camera.matrixWorld, 0);
            const goLeft = (vx * camRight.x + vz * camRight.z) < 0;
            gu.tex.repeat.x = goLeft ? -0.25 : 0.25;
            gu.tex.offset.set(goLeft ? 0.25 * (fr + 1) : 0.25 * fr, 5 / 6);
            gu.spr.position.y = 0.03 + Math.abs(Math.sin(elapsed * 7 + gu.phase)) * 0.05;
        } else {
            gu.tex.repeat.x = 0.25;
            gu.tex.offset.set(0.25, 0);
            gu.spr.position.y = 0.03 + Math.abs(Math.sin(elapsed * 2.3 + gu.phase)) * 0.07;
            gu.spr.material.rotation = Math.sin(elapsed * 1.4 + gu.phase) * 0.045;
        }
    }
    function guestDetach(gu, stop) {
        world.attach(gu.spr);
        gu.spr.position.set(stop.point[0], 0.03, stop.point[1]);
        gu.spr.scale.set(1.45, 1.45, 1);
        gu.spr.material.rotation = 0;
        gu.node = stop.home;
        gu.cab = null;
        if (gu.seatKey) { seatTaken.delete(gu.seatKey); gu.seatKey = null; }
        gu.shadow.position.set(stop.point[0], 0.02, stop.point[1]);
        gu.state = 'idle';
        gu.timer = 1.5 + Math.random() * 2;
        gu.shadow.visible = true;
    }
    function guestRideStart(gu, kind, dur) {
        // 上設施先切回站立幀，不然會凍在走路循環的中間格
        gu.tex.repeat.x = 0.25;
        gu.tex.offset.set(0.25, 0);
        gu.spr.material.rotation = 0;
        gu.shadow.visible = false;
        gu.rideKind = kind;
        gu.rideDur = dur;
        gu.rideT = 0;
        gu.state = 'ride';
    }
    function stepGuest(gu, elapsed, dt) {
        if (gu.state === 'ride') {
            gu.rideT += dt;
            let done = gu.rideT > (gu.rideDur || 13);
            if (gu.rideKind === 'ferris' && gu.cab) {
                gu.cab.getWorldPosition(tmpV);
                world.worldToLocal(tmpV);
                if (gu.rideT > 6 && tmpV.y < 1.5) done = true;
            }
            if (done) guestDetach(gu, gu.stop);
            return;
        }
        if (gu.state === 'play') {
            // 建築型景點：走進設施墊區內停留參觀（影子跟著人）
            guestSetFrame(gu, 'idle', elapsed, 0, 0);
            gu.shadow.position.set(gu.spr.position.x, 0.02, gu.spr.position.z);
            gu.timer -= dt;
            if (gu.timer <= 0) {
                gu.path = [gu.stop.point];
                gu.goal = 'leave';
                gu.state = 'walk';
            }
            return;
        }
        if (gu.state === 'idle') {
            guestSetFrame(gu, 'idle', elapsed, 0, 0);
            gu.timer -= dt;
            if (gu.timer > 0) return;
            // 選下一個目的地：55% 去設施（其中 70% 優先挑可搭乘的六種），
            // 其餘在路網上隨機逛。可搭乘的一律真的坐上去，建築型走進墊區參觀。
            if (Math.random() < 0.55) {
                const stopIds = Object.keys(rideStops);
                const sid = Math.random() < 0.7
                    ? BOARDABLE[Math.floor(Math.random() * BOARDABLE.length)]
                    : stopIds[Math.floor(Math.random() * stopIds.length)];
                gu.stop = rideStops[sid];
                gu.path = gu.node === gu.stop.home ? [gu.stop.point] : [GUEST_NODES[gu.stop.home], gu.stop.point];
                gu.goal = BOARDABLE.includes(sid) ? 'ride' : 'visit';
            } else {
                const opts = GUEST_EDGES[gu.node].filter((n) => n !== gu.node);
                const nn = opts[Math.floor(Math.random() * opts.length)];
                gu.stop = null;
                gu.path = [GUEST_NODES[nn]];
                gu.goalNode = nn;
                gu.goal = 'stroll';
            }
            gu.state = 'walk';
            return;
        }
        // walk
        const target = gu.path[0];
        const dx = target[0] - gu.spr.position.x;
        const dz = target[1] - gu.spr.position.z;
        const dist = Math.hypot(dx, dz);
        const step = 1.1 * dt;
        if (dist <= Math.max(step, 0.05)) {
            gu.spr.position.x = target[0];
            gu.spr.position.z = target[1];
            gu.path.shift();
            if (gu.path.length === 0) {
                if (gu.goal === 'stroll') {
                    gu.node = gu.goalNode;
                    gu.state = 'idle';
                    gu.timer = 1.2 + Math.random() * 2.5;
                } else if (gu.goal === 'leave') {
                    gu.node = gu.stop.home;
                    gu.state = 'idle';
                    gu.timer = 1.2 + Math.random() * 2.5;
                } else if (gu.goal === 'visit') {
                    // 到了建築型景點入口，繼續走進設施墊區內
                    gu.path = [gu.stop.visit];
                    gu.goal = 'enter';
                    gu.state = 'walk';
                } else if (gu.goal === 'enter') {
                    gu.node = gu.stop.home;
                    gu.state = 'play';
                    gu.timer = 6 + Math.random() * 4;
                } else {
                    // goal === 'ride'：真的搭上去；座位被佔滿才退回在入口看
                    const r = gu.stop.ride;
                    let boarded = false;
                    if (r.id === 'carousel' && r.spin) {
                        const key = claimSeat('carousel', 0);
                        if (key) {
                            const a = Math.random() * Math.PI * 2;
                            r.spin.attach(gu.spr);
                            gu.spr.position.set(Math.cos(a) * 1.45, 0.38, Math.sin(a) * 1.45);
                            gu.spr.scale.set(1.1, 1.1, 1);
                            gu.seatKey = key;
                            guestRideStart(gu, 'carousel', 13);
                            boarded = true;
                        }
                    } else if (r.id === 'ferris' && r.cabs && r.cabs.length > 1) {
                        for (let tryI = 0; tryI < 3 && !boarded; tryI++) {
                            const ci = 1 + Math.floor(Math.random() * (r.cabs.length - 1));
                            const key = claimSeat('ferris', ci);
                            if (!key) continue;
                            r.cabs[ci].attach(gu.spr);
                            gu.spr.position.set(0, -0.52, 0);
                            gu.spr.scale.set(0.95, 0.95, 1);
                            gu.cab = r.cabs[ci];
                            gu.seatKey = key;
                            guestRideStart(gu, 'ferris', 40);
                            boarded = true;
                        }
                    } else if (BOARD[r.id]) {
                        const spec = BOARD[r.id];
                        const seats = spec.seats(r);
                        for (let si = 0; si < seats.length && !boarded; si++) {
                            const key = claimSeat(r.id, si);
                            if (!key) continue;
                            seats[si].obj.attach(gu.spr);
                            gu.spr.position.set(seats[si].pos[0], seats[si].pos[1], seats[si].pos[2]);
                            gu.spr.scale.set(seats[si].scale, seats[si].scale, 1);
                            gu.seatKey = key;
                            guestRideStart(gu, r.id, spec.dur);
                            boarded = true;
                        }
                    }
                    if (!boarded) {
                        gu.node = gu.stop.home;
                        gu.state = 'idle';
                        gu.timer = 3 + Math.random() * 3;
                    }
                }
            }
        } else {
            const vx = (dx / dist) * 1.1;
            const vz = (dz / dist) * 1.1;
            gu.spr.position.x += vx * dt;
            gu.spr.position.z += vz * dt;
            guestSetFrame(gu, 'walk', elapsed, vx, vz);
        }
        gu.shadow.position.set(gu.spr.position.x, 0.02, gu.spr.position.z);
    }

    /* ── 相機與控制 ── */
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minPolarAngle = 0.42;
    controls.maxPolarAngle = 1.3;
    controls.minDistance = 12;
    controls.maxDistance = 70;
    controls.target.set(0, 2.6, 0);
    controls.autoRotate = !reduced;
    controls.autoRotateSpeed = 0.45;

    const DEFAULT_AZ = 0;
    const DEFAULT_POLAR = 1.08;
    const tmp = new THREE.Vector3();

    function fitDistance() {
        const w = stage.clientWidth || 1;
        const h = stage.clientHeight || 1;
        const aspect = w / h;
        const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
        const hHalf = Math.atan(Math.tan(vHalf) * aspect);
        const need = 12.1;
        // 縱向要放得下「島的縱深 + 後排高設施」；0.86 是截圖調出來的係數
        return Math.min(66, Math.max(need / Math.tan(hHalf), (need * 0.86) / Math.tan(vHalf)));
    }

    function placeCamera(az, polar) {
        const dist = fitDistance();
        const s = Math.sin(polar);
        camera.position.set(
            controls.target.x + dist * s * Math.sin(az),
            controls.target.y + dist * Math.cos(polar),
            controls.target.z + dist * s * Math.cos(az),
        );
        controls.update();
    }

    let firstFit = true;
    function resize() {
        const w = stage.clientWidth || 1;
        const h = stage.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        for (const r of rides) {
            r.chipW = r.el.offsetWidth;
            r.chipH = r.el.offsetHeight;
        }
        // 第一次一定要用預設視角：OrbitControls 的 spherical 初始 phi 是 0，
        // 直接讀 getPolarAngle() 會把鏡頭放到正上方（近乎俯視），馬跟熱氣球會被頂棚擋住。
        if (firstFit) {
            placeCamera(DEFAULT_AZ, DEFAULT_POLAR);
            firstFit = false;
        } else {
            placeCamera(controls.getAzimuthalAngle(), controls.getPolarAngle());
        }
        if (reduced) renderOnce();
    }

    /* ── 標籤：把 .ride <a> 貼到各設施頂端 ── */
    const projected = new THREE.Vector3();
    function updateChips() {
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        for (const r of rides) {
            projected.copy(r.anchor);
            r.holder.localToWorld(projected);
            projected.project(camera);
            const x = (projected.x * 0.5 + 0.5) * w;
            const y = (-projected.y * 0.5 + 0.5) * h;
            const left = Math.min(Math.max(x - r.chipW / 2, 4), Math.max(4, w - r.chipW - 4));
            const top = Math.min(Math.max(y - r.chipH - 10, 4), Math.max(4, h - r.chipH - 4));
            r.el.style.left = `${Math.round(left)}px`;
            r.el.style.top = `${Math.round(top)}px`;
        }
    }

    /* ── 點擊 / hover ── */
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    function pick(ev) {
        const rect = canvas.getBoundingClientRect();
        pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hit = raycaster.intersectObjects(proxies, false)[0];
        return hit ? hit.object.userData.ride : null;
    }

    let hovered = null;
    function setHover(ride) {
        if (hovered === ride) return;
        if (hovered) hovered.el.classList.remove('is-hover');
        hovered = ride;
        if (ride) ride.el.classList.add('is-hover');
        canvas.style.cursor = ride ? 'pointer' : '';
        if (reduced) renderOnce();
    }

    let down = null;
    canvas.addEventListener('pointerdown', (ev) => {
        down = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointermove', (ev) => {
        if (ev.pointerType === 'touch') return;
        setHover(pick(ev));
    });
    canvas.addEventListener('pointerleave', () => setHover(null));
    canvas.addEventListener('pointerup', (ev) => {
        if (!down) return;
        const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
        const quick = performance.now() - down.t < 600;
        down = null;
        if (moved < 6 && quick) {
            const ride = pick(ev);
            if (ride && ride.id === 'train') {
                // 小火車連的是首頁下方的鐵道地圖面板：切換視角並捲過去，不跳頁。
                const railBtn = document.querySelector('[data-park-view="rail"]');
                if (railBtn) railBtn.click();
                const panel = document.querySelector('[data-rail-panel]');
                if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else if (ride && ride.url) window.location.href = ride.url;
        }
    });
    for (const r of rides) {
        r.el.addEventListener('pointerenter', () => setHover(r));
        r.el.addEventListener('pointerleave', () => setHover(null));
        r.el.addEventListener('focus', () => setHover(r));
        r.el.addEventListener('blur', () => setHover(null));
    }

    /* ── 舞台上的兩顆按鈕 ── */
    const btnSpin = stage.querySelector('[data-park-spin]');
    const btnReset = stage.querySelector('[data-park-reset]');
    let spinWanted = !reduced;
    if (btnSpin) {
        btnSpin.setAttribute('aria-pressed', String(spinWanted));
        btnSpin.addEventListener('click', () => {
            spinWanted = !spinWanted;
            controls.autoRotate = spinWanted;
            btnSpin.setAttribute('aria-pressed', String(spinWanted));
        });
    }
    let idleTimer = 0;
    controls.addEventListener('start', () => {
        controls.autoRotate = false;
        window.clearTimeout(idleTimer);
    });
    controls.addEventListener('end', () => {
        window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(() => {
            controls.autoRotate = spinWanted;
        }, 8000);
    });
    if (btnReset) {
        btnReset.addEventListener('click', () => {
            controls.target.set(0, 2.6, 0);
            placeCamera(DEFAULT_AZ, DEFAULT_POLAR);
            if (reduced) renderOnce();
        });
    }

    /* 減動效模式沒有 rAF 迴圈，change 事件排一個 rAF 再渲染。
       不能在 change handler 裡直接呼叫 renderOnce()：OrbitControls.update()
       是在 dispatchEvent 回來後才更新 _lastPosition，同步重入 update()
       會永遠看到舊基準、不斷再派 change → 無限遞迴爆 stack（實測 2400 層）。 */
    let disposed = false;
    let changeQueued = false;
    controls.addEventListener('change', () => {
        if (!reduced || changeQueued || disposed) return;
        changeQueued = true;
        requestAnimationFrame(() => {
            changeQueued = false;
            if (!disposed) renderOnce();
        });
    });

    /* ── 繪製迴圈 ── */
    let elapsed = 0;
    let visible = true;
    const clock = new THREE.Clock();

    function step(dt) {
        elapsed += dt;
        // 天空連續推進：即時模式每幀照真實時鐘重算太陽／月亮軌跡（預覽模式釘住不動）
        if (!skyFrozen) updateSky(PARK_THEME.skyDate || new Date());
        updateFestivals(dt);
        if (starField.visible && !reduced) starUniforms.uTime.value = elapsed;
        if (constPoints.visible && !reduced) constUniforms.uTime.value = elapsed;
        for (const r of rides) {
            r.update(elapsed, dt);
            const target = hovered === r ? 1 : 0;
            r.hover += (target - r.hover) * Math.min(1, dt * 10);
            r.holder.scale.setScalar(LAYOUT[r.id].scale * (1 + r.hover * 0.07));
        }
        // 隨機訪客：散步、搭乘六種遊樂設施、走進建築景點參觀（stepGuest 狀態機）
        if (!reduced) {
            for (const gu of guests) stepGuest(gu, elapsed, dt);
        }
        if (cloudGroup.visible) cloudGroup.rotation.y = elapsed * 0.008;
        if (rainPts.visible) {
            const pos = rainPts.geometry.attributes.position;
            const fall = drizzleOn && wxKind !== 'rain' && wxKind !== 'thunder' ? 5 : 11;
            for (let i = 0; i < pos.count; i++) {
                let y = pos.getY(i) - dt * fall;
                if (y < 0) y += 14;
                pos.setY(i, y);
            }
            pos.needsUpdate = true;
        }
        // 季節粒子：下落＋橫向搖擺，落到底回到頂（模式決定落速）
        if (seasonPts.visible) {
            const fall = seasonMode === 'petal' ? 0.55 : seasonMode === 'leaf' ? 0.85 : 0.95;
            const swayAmp = seasonMode === 'snow' ? 0.35 : 0.6;
            for (let i = 0; i < SEASON_N; i++) {
                let y = seasonPos[i * 3 + 1] - dt * fall * (0.7 + (seasonSeed[i] % 0.6));
                seasonPos[i * 3] += Math.sin(elapsed * 1.25 + seasonSeed[i]) * dt * swayAmp;
                seasonPos[i * 3 + 2] += Math.cos(elapsed * 0.9 + seasonSeed[i] * 1.7) * dt * swayAmp * 0.6;
                if (y < 0) {
                    y = 11 + Math.random() * 2;
                    const r = Math.sqrt(Math.random()) * 12;
                    const a = Math.random() * Math.PI * 2;
                    seasonPos[i * 3] = Math.cos(a) * r;
                    seasonPos[i * 3 + 2] = Math.sin(a) * r;
                }
                seasonPos[i * 3 + 1] = y;
            }
            seasonGeo.attributes.position.needsUpdate = true;
        }
        // 螢火蟲：低空慢漂＋整體明暗呼吸（個別閃爍靠位置錯相位營造，不逐點算）
        if (flyPts.visible) {
            for (let i = 0; i < FLY_N; i++) {
                flyPos[i * 3] += Math.sin(elapsed * 0.55 + flySeed[i] * 3.1) * dt * 0.4;
                flyPos[i * 3 + 1] += Math.sin(elapsed * 0.8 + flySeed[i] * 5.3) * dt * 0.18;
                flyPos[i * 3 + 2] += Math.cos(elapsed * 0.45 + flySeed[i] * 2.2) * dt * 0.4;
            }
            flyGeo.attributes.position.needsUpdate = true;
            flyMat.opacity = flyStrength * (0.55 + 0.45 * Math.sin(elapsed * 2.1));
        }
        if (snowPts.visible) {
            const pos = snowPts.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                let y = pos.getY(i) - dt * 1.15;
                if (y < 0) y += 14;
                pos.setY(i, y);
            }
            pos.needsUpdate = true;
            snowPts.position.x = Math.sin(elapsed * 0.45) * 0.5;
            snowPts.position.z = Math.cos(elapsed * 0.32) * 0.4;
        }
        // 雷雨閃光：每 5–14 秒一次雙閃，只抬半球光、不動其他狀態；
        // reduced-motion 時雨粒子已被 applyEnv 關掉，這裡也直接不進來。
        // 走 flashBoost 是因為 updateSky 每幀會重設 hemi.intensity，兩邊才不會打架。
        if (wxKind === 'thunder' && !reduced) {
            if (flashT >= 0) {
                flashT += dt;
                const on = flashT < 0.09 || (flashT > 0.17 && flashT < 0.27);
                flashBoost = on ? 1.5 : 0;
                if (flashT > 0.45) {
                    flashT = -1;
                    flashBoost = 0;
                }
            } else {
                flashWait -= dt;
                if (flashWait <= 0) {
                    flashT = 0;
                    flashWait = 5 + Math.random() * 9;
                }
            }
            hemi.intensity = hemiBaseI + flashBoost;
        }
    }

    function renderOnce() {
        controls.update();
        updateChips();
        renderer.render(scene, camera);
    }

    function frame() {
        requestAnimationFrame(frame);
        if (!visible || document.hidden) {
            clock.getDelta();
            return;
        }
        const dt = Math.min(clock.getDelta(), 0.05);
        step(dt);
        renderOnce();
    }

    const io = new IntersectionObserver(
        (entries) => {
            visible = entries.some((e) => e.isIntersecting);
        },
        { rootMargin: '120px' },
    );
    io.observe(stage);

    const ro = new ResizeObserver(() => resize());
    ro.observe(stage);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize);

    /* 環境狀態啟動：預覽參數 > park-env 已發布的狀態 > 本地時鐘；
       之後訂閱 'park-env' 事件（天氣與地點查到後會再發布一次）。
       date/lat/lon 一起帶進來，太陽軌跡才會跟著地點與季節走。 */
    const preview = readPreview();
    const published = window.__parkEnv || null;
    const previewMs = previewEpoch(preview);
    applyEnv({
        tod: preview.tod || (published && published.tod) || parkTod(),
        wx: preview.wx || (published && published.wx) || null,
        cloud: preview.wx ? WX_DEFAULT_CLOUD[preview.wx] : published ? published.cloud : null,
        date: published && published.date ? published.date : previewMs != null ? previewMs : Date.now(),
        festival: published && published.festival ? published.festival : null,
        solarTerm: published && published.solarTerm ? published.solarTerm : null,
        temp: published && typeof published.temp === 'number' ? published.temp : null,
        lat: published && typeof published.lat === 'number' ? published.lat : preview.lat,
        lon: published && typeof published.lon === 'number' ? published.lon : preview.lon,
        preview: preview.active || !!(published && published.preview),
    });
    const onParkEnv = (e) => {
        if (!disposed) applyEnv(e.detail);
    };
    window.addEventListener('park-env', onParkEnv);

    resize();
    step(0);
    renderOnce();
    if (!reduced) requestAnimationFrame(frame);

    window.addEventListener('pagehide', () => {
        disposed = true;
        io.disconnect();
        ro.disconnect();
        window.removeEventListener('park-env', onParkEnv);
        renderer.dispose();
    });
    return true;
}
