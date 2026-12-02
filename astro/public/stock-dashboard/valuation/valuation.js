/* 台股 AI 儀表板 v1（財報估值，面板 34–35）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：
 *   34 三率：/api/financial/<代號>（季營收／毛利／營業利益／淨利），三率由本機重算。
 *   35 目標價試算：TTM EPS（最近 4 季 EPS 加總，/api/financial）× 目標本益比；
 *      預設目標本益比＝歷史季 PE 中位數（與基本面 25 河流圖同一季 PE 序列，季底價取
 *      /api/stock/<代號>?days=500）；後端合理價區間＝TTM EPS × 12～20 倍（/api/financial
 *      的 fair_low／fair_high 同口徑，見校準）。
 *   ROE 無股東權益資料，顯示資料不足（見 REPORT.md）。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0（stock）；
 * 不讀 valuation.pe_ratio（後端已修為 TTM，見 REPORT.md），本頁的 PE 一律由季 EPS＋
 * 季底價／最新收盤本機重算，不依賴後端 valuation 欄位；不編數字。
 * 公式與校準見 REPORT.md（財報估值一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 500;        /* 需 2 年價才能算季底 PE 河流（中位數預設值） */

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    code: startCode, name: null, stock: null, fin: null,
    list: null, loading: false,
    tpPe: null, tpEps: null, medPe: null, ttmEps: null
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

  /* ================= 資料抓取（兩路並行，各自失敗不阻斷其餘） ================= */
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
        d.stocks.forEach(function (s) { if (s.code) map[s.code] = s.name || s.code; });
        state.list = map;
      })
      .catch(function () { /* 清單失敗不阻斷：只顯示代號 */ });
  }
  function loadAll(code) {
    if (state.loading) return Promise.reject(new Error('loading'));
    state.loading = true;
    $('analyzeBtn').disabled = true;
    setStatus('載入 ' + code + ' 財報估值資料…');
    var stockP = fetchJSON(apiBase + '/api/stock/' + encodeURIComponent(code) + '?days=' + DAYS + '&_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true) throw new Error('日K 後端回應異常');
        if (d.code !== code) throw new Error('日K 回應代號不符（' + String(d.code) + '）');
        if (!d.count || !d.candles || !d.candles.length || !d.latest) throw new Error('此股票尚無 K 線資料');
        return d;
      });
    var finP = fetchJSON(apiBase + '/api/financial/' + encodeURIComponent(code) + '?_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true || !d.periods || !d.periods.length) throw new Error('無季度財報資料');
        return d;
      });
    return Promise.allSettled([stockP, finP]).then(function (rs) {
      var errs = [];
      state.code = code;
      if (rs[0].status === 'fulfilled') { state.stock = rs[0].value; state.name = (state.list && state.list[code]) || rs[0].value.latest.name || code; }
      else { state.stock = null; errs.push('日K：' + rs[0].reason.message); }
      if (rs[1].status === 'fulfilled') state.fin = rs[1].value; else { state.fin = null; errs.push('財報：' + rs[1].reason.message); }
      if (!state.stock) throw new Error(errs.join('；') || '載入失敗');
      resetCalc();
      renderAll();
      var range = '資料時間 ' + state.stock.candles[0].time_iso + ' ~ ' + state.stock.latest.time_iso + '，共 ' + state.stock.count + ' 個交易日';
      setStatus(range + (errs.length ? '；' + errs.join('；') : '；兩路資料皆已載入'));
    }).catch(function (e) {
      setStatus('載入失敗：' + (e && e.name === 'AbortError' ? '後端逾時，請重試' : e.message), true);
      throw e;
    }).finally(function () {
      state.loading = false;
      $('analyzeBtn').disabled = false;
    });
  }

  /* ================= KPI（與總覽／K線／星鏈／基本面同口徑，日K） ================= */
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
    $('tickerName').textContent = state.name || '';
  }

  /* ================= 34 三率 ================= */
  function marginRows() {
    /* 回傳依季度升序的三率列（%）。營收缺失／為 0 時該季三率皆 null（留空，不編造）。 */
    if (!state.fin || !state.fin.periods || !state.fin.periods.length) return [];
    return state.fin.periods.slice().sort(function (a, b) {
      return String(a.period) < String(b.period) ? -1 : 1;
    }).map(function (p) {
      var rev = Number(p.revenue) || 0;
      if (!rev) return { period: p.period, gross: null, op: null, net: null, eps: Number(p.eps) || null };
      return {
        period: p.period,
        gross: (Number(p.gross_profit) || 0) / rev * 100,
        op: (Number(p.operating_income) || 0) / rev * 100,
        net: (Number(p.net_income) || 0) / rev * 100,
        eps: Number(p.eps) || null
      };
    });
  }
  function avg(vals) {
    var v = vals.filter(function (x) { return x != null && isFinite(x); });
    return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null;
  }
  function renderMargins() {
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    var rows = marginRows();
    var cv = $('mgChart');
    var s = setupCanvas(cv);
    var tb = $('mgTableBody');
    if (!rows.length) {
      ['mgGross', 'mgOp', 'mgNet', 'mgGrossChg', 'mgOpChg', 'mgNetChg'].forEach(function (id) { $(id).textContent = '--'; });
      $('mgNote').textContent = '三率資料不足（/api/financial 無季度財報資料）。';
      tb.innerHTML = '<tr><td colspan="5" class="peer-empty">資料不足</td></tr>';
      if (s) { s.ctx.fillStyle = '#8a8ab0'; s.ctx.font = '13px sans-serif'; s.ctx.textAlign = 'center'; s.ctx.fillText('資料不足', s.w / 2, s.h / 2); }
      return;
    }
    var valid = rows.filter(function (r) { return r.gross != null; });
    var last = valid[valid.length - 1];
    var prev = valid.length >= 2 ? valid[valid.length - 2] : null;
    var chg = function (key) {
      if (!prev || last[key] == null || prev[key] == null) return null;
      return last[key] - prev[key];
    };
    var gChg = chg('gross'), oChg = chg('op'), nChg = chg('net');
    set('mgGross', last.gross == null ? '--' : fmt(last.gross, 2) + '%（' + last.period + '）', '');
    set('mgOp', last.op == null ? '--' : fmt(last.op, 2) + '%（' + last.period + '）', '');
    set('mgNet', last.net == null ? '--' : fmt(last.net, 2) + '%（' + last.period + '）', '');
    set('mgGrossChg', gChg == null ? '--' : fmtSigned(gChg, 2) + 'pp', gChg > 0 ? 'up' : gChg < 0 ? 'down' : '');
    set('mgOpChg', oChg == null ? '--' : fmtSigned(oChg, 2) + 'pp', oChg > 0 ? 'up' : oChg < 0 ? 'down' : '');
    set('mgNetChg', nChg == null ? '--' : fmtSigned(nChg, 2) + 'pp', nChg > 0 ? 'up' : nChg < 0 ? 'down' : '');
    /* 表格：最新一季在最上方 */
    tb.innerHTML = rows.slice().reverse().map(function (r) {
      var cell = function (v) { return v == null ? '--' : fmt(v, 2) + '%'; };
      return '<tr><td>' + r.period + '</td><td>' + cell(r.gross) + '</td><td>' + cell(r.op) + '</td><td>' + cell(r.net) + '</td><td>' + (r.eps == null ? '--' : fmt(r.eps, 2)) + '</td></tr>';
    }).join('');
    var aG = avg(rows.map(function (r) { return r.gross; }));
    var aO = avg(rows.map(function (r) { return r.op; }));
    var aN = avg(rows.map(function (r) { return r.net; }));
    $('mgNote').textContent = '最新一季（' + last.period + '）毛利率 ' + fmt(last.gross, 2) + '%、營益率 ' +
      fmt(last.op, 2) + '%、淨利率 ' + fmt(last.net, 2) + '%；較上季 ' +
      (gChg == null ? '--' : fmtSigned(gChg, 2) + 'pp') + '／' + (oChg == null ? '--' : fmtSigned(oChg, 2) + 'pp') +
      '／' + (nChg == null ? '--' : fmtSigned(nChg, 2) + 'pp') + '。近 ' + valid.length + ' 季平均毛利率 ' +
      fmt(aG, 2) + '%、營益率 ' + fmt(aO, 2) + '%、淨利率 ' + fmt(aN, 2) + '%；區間毛利率 ' +
      fmt(Math.min.apply(null, rows.map(function (r) { return r.gross; }).filter(function (v) { return v != null; })), 2) + '～' +
      fmt(Math.max.apply(null, rows.map(function (r) { return r.gross; }).filter(function (v) { return v != null; })), 2) + '%、淨利率 ' +
      fmt(Math.min.apply(null, rows.map(function (r) { return r.net; }).filter(function (v) { return v != null; })), 2) + '～' +
      fmt(Math.max.apply(null, rows.map(function (r) { return r.net; }).filter(function (v) { return v != null; })), 2) + '%。';
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var padL = 52, padR = 34, padT = 14, padB = 28; /* padR 34：最右季標籤置中會向右伸約 23px，16 會被右緣切掉「3」 */
    var all = [];
    rows.forEach(function (r) { ['gross', 'op', 'net'].forEach(function (k) { if (r[k] != null) all.push(r[k]); }); });
    if (!all.length) return;
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    if (hi - lo < 5) { hi += 2.5; lo -= 2.5; }
    var n = rows.length;
    var X = function (i) { return padL + (n === 1 ? (W - padL - padR) / 2 : i / (n - 1) * (W - padL - padR)); };
    var Y = function (v) { return padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB); };
    ctx.strokeStyle = '#2b2b55'; ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [lo, (lo + hi) / 2, hi].forEach(function (v) {
      var y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(fmt(v, 0) + '%', padL - 6, y);
    });
    var series = [
      { key: 'gross', color: '#9aa8ff' },
      { key: 'op', color: '#ffd166' },
      { key: 'net', color: '#2fbf71' }
    ];
    series.forEach(function (sr) {
      ctx.strokeStyle = sr.color; ctx.lineWidth = 2; ctx.beginPath();
      var started = false;
      rows.forEach(function (r, i) {
        if (r[sr.key] == null) { started = false; return; }
        var x = X(i), y = Y(r[sr.key]);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.fillStyle = sr.color;
      rows.forEach(function (r, i) {
        if (r[sr.key] == null) return;
        ctx.beginPath(); ctx.arc(X(i), Y(r[sr.key]), 3.5, 0, Math.PI * 2); ctx.fill();
      });
    });
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    rows.forEach(function (r, i) { ctx.fillText(r.period, X(i), H - padB + 14); });
  }

  /* ================= 35 目標價試算 ================= */
  function quarterEnd(y, q) {
    return q === 1 ? y + '-03-31' : q === 2 ? y + '-06-30' : q === 3 ? y + '-09-30' : y + '-12-31';
  }
  function peRiver() {
    /* 與基本面 25 同一季 PE 序列：每季 PE＝季底收盤價 ÷ 當季 TTM EPS。
     * 回傳 { points, current, ttmEps, median, percentile, samples }。 */
    if (!state.fin || !state.fin.periods || !state.stock || !state.stock.candles) return null;
    var epsBy = {};
    state.fin.periods.forEach(function (p) { epsBy[p.period] = Number(p.eps) || 0; });
    var order = Object.keys(epsBy).sort();
    var candles = state.stock.candles;
    function priceAt(qeDate) {
      var best = null;
      for (var i = 0; i < candles.length; i++) {
        if (candles[i].time_iso <= qeDate) best = candles[i];
        else break;
      }
      return best ? best.close : null;
    }
    var points = [];
    order.forEach(function (p, idx) {
      if (idx < 3) return;
      var y = +p.slice(0, 4), q = +p.slice(-1);
      var ttm = 0;
      for (var j = idx - 3; j <= idx; j++) ttm += epsBy[order[j]] || 0;
      if (ttm <= 0) return;
      var price = priceAt(quarterEnd(y, q));
      if (price == null) return;
      points.push({ period: p, pe: price / ttm, price: price, ttmEps: ttm });
    });
    var latest = state.stock.latest;
    var ttmNow = 0;
    for (var k = Math.max(0, order.length - 4); k < order.length; k++) ttmNow += epsBy[order[k]] || 0;
    var current = ttmNow > 0 && latest ? latest.close / ttmNow : null;
    var pct = null;
    if (current != null && points.length) {
      var le = points.filter(function (pt) { return pt.pe <= current; }).length;
      pct = le / points.length * 100;
    }
    var sorted = points.map(function (p) { return p.pe; }).sort(function (a, b) { return a - b; });
    var median = null;
    if (sorted.length) {
      var mid = Math.floor(sorted.length / 2);
      median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    return { points: points, current: current, ttmEps: ttmNow > 0 ? ttmNow : null, median: median, percentile: pct, samples: points.length };
  }
  function resetCalc() {
    var river = peRiver();
    state.ttmEps = river ? river.ttmEps : null;
    state.medPe = river ? river.median : null;
    state.tpPe = state.medPe;
    state.tpEps = state.ttmEps;
    var peIn = $('tpPeInput'), epsIn = $('tpEpsInput');
    peIn.value = state.tpPe == null ? '' : state.tpPe.toFixed(2);
    epsIn.value = state.tpEps == null ? '' : state.tpEps.toFixed(2);
  }
  function renderTarget() {
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    var river = peRiver();
    var close = state.stock && state.stock.latest ? state.stock.latest.close : null;
    var tb = $('tpTableBody');
    if (!river || river.ttmEps == null || close == null) {
      ['tpEps', 'tpPrice', 'tpPe', 'tpTarget', 'tpUpside', 'tpMedPe'].forEach(function (id) { $(id).textContent = '--'; });
      $('tpNote').textContent = '目標價試算資料不足（季 EPS 或最新收盤不足）。';
      $('tpCalcHint').textContent = '';
      tb.innerHTML = '<tr><td colspan="3" class="peer-empty">資料不足</td></tr>';
      return;
    }
    var pe = state.tpPe, eps = state.tpEps;
    if (pe == null || !(pe > 0)) pe = river.median;
    if (eps == null || !(eps > 0)) eps = river.ttmEps;
    var target = eps * pe;
    var upside = close ? (target / close - 1) * 100 : null;
    set('tpEps', fmt(river.ttmEps, 2) + ' 元', '');
    set('tpPrice', fmt(close, 2), '');
    set('tpPe', fmt(river.current, 2) + ' 倍', '');
    set('tpTarget', fmt(target, 2), upside == null ? '' : upside > 0 ? 'up' : upside < 0 ? 'down' : '');
    set('tpUpside', upside == null ? '--' : fmtSigned(upside, 2) + '%', upside == null ? '' : upside > 0 ? 'up' : upside < 0 ? 'down' : '');
    set('tpMedPe', river.median == null ? '--' : fmt(river.median, 2) + ' 倍（' + river.samples + ' 季）', '');
    $('tpCalcHint').textContent = '預設目標本益比＝歷史季 PE 中位數（' + fmt(river.median, 2) + ' 倍，' + river.samples + ' 季樣本）；可自行調整。';
    var levels = [15, 20, 25, 30];
    var nearest = null, nearestDiff = Infinity;
    levels.forEach(function (lv) { var d = Math.abs(lv - pe); if (d < nearestDiff) { nearestDiff = d; nearest = lv; } });
    tb.innerHTML = levels.map(function (lv) {
      var tp = river.ttmEps * lv;
      var up = close ? (tp / close - 1) * 100 : null;
      return '<tr' + (lv === nearest ? ' class="val-sel"' : '') + '><td>' + lv + ' 倍</td><td>' + fmt(tp, 2) + '</td><td>' + (up == null ? '--' : fmtSigned(up, 2) + '%') + '</td></tr>';
    }).join('');
    var fairLo = river.ttmEps * 12, fairHi = river.ttmEps * 20;
    var adjusted = (pe !== river.median || eps !== river.ttmEps);
    $('tpNote').textContent = '以' + (adjusted ? '自行調整的' : '預設的') + '目標本益比 ' + fmt(pe, 2) + ' 倍 × TTM EPS ' +
      fmt(eps, 2) + ' 元，目標價 ' + fmt(target, 2) + ' 元，較目前股價 ' + fmt(close, 2) + ' 元潛在' +
      (upside == null ? '--' : (upside >= 0 ? '上漲 ' : '下跌 ') + fmt(Math.abs(upside), 2) + '%') + '。' +
      '預設本益比為歷史季 PE 中位數 ' + fmt(river.median, 2) + ' 倍（與基本面 25 河流圖同一序列，樣本 ' +
      river.samples + ' 季）；目前 PE ' + fmt(river.current, 2) + ' 倍在歷史中排百分位約 ' +
      (river.percentile == null ? '--' : fmt(Math.round(river.percentile), 0) + '%') + '。' +
      '後端合理價區間（TTM EPS × 12～20 倍）：' + fmt(fairLo, 0) + '～' + fmt(fairHi, 0) + ' 元，與 /api/financial 的 fair_low／fair_high 同口徑。' +
      '本試算只做算術，不構成投資建議；中位數 PE 只是歷史參考，不代表未來估值。';
  }

  function renderAll() {
    if (state.stock) renderKpis(state.stock);
    renderMargins();
    renderTarget();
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
    loadAll(code).catch(function () { /* 錯誤已顯示在狀態列 */ });
  }
  $('analyzeBtn').addEventListener('click', analyze);
  $('tickerInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') analyze();
  });
  $('tpPeInput').addEventListener('input', function () {
    var v = parseFloat($('tpPeInput').value);
    state.tpPe = (isFinite(v) && v > 0) ? v : state.medPe;
    renderTarget();
  });
  $('tpEpsInput').addEventListener('input', function () {
    var v = parseFloat($('tpEpsInput').value);
    state.tpEps = (isFinite(v) && v > 0) ? v : state.ttmEps;
    renderTarget();
  });
  $('tpReset').addEventListener('click', function () {
    resetCalc();
    renderTarget();
    toast('已重設為預設值（中位數 PE × TTM EPS）');
  });
  $('sideNav').addEventListener('click', function (e) {
    var btn = e.target.closest('.db-nav-item');
    if (!btn) return;
    if (btn.dataset.sec === 'overview') { location.href = '/stock-dashboard'; return; }
    if (btn.dataset.sec === 'momentum') { location.href = '/stock-dashboard/momentum'; return; }
    if (btn.dataset.sec === 'kline') { location.href = '/stock-dashboard/kline'; return; }
    if (btn.dataset.sec === 'sector') { location.href = '/stock-dashboard/sector'; return; }
    if (btn.dataset.sec === 'fundamental') { location.href = '/stock-dashboard/fundamental'; return; }
    if (btn.dataset.sec === 'news') { location.href = '/stock-dashboard/news'; return; }
    if (btn.dataset.sec === 'others') { location.href = '/stock-dashboard/others'; return; }
    if (btn.disabled) { toast('「' + btn.textContent.replace('開發中', '').trim() + '」開發中，v1 共有總覽、主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒與其他 8 個區段'); return; }
    document.querySelectorAll('.db-nav-item').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
  });
  window.addEventListener('resize', function () {
    if (state.stock || state.fin) renderAll();
  });

  /* ================= 啟動 ================= */
  $('tickerInput').value = startCode;
  loadStocksList().finally(function () { loadAll(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
