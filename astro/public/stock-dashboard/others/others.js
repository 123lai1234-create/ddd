/* 台股 AI 儀表板 v1（其他，第 8 項）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：
 *   籌碼風險：/api/institutional/<代號>（TWSE T86，近 60 筆；原始數值為股，÷1000=張；
 *     近 20 個交易日合計）＋ /api/stock/<代號>?days=260 日K（量能、ATR、20 日漲跌）。
 *   持倉警示：同上日K現算（MA20／MA60、60 日高、260 日高約 52 週、連漲／連跌天數）。
 *   策略回測：同上日K收盤價現算。規則：自第 20 根起，以前一日 MA5／MA20 交叉決定
 *     持倉——金叉持有、死叉空手（不放空、不計手續費與稅）；買進持有為同一期間持有
 *     到底。報酬、勝率、最大回檔皆現算；勝率只計已完成交易，未平倉不計入。
 *   任務報告：四路 API 各自的筆數與最後更新（由實際回應算出）。
 *   下載：CSV（日K＋MA5／MA20／MA60／ATR(14)／策略持倉，由實際資料產生）、
 *     PNG（回測淨值曲線 canvas toDataURL）、列印／存 PDF（window.print）。
 * 沒有來源的數字（融資融券、主力分點、股利、ROE 權益）一律顯示「資料不足」，不編造。
 * ATR(14) 為 14 日真實波幅平均（TR = max(高-低, |高-前收|, |低-前收|)）；
 *   與 K線工作台的 Wilder 平滑版 ATR 口徑不同，數字不可直接對照。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0（stock）；
 * 不編數字、不寫死標題。公式與校準見 REPORT.md（其他一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 260;

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    code: startCode, name: null, stock: null, insti: null,
    list: null, news: null, stocksCount: null, loading: false,
    bt: null, csvText: null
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
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
  function setDd(id, txt, cls) {
    var el = $(id);
    el.textContent = txt;
    el.className = cls || '';
  }

  /* ================= 指標（日K現算） ================= */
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
  function atrSeries(candles, n) {
    /* 14 日真實波幅平均（非 Wilder 平滑），與 K線工作台口徑不同。 */
    var out = new Array(candles.length).fill(null);
    var trs = [null];
    for (var i = 1; i < candles.length; i++) {
      var p = candles[i - 1];
      trs.push(Math.max(candles[i].high - candles[i].low,
        Math.abs(candles[i].high - p.close), Math.abs(candles[i].low - p.close)));
    }
    for (var j = n; j < candles.length; j++) {
      var s = 0, k;
      for (k = j - n + 1; k <= j; k++) s += trs[k];
      out[j] = s / n;
    }
    return out;
  }
  function streak(closes) {
    var st = 0;
    for (var i = closes.length - 1; i >= 1; i--) {
      var s = closes[i] > closes[i - 1] ? 1 : closes[i] < closes[i - 1] ? -1 : 0;
      if (!s) break;
      if (i === closes.length - 1) st = s;
      else if (s === st) st += s;
      else break;
    }
    return st;
  }
  function maxDrawdown(eq) {
    var peak = eq[0], mdd = 0;
    for (var i = 1; i < eq.length; i++) {
      if (eq[i] > peak) peak = eq[i];
      var dd = (peak - eq[i]) / peak;
      if (dd > mdd) mdd = dd;
    }
    return mdd * 100;
  }
  function backtest(cs) {
    /* 訊號以前一日 MA5／MA20 為準、訊號日收盤進出，避免事後看見當日收盤。 */
    var closes = cs.map(function (c) { return c.close; });
    var ma5 = sma(closes, 5), ma20 = sma(closes, 20);
    var start = 19, pos = [], eqS = [100], eqB = [100];
    var trades = [], entry = null, i;
    for (i = start; i < closes.length; i++) pos.push(false);
    for (i = start + 1; i < closes.length; i++) {
      var sig = ma5[i - 1] != null && ma20[i - 1] != null && ma5[i - 1] > ma20[i - 1];
      if (sig && entry == null) { entry = closes[i - 1]; trades.push({ inn: closes[i - 1], date: cs[i - 1].time_iso }); }
      else if (!sig && entry != null) {
        trades[trades.length - 1].out = closes[i - 1];
        trades[trades.length - 1].od = cs[i - 1].time_iso;
        entry = null;
      }
      pos[i - start] = entry != null;
      eqS.push(eqS[eqS.length - 1] * (entry != null ? closes[i] / closes[i - 1] : 1));
      eqB.push(eqB[eqB.length - 1] * (closes[i] / closes[i - 1]));
    }
    var done = trades.filter(function (t) { return t.out != null; });
    var wins = done.filter(function (t) { return t.out > t.inn; }).length;
    return {
      startDate: cs[start].time_iso, endDate: cs[cs.length - 1].time_iso,
      nDays: closes.length - start,
      retS: eqS[eqS.length - 1] - 100, retB: eqB[eqB.length - 1] - 100,
      trades: trades.length, done: done.length, wins: wins,
      winRate: done.length ? wins / done.length * 100 : null,
      mddS: maxDrawdown(eqS), mddB: maxDrawdown(eqB),
      openPos: entry != null, eqS: eqS, eqB: eqB, pos: pos
    };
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
        state.stocksCount = d.stocks.length;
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
    setStatus('載入 ' + code + ' 其他資料…');
    var stockP = fetchJSON(apiBase + '/api/stock/' + encodeURIComponent(code) + '?days=' + DAYS + '&_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true) throw new Error('日K 後端回應異常');
        if (d.code !== code) throw new Error('日K 回應代號不符（' + String(d.code) + '）');
        if (!d.count || !d.candles || !d.candles.length || !d.latest) throw new Error('此股票尚無 K 線資料');
        return d;
      });
    var instiP = fetchJSON(apiBase + '/api/institutional/' + encodeURIComponent(code) + '?_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true || !Array.isArray(d.items)) throw new Error('無法人資料');
        return d;
      });
    var newsP = fetchJSON(apiBase + '/api/news?limit=200&_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true || !Array.isArray(d.news)) throw new Error('無新聞資料');
        return d;
      });
    return Promise.allSettled([stockP, instiP, newsP]).then(function (rs) {
      var errs = [];
      state.code = code;
      if (rs[0].status === 'fulfilled') { state.stock = rs[0].value; state.name = (state.list && state.list[code]) || rs[0].value.latest.name || code; }
      else { state.stock = null; errs.push('日K：' + rs[0].reason.message); }
      if (rs[1].status === 'fulfilled') state.insti = rs[1].value; else { state.insti = null; errs.push('法人：' + rs[1].reason.message); }
      if (rs[2].status === 'fulfilled') state.news = rs[2].value; else { state.news = null; errs.push('新聞：' + rs[2].reason.message); }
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

  /* ================= KPI（與其他頁同口徑，日K） ================= */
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

  /* ================= 共用算數（日K＋法人） ================= */
  function calcAll() {
    var cs = state.stock.candles;
    var closes = cs.map(function (c) { return c.close; });
    var highs = cs.map(function (c) { return c.high; });
    var vols = cs.map(function (c) { return c.volume / 1000; });
    var last = cs[cs.length - 1];
    var ma5 = sma(closes, 5), ma20 = sma(closes, 20), ma60 = sma(closes, 60);
    var atr = atrSeries(cs, 14);
    var n = cs.length;
    var h60 = Math.max.apply(null, highs.slice(-60));
    var h260 = Math.max.apply(null, highs);
    var avg20 = vols.slice(-20).reduce(function (a, b) { return a + b; }, 0) / Math.min(20, vols.length);
    var chg20 = closes.length > 20 ? (closes[n - 1] - closes[n - 21]) / closes[n - 21] * 100 : null;
    var insti = null;
    if (state.insti && state.insti.items.length) {
      var rows = state.insti.items.slice(0, 20);
      var sum = function (k) {
        return rows.reduce(function (a, r) { return a + (parseFloat(r[k]) || 0); }, 0) / 1000;
      };
      var latest = state.insti.items[0];
      var latestNet = (parseFloat(latest.foreign_net) || 0) + (parseFloat(latest.trust_net) || 0) + (parseFloat(latest.dealer_net) || 0);
      insti = {
        count: state.insti.items.length, date: latest.trade_date,
        dateFrom: state.insti.items[state.insti.items.length - 1].trade_date,
        f20: sum('foreign_net'), t20: sum('trust_net'), d20: sum('dealer_net'),
        latestNet: latestNet / 1000,
        latestF: (parseFloat(latest.foreign_net) || 0) / 1000
      };
      insti.net20 = insti.f20 + insti.t20 + insti.d20;
    }
    return {
      cs: cs, closes: closes, last: last, n: n,
      ma5: ma5, ma20: ma20, ma60: ma60, atr: atr,
      h60: h60, h260: h260, avg20: avg20, chg20: chg20,
      atrLast: atr[n - 1], insti: insti,
      bt: backtest(cs)
    };
  }

  /* ================= 籌碼風險 ================= */
  function renderRisk(c) {
    var ins = c.insti;
    if (!ins) {
      ['rkNet20', 'rkFor20', 'rkVolRatio'].forEach(function (id) { $(id).textContent = '--'; });
      setDd('rkForeign', '資料不足（/api/institutional 無法載入）', 'missing');
      setDd('rkTrust', '資料不足', 'missing');
      setDd('rkDealer', '資料不足', 'missing');
      setDd('rkLatest', '資料不足', 'missing');
      $('rkInstDate').textContent = '--';
    } else {
      var set = function (id, v, cls) {
        var el = $(id);
        el.textContent = fmtSigned(Math.round(v)) + ' 張';
        el.className = 'chip-net-val' + (cls || '');
      };
      set('rkNet20', ins.net20, ins.net20 > 0 ? ' up' : ins.net20 < 0 ? ' down' : '');
      set('rkFor20', ins.f20, ins.f20 > 0 ? ' up' : ins.f20 < 0 ? ' down' : '');
      $('rkVolRatio').textContent = (c.last.volume / 1000 / c.avg20).toFixed(2) + ' 倍';
      setDd('rkForeign', fmtSigned(Math.round(ins.f20)) + ' 張', ins.f20 > 0 ? 'up' : ins.f20 < 0 ? 'down' : '');
      setDd('rkTrust', fmtSigned(Math.round(ins.t20)) + ' 張', ins.t20 > 0 ? 'up' : ins.t20 < 0 ? 'down' : '');
      setDd('rkDealer', fmtSigned(Math.round(ins.d20)) + ' 張', ins.d20 > 0 ? 'up' : ins.d20 < 0 ? 'down' : '');
      setDd('rkLatest', fmtSigned(Math.round(ins.latestNet)) + ' 張（外資 ' + fmtSigned(Math.round(ins.latestF)) + '）', ins.latestNet > 0 ? 'up' : ins.latestNet < 0 ? 'down' : '');
      $('rkInstDate').textContent = ins.date;
    }
    var volToday = Math.round(c.last.volume / 1000);
    setDd('rkVol', fmt(volToday) + ' 張／均量 ' + fmt(Math.round(c.avg20)) + ' 張（' + (volToday / c.avg20).toFixed(2) + ' 倍）');
    setDd('rkAtr', c.atrLast == null ? '資料不足（K 線不足 15 根）' : fmt(c.atrLast, 2) + ' 元／收盤 ' + (c.atrLast / c.last.close * 100).toFixed(2) + '%');
    setDd('rkChg20', c.chg20 == null ? '--' : fmtSigned(c.chg20, 2) + '%');
    /* 觸發的觀察項（門檻寫明，只陳述事實）。 */
    var flags = [];
    if (ins && ins.f20 < 0) flags.push('外資近 20 日淨賣超 ' + fmt(Math.round(Math.abs(ins.f20))) + ' 張');
    var vr = volToday / c.avg20;
    if (vr >= 1.5) flags.push('今日量為 20 日均量 ' + vr.toFixed(2) + ' 倍（放量，門檻 ≥1.5 倍）');
    if (vr <= 0.5) flags.push('今日量為 20 日均量 ' + vr.toFixed(2) + ' 倍（量縮，門檻 ≤0.5 倍）');
    if (c.atrLast != null && c.atrLast / c.last.close * 100 >= 5) flags.push('波動偏大：ATR 佔收盤 ' + (c.atrLast / c.last.close * 100).toFixed(2) + '%（門檻 ≥5%）');
    if ((c.last.close / c.h60 - 1) * 100 <= -10) flags.push('距 60 日高回檔 ' + fmtSigned((c.last.close / c.h60 - 1) * 100, 2) + '%（門檻逾 10%）');
    if (c.last.close < c.ma60[c.n - 1]) flags.push('現價低於 MA60（' + fmtSigned((c.last.close / c.ma60[c.n - 1] - 1) * 100, 2) + '%）');
    $('rkFlags').textContent = flags.length
      ? '觸發的觀察項（' + flags.length + ' 項）：' + flags.join('；') + '。'
      : '目前無觸發的觀察項（外資近 20 日未淨賣超、量比在 0.5–1.5 倍之間、ATR 佔收盤未達 5%、距 60 日高回檔未逾 10%、現價在 MA60 之上）。';
  }

  /* ================= 持倉警示 ================= */
  function renderPosition(c) {
    var last = c.last, n = c.n;
    var d20 = (last.close / c.ma20[n - 1] - 1) * 100;
    var d60 = (last.close / c.ma60[n - 1] - 1) * 100;
    var r60 = (last.close / c.h60 - 1) * 100;
    var r260 = (last.close / c.h260 - 1) * 100;
    var st = streak(c.closes);
    setDd('hpMa20', fmtSigned(d20, 2) + '%（MA20 ' + fmt(c.ma20[n - 1], 2) + '）', d20 > 0 ? 'up' : d20 < 0 ? 'down' : '');
    setDd('hpMa60', fmtSigned(d60, 2) + '%（MA60 ' + fmt(c.ma60[n - 1], 2) + '）', d60 > 0 ? 'up' : d60 < 0 ? 'down' : '');
    setDd('hpHigh60', fmtSigned(r60, 2) + '%（60 日高 ' + fmt(c.h60, 2) + '）', r60 < 0 ? 'down' : '');
    setDd('hpHigh260', fmtSigned(r260, 2) + '%（260 日高 ' + fmt(c.h260, 2) + '）', r260 < 0 ? 'down' : '');
    setDd('hpStreak', st === 0 ? '持平（今日與昨日收盤相同）' : '連' + (st > 0 ? '漲 ' : '跌 ') + Math.abs(st) + ' 天');
    setDd('hpChg20', c.chg20 == null ? '--' : fmtSigned(c.chg20, 2) + '%');
    var alerts = [];
    if (d20 < 0) alerts.push('現價低於 MA20（' + fmtSigned(d20, 2) + '%）');
    if (d60 < 0) alerts.push('現價低於 MA60（' + fmtSigned(d60, 2) + '%）');
    if (r60 <= -10) alerts.push('距 60 日高回檔逾 10%（' + fmtSigned(r60, 2) + '%）');
    if (st <= -3) alerts.push('連跌 ' + Math.abs(st) + ' 天（門檻 ≥3 天）');
    if (st >= 3) alerts.push('連漲 ' + st + ' 天（門檻 ≥3 天）');
    $('hpAlerts').textContent = alerts.length
      ? '觸發的警示（' + alerts.length + ' 項）：' + alerts.join('；') + '。只陳述事實與門檻，不構成買賣建議。'
      : '目前無觸發的警示（現價在 MA20／MA60 之上、距 60 日高回檔未逾 10%、連漲／連跌未達 3 天）。';
  }

  /* ================= 策略回測 ================= */
  function renderBacktest(c) {
    var b = c.bt;
    state.bt = b;
    $('btRetS').textContent = fmtSigned(b.retS, 2) + '%';
    $('btRetS').className = b.retS > 0 ? 'up' : b.retS < 0 ? 'down' : '';
    $('btRetB').textContent = fmtSigned(b.retB, 2) + '%';
    $('btRetB').className = b.retB > 0 ? 'up' : b.retB < 0 ? 'down' : '';
    $('btWin').textContent = b.winRate == null ? '無已完成交易' : b.winRate.toFixed(1) + '%（' + b.wins + ' 勝／' + b.done + ' 筆）';
    $('btWinB').textContent = '—（買進持有不交易）';
    $('btTrades').textContent = b.trades + ' 筆' + (b.openPos ? '（含未平倉 1 筆）' : '');
    $('btTradesB').textContent = '1 筆（買入持有到底）';
    $('btMddS').textContent = '-' + b.mddS.toFixed(2) + '%';
    $('btMddB').textContent = '-' + b.mddB.toFixed(2) + '%';
    $('btNote').textContent = '回測期間 ' + b.startDate + '～' + b.endDate + '（' + b.nDays + ' 個交易日，260 日 K 線自第 20 根起算）；' +
      '策略進出 ' + b.trades + ' 次、已完成 ' + b.done + ' 筆' + (b.openPos ? '、目前仍持有（未平倉 1 筆，不計入勝率）' : '、目前空手') + '。';
    drawBtChart(b);
  }
  function drawBtChart(b) {
    var cv = $('btChart');
    if (!cv) return;
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || cv.parentElement.clientWidth || 600;
    var h = 240;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.height = h + 'px';
    var ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    var padL = 52, padR = 12, padT = 12, padB = 24;
    var all = b.eqS.concat(b.eqB);
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    var span = (hi - lo) || 1;
    lo -= span * 0.08; hi += span * 0.08;
    var X = function (i) { return padL + (w - padL - padR) * i / (b.eqS.length - 1); };
    var Y = function (v) { return padT + (h - padT - padB) * (1 - (v - lo) / (hi - lo)); };
    ctx.strokeStyle = '#2b2b55'; ctx.lineWidth = 1;
    ctx.fillStyle = '#8f8fc0'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
    var g;
    for (g = 0; g <= 4; g++) {
      var v = lo + (hi - lo) * g / 4;
      var y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText((v - 100 >= 0 ? '+' : '') + (v - 100).toFixed(0) + '%', padL - 6, y + 4);
    }
    ctx.textAlign = 'left';
    ctx.fillText(b.startDate, padL + 4, h - 6);
    ctx.textAlign = 'right';
    ctx.fillText(b.endDate, w - padR - 4, h - 6);
    var line = function (arr, color) {
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
      for (var i = 0; i < arr.length; i++) {
        if (i === 0) ctx.moveTo(X(i), Y(arr[i])); else ctx.lineTo(X(i), Y(arr[i]));
      }
      ctx.stroke();
    };
    line(b.eqB, '#9aa8ff');
    line(b.eqS, '#ffd166');
    ctx.fillStyle = '#e4e4f5'; ctx.textAlign = 'left';
    ctx.fillText('策略 ' + fmtSigned(b.retS, 1) + '%', padL + 6, padT + 12);
    ctx.fillStyle = '#9aa8ff';
    ctx.fillText('買進持有 ' + fmtSigned(b.retB, 1) + '%', padL + 6, padT + 28);
  }

  /* ================= 任務報告 ================= */
  function renderTasks(c) {
    var s = state.stock;
    setDd('tkStock', s.count + ' 筆（' + s.candles[0].time_iso + '～' + s.latest.time_iso + '）');
    if (c.insti) {
      setDd('tkInsti', c.insti.count + ' 筆（' + c.insti.dateFrom + '～' + c.insti.date + '，上限 60 筆）');
    } else {
      setDd('tkInsti', '資料不足（/api/institutional 無法載入）', 'missing');
    }
    setDd('tkStocks', state.stocksCount != null ? state.stocksCount + ' 檔' : '資料不足（/api/stocks 無法載入）',
      state.stocksCount != null ? '' : 'missing');
    if (state.news) {
      var fetched = null;
      state.news.news.forEach(function (r) {
        if (r.fetched_at && (!fetched || String(r.fetched_at) > fetched)) fetched = String(r.fetched_at);
      });
      setDd('tkNews', state.news.news.length + ' 則（前 200 則' + (fetched ? '、最後抓取 ' + fetched.slice(0, 10) : '') + '）');
    } else {
      setDd('tkNews', '資料不足（/api/news 無法載入）', 'missing');
    }
    $('tkMissing').textContent = '尚無來源、故本儀表板未做的項目：融資融券（無 loader／端點）、主力分點（無來源）、個股股利（/api/exdiv 為平台 404）、ROE（需股東權益總額，DB 無 equity 欄位）、原版 AI 信心／主力語意（無模型）。缺資料就顯示不足，不編數字。';
  }

  /* ================= 下載 ================= */
  function buildCsv(c) {
    var rows = ['日期,開盤,最高,最低,收盤,成交量(張),MA5,MA20,MA60,ATR14,策略持倉'];
    var pos = c.bt.pos;
    for (var i = 0; i < c.n; i++) {
      var cd = c.cs[i];
      var num = function (v) { return v == null ? '' : Number(v).toFixed(2); };
      var held = i < 19 ? '' : (pos[i - 19] ? '1' : '0');
      rows.push([cd.time_iso, num(cd.open), num(cd.high), num(cd.low), num(cd.close),
        Math.round(cd.volume / 1000), num(c.ma5[i]), num(c.ma20[i]), num(c.ma60[i]), num(c.atr[i]), held].join(','));
    }
    return '﻿' + rows.join('\n');
  }
  function downloadBlob(text, name, type) {
    var blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    window.__othersDownloads = window.__othersDownloads || {};
    window.__othersDownloads[name] = text.length;
    return name;
  }
  function renderDownloads(c) {
    state.csvText = buildCsv(c);
    window.__othersCsv = state.csvText;
    $('dlNote').textContent = '已就緒：CSV 為 ' + state.code + ' 260 日 K 線＋MA5／MA20／MA60／ATR(14)／策略持倉（' + c.n + ' 列）；PNG 為上方回測淨值曲線圖；列印用瀏覽器列印存 PDF。離線 HTML 匯出目前不提供（本頁需即時 API 才能算數，離線存檔會是空殼）。';
  }

  function renderAll() {
    if (state.stock) renderKpis(state.stock);
    var c = calcAll();
    renderRisk(c);
    renderPosition(c);
    renderBacktest(c);
    renderTasks(c);
    renderDownloads(c);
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
  $('dlCsv').addEventListener('click', function () {
    if (!state.csvText) { toast('資料尚未載入，請稍候'); return; }
    downloadBlob(state.csvText, state.code + '-260d.csv', 'text/csv;charset=utf-8');
    toast('已下載 ' + state.code + '-260d.csv');
  });
  $('dlPng').addEventListener('click', function () {
    if (!state.bt) { toast('資料尚未載入，請稍候'); return; }
    var cv = $('btChart');
    var name = state.code + '-backtest.png';
    var a = document.createElement('a');
    a.href = cv.toDataURL('image/png');
    a.download = name;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    window.__othersDownloads = window.__othersDownloads || {};
    window.__othersDownloads[name] = a.href.length;
    toast('已下載 ' + name);
  });
  $('dlPrint').addEventListener('click', function () { window.print(); });
  $('sideNav').addEventListener('click', function (e) {
    var btn = e.target.closest('.db-nav-item');
    if (!btn) return;
    if (btn.dataset.sec === 'overview') { location.href = '/stock-dashboard'; return; }
    if (btn.dataset.sec === 'momentum') { location.href = '/stock-dashboard/momentum'; return; }
    if (btn.dataset.sec === 'kline') { location.href = '/stock-dashboard/kline'; return; }
    if (btn.dataset.sec === 'sector') { location.href = '/stock-dashboard/sector'; return; }
    if (btn.dataset.sec === 'fundamental') { location.href = '/stock-dashboard/fundamental'; return; }
    if (btn.dataset.sec === 'valuation') { location.href = '/stock-dashboard/valuation'; return; }
    if (btn.dataset.sec === 'news') { location.href = '/stock-dashboard/news'; return; }
    if (btn.disabled) { toast('「' + btn.textContent.replace('開發中', '').trim() + '」開發中，v1 共有總覽、主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒與其他 8 個區段'); return; }
    document.querySelectorAll('.db-nav-item').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
  });
  window.addEventListener('resize', function () {
    if (state.stock) renderAll();
  });

  /* ================= 啟動 ================= */
  $('tickerInput').value = startCode;
  loadStocksList().finally(function () { loadAll(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
