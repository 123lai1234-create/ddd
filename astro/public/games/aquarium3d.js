/**
 * 首頁水族缸 3D 模型層（three.js r160，站上既有 vendor）
 *
 * 由 src/lib/aquarium.js 動態載入（importmap 解析 'three' 與
 * 'three/addons/'）。模型為 TRELLIS.2 生成的真魚蝦 GLB，離線烘焙時
 * 已正規化：長軸 = X、頭朝 +X、中心在原點、全長 = 1 單位。
 *
 * 游動：頂點著色器波浪（沿身體軸正弦、振幅往尾部放大）＋群組的
 * 位置/航向（由 aquarium.js 的 Creature 運動學驅動）。蝦另有
 * uCurl 蜷尾量，彈尾時腹部下蜷＋波幅放大。
 * 載入失敗或無 WebGL 時回傳 null，aquarium.js 退回 2D 向量畫法。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const WATER_TINT = new THREE.Color(0x2b7d8c);

export async function createFishLayer(tank, opts) {
    const small = !!opts.small;
    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: !small, alpha: true, powerPreference: 'low-power' });
    } catch (e) {
        return null;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const glCanvas = renderer.domElement;
    glCanvas.className = 'aqua-gl';
    glCanvas.setAttribute('aria-hidden', 'true');
    glCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    const links = tank.querySelector('.aqua-links');
    tank.insertBefore(glCanvas, links || null);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 4000);
    scene.add(new THREE.HemisphereLight(0xd8f4ff, 0x14333c, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(0.4, 0.9, 1.2);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fd4e8, 0.55);
    fill.position.set(-0.7, -0.2, 0.8);
    scene.add(fill);

    const loader = new GLTFLoader();
    const entries = new Map(); // id -> { group, uniforms, yaw }
    let W = 0, H = 0, DPR = 1;

    function setSize(w, h, dpr) {
        W = w; H = h; DPR = dpr;
        renderer.setPixelRatio(Math.min(dpr, small ? 1.5 : 2));
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        const dist = (h / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        camera.position.set(0, 0, dist);
        camera.near = Math.max(1, dist - 400);
        camera.far = dist + 800;
        camera.updateProjectionMatrix();
        buildDecor();
    }

    /* ── 程序化造景（免模型檔）：依 aquarium-config.js 的 decor3d 清單
       用 three.js 基本幾何拼出溪石/海草/珊瑚/海葵/貝殼/海星/沉木/微光球。
       座標與魚同制：1 單位 = 1 CSS px、原點在缸中心、基座貼底床。 ── */
    let decorGroup = null;
    let decorRecipe = null; // { list, substrateH }
    function seededRand(seed) {
        let s = (seed >>> 0) || 1;
        return () => (s = (s * 16807) % 2147483647) / 2147483647;
    }
    function stdMat(color, extra) {
        return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.9, metalness: 0 }, extra || {}));
    }
    function disposeGroup(g) {
        g.traverse((o) => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
        });
    }
    function decorRock(item, rand) {
        const g = new THREE.Group();
        const c = item.color ? new THREE.Color(item.color) : new THREE.Color(0x5d6d6e);
        const main = new THREE.Mesh(new THREE.IcosahedronGeometry(26, 0), stdMat(c));
        main.scale.set(1, 0.62, 0.82);
        main.position.y = 12;
        main.rotation.set(rand() * 0.4, rand() * 3, rand() * 0.3);
        g.add(main);
        const sub = new THREE.Mesh(new THREE.IcosahedronGeometry(15, 0), stdMat(c.clone().offsetHSL(0, 0, 0.04)));
        sub.scale.set(1, 0.6, 0.8);
        sub.position.set(24, 6, 6);
        g.add(sub);
        return g;
    }
    function decorKelp(item, rand) {
        const g = new THREE.Group();
        const m = stdMat(0x2e7d5b, { side: THREE.DoubleSide });
        const blades = 4 + Math.floor(rand() * 2);
        for (let i = 0; i < blades; i++) {
            const h = 48 + rand() * 34;
            const geo = new THREE.PlaneGeometry(7, h, 1, 4);
            geo.translate(0, h / 2, 0);
            const pos = geo.attributes.position;
            const ph = rand() * 6.28;
            for (let v = 0; v < pos.count; v++) {
                const y01 = (pos.getY(v)) / h;
                pos.setX(v, pos.getX(v) + Math.sin(y01 * 2.4 + ph) * 8 * y01);
            }
            geo.computeVertexNormals();
            const blade = new THREE.Mesh(geo, m);
            blade.position.x = (i - blades / 2) * 7 + rand() * 4;
            blade.rotation.y = rand() * 1.2;
            g.add(blade);
        }
        return g;
    }
    function decorCoral(item, rand) {
        const g = new THREE.Group();
        const m = stdMat(item.color ? new THREE.Color(item.color) : new THREE.Color(0xe8875e));
        function branch(len, rad, depth) {
            const b = new THREE.Group();
            const cyl = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.66, rad, len, 5), m);
            cyl.position.y = len / 2;
            b.add(cyl);
            if (depth > 0) {
                const kids = 2 + Math.floor(rand() * 2);
                for (let i = 0; i < kids; i++) {
                    const child = branch(len * (0.62 + rand() * 0.14), rad * 0.68, depth - 1);
                    child.position.y = len * (0.82 + rand() * 0.16);
                    child.rotation.set((rand() - 0.5) * 0.95, (i / kids) * Math.PI * 2, (rand() - 0.5) * 0.95);
                    b.add(child);
                }
            } else {
                const tip = new THREE.Mesh(new THREE.SphereGeometry(rad * 0.8, 6, 5), m);
                tip.position.y = len;
                b.add(tip);
            }
            return b;
        }
        g.add(branch(30, 5.2, 3));
        const b2 = branch(22, 4.2, 2);
        b2.position.set(13, 0, 4); b2.rotation.z = 0.35;
        g.add(b2);
        const b3 = branch(19, 3.8, 2);
        b3.position.set(-13, 0, -3); b3.rotation.z = -0.3;
        g.add(b3);
        return g;
    }
    function decorBrain(item, rand) {
        const g = new THREE.Group();
        const geo = new THREE.SphereGeometry(25, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2);
        const pos = geo.attributes.position;
        for (let v = 0; v < pos.count; v++) {
            const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
            const n = 1 + 0.07 * Math.sin(x * 0.55) * Math.cos(z * 0.5) + 0.05 * Math.sin((x + z) * 0.9);
            pos.setXYZ(v, x * n, y * n, z * n);
        }
        geo.computeVertexNormals();
        const dome = new THREE.Mesh(geo, stdMat(0xc9a86a));
        dome.scale.set(1, 0.72, 0.9);
        g.add(dome);
        const small = new THREE.Mesh(new THREE.SphereGeometry(14, 14, 9, 0, Math.PI * 2, 0, Math.PI / 2), stdMat(0xbf9a58));
        small.scale.set(1, 0.7, 0.9);
        small.position.set(20, 0, 8);
        g.add(small);
        return g;
    }
    function decorAnemone(item, rand) {
        const g = new THREE.Group();
        const base = new THREE.Mesh(new THREE.CylinderGeometry(10, 14, 13, 8), stdMat(0x9c6b4f));
        base.position.y = 6;
        g.add(base);
        const tm = stdMat(0xe2799b);
        const tipM = stdMat(0xf2a7c3);
        for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            const r = 2.5 + (i % 3) * 3.2;
            const t = new THREE.Group();
            t.position.set(Math.cos(a) * r, 12, Math.sin(a) * r);
            t.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
            const cone = new THREE.Mesh(new THREE.ConeGeometry(2.6, 17, 5), tm);
            cone.position.y = 8;
            t.add(cone);
            const tip = new THREE.Mesh(new THREE.SphereGeometry(2.5, 6, 5), tipM);
            tip.position.y = 17;
            t.add(tip);
            g.add(t);
        }
        return g;
    }
    function decorShell(item, rand) {
        const g = new THREE.Group();
        const m = stdMat(0xe8dcc4);
        const bot = new THREE.Mesh(new THREE.SphereGeometry(13, 12, 8), m);
        bot.scale.set(1, 0.42, 0.78);
        bot.position.y = 3;
        g.add(bot);
        const top = new THREE.Mesh(new THREE.SphereGeometry(12, 12, 8), stdMat(0xdcc7a8));
        top.scale.set(1, 0.42, 0.78);
        top.position.set(-2, 7, 0);
        top.rotation.z = 0.5;
        g.add(top);
        return g;
    }
    function decorStarfish(item, rand) {
        const g = new THREE.Group();
        const shape = new THREE.Shape();
        const arms = 5, R = 20, r = 8.5;
        for (let i = 0; i < arms * 2; i++) {
            const a = (i / (arms * 2)) * Math.PI * 2 - Math.PI / 2;
            const rad = i % 2 === 0 ? R : r;
            const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
            if (i === 0) shape.moveTo(x, y);
            else {
                const pa = ((i - 1) / (arms * 2)) * Math.PI * 2 - Math.PI / 2;
                const prad = (i - 1) % 2 === 0 ? R : r;
                const mx = Math.cos((a + pa) / 2) * prad * 0.92, my = Math.sin((a + pa) / 2) * prad * 0.92;
                shape.quadraticCurveTo(mx, my, x, y);
            }
        }
        shape.closePath();
        const geo = new THREE.ExtrudeGeometry(shape, { depth: 4.5, bevelEnabled: true, bevelSize: 2.2, bevelThickness: 2, bevelSegments: 1 });
        const star = new THREE.Mesh(geo, stdMat(0xe8862e));
        star.rotation.x = -Math.PI / 2;
        star.position.y = 2;
        g.add(star);
        return g;
    }
    function decorDriftwood(item, rand) {
        const g = new THREE.Group();
        const m = stdMat(0x6b4a2f);
        const seg = (len, rad, x, y, rz) => {
            const c = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.72, rad, len, 6), m);
            c.position.set(x, y, 0);
            c.rotation.z = rz;
            g.add(c);
        };
        seg(64, 7, -14, 12, 1.15);
        seg(52, 5.6, 16, 20, 1.85);
        seg(30, 4, 6, 34, 0.7);
        return g;
    }
    function decorGlow(item, rand) {
        const g = new THREE.Group();
        const core = new THREE.Mesh(new THREE.SphereGeometry(5, 10, 8),
            new THREE.MeshBasicMaterial({ color: 0xcfeeff }));
        core.position.y = 26;
        g.add(core);
        const halo = new THREE.Mesh(new THREE.SphereGeometry(11, 12, 10),
            new THREE.MeshBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.22 }));
        halo.position.y = 26;
        g.add(halo);
        for (let i = 0; i < 3; i++) {
            const dot = new THREE.Mesh(new THREE.SphereGeometry(1.8, 6, 5),
                new THREE.MeshBasicMaterial({ color: 0x9fe8ff }));
            dot.position.set((rand() - 0.5) * 34, 12 + rand() * 30, (rand() - 0.5) * 16);
            g.add(dot);
        }
        return g;
    }
    const DECOR_BUILDERS = {
        rock: decorRock, kelp: decorKelp, coral: decorCoral, brain: decorBrain,
        anemone: decorAnemone, shell: decorShell, starfish: decorStarfish,
        driftwood: decorDriftwood, glow: decorGlow,
    };
    function setDecor(list, substrateH) {
        decorRecipe = { list: list || [], substrateH: substrateH || 24 };
        buildDecor();
    }
    function buildDecor() {
        if (!decorRecipe || !W || !H) return;
        if (decorGroup) { scene.remove(decorGroup); disposeGroup(decorGroup); decorGroup = null; }
        decorGroup = new THREE.Group();
        const rand = seededRand(20261228);
        const baseY = -H / 2 + decorRecipe.substrateH;
        for (const item of decorRecipe.list) {
            const builder = DECOR_BUILDERS[item.type];
            if (!builder) continue;
            const g = builder(item, rand);
            g.scale.setScalar(item.s || 1);
            g.position.set((item.x - 0.5) * W, baseY - 2, item.z || 0);
            g.rotation.y = rand() * Math.PI * 2;
            decorGroup.add(g);
        }
        scene.add(decorGroup);
    }
    function hideAll() {
        for (const e of entries.values()) e.group.visible = false;
    }

    function patchMaterial(mat, U) {
        mat.onBeforeCompile = (sh) => {
            sh.uniforms.uTime = U.uTime;
            sh.uniforms.uAmp = U.uAmp;
            sh.uniforms.uFreq = U.uFreq;
            sh.uniforms.uSpeed = U.uSpeed;
            sh.uniforms.uCurl = U.uCurl;
            sh.vertexShader = [
                'uniform float uTime;', 'uniform float uAmp;', 'uniform float uFreq;',
                'uniform float uSpeed;', 'uniform float uCurl;',
            ].join('\n') + '\n' + sh.vertexShader.replace('#include <begin_vertex>', [
                '#include <begin_vertex>',
                'float aqT01 = clamp(0.5 - position.x, 0.0, 1.0);',
                'float aqW = sin(aqT01 * uFreq - uTime * uSpeed);',
                'transformed.z += aqW * uAmp * pow(aqT01, 1.6);',
                'transformed.y -= uCurl * aqT01 * aqT01 * 0.38;',
            ].join('\n'));
        };
        // onBeforeCompile 需自訂 cache key，避免 three 依程式碼快取混用
        mat.customProgramCacheKey = () => 'aquafish-wave';
    }

    async function load(id, meta) {
        try {
            const gltf = await loader.loadAsync('/models/aquarium/' + id + '.glb');
            const group = new THREE.Group();
            const U = {
                uTime: { value: 0 },
                uAmp: { value: meta.kind === 'shrimp' ? 0.012 : 0.045 },
                uFreq: { value: meta.waveFreq || 9.0 },
                uSpeed: { value: 6.0 },
                uCurl: { value: 0 },
            };
            const fogF = (1 - meta.depth) * 0.30;
            gltf.scene.traverse((o) => {
                if (o.isMesh) {
                    o.frustumCulled = false;
                    const mats = Array.isArray(o.material) ? o.material : [o.material];
                    for (const m of mats) {
                        if (fogF > 0.02 && m.color) m.color.lerp(WATER_TINT, fogF);
                        patchMaterial(m, U);
                    }
                }
            });
            group.add(gltf.scene);
            group.visible = false;
            scene.add(group);
            entries.set(id, { group, U, yaw: meta.dir > 0 ? 0 : Math.PI, meta });
            return true;
        } catch (e) {
            return false;
        }
    }

    // creatures: [{id, kind, depth, dir, waveFreq}]
    async function loadAll(list) {
        const results = {};
        await Promise.all(list.map(async (m) => { results[m.id] = await load(m.id, m); }));
        return results;
    }

    function sync(creatures, t, dt) {
        for (const c of creatures) {
            const e = entries.get(c.id);
            if (!e) continue;
            const g = e.group;
            g.visible = true;
            // 世界座標：1 單位 = 1 CSS px，原點在缸中心
            g.position.set(c.x - W / 2, H / 2 - c.y, (c.depth - 0.5) * 110);
            const s = c.len; // 模型全長已正規化為 1
            g.scale.set(s, s, s);
            // 航向：左右用 Y 軸平滑轉身（看得見另一側），上下用 Z 軸小傾角
            const targetYaw = Math.cos(c.heading) >= 0 ? 0 : Math.PI;
            let dy = targetYaw - e.yaw;
            while (dy > Math.PI) dy -= Math.PI * 2;
            while (dy < -Math.PI) dy += Math.PI * 2;
            e.yaw += dy * Math.min(1, dt * 2.6 + 0.001);
            g.rotation.order = 'YZX';
            g.rotation.y = e.yaw;
            g.rotation.z = -Math.sin(c.heading) * 0.32 * Math.cos(e.yaw);
            g.rotation.x = Math.sin(c.heading) * 0.10;
            // 波浪參數
            e.U.uTime.value = t + c.phase;
            if (c.sp.kind === 'shrimp') {
                const flick = Math.max(0, (c.curl - 0.3) / 0.7); // 0..1 彈尾強度
                e.U.uAmp.value = 0.012 + flick * 0.05;
                e.U.uCurl.value = flick * 0.85;
                e.U.uSpeed.value = 5.0 + flick * 9.0;
            } else {
                const burst = c.burstT > 0 ? 1 : 0;
                e.U.uAmp.value = (c.id === 'eel' ? 0.075 : 0.045) + burst * 0.035;
                e.U.uSpeed.value = 6.0 + burst * 4.5 + (c.speedNow || 0) * 2.2;
            }
        }
    }

    function render() {
        renderer.render(scene, camera);
    }

    return { setSize, loadAll, sync, render, setDecor, hideAll, has: (id) => entries.has(id) };
}
