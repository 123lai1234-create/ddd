/* 台股 AI 儀表板 v1（基本面，面板 24–27）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：
 *   24 月營收：/api/revenue?code=<代號>（MOPS 月營收，千元；最新 15 個月）。
 *   25 PE/PB 河流圖：本益比由 /api/financial/<代號>（季 EPS）＋ /api/stock/<代號>?days=500
 *      （季底收盤價）本機算出；淨值比無每股淨值資料，顯示資料不足。
 *   26 殖利率：無個股股利端點（/api/exdiv/* 在 Vercel 是平台 404），顯示資料不足。
 *   27 外資持股：比重無累計持股總量，顯示資料不足；外資買賣超動向用 /api/institutional/<代號>。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0（stock）；
 * 不讀 valuation.pe_ratio（單季 EPS 口徑，非 TTM；後端已修為 TTM，見 REPORT.md），
 * 本頁的 PE 一律由季 EPS＋季底價本機重算，不依賴後端 valuation 欄位；不編數字。
 * 公式與校準見 REPORT.md（基本面一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 500;        /* 需 2 年價才能算季底 PE 河流 */

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    code: startCode, name: null, stock: null, fin: null, rev: null, insti: null,
    list: null, loading: false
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

  /* ================= 資料抓取（四路並行，各自失敗不阻斷其餘） ================= */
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
    setStatus('載入 ' + code + ' 基本面資料…');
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
    var revP = fetchJSON(apiBase + '/api/revenue?code=' + encodeURIComponent(code) + '&_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true || !d.items || !d.items.length) throw new Error('無月營收資料');
        return d;
      });
    var instiP = fetchJSON(apiBase + '/api/institutional/' + encodeURIComponent(code) + '?_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true || !d.foreign || !d.foreign.length) throw new Error('無法人資料');
        return d;
      });
    return Promise.allSettled([stockP, finP, revP, instiP]).then(function (rs) {
      var errs = [];
      state.code = code;
      if (rs[0].status === 'fulfilled') { state.stock = rs[0].value; state.name = (state.list && state.list[code]) || rs[0].value.latest.name || code; }
      else { state.stock = null; errs.push('日K：' + rs[0].reason.message); }
      if (rs[1].status === 'fulfilled') state.fin = rs[1].value; else { state.fin = null; errs.push('財報：' + rs[1].reason.message); }
      if (rs[2].status === 'fulfilled') state.rev = rs[2].value; else { state.rev = null; errs.push('月營收：' + rs[2].reason.message); }
      if (rs[3].status === 'fulfilled') state.insti = rs[3].value; else { state.insti = null; errs.push('法人：' + rs[3].reason.message); }
      if (!state.stock) throw new Error(errs.join('；') || '載入失敗');
      renderAll();
      var range = '資料時間 ' + state.stock.candles[0].time_iso + ' ~ ' + state.stock.latest.time_iso + '，共 ' + state.stock.count + ' 個交易日';
      setStatus(range + (errs.length ? '；' + errs.join('；') : '；四路資料皆已載入'));
    }).catch(function (e) {
      setStatus('載入失敗：' + (e && e.name === 'AbortError' ? '後端逾時，請重試' : e.message), true);
      throw e;
    }).finally(function () {
      state.loading = false;
      $('analyzeBtn').disabled = false;
    });
  }

  /* ================= KPI（與總覽／K線／星鏈同口徑，日K） ================= */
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

  /* ================= 24 月營收 ================= */
  function revMonths() {
    /* 回傳依年月排序的月營收列（千元→億），缺月以 null 補（不斷線、留空）。 */
    if (!state.rev || !state.rev.items || !state.rev.items.length) return [];
    var byYm = {};
    state.rev.items.forEach(function (it) {
      var m = /^(\d{4})\/(\d{1,2})$/.exec(String(it.year_month || ''));
      if (!m) return;
      byYm[it.year_month] = {
        ym: it.year_month, y: +m[1], mo: +m[2],
        revYi: Number(it.revenue_current) / 100000,
        mom: Number(it.mom_pct), yoy: Number(it.yoy_pct),
        ytd: Number(it.ytd_revenue) / 100000, ytdYoy: Number(it.ytd_yoy_pct)
      };
    });
    var keys = Object.keys(byYm);
    if (!keys.length) return [];
    var parse = function (ym) { var p = ym.split('/'); return +p[0] * 12 + (+p[1] - 1); };
    var lo = Math.min.apply(null, keys.map(parse)), hi = Math.max.apply(null, keys.map(parse));
    var out = [];
    for (var t = lo; t <= hi; t++) {
      var y = Math.floor(t / 12), mo = t % 12 + 1;
      var ym = y + '/' + mo;
      out.push(byYm[ym] || { ym: ym, y: y, mo: mo, revYi: null, mom: null, yoy: null, ytd: null, ytdYoy: null });
    }
    return out;
  }
  function renderRevenue() {
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    var rows = revMonths();
    var cv = $('revChart');
    var s = setupCanvas(cv);
    if (!rows.length) {
      ['revLatest', 'revMom', 'revYoy', 'revYtd', 'revYtdYoy', 'revMonths'].forEach(function (id) { $(id).textContent = '--'; });
      $('revNote').textContent = '月營收資料不足（/api/revenue 無資料）。';
      if (s) { s.ctx.fillStyle = '#8a8ab0'; s.ctx.font = '13px sans-serif'; s.ctx.textAlign = 'center'; s.ctx.fillText('資料不足', s.w / 2, s.h / 2); }
      return;
    }
    var valid = rows.filter(function (r) { return r.revYi != null && isFinite(r.revYi); });
    var last = valid[valid.length - 1];
    set('revLatest', fmt(last.revYi, 2) + ' 億（' + last.ym + '）', '');
    set('revMom', last.mom == null ? '--' : fmtSigned(last.mom, 2) + '%', last.mom > 0 ? 'up' : last.mom < 0 ? 'down' : '');
    set('revYoy', last.yoy == null ? '--' : fmtSigned(last.yoy, 2) + '%', last.yoy > 0 ? 'up' : last.yoy < 0 ? 'down' : '');
    set('revYtd', last.ytd == null ? '--' : fmt(last.ytd, 2) + ' 億', '');
    set('revYtdYoy', last.ytdYoy == null ? '--' : fmtSigned(last.ytdYoy, 2) + '%', last.ytdYoy > 0 ? 'up' : last.ytdYoy < 0 ? 'down' : '');
    set('revMonths', rows[0].ym + ' ~ ' + rows[rows.length - 1].ym + '（' + valid.length + ' 個月）', '');
    var missing = rows.filter(function (r) { return r.revYi == null; }).map(function (r) { return r.ym; });
    $('revNote').textContent = '最新 ' + last.ym + ' 營收 ' + fmt(last.revYi, 2) + ' 億，月增 ' +
      fmtSigned(last.mom, 2) + '%、年增 ' + fmtSigned(last.yoy, 2) + '%；今年累計 ' + fmt(last.ytd, 2) +
      ' 億（年增 ' + fmtSigned(last.ytdYoy, 2) + '%）。' +
      (missing.length ? ' 缺月：' + missing.join('、') + '（資料庫無該月，圖上留空）。' : '') +
      ' 資料以 MOPS 月營收為準，最新月份以資料庫為準。';
    /* 圖：長條＝月營收（億，左軸）、折線＝年增率 %（右軸）。缺月留空、不連線。 */
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var padL = 58, padR = 52, padT = 14, padB = 28;
    var maxRev = Math.max.apply(null, valid.map(function (r) { return r.revYi; })) || 1;
    var yoyVals = valid.map(function (r) { return r.yoy; }).filter(function (v) { return v != null && isFinite(v); });
    var yMin = Math.min.apply(null, yoyVals.concat([0])), yMax = Math.max.apply(null, yoyVals.concat([0]));
    if (yMax - yMin < 10) { yMax += 5; yMin -= 5; }
    var n = rows.length;
    var bw = (W - padL - padR) / n;
    var X = function (i) { return padL + i * bw + bw / 2; };
    var YR = function (v) { return padT + (1 - v / (maxRev * 1.1)) * (H - padT - padB); };
    var YY = function (v) { return padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB); };
    ctx.strokeStyle = '#2b2b55'; ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [0, 0.5, 1].forEach(function (f) {
      var v = maxRev * 1.1 * f, y = YR(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(fmt(v, 0) + '億', padL - 6, y);
    });
    ctx.textAlign = 'left';
    [yMin, (yMin + yMax) / 2, yMax].forEach(function (v) {
      ctx.fillText(fmtSigned(v, 0) + '%', W - padR + 6, YY(v));
    });
    rows.forEach(function (r, i) {
      if (r.revYi == null) return;
      var x = X(i), y = YR(r.revYi);
      ctx.fillStyle = '#9aa8ff';
      ctx.fillRect(x - Math.max(2, bw * 0.32), y, Math.max(4, bw * 0.64), (H - padB) - y);
    });
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2; ctx.beginPath();
    var started = false;
    rows.forEach(function (r, i) {
      if (r.yoy == null || !isFinite(r.yoy)) { started = false; return; }
      var x = X(i), y = YY(r.yoy);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    rows.forEach(function (r, i) {
      if (r.yoy == null || !isFinite(r.yoy)) return;
      ctx.beginPath(); ctx.arc(X(i), YY(r.yoy), 2.5, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    rows.forEach(function (r, i) {
      if (i % Math.ceil(n / 8) !== 0 && i !== n - 1) return;
      ctx.fillText(r.ym, X(i), H - padB + 14);
    });
    ctx.fillStyle = '#bdbdf0'; ctx.textAlign = 'left';
    ctx.fillText('長條：月營收（億，左軸）', padL, padT - 2 > 10 ? padT - 2 : padT + 2);
    ctx.fillStyle = '#ffd166';
    ctx.fillText('折線：年增率 %（右軸）', padL + 150, padT - 2 > 10 ? padT - 2 : padT + 2);
  }

  /* ================= 25 PE/PB 河流圖 ================= */
  function quarterEnd(y, q) {
    /* 季底日：Q1 03-31、Q2 06-30、Q3 09-30、Q4 12-31 */
    return q === 1 ? y + '-03-31' : q === 2 ? y + '-06-30' : q === 3 ? y + '-09-30' : y + '-12-31';
  }
  function peRiver() {
    /* 回傳 { points: [{period, pe, price, ttmEps}], current, percentile, samples }。
     * 每季 PE＝季底收盤價 ÷ 當季 TTM EPS（該季＋前 3 季 EPS 加總）。
     * 季底價＝季底日當日或之前最近一根日K 收盤價。 */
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
    return { points: points, current: current, ttmEps: ttmNow > 0 ? ttmNow : null, percentile: pct, samples: points.length };
  }
  function renderPeRiver() {
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    var river = peRiver();
    var cv = $('peChart');
    var s = setupCanvas(cv);
    if (!river || !river.points.length || river.current == null) {
      set('peNow', '--', ''); set('pePct', '--', ''); set('epsTtm', '--', '');
      set('pbNow', '資料不足', ''); set('pbPct', '--', ''); set('peSamples', '--', '');
      $('peNote').textContent = 'PE 河流資料不足（季 EPS 或季底價不足 4 季）。';
      if (s) { s.ctx.fillStyle = '#8a8ab0'; s.ctx.font = '13px sans-serif'; s.ctx.textAlign = 'center'; s.ctx.fillText('資料不足', s.w / 2, s.h / 2); }
      return;
    }
    set('peNow', fmt(river.current, 2) + ' 倍', '');
    set('pePct', river.percentile == null ? '--' : fmt(Math.round(river.percentile), 0) + '%', '');
    set('epsTtm', river.ttmEps == null ? '--' : fmt(river.ttmEps, 2), '');
    set('pbNow', '資料不足', '');
    set('pbPct', '--', '');
    set('peSamples', river.points.length + ' 季（' + river.points[0].period + ' ~ ' + river.points[river.points.length - 1].period + '）', '');
    var pes = river.points.map(function (p) { return p.pe; });
    var lo = Math.min.apply(null, pes.concat([river.current])), hi = Math.max.apply(null, pes.concat([river.current]));
    if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }
    $('peNote').textContent = '目前本益比（TTM）' + fmt(river.current, 2) + ' 倍，TTM EPS ' + fmt(river.ttmEps, 2) +
      '，在近 ' + river.points.length + ' 季 PE 中排第 ' + (river.points.filter(function (p) { return p.pe <= river.current; }).length + 1) +
      ' 低，百分位約 ' + fmt(Math.round(river.percentile), 0) + '%（樣本僅 ' + river.points.length +
      ' 季，百分位較粗）。季 PE 最高 ' + fmt(hi, 2) + '（' +
      river.points.reduce(function (a, p) { return p.pe > a.pe ? p : a; }).period + '）、最低 ' + fmt(lo, 2) + '（' +
      river.points.reduce(function (a, p) { return p.pe < a.pe ? p : a; }).period + '）。' +
      '淨值比無每股淨值資料，顯示資料不足（後端 financial() 的 pbr 只是產業預設值，非真實數據，不採用）。';
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var padL = 52, padR = 34, padT = 14, padB = 28; /* padR 34：最右季標籤置中會向右伸約 23px，16 會被右緣切掉「3」（同 valuation.js 修法） */
    var pts = river.points;
    var n = pts.length;
    var X = function (i) { return padL + (n === 1 ? (W - padL - padR) / 2 : i / (n - 1) * (W - padL - padR)); };
    var Y = function (v) { return padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB); };
    ctx.strokeStyle = '#2b2b55'; ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [lo, (lo + hi) / 2, hi].forEach(function (v) {
      var y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(fmt(v, 1) + '倍', padL - 6, y);
    });
    /* 河流帶：min–max 區間淡色帶 */
    ctx.fillStyle = 'rgba(154, 168, 255, .08)';
    ctx.fillRect(padL, Y(hi), W - padL - padR, Y(lo) - Y(hi));
    /* PE 折線＋季點 */
    ctx.strokeStyle = '#9aa8ff'; ctx.lineWidth = 2; ctx.beginPath();
    pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(X(i), Y(p.pe)); else ctx.lineTo(X(i), Y(p.pe)); });
    ctx.stroke();
    ctx.fillStyle = '#9aa8ff';
    pts.forEach(function (p, i) {
      ctx.beginPath(); ctx.arc(X(i), Y(p.pe), 4, 0, Math.PI * 2); ctx.fill();
    });
    /* 目前 PE：金色虛線＋標記 */
    ctx.strokeStyle = '#ffd166'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(padL, Y(river.current)); ctx.lineTo(W - padR, Y(river.current)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.arc(W - padR - 4, Y(river.current), 5, 0, Math.PI * 2); ctx.fill();
    ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('目前 ' + fmt(river.current, 2) + ' 倍', W - padR - 12, Y(river.current) - 10);
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    pts.forEach(function (p, i) { ctx.fillText(p.period, X(i), H - padB + 14); });
    ctx.fillStyle = '#bdbdf0'; ctx.textAlign = 'left';
    ctx.fillText('折線：每季本益比（TTM）', padL, padT - 2 > 10 ? padT - 2 : padT + 2);
    ctx.fillStyle = '#ffd166';
    ctx.fillText('金色虛線：目前 PE', padL + 150, padT - 2 > 10 ? padT - 2 : padT + 2);
  }

  /* ================= 27 外資持股（比重資料不足；動向用法人資料） ================= */
  function renderForeign() {
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    set('fhPct', '資料不足', '');
    var cv = $('fhChart');
    var s = setupCanvas(cv);
    if (!state.insti || !state.insti.foreign || !state.insti.foreign.length) {
      set('fhLatest', '--', ''); set('fhSum20', '--', '');
      $('fhNote').textContent = '外資買賣超資料不足（/api/institutional 無資料）。';
      if (s) { s.ctx.fillStyle = '#8a8ab0'; s.ctx.font = '13px sans-serif'; s.ctx.textAlign = 'center'; s.ctx.fillText('資料不足', s.w / 2, s.h / 2); }
      return;
    }
    var rows = state.insti.foreign.slice(0, 20).slice().reverse(); /* 最舊→最新 */
    var nets = rows.map(function (r) { return (Number(r.net) || 0) / 1000; }); /* 股→張 */
    var latest = nets[nets.length - 1];
    var sum20 = nets.reduce(function (a, b) { return a + b; }, 0);
    set('fhLatest', fmtSigned(Math.round(latest)) + ' 張（' + rows[rows.length - 1].date + '）', latest > 0 ? 'up' : latest < 0 ? 'down' : '');
    set('fhSum20', fmtSigned(Math.round(sum20)) + ' 張', sum20 > 0 ? 'up' : sum20 < 0 ? 'down' : '');
    $('fhNote').textContent = '近 20 個交易日外資合計淨' + (sum20 >= 0 ? '買超 ' : '賣超 ') + fmt(Math.abs(Math.round(sum20))) +
      ' 張；最新一日（' + rows[rows.length - 1].date + '）淨' + (latest >= 0 ? '買超 ' : '賣超 ') +
      fmt(Math.abs(Math.round(latest))) + ' 張。外資持股比重需累計持股總量，法人資料只有每日買賣超，故比重顯示資料不足。';
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var padL = 52, padR = 12, padT = 12, padB = 26;
    var maxAbs = Math.max.apply(null, nets.map(function (v) { return Math.abs(v); }).concat([1]));
    var bw = (W - padL - padR) / nets.length;
    var X = function (i) { return padL + i * bw + bw / 2; };
    var Y0 = padT + (H - padT - padB) / 2;
    var Y = function (v) { return Y0 - v / maxAbs * (H - padT - padB) / 2; };
    ctx.strokeStyle = '#2b2b55'; ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.beginPath(); ctx.moveTo(padL, Y0); ctx.lineTo(W - padR, Y0); ctx.stroke();
    ctx.fillText('0', padL - 6, Y0);
    ctx.fillText(fmt(Math.round(maxAbs)) + '張', padL - 6, Y(maxAbs));
    ctx.fillText('-' + fmt(Math.round(maxAbs)) + '張', padL - 6, Y(-maxAbs));
    nets.forEach(function (v, i) {
      var x = X(i), y = Y(v);
      ctx.fillStyle = v >= 0 ? '#ff5b5b' : '#2fbf71';
      var bh = Math.max(2, Math.abs(Y0 - y));
      ctx.fillRect(x - Math.max(2, bw * 0.32), v >= 0 ? y : Y0, Math.max(4, bw * 0.64), bh);
    });
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    rows.forEach(function (r, i) {
      if (i % 5 !== 0 && i !== rows.length - 1) return;
      ctx.fillText(String(r.date).slice(5), X(i), H - padB + 13);
    });
    ctx.fillStyle = '#bdbdf0'; ctx.textAlign = 'left';
    ctx.fillText('紅：買超　綠：賣超（張）', padL, padT - 2 > 10 ? padT - 2 : padT + 2);
  }

  function renderAll() {
    if (state.stock) renderKpis(state.stock);
    renderRevenue();
    renderPeRiver();
    renderForeign();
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
  $('sideNav').addEventListener('click', function (e) {
    var btn = e.target.closest('.db-nav-item');
    if (!btn) return;
    if (btn.dataset.sec === 'overview') { location.href = '/stock-dashboard'; return; }
    if (btn.dataset.sec === 'momentum') { location.href = '/stock-dashboard/momentum'; return; }
    if (btn.dataset.sec === 'kline') { location.href = '/stock-dashboard/kline'; return; }
    if (btn.dataset.sec === 'sector') { location.href = '/stock-dashboard/sector'; return; }
    if (btn.dataset.sec === 'valuation') { location.href = '/stock-dashboard/valuation'; return; }
    if (btn.dataset.sec === 'news') { location.href = '/stock-dashboard/news'; return; }
    if (btn.dataset.sec === 'others') { location.href = '/stock-dashboard/others'; return; }
    if (btn.disabled) { toast('「' + btn.textContent.replace('開發中', '').trim() + '」開發中，v1 共有總覽、主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒與其他 8 個區段'); return; }
    document.querySelectorAll('.db-nav-item').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
  });
  window.addEventListener('resize', function () {
    if (state.stock || state.rev || state.fin || state.insti) renderAll();
  });

  /* ================= 啟動 ================= */
  $('tickerInput').value = startCode;
  loadStocksList().finally(function () { loadAll(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
