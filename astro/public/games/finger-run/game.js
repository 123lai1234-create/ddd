'use strict';
/* 指尖跑酷 Finger Run — 原創 canvas 小遊戲
   食指＋中指當雙腳，在商場手扶梯跑道上奔跑閃避障礙，
   擦身而過加分，集滿能量進 Fever 撞碎障礙。 */
(function () {
  var VW = 420, VH = 660;               // 虛擬基準解析度（鐵律 3：錨點佈局）
  var HORIZON = 118;                    // 地平線 y
  var PLAYER_Z = 0.84;                  // 手的深度（固定）
  var BEST_KEY = 'fingerRunBest';

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var el = {
    score: document.getElementById('hudScore'),
    dist: document.getElementById('hudDist'),
    hearts: document.getElementById('hudHearts'),
    best: document.getElementById('hudBest'),
    feverFill: document.getElementById('feverFill'),
    feverWrap: document.getElementById('feverWrap'),
    startScreen: document.getElementById('startScreen'),
    overScreen: document.getElementById('overScreen'),
    finalScore: document.getElementById('finalScore'),
    finalBest: document.getElementById('finalBest'),
    newRecord: document.getElementById('newRecord'),
    startBtn: document.getElementById('startBtn'),
    againBtn: document.getElementById('againBtn'),
    pauseBtn: document.getElementById('pauseBtn'),
    soundBtn: document.getElementById('soundBtn')
  };

  // ---------- 工具 ----------
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }

  // 深度 z(0=遠,1=近) → 螢幕
  function projY(z) { return HORIZON + (VH - HORIZON) * Math.pow(z, 1.55); }
  function projHalfW(z) { return lerp(54, 198, Math.pow(z, 1.3)); }
  function projScale(z) { return lerp(0.34, 1.12, Math.pow(z, 1.1)); }
  function projX(x, z) { return VW / 2 + x * projHalfW(z); }

  // ---------- 音效（極簡 WebAudio，可關） ----------
  var audioCtx = null, soundOn = true;
  function beep(freqA, freqB, dur, type, vol) {
    if (!soundOn) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var t = audioCtx.currentTime;
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(freqA, t);
      if (freqB) o.frequency.exponentialRampToValueAtTime(freqB, t + dur);
      g.gain.setValueAtTime(vol || 0.05, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* 沒聲音就算了 */ }
  }
  var sfx = {
    near: function () { beep(920, 1560, 0.09, 'square', 0.045); },
    smash: function () { beep(220, 60, 0.16, 'sawtooth', 0.07); },
    crash: function () { beep(160, 50, 0.3, 'sawtooth', 0.09); },
    fever: function () { beep(660, 660, 0.09, 'square', 0.05); setTimeout(function () { beep(880, 880, 0.09, 'square', 0.05); }, 90); setTimeout(function () { beep(1320, 1320, 0.14, 'square', 0.05); }, 180); },
    click: function () { beep(700, 900, 0.05, 'square', 0.03); }
  };

  // ---------- 遊戲狀態 ----------
  var S = null;
  function newState() {
    return {
      mode: 'ready',           // ready | playing | paused | over
      score: 0, dist: 0, hearts: 3,
      energy: 0, fever: 0,     // fever>0 表示 Fever 剩餘秒數
      px: 0, pvx: 0,           // 手的 x（-1..1）與速度
      targetX: 0, speedFac: 1, // 指標目標
      keyL: false, keyR: false, keyU: false, keyD: false,
      baseSpeed: 0.27,         // z/秒
      phase: 0,                // 步伐相位
      scroll: 0,               // 扶梯格線捲動
      obstacles: [], particles: [], texts: [],
      spawnIn: 0.55,
      invincible: 0, shake: 0, flash: 0,
      time: 0
    };
  }
  S = newState();

  var best = 0;
  try { best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { best = 0; }

  // ---------- 障礙 ----------
  var OB_TYPES = [
    { id: 'cone', w: 0.21, label: '交通錐' },
    { id: 'case', w: 0.30, label: '行李箱' },
    { id: 'wet', w: 0.24, label: '地滑牌' },
    { id: 'box', w: 0.28, label: '紙箱' }
  ];
  function spawnRow() {
    var two = Math.random() < 0.32;
    var used = [];
    function pickX() {
      for (var i = 0; i < 12; i++) {
        var x = rand(-0.8, 0.8);
        var ok = true;
        for (var j = 0; j < used.length; j++) if (Math.abs(used[j] - x) < 0.62) { ok = false; break; }
        if (ok) { used.push(x); return x; }
      }
      return null;
    }
    var n = two ? 2 : 1;
    for (var k = 0; k < n; k++) {
      var x = pickX();
      if (x === null) continue;
      var t = OB_TYPES[(Math.random() * OB_TYPES.length) | 0];
      S.obstacles.push({ type: t.id, w: t.w, x: x, z: -0.06, judged: false, wob: rand(0, 6.28) });
    }
  }

  // ---------- 更新 ----------
  function speedNow() {
    var ramp = Math.min(0.17, S.dist * 0.000045);
    var f = S.fever > 0 ? 1.35 : 1;
    return (S.baseSpeed + ramp) * S.speedFac * f;
  }

  function addText(x, y, str, color, size) {
    S.texts.push({ x: x, y: y, str: str, color: color || '#fff2cf', size: size || 21, life: 0.95 });
  }
  function burst(x, y, colors, n, power) {
    for (var i = 0; i < n; i++) {
      var a = rand(0, Math.PI * 2), v = rand(40, power || 190);
      S.particles.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60,
        rot: rand(0, 6.28), vr: rand(-9, 9), life: rand(0.35, 0.7),
        color: colors[(Math.random() * colors.length) | 0], size: rand(4, 10)
      });
    }
  }
  function gainEnergy(n) {
    if (S.fever > 0) return;
    S.energy = clamp(S.energy + n, 0, 100);
    if (S.energy >= 100) {
      S.fever = 6;
      sfx.fever();
      addText(VW / 2, 210, 'FEVER!', '#ffd23e', 44);
    }
  }

  function hitObstacle(ob) {
    var sx = projX(ob.x, PLAYER_Z), sy = projY(PLAYER_Z);
    if (S.fever > 0) {
      S.score += 120;
      burst(sx, sy - 26, ['#e8572a', '#f5a623', '#8a5a33', '#fff2cf'], 16, 230);
      addText(sx, sy - 92, '撞碎 +120', '#ffd23e', 22);
      sfx.smash();
      return true;
    }
    if (S.invincible > 0) return false; // 無敵中穿過，不重複扣
    S.hearts -= 1;
    S.invincible = 1.6;
    S.shake = 0.35; S.flash = 0.5;
    burst(sx, sy - 30, ['#e5484d', '#f2c094', '#8a5a33'], 12, 180);
    addText(sx, sy - 96, '撞到了！', '#ff8a7a', 24);
    sfx.crash();
    if (S.hearts <= 0) gameOver();
    return true;
  }

  function update(dt) {
    if (S.mode !== 'playing') return;
    S.time += dt;
    var spd = speedNow();
    S.dist += spd * dt * 46;                    // 公尺（約略）
    S.score += spd * dt * 52;
    S.phase += dt * (7 + spd * 26);             // 步伐節奏跟速度走
    S.scroll = (S.scroll + spd * dt) % 1;
    if (S.invincible > 0) S.invincible -= dt;
    if (S.shake > 0) S.shake -= dt;
    if (S.flash > 0) S.flash -= dt;
    if (S.fever > 0) {
      S.fever -= dt;
      S.energy = clamp(S.fever / 6 * 100, 0, 100);
      if (S.fever <= 0) { S.fever = 0; S.energy = 0; }
    }

    // 手的移動：鍵盤優先疊加，指標給目標
    var want = S.targetX;
    if (S.keyL) want = S.px - 0.55;
    if (S.keyR) want = S.px + 0.55;
    var accel = 14;
    S.pvx += clamp(want - S.px, -1, 1) * accel * dt * 3.2;
    S.pvx *= Math.pow(0.0001, dt);              // 阻尼
    S.px = clamp(S.px + S.pvx * dt * 3.4, -0.92, 0.92);
    if (S.keyU) S.speedFac = clamp(S.speedFac + dt * 1.4, 0.55, 1.45);
    if (S.keyD) S.speedFac = clamp(S.speedFac - dt * 1.4, 0.55, 1.45);

    // 生成
    S.spawnIn -= spd * dt;
    if (S.spawnIn <= 0) {
      spawnRow();
      S.spawnIn = rand(0.34, 0.52);
    }

    // 障礙推進與判定
    var handHalf = 0.155;
    for (var i = S.obstacles.length - 1; i >= 0; i--) {
      var ob = S.obstacles[i];
      ob.z += spd * dt;
      if (!ob.judged && ob.z >= PLAYER_Z - 0.028) {
        ob.judged = true;
        var dx = Math.abs(ob.x - S.px);
        var hitDist = ob.w / 2 + handHalf;
        if (dx < hitDist) {
          if (hitObstacle(ob)) { S.obstacles.splice(i, 1); continue; }
        } else if (dx < hitDist + 0.24) {
          var close = dx < hitDist + 0.11;
          var pts = close ? 80 : 40;
          S.score += pts;
          gainEnergy(close ? 30 : 20);
          var sx2 = projX(ob.x, PLAYER_Z), sy2 = projY(PLAYER_Z);
          addText(sx2, sy2 - 108, (close ? '超近擦身 +' : '擦身 +') + pts, close ? '#ffd23e' : '#bfe8a8', close ? 24 : 20);
          sfx.near();
        } else {
          S.score += 10;
          gainEnergy(5);
        }
      }
      if (ob.z > 1.14) S.obstacles.splice(i, 1);
    }

    // 粒子與浮字
    for (var p = S.particles.length - 1; p >= 0; p--) {
      var pt = S.particles[p];
      pt.life -= dt;
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vy += 420 * dt; pt.rot += pt.vr * dt;
      if (pt.life <= 0) S.particles.splice(p, 1);
    }
    for (var t = S.texts.length - 1; t >= 0; t--) {
      var tx = S.texts[t];
      tx.life -= dt; tx.y -= 44 * dt;
      if (tx.life <= 0) S.texts.splice(t, 1);
    }
    syncHud();
  }

  // ---------- 繪圖 ----------
  var PAL = {
    wall: '#3a2417', wallPanel: '#4a2d1b',
    floorA: '#c99a63', floorB: '#bd8c55', stepEdge: '#8a5f36',
    rail: '#5d3a22', railTop: '#8a5a33', line: '#f5c542',
    skin: '#f2c094', skinDark: '#c98d5f', outline: '#7a4526',
    sleeve: '#b3402a', sleeveDark: '#8c2f1e'
  };
  var SHOPS = ['#a03d2d', '#2d6e6a', '#8a6d2f', '#5d4a7a', '#33608c', '#7a3d55'];

  function drawShop(side, z, seed) {
    var s = projScale(z);
    var y = projY(z);
    var cx = VW / 2 + side * (projHalfW(z) + 66 * s + 8);
    var w = 104 * s, h = 128 * s;
    var col = SHOPS[seed % SHOPS.length];
    ctx.fillStyle = col;
    ctx.fillRect(cx - w / 2, y - h, w, h);
    ctx.strokeStyle = 'rgba(40,20,8,0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - w / 2, y - h, w, h);
    // 招牌
    ctx.fillStyle = '#f7e3b0';
    ctx.fillRect(cx - w / 2 + 6 * s, y - h + 7 * s, w - 12 * s, 20 * s);
    // 櫥窗
    ctx.fillStyle = 'rgba(255,236,190,0.85)';
    ctx.fillRect(cx - w / 2 + 10 * s, y - h + 38 * s, w - 20 * s, h - 48 * s);
    ctx.fillStyle = 'rgba(90,50,20,0.35)';
    ctx.fillRect(cx - 2 * s, y - h + 38 * s, 4 * s, h - 48 * s);
  }

  function drawTrack() {
    // 遠景牆
    ctx.fillStyle = PAL.wall;
    ctx.fillRect(0, 0, VW, HORIZON + 6);
    ctx.fillStyle = PAL.wallPanel;
    for (var wx = 14; wx < VW; wx += 74) ctx.fillRect(wx, 26, 52, 62);
    ctx.fillStyle = '#f7e3b0';
    ctx.font = '700 21px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('不 說 商 場', VW / 2, 66);
    ctx.fillStyle = 'rgba(247,227,176,0.16)';
    ctx.fillRect(0, HORIZON - 4, VW, 5);

    // 兩側店面（遠→近）
    var zi;
    for (zi = 0; zi < 5; zi++) {
      var zz = ((zi / 5 + S.scroll * 0.999) % 1);
      drawShop(-1, zz, zi * 2 + ((S.scroll * 5) | 0));
      drawShop(1, zz, zi * 2 + 1 + ((S.scroll * 5) | 0));
    }

    // 扶梯跑道（梯形）
    ctx.beginPath();
    ctx.moveTo(VW / 2 - projHalfW(0), projY(0));
    ctx.lineTo(VW / 2 + projHalfW(0), projY(0));
    ctx.lineTo(VW / 2 + projHalfW(1.06), projY(1.06));
    ctx.lineTo(VW / 2 - projHalfW(1.06), projY(1.06));
    ctx.closePath();
    ctx.fillStyle = PAL.floorA;
    ctx.fill();

    // 階梯橫帶（捲動）
    var bands = 9;
    for (var i = 0; i < bands; i++) {
      var z0 = ((i / bands + S.scroll) % 1);
      var z1 = z0 + 0.028;
      if (z1 > 1.08) continue;
      var y0 = projY(z0), y1 = projY(Math.min(z1, 1.08));
      ctx.beginPath();
      ctx.moveTo(VW / 2 - projHalfW(z0), y0);
      ctx.lineTo(VW / 2 + projHalfW(z0), y0);
      ctx.lineTo(VW / 2 + projHalfW(Math.min(z1, 1.08)), y1);
      ctx.lineTo(VW / 2 - projHalfW(Math.min(z1, 1.08)), y1);
      ctx.closePath();
      ctx.fillStyle = (i % 2 === 0) ? PAL.floorB : PAL.floorA;
      if (S.fever > 0) ctx.fillStyle = (i % 2 === 0) ? '#c98d4e' : '#d9a05e';
      ctx.fill();
      ctx.fillStyle = PAL.stepEdge;
      ctx.fillRect(VW / 2 - projHalfW(z0), y0 - 1.5, projHalfW(z0) * 2, 3);
    }

    // 兩側扶手與黃色警戒線
    [-1, 1].forEach(function (side) {
      ctx.beginPath();
      ctx.moveTo(VW / 2 + side * projHalfW(0), projY(0));
      ctx.lineTo(VW / 2 + side * projHalfW(1.06), projY(1.06));
      ctx.lineTo(VW / 2 + side * (projHalfW(1.06) + 13), projY(1.06));
      ctx.lineTo(VW / 2 + side * (projHalfW(0) + 4), projY(0));
      ctx.closePath();
      ctx.fillStyle = PAL.rail;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(VW / 2 + side * projHalfW(0), projY(0));
      ctx.lineTo(VW / 2 + side * projHalfW(1.06), projY(1.06));
      ctx.strokeStyle = PAL.line;
      ctx.lineWidth = 3;
      ctx.stroke();
    });
  }

  function drawObstacle(ob) {
    var s = projScale(ob.z);
    var cx = projX(ob.x, ob.z);
    var gy = projY(ob.z);
    // 影子
    ctx.fillStyle = 'rgba(60,30,10,0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, gy - 2, ob.w * projHalfW(ob.z) * 0.62, 6 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(cx, gy);
    ctx.scale(s, s);
    if (ob.type === 'cone') {
      ctx.fillStyle = '#e8572a';
      ctx.beginPath();
      ctx.moveTo(0, -64); ctx.lineTo(17, -8); ctx.lineTo(-17, -8); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff2cf';
      ctx.fillRect(-11.5, -38, 23, 10);
      ctx.fillStyle = '#c7431f';
      ctx.fillRect(-24, -8, 48, 8);
      ctx.strokeStyle = PAL.outline; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(0, -64); ctx.lineTo(17, -8); ctx.lineTo(-17, -8); ctx.closePath(); ctx.stroke();
    } else if (ob.type === 'case') {
      ctx.fillStyle = '#33608c';
      ctx.fillRect(-27, -46, 54, 46);
      ctx.fillStyle = '#274b6e';
      ctx.fillRect(-27, -46, 54, 9);
      ctx.strokeStyle = PAL.outline; ctx.lineWidth = 2.5;
      ctx.strokeRect(-27, -46, 54, 46);
      ctx.strokeStyle = '#d8dee6'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(-9, -46); ctx.lineTo(-9, -58); ctx.lineTo(9, -58); ctx.lineTo(9, -46); ctx.stroke();
      ctx.fillStyle = '#f5c542';
      ctx.fillRect(-4, -30, 8, 11);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath(); ctx.arc(-16, -6, 4, 0, 7); ctx.arc(16, -6, 4, 0, 7); ctx.fill();
    } else if (ob.type === 'wet') {
      ctx.fillStyle = '#f5c542';
      ctx.beginPath();
      ctx.moveTo(0, -62); ctx.lineTo(21, 0); ctx.lineTo(-21, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = PAL.outline; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = '#7a4526';
      ctx.font = '900 25px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('!', 0, -20);
      ctx.fillStyle = 'rgba(70,130,190,0.5)';
      ctx.beginPath(); ctx.ellipse(0, 5, 30, 5, 0, 0, Math.PI * 2); ctx.fill();
    } else { // box 紙箱
      ctx.fillStyle = '#c99a63';
      ctx.fillRect(-26, -40, 52, 40);
      ctx.fillStyle = '#a87c48';
      ctx.fillRect(-26, -40, 52, 10);
      ctx.strokeStyle = PAL.outline; ctx.lineWidth = 2.5;
      ctx.strokeRect(-26, -40, 52, 40);
      ctx.beginPath(); ctx.moveTo(0, -40); ctx.lineTo(0, 0); ctx.stroke();
      ctx.fillStyle = 'rgba(122,69,38,0.8)';
      ctx.font = '700 11px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('易碎', 0, -14);
    }
    ctx.restore();
  }

  function drawHand() {
    var z = PLAYER_Z;
    var s = projScale(z);
    var cx = projX(S.px, z);
    var gy = projY(z);
    var bob = Math.abs(Math.sin(S.phase)) * 5;
    var tilt = clamp(S.pvx * 0.10, -0.16, 0.16);
    var blink = S.invincible > 0 && ((S.time * 14) | 0) % 2 === 0;

    ctx.save();
    ctx.translate(cx, gy);
    ctx.scale(s, s);

    // 地面影
    ctx.fillStyle = 'rgba(60,30,10,0.30)';
    ctx.beginPath(); ctx.ellipse(0, 2, 56, 11, 0, 0, Math.PI * 2); ctx.fill();

    ctx.rotate(tilt);
    ctx.globalAlpha = blink ? 0.35 : 1;

    // Fever 光暈
    if (S.fever > 0) {
      ctx.fillStyle = 'rgba(255,190,40,0.30)';
      ctx.beginPath(); ctx.ellipse(0, -52, 74, 66, 0, 0, Math.PI * 2); ctx.fill();
    }

    // 兩根「腳」指：食指（左）與中指（右），交替踏步
    var fingers = [
      { fx: -17, off: 0 },
      { fx: 13, off: Math.PI }
    ];
    for (var i = 0; i < 2; i++) {
      var f = fingers[i];
      var lift = Math.max(0, Math.sin(S.phase + f.off));
      var tipY = -6 - lift * 15;
      var knuckleY = -58 - bob * 0.4;
      // 指影
      ctx.fillStyle = 'rgba(60,30,10,0.25)';
      ctx.beginPath(); ctx.ellipse(f.fx, 0, 11, 3.6, 0, 0, Math.PI * 2); ctx.fill();
      // 指身（先描邊再填色）
      ctx.lineCap = 'round';
      ctx.strokeStyle = PAL.outline;
      ctx.lineWidth = 21;
      ctx.beginPath(); ctx.moveTo(f.fx, knuckleY); ctx.lineTo(f.fx + (i === 0 ? -2 : 2), tipY); ctx.stroke();
      ctx.strokeStyle = PAL.skin;
      ctx.lineWidth = 15.5;
      ctx.beginPath(); ctx.moveTo(f.fx, knuckleY); ctx.lineTo(f.fx + (i === 0 ? -2 : 2), tipY); ctx.stroke();
      // 指甲（著地時可見）
      if (lift < 0.4) {
        ctx.fillStyle = '#f7ddc4';
        ctx.beginPath(); ctx.ellipse(f.fx + (i === 0 ? -2 : 2), tipY - 3, 5.4, 4, 0, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 手掌
    ctx.fillStyle = PAL.skin;
    ctx.strokeStyle = PAL.outline;
    ctx.lineWidth = 3;
    roundRect(-47, -118 - bob * 0.4, 94, 66, 24);
    ctx.fill(); ctx.stroke();
    // 掌紋
    ctx.strokeStyle = 'rgba(160,100,60,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-26, -92 - bob * 0.4); ctx.quadraticCurveTo(0, -84 - bob * 0.4, 26, -94 - bob * 0.4); ctx.stroke();
    // 捲起的無名指/小指（右側小球）
    ctx.fillStyle = PAL.skin;
    ctx.beginPath(); ctx.arc(46, -84 - bob * 0.4, 13, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(42, -66 - bob * 0.4, 10.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 拇指（左側）
    ctx.save();
    ctx.translate(-45, -78 - bob * 0.4);
    ctx.rotate(0.65);
    ctx.fillStyle = PAL.skin;
    roundRect(-9, -26, 18, 34, 9);
    ctx.fill(); ctx.stroke();
    ctx.restore();

    // 袖口與手臂
    ctx.fillStyle = PAL.sleeve;
    ctx.strokeStyle = PAL.outline;
    roundRect(-40, -152 - bob * 0.4, 80, 36, 9);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = PAL.sleeveDark;
    ctx.fillRect(-40, -124 - bob * 0.4, 80, 7);
    ctx.fillStyle = PAL.skin;
    ctx.strokeStyle = PAL.outline;
    ctx.lineWidth = 3;
    roundRect(-30, -202 - bob * 0.4, 60, 54, 10);
    ctx.fill(); ctx.stroke();

    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    ctx.save();
    if (S.shake > 0) ctx.translate(rand(-1, 1) * S.shake * 14, rand(-1, 1) * S.shake * 10);
    drawTrack();
    var sorted = S.obstacles.slice().sort(function (a, b) { return a.z - b.z; });
    for (var i = 0; i < sorted.length; i++) drawObstacle(sorted[i]);
    drawHand();
    // 粒子
    for (var p = 0; p < S.particles.length; p++) {
      var pt = S.particles[p];
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.globalAlpha = clamp(pt.life * 2.4, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.fillRect(-pt.size / 2, -pt.size / 2, pt.size, pt.size * 0.7);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    // 浮字
    ctx.textAlign = 'center';
    for (var t = 0; t < S.texts.length; t++) {
      var tx = S.texts[t];
      ctx.globalAlpha = clamp(tx.life * 1.6, 0, 1);
      ctx.font = '900 ' + tx.size + 'px sans-serif';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(50,24,8,0.85)';
      ctx.strokeText(tx.str, tx.x, tx.y);
      ctx.fillStyle = tx.color;
      ctx.fillText(tx.str, tx.x, tx.y);
    }
    ctx.globalAlpha = 1;
    // Fever 暖色邊框
    if (S.fever > 0) {
      ctx.strokeStyle = 'rgba(255,170,30,0.85)';
      ctx.lineWidth = 12;
      ctx.strokeRect(0, 0, VW, VH);
      ctx.strokeStyle = 'rgba(255,90,30,0.35)';
      ctx.lineWidth = 26;
      ctx.strokeRect(0, 0, VW, VH);
      // 速度線
      ctx.strokeStyle = 'rgba(255,240,200,0.5)';
      ctx.lineWidth = 3;
      for (var ln = 0; ln < 6; ln++) {
        var lx = ((ln * 83 + S.time * 60) % VW);
        var ly = (ln * 149 + S.time * 620) % VH;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx, ly + 44); ctx.stroke();
      }
    }
    // 受擊紅閃
    if (S.flash > 0) {
      ctx.fillStyle = 'rgba(229,72,77,' + (S.flash * 0.35) + ')';
      ctx.fillRect(0, 0, VW, VH);
    }
    ctx.restore();
  }

  // ---------- HUD ----------
  var lastHud = '';
  function syncHud() {
    var sc = Math.floor(S.score);
    var key = sc + '|' + S.hearts + '|' + Math.floor(S.energy) + '|' + (S.fever > 0);
    if (key === lastHud) return;
    lastHud = key;
    el.score.textContent = sc;
    el.dist.textContent = Math.floor(S.dist);
    el.hearts.textContent = S.hearts > 0 ? '❤️'.repeat(S.hearts) : '💔';
    el.feverFill.style.width = S.energy + '%';
    el.feverWrap.classList.toggle('is-fever', S.fever > 0);
  }
  function showBest() {
    el.best.textContent = best > 0 ? best : '—';
  }

  // ---------- 流程 ----------
  function startGame() {
    S = newState();
    S.mode = 'playing';
    el.startScreen.classList.add('hidden');
    el.overScreen.classList.add('hidden');
    el.pauseBtn.textContent = '⏸ 暫停';
    lastHud = '';
    syncHud();
    sfx.click();
  }
  function gameOver() {
    S.mode = 'over';
    var sc = Math.floor(S.score);
    var isNew = sc > best;
    if (isNew) {
      best = sc;
      try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* ignore */ }
    }
    el.finalScore.textContent = sc;
    el.finalBest.textContent = best;
    el.newRecord.style.display = isNew ? 'block' : 'none';
    showBest();
    el.overScreen.classList.remove('hidden');
  }
  function togglePause(force) {
    if (S.mode !== 'playing' && S.mode !== 'paused') return;
    var toPause = typeof force === 'boolean' ? force : S.mode === 'playing';
    S.mode = toPause ? 'paused' : 'playing';
    el.pauseBtn.textContent = toPause ? '▶ 繼續' : '⏸ 暫停';
  }

  // ---------- 輸入 ----------
  function pointerToVirtual(e) {
    var r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / r.width * VW,
      y: (e.clientY - r.top) / r.height * VH
    };
  }
  function applyPointer(e) {
    var p = pointerToVirtual(e);
    S.targetX = clamp((p.x - VW / 2) / projHalfW(PLAYER_Z), -0.95, 0.95);
    S.speedFac = clamp(1.32 - (p.y / VH) * 0.95, 0.55, 1.45);
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (S.mode === 'playing') { applyPointer(e); canvas.setPointerCapture(e.pointerId); }
  });
  canvas.addEventListener('pointermove', function (e) {
    if (S.mode === 'playing') applyPointer(e);
  });
  canvas.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });

  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') { S.keyL = true; e.preventDefault(); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { S.keyR = true; e.preventDefault(); }
    else if (k === 'ArrowUp' || k === 'w' || k === 'W') { S.keyU = true; e.preventDefault(); }
    else if (k === 'ArrowDown' || k === 's' || k === 'S') { S.keyD = true; e.preventDefault(); }
    else if ((k === ' ' || k === 'Enter') && S.mode === 'ready') startGame();
    else if ((k === ' ' || k === 'Enter') && S.mode === 'over') startGame();
    else if (k === 'p' || k === 'P' || k === 'Escape') togglePause();
  });
  window.addEventListener('keyup', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft' || k === 'a') S.keyL = false;
    else if (k === 'ArrowRight' || k === 'd') S.keyR = false;
    else if (k === 'ArrowUp' || k === 'w') S.keyU = false;
    else if (k === 'ArrowDown' || k === 's') S.keyD = false;
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && S.mode === 'playing') togglePause(true);
  });

  el.startBtn.addEventListener('click', startGame);
  el.againBtn.addEventListener('click', startGame);
  el.pauseBtn.addEventListener('click', function () { togglePause(); sfx.click(); });
  el.soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    el.soundBtn.textContent = soundOn ? '🔊 音效' : '🔇 靜音';
    if (soundOn) sfx.click();
  });

  // ---------- 畫布尺寸（基準解析度 × DPR） ----------
  function resize() {
    var r = canvas.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(canvas.width / VW, 0, 0, canvas.height / VH, 0, 0);
  }
  window.addEventListener('resize', resize);

  // ---------- 主迴圈 ----------
  var lastTs = 0;
  function frame(ts) {
    var dt = Math.min((ts - lastTs) / 1000 || 0, 0.033);
    lastTs = ts;
    update(dt);
    if (S.mode === 'paused') {
      draw();
      ctx.fillStyle = 'rgba(30,16,8,0.45)';
      ctx.fillRect(0, 0, VW, VH);
      ctx.fillStyle = '#ffe9bd';
      ctx.font = '900 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('暫停中', VW / 2, VH / 2);
    } else {
      draw();
    }
    requestAnimationFrame(frame);
  }

  showBest();
  syncHud();
  resize();
  requestAnimationFrame(function (ts) { lastTs = ts; requestAnimationFrame(frame); });

  // 測試/除錯掛勾（不影響玩法）
  window.FingerRun = {
    get state() { return S; },
    start: startGame,
    debug: {
      setEnergy: function (n) { S.energy = n; },
      setHearts: function (n) { S.hearts = n; },
      setX: function (x) { S.px = x; S.targetX = x; },
      spawnAt: function (x, type) {
        S.obstacles.push({ type: type || 'cone', w: 0.21, x: x, z: PLAYER_Z - 0.3, judged: false, wob: 0 });
      }
    }
  };
})();
