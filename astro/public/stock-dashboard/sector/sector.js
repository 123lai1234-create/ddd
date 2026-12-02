/* 台股 AI 儀表板 v1（產業星鏈，面板 19）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：日K 來自 Vercel 後端（Neon）；選定股 260 日、其餘 136 檔各 90 日（本機平行抓取）。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>&maxPeers=<N>（只抓前 N 檔同業）。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0；
 * 不讀 valuation.pe_ratio（78.49 是單季 EPS 口徑，非 TTM）；不編數字。
 * 產業／類股：API（/api/stocks、/api/stock/<代號>）沒有產業欄位，本頁不編造類股分組，
 * 星圖與對照表是「全市場對照」（137 檔），產業歸屬顯示資料不足。公式與校準見 REPORT.md（產業星鏈一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 260;        /* 選定股 */
  var PEER_DAYS = 90;    /* 同業：需 61 根收盤價才能算 60 日漲幅 */
  var CONCURRENCY = 6;
  var PEER_TIMEOUT = 30000;
  var X_CLAMP = 30;      /* 星圖 X 軸（20 日漲幅 %）顯示範圍 ±30%，超出以邊緣顯示 */

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';
  var maxPeers = parseInt(qs.get('maxPeers') || '0', 10) || 0; /* 僅供本機驗證 */

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    code: startCode, name: null, data: null,
    list: null, codes: [],          /* codes: [{code, name}]，清單順序 */
    peers: {},                      /* code -> {code,name,close,chg20,chg60,vol,avgVol20,date} */
    peerTotal: 0, peerLoaded: 0, peerFailed: 0,
    loading: false, peersLoading: false, peersDone: false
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
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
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

  /* ================= 同業指標（與校準 calib-sector.py 同口徑） ================= */
  function peerMetrics(code, name, d) {
    var cs = d.candles;
    if (!cs || cs.length < 21) return null;
    var closes = cs.map(function (c) { return c.close; });
    var vols = cs.map(function (c) { return c.volume; });
    var last = cs[cs.length - 1];
    var chg20 = (closes[closes.length - 1] / closes[closes.length - 21] - 1) * 100;
    var chg60 = closes.length >= 61
      ? (closes[closes.length - 1] / closes[closes.length - 61] - 1) * 100 : null;
    var avgVol20 = vols.slice(-20).reduce(function (a, b) { return a + b; }, 0) / Math.min(20, vols.length) / 1000;
    return {
      code: code, name: name || code, close: last.close,
      chg20: chg20, chg60: chg60,
      vol: last.volume / 1000, avgVol20: avgVol20, date: last.time_iso
    };
  }
  function selectedMetrics() {
    if (!state.data) return null;
    return peerMetrics(state.code, state.name || state.code, state.data);
  }
  function allRows() {
    /* 以 /api/stocks 完整清單為準：每檔恰好一列（2026-12-02 修復切換代號重複／缺列 bug）。
     * 舊做法是「同業快取＋選定股」：同業快取在首次載入時排除舊選定股（2330），且切換後不重抓，
     * 切到 2454 時 2454 同時在快取與選定股（重複兩列）、2330 兩邊都沒有（消失）。
     * 新做法：先把同業快取與選定股（260 日資料，覆蓋同業快取）併成 code→列，再按清單順序取一次，
     * 選定股永遠用 260 日資料、其餘用快取的 90 日資料；清單未載入時退回舊做法再以 code 去重。 */
    var byCode = {};
    Object.keys(state.peers).forEach(function (code) { byCode[code] = state.peers[code]; });
    var sel = selectedMetrics();
    if (sel) byCode[sel.code] = sel;
    var rows = [];
    if (state.codes && state.codes.length) {
      state.codes.forEach(function (item) { if (byCode[item.code]) rows.push(byCode[item.code]); });
    } else {
      Object.keys(byCode).forEach(function (code) { rows.push(byCode[code]); });
    }
    return rows.filter(function (r) { return r.chg20 != null && isFinite(r.chg20); });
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
        var map = {}, codes = [];
        d.stocks.forEach(function (s) {
          if (!s.code) return;
          map[s.code] = s.name || s.code; /* 清單有 2 檔 name 就是 code 本身（1234、5347），無中文名 */
          codes.push({ code: s.code, name: s.name || s.code });
        });
        state.list = map;
        state.codes = codes;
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
        /* 切換代號時把舊選定股的指標存進同業快取（2026-12-02 線上 bug 的另一半）。
         * 同業快取在首次載入時排除了舊選定股（2330），若不存，舊選定股換掉後就無處可取，
         * allRows 按清單取列時會找不到它而缺列；存進快取後它以 260 日指標繼續留在表內。 */
        var prev = selectedMetrics();
        if (prev) state.peers[prev.code] = prev;
        state.code = code;
        state.data = d;
        state.name = (state.list && state.list[code]) || d.latest.name || code;
        renderAll();
        var range = '資料時間 ' + d.candles[0].time_iso + ' ~ ' + d.latest.time_iso + '，共 ' + d.count + ' 個交易日';
        if (state.peersDone) {
          setStatus(range + '；同業資料已載入 ' + state.peerLoaded + ' / ' + state.peerTotal + ' 檔' +
            (state.peerFailed ? '（' + state.peerFailed + ' 檔失敗）' : ''));
          return Promise.resolve();
        }
        setStatus(range + '；同業資料載入中…');
        return loadPeers();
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
  function fetchPeer(item) {
    var url = apiBase + '/api/stock/' + encodeURIComponent(item.code) + '?days=' + PEER_DAYS + '&_=' + Date.now();
    return fetchJSON(url, PEER_TIMEOUT)
      .then(function (d) {
        if (d && d.ok === true && d.code === item.code && d.candles && d.candles.length) {
          var m = peerMetrics(item.code, item.name, d);
          if (m) { state.peers[item.code] = m; state.peerLoaded++; }
          else state.peerFailed++;
        } else state.peerFailed++;
      })
      .catch(function () { state.peerFailed++; })
      .then(function () {
        updatePeerProgress();
        if (state.peerLoaded % CONCURRENCY === 0) renderStarAndTable();
      });
  }
  function loadPeers() {
    if (state.peersLoading || state.peersDone) { renderAll(); return Promise.resolve(); }
    if (!state.codes.length) { setStatus('股票清單未載入，無法抓取同業資料', true); return Promise.resolve(); }
    state.peersLoading = true;
    var codes = state.codes.filter(function (c) { return c.code !== state.code; });
    if (maxPeers > 0) codes = codes.slice(0, maxPeers);
    state.peerTotal = codes.length;
    state.peerLoaded = 0;
    state.peerFailed = 0;
    var idx = 0;
    function next() {
      if (idx >= codes.length) return Promise.resolve();
      var item = codes[idx++];
      return fetchPeer(item).then(next);
    }
    var workers = [];
    for (var w = 0; w < Math.min(CONCURRENCY, codes.length); w++) workers.push(next());
    return Promise.all(workers).then(function () {
      state.peersLoading = false;
      state.peersDone = true;
      renderAll();
      var fail = state.peerFailed ? '，' + state.peerFailed + ' 檔載入失敗' : '';
      var failParen = state.peerFailed ? '（' + state.peerFailed + ' 檔載入失敗）' : '';
      $('peerProgress').textContent = '同業資料已載入 ' + state.peerLoaded + ' / ' + state.peerTotal + ' 檔' + failParen;
      setStatus('同業資料已載入 ' + state.peerLoaded + ' / ' + state.peerTotal + ' 檔' + fail +
        '（最新交易日 ' + (state.data ? state.data.latest.time_iso : '--') + '）');
    });
  }
  function updatePeerProgress() {
    var done = state.peerLoaded + state.peerFailed;
    $('peerProgress').textContent = '同業資料載入中… 已載入 ' + done + ' / ' + state.peerTotal + ' 檔' +
      (state.peerFailed ? '（' + state.peerFailed + ' 檔失敗）' : '');
  }

  /* ================= KPI（與總覽／K線同口徑，日K） ================= */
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

  /* ================= 19 星圖：X＝20 日漲幅、Y＝20 日均量（log）、星大小＝最新量 ================= */
  function renderStar() {
    var cv = $('starChart');
    var s = setupCanvas(cv);
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var rows = allRows();
    if (!rows.length) {
      ctx.fillStyle = '#8a8ab0'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(state.peersLoading ? '同業資料載入中…' : '資料不足', W / 2, H / 2);
      return;
    }
    var sel = selectedMetrics();
    var padL = 52, padR = 16, padT = 12, padB = 28;
    var xMin = -X_CLAMP, xMax = X_CLAMP;
    var logV = rows.map(function (r) { return Math.log10(Math.max(1, r.avgVol20)); });
    var yMin = Math.min.apply(null, logV), yMax = Math.max.apply(null, logV);
    if (yMax - yMin < 0.5) { yMax += 0.25; yMin -= 0.25; }
    var logVol = rows.map(function (r) { return Math.log10(Math.max(1, r.vol)); });
    var lvMin = Math.min.apply(null, logVol), lvMax = Math.max.apply(null, logVol);
    var X = function (v) { return padL + (clamp(v, xMin, xMax) - xMin) / (xMax - xMin) * (W - padL - padR); };
    var Y = function (lv) { return padT + (yMax - lv) / (yMax - yMin) * (H - padT - padB); };
    var R = function (v) {
      if (lvMax - lvMin < 0.01) return 4;
      return 2 + (Math.log10(Math.max(1, v)) - lvMin) / (lvMax - lvMin) * 5;
    };

    /* 格線＋軸 */
    ctx.strokeStyle = '#2b2b55'; ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    [-30, -15, 0, 15, 30].forEach(function (v) {
      ctx.beginPath(); ctx.moveTo(X(v), padT); ctx.lineTo(X(v), H - padB); ctx.stroke();
      ctx.fillText((v > 0 ? '+' : '') + v + '%', X(v), H - padB + 14);
    });
    ctx.textAlign = 'right';
    function volLabel(v) {
      if (v >= 10000) return fmt(v / 10000, 0) + '萬張';
      if (v >= 1000) return fmt(v / 1000, 0) + '千張';
      return fmt(v, 0) + '張';
    }
    for (var e = Math.floor(yMin); e <= Math.ceil(yMax); e++) {
      var yv = Y(e);
      ctx.beginPath(); ctx.moveTo(padL, yv); ctx.lineTo(W - padR, yv); ctx.stroke();
      ctx.fillText(volLabel(Math.pow(10, e)), padL - 6, yv);
    }
    ctx.fillStyle = '#8f8fc0'; ctx.textAlign = 'left';
    ctx.fillText('20 日漲幅 →', padL, padT - 2 > 10 ? padT - 2 : padT + 2);

    /* 星鏈：選定股連到 20 日漲幅最接近的 5 檔 */
    var neighbors = [];
    if (sel) {
      neighbors = rows.filter(function (r) { return r.code !== sel.code; })
        .map(function (r) { return { r: r, d: Math.abs(r.chg20 - sel.chg20) }; })
        .sort(function (a, b) { return a.d - b.d; })
        .slice(0, 5);
      var sx = X(sel.chg20), sy = Y(Math.log10(Math.max(1, sel.avgVol20)));
      ctx.strokeStyle = 'rgba(255, 209, 102, .55)'; ctx.lineWidth = 1;
      neighbors.forEach(function (nb) {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(X(nb.r.chg20), Y(Math.log10(Math.max(1, nb.r.avgVol20))));
        ctx.stroke();
      });
    }

    /* 星星：紅漲綠跌，大小＝最新量 */
    rows.forEach(function (r) {
      var x = X(r.chg20), y = Y(Math.log10(Math.max(1, r.avgVol20)));
      var col = r.chg20 > 0 ? '#ff5b5b' : r.chg20 < 0 ? '#2fbf71' : '#8f8fc0';
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, y, R(r.vol), 0, Math.PI * 2); ctx.fill();
    });

    /* 選定股：金色大星＋光圈＋標籤 */
    if (sel) {
      var sx2 = X(sel.chg20), sy2 = Y(Math.log10(Math.max(1, sel.avgVol20)));
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx2, sy2, 13, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath(); ctx.arc(sx2, sy2, 6, 0, Math.PI * 2); ctx.fill();
      ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(sel.code + ' ' + sel.name, Math.min(sx2 + 16, W - 90), Math.max(sy2 - 10, 14));
      /* 5 條鏈的鄰居標代號 */
      ctx.font = '11px sans-serif'; ctx.fillStyle = '#bdbdf0';
      neighbors.forEach(function (nb) {
        var nx = X(nb.r.chg20), ny = Y(Math.log10(Math.max(1, nb.r.avgVol20)));
        ctx.fillText(nb.r.code, Math.min(nx + 7, W - 52), Math.max(ny - 6, 12));
      });
    }

    var clamped = rows.filter(function (r) { return Math.abs(r.chg20) > X_CLAMP; }).length;
    $('starNote').textContent = '共 ' + rows.length + ' 檔（20 日漲幅在 ±' + X_CLAMP + '% 以外者以圖邊顯示，共 ' + clamped +
      ' 檔；實際值見對照表）。金色為選定股，金線連到 20 日漲幅最接近的 5 檔；星大小＝最新成交量，紅漲綠跌。';
  }

  /* ================= 19a 市場總覽 ================= */
  function renderSummary() {
    var rows = allRows();
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    if (!rows.length) {
      ['mktMean', 'mktMedian', 'mktUpDown', 'mktVol', 'mktSelChg', 'mktSelRank'].forEach(function (id) { $(id).textContent = '--'; });
      $('mktNote').textContent = '同業資料載入中…';
      return;
    }
    var chgs = rows.map(function (r) { return r.chg20; }).sort(function (a, b) { return a - b; });
    var mean = chgs.reduce(function (a, b) { return a + b; }, 0) / chgs.length;
    var mid = chgs.length % 2
      ? chgs[(chgs.length - 1) / 2]
      : (chgs[chgs.length / 2 - 1] + chgs[chgs.length / 2]) / 2;
    var up = rows.filter(function (r) { return r.chg20 > 0; }).length;
    var down = rows.filter(function (r) { return r.chg20 < 0; }).length;
    var totalVol = rows.reduce(function (a, r) { return a + r.vol; }, 0);
    var sel = selectedMetrics();
    var rank = sel ? 1 + rows.filter(function (r) { return r.chg20 > sel.chg20; }).length : null;
    set('mktMean', fmtSigned(mean, 2) + '%', mean > 0 ? 'up' : mean < 0 ? 'down' : '');
    set('mktMedian', fmtSigned(mid, 2) + '%', mid > 0 ? 'up' : mid < 0 ? 'down' : '');
    set('mktUpDown', up + ' / ' + down, '');
    set('mktVol', fmt(Math.round(totalVol)), '');
    if (sel) {
      set('mktSelChg', fmtSigned(sel.chg20, 2) + '%', sel.chg20 > 0 ? 'up' : sel.chg20 < 0 ? 'down' : '');
      set('mktSelRank', '第 ' + rank + ' / ' + rows.length + ' 名', '');
      $('mktNote').textContent = '選定股 ' + sel.code + ' ' + sel.name + '：20 日漲幅 ' + fmtSigned(sel.chg20, 2) +
        '%、60 日漲幅 ' + (sel.chg60 == null ? '--' : fmtSigned(sel.chg60, 2) + '%') +
        '、最新量 ' + fmt(Math.round(sel.vol)) + ' 張、20 日均量 ' + fmt(Math.round(sel.avgVol20)) +
        ' 張。市場共 ' + rows.length + ' 檔，上漲 ' + up + ' 檔（' + fmt(up / rows.length * 100, 1) + '%）。';
    } else {
      set('mktSelChg', '--', '');
      set('mktSelRank', '--', '');
      $('mktNote').textContent = '選定股尚無資料。';
    }
  }

  /* ================= 19b 全市場對照表 ================= */
  function renderTable() {
    var rows = allRows().slice().sort(function (a, b) { return b.chg20 - a.chg20; });
    var body = $('peerBody');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="8" class="peer-empty">同業資料載入中…</td></tr>';
      $('peerCount').textContent = '共 0 檔';
      return;
    }
    body.innerHTML = rows.map(function (r, i) {
      var sel = r.code === state.code;
      var cls20 = r.chg20 > 0 ? 'peer-up' : r.chg20 < 0 ? 'peer-down' : '';
      var cls60 = r.chg60 == null ? '' : r.chg60 > 0 ? 'peer-up' : r.chg60 < 0 ? 'peer-down' : '';
      return '<tr' + (sel ? ' class="peer-sel"' : '') + '>' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + esc(r.code) + '</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td>' + fmt(r.close, 2) + '</td>' +
        '<td class="' + cls20 + '">' + fmtSigned(r.chg20, 2) + '%</td>' +
        '<td class="' + cls60 + '">' + (r.chg60 == null ? '--' : fmtSigned(r.chg60, 2) + '%') + '</td>' +
        '<td>' + fmt(Math.round(r.vol)) + '</td>' +
        '<td>' + fmt(Math.round(r.avgVol20)) + '</td></tr>';
    }).join('');
    $('peerCount').textContent = '共 ' + rows.length + ' 檔，依 20 日漲幅排序；紅漲綠跌；黃底為選定股。60 日漲幅需 61 根收盤價，根數不足者顯示 --。';
  }

  function renderStarAndTable() {
    renderStar();
    renderSummary();
    renderTable();
  }
  function renderAll() {
    if (state.data) renderKpis(state.data);
    renderStarAndTable();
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
    if (btn.dataset.sec === 'overview') { location.href = '/stock-dashboard'; return; }
    if (btn.dataset.sec === 'momentum') { location.href = '/stock-dashboard/momentum'; return; }
    if (btn.dataset.sec === 'kline') { location.href = '/stock-dashboard/kline'; return; }
    if (btn.dataset.sec === 'fundamental') { location.href = '/stock-dashboard/fundamental'; return; }
    if (btn.dataset.sec === 'valuation') { location.href = '/stock-dashboard/valuation'; return; }
    if (btn.dataset.sec === 'news') { location.href = '/stock-dashboard/news'; return; }
    if (btn.dataset.sec === 'others') { location.href = '/stock-dashboard/others'; return; }
    if (btn.disabled) { toast('「' + btn.textContent.replace('開發中', '').trim() + '」開發中，v1 共有總覽、主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒與其他 8 個區段'); return; }
    document.querySelectorAll('.db-nav-item').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
  });
  window.addEventListener('resize', function () {
    if (state.data) renderStar();
  });

  /* ================= 啟動 ================= */
  $('tickerInput').value = startCode;
  loadStocksList().finally(function () { loadStock(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
