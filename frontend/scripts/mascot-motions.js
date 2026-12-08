/* mascot-motions.js — 七隻角色各自的待機動作與點擊反應（整隻動態模擬）
 *
 * 這七顆 GLB 沒有骨架也沒有表情 morph，所以「表情」一律用整隻的
 * 縮放／旋轉／位移（Web Animations API）＋ model-viewer 鏡頭角度／曝光來模擬。
 *
 * 兩邊共用：
 *   - 右下角聊天人偶（astro/src/components/Chatbot.astro）
 *   - /3d-mascot 大模型頁（astro/src/pages/3d-mascot.astro）
 *
 * 用法：
 *   var ctl = MascotMotions.create({
 *     el: modelViewerElement,          // 要套 transform 的元素
 *     viewer: modelViewerElement,      // 同一顆（讀 exposure 用）
 *     getBase: () => ({ theta, phi, radius }),   // 目前角色的基準鏡頭
 *     setOrbit: (theta, phi, radius) => {...},  // 寫回鏡頭
 *     canIdle: () => true,             // 什麼時候可以跑待機動作
 *     onBeforeCam: () => {...},        // 動作要動鏡頭前先讓宿主收掉自己的鏡頭動畫
 *   });
 *   ctl.setCharacter('cat');   // 換角色 → 換一組動作
 *   ctl.react();               // 點擊：依序播放該角色的反應
 *   ctl.startIdle();           // 開始隨機待機
 */
(function (global) {
    'use strict';
    if (global.MascotMotions) return;

    var reduceMotion = false;
    try {
        reduceMotion = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {}

    /* ── 動作庫 ────────────────────────────────────────────────
     * 每個動作吃 controller（c），回傳持續時間（ms）。
     * 位移用 %（相對元素高度），大小兩邊通用。 */
    var ACTIONS = {
        /* 跳一下：起跳拉長、落地壓扁 */
        hop: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1)' },
                { transform: 'translateY(-14%) scale(0.94,1.06)', offset: 0.35 },
                { transform: 'translateY(0) scale(1.08,0.92)', offset: 0.7 },
                { transform: 'translateY(0) scale(1,1)' }
            ], { duration: 520, easing: 'cubic-bezier(.34,1.56,.64,1)' });
            return 560;
        },
        /* 連跳兩下 */
        doubleHop: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1)' },
                { transform: 'translateY(-10%) scale(0.95,1.05)', offset: 0.2 },
                { transform: 'translateY(0) scale(1.06,0.94)', offset: 0.4 },
                { transform: 'translateY(-16%) scale(0.93,1.07)', offset: 0.65 },
                { transform: 'translateY(0) scale(1.08,0.92)', offset: 0.88 },
                { transform: 'translateY(0) scale(1,1)' }
            ], { duration: 820, easing: 'ease-in-out' });
            return 860;
        },
        /* 貓撲：先蹲後撲 */
        pounce: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1)' },
                { transform: 'translateY(3%) scale(1.12,0.84)', offset: 0.28 },
                { transform: 'translateY(-22%) scale(0.9,1.12)', offset: 0.62 },
                { transform: 'translateY(0) scale(1.1,0.9)', offset: 0.86 },
                { transform: 'translateY(0) scale(1,1)' }
            ], { duration: 760, easing: 'cubic-bezier(.3,1.4,.5,1)' });
            return 800;
        },
        /* 歪頭 */
        tilt: function (c) {
            c.tf([
                { transform: 'rotate(0deg)' },
                { transform: 'rotate(11deg)', offset: 0.35 },
                { transform: 'rotate(-6deg)', offset: 0.72 },
                { transform: 'rotate(0deg)' }
            ], { duration: 900 });
            return 940;
        },
        /* 搖擺（三次） */
        wobble: function (c) {
            c.tf([
                { transform: 'rotate(0deg)' },
                { transform: 'rotate(9deg)', offset: 0.17 },
                { transform: 'rotate(-9deg)', offset: 0.5 },
                { transform: 'rotate(6deg)', offset: 0.78 },
                { transform: 'rotate(0deg)' }
            ], { duration: 1100 });
            return 1140;
        },
        /* 沉思慢搖 */
        sway: function (c) {
            c.tf([
                { transform: 'rotate(0deg)' },
                { transform: 'rotate(4deg)', offset: 0.3 },
                { transform: 'rotate(-4deg)', offset: 0.7 },
                { transform: 'rotate(0deg)' }
            ], { duration: 2400 });
            return 2440;
        },
        /* 甩頭／抖 */
        shake: function (c) {
            c.tf([
                { transform: 'translateX(0) rotate(0deg)' },
                { transform: 'translateX(-3%) rotate(-4deg)', offset: 0.15 },
                { transform: 'translateX(3%) rotate(4deg)', offset: 0.35 },
                { transform: 'translateX(-2.5%) rotate(-3deg)', offset: 0.55 },
                { transform: 'translateX(2%) rotate(2deg)', offset: 0.75 },
                { transform: 'translateX(0) rotate(0deg)' }
            ], { duration: 520 });
            return 560;
        },
        /* 機械微抖 */
        servo: function (c) {
            c.tf([
                { transform: 'translate(0,0) rotate(0deg)' },
                { transform: 'translate(-1.2%,-1%) rotate(-1.6deg)', offset: 0.2 },
                { transform: 'translate(1.2%,0) rotate(1.6deg)', offset: 0.4 },
                { transform: 'translate(-0.8%,0) rotate(-1deg)', offset: 0.6 },
                { transform: 'translate(0.8%,-0.6%) rotate(1deg)', offset: 0.8 },
                { transform: 'translate(0,0) rotate(0deg)' }
            ], { duration: 480, easing: 'steps(6, end)' });
            return 520;
        },
        /* 膨脹一下 */
        pulse: function (c) {
            c.tf([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 600 });
            return 640;
        },
        /* 大膨脹（打嗝／鼓氣） */
        puff: function (c) {
            c.tf([
                { transform: 'scale(1)' },
                { transform: 'scale(1.22)', offset: 0.4 },
                { transform: 'scale(0.96)', offset: 0.75 },
                { transform: 'scale(1)' }
            ], { duration: 820 });
            return 860;
        },
        /* 呼吸 */
        breathe: function (c) {
            c.tf([{ transform: 'scale(1)' }, { transform: 'scale(1.045)' }, { transform: 'scale(1)' }], { duration: 2600 });
            return 2640;
        },
        /* 壓扁（眨眼模擬） */
        blink: function (c) {
            c.tf([{ transform: 'scale(1,1)' }, { transform: 'scale(1.03,0.84)' }, { transform: 'scale(1,1)' }], { duration: 180 });
            return 220;
        },
        /* 伸懶腰 */
        stretch: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1)' },
                { transform: 'translateY(-5%) scale(0.9,1.18)', offset: 0.45 },
                { transform: 'translateY(0) scale(1.06,0.95)', offset: 0.8 },
                { transform: 'translateY(0) scale(1,1)' }
            ], { duration: 1100 });
            return 1140;
        },
        /* 漂浮 */
        float: function (c) {
            c.tf([{ transform: 'translateY(0)' }, { transform: 'translateY(-6%)' }, { transform: 'translateY(0)' }], { duration: 2400 });
            return 2440;
        },
        /* 翻一圈 */
        flip: function (c) {
            c.tf([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 820, easing: 'cubic-bezier(.5,0,.3,1)' });
            return 860;
        },
        /* 跳著轉一圈 */
        jumpSpin: function (c) {
            c.tf([
                { transform: 'translateY(0) rotate(0deg) scale(1,1)' },
                { transform: 'translateY(-18%) rotate(180deg) scale(0.95,1.05)', offset: 0.5 },
                { transform: 'translateY(0) rotate(360deg) scale(1.08,0.92)', offset: 0.85 },
                { transform: 'translateY(0) rotate(360deg) scale(1,1)' }
            ], { duration: 900, easing: 'cubic-bezier(.34,1.56,.64,1)' });
            return 940;
        },
        /* 歡呼：連跳兩下＋膨脹 */
        cheer: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1)' },
                { transform: 'translateY(-14%) scale(1.1,1.08)', offset: 0.3 },
                { transform: 'translateY(0) scale(1.12,0.9)', offset: 0.5 },
                { transform: 'translateY(-12%) scale(1.08,1.06)', offset: 0.75 },
                { transform: 'translateY(0) scale(1,1)' }
            ], { duration: 900, easing: 'ease-in-out' });
            return 940;
        },
        /* 躲貓貓：縮下去再彈出來 */
        peekaboo: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1)' },
                { transform: 'translateY(10%) scale(0.55,0.5)', offset: 0.35 },
                { transform: 'translateY(10%) scale(0.55,0.5)', offset: 0.55 },
                { transform: 'translateY(-8%) scale(1.15,1.1)', offset: 0.8 },
                { transform: 'translateY(0) scale(1,1)' }
            ], { duration: 1100, easing: 'cubic-bezier(.34,1.56,.64,1)' });
            return 1140;
        },
        /* 鞠躬 */
        bow: function (c) {
            c.tf([
                { transform: 'translateY(0) scale(1,1) rotate(0deg)' },
                { transform: 'translateY(4%) scale(1.06,0.82) rotate(4deg)', offset: 0.4 },
                { transform: 'translateY(4%) scale(1.06,0.82) rotate(4deg)', offset: 0.6 },
                { transform: 'translateY(0) scale(1,1) rotate(0deg)' }
            ], { duration: 1000, easing: 'ease-in-out' });
            return 1040;
        },
        /* 發抖 */
        shiver: function (c) {
            c.tf([
                { transform: 'translateX(0)' },
                { transform: 'translateX(-1.5%)', offset: 0.12 },
                { transform: 'translateX(1.5%)', offset: 0.24 },
                { transform: 'translateX(-1.5%)', offset: 0.36 },
                { transform: 'translateX(1.5%)', offset: 0.48 },
                { transform: 'translateX(-1%)', offset: 0.6 },
                { transform: 'translateX(1%)', offset: 0.72 },
                { transform: 'translateX(-0.5%)', offset: 0.84 },
                { transform: 'translateX(0)' }
            ], { duration: 700 });
            return 740;
        },
        /* 跳舞：左右搖＋跳＋轉 */
        dance: function (c) {
            c.tf([
                { transform: 'translateY(0) rotate(0deg) scale(1,1)' },
                { transform: 'translateY(0) rotate(-9deg) scale(1,1)', offset: 0.15 },
                { transform: 'translateY(-10%) rotate(0deg) scale(0.96,1.05)', offset: 0.35 },
                { transform: 'translateY(0) rotate(9deg) scale(1,1)', offset: 0.55 },
                { transform: 'translateY(-10%) rotate(0deg) scale(0.96,1.05)', offset: 0.75 },
                { transform: 'translateY(0) rotate(360deg) scale(1,1)' }
            ], { duration: 1600, easing: 'ease-in-out' });
            return 1640;
        },
        /* 滾一圈（邊滾邊滑） */
        roll: function (c) {
            c.tf([
                { transform: 'translateX(0) rotate(0deg) scale(1,1)' },
                { transform: 'translateX(8%) rotate(180deg) scale(0.96,1.04)', offset: 0.5 },
                { transform: 'translateX(0) rotate(360deg) scale(1.06,0.94)', offset: 0.9 },
                { transform: 'translateX(0) rotate(360deg) scale(1,1)' }
            ], { duration: 920, easing: 'ease-in-out' });
            return 960;
        },
        /* 搖尾巴（快、小幅） */
        tailwag: function (c) {
            c.tf([
                { transform: 'rotate(0deg)' },
                { transform: 'rotate(7deg)', offset: 0.14 },
                { transform: 'rotate(-7deg)', offset: 0.38 },
                { transform: 'rotate(6deg)', offset: 0.62 },
                { transform: 'rotate(-5deg)', offset: 0.84 },
                { transform: 'rotate(0deg)' }
            ], { duration: 900 });
            return 940;
        },
        /* 點頭（鏡頭俯角） */
        nod: function (c) {
            c.cam(function (p) { return 0; }, function (p) { return -18 * Math.sin(p * Math.PI); }, 700);
            return 740;
        },
        /* 抬頭 */
        rise: function (c) {
            c.cam(function (p) { return 0; }, function (p) { return 18 * Math.sin(p * Math.PI); }, 800);
            return 840;
        },
        /* 左右看 */
        look: function (c) {
            var dir = Math.random() < 0.5 ? -1 : 1;
            c.cam(function (p) { return dir * 28 * Math.sin(p * Math.PI); }, null, 1200);
            return 1240;
        },
        /* 轉一圈 */
        spin: function (c) {
            c.cam(function (p) { return 360 * p; }, null, 900);
            return 940;
        },
        /* 慢轉一圈 */
        slowSpin: function (c) {
            c.cam(function (p) { return 360 * p; }, null, 2600);
            return 2640;
        },
        /* 轉身背對再回來 */
        turnBack: function (c) {
            c.cam(function (p) { return 180 * Math.sin(p * Math.PI); }, null, 1600);
            return 1640;
        },
        /* 機械式 90° 轉身（分段、不連續） */
        mechTurn: function (c) {
            c.cam(function (p) { return p < 0.5 ? 90 : 0; }, null, 800, 'steps');
            return 840;
        },
        /* 掃描：左右掃＋眼睛亮度脈衝 */
        scan: function (c) {
            c.cam(function (p) { return -40 * Math.sin(p * Math.PI * 2); }, null, 1800);
            c.glow(function (p) { return 0.5 * Math.abs(Math.sin(p * Math.PI * 3)); }, 1800);
            return 1840;
        },
        /* 轉一圈＋閃光 */
        spinGlow: function (c) {
            c.cam(function (p) { return 360 * p; }, null, 900);
            c.glow(function (p) { return 0.6 * Math.sin(p * Math.PI); }, 900);
            return 940;
        },
        /* 純閃光 */
        glow: function (c) {
            c.glow(function (p) { return 0.55 * Math.sin(p * Math.PI); }, 700);
            return 740;
        },
        /* ── 位移類：走出去、停一下、再走回來 ──────────────────────
         * 走多遠由宿主給的 c.walkDist(dir) 決定（dir = -1 左、+1 右，單位 px），
         * 沒有空間就跳過這個動作。 */
        walk:     function (c) { return locomote(c, 'walk'); },
        run:      function (c) { return locomote(c, 'run'); },
        march:    function (c) { return locomote(c, 'march'); },
        stroll:   function (c) { return locomote(c, 'stroll'); },
        prowl:    function (c) { return locomote(c, 'prowl'); },
        rollWalk: function (c) { return locomote(c, 'rollWalk'); },
        stride:   function (c) { return locomote(c, 'stride'); }
    };

    /* 位移動作的步態設定 */
    var GAITS = {
        walk:     { steps: 5, bob: 5,   lean: 3,   roll: 0,   stepMs: 190, crouch: false, stepped: false },
        run:      { steps: 6, bob: 9,   lean: 7,   roll: 0,   stepMs: 105, crouch: false, stepped: false },
        march:    { steps: 6, bob: 2,   lean: 0,   roll: 0,   stepMs: 150, crouch: false, stepped: true  },
        stroll:   { steps: 3, bob: 1.5, lean: 1.5, roll: 0,   stepMs: 420, crouch: false, stepped: false },
        prowl:    { steps: 5, bob: 0,   lean: 2,   roll: 0,   stepMs: 260, crouch: true,  stepped: false },
        rollWalk: { steps: 4, bob: 0,   lean: 0,   roll: 360, stepMs: 240, crouch: false, stepped: false },
        stride:   { steps: 3, bob: 2,   lean: 4,   roll: 0,   stepMs: 380, crouch: false, stepped: false }
    };

    function locomote(c, kind) {
        var g = GAITS[kind];
        if (!g) return 0;
        var dir = Math.random() < 0.5 ? -1 : 1;
        var dist = c.walkDist(dir);
        if (!(dist >= 24)) { dir = -dir; dist = c.walkDist(dir); }
        if (!(dist >= 24)) return 0; // 左右都沒空間 → 這個動作跳過

        var N = g.steps;
        var total = N * 2 + 2; // 走出去 N 步、停 1、走回來 N 步、收尾 1
        function pose(x, y, rot) {
            var s = g.crouch ? ' scale(1.04,0.9)' : '';
            return 'translate(' + x.toFixed(1) + 'px, ' + y + '%) rotate(' + rot.toFixed(1) + 'deg)' + s;
        }
        var frames = [{ transform: pose(0, 0, 0), offset: 0 }];
        var i, p;
        for (i = 1; i <= N; i++) { // 走出去
            p = i / N;
            frames.push({
                transform: pose(dir * dist * p, i % 2 ? -g.bob : 0, (i % 2 ? 1 : -1) * g.lean * dir - g.roll * dir * p),
                offset: i / total
            });
        }
        frames.push({ transform: pose(dir * dist, 0, -g.roll * dir), offset: (N + 1) / total }); // 停一下
        for (i = 1; i <= N; i++) { // 走回來
            p = 1 - i / N;
            frames.push({
                transform: pose(dir * dist * p, i % 2 ? -g.bob : 0, (i % 2 ? -1 : 1) * g.lean * dir - g.roll * dir * p),
                offset: (N + 1 + i) / total
            });
        }
        frames.push({ transform: pose(0, 0, 0), offset: 1 });

        var dur = total * g.stepMs;
        c.tf(frames, { duration: dur, easing: g.stepped ? 'steps(' + (total * 2) + ', end)' : 'linear' });
        return dur + 60;
    }

    /* 常駐的細微動態（每隻氣質不同） */
    var AMBIENT = {
        bob:      [{ transform: 'translateY(0) rotate(-1deg)' }, { transform: 'translateY(-2.5%) rotate(1deg)' }],
        servoIdle:[{ transform: 'rotate(-0.5deg)' }, { transform: 'rotate(0.5deg)' }],
        breathe:  [{ transform: 'scale(1)' }, { transform: 'scale(1.035)' }],
        tailSway: [{ transform: 'rotate(-2.5deg)' }, { transform: 'rotate(2.5deg)' }],
        float:    [{ transform: 'translateY(0)' }, { transform: 'translateY(-4%)' }],
        slowSway: [{ transform: 'rotate(-1.5deg)' }, { transform: 'rotate(1.5deg)' }]
    };
    var AMBIENT_MS = { bob: 2400, servoIdle: 1800, breathe: 3800, tailSway: 3000, float: 3400, slowSway: 5200 };

    /* ── 每隻角色一組 ───────────────────────────────────────── */
    var PROFILES = {
        /* 香菇柯基：活潑小狗（閒置會小跑步） */
        corgi:       { ambient: 'bob',       react: ['hop', 'spin', 'tailwag'],     idle: ['walk', 'run', 'hop', 'tailwag', 'tilt', 'look', 'blink', 'dance', 'cheer', 'jumpSpin', 'peekaboo', 'wobble'] },
        /* 綠機器人：機械感（閒置會踏步走） */
        robot:       { ambient: 'servoIdle', react: ['mechTurn', 'scan', 'servo'],  idle: ['march', 'run', 'scan', 'glow', 'servo', 'mechTurn', 'spinGlow', 'shiver', 'dance'] },
        /* 哲學家：沉穩（閒置會慢慢散步） */
        philosopher: { ambient: 'breathe',   react: ['nod', 'rise', 'sway'],        idle: ['stroll', 'breathe', 'sway', 'rise', 'bow', 'nod', 'look', 'tilt'] },
        /* 黑貓：貓咪（閒置會壓低身子潛行） */
        cat:         { ambient: 'tailSway',  react: ['stretch', 'shake', 'pounce'], idle: ['prowl', 'run', 'pounce', 'tailwag', 'stretch', 'look', 'jumpSpin', 'dance', 'peekaboo', 'wobble'] },
        /* 水晶怪：礦物（閒置會滾動） */
        crystal:     { ambient: 'float',     react: ['spinGlow', 'hop', 'pulse'],   idle: ['rollWalk', 'hop', 'float', 'glow', 'slowSpin', 'spin', 'flip', 'pulse', 'jumpSpin', 'shiver'] },
        /* 小豬：圓滾滾（閒置會滾來滾去） */
        pig:         { ambient: 'breathe',   react: ['roll', 'hop', 'puff'],        idle: ['rollWalk', 'hop', 'doubleHop', 'breathe', 'sway', 'puff', 'roll', 'cheer', 'dance', 'peekaboo', 'wobble'] },
        /* 老大：威嚴（閒置會大步走） */
        boss:        { ambient: 'slowSway',  react: ['turnBack', 'nod', 'spin'],    idle: ['stride', 'run', 'hop', 'look', 'breathe', 'tilt', 'bow', 'turnBack', 'nod', 'spin', 'cheer'] }
    };

    function ease(p, kind) {
        if (kind === 'linear') return p;
        if (kind === 'steps') return Math.floor(p * 4) / 4; // 分段
        if (kind === 'inout') return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        return 1 - Math.pow(1 - p, 3); // out
    }

    function create(opts) {
        opts = opts || {};
        var el = opts.el || null;
        var viewer = opts.viewer || el;
        var state = { id: null, ambient: null, idleTimer: null, reactIdx: 0, busyUntil: 0, raf: null, baseExp: null };

        function getBase() {
            var b = opts.getBase ? opts.getBase() : null;
            return b || { theta: 0, phi: 82, radius: 2.8 };
        }
        function setOrbit(theta, phi) {
            if (!opts.setOrbit) return;
            var b = getBase();
            try { opts.setOrbit(theta, phi, b.radius); } catch (_) {}
        }

        /* transform 動畫 */
        function tf(frames, o) {
            if (!el || !el.animate) return null;
            try { return el.animate(frames, o); } catch (_) { return null; }
        }
        /* 鏡頭補間：dTheta / dPhi 是 p(0..1) → 偏移量 */
        function cam(dTheta, dPhi, dur, kind) {
            if (!opts.setOrbit) return;
            if (opts.onBeforeCam) { try { opts.onBeforeCam(); } catch (_) {} }
            var b = getBase();
            var t0 = performance.now();
            var step = function (now) {
                var p = Math.min(1, (now - t0) / dur);
                var e = ease(p, kind);
                setOrbit(b.theta + (dTheta ? dTheta(e) : 0), b.phi + (dPhi ? dPhi(e) : 0));
                if (p < 1) { state.raf = requestAnimationFrame(step); }
                else {
                    state.raf = null;
                    var bb = getBase();
                    setOrbit(bb.theta, bb.phi);
                }
            };
            if (state.raf) cancelAnimationFrame(state.raf);
            state.raf = requestAnimationFrame(step);
        }
        /* 曝光補間（眼睛／水晶的閃光） */
        function glow(fn, dur) {
            if (!viewer) return;
            if (state.baseExp == null) {
                var v = viewer.exposure;
                if (typeof v !== 'number' || !isFinite(v)) v = parseFloat(viewer.getAttribute && viewer.getAttribute('exposure')) || 0.85;
                state.baseExp = v;
            }
            var base = state.baseExp;
            var t0 = performance.now();
            var step = function (now) {
                var p = Math.min(1, (now - t0) / dur);
                try { viewer.exposure = base * (1 + fn(p)); } catch (_) {}
                if (p < 1) requestAnimationFrame(step);
                else { try { viewer.exposure = base; } catch (_) {} }
            };
            requestAnimationFrame(step);
        }

        var ctl = { tf: tf, cam: cam, glow: glow, actions: ACTIONS, profiles: PROFILES };

        /* 位移類動作要走多遠（px）。宿主沒給就回 0 → 位移動作會自動跳過。 */
        ctl.walkDist = function (dir) {
            if (!opts.walkDist) return 0;
            try { return Math.max(0, opts.walkDist(dir) || 0); } catch (_) { return 0; }
        };

        ctl.play = function (name) {
            var fn = ACTIONS[name];
            if (!fn) return 0;
            var dur = 0;
            try { dur = fn(ctl) || 0; } catch (_) { dur = 0; }
            state.busyUntil = performance.now() + dur;
            return dur;
        };

        /* 點擊：依序輪播該角色的反應 */
        ctl.react = function () {
            var p = PROFILES[state.id];
            if (!p || !p.react.length) return 0;
            var name = p.react[state.reactIdx % p.react.length];
            state.reactIdx++;
            return ctl.play(name);
        };

        function stopAmbient() {
            if (state.ambient) {
                try { state.ambient.cancel(); } catch (_) {}
                state.ambient = null;
            }
        }
        function startAmbient() {
            stopAmbient();
            if (reduceMotion || !el || !el.animate) return;
            var p = PROFILES[state.id];
            if (!p) return;
            var frames = AMBIENT[p.ambient];
            if (!frames) return;
            try {
                state.ambient = el.animate(frames, {
                    duration: AMBIENT_MS[p.ambient] || 3000,
                    easing: 'ease-in-out',
                    iterations: Infinity,
                    direction: 'alternate'
                });
            } catch (_) { state.ambient = null; }
        }

        function scheduleIdle() {
            clearTimeout(state.idleTimer);
            if (reduceMotion) return;
            state.idleTimer = setTimeout(function () {
                var p = PROFILES[state.id];
                var ok = !opts.canIdle || opts.canIdle();
                if (p && ok && performance.now() >= state.busyUntil && p.idle.length) {
                    ctl.play(p.idle[Math.floor(Math.random() * p.idle.length)]);
                }
                scheduleIdle();
            }, 4500 + Math.random() * 4500);
        }

        ctl.startIdle = function () { scheduleIdle(); };
        ctl.stopIdle = function () { clearTimeout(state.idleTimer); state.idleTimer = null; };

        ctl.setCharacter = function (id) {
            if (!PROFILES[id]) id = 'corgi';
            state.id = id;
            state.reactIdx = 0;
            state.busyUntil = 0;
            startAmbient();
            scheduleIdle();
        };

        ctl.stop = function () {
            stopAmbient();
            ctl.stopIdle();
            if (state.raf) { cancelAnimationFrame(state.raf); state.raf = null; }
        };

        ctl.id = function () { return state.id; };
        return ctl;
    }

    global.MascotMotions = { create: create, PROFILES: PROFILES, ACTIONS: ACTIONS };
})(window);
