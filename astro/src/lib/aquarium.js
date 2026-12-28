/**
 * 首頁水族館（src/components/AquariumTank.astro 專用）
 *
 * 四個展缸（設定在 src/lib/aquarium-config.js）：導覽牌切換展缸，每缸有
 * 自己的水色/底床/造景（2D 背景＋ three.js 程序化造景）與生物群。
 * 切缸＝換一整缸：生物、背景、3D 造景全數照設定重建。
 *
 * 魚：頭部沿航向移動，身體是「定距跟隨鏈」——每一節被前一節拉著保持
 *     固定距離，轉向時身體自然彎曲；再疊加往尾端放大的正弦橫波，
 *     擺尾、迴轉、快慢都由同一個機制長出來，不是整張圖平移。
 * 蝦：平時慢速漂游＋觸鬚/泳足擺動；週期性「彈尾」——腹部快速蜷曲，
 *     身體向後彈射再滑行回復，是蝦真正的移動方式。
 * 深度：每隻有 depth（0 遠～1 近）：縮放、顏色往水色混、遠景降
 *     透明度，做出前後層次（不用 ctx.filter 模糊，軟體算圖太貴）。
 * 效能：rAF 只在「場景切到水族館 && 分頁可見 && 缸在視窗附近」時跑；
 *     靜態背景預繪離屏 canvas 每幀貼上；手機降 DPR 上限與粒子數量。
 *     prefers-reduced-motion → 只畫一幀靜態畫面，名牌停在初始位置。
 * 延遲建置：預設場景是樂園時水族缸為 display:none（尺寸為 0），
 *     等第一次切到水族館才真正建立生物與畫布。
 * 造型：TRELLIS.2 生成的真魚蝦 3D 模型（three.js 層，見
 *     public/games/aquarium3d.js）＋頂點波浪游動；模型未載入或
 *     WebGL 不可用時退回下面的 2D 向量畫法。
 */

import { TANKS, TANK_MAP, SPECIES_MAP, speciesInTank, speciesOfTank } from './aquarium-config.js';

const INK = '#0b3b43';

// 潛水頁即時海況連動（CWA 龍洞浮標 46694A）：wireLiveConditions 寫入、生物 update 讀取。
const LIVE_STATE = { speedFactor: 1 };

function angLerp(a, b, t) {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
}
function angDiff(a, b) {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
}
function mixColor(hex, target, f) {
    const a = parseInt(hex.slice(1), 16), b = parseInt(target.slice(1), 16);
    const r = Math.round(((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * f);
    const g = Math.round(((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * f);
    const bl = Math.round((a & 255) + ((b & 255) - (a & 255)) * f);
    return `rgb(${r},${g},${bl})`;
}

class Creature {
    constructor(cfg, el, W, H, fogColor) {
        this.id = cfg.id;
        this.cfg = cfg;
        this.sp = cfg.visual;
        this.cf = cfg.swim;
        this.fogColor = fogColor;
        this.el = el;
        this.depth = this.cf.depth;
        this.scale = (0.58 + this.depth * 0.55) * (W < 640 ? 0.82 : 1);
        this.len = this.sp.len * this.scale;
        // 初始位置：元件以 style 的 left/top % 給定（不讀版面尺寸，隱藏時也正確）。
        // 切缸重建時 style 已被上一輪覆寫成 0px，先把原始 % 存進 dataset 再讀。
        if (el.dataset.aquaHomeX === undefined) {
            el.dataset.aquaHomeX = el.style.left;
            el.dataset.aquaHomeY = el.style.top;
        }
        const fx = parseFloat(el.dataset.aquaHomeX) || 50;
        const fy = parseFloat(el.dataset.aquaHomeY) || 50;
        this.x = (fx / 100) * W;
        this.y = (fy / 100) * H;
        this.heading = this.cf.dir > 0 ? 0 : Math.PI;
        this.targetHeading = this.heading;
        this.phase = Math.random() * 6.28;
        this.wanderT = 1 + Math.random() * 3;
        this.burstT = 0;
        this.burstNext = 2 + Math.random() * 5;
        this.vx = 0; this.vy = 0; // 蝦的彈射速度
        this.curl = 0.15;
        this.flickT = -1; // -1 漂游中；0..1 彈尾進度
        this.flickNext = 1.5 + Math.random() * 4;
        this._impulsed = false;
        this.yMin = this.cf.yBand[0] * H;
        this.yMax = this.cf.yBand[1] * H;
        const n = this.sp.segs || 8;
        this.segs = n;
        this.segLen = (this.len * 0.94) / n;
        this.pts = [];
        for (let i = 0; i <= n; i++) {
            this.pts.push({ x: this.x - Math.cos(this.heading) * this.segLen * i, y: this.y - Math.sin(this.heading) * this.segLen * i });
        }
        this.spots = [];
        if (this.sp.pattern === 'spots') {
            let s = 42;
            const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
            for (let i = 0; i < 16; i++) this.spots.push({ t: 0.12 + rnd() * 0.8, off: (rnd() * 2 - 1) * 0.62, r: 2.4 + rnd() * 3.6 });
        }
        el.style.left = '0px';
        el.style.top = '0px';
        el.style.zIndex = String(10 + Math.round(this.depth * 10));
        this.placeEl();
    }

    placeEl() {
        this.el.style.transform = `translate3d(${this.x.toFixed(1)}px, ${this.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }

    steer(dt, W) {
        this.wanderT -= dt;
        if (this.wanderT <= 0) {
            this.wanderT = 2 + Math.random() * 3.5;
            this.targetHeading = this.heading + (Math.random() - 0.5) * 1.15;
        }
        // 靠牆/靠帶邊界時改指向缸內目標點，否則沿漫遊航向
        const mx = 84 + this.len * 0.35;
        let tx = null, ty = null;
        if (this.x < mx) tx = W * 0.72; else if (this.x > W - mx) tx = W * 0.28;
        if (this.y < this.yMin + 30) ty = this.yMin + 140; else if (this.y > this.yMax - 30) ty = this.yMax - 140;
        let desired;
        if (tx !== null || ty !== null) {
            desired = Math.atan2(
                (ty === null ? this.y + Math.sin(this.heading) * 60 : ty) - this.y,
                (tx === null ? this.x + Math.cos(this.heading) * 60 : tx) - this.x);
        } else {
            desired = this.targetHeading;
        }
        const turnRate = this.id === 'eel' ? 1.15 : 1.7;
        const maxTurn = turnRate * dt;
        const d = angDiff(this.heading, desired);
        this.heading += Math.max(-maxTurn, Math.min(maxTurn, d));
        // 航向傾角夾在相對水平 ±1.05 rad，保持側面魚形可讀
        const h = Math.atan2(Math.sin(this.heading), Math.cos(this.heading));
        const maxTilt = 1.05;
        if (Math.abs(h) > maxTilt) {
            const tgt = Math.cos(h) >= 0 ? Math.sign(h) * maxTilt : (h > 0 ? Math.PI - maxTilt : -(Math.PI - maxTilt));
            this.heading = angLerp(this.heading, tgt, 0.25);
        }
    }

    update(dt, W, H, t) {
        const sp = this.sp;
        this.steer(dt, W);
        let speed = sp.cruise * LIVE_STATE.speedFactor * (0.55 + this.depth * 0.6) * (1 + 0.22 * Math.sin(t * 0.6 + this.phase));
        if (sp.kind === 'fish') {
            this.burstNext -= dt;
            if (this.burstNext <= 0) { this.burstT = 1; this.burstNext = 3 + Math.random() * 6; }
            this.burstT = Math.max(0, this.burstT - dt * 1.4);
            speed *= 1 + 1.25 * this.burstT;
            this.x += Math.cos(this.heading) * speed * dt;
            this.y += Math.sin(this.heading) * speed * dt;
            this.phase += dt * (5.2 + speed * 0.085) * (this.id === 'eel' ? 0.75 : 1);
        } else {
            // 蝦：漂游＋彈尾
            if (this.flickT < 0) {
                this.flickNext -= dt;
                this.curl += (0.15 - this.curl) * Math.min(1, dt * 3);
                if (this.flickNext <= 0) { this.flickT = 0; this.flickNext = 2.5 + Math.random() * 4.5; }
                this.vx += (Math.cos(this.heading) * speed - this.vx) * Math.min(1, dt * 2.2);
                this.vy += (Math.sin(this.heading) * speed * 0.4 - this.vy) * Math.min(1, dt * 2.2);
            } else {
                this.flickT += dt / 0.85;
                const k = this.flickT;
                if (k < 0.18) {
                    this.curl = 0.15 + 0.85 * (k / 0.18);
                    if (!this._impulsed) {
                        this._impulsed = true;
                        const p = 250 * this.scale;
                        this.vx = -Math.cos(this.heading) * p;
                        this.vy = -Math.sin(this.heading) * p - 42 * this.scale;
                    }
                } else {
                    this.curl = 1 - 0.85 * Math.min(1, (k - 0.18) / 0.82);
                }
                if (k >= 1) { this.flickT = -1; this._impulsed = false; }
                this.vx *= Math.pow(0.12, dt);
                this.vy *= Math.pow(0.12, dt);
            }
            this.x += this.vx * dt;
            this.y += this.vy * dt + Math.sin(t * 1.3 + this.phase) * 2.2 * dt;
            this.phase += dt * (this.flickT >= 0 ? 3 : 6.5);
        }
        this.x = Math.max(30, Math.min(W - 30, this.x));
        this.y = Math.max(Math.max(56, this.yMin - 14), Math.min(this.yMax + 14, this.y));
        // 脊椎鏈：頭 = (x,y)，其餘各節跟隨保持定距
        const pts = this.pts;
        pts[0].x = this.x; pts[0].y = this.y;
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i];
            const dx = b.x - a.x, dy = b.y - a.y;
            const d = Math.hypot(dx, dy) || 0.0001;
            const diff = (d - this.segLen) / d;
            b.x -= dx * diff; b.y -= dy * diff;
        }
        this.placeEl();
    }

    // 含橫波的脊椎點（繪圖用）；(nx,ny) 為鏈的法線，(dx,dy) 為行進方向
    spine() {
        const pts = this.pts, n = this.segs;
        const ampBase = (this.sp.waveAmp || 1) * this.len * 0.052;
        const out = [];
        for (let i = 0; i <= n; i++) {
            const p = pts[i];
            const pa = pts[Math.max(0, i - 1)], pb = pts[Math.min(n, i + 1)];
            let dx = pa.x - pb.x, dy = pa.y - pb.y;
            const d = Math.hypot(dx, dy) || 1;
            dx /= d; dy /= d;
            const nx = -dy, ny = dx;
            const wave = Math.sin(this.phase - i * 0.52) * ampBase * Math.pow(i / n, 1.35);
            out.push({ x: p.x + nx * wave, y: p.y + ny * wave, nx, ny, dx, dy });
        }
        return out;
    }

    // 解剖學「上」方向（背側）：作圖的背鰭/眼/腹色都依它，左右轉向都指向上
    upVec(s0) {
        const sideSign = Math.cos(this.heading) >= 0 ? 1 : -1;
        return { x: -s0.nx * sideSign, y: -s0.ny * sideSign, sideSign };
    }

    drawFish(ctx) {
        const sp = this.sp, s = this.spine(), n = this.segs;
        const fog = (1 - this.depth) * 0.45;
        const body = mixColor(sp.body, this.fogColor, fog);
        const belly = mixColor(sp.belly, this.fogColor, fog);
        const tailC = mixColor(sp.tail, this.fogColor, fog);
        const halfW = (t) => {
            const p = t < 0.18 ? 0.55 + (t / 0.18) * 0.45 : Math.pow(Math.max(0, 1 - (t - 0.18) / 0.82), 0.62);
            return p * sp.wid * this.scale * 0.5;
        };
        const up = this.upVec(s[0]);
        // 尾鰭
        const last = s[n], prev = s[n - 1];
        let bx = last.x - prev.x, by = last.y - prev.y;
        const bd = Math.hypot(bx, by) || 1; bx /= bd; by /= bd;
        const sway = Math.sin(this.phase - (n + 1) * 0.52) * this.len * 0.10;
        const tipX = last.x + bx * this.len * 0.24 + last.nx * sway;
        const tipY = last.y + by * this.len * 0.24 + last.ny * sway;
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.quadraticCurveTo(last.x, last.y, tipX + last.nx * this.len * 0.11, tipY + last.ny * this.len * 0.11);
        ctx.lineTo(tipX - last.nx * this.len * 0.11, tipY - last.ny * this.len * 0.11);
        ctx.closePath();
        ctx.fillStyle = tailC; ctx.globalAlpha = 0.92; ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.5; ctx.stroke(); ctx.globalAlpha = 1;
        // 身體（左右緣）
        const left = [], right = [];
        for (let i = 0; i <= n; i++) {
            const w = halfW(i / n);
            left.push({ x: s[i].x + s[i].nx * w, y: s[i].y + s[i].ny * w });
            right.push({ x: s[i].x - s[i].nx * w, y: s[i].y - s[i].ny * w });
        }
        const head = s[0];
        ctx.beginPath();
        ctx.moveTo(head.x + head.dx * halfW(0) * 0.95, head.y + head.dy * halfW(0) * 0.95);
        for (let i = 0; i < left.length; i++) {
            const p = left[i], q = left[Math.min(i + 1, left.length - 1)];
            ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
        }
        for (let i = right.length - 1; i >= 0; i--) {
            const p = right[i], q = right[Math.max(i - 1, 0)];
            ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
        }
        ctx.closePath();
        const gw = sp.wid * this.scale * 0.62;
        const grad = ctx.createLinearGradient(head.x - up.x * gw, head.y - up.y * gw, head.x + up.x * gw, head.y + up.y * gw);
        grad.addColorStop(0, body); grad.addColorStop(0.62, body); grad.addColorStop(1, belly);
        ctx.fillStyle = grad; ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 1.8; ctx.globalAlpha = 0.75; ctx.stroke(); ctx.globalAlpha = 1;
        // 圖案（裁在身體內）
        ctx.save(); ctx.clip();
        if (sp.pattern === 'bars') {
            ctx.strokeStyle = 'rgba(38,48,38,0.20)'; ctx.lineWidth = this.len * 0.075; ctx.lineCap = 'round';
            for (let k = 1; k <= 4; k++) {
                const i = Math.round((k / 5) * n), p = s[i], w = halfW(i / n);
                ctx.beginPath(); ctx.moveTo(p.x + p.nx * w, p.y + p.ny * w); ctx.lineTo(p.x - p.nx * w, p.y - p.ny * w); ctx.stroke();
            }
        } else if (sp.pattern === 'spots') {
            ctx.fillStyle = 'rgba(62,45,26,0.38)';
            for (const sp2 of this.spots) {
                const i = Math.round(sp2.t * n), p = s[i], w = halfW(sp2.t);
                ctx.beginPath();
                ctx.ellipse(p.x + p.nx * sp2.off * w, p.y + p.ny * sp2.off * w, sp2.r * this.scale, sp2.r * this.scale * 0.75, 0, 0, 6.29);
                ctx.fill();
            }
        } else if (sp.pattern === 'line') {
            ctx.strokeStyle = 'rgba(255,255,240,0.4)'; ctx.lineWidth = 2; ctx.beginPath();
            for (let i = 0; i <= n; i++) { const p = s[i], w = halfW(i / n) * 0.3; const x = p.x + p.nx * w, y = p.y + p.ny * w; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
            ctx.stroke();
        } else if (sp.pattern === 'eel') {
            ctx.strokeStyle = 'rgba(235,230,195,0.28)'; ctx.lineWidth = 2.4; ctx.beginPath();
            for (let i = 0; i <= n; i++) { const p = s[i], w = halfW(i / n) * 0.85; const x = p.x + p.nx * w, y = p.y + p.ny * w; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
            ctx.stroke();
        }
        ctx.restore();
        // 背鰭
        const d1 = s[Math.round(n * 0.38)], d2 = s[Math.round(n * 0.62)];
        ctx.beginPath();
        ctx.moveTo(d1.x + up.x * halfW(0.38) * 0.9, d1.y + up.y * halfW(0.38) * 0.9);
        ctx.quadraticCurveTo(
            (d1.x + d2.x) / 2 + up.x * sp.wid * this.scale * 0.42, (d1.y + d2.y) / 2 + up.y * sp.wid * this.scale * 0.42,
            d2.x + up.x * halfW(0.62) * 0.9, d2.y + up.y * halfW(0.62) * 0.9);
        ctx.closePath();
        ctx.fillStyle = tailC; ctx.globalAlpha = 0.75; ctx.fill(); ctx.globalAlpha = 1;
        // 胸鰭（腹側，擺動）
        const pec = s[Math.round(n * 0.3)];
        const flut = Math.sin(this.phase * 1.7) * 0.35;
        ctx.save();
        ctx.translate(pec.x - up.x * halfW(0.3) * 0.4, pec.y - up.y * halfW(0.3) * 0.4);
        ctx.rotate(this.heading + 0.7 + flut);
        ctx.beginPath(); ctx.ellipse(this.len * 0.05, 0, this.len * 0.085, this.len * 0.032, 0, 0, 6.29);
        ctx.fillStyle = tailC; ctx.globalAlpha = 0.6; ctx.fill(); ctx.restore(); ctx.globalAlpha = 1;
        // 眼（偏背側）
        const ew = halfW(0.04);
        const ex = head.x + head.dx * this.len * 0.055 + up.x * ew * 0.45;
        const ey = head.y + head.dy * this.len * 0.055 + up.y * ew * 0.45;
        ctx.beginPath(); ctx.arc(ex, ey, Math.max(2.2, this.len * 0.042), 0, 6.29);
        ctx.fillStyle = '#fdfdf4'; ctx.fill();
        ctx.beginPath(); ctx.arc(ex + head.dx * 1.2, ey + head.dy * 1.2, Math.max(1.3, this.len * 0.024), 0, 6.29);
        ctx.fillStyle = '#14282c'; ctx.fill();
    }

    // 蝦的繪圖脊椎點：spine() 再疊加彈尾蜷曲旋轉（向量版與照片版共用）
    shrimpDrawPts() {
        const s = this.spine(), n = this.segs;
        const up = this.upVec(s[0]);
        const drawPts = [];
        for (let i = 0; i <= n; i++) {
            let x = s[i].x, y = s[i].y;
            if (this.curl > 0.16 && i > 1) {
                const ax = s[1].x, ay = s[1].y;
                const ang = -(i - 1) * 0.30 * (this.curl - 0.15) * up.sideSign;
                const vx = x - ax, vy = y - ay, ca = Math.cos(ang), sa = Math.sin(ang);
                x = ax + vx * ca - vy * sa;
                y = ay + vx * sa + vy * ca;
            }
            drawPts.push({ x, y });
        }
        return drawPts;
    }

    // 觸鬚（兩長一短，正弦擺動）：向量版與照片版共用，照片版畫在身體之上
    drawAntennae(ctx, t, band) {
        const head = this.spine()[0];
        const up = this.upVec(head);
        ctx.strokeStyle = band; ctx.globalAlpha = 0.75; ctx.lineCap = 'round';
        for (let a = 0; a < 3; a++) {
            const L = this.len * (a === 2 ? 0.62 : 1.05 - a * 0.14);
            const sw = Math.sin(t * 2.1 + this.phase + a * 1.3) * this.len * 0.07;
            const cxp = head.x + head.dx * L * 0.5 + up.x * this.len * 0.10 + head.nx * sw * 0.4;
            const cyp = head.y + head.dy * L * 0.5 + up.y * this.len * 0.10 + head.ny * sw * 0.4;
            const exp = head.x + head.dx * L + up.x * this.len * (0.16 + a * 0.05) + head.nx * sw;
            const eyp = head.y + head.dy * L + up.y * this.len * (0.16 + a * 0.05) + head.ny * sw;
            ctx.lineWidth = a === 2 ? 1.1 : 1.5;
            ctx.beginPath(); ctx.moveTo(head.x, head.y); ctx.quadraticCurveTo(cxp, cyp, exp, eyp); ctx.stroke();
        }
        ctx.globalAlpha = 1;
    }

    drawShrimp(ctx, t) {
        const sp = this.sp, s = this.spine(), n = this.segs;
        const fog = (1 - this.depth) * 0.4;
        const body = sp.body.startsWith('#') ? mixColor(sp.body, this.fogColor, fog) : sp.body;
        const band = sp.band.startsWith('#') ? mixColor(sp.band, this.fogColor, fog) : sp.band;
        const head = s[0];
        const up = this.upVec(head);
        const segR = (i) => this.len * 0.16 * (1 - i / (n + 2)) + 2;
        const drawPts = this.shrimpDrawPts();
        this.drawAntennae(ctx, t, band);
        // 泳足（腹側小槳）
        ctx.strokeStyle = band; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.8;
        for (let i = 1; i <= 4; i++) {
            const p = drawPts[Math.min(i + 1, n)];
            const fl = Math.sin(this.phase * 2.4 + i * 0.9) * 4;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y + segR(i) * 0.5);
            ctx.lineTo(p.x - head.dx * 3 + fl * 0.4, p.y + segR(i) * 0.5 + this.len * 0.11);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        // 尾扇
        const tp = drawPts[n], tprev = drawPts[n - 1];
        let tx = tp.x - tprev.x, ty = tp.y - tprev.y;
        const td = Math.hypot(tx, ty) || 1; tx /= td; ty /= td;
        ctx.beginPath();
        ctx.moveTo(tp.x, tp.y);
        ctx.lineTo(tp.x + tx * this.len * 0.16 - ty * this.len * 0.07, tp.y + ty * this.len * 0.16 + tx * this.len * 0.07);
        ctx.lineTo(tp.x + tx * this.len * 0.2, tp.y + ty * this.len * 0.2);
        ctx.lineTo(tp.x + tx * this.len * 0.16 + ty * this.len * 0.07, tp.y + ty * this.len * 0.16 - tx * this.len * 0.07);
        ctx.closePath();
        ctx.fillStyle = band; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1;
        // 腹節橢圓（尾→頭）
        for (let i = n; i >= 2; i--) {
            const p = drawPts[i], q = drawPts[i - 1];
            const ang = Math.atan2(p.y - q.y, p.x - q.x);
            ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang);
            ctx.beginPath(); ctx.ellipse(0, 0, segR(i) * 1.15, segR(i) * 0.82, 0, 0, 6.29);
            ctx.fillStyle = i % 2 === 0 ? band : body; ctx.fill();
            ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.globalAlpha = 0.5; ctx.stroke(); ctx.restore(); ctx.globalAlpha = 1;
        }
        // 頭胸甲＋額角
        ctx.save(); ctx.translate(head.x, head.y); ctx.rotate(Math.atan2(head.dy, head.dx));
        ctx.beginPath(); ctx.ellipse(this.len * 0.02, 0, this.len * 0.17, this.len * 0.125, 0, 0, 6.29);
        ctx.fillStyle = body; ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(this.len * 0.15, -this.len * 0.03);
        ctx.lineTo(this.len * 0.30, -this.len * 0.015);
        ctx.lineTo(this.len * 0.15, this.len * 0.045);
        ctx.closePath(); ctx.fillStyle = band; ctx.fill();
        ctx.restore();
        // 泰國蝦長臂（往前下方伸）
        if (sp.claw) {
            const cxp = head.x + head.dx * this.len * 0.52 - up.x * this.len * 0.14;
            const cyp = head.y + head.dy * this.len * 0.52 - up.y * this.len * 0.14;
            ctx.strokeStyle = sp.claw; ctx.lineWidth = Math.max(2, this.len * 0.045); ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(head.x, head.y + this.len * 0.05);
            ctx.quadraticCurveTo(head.x + head.dx * this.len * 0.3, head.y + this.len * 0.16, cxp, cyp); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cxp, cyp);
            ctx.lineTo(cxp + head.dx * this.len * 0.1 + up.x * this.len * 0.05, cyp + head.dy * this.len * 0.1 + up.y * this.len * 0.05);
            ctx.moveTo(cxp, cyp);
            ctx.lineTo(cxp + head.dx * this.len * 0.1 - up.x * this.len * 0.05, cyp + head.dy * this.len * 0.1 - up.y * this.len * 0.05);
            ctx.stroke();
        }
        // 柄眼
        const ex = head.x + head.dx * this.len * 0.10 + up.x * this.len * 0.055;
        const ey = head.y + head.dy * this.len * 0.10 + up.y * this.len * 0.055;
        ctx.beginPath(); ctx.arc(ex, ey, Math.max(1.8, this.len * 0.035), 0, 6.29);
        ctx.fillStyle = '#14282c'; ctx.fill();
    }

    draw(ctx, t) {
        if (this.sp.kind === 'fish') this.drawFish(ctx); else this.drawShrimp(ctx, t);
    }
}

function buildManager(section, tank) {
    const canvas = tank.querySelector('[data-aqua-canvas]');
    const ctx = canvas && canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const small = tank.clientWidth < 640;
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
    let W = tank.clientWidth, H = tank.clientHeight;
    let zoneId = tank.getAttribute('data-zone') || TANKS[0].id;
    const zoneCfg = () => TANK_MAP[zoneId] || TANKS[0];
    const zoneState = {}; // zoneId -> { modelOK:Set, requested:bool }
    let creatures = [];
    let plants = [];
    let particles = [];

    function sizeCanvas() {
        W = tank.clientWidth; H = tank.clientHeight;
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    sizeCanvas();

    /* ── 3D 模型＋造景層（three.js）：建立一次、四缸共用；切缸時換
       造景（setDecor）並載入該缸物種模型（loadAll 內部快取，重訪即時）。 */
    let glLayer = null;
    function stateOf(zid) {
        if (!zoneState[zid]) zoneState[zid] = { modelOK: new Set(), requested: false };
        return zoneState[zid];
    }
    function loadZoneModels(zid) {
        if (!glLayer) return;
        const st = stateOf(zid);
        if (st.requested) return;
        st.requested = true;
        const meta = speciesInTank(zid).filter((c) => c.model).map((c) => ({
            id: c.id, kind: c.visual.kind, depth: c.swim.depth, dir: c.swim.dir,
            waveFreq: c.visual.waveFreq || (c.visual.kind === 'shrimp' ? 11 : 9),
        }));
        if (!meta.length) return;
        glLayer.loadAll(meta).then((res) => {
            for (const id of Object.keys(res)) if (res[id]) st.modelOK.add(id);
            if (zid === zoneId) syncGL(0, 0.016);
        }).catch(() => {});
    }
    function syncGL(t, dt) {
        if (!glLayer) return;
        const st = stateOf(zoneId);
        glLayer.sync(creatures.filter((c) => st.modelOK.has(c.id)), t, dt);
        glLayer.render();
    }
    const AQUA3D_URL = '/games/aquarium3d.js';
    const glReady = import(/* @vite-ignore */ AQUA3D_URL)
        .then((m) => m.createFishLayer(tank, { small }))
        .then((layer) => {
            if (!layer) return;
            glLayer = layer;
            layer.setSize(W, H, dpr);
            layer.setDecor(zoneCfg().decor3d, zoneCfg().substrate.h);
            loadZoneModels(zoneId);
            if (reduced) syncGL(0, 0);
        })
        .catch(() => {});

    /* ── 依展缸設定組裝 2D 場景零件 ── */
    function makePlants() {
        const p = zoneCfg().plants;
        plants = (p.blades > 0 ? p.xs : []).map((fx, i) => ({
            x: fx,
            blades: Array.from({ length: small ? Math.max(2, p.blades - 1) : p.blades }, (_, k) => ({
                h: (p.hMin + ((i * 37 + k * 53) % Math.max(1, p.hVar))) * (small ? 0.8 : 1),
                ph: i * 1.7 + k * 0.9, lean: (k - 1.5) * 7,
            })),
        }));
    }
    function spawnXs() {
        const xs = zoneCfg().plants.xs;
        return xs.length ? xs : [0.12, 0.32, 0.52, 0.72, 0.9];
    }
    function makeParticles() {
        const mode = zoneCfg().particle;
        const n = mode === 'snow' ? (small ? 22 : 38) : (small ? 8 : 15);
        particles = Array.from({ length: n }, (_, i) => ({
            x: spawnXs()[i % spawnXs().length] + (Math.random() - 0.5) * 0.03,
            y: Math.random(), r: mode === 'snow' ? 0.9 + Math.random() * 1.5 : 1.4 + Math.random() * 2.8,
            sp: mode === 'snow' ? 0.008 + Math.random() * 0.016 : 0.028 + Math.random() * 0.035,
            ph: Math.random() * 6.28,
        }));
    }

    // 靜態背景（水體漸層＋光束＋底床＋底石）預繪到離屏 canvas，
    // 每幀只 drawImage 貼上——軟體算圖環境也不會被全屏漸層拖慢。
    const bgCanvas = document.createElement('canvas');
    let murkAlpha = 0; // 即時能見度連動的混濁度（0=清澈），由 wireLiveConditions 設定

    function paintBg() {
        const z = zoneCfg();
        const sandH = z.substrate.h;
        bgCanvas.width = Math.round(W * dpr);
        bgCanvas.height = Math.round(H * dpr);
        const b = bgCanvas.getContext('2d');
        b.setTransform(dpr, 0, 0, dpr, 0, 0);
        const g = b.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, z.water[0]); g.addColorStop(0.55, z.water[1]); g.addColorStop(1, z.water[2]);
        b.fillStyle = g; b.fillRect(0, 0, W, H);
        if (murkAlpha > 0) { b.fillStyle = `rgba(52,66,48,${murkAlpha})`; b.fillRect(0, 0, W, H); }
        if (z.beam > 0) {
            b.save(); b.globalAlpha = z.beam; b.fillStyle = '#eafcff';
            for (let i = 0; i < 3; i++) {
                const bx = W * (0.18 + i * 0.27);
                b.beginPath();
                b.moveTo(bx, 0); b.lineTo(bx + 44, 0); b.lineTo(bx + 96, H * 0.72); b.lineTo(bx + 30, H * 0.72);
                b.closePath(); b.fill();
            }
            b.restore();
        }
        b.fillStyle = z.substrate.color;
        b.beginPath(); b.moveTo(0, H);
        for (let x = 0; x <= W; x += 32) b.lineTo(x, H - sandH + Math.sin(x * 0.05) * 3);
        b.lineTo(W, H); b.closePath(); b.fill();
        b.fillStyle = '#3d6b6e';
        for (const r of z.rocks2d) {
            b.beginPath(); b.ellipse(r.x * W, H - sandH + 6, r.r, r.r * 0.45, 0, Math.PI, 6.29); b.fill();
        }
    }

    function buildCreatures() {
        creatures = [];
        const box = tank.querySelector(`[data-aqua-links="${zoneId}"]`);
        if (box) {
            box.querySelectorAll('[data-aqua-creature]').forEach((el) => {
                const cfg = SPECIES_MAP[el.getAttribute('data-aqua-creature')];
                if (cfg) creatures.push(new Creature(cfg, el, W, H, zoneCfg().fog));
            });
        }
        creatures.sort((a, b) => a.depth - b.depth);
    }

    function drawScene(t) {
        const z = zoneCfg();
        const sandH = z.substrate.h;
        ctx.drawImage(bgCanvas, 0, 0, W, H);
        const drawPlant = (p) => {
            for (const b of p.blades) {
                const baseX = p.x * W + b.lean, baseY = H - sandH + 4;
                const sway = Math.sin(t * 0.9 + b.ph) * 7;
                ctx.beginPath();
                ctx.moveTo(baseX - 3.4, baseY);
                ctx.quadraticCurveTo(baseX - 1 + sway * 0.4, baseY - b.h * 0.6, baseX + sway, baseY - b.h);
                ctx.quadraticCurveTo(baseX + 1 + sway * 0.4, baseY - b.h * 0.6, baseX + 3.4, baseY);
                ctx.closePath();
                ctx.fillStyle = z.plants.color; ctx.fill();
            }
        };
        const backPlants = plants.slice(0, Math.ceil(plants.length / 2));
        const frontPlants = plants.slice(Math.ceil(plants.length / 2));
        backPlants.forEach(drawPlant);
        const st = stateOf(zoneId);
        for (const c of creatures) {
            if (st.modelOK.has(c.id)) continue; // 3D 模型接管
            const far = c.depth < 0.4;
            ctx.save();
            // 遠景層次靠霧色混合＋降透明（不用 ctx.filter 模糊：軟體算圖太貴）
            if (far) ctx.globalAlpha = 0.88;
            c.draw(ctx, t);
            ctx.restore();
        }
        frontPlants.forEach(drawPlant);
        // 粒子：氣泡上升（一般缸）／微光浮游物緩降（深海缸）
        if (z.particle === 'snow') {
            for (const p of particles) {
                const px = p.x * W + Math.sin(t * 0.6 + p.ph) * 8;
                const py = 12 + p.y * (H - 24);
                ctx.beginPath(); ctx.arc(px, py, p.r, 0, 6.29);
                ctx.fillStyle = 'rgba(205,232,248,0.5)'; ctx.fill();
            }
        } else {
            ctx.strokeStyle = 'rgba(240,252,255,0.75)'; ctx.lineWidth = 1;
            for (const p of particles) {
                const by = H - 20 - p.y * (H - 30);
                const bx = p.x * W + Math.sin(t * 1.7 + p.ph) * 5;
                ctx.beginPath(); ctx.arc(bx, by, p.r, 0, 6.29); ctx.stroke();
                ctx.beginPath(); ctx.arc(bx - p.r * 0.3, by - p.r * 0.3, p.r * 0.32, 0, 6.29);
                ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fill();
            }
        }
    }

    function step(dt, t) {
        const mode = zoneCfg().particle;
        for (const p of particles) {
            if (mode === 'snow') {
                p.y += p.sp * dt;
                if (p.y > 1.02) { p.y = -0.02; p.x = Math.random(); }
            } else {
                p.y += p.sp * dt * 10;
                if (p.y > 1.04) { p.y = 0; p.x = spawnXs()[Math.floor(Math.random() * spawnXs().length)] + (Math.random() - 0.5) * 0.03; }
            }
        }
        for (const c of creatures) c.update(dt, W, H, t);
    }

    /* ── 展缸切換（導覽牌） ── */
    function metaText(zid) {
        const live = speciesInTank(zid).length;
        const soon = speciesOfTank(zid).length - live;
        return live
            ? `本缸展出 ${live} 種生物${soon ? ` · 另有 ${soon} 種準備中` : ''}`
            : '生物模型準備中，先逛逛本缸造景';
    }
    function applyZoneDom() {
        const z = zoneCfg();
        tank.setAttribute('data-zone', zoneId);
        section.querySelectorAll('[data-aqua-zone-btn]').forEach((b) => {
            b.setAttribute('aria-pressed', String(b.getAttribute('data-aqua-zone-btn') === zoneId));
        });
        section.querySelectorAll('[data-aqua-links]').forEach((el) => {
            el.hidden = el.getAttribute('data-aqua-links') !== zoneId;
        });
        const set = (sel, txt) => { const n = section.querySelector(sel); if (n) n.textContent = txt; };
        set('[data-aqua-zone-name]', z.name);
        set('[data-aqua-zone-en]', z.en);
        set('[data-aqua-zone-desc]', z.desc);
        set('[data-aqua-zone-meta]', metaText(zoneId));
    }
    function drawStatic() {
        creatures.forEach((c, i) => { c.phase = 1.2 + i * 0.9; c.placeEl(); });
        drawScene(0);
        glReady.then(() => { syncGL(0, 0); });
    }
    function switchZone(id) {
        if (!TANK_MAP[id] || id === zoneId) { if (id === zoneId) applyZoneDom(); return; }
        zoneId = id;
        applyZoneDom();
        paintBg();
        makePlants();
        makeParticles();
        buildCreatures();
        if (glLayer) {
            glLayer.hideAll();
            glLayer.setDecor(zoneCfg().decor3d, zoneCfg().substrate.h);
            loadZoneModels(zoneId);
        }
        if (reduced) drawStatic();
        evaluate();
    }
    section.querySelectorAll('[data-aqua-zone-btn]').forEach((b) => {
        b.addEventListener('click', () => switchZone(b.getAttribute('data-aqua-zone-btn')));
    });

    applyZoneDom();
    paintBg();
    makePlants();
    makeParticles();
    buildCreatures();
    wireLiveConditions();

    if (reduced) {
        drawStatic();
        return;
    }

    // 與潛水頁互動儀表板共用同一支 CWA 載入器（window.CWALoader，cwa-loader.js）：
    // 抓目前選定潛點浮標的即時海況 → 解說牌顯示判讀，展缸水色混濁度跟著能見度、魚速跟著浪高。
    // 儀表板切換潛點會派 dive-site-change 事件，這裡跟著換站重抓。
    function wireLiveConditions() {
        const el = section.querySelector('[data-aqua-live]');
        if (!el) return;
        let station = '46694A', siteName = '龍洞', busy = false, loadedStation = null;

        function apply() {
            if (busy || loadedStation === station || !window.CWALoader) return;
            busy = true;
            const wantStation = station, wantName = siteName;
            window.CWALoader.load(wantStation).then((res) => {
                if (!res || !res.ok || !res.data) throw new Error('cwa-load-failed');
                loadedStation = wantStation;
                const s = res.data.snapshot;
                const wave = s.waveHeight, wind = s.windSpeed, temp = s.seaTemp, period = s.wavePeriod;
                const vis = period == null ? null : period >= 8 ? 12 : period >= 6 ? 6 : 3;
                let lv = 0; // 0 GO / 1 CAUTION / 2 NO-GO（閾值同潛水頁決策矩陣 RULES）
                if (wave != null) lv = Math.max(lv, wave < 0.6 ? 0 : wave <= 1.2 ? 1 : 2);
                if (wind != null) lv = Math.max(lv, wind < 5 ? 0 : wind <= 8 ? 1 : 2);
                // 水溫 band 型（同 RULES.temp）：24–28 GO、21–24 與 28–30 CAUTION、<21 或 >30 NO-GO
                if (temp != null) lv = Math.max(lv, temp < 21 || temp > 30 ? 2 : temp >= 24 && temp <= 28 ? 0 : 1);
                LIVE_STATE.speedFactor = wave == null ? 1 : wave < 0.6 ? 0.85 : wave <= 1.2 ? 1 : 1.3;
                murkAlpha = vis == null ? 0 : vis >= 12 ? 0 : vis >= 6 ? 0.16 : 0.36;
                paintBg();
                if (reduced) drawStatic();
                const names = ['GO · 適合下水', 'CAUTION · 評估', 'NO-GO · 改期'];
                el.hidden = false;
                el.dataset.level = ['go', 'caution', 'nogo'][lv];
                el.textContent = `${wantName}即時海況：浪高 ${wave ?? '—'} m · 風速 ${wind ?? '—'} m/s · 水溫 ${temp ?? '—'}°C · 能見度約 ${vis ?? '—'} m — ${names[lv]}（展缸水色與魚速同步連動）`;
            }).catch(() => {
                el.hidden = false;
                el.dataset.level = 'na';
                el.textContent = `${wantName}即時海況暫時抓不到，展缸以一般水況呈現`;
            }).finally(() => { busy = false; });
        }

        window.addEventListener('dive-site-change', (e) => {
            if (!e.detail || !e.detail.id) return;
            station = e.detail.id;
            siteName = e.detail.name || siteName;
            apply();
        });

        let tries = 0;
        const wait = setInterval(() => {
            tries++;
            if (window.CWALoader) { clearInterval(wait); apply(); }
            else if (tries > 40) clearInterval(wait);
        }, 150);
    }

    let raf = 0, last = 0, running = false, inView = false;
    // 2026-12-28 起水族館掛在潛水頁（無場景切換鈕）＝常開；首頁舊切換模式才看 homeScene。
    const sceneOn = () => document.documentElement.dataset.homeScene === 'aqua' || !document.querySelector('[data-scene-btn]');
    function loop(ts) {
        if (!running) return;
        const t = ts / 1000;
        const dt = Math.min(0.05, last ? t - last : 0.016);
        last = t;
        step(dt, t);
        drawScene(t);
        syncGL(t, dt);
        raf = requestAnimationFrame(loop);
    }
    function evaluate() {
        const should = sceneOn() && inView && !document.hidden;
        if (should && !running) { running = true; last = 0; raf = requestAnimationFrame(loop); }
        else if (!should && running) { running = false; cancelAnimationFrame(raf); }
    }
    new IntersectionObserver((es) => { inView = es[0].isIntersecting; evaluate(); }, { threshold: 0.04 }).observe(tank);
    document.addEventListener('visibilitychange', evaluate);
    window.addEventListener('home-scene-change', evaluate);
    if ('ResizeObserver' in window) {
        new ResizeObserver(() => {
            const ow = W, oh = H;
            sizeCanvas();
            paintBg();
            if (glLayer) glLayer.setSize(W, H, dpr);
            if (ow && oh && (W !== ow || H !== oh)) {
                for (const c of creatures) {
                    c.x *= W / ow; c.y *= H / oh;
                    c.yMin = c.cf.yBand[0] * H; c.yMax = c.cf.yBand[1] * H;
                    for (const p of c.pts) { p.x *= W / ow; p.y *= H / oh; }
                }
            }
            evaluate();
        }).observe(tank);
    }
    evaluate();
}

export function initAquarium() {
    const tank = document.querySelector('[data-aqua-tank]');
    if (!tank) return false;
    const section = tank.closest('.aqua-map') || document.body;
    let built = false;
    const tryBuild = () => {
        if (built || !tank.clientWidth) return;
        built = true;
        buildManager(section, tank);
    };
    window.addEventListener('home-scene-change', tryBuild);
    window.addEventListener('load', tryBuild);
    tryBuild();
    return true;
}
