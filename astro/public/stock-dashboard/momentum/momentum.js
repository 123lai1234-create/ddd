/* 台股 AI 儀表板 v1（主力動能，面板 10–18）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：日K 來自 Vercel 後端（Neon），三大法人來自 Vercel /api/institutional/<ticker>（TWSE T86）。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0；
 * 需要模型／分點／融資融券的欄位一律顯示「資料不足」，不編數字。
 * 面板公式與校準見 REPORT.md（主力動能一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 260;
  var WIN = 20; /* 法人／能量窗口：近 20 個交易日 */

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = { code: startCode, name: null, data: null, inst: null, instOk: false, list: null, loading: false };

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
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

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
  function loadInstitutional(code) {
    var url = apiBase + '/api/institutional/' + encodeURIComponent(code) + '?_=' + Date.now();
    return fetchJSON(url, 30000)
      .then(function (d) {
        if (!d || d.ok !== true || !Array.isArray(d.items)) return null;
        var rows = d.items.map(function (r) {
          return {
            date: r.trade_date,
            fb: num(r.foreign_buy), fs: num(r.foreign_sell), fn: num(r.foreign_net),
            tb: num(r.trust_buy), ts: num(r.trust_sell), tn: num(r.trust_net),
            db: num(r.dealer_buy), ds: num(r.dealer_sell), dn: num(r.dealer_net)
          };
        }).filter(function (r) { return r.date; });
        rows.sort(function (a, b) { return a.date < b.date ? 1 : -1; }); /* 日期新→舊 */
        return rows;
      })
      .catch(function () { return null; });
  }
  function loadStock(code) {
    if (state.loading) return Promise.reject(new Error('loading'));
    state.loading = true;
    $('analyzeBtn').disabled = true;
    setStatus('載入 ' + code + ' 日K與法人資料…');
    var url = apiBase + '/api/stock/' + encodeURIComponent(code) + '?days=' + DAYS + '&_=' + Date.now();
    return Promise.all([
      fetchJSON(url, 60000),
      loadInstitutional(code)
    ]).then(function (res) {
      var d = res[0], inst = res[1];
      if (!d || d.ok !== true) throw new Error('後端回應異常');
      if (d.code !== code) throw new Error('後端回應代號不符（' + String(d.code) + '）');
      if (!d.count || !d.candles || !d.candles.length || !d.latest) throw new Error('此股票尚無 K 線資料');
      state.code = code;
      state.data = d;
      state.inst = inst;
      state.instOk = !!(inst && inst.length);
      renderAll();
      var instNote = state.instOk
        ? '；法人資料 ' + inst[inst.length - 1].date + ' ~ ' + inst[0].date + '，共 ' + inst.length + ' 筆'
        : '；法人資料無（面板 13／15／16 顯示資料不足）';
      setStatus('資料時間 ' + d.candles[0].time_iso + ' ~ ' + d.latest.time_iso + '，共 ' + d.count + ' 個交易日' + instNote);
    }).catch(function (e) {
      setStatus('載入失敗：' + (e && e.name === 'AbortError' ? '後端逾時，請重試' : e.message), true);
      throw e;
    }).finally(function () {
      state.loading = false;
      $('analyzeBtn').disabled = false;
    });
  }

  /* ================= KPI（與總覽同口徑） ================= */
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

  /* ================= 共用：環形 gauge ================= */
  function setRing(elId, valId, pct) {
    var el = $(elId), val = $(valId);
    if (pct == null) { el.classList.add('ring-miss'); val.textContent = '--'; return; }
    el.classList.remove('ring-miss');
    var p = clamp(pct, 0, 100);
    el.style.background = 'conic-gradient(#9aa8ff 0 ' + p + '%, #2b2b55 ' + p + '% 100%)';
    val.textContent = fmt(Math.round(p * 10) / 10, 1) + '%';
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

  /* ================= 面板 10：AI 多空能量條 ================= */
  function renderEnergy(d) {
    var w = d.candles.slice(-WIN);
    var up = 0, dn = 0, upDays = 0, dnDays = 0;
    w.forEach(function (c) {
      if (c.close >= c.open) { up += c.volume; upDays++; }
      else { dn += c.volume; dnDays++; }
    });
    var tot = up + dn;
    if (!tot) return;
    var upPct = up / tot * 100, dnPct = 100 - upPct;
    $('energyLong').style.width = upPct + '%';
    $('energyShort').style.width = dnPct + '%';
    $('energyLongPct').textContent = fmt(upPct, 1) + '%';
    $('energyShortPct').textContent = fmt(dnPct, 1) + '%';
    $('energyRatio').textContent = fmt(dn ? up / dn : 0, 2) + (up >= dn ? ' 偏多' : ' 偏空');
    $('energyDays').textContent = '近 ' + w.length + ' 個交易日（' + w[0].time_iso + ' ~ ' + w[w.length - 1].time_iso + '）：紅K ' + upDays + ' 日、黑K ' + dnDays + ' 日';
  }

  /* ================= 面板 11：健康度綜合評估表 ================= */
  function renderHealth(d) {
    var L = d.latest;
    var tech = null;
    if (L.ma20) tech = clamp(50 + (L.close / L.ma20 - 1) * 500, 0, 100);
    setRing('ringTech', 'ringTechVal', tech);
    $('ringTechSub').textContent = tech == null ? '資料不足' : '收盤／MA20 均線分';
  }

  /* ================= 面板 12：AI 主力動能信號 ================= */
  function trendSignal(d) {
    var cs = d.candles, L = d.latest;
    if (cs.length < 6 || L.ma20 == null) return { label: '資料不足', tone: 'miss' };
    var chg5 = (cs[cs.length - 1].close / cs[cs.length - 6].close - 1) * 100;
    var above20 = L.close > L.ma20;
    if (chg5 >= 5 && above20) return { label: '偏多偏強', tone: 'good', sub: '近 5 日 ' + fmtSigned(chg5, 2) + '%' };
    if (chg5 >= 2 || (above20 && L.ma60 != null && L.ma20 > L.ma60)) return { label: '偏多', tone: 'good', sub: '近 5 日 ' + fmtSigned(chg5, 2) + '%' };
    if (chg5 <= -5 && !above20) return { label: '偏空偏弱', tone: 'bad', sub: '近 5 日 ' + fmtSigned(chg5, 2) + '%' };
    if (chg5 <= -2 || (!above20 && L.ma60 != null && L.ma20 < L.ma60)) return { label: '偏空', tone: 'bad', sub: '近 5 日 ' + fmtSigned(chg5, 2) + '%' };
    return { label: '震盪整理', tone: 'warn', sub: '近 5 日 ' + fmtSigned(chg5, 2) + '%' };
  }
  function momSignal(d) {
    var r = rsi(d.candles.map(function (c) { return c.close; }), 14);
    if (r == null) return { label: '資料不足', tone: 'miss' };
    if (r >= 60) return { label: '動能強勁', tone: 'good', sub: 'RSI(14) ' + fmt(r, 1) };
    if (r >= 50) return { label: '動能偏強', tone: 'good', sub: 'RSI(14) ' + fmt(r, 1) };
    if (r >= 40) return { label: '動能中性', tone: 'warn', sub: 'RSI(14) ' + fmt(r, 1) };
    return { label: '動能偏弱', tone: 'bad', sub: 'RSI(14) ' + fmt(r, 1) };
  }
  function riskSignal(d) {
    var cs = d.candles, last = cs[cs.length - 1];
    var a = atr(cs, 14);
    if (a == null) return { label: '資料不足', tone: 'miss' };
    var pct = a / last.close * 100;
    if (pct <= 5) return { label: '風險可控', tone: 'good', sub: 'ATR(14) ' + fmt(pct, 2) + '%' };
    if (pct <= 8) return { label: '風險留意', tone: 'warn', sub: 'ATR(14) ' + fmt(pct, 2) + '%' };
    return { label: '風險偏高', tone: 'bad', sub: 'ATR(14) ' + fmt(pct, 2) + '%' };
  }
  function setSig(dotId, valId, sig) {
    $(dotId).className = 'sig-dot ' + sig.tone;
    var el = $(valId);
    el.textContent = sig.label;
    el.className = sig.tone === 'miss' ? 'missing' : '';
    if (sig.sub) {
      var s = document.createElement('span');
      s.className = 'sub';
      s.textContent = sig.sub;
      el.appendChild(s);
    }
  }
  function renderSignals(d) {
    setSig('sigTrendDot', 'sigTrend', trendSignal(d));
    setSig('sigMomDot', 'sigMom', momSignal(d));
    setSig('sigRiskDot', 'sigRisk', riskSignal(d));
    $('sigChipDot').className = 'sig-dot miss';
  }

  /* ================= 法人資料共用 ================= */
  function instWindow() {
    if (!state.instOk) return null;
    var rows = state.inst.slice(0, WIN);
    if (!rows.length) return null;
    return rows;
  }
  function emotionScore(net, flow) {
    if (!flow) return null;
    return clamp(50 + 50 * net / flow, 0, 100);
  }

  /* ================= 面板 13：個股情緒評分 ================= */
  function renderEmotion() {
    var rows = instWindow();
    if (!rows) {
      $('emoInst').textContent = '資料不足';
      $('emoMain').textContent = '資料不足';
      $('emoInstBar').style.width = '0%';
      $('emoMainBar').style.width = '0%';
      $('emoInstBarVal').textContent = '--';
      $('emoMainBarVal').textContent = '--';
      return;
    }
    var fb = 0, fs = 0, fn = 0, tb = 0, ts = 0, tn = 0, db = 0, ds = 0, dn = 0;
    rows.forEach(function (r) {
      fb += r.fb; fs += r.fs; fn += r.fn;
      tb += r.tb; ts += r.ts; tn += r.tn;
      db += r.db; ds += r.ds; dn += r.dn;
    });
    var instEmo = emotionScore(fn, fb + fs); /* 法人＝外資 */
    var mainEmo = emotionScore(fn + tn + dn, fb + fs + tb + ts + db + ds); /* 主力＝三大法人合計 */
    $('emoInst').textContent = instEmo == null ? '資料不足' : fmt(instEmo, 1) + '%';
    $('emoMain').textContent = mainEmo == null ? '資料不足' : fmt(mainEmo, 1) + '%';
    $('emoInstBar').style.width = (instEmo == null ? 0 : instEmo) + '%';
    $('emoMainBar').style.width = (mainEmo == null ? 0 : mainEmo) + '%';
    $('emoInstBarVal').textContent = instEmo == null ? '--' : fmt(instEmo, 1) + '%';
    $('emoMainBarVal').textContent = mainEmo == null ? '--' : fmt(mainEmo, 1) + '%';
  }

  /* ================= 面板 15：籌碼異動摘要 ================= */
  function renderChip(d) {
    var rows = instWindow();
    if (!rows) {
      $('chipForeign').textContent = '資料不足';
      $('chipTrust').textContent = '資料不足';
      $('chipDealer').textContent = '資料不足';
      $('chipSummary').textContent = '法人資料無，無法計算籌碼異動。';
      return;
    }
    var latest = rows[0]; /* 已按日期新→舊排序 */
    function netCell(elId, v) {
      var el = $(elId);
      el.textContent = fmtSigned(Math.round(v / 1000)) + ' 張';
      el.className = 'chip-net-val' + (v > 0 ? ' up' : v < 0 ? ' down' : '');
    }
    netCell('chipForeign', latest.fn);
    netCell('chipTrust', latest.tn);
    netCell('chipDealer', latest.dn);
    var last5 = rows.slice(0, 5);
    var net5 = 0;
    last5.forEach(function (r) { net5 += r.fn + r.tn + r.dn; });
    $('chipSummary').textContent = '法人資料 ' + rows[rows.length - 1].date + ' ~ ' + rows[0].date + '（' + rows.length + ' 個交易日）；' +
      '法人近 5 日合計淨買超 ' + fmtSigned(Math.round(net5 / 1000)) + ' 張（' + latest.date + ' 起算）。';

    /* 折線圖：三大法人合計淨買超（近 20 個交易日，單位：張，舊→新） */
    var cv = $('chipChart');
    var s = setupCanvas(cv);
    if (!s) return;
    var ctx = s.ctx, W = s.w, H = s.h;
    ctx.clearRect(0, 0, W, H);
    var pts = rows.slice().reverse().map(function (r) { return (r.fn + r.tn + r.dn) / 1000; });
    var lo = Math.min.apply(null, pts.concat([0])), hi = Math.max.apply(null, pts.concat([0]));
    var pad = (hi - lo) * 0.1 || 1;
    hi += pad; lo -= pad;
    var padL = 44, padR = 8, padT = 8, padB = 18;
    var x = function (i) { return padL + i * (W - padL - padR) / (pts.length - 1); };
    var y = function (v) { return padT + (hi - v) / (hi - lo) * (H - padT - padB); };
    /* 零線 */
    ctx.strokeStyle = '#4a4a8f'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y(0)); ctx.lineTo(W - padR, y(0)); ctx.stroke();
    /* Y 軸刻度 */
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [hi - pad, 0, lo + pad].forEach(function (v) {
      ctx.fillText(fmt(Math.round(v)), padL - 6, y(v));
    });
    /* 折線 */
    ctx.strokeStyle = '#9aa8ff'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    pts.forEach(function (v, i) {
      if (i === 0) ctx.moveTo(x(i), y(v)); else ctx.lineTo(x(i), y(v));
    });
    ctx.stroke();
    pts.forEach(function (v, i) {
      ctx.fillStyle = v >= 0 ? '#ff5b5b' : '#2fbf71';
      ctx.beginPath(); ctx.arc(x(i), y(v), 2.5, 0, Math.PI * 2); ctx.fill();
    });
    /* X 軸日期（最右標籤改右對齊，免得「12-01」被右緣截成「12-0」） */
    ctx.fillStyle = '#8f8fc0'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(rows[rows.length - 1].date.slice(5), x(0), H - padB + 4);
    ctx.textAlign = 'right';
    ctx.fillText(rows[0].date.slice(5), x(pts.length - 1), H - padB + 4);
  }

  /* ================= 面板 16：買賣力分布圖 ================= */
  function renderFlow(d) {
    var rows = instWindow();
    if (!rows) {
      ['InstBuy', 'NonBuy', 'InstSell', 'NonSell'].forEach(function (k) {
        setRing('ring' + k, 'ring' + k + 'Val', null);
      });
      $('flowNote').textContent = '法人資料無，無法計算買賣力分布。';
      return;
    }
    var cmap = {};
    d.candles.forEach(function (c) { cmap[c.time_iso] = c.volume; });
    var ib = 0, is = 0, tot = 0, used = 0;
    rows.forEach(function (r) {
      var v = cmap[r.date];
      if (v == null) return;
      ib += r.fb + r.tb + r.db;
      is += r.fs + r.ts + r.ds;
      tot += v;
      used++;
    });
    if (!tot || !used) {
      ['InstBuy', 'NonBuy', 'InstSell', 'NonSell'].forEach(function (k) {
        setRing('ring' + k, 'ring' + k + 'Val', null);
      });
      $('flowNote').textContent = '法人資料與日K日期無法對齊，無法計算。';
      return;
    }
    var instBuyPct = ib / tot * 100;
    var instSellPct = is / tot * 100;
    setRing('ringInstBuy', 'ringInstBuyVal', instBuyPct);
    setRing('ringNonBuy', 'ringNonBuyVal', 100 - instBuyPct);
    setRing('ringInstSell', 'ringInstSellVal', instSellPct);
    setRing('ringNonSell', 'ringNonSellVal', 100 - instSellPct);
    $('flowNote').textContent = '以近 ' + used + ' 個交易日（' + rows[used - 1].date + ' ~ ' + rows[0].date + '）的三大法人買賣超與總成交量計算；' +
      '法人買進 ' + fmt(Math.round(ib / 1000)) + ' 張、法人賣出 ' + fmt(Math.round(is / 1000)) + ' 張、總量 ' + fmt(Math.round(tot / 1000)) + ' 張。';
  }

  /* ================= 面板 17：多空強度分布 ================= */
  function radarScore(d) {
    var cs = d.candles, closes = cs.map(function (c) { return c.close; });
    var r = rsi(closes, 14);
    var mom = r == null ? null : Math.round(clamp((r - 30) / 40 * 100, 0, 100));
    var L = d.latest;
    var trend = null;
    if (L.ma5 != null && L.ma20 != null && L.ma60 != null) {
      if (L.close > L.ma5 && L.ma5 > L.ma20 && L.ma20 > L.ma60) trend = 90;
      else if (L.close > L.ma5 && L.ma5 > L.ma20 && L.close < L.ma60) trend = 60;
      else if (L.close > L.ma20 && L.ma20 > L.ma60) trend = 70;
      else if (L.close < L.ma5 && L.ma5 < L.ma20 && L.ma20 < L.ma60) trend = 10;
      else if (L.close < L.ma20 && L.ma20 < L.ma60) trend = 30;
      else trend = 50;
    }
    var a = atr(cs, 14);
    var atrPct = a == null ? null : a / cs[cs.length - 1].close * 100;
    var vol = atrPct == null ? null : Math.round(clamp(100 - atrPct * 15, 0, 100));
    var avg = avgVol(cs, 20) / 1000;
    var liq = Math.round(clamp(avg / 200, 0, 100));
    var vals = [mom, trend, vol, liq].filter(function (v) { return v != null; });
    return vals.length ? Math.round(vals.reduce(function (s, v) { return s + v; }, 0) / vals.length) : null;
  }
  function renderStrength(d) {
    var w = d.candles.slice(-WIN);
    var up = 0, dn = 0;
    w.forEach(function (c) {
      if (c.close >= c.open) up += c.volume; else dn += c.volume;
    });
    var tot = up + dn;
    if (!tot) return;
    var longPct = up / tot * 100, shortPct = 100 - longPct;
    $('strLongBar').style.width = longPct + '%';
    $('strShortBar').style.width = shortPct + '%';
    $('strVolBar').style.width = longPct + '%';
    $('strLong').textContent = fmt(longPct, 1) + '%';
    $('strShort').textContent = fmt(shortPct, 1) + '%';
    $('strVol').textContent = fmt(longPct, 1) + '%';
    var score = radarScore(d);
    var grade = score == null ? '--' : score >= 80 ? '1' : score >= 65 ? '2' : score >= 50 ? '3' : score >= 35 ? '4' : '5';
    $('strGrade').textContent = score == null ? '--' : grade + ' 級區';
    $('strGradeNote').textContent = score == null ? '' : '（綜合評分 ' + score + ' 分，1 級最強～5 級最弱）';
  }

  /* ================= 總渲染 ================= */
  function renderAll() {
    var d = state.data;
    renderKpis(d);
    renderEnergy(d);
    renderHealth(d);
    renderSignals(d);
    renderEmotion();
    renderChip(d);
    renderFlow(d);
    renderStrength(d);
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
