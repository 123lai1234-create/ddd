/**
 * mascot-viewer.js — 自製 Three.js GLB 檢視器，取代 model-viewer。
 *
 * 2026-12-22：使用者回報主控台警告「Multiple instances of Three.js being
 * imported」——首頁樂園（park3d，bundled three）與人偶的 model-viewer
 * （內嵌另一套 three）各載一份。改由本站自己的 three chunk 提供檢視器：
 * 首頁只剩一套 three，警告消失；model-viewer 不再進首頁。
 *
 * 提供兩個入口，共用同一個 three 模組實例：
 * - attachMascotViewer()：右下角人偶。把 #kawaii-canvas（div）裝飾成
 *   chatbot-main.js / mascot-motions.js 慣用的 model-viewer 相容 API
 *   （src / camera-orbit / camera-target 屬性、animationName、
 *   currentTime、availableAnimations、play()/pause()、exposure、load 事件）。
 * - createStageViewer(container)：首頁人偶展示區 modal 用。可拖曳旋轉、
 *   滾輪縮放、auto-rotate、HDR 環境光、bbox 取景 API、progress/load/error。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const DRACO_PATH = '/scripts/draco/';

let sharedDraco = null;
function getLoader(onProgress) {
    const manager = new THREE.LoadingManager();
    if (onProgress) {
        manager.onProgress = (url, loaded, total) => {
            if (total > 0) onProgress(Math.min(0.95, loaded / total));
        };
    }
    const loader = new GLTFLoader(manager);
    if (!sharedDraco) {
        sharedDraco = new DRACOLoader();
        sharedDraco.setDecoderPath(DRACO_PATH);
        sharedDraco.setDecoderConfig({ type: 'wasm' });
    }
    loader.setDRACOLoader(sharedDraco);
    return loader;
}

let roomEnvPromise = null;
function getRoomEnvironment(renderer) {
    if (!roomEnvPromise) {
        roomEnvPromise = (async () => {
            const pmrem = new THREE.PMREMGenerator(renderer);
            const env = new RoomEnvironment();
            const tex = pmrem.fromScene(env, 0.04).texture;
            pmrem.dispose();
            return tex;
        })();
    }
    return roomEnvPromise;
}

let hdrEnvPromise = null;
function getHdrEnvironment(renderer, url) {
    if (!hdrEnvPromise) {
        hdrEnvPromise = (async () => {
            const tex = await new RGBELoader().loadAsync(url);
            const pmrem = new THREE.PMREMGenerator(renderer);
            const envTex = pmrem.fromEquirectangular(tex).texture;
            tex.dispose();
            pmrem.dispose();
            return envTex;
        })();
    }
    return hdrEnvPromise;
}

function makeBlobShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, 'rgba(0,0,0,0.55)');
    grad.addColorStop(0.7, 'rgba(0,0,0,0.28)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = 1;
    return mesh;
}

function disposeObject(root) {
    root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            mats.forEach((m) => {
                for (const k in m) {
                    if (m[k] && m[k].isTexture) m[k].dispose();
                }
                m.dispose();
            });
        }
    });
}

const ORBIT_RE = /(-?[\d.]+)deg\s+(-?[\d.]+)deg\s+([\d.]+)m/;
const TARGET_RE = /(-?[\d.]+)m\s+(-?[\d.]+)m\s+(-?[\d.]+)m/;
function parseOrbit(str, fallback) {
    const m = ORBIT_RE.exec(str || '');
    if (!m) return fallback;
    return { theta: parseFloat(m[1]), phi: parseFloat(m[2]), radius: parseFloat(m[3]) };
}
function parseTarget(str, fallback) {
    const m = TARGET_RE.exec(str || '');
    if (!m) return fallback;
    return new THREE.Vector3(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
}

/**
 * 核心檢視器：一個 canvas + 一個模型 + 鏡頭軌道。
 * opts: { fov, exposure, hdrUrl (null=RoomEnvironment), interactive, autoRotate }
 */
function createViewer(container, opts) {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    container.appendChild(canvas);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = opts.exposure != null ? opts.exposure : 0.85;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(opts.fov || 30, 1, 0.1, 100);

    const envReady = opts.hdrUrl
        ? getHdrEnvironment(renderer, opts.hdrUrl)
        : getRoomEnvironment(renderer);
    envReady.then((tex) => { scene.environment = tex; }).catch(() => {});

    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(2.5, 4, 3);
    scene.add(key);
    scene.add(new THREE.AmbientLight(0xffffff, 0.35));

    const shadow = makeBlobShadow();
    shadow.material.opacity = 0.55;
    scene.add(shadow);

    const state = {
        orbit: { theta: 0, phi: 82, radius: 3 },
        target: new THREE.Vector3(0, 0, 0),
        model: null,
        mixer: null,
        actions: new Map(),
        clipName: null,
        wantPlay: false,
        wantOnce: false,
        bboxSize: new THREE.Vector3(),
        bboxCenter: new THREE.Vector3(),
        disposed: false,
        loadSeq: 0,
        autoRotate: !!opts.autoRotate,
        lastInteractAt: performance.now(),
    };

    function applyCamera() {
        const phi = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(state.orbit.phi, 5, 175));
        const theta = THREE.MathUtils.degToRad(state.orbit.theta);
        const r = state.orbit.radius;
        camera.position.set(
            state.target.x + r * Math.sin(phi) * Math.sin(theta),
            state.target.y + r * Math.cos(phi),
            state.target.z + r * Math.sin(phi) * Math.cos(theta),
        );
        camera.lookAt(state.target);
    }

    function resize() {
        const w = container.clientWidth, h = container.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    function setClip(name, once) {
        state.clipName = name;
        state.wantOnce = !!once;
        if (!state.mixer) return;
        const next = state.actions.get(name);
        if (!next) return;
        state.actions.forEach((a, n) => { if (n !== name) a.stop(); });
        next.reset();
        next.enabled = true;
        next.paused = false;
        if (once) {
            next.setLoop(THREE.LoopOnce, 1);
            next.clampWhenFinished = true;
        } else {
            next.setLoop(THREE.LoopRepeat, Infinity);
            next.clampWhenFinished = false;
        }
        next.play();
        state.wantPlay = true;
    }

    const api = {
        canvas,
        get availableAnimations() {
            return state.mixer ? Array.from(state.actions.keys()) : [];
        },
        setClip,
        play(once) {
            state.wantPlay = true;
            if (state.clipName) setClip(state.clipName, once);
        },
        pause() {
            state.wantPlay = false;
            const a = state.actions.get(state.clipName);
            if (a) a.paused = true;
        },
        setTime(v) {
            const a = state.actions.get(state.clipName);
            if (a && state.mixer) { a.time = v; state.mixer.update(0); }
        },
        getTime() {
            const a = state.actions.get(state.clipName);
            return a ? a.time : 0;
        },
        setExposure(v) {
            if (typeof v === 'number' && isFinite(v)) renderer.toneMappingExposure = v;
        },
        getExposure() { return renderer.toneMappingExposure; },
        setOrbit(str) {
            state.orbit = parseOrbit(str, state.orbit);
        },
        setOrbitValues(o) { Object.assign(state.orbit, o); },
        getOrbit() { return { ...state.orbit }; },
        setTarget(str) {
            state.target = parseTarget(str, state.target);
        },
        getDimensions() {
            return { x: state.bboxSize.x, y: state.bboxSize.y, z: state.bboxSize.z };
        },
        getBoundingBoxCenter() {
            return { x: state.bboxCenter.x, y: state.bboxCenter.y, z: state.bboxCenter.z };
        },
        setAutoRotate(v) { state.autoRotate = !!v; },
        async load(url, hooks = {}) {
            const seq = ++state.loadSeq;
            const loader = getLoader(hooks.onProgress);
            let gltf;
            try {
                gltf = await loader.loadAsync(url);
            } catch (e) {
                if (seq === state.loadSeq && hooks.onError) hooks.onError(e);
                throw e;
            }
            if (seq !== state.loadSeq || state.disposed) { disposeObject(gltf.scene); return; }
            if (state.model) { scene.remove(state.model); disposeObject(state.model); }
            if (state.mixer) state.mixer.stopAllAction();
            state.model = gltf.scene;
            scene.add(state.model);
            const box = new THREE.Box3().setFromObject(state.model);
            box.getSize(state.bboxSize);
            box.getCenter(state.bboxCenter);
            // 假影子：貼在模型底面、依 footprint 放大
            const foot = Math.max(state.bboxSize.x, state.bboxSize.z, 0.4);
            shadow.scale.set(foot * 1.25, foot * 1.25, 1);
            shadow.position.set(state.bboxCenter.x, box.min.y + 0.002, state.bboxCenter.z);
            state.mixer = null;
            state.actions = new Map();
            if (gltf.animations && gltf.animations.length) {
                state.mixer = new THREE.AnimationMixer(state.model);
                gltf.animations.forEach((clip) => {
                    state.actions.set(clip.name, state.mixer.clipAction(clip));
                });
            }
            if (state.clipName && state.actions.has(state.clipName)) {
                setClip(state.clipName, state.wantOnce);
            } else if (state.actions.has('Idle')) {
                setClip('Idle', false);
            }
            if (hooks.onLoad) hooks.onLoad(api.availableAnimations);
        },
        dispose() {
            state.disposed = true;
            state.loadSeq++;
            ro.disconnect();
            if (state.model) disposeObject(state.model);
            renderer.dispose();
            canvas.remove();
        },
    };

    // ── 互動（modal 模式）：拖曳旋轉、滾輪／雙指縮放 ──────────────
    if (opts.interactive) {
        const pointers = new Map();
        let pinchDist = 0;
        canvas.style.touchAction = 'none';
        canvas.style.pointerEvents = 'auto';
        canvas.addEventListener('pointerdown', (e) => {
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            canvas.setPointerCapture(e.pointerId);
            state.lastInteractAt = performance.now();
            if (pointers.size === 2) {
                const [p1, p2] = [...pointers.values()];
                pinchDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
            }
        });
        canvas.addEventListener('pointermove', (e) => {
            if (!pointers.has(e.pointerId)) return;
            const prev = pointers.get(e.pointerId);
            const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            state.lastInteractAt = performance.now();
            if (pointers.size === 1) {
                state.orbit.theta -= dx * 0.45;
                state.orbit.phi = THREE.MathUtils.clamp(state.orbit.phi - dy * 0.45, 12, 165);
            } else if (pointers.size === 2) {
                const [p1, p2] = [...pointers.values()];
                const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
                if (pinchDist > 0 && d > 0) {
                    state.orbit.radius = THREE.MathUtils.clamp(state.orbit.radius * (pinchDist / d), 0.8, 24);
                }
                pinchDist = d;
            }
        });
        const endPointer = (e) => { pointers.delete(e.pointerId); state.lastInteractAt = performance.now(); };
        canvas.addEventListener('pointerup', endPointer);
        canvas.addEventListener('pointercancel', endPointer);
        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            state.lastInteractAt = performance.now();
            state.orbit.radius = THREE.MathUtils.clamp(state.orbit.radius * (1 + Math.sign(e.deltaY) * 0.09), 0.8, 24);
        }, { passive: false });
    } else {
        canvas.style.pointerEvents = 'none';
    }

    // ── 渲染迴圈：不可見時不畫 ────────────────────────────────────
    const clock = new THREE.Clock();
    let raf = 0;
    function tick() {
        raf = requestAnimationFrame(tick);
        if (state.disposed) { cancelAnimationFrame(raf); return; }
        if (document.hidden) return;
        if (!container.clientWidth || !container.clientHeight) return;
        if (container.getClientRects().length === 0) return;
        const cs = getComputedStyle(container);
        if (cs.visibility === 'hidden' || cs.display === 'none') return;
        const dt = Math.min(clock.getDelta(), 0.05);
        if (state.autoRotate && performance.now() - state.lastInteractAt > 2000) {
            state.orbit.theta += 20 * dt; // 20°/s，與舊 modal 一致
        }
        if (state.mixer && state.wantPlay) state.mixer.update(dt);
        applyCamera();
        renderer.render(scene, camera);
    }
    tick();

    return api;
}

/* ══ 右下角人偶：把 #kawaii-canvas 裝飾成 model-viewer 相容 API ══ */
let mascotAttached = false;
export function attachMascotViewer() {
    if (mascotAttached) return;
    const el = document.getElementById('kawaii-canvas');
    if (!el) return;
    mascotAttached = true;

    const viewer = createViewer(el, { fov: 30, exposure: parseFloat(el.getAttribute('exposure')) || 0.85 });
    viewer.setOrbit(el.getAttribute('camera-orbit'));
    viewer.setTarget(el.getAttribute('camera-target'));

    let clipName = null;
    let exposureVal = viewer.getExposure();
    Object.defineProperties(el, {
        availableAnimations: { configurable: true, get: () => viewer.availableAnimations },
        animationName: {
            configurable: true,
            get: () => clipName,
            set: (v) => { clipName = v; if (v) viewer.setClip(v, false); },
        },
        currentTime: {
            configurable: true,
            get: () => viewer.getTime(),
            set: (v) => viewer.setTime(v || 0),
        },
        exposure: {
            configurable: true,
            get: () => exposureVal,
            set: (v) => { exposureVal = v; viewer.setExposure(v); },
        },
    });
    el.play = (opts) => viewer.play(!!(opts && opts.repetitions === 1));
    el.pause = () => viewer.pause();

    let currentSrc = null;
    const syncFromAttrs = () => {
        const src = el.getAttribute('src');
        if (src && src !== currentSrc) {
            currentSrc = src;
            viewer.load(src, {
                onLoad: () => el.dispatchEvent(new Event('load')),
                onError: () => { currentSrc = null; el.dispatchEvent(new Event('error')); },
            }).catch(() => {});
        }
        viewer.setOrbit(el.getAttribute('camera-orbit'));
        viewer.setTarget(el.getAttribute('camera-target'));
    };
    new MutationObserver(syncFromAttrs).observe(el, {
        attributes: true,
        attributeFilter: ['src', 'camera-orbit', 'camera-target'],
    });
    syncFromAttrs();
}

/* ══ 展示區 modal：回傳 model-viewer 風格的控制物件 ════════════ */
export function createStageViewer(container, options = {}) {
    const viewer = createViewer(container, {
        fov: 30,
        exposure: options.exposure != null ? options.exposure : 0.9,
        hdrUrl: options.hdrUrl || null,
        interactive: true,
        autoRotate: options.autoRotate !== false,
    });
    if (options.orbit) viewer.setOrbit(options.orbit);
    if (options.target) viewer.setTarget(options.target);

    // poster：載入前蓋一張圖，load 後淡出移除（舊 model-viewer 的 poster 行為）
    let posterImg = null;
    if (options.poster) {
        posterImg = document.createElement('img');
        posterImg.src = options.poster;
        posterImg.alt = '';
        posterImg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;';
        container.appendChild(posterImg);
    }

    let rotating = options.autoRotate !== false;
    const ctrl = {
        load(url, hooks = {}) {
            return viewer.load(url, {
                onProgress: hooks.onProgress,
                onError: hooks.onError,
                onLoad: (names) => {
                    if (posterImg) { posterImg.remove(); posterImg = null; }
                    if (hooks.onLoad) hooks.onLoad(names);
                },
            });
        },
        getDimensions: () => viewer.getDimensions(),
        getBoundingBoxCenter: () => viewer.getBoundingBoxCenter(),
        jumpCameraToGoal() { /* 自製檢視器即時套用 orbit/target，不需要跳轉 */ },
        setAutoRotate(v) { rotating = !!v; viewer.setAutoRotate(v); },
        isAutoRotate: () => rotating,
        dispose() { viewer.dispose(); if (posterImg) posterImg.remove(); },
    };
    Object.defineProperties(ctrl, {
        cameraTarget: { set: (v) => viewer.setTarget(v), get: () => '' },
        cameraOrbit: { set: (v) => viewer.setOrbit(v), get: () => '' },
    });
    return ctrl;
}
