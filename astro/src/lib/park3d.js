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
import { parkTod, readPreview, WX_DEFAULT_CLOUD } from './park-env.js';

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
    const rider = doll('cat', 1.1);
    rider.position.set(0, -1.12, 0);
    float.add(rider);

    return {
        group: g,
        height: 5.9,
        radius: 1.5,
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

    const bulbs = new THREE.InstancedMesh(sphere(0.075, 8, 6), lam(GOLD), 14);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        m4.makeTranslation(Math.cos(a) * 2.45, 2.42, Math.sin(a) * 2.45);
        bulbs.setMatrixAt(i, m4);
    }
    spin.add(bulbs);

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
    }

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

const BUILDERS = {
    ferris: buildFerris,
    balloon: buildBalloon,
    carousel: buildCarousel,
    coaster: buildCoaster,
    tower: buildTower,
    castle: buildCastle,
    lab: buildLab,
};

/* 島上的配置：高的放後面（-Z），矮的放前面，預設視角才不會互相擋住 */
const LAYOUT = {
    ferris: { x: -5.0, z: -4.0, rot: 0.35, scale: 0.92 },
    tower: { x: 0.2, z: -6.6, rot: 0, scale: 1 },
    castle: { x: 5.0, z: -4.2, rot: -0.35, scale: 1 },
    balloon: { x: -7.2, z: 1.0, rot: 0, scale: 1 },
    coaster: { x: 6.6, z: 1.2, rot: 0, scale: 0.9 },
    carousel: { x: -3.2, z: 5.2, rot: 0, scale: 1 },
    lab: { x: 3.4, z: 5.2, rot: 0, scale: 1 },
};

/* ─── 島、廣場、樹 ───────────────────────────────────────────────── */
function buildIsland() {
    const g = new THREE.Group();

    const island = part(
        lathe(
            [
                // 剖面一定要由下往上、兩端收在軸上：LatheGeometry 的面朝向是
                // 「phi 方向 × 剖面方向」，由上往下寫會讓頂面朝下、從上面看不到。
                [0, -0.7],
                [9.75, -0.62],
                [9.95, -0.22],
                [9.7, 0],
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
        crown.position.y = 0.85;
        tree.add(crown);
        const crown2 = part(new THREE.IcosahedronGeometry(0.3, 1), LEAF, { ink: 0.03, faceted: true });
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
    if (!section || !stage || !canvas) return;

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
        });
    } catch (err) {
        return; // 沒有 WebGL → 維持 2D 卡片
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.classList.add('park-map--3d');

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 2, 0.5, 200);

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
       狀態由 park-env.js 解析（本地時鐘 + Open-Meteo），這裡只負責把狀態
       變成光線、霧、雲與雨雪。狀態還沒到就先用本地時鐘，天氣查到後
       會再收到一次 'park-env' 事件補上；查不到就維持只有時間變化。 */
    scene.fog = new THREE.Fog(0xf6efe2, 70, 160);

    const TOD_PALETTES = {
        dawn: { sun: [13, 4.5, 7], sunColor: 0xffd9a8, sunI: 1.15, hemiSky: 0xfff1dd, hemiGround: 0xe8dcc6, hemiI: 1.3, fog: 0xf3e3c8, fogNear: 55, fogFar: 135 },
        day: { sun: [8, 16, 10], sunColor: 0xfff4e0, sunI: 1.55, hemiSky: 0xfffaf0, hemiGround: 0xe8dcc6, hemiI: 1.7, fog: 0xf6efe2, fogNear: 70, fogFar: 160 },
        dusk: { sun: [-13, 3.8, 7], sunColor: 0xffab7a, sunI: 1.05, hemiSky: 0xffe3c4, hemiGround: 0xdcc4a4, hemiI: 1.15, fog: 0xf0c39c, fogNear: 50, fogFar: 125 },
        night: { sun: [-7, 15, 5], sunColor: 0x9db8e8, sunI: 0.5, hemiSky: 0x8d9cc0, hemiGround: 0x3c3a4e, hemiI: 0.55, fog: 0x33324a, fogNear: 45, fogFar: 115 },
    };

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
    let sunBaseI = 1.55;
    let hemiBaseI = 1.7;
    let flashT = -1;
    let flashWait = 5;

    function applyEnv(env) {
        if (!env || !env.tod) return;
        const p = TOD_PALETTES[env.tod] || TOD_PALETTES.day;
        const cloud = env.cloud != null ? env.cloud : env.wx ? WX_DEFAULT_CLOUD[env.wx] : 0;
        const dim = 1 - 0.5 * (cloud / 100); // 雲越厚，主光越弱
        sun.position.set(p.sun[0], p.sun[1], p.sun[2]);
        sun.color.setHex(p.sunColor);
        sunBaseI = p.sunI * dim;
        sun.intensity = sunBaseI;
        hemi.color.setHex(p.hemiSky);
        hemi.groundColor.setHex(p.hemiGround);
        hemiBaseI = p.hemiI * (1 - 0.25 * (cloud / 100));
        hemi.intensity = hemiBaseI;
        scene.fog.color.setHex(p.fog);
        scene.fog.near = Math.max(30, p.fogNear - cloud * 0.18);
        scene.fog.far = Math.max(70, p.fogFar - cloud * 0.35);
        cloudGroup.visible = cloud > 12;
        cloudMat.opacity = 0.3 + 0.62 * (cloud / 100);
        wxKind = env.wx;
        flashT = -1;
        // reduced-motion：不顯示粒子（雪的飄移與雨的落下都在 step() 裡，迴圈本來就不跑）
        rainPts.visible = !reduced && (wxKind === 'rain' || wxKind === 'thunder');
        snowPts.visible = !reduced && wxKind === 'snow';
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

    /* 設施：資料直接從 DOM 的 .ride 讀，顏色讀 CSS 變數 → 單一真相來源還是在 index.astro */
    const rides = [];
    const proxies = [];
    for (const el of section.querySelectorAll('.ride')) {
        const id = el.dataset.rideId;
        const build = BUILDERS[id];
        const spot = LAYOUT[id];
        if (!build || !spot) continue;
        const cs = getComputedStyle(el);
        const color = new THREE.Color(cs.getPropertyValue('--ride-color').trim() || '#888888');
        const soft = new THREE.Color(cs.getPropertyValue('--ride-soft').trim() || '#cccccc');
        const ride = build({ color, soft });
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
        const need = 10.9;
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
            if (ride && ride.url) window.location.href = ride.url;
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
        for (const r of rides) {
            r.update(elapsed, dt);
            const target = hovered === r ? 1 : 0;
            r.hover += (target - r.hover) * Math.min(1, dt * 10);
            r.holder.scale.setScalar(LAYOUT[r.id].scale * (1 + r.hover * 0.07));
        }
        if (cloudGroup.visible) cloudGroup.rotation.y = elapsed * 0.008;
        if (rainPts.visible) {
            const pos = rainPts.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                let y = pos.getY(i) - dt * 11;
                if (y < 0) y += 14;
                pos.setY(i, y);
            }
            pos.needsUpdate = true;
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
        if (wxKind === 'thunder' && !reduced) {
            if (flashT >= 0) {
                flashT += dt;
                const on = flashT < 0.09 || (flashT > 0.17 && flashT < 0.27);
                hemi.intensity = hemiBaseI + (on ? 1.5 : 0);
                if (flashT > 0.45) {
                    flashT = -1;
                    hemi.intensity = hemiBaseI;
                }
            } else {
                flashWait -= dt;
                if (flashWait <= 0) {
                    flashT = 0;
                    flashWait = 5 + Math.random() * 9;
                }
            }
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
       之後訂閱 'park-env' 事件（天氣查到後會再發布一次）。 */
    const preview = readPreview();
    const published = window.__parkEnv || null;
    applyEnv({
        tod: preview.tod || (published && published.tod) || parkTod(),
        wx: preview.wx || (published && published.wx) || null,
        cloud: preview.wx ? WX_DEFAULT_CLOUD[preview.wx] : published ? published.cloud : null,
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
}
