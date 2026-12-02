/* 台股 AI 儀表板 v1（K線工作台，面板 39）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：日K 來自 Vercel 後端（Neon）；週K／月K 由日K 在本機聚合。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0；
 * 不讀 valuation.pe_ratio（78.49 是單季 EPS 口徑，非 TTM）；不編數字。
 * 指標公式、型態規則與校準見 REPORT.md（K線工作台一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 260;
  var VISIBLE = 120; /* 主圖顯示最近幾根（依目前週期） */
  var PAT_N = 60;    /* 型態掃描最近幾根 */
  var PAT_SHOW = 10; /* 型態清單顯示最新幾筆 */

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    code: startCode, name: null, data: null, list: null, loading: false,
    tf: 'D', overlays: { ma5: true, ma10: true, ma20: true, ma60: true, bb: true },
    lines: [], drawMode: null, anchor: null, geom: null, patterns: []
  };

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

  /* ================= 指標（純價格＋成交量；Wilder 平滑版 ATR/DMI） ================= */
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
  function atrSeries(candles, n) {
    n = n || 14;
    var out = new Array(candles.length).fill(null);
    if (candles.length < n + 1) return out;
    var trs = [null];
    for (var i = 1; i < candles.length; i++) {
      var p = candles[i - 1];
      trs.push(Math.max(candles[i].high - candles[i].low,
        Math.abs(candles[i].high - p.close), Math.abs(candles[i].low - p.close)));
    }
    var s = 0;
    for (var j = 1; j <= n; j++) s += trs[j];
    s /= n;
    out[n] = s;
    for (var k = n + 1; k < candles.length; k++) {
      s = (s * (n - 1) + trs[k]) / n;
      out[k] = s;
    }
    return out;
  }
  function obvSeries(candles) {
    var out = [0];
    for (var i = 1; i < candles.length; i++) {
      if (candles[i].close > candles[i - 1].close) out.push(out[i - 1] + candles[i].volume);
      else if (candles[i].close < candles[i - 1].close) out.push(out[i - 1] - candles[i].volume);
      else out.push(out[i - 1]);
    }
    return out;
  }
  function dmiSeries(candles, n) {
    n = n || 14;
    var len = candles.length;
    var pdi = new Array(len).fill(null), mdi = new Array(len).fill(null), adx = new Array(len).fill(null);
    if (len < n + 1) return { pdi: pdi, mdi: mdi, adx: adx };
    var pdm = [0], mdm = [0], tr = [0];
    for (var i = 1; i < len; i++) {
      var p = candles[i - 1], c = candles[i];
      var up = c.high - p.high, dn = p.low - c.low;
      pdm.push(up > 0 && up > dn ? up : 0);
      mdm.push(dn > 0 && dn > up ? dn : 0);
      tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
    }
    function wilder(a) {
      var o = new Array(len).fill(null);
      var s = 0;
      for (var j = 1; j <= n; j++) s += a[j];
      s /= n;
      o[n] = s;
      for (var k = n + 1; k < len; k++) { s = (s * (n - 1) + a[k]) / n; o[k] = s; }
      return o;
    }
    var str = wilder(tr), sp = wilder(pdm), sm = wilder(mdm);
    var dx = new Array(len).fill(null), firstDx = -1;
    for (var m = 0; m < len; m++) {
      if (str[m]) {
        pdi[m] = 100 * sp[m] / str[m];
        mdi[m] = 100 * sm[m] / str[m];
        var tot = pdi[m] + mdi[m];
        dx[m] = tot ? 100 * Math.abs(pdi[m] - mdi[m]) / tot : 0;
        if (firstDx < 0) firstDx = m;
      }
    }
    if (firstDx >= 0 && len - firstDx >= n) {
      var s2 = 0;
      for (var j2 = firstDx; j2 < firstDx + n; j2++) s2 += dx[j2];
      s2 /= n;
      adx[firstDx + n - 1] = s2;
      for (var k2 = firstDx + n; k2 < len; k2++) { s2 = (s2 * (n - 1) + dx[k2]) / n; adx[k2] = s2; }
    }
    return { pdi: pdi, mdi: mdi, adx: adx };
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

  /* ================= 週期聚合（日K → 週K／月K） ================= */
  function aggregate(candles, tf) {
    if (tf === 'D') return candles;
    var out = [], cur = null;
    function key(c) {
      if (tf === 'M') return c.time_iso.slice(0, 7);
      var d = new Date(c.time * 1000);
      var off = (d.getUTCDay() + 6) % 7; /* 週一為週首 */
      var mon = new Date((c.time - off * 86400) * 1000);
      return mon.toISOString().slice(0, 10);
    }
    candles.forEach(function (c) {
      var k = key(c);
      if (!cur || cur._k !== k) {
        cur = { _k: k, time: c.time, time_iso: c.time_iso, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
        out.push(cur);
      } else {
        cur.high = Math.max(cur.high, c.high);
        cur.low = Math.min(cur.low, c.low);
        cur.close = c.close;
        cur.volume += c.volume;
        cur.time_iso = c.time_iso;
      }
    });
    return out;
  }
  function tfCandles() {
    return aggregate(state.data.candles, state.tf);
  }
  function tfLabel() { return state.tf === 'D' ? '日K' : state.tf === 'W' ? '週K' : '月K'; }

  /* ================= 型態辨識（純 K 線形狀規則，非預測） ================= */
  function body(c) { return Math.abs(c.close - c.open); }
  function range(c) { return c.high - c.low; }
  function upShadow(c) { return c.high - Math.max(c.open, c.close); }
  function loShadow(c) { return Math.min(c.open, c.close) - c.low; }
  function detectPatterns(cs) {
    var out = [];
    cs.forEach(function (c, i) {
      var b = body(c), r = range(c);
      if (r <= 0) return;
      if (loShadow(c) >= 2 * b && upShadow(c) <= 0.3 * r)
        out.push({ date: c.time_iso, name: '錘子', side: '多', note: '下影線 ≥ 2 倍實體、上影線短' });
      if (upShadow(c) >= 2 * b && loShadow(c) <= 0.3 * r)
        out.push({ date: c.time_iso, name: '倒錘子', side: '多', note: '上影線 ≥ 2 倍實體、下影線短' });
      if (b <= 0.1 * r)
        out.push({ date: c.time_iso, name: '十字星', side: '中', note: '實體 ≤ 10% 振幅' });
      if (i >= 1) {
        var p = cs[i - 1];
        if (p.close < p.open && c.close > c.open && c.open <= p.close && c.close >= p.open)
          out.push({ date: c.time_iso, name: '看漲吞沒', side: '多', note: '陽線實體完全包住前一日陰線實體' });
        if (p.close > p.open && c.close < c.open && c.open >= p.close && c.close <= p.open)
          out.push({ date: c.time_iso, name: '看跌吞沒', side: '空', note: '陰線實體完全包住前一日陽線實體' });
        var mid = (p.open + p.close) / 2;
        if (p.close > p.open && c.close < c.open && c.open > p.high && c.close < mid)
          out.push({ date: c.time_iso, name: '烏雲蓋頂', side: '空', note: '開盤高於前高、收盤跌破前日實體中點' });
        if (p.close < p.open && c.close > c.open && c.open < p.low && c.close > mid)
          out.push({ date: c.time_iso, name: '刺透', side: '多', note: '開盤低於前低、收盤漲破前日實體中點' });
      }
      if (i >= 2) {
        var a = cs[i - 2], m = cs[i - 1];
        if (a.close < a.open && body(m) <= 0.3 * range(m) && c.close > c.open && c.close > (a.open + a.close) / 2)
          out.push({ date: c.time_iso, name: '晨星', side: '多', note: '陰線＋小實體＋陽線收破前日實體中點' });
        if (a.close > a.open && body(m) <= 0.3 * range(m) && c.close < c.open && c.close < (a.open + a.close) / 2)
          out.push({ date: c.time_iso, name: '暮星', side: '空', note: '陽線＋小實體＋陰線收破前日實體中點' });
      }
    });
    return out;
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
        state.lines = [];
        state.anchor = null;
        state.drawMode = null;
        updateDrawUI();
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

  /* ================= KPI（與總覽同口徑，日K） ================= */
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
    var h = cv.height;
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

  /* ================= 主K線圖（面板 39） ================= */
  function renderKChart() {
    var d = state.data;
    var cv = $('kChart');
    var s = setupCanvas(cv);
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var all = tfCandles();
    var cs = all.slice(-VISIBLE);
    var off = all.length - cs.length;
    var closes = all.map(function (c) { return c.close; });
    var ma = { ma5: sma(closes, 5), ma10: sma(closes, 10), ma20: sma(closes, 20), ma60: sma(closes, 60) };
    var bb = bollinger(closes, 20, 2);
    var lastN = all.slice(-60);
    var pressure = Math.max.apply(null, lastN.map(function (c) { return c.high; }));
    var support = Math.min.apply(null, lastN.map(function (c) { return c.low; }));
    var vwapN = vwap(all, 20);

    var padL = 6, padR = 56, padT = 8, padB = 20;
    var priceH = Math.round((H - padT - padB) * 0.70);
    var volTop = padT + priceH + 8, volH = H - padB - volTop;
    var lo = Infinity, hi = -Infinity;
    cs.forEach(function (c) { lo = Math.min(lo, c.low); hi = Math.max(hi, c.high); });
    [pressure, support, vwapN].forEach(function (v) { if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
    for (var i = 0; i < cs.length; i++) {
      var bi = off + i;
      if (bb.upper[bi] != null) { hi = Math.max(hi, bb.upper[bi]); lo = Math.min(lo, bb.lower[bi]); }
    }
    state.lines.forEach(function (L) {
      if (L.type === 'hline') { lo = Math.min(lo, L.p); hi = Math.max(hi, L.p); }
      else { lo = Math.min(lo, L.p1, L.p2); hi = Math.max(hi, L.p1, L.p2); }
    });
    var pad = (hi - lo) * 0.04 || 1;
    hi += pad; lo -= pad;
    var x = function (i) { return padL + (i + 0.5) * (W - padL - padR) / cs.length; };
    var y = function (p) { return padT + (hi - p) / (hi - lo) * priceH; };
    var bw = Math.max(1, (W - padL - padR) / cs.length * 0.62);
    state.geom = { x: x, y: y, n: cs.length, off: off, padL: padL, padR: padR, padT: padT, priceH: priceH, lo: lo, hi: hi, W: W };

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
    /* 均線（本機由收盤價算，與週期一致）＋布林通道 */
    var maColor = { ma5: '#b388ff', ma10: '#4ade80', ma20: '#fb923c', ma60: '#94a3b8' };
    ['ma5', 'ma10', 'ma20', 'ma60'].forEach(function (k) {
      if (!state.overlays[k]) return;
      line(ctx, cs.map(function (c, i) {
        var v = ma[k][off + i];
        return v == null ? null : [x(i), y(v)];
      }), maColor[k], 1.2, k === 'ma60' ? [4, 3] : []);
    });
    if (state.overlays.bb) {
      line(ctx, cs.map(function (c, i) {
        var v = bb.upper[off + i];
        return v == null ? null : [x(i), y(v)];
      }), '#eab308', 1, [5, 4]);
      line(ctx, cs.map(function (c, i) {
        var v = bb.lower[off + i];
        return v == null ? null : [x(i), y(v)];
      }), '#eab308', 1, [5, 4]);
    }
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
    hline(vwapN, '#c084fc', '成交均價');
    ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
    labels.forEach(function (L) {
      var ly = y(L.v) - 8;
      if (ly < padT + 12) ly = y(L.v) + 12;
      ly = clamp(ly, padT, padT + priceH - 12);
      ctx.fillStyle = L.color;
      ctx.fillText(L.text, padL + 4, ly);
    });
    /* 使用者畫線（琥珀色） */
    state.lines.forEach(function (L) {
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 1.6; ctx.setLineDash([]);
      ctx.beginPath();
      if (L.type === 'hline') {
        ctx.moveTo(padL, y(L.p)); ctx.lineTo(W - padR, y(L.p));
      } else {
        var x1 = x(L.i1 - off), x2 = x(L.i2 - off);
        /* 依斜率向兩端延伸到圖邊 */
        var dx = x2 - x1, dy = y(L.p2) - y(L.p1);
        var t1 = dx !== 0 ? (padL - x1) / dx : 0, t2 = dx !== 0 ? (W - padR - x1) / dx : 0;
        var xa = padL, ya = y(L.p1) + dy * t1, xb = W - padR, yb = y(L.p1) + dy * t2;
        ctx.moveTo(xa, ya); ctx.lineTo(xb, yb);
      }
      ctx.stroke();
    });
    /* 錨點（趨勢線第一點） */
    if (state.anchor) {
      ctx.fillStyle = '#ffd166';
      ctx.beginPath(); ctx.arc(x(state.anchor.i - off), y(state.anchor.p), 4, 0, Math.PI * 2); ctx.fill();
    }
    /* 型態標記（僅清單上最新 10 筆）：多方在低點下方紅菱、空方在高點上方綠菱、中性灰點 */
    state.patterns.forEach(function (pt) {
      var idx = -1;
      for (var j = 0; j < cs.length; j++) { if (cs[j].time_iso === pt.date) { idx = j; break; } }
      if (idx < 0) return;
      var c = cs[idx];
      ctx.fillStyle = pt.side === '多' ? '#ff5b5b' : pt.side === '空' ? '#2fbf71' : '#8f8fc0';
      var cx = x(idx), cy = pt.side === '空' ? y(c.high) - 8 : y(c.low) + 8;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 4); ctx.lineTo(cx + 4, cy); ctx.lineTo(cx, cy + 4); ctx.lineTo(cx - 4, cy);
      ctx.closePath(); ctx.fill();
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
    for (var xi = 0; xi < cs.length; xi += Math.max(1, Math.floor(cs.length / 6))) {
      var iso = cs[xi].time_iso || '';
      ctx.fillText(state.tf === 'M' ? iso.slice(0, 7) : iso.slice(5).replace('-', '/'), x(xi), H - padB + 5);
    }

    $('annoBox').innerHTML =
      '<span>週期：<b>' + tfLabel() + '</b>（' + all.length + ' 根）</span>' +
      '<span>壓力區：<b>' + fmt(pressure, 2) + '</b>（近 60 根最高價）</span>' +
      '<span>支撐區：<b>' + fmt(support, 2) + '</b>（近 60 根最低價）</span>' +
      '<span>成交均價：<b>' + fmt(vwapN, 2) + '</b>（20 根 VWAP）</span>';
    return { pressure: pressure, support: support, vwapN: vwapN, bars: all.length };
  }

  /* ================= 副圖共用 ================= */
  function drawSub(cvId, series, opts) {
    var cv = $(cvId);
    var s = setupCanvas(cv);
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var padL = 46, padR = 8, padT = 8, padB = 18;
    var vals = [];
    series.forEach(function (sr) {
      sr.values.forEach(function (v) { if (v != null && isFinite(v)) vals.push(v); });
    });
    if (!vals.length) {
      ctx.fillStyle = '#8a8ab0'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(opts.emptyMsg || '資料不足', W / 2, H / 2);
      return;
    }
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (opts.zeroLine) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    var pad = (hi - lo) * 0.08 || 1;
    hi += pad; lo -= pad;
    var n = series[0].values.length;
    var x = function (i) { return padL + i * (W - padL - padR) / Math.max(1, n - 1); };
    var y = function (v) { return padT + (hi - v) / (hi - lo) * (H - padT - padB); };
    /* Y 刻度 */
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [hi - pad, (hi + lo) / 2, lo + pad].forEach(function (v) {
      ctx.fillText(fmt(v, opts.dp == null ? 1 : opts.dp), padL - 6, y(v));
    });
    if (opts.zeroLine) {
      ctx.strokeStyle = '#4a4a8f'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y(0)); ctx.lineTo(W - padR, y(0)); ctx.stroke();
    }
    series.forEach(function (sr) {
      line(ctx, sr.values.map(function (v, i) { return v == null ? null : [x(i), y(v)]; }), sr.color, 1.4, sr.dash || []);
    });
  }
  function subDates(all, n) {
    var seg = all.slice(-n);
    return seg.length ? [seg[0].time_iso, seg[seg.length - 1].time_iso] : ['--', '--'];
  }

  /* ================= 副圖：ATR / OBV / DMI / 乖離率 ================= */
  function renderSubs() {
    var all = tfCandles();
    var vis = all.slice(-VISIBLE);
    var atr = atrSeries(all, 14).slice(-VISIBLE);
    var obv = obvSeries(all).map(function (v) { return v / 1000; }).slice(-VISIBLE); /* 張 */
    var dmi = dmiSeries(all, 14);
    var closes = all.map(function (c) { return c.close; });
    var b5 = sma(closes, 5), b10 = sma(closes, 10), b20 = sma(closes, 20);
    function bias(maArr) {
      return all.map(function (c, i) {
        return maArr[i] == null ? null : (c.close / maArr[i] - 1) * 100;
      }).slice(-VISIBLE);
    }
    var dts = subDates(all, VISIBLE);
    var range = dts[0] + ' ~ ' + dts[1] + '（' + tfLabel() + '，最近 ' + vis.length + ' 根）';

    /* ATR(14)：Wilder 平滑 */
    drawSub('atrChart', [{ values: atr, color: '#9aa8ff' }], { dp: 1, emptyMsg: '資料不足（' + tfLabel() + ' 僅 ' + all.length + ' 根，ATR 需 15 根以上）' });
    var atrLast = atr[atr.length - 1];
    $('atrVal').textContent = atrLast == null ? '資料不足'
      : fmt(atrLast, 2) + '（' + fmt(atrLast / vis[vis.length - 1].close * 100, 2) + '%）';
    $('atrRange').textContent = range;

    /* OBV：累積量（張） */
    drawSub('obvChart', [{ values: obv, color: '#4ade80' }], { dp: 0, emptyMsg: '資料不足' });
    var obvLast = obv[obv.length - 1];
    var obv5 = obv.length > 5 ? obv[obv.length - 1] - obv[obv.length - 6] : null;
    $('obvVal').textContent = obvLast == null ? '資料不足'
      : fmt(Math.round(obvLast)) + ' 張（近 5 根變化 ' + fmtSigned(Math.round(obv5), 0) + ' 張）';
    $('obvRange').textContent = range;

    /* DMI：+DI / -DI / ADX（14） */
    drawSub('dmiChart', [
      { values: dmi.pdi.slice(-VISIBLE), color: '#ff5b5b' },
      { values: dmi.mdi.slice(-VISIBLE), color: '#2fbf71' },
      { values: dmi.adx.slice(-VISIBLE), color: '#ffd166', dash: [5, 3] }
    ], { dp: 0, emptyMsg: '資料不足（' + tfLabel() + ' 僅 ' + all.length + ' 根，DMI 需 15 根以上）' });
    var pLast = dmi.pdi[dmi.pdi.length - 1], mLast = dmi.mdi[dmi.mdi.length - 1], aLast = dmi.adx[dmi.adx.length - 1];
    $('dmiVal').textContent = pLast == null ? '資料不足'
      : '+DI ' + fmt(pLast, 2) + '／-DI ' + fmt(mLast, 2) + '／ADX ' + fmt(aLast, 2) +
        (pLast > mLast ? '（+DI 在上，偏多）' : '（-DI 在上，偏空）');
    $('dmiRange').textContent = range;

    /* 乖離率：(收盤－MA)/MA ×100% */
    drawSub('biasChart', [
      { values: bias(b5), color: '#b388ff' },
      { values: bias(b10), color: '#4ade80' },
      { values: bias(b20), color: '#fb923c' }
    ], { dp: 1, zeroLine: true, emptyMsg: '資料不足' });
    var bl5 = bias(b5), bl10 = bias(b10), bl20 = bias(b20);
    function bl(v) { var x = v[v.length - 1]; return x == null ? '--' : fmtSigned(x, 2) + '%'; }
    $('biasVal').textContent = '乖離 5 日 ' + bl(bl5) + '／10 日 ' + bl(bl10) + '／20 日 ' + bl(bl20);
    $('biasRange').textContent = range;
  }

  /* ================= 型態辨識面板 ================= */
  function renderPatterns() {
    var all = tfCandles();
    var scan = all.slice(-PAT_N);
    var found = detectPatterns(scan);
    found.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    state.patterns = found.slice(0, PAT_SHOW);
    var box = $('patternList');
    var sideCls = { '多': 'pat-bull', '空': 'pat-bear', '中': 'pat-mid' };
    if (!state.patterns.length) {
      box.innerHTML = '<div class="pat-empty">最近 ' + scan.length + ' 根（' + tfLabel() + '）未出現符合規則的型態。</div>';
    } else {
      box.innerHTML = state.patterns.map(function (p) {
        return '<div class="pat-row"><span class="pat-date">' + p.date + '</span>' +
          '<span class="pat-badge ' + sideCls[p.side] + '">' + p.side + '</span>' +
          '<span class="pat-name">' + p.name + '</span>' +
          '<span class="pat-note">' + p.note + '</span></div>';
      }).join('');
    }
    $('patternCount').textContent = '最近 ' + scan.length + ' 根（' + tfLabel() + '）共 ' + found.length +
      ' 次符合規則，顯示最新 ' + state.patterns.length + ' 筆；圖上菱形標記即為這 ' + state.patterns.length + ' 筆。';
  }

  /* ================= 總渲染 ================= */
  function renderAll() {
    renderKpis(state.data);
    renderKChart();
    renderSubs();
    renderPatterns();
  }

  /* ================= 工具列 ================= */
  function updateTfUI() {
    ['D', 'W', 'M'].forEach(function (t) {
      $('tf' + t).classList.toggle('on', state.tf === t);
    });
    $('tfNote').textContent = tfLabel() + '：' +
      (state.tf === 'D' ? '原始日K，260 根' :
       state.tf === 'W' ? '由日K聚合（週一為週首），每週 O/H/L/C 與加總量' :
       '由日K聚合，每月 O/H/L/C 與加總量');
  }
  function updateOverlayUI() {
    ['ma5', 'ma10', 'ma20', 'ma60', 'bb'].forEach(function (k) {
      var id = k === 'bb' ? 'ovBB' : 'ov' + k.toUpperCase();
      $(id).classList.toggle('on', !!state.overlays[k]);
    });
  }
  function updateDrawUI() {
    $('drawTrend').classList.toggle('on', state.drawMode === 'trend');
    $('drawHline').classList.toggle('on', state.drawMode === 'hline');
    var hint = '畫線僅本頁有效，不存檔；切換週期或重新載入會清除。';
    if (state.drawMode === 'trend') hint = '趨勢線：點第一點，再點第二點，兩點連線自動延伸。';
    else if (state.drawMode === 'hline') hint = '水平線：點圖上任一價位，即畫一條水平線。';
    if (state.anchor) hint = '已選第一點 ' + fmt(state.anchor.p, 2) + '，再點第二點完成趨勢線（按 Esc 取消）。';
    $('drawHint').textContent = hint + ' 已畫 ' + state.lines.length + ' 條線。';
  }
  function setTf(t) {
    if (state.tf === t || !state.data) return;
    state.tf = t;
    state.lines = [];
    state.anchor = null;
    state.drawMode = null;
    updateTfUI(); updateDrawUI();
    renderAll();
    toast('已切換為' + tfLabel() + '（畫線已清除）');
  }
  function setOverlay(k) {
    state.overlays[k] = !state.overlays[k];
    updateOverlayUI();
    if (state.data) renderKChart();
  }
  function setDrawMode(m) {
    state.drawMode = state.drawMode === m ? null : m;
    state.anchor = null;
    updateDrawUI();
    if (state.data) renderKChart();
  }

  /* 畫線：把點擊換算回（根序、價位） */
  function canvasHit(e) {
    var g = state.geom;
    if (!g) return null;
    var rect = $('kChart').getBoundingClientRect();
    var cx = e.clientX - rect.left, cy = e.clientY - rect.top;
    if (cy < g.padT || cy > g.padT + g.priceH) return null; /* 只在價格區畫線 */
    var step = (g.W - g.padL - g.padR) / g.n;
    var i = clamp(Math.round((cx - g.padL) / step - 0.5), 0, g.n - 1);
    var p = g.hi - (cy - g.padT) / g.priceH * (g.hi - g.lo);
    return { i: g.off + i, p: p };
  }
  $('kChart').addEventListener('click', function (e) {
    if (!state.drawMode || !state.data) return;
    var hit = canvasHit(e);
    if (!hit) { toast('請點在價格區內'); return; }
    if (state.drawMode === 'hline') {
      state.lines.push({ type: 'hline', p: hit.p });
      updateDrawUI();
      renderKChart();
      return;
    }
    if (!state.anchor) {
      state.anchor = hit;
      updateDrawUI();
      renderKChart();
      return;
    }
    if (hit.i === state.anchor.i) { toast('兩點需在不同根上'); return; }
    state.lines.push({ type: 'trend', i1: state.anchor.i, p1: state.anchor.p, i2: hit.i, p2: hit.p });
    state.anchor = null;
    updateDrawUI();
    renderKChart();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.anchor) {
      state.anchor = null;
      updateDrawUI();
      if (state.data) renderKChart();
    }
  });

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
  ['D', 'W', 'M'].forEach(function (t) {
    $('tf' + t).addEventListener('click', function () { setTf(t); });
  });
  $('ovMA5').addEventListener('click', function () { setOverlay('ma5'); });
  $('ovMA10').addEventListener('click', function () { setOverlay('ma10'); });
  $('ovMA20').addEventListener('click', function () { setOverlay('ma20'); });
  $('ovMA60').addEventListener('click', function () { setOverlay('ma60'); });
  $('ovBB').addEventListener('click', function () { setOverlay('bb'); });
  $('drawTrend').addEventListener('click', function () { setDrawMode('trend'); });
  $('drawHline').addEventListener('click', function () { setDrawMode('hline'); });
  $('drawClear').addEventListener('click', function () {
    state.lines = []; state.anchor = null; state.drawMode = null;
    updateDrawUI();
    if (state.data) renderKChart();
  });
  $('sideNav').addEventListener('click', function (e) {
    var btn = e.target.closest('.db-nav-item');
    if (!btn) return;
    if (btn.dataset.sec === 'overview') { location.href = '/stock-dashboard'; return; }
    if (btn.dataset.sec === 'momentum') { location.href = '/stock-dashboard/momentum'; return; }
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
  updateTfUI(); updateOverlayUI(); updateDrawUI();
  loadStocksList().finally(function () { loadStock(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
