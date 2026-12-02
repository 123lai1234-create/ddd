/* 台股 AI 儀表板 v1（總覽）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：日K 來自 Vercel 後端（Neon），股票清單來自 Vercel /api/stocks。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0；
 * 需要法人／財報的欄位一律顯示「資料不足」，不編數字、不拿 synth 假資料頂。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 260;
  var VISIBLE = 120; /* 主K線圖顯示最近幾根 */

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = { code: startCode, name: null, data: null, list: null, loading: false };

  /* ================= 小工具 ================= */
  function fmt(n, dp) {
    if (n == null || !isFinite(n)) return '--';
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: dp == null ? 0 : dp, maximumFractionDigits: dp == null ? 0 : dp });
  }
  function fmtSigned(n, dp) {
    if (n == null || !isFinite(n)) return '--';
    var s = n > 0 ? '+' : '';
    return s + fmt(n, dp);
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._tid);
    t._tid = setTimeout(function () { t.hidden = true; }, 2200);
  }
  function setStatus(msg, isErr) {
    var el = $('statusLine');
    el.textContent = msg;
    el.className = 'db-status' + (isErr ? ' err' : '');
  }

  /* ================= 指標（純價格＋成交量） ================= */
  function sma(values, n) {
    var out = new Array(values.length).fill(null);
    var sum = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= n) sum -= values[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  function bollinger(closes, n, k) {
    var mid = sma(closes, n), upper = new Array(closes.length).fill(null), lower = new Array(closes.length).fill(null);
    for (var i = n - 1; i < closes.length; i++) {
      var m = mid[i], s = 0;
      for (var j = i - n + 1; j <= i; j++) s += (closes[j] - m) * (closes[j] - m);
      var sd = Math.sqrt(s / n);
      upper[i] = m + k * sd;
      lower[i] = m - k * sd;
    }
    return { mid: mid, upper: upper, lower: lower };
  }
  function rsi(closes, n) {
    if (closes.length < n + 1) return null;
    var gains = [], losses = [];
    for (var i = 1; i < closes.length; i++) {
      var ch = closes[i] - closes[i - 1];
      gains.push(Math.max(ch, 0));
      losses.push(Math.max(-ch, 0));
    }
    var ag = 0, al = 0;
    for (var j = 0; j < n; j++) { ag += gains[j]; al += losses[j]; }
    ag /= n; al /= n;
    for (var k = n; k < gains.length; k++) {
      ag = (ag * (n - 1) + gains[k]) / n;
      al = (al * (n - 1) + losses[k]) / n;
    }
    if (al === 0) return 100;
    return 100 - 100 / (1 + ag / al);
  }
  function atr(candles, n) {
    if (candles.length < n + 1) return null;
    var trs = [];
    for (var i = 1; i < candles.length; i++) {
      var p = candles[i - 1];
      trs.push(Math.max(candles[i].high - candles[i].low,
        Math.abs(candles[i].high - p.close), Math.abs(candles[i].low - p.close)));
    }
    var s = 0;
    for (var j = trs.length - n; j < trs.length; j++) s += trs[j];
    return s / n;
  }
  function vwap(candles, n) {
    var seg = candles.slice(-n), num = 0, den = 0;
    for (var i = 0; i < seg.length; i++) {
      var tp = (seg[i].high + seg[i].low + seg[i].close) / 3;
      num += tp * seg[i].volume;
      den += seg[i].volume;
    }
    return den ? num / den : null;
  }
  function avgVol(candles, n) {
    var seg = candles.slice(-n - 1, -1), s = 0;
    for (var i = 0; i < seg.length; i++) s += seg[i].volume;
    return seg.length ? s / seg.length : 0;
  }

  /* ================= 資料抓取 ================= */
  function fetchJSON(url, timeoutMs) {
    var ctrl = new AbortController();
    var tid = setTimeout(function () { ctrl.abort(); }, timeoutMs || 60000);
    return fetch(url, { cache: 'no-store', signal: ctrl.signal })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .finally(function () { clearTimeout(tid); });
  }
  function loadStocksList() {
    return fetchJSON(stocksBase + '/api/stocks', 20000)
      .then(function (d) {
        if (!d || !Array.isArray(d.stocks)) return;
        var map = {};
        d.stocks.forEach(function (s) { if (s.code) map[s.code] = s.name || ''; });
        state.list = map;
      })
      .catch(function () { /* 清單失敗不阻斷：只顯示代號 */ });
  }
  function loadStock(code) {
    if (state.loading) return Promise.reject(new Error('loading'));
    state.loading = true;
    $('analyzeBtn').disabled = true;
    setStatus('載入 ' + code + ' 日K…');
    var url = apiBase + '/api/stock/' + encodeURIComponent(code) + '?days=' + DAYS + '&_=' + Date.now();
    return fetchJSON(url, 60000)
      .then(function (d) {
        if (!d || d.ok !== true) throw new Error('後端回應異常');
        if (d.code !== code) throw new Error('後端回應代號不符（' + String(d.code) + '）');
        if (!d.count || !d.candles || !d.candles.length || !d.latest) throw new Error('此股票尚無 K 線資料');
        state.code = code;
        state.data = d;
        renderAll();
        setStatus('資料時間 ' + d.candles[0].time_iso + ' ~ ' + d.latest.time_iso + '，共 ' + d.count + ' 個交易日');
      })
      .catch(function (e) {
        setStatus('載入失敗：' + (e && e.name === 'AbortError' ? '後端逾時，請重試' : e.message), true);
        throw e;
      })
      .finally(function () {
        state.loading = false;
        $('analyzeBtn').disabled = false;
      });
  }

  /* ================= KPI ================= */
  function renderKpis(d) {
    var cs = d.candles, last = cs[cs.length - 1], prev = cs[cs.length - 2] || last;
    var change = last.close - prev.close;
    var pct = prev.close ? (change / prev.close) * 100 : 0;
    $('kpiClose').textContent = fmt(last.close, 2);
    $('kpiClose').className = 'kpi-value' + (change > 0 ? ' up' : change < 0 ? ' down' : '');
    $('kpiChange').textContent = fmtSigned(change, 2);
    $('kpiChange').className = 'kpi-value' + (change > 0 ? ' up' : change < 0 ? ' down' : '');
    $('kpiChangePct').textContent = fmtSigned(pct, 2) + '%';
    $('kpiChangePct').className = 'kpi-value' + (change > 0 ? ' up' : change < 0 ? ' down' : '');
    $('kpiVol').textContent = fmt(Math.round(last.volume / 1000));
    $('kpiOpen').textContent = fmt(last.open, 2);
    $('kpiHigh').textContent = fmt(last.high, 2);
    $('kpiLow').textContent = fmt(last.low, 2);
    $('kpiDate').textContent = last.time_iso;
    $('kpiCount').textContent = fmt(d.count) + ' 日';
    $('tickerName').textContent = (state.list && state.list[state.code]) || '';
  }

  /* ================= Canvas 共用 ================= */
  function setupCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth;
    var h = cv.height; /* 以 HTML height 屬性為準 */
    if (!w) return null;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }
  function line(ctx, pts, color, width, dash) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1;
    ctx.setLineDash(dash || []);
    ctx.beginPath();
    var started = false;
    for (var i = 0; i < pts.length; i++) {
      if (pts[i] == null) { started = false; continue; }
      if (!started) { ctx.moveTo(pts[i][0], pts[i][1]); started = true; }
      else ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /* ================= 01 主K線圖 ================= */
  function renderKChart(d) {
    var cv = $('kChart');
    var s = setupCanvas(cv);
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var cs = d.candles.slice(-VISIBLE);
    var closes = cs.map(function (c) { return c.close; });
    var maMap = {};
    ['ma5', 'ma10', 'ma20', 'ma60'].forEach(function (k) {
      var m = {};
      (d.ma[k] || []).forEach(function (p) { m[p.time] = p.value; });
      maMap[k] = m;
    });
    var bb = bollinger(d.candles.map(function (c) { return c.close; }), 20, 2);
    var bbOff = d.candles.length - cs.length; /* bb 陣列對齊全量 candles */
    /* 標註價位：壓力＝近 60 日最高價；支撐＝近 60 日最低價；成交均價＝20 日 VWAP */
    var last60 = d.candles.slice(-60);
    var pressure = Math.max.apply(null, last60.map(function (c) { return c.high; }));
    var support = Math.min.apply(null, last60.map(function (c) { return c.low; }));
    var vwap20 = vwap(d.candles, 20);

    var padL = 6, padR = 56, padT = 8, padB = 20;
    var priceH = Math.round((H - padT - padB) * 0.70);
    var volTop = padT + priceH + 8, volH = H - padB - volTop;
    var lo = Infinity, hi = -Infinity;
    cs.forEach(function (c) { lo = Math.min(lo, c.low); hi = Math.max(hi, c.high); });
    [pressure, support, vwap20].forEach(function (v) { if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
    for (var i = 0; i < cs.length; i++) {
      var bi = bbOff + i;
      if (bb.upper[bi] != null) { hi = Math.max(hi, bb.upper[bi]); lo = Math.min(lo, bb.lower[bi]); }
    }
    var pad = (hi - lo) * 0.04 || 1;
    hi += pad; lo -= pad;
    var x = function (i) { return padL + (i + 0.5) * (W - padL - padR) / cs.length; };
    var y = function (p) { return padT + (hi - p) / (hi - lo) * priceH; };
    var bw = Math.max(1, (W - padL - padR) / cs.length * 0.62);

    /* 格線＋右側價軸 */
    ctx.strokeStyle = '#2b2b55'; ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (var g = 0; g <= 4; g++) {
      var gy = padT + priceH * g / 4, gp = hi - (hi - lo) * g / 4;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
      ctx.fillText(fmt(gp, 0), W - padR + 6, gy);
    }
    /* K 線 */
    cs.forEach(function (c, i) {
      var up = c.close >= c.open;
      var col = up ? '#ff5b5b' : '#2fbf71';
      ctx.strokeStyle = col; ctx.fillStyle = col;
      var cx = x(i);
      ctx.beginPath(); ctx.moveTo(cx, y(c.high)); ctx.lineTo(cx, y(c.low)); ctx.stroke();
      var top = y(Math.max(c.open, c.close)), bot = y(Math.min(c.open, c.close));
      ctx.fillRect(cx - bw / 2, top, bw, Math.max(1, bot - top));
    });
    /* 均線（後端 ma 序列）＋布林通道（本機由收盤價算） */
    var maColor = { ma5: '#b388ff', ma10: '#4ade80', ma20: '#fb923c', ma60: '#94a3b8' };
    ['ma5', 'ma10', 'ma20', 'ma60'].forEach(function (k) {
      line(ctx, cs.map(function (c, i) {
        var v = maMap[k][c.time];
        return v == null ? null : [x(i), y(v)];
      }), maColor[k], 1.2, k === 'ma60' ? [4, 3] : []);
    });
    line(ctx, cs.map(function (c, i) {
      var v = bb.upper[bbOff + i];
      return v == null ? null : [x(i), y(v)];
    }), '#eab308', 1, [5, 4]);
    line(ctx, cs.map(function (c, i) {
      var v = bb.lower[bbOff + i];
      return v == null ? null : [x(i), y(v)];
    }), '#eab308', 1, [5, 4]);
    /* 標註線 */
    var labels = [];
    function hline(v, color, label) {
      if (v == null) return;
      ctx.strokeStyle = color; ctx.setLineDash([6, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(W - padR, y(v)); ctx.stroke();
      ctx.setLineDash([]);
      labels.push({ v: v, color: color, text: label + ' ' + fmt(v, 2) });
    }
    hline(pressure, '#fb923c', '壓力');
    hline(support, '#4ade80', '支撐');
    hline(vwap20, '#c084fc', '成交均價');
    ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
    labels.forEach(function (L) {
      /* 線太靠近頂部時標籤改放線下方，避免撞到圖表上緣 */
      var ly = y(L.v) - 8;
      if (ly < padT + 12) ly = y(L.v) + 12;
      ly = clamp(ly, padT, padT + priceH - 12);
      ctx.fillStyle = L.color;
      ctx.fillText(L.text, padL + 4, ly);
    });
    /* 成交量 */
    var maxV = 0;
    cs.forEach(function (c) { maxV = Math.max(maxV, c.volume); });
    cs.forEach(function (c, i) {
      var up = c.close >= c.open;
      ctx.fillStyle = up ? 'rgba(255,91,91,.55)' : 'rgba(47,191,113,.55)';
      var vh = maxV ? (c.volume / maxV) * volH : 0;
      ctx.fillRect(x(i) - bw / 2, volTop + volH - vh, bw, vh);
    });
    /* X 軸日期 */
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (var xi = 0; xi < cs.length; xi += 20) {
      var iso = cs[xi].time_iso || '';
      ctx.fillText(iso.slice(5).replace('-', '/'), x(xi), H - padB + 5);
    }

    $('annoBox').innerHTML =
      '<span>壓力區：<b>' + fmt(pressure, 2) + '</b>（近 60 日最高價）</span>' +
      '<span>支撐區：<b>' + fmt(support, 2) + '</b>（近 60 日最低價）</span>' +
      '<span>成交均價：<b>' + fmt(vwap20, 2) + '</b>（20 日 VWAP）</span>' +
      '<span>合理價：<b>資料不足</b>（需財報估值）</span>';
    return { pressure: pressure, support: support, vwap20: vwap20 };
  }

  /* ================= 02 AI 決策核心 ================= */
  function trendJudge(d) {
    var L = d.latest, close = L.close;
    var ma5 = L.ma5, ma20 = L.ma20, ma60 = L.ma60;
    if (ma5 == null || ma20 == null || ma60 == null) return { label: '資料不足', score: null };
    if (close > ma5 && ma5 > ma20 && ma20 > ma60) return { label: '多頭排列', score: 90 };
    if (close > ma5 && ma5 > ma20 && close < ma60) return { label: '偏多反彈', score: 60 };
    if (close > ma20 && ma20 > ma60) return { label: '中性偏多', score: 70 };
    if (close < ma5 && ma5 < ma20 && ma20 < ma60) return { label: '空頭排列', score: 10 };
    if (close < ma20 && ma20 < ma60) return { label: '中性偏空', score: 30 };
    return { label: '區間震盪', score: 50 };
  }
  function shortState(d) {
    var cs = d.candles;
    if (cs.length < 6) return { label: '資料不足', sub: '' };
    var chg5 = (cs[cs.length - 1].close / cs[cs.length - 6].close - 1) * 100;
    var sub = '近 5 日 ' + fmtSigned(chg5, 2) + '%';
    if (chg5 >= 3) return { label: '強勢上漲', sub: sub };
    if (chg5 <= -3) return { label: '弱勢回檔', sub: sub };
    if (Math.abs(chg5) < 2) return { label: '區間震盪', sub: sub };
    return { label: chg5 > 0 ? '盤整偏多' : '盤整偏空', sub: sub };
  }
  function healthScore(d) {
    var cs = d.candles, last = cs[cs.length - 1], L = d.latest;
    var avg = avgVol(cs, 20);
    var ratio = avg ? last.volume / avg : 0;
    var volScore = clamp((ratio - 0.5) * 100, 0, 100);
    var maScore = L.ma20 ? clamp(50 + (last.close / L.ma20 - 1) * 500, 0, 100) : 50;
    var a = atr(cs, 14);
    var atrPct = a != null ? (a / last.close) * 100 : null;
    var atrScore = atrPct == null ? 50 : clamp(100 - atrPct * 15, 0, 100);
    var score = Math.round(0.4 * volScore + 0.3 * maScore + 0.3 * atrScore);
    var label = score >= 60 ? '健康' : score >= 40 ? '中性' : '偏弱';
    return { score: score, label: label, atrPct: atrPct };
  }
  function renderAi(d) {
    var tr = trendJudge(d), sh = shortState(d), hp = healthScore(d);
    $('aiTrend').textContent = tr.label;
    $('aiShort').innerHTML = sh.label + '<span class="sub">' + sh.sub + '</span>';
    $('aiHealth').innerHTML = hp.score + ' 分 · ' + hp.label +
      '<span class="sub">量能／均線／波動三項加權（見 REPORT.md）</span>';
    $('aiMain').textContent = '資料不足';
    $('aiChip').textContent = '資料不足';
    $('aiDaytrade').textContent = '資料不足';
    var badges = [];
    badges.push(d.latest.aboveAll ? '均線：收盤站上 MA5／MA20／MA60' : '均線：收盤未站上全部均線');
    badges.push(d.latest.isVolMax ? '量能：今日為近 20 日最大量' : '量能：今日非近 20 日最大量');
    if (hp.atrPct != null) badges.push('ATR(14)：' + fmt(hp.atrPct, 2) + '%');
    $('aiBadges').innerHTML = badges.map(function (b) { return '<span class="ai-badge">' + b + '</span>'; }).join('');
    return { trend: tr, short: sh, health: hp };
  }

  /* ================= 03 多維度判讀 ================= */
  function radarAxes(d, ai) {
    var cs = d.candles, closes = cs.map(function (c) { return c.close; });
    var r = rsi(closes, 14);
    var mom = r == null ? null : Math.round(clamp((r - 30) / 40 * 100, 0, 100));
    var a = atr(cs, 14);
    var atrPct = a != null ? (a / cs[cs.length - 1].close) * 100 : null;
    var vol = atrPct == null ? null : Math.round(clamp(100 - atrPct * 15, 0, 100));
    var avg = avgVol(cs, 20) / 1000; /* 張 */
    var liq = Math.round(clamp(avg / 200, 0, 100));
    return [
      { key: 'inst', label: '法人', value: null, note: '缺資料' },
      { key: 'mom', label: '動能', value: mom, note: r == null ? '' : 'RSI(14) ' + fmt(r, 1) },
      { key: 'trend', label: '趨勢', value: ai.trend.score, note: ai.trend.label },
      { key: 'chip', label: '籌碼', value: null, note: '缺資料' },
      { key: 'vol', label: '波動', value: vol, note: atrPct == null ? '' : 'ATR ' + fmt(atrPct, 2) + '%' },
      { key: 'liq', label: '流動性', value: liq, note: '20日均量 ' + fmt(avg, 0) + ' 張' }
    ];
  }
  function renderRadar(d, ai) {
    var axes = radarAxes(d, ai);
    var vals = axes.filter(function (a) { return a.value != null; }).map(function (a) { return a.value; });
    var score = vals.length ? Math.round(vals.reduce(function (s, v) { return s + v; }, 0) / vals.length) : null;
    var grade = score == null ? '--' : score >= 80 ? 'A 級' : score >= 65 ? 'B 級' : score >= 50 ? 'C 級' : score >= 35 ? 'D 級' : 'E 級';
    $('scoreNum').innerHTML = score == null ? '--' : score + '<small> / 100</small>';
    $('scoreGrade').textContent = score == null ? '--' : '總評等級：' + grade;
    $('scoreNote').textContent = '綜合評分取有資料的 ' + vals.length + ' 軸平均（不含法人／籌碼）';
    $('radarLegend').innerHTML = axes.map(function (a) {
      return '<span class="' + (a.value == null ? 'miss' : '') + '">' + a.label + '：' +
        (a.value == null ? '缺資料' : a.value + ' 分' + (a.note ? '（' + a.note + '）' : '')) + '</span>';
    }).join('');

    var cv = $('radarChart');
    var s = setupCanvas(cv);
    if (!s) return { score: score, axes: axes };
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) / 2 - 34;
    var N = axes.length;
    var pt = function (i, v) {
      var ang = -Math.PI / 2 + i * 2 * Math.PI / N;
      return [cx + Math.cos(ang) * R * v / 100, cy + Math.sin(ang) * R * v / 100];
    };
    /* 網格 */
    [25, 50, 75, 100].forEach(function (g) {
      ctx.strokeStyle = '#2b2b55'; ctx.lineWidth = 1;
      ctx.beginPath();
      for (var i = 0; i <= N; i++) {
        var p = pt(i % N, g);
        if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    });
    /* 軸線＋標籤 */
    ctx.font = '12px sans-serif'; ctx.fillStyle = '#bdbdf0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    axes.forEach(function (a, i) {
      var p0 = pt(i, 100);
      ctx.strokeStyle = a.value == null ? '#3a3a66' : '#4a4a8f';
      ctx.setLineDash(a.value == null ? [4, 4] : []);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p0[0], p0[1]); ctx.stroke();
      ctx.setLineDash([]);
      var lp = pt(i, 122);
      ctx.fillStyle = a.value == null ? '#8a8ab0' : '#e4e4f5';
      ctx.fillText(a.label + (a.value == null ? '（缺）' : ''), clamp(lp[0], 30, W - 30), clamp(lp[1], 12, H - 12));
    });
    /* 資料多邊形（只連有資料的軸） */
    var avail = axes.map(function (a, i) { return a.value == null ? null : i; }).filter(function (i) { return i != null; });
    if (avail.length >= 3) {
      ctx.beginPath();
      avail.forEach(function (i, j) {
        var p = pt(i, axes[i].value);
        if (j === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(154,168,255,.25)';
      ctx.fill();
      ctx.strokeStyle = '#9aa8ff'; ctx.lineWidth = 1.5;
      ctx.stroke();
      avail.forEach(function (i) {
        var p = pt(i, axes[i].value);
        ctx.fillStyle = '#9aa8ff';
        ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, Math.PI * 2); ctx.fill();
      });
    }
    return { score: score, axes: axes };
  }

  /* ================= 總渲染 ================= */
  function renderAll() {
    var d = state.data;
    renderKpis(d);
    renderKChart(d);
    var ai = renderAi(d);
    renderRadar(d, ai);
  }

  /* ================= 事件 ================= */
  function analyze() {
    var code = $('tickerInput').value.replace(/[^0-9]/g, '').slice(0, 6);
    if (!/^[0-9]{4,6}$/.test(code)) {
      setStatus('代號格式不正確（請輸入 4–6 位數字）', true);
      return;
    }
    if (state.list && !state.list[code]) {
      setStatus('查無代號 ' + code + '（不在股票清單內）', true);
      return;
    }
    loadStock(code).catch(function () { /* 錯誤已顯示在狀態列 */ });
  }
  $('analyzeBtn').addEventListener('click', analyze);
  $('tickerInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') analyze();
  });
  $('sideNav').addEventListener('click', function (e) {
    var btn = e.target.closest('.db-nav-item');
    if (!btn) return;
    if (btn.dataset.sec === 'momentum') { location.href = '/stock-dashboard/momentum'; return; }
    if (btn.dataset.sec === 'kline') { location.href = '/stock-dashboard/kline'; return; }
    if (btn.dataset.sec === 'sector') { location.href = '/stock-dashboard/sector'; return; }
    if (btn.dataset.sec === 'fundamental') { location.href = '/stock-dashboard/fundamental'; return; }
    if (btn.dataset.sec === 'valuation') { location.href = '/stock-dashboard/valuation'; return; }
    if (btn.dataset.sec === 'news') { location.href = '/stock-dashboard/news'; return; }
    if (btn.dataset.sec === 'others') { location.href = '/stock-dashboard/others'; return; }
    if (btn.disabled) { toast('「' + btn.textContent.replace('開發中', '').trim() + '」開發中，v1 共有總覽、主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒與其他 8 個區段'); return; }
    document.querySelectorAll('.db-nav-item').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
  });
  window.addEventListener('resize', function () {
    if (state.data) renderAll();
  });

  /* ================= 啟動 ================= */
  $('tickerInput').value = startCode;
  loadStocksList().finally(function () { loadStock(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
