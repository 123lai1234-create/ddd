/* 台股 AI 儀表板 v1（新聞情緒，面板 33）— 純前端、零外部請求（除股票 API 外）、無第三方圖表庫。
 * 資料：
 *   33 新聞情緒：/api/news?limit=200（knowledge_library，record_type='news'，
 *      Google News RSS 由 loadMacroNews 抓回），本機以標題或查詢詞含代號／中文名
 *      過濾出個股相關新聞；情緒為標題關鍵字規則版（見下方 POS/NEG），非 ML 模型。
 *   33b 大盤新聞：同一新聞庫最新 10 則（依 published_at 排序，不分個股）。
 *   KPI：/api/stock/<代號>?days=5（收盤／漲跌／量／開高低／日期／筆數）。
 * 重要限制（見 REPORT.md 新聞情緒一節）：
 *   - 新聞庫由 loadMacroNews 抓回（/api/news?limit=200，本頁只取前 200 則）；
 *     則數與最後抓取日由實際資料算出、顯示於橫幅與資料限制說明，不寫死
 *     （2026-12-02 重抓 339 則後庫已新鮮；寫死會在重抓後與橫幅矛盾）。
 *   - /api/news/<代號> 在 Vercel 是平台 404（多段路徑無 rewrite）；本頁改抓單段
 *     /api/news 再本機過濾，結果比該端點的 query_term 比對更完整。
 *   - loader 查詢清單已有 3 個個股查詢（台積電 2330、聯發科 2454、鴻海 2317，
 *     2026-12-02 加）；其餘個股只靠大盤新聞標題偶然提及。summary_text 為 RSS 連結雜訊，不顯示。
 * 測試覆寫（僅供本機驗證）：?api=<API base>&stocksApi=<Vercel base>。
 * 規則：個股不 fallback Yahoo；回應須 d.code === ticker 且 count > 0（stock）；
 * 不編數字、不寫死標題。
 * 公式與校準見 REPORT.md（新聞情緒一節）。
 */
(function () {
  'use strict';

  var API = 'https://donttalk.vercel.app';
  var VERCEL = 'https://donttalk.vercel.app';
  var DAYS = 5;
  var NEWS_LIMIT = 200;
  var LIST_N = 10;

  var qs = new URLSearchParams(location.search);
  var apiBase = (qs.get('api') || API).replace(/\/+$/, '');
  var stocksBase = (qs.get('stocksApi') || VERCEL).replace(/\/+$/, '');
  var startCode = (qs.get('code') || '2330').replace(/[^0-9]/g, '').slice(0, 6) || '2330';

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    code: startCode, name: null, stock: null, news: null,
    list: null, loading: false
  };

  /* ================= 情緒規則（標題關鍵字計分，非模型） ================= */
  var POS = ['漲', '創新高', '成長', '回升', '突破', '強勁', '利多', '受惠', '擴產',
    '獲利', '買超', '看好', '調升', '上調', '優於預期', '漲停', '大漲',
    '飆漲', '創高', '走揚', '攻頂', '亮燈', '領軍', '拉抬', '季增', '年增',
    '新高', '強漲', '收高'];
  var NEG = ['跌', '下滑', '衰退', '利空', '虧損', '砍單', '降價', '疲弱', '重挫',
    '暴跌', '跌停', '看空', '調降', '下修', '遜於預期', '失守', '破底',
    '賣超', '走弱', '回檔', '慘', '挫'];
  function sentScore(title) {
    var p = 0, n = 0, i;
    for (i = 0; i < POS.length; i++) if (title.indexOf(POS[i]) !== -1) p++;
    for (i = 0; i < NEG.length; i++) if (title.indexOf(NEG[i]) !== -1) n++;
    return p - n;
  }
  function sentLabel(title) {
    var s = sentScore(title);
    return s > 0 ? '利多' : (s < 0 ? '利空' : '中性');
  }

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
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function taipei(iso) {
    /* 新聞時間一律顯示台北時間（UTC+8），不隨瀏覽器時區變動（本機 harness 為 UTC）。 */
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    return new Date(d.getTime() + 8 * 3600 * 1000);
  }
  function fmtDate(iso) {
    if (!iso) return '--';
    var t = taipei(iso);
    if (!t) return String(iso).slice(0, 10);
    return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate()) + ' ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
  }
  function fmtDateShort(iso) {
    if (!iso) return '--';
    var t = taipei(iso);
    if (!t) return String(iso).slice(0, 10);
    return pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate()) + ' ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
  }
  function sourceOf(title) {
    /* 標題尾綴「 - 出處」拆出出處；無尾綴則為空。 */
    var i = String(title || '').lastIndexOf(' - ');
    if (i === -1) return '';
    var src = String(title).slice(i + 3).trim();
    return src.length <= 24 ? src : '';
  }
  function titleText(title) {
    /* 顯示用標題：去掉尾綴「 - 出處」（出處另放），無尾綴則原樣。 */
    var src = sourceOf(title);
    if (!src) return String(title || '');
    return String(title).slice(0, String(title).lastIndexOf(' - ')).trim();
  }
  function safeUrl(u) {
    return (typeof u === 'string' && /^https:\/\//.test(u)) ? u : '';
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
    setStatus('載入 ' + code + ' 新聞情緒資料…');
    var stockP = fetchJSON(apiBase + '/api/stock/' + encodeURIComponent(code) + '?days=' + DAYS + '&_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true) throw new Error('日K 後端回應異常');
        if (d.code !== code) throw new Error('日K 回應代號不符（' + String(d.code) + '）');
        if (!d.count || !d.candles || !d.candles.length || !d.latest) throw new Error('此股票尚無 K 線資料');
        return d;
      });
    var newsP = fetchJSON(apiBase + '/api/news?limit=' + NEWS_LIMIT + '&_=' + Date.now(), 60000)
      .then(function (d) {
        if (!d || d.ok !== true || !Array.isArray(d.news)) throw new Error('無新聞資料');
        return d;
      });
    return Promise.allSettled([stockP, newsP]).then(function (rs) {
      var errs = [];
      state.code = code;
      if (rs[0].status === 'fulfilled') { state.stock = rs[0].value; state.name = (state.list && state.list[code]) || rs[0].value.latest.name || code; }
      else { state.stock = null; errs.push('日K：' + rs[0].reason.message); }
      if (rs[1].status === 'fulfilled') state.news = rs[1].value; else { state.news = null; errs.push('新聞：' + rs[1].reason.message); }
      if (!state.stock) throw new Error(errs.join('；') || '載入失敗');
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

  /* ================= KPI（與總覽／K線／星鏈／基本面／財報估值同口徑，日K） ================= */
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

  /* ================= 33 新聞情緒 ================= */
  function matchRows() {
    if (!state.news || !Array.isArray(state.news.news)) return [];
    var name = state.name || state.code;
    var code = state.code;
    return state.news.news.filter(function (r) {
      var t = r.title || '', q = r.query_term || '';
      return t.indexOf(name) !== -1 || t.indexOf(code) !== -1 ||
        q.indexOf(name) !== -1 || q.indexOf(code) !== -1;
    }).sort(function (a, b) {
      return String(b.published_at || '') < String(a.published_at || '') ? -1 : 1;
    });
  }
  function newsItemHtml(r) {
    var t = r.title || '';
    var lb = sentLabel(t);
    var url = safeUrl(r.record_url);
    var cls = lb === '利多' ? 'up' : lb === '利空' ? 'down' : '';
    var inner = '<span class="news-badge ' + cls + '">' + lb + '</span>' +
      '<span class="news-date">' + esc(fmtDateShort(r.published_at)) + '</span>' +
      '<span class="news-title">' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(titleText(t)) + '</a>' : esc(titleText(t))) + '</span>' +
      (sourceOf(t) ? '<span class="news-src">' + esc(sourceOf(t)) + '</span>' : '');
    return '<li class="news-item">' + inner + '</li>';
  }
  function renderNews() {
    var rows = matchRows();
    var warn = $('newsWarn');
    var all = (state.news && Array.isArray(state.news.news)) ? state.news.news : [];
    var fetched = null;
    all.forEach(function (r) {
      if (r.fetched_at && (!fetched || String(r.fetched_at) > fetched)) fetched = String(r.fetched_at);
    });
    var days = null;
    if (fetched) {
      var fd = new Date(fetched);
      if (!isNaN(fd.getTime())) days = Math.max(0, Math.round((Date.now() - fd.getTime()) / 86400000));
    }
    if (!state.news) {
      warn.textContent = '新聞資料不足（/api/news 無法載入）。';
      warn.className = 'news-warn err';
      $('nwLimits').textContent = '資料限制：新聞來自 knowledge_library（Google News RSS 由 loadMacroNews 抓回），目前無法載入（/api/news 失敗）。';
    } else if (fetched) {
      warn.textContent = '注意：新聞資料最後抓取 ' + fetched.slice(0, 10) + '（Google News RSS 存入 knowledge_library）' +
        (days == null ? '' : '，距今約 ' + days + ' 天未更新') + '；標題日期非即時新聞，判讀時請以日期為準。';
      warn.className = 'news-warn';
    } else {
      warn.textContent = '新聞資料抓取時間不明，請以各標題日期為準。';
      warn.className = 'news-warn';
    }
    // 資料限制說明：則數與抓取日期由實際載入的資料算出，不寫死（寫死會在重抓後
    // 與橫幅矛盾，例如 2026-12-02 重抓後仍寫「200 則、2026-10-01」）。
    if (state.news) {
      $('nwLimits').textContent = '資料限制：新聞來自 knowledge_library（Google News RSS 由 loadMacroNews 抓回），本次載入 ' + all.length + ' 則' +
        (fetched ? '、最後抓取 ' + fetched.slice(0, 10) + (days == null ? '' : '（距今約 ' + days + ' 天）') : '、抓取時間不明') +
        '；個股相關以標題或查詢詞含代號／中文名為準，loader 的查詢清單已有 3 個個股查詢（台積電 2330、聯發科 2454、鴻海 2317），其餘個股只靠台股大盤新聞標題偶然提及，覆蓋較薄。要新鮮的個股新聞，需重觸發 /api/admin/load/macro_news。另：/api/news/<代號> 在 Vercel 是平台 404（多段路徑無 rewrite），本頁改抓單段 /api/news 再本機過濾，結果比該端點的 query_term 比對更完整。';
    }
    var set = function (id, txt, cls) {
      var el = $(id);
      el.textContent = txt;
      if (cls) el.className = 'chip-net-val ' + cls;
    };
    var bar = $('sentBar');
    var list = $('newsList');
    if (!state.news) {
      ['nwCount', 'nwPos', 'nwNeu', 'nwNeg', 'nwNet', 'nwJudge'].forEach(function (id) { $(id).textContent = '--'; });
      bar.innerHTML = '<div class="news-bar-empty">資料不足</div>';
      list.innerHTML = '<li class="peer-empty">資料不足</li>';
      $('nwNote').textContent = '新聞情緒資料不足（/api/news 無法載入）。';
      return;
    }
    var pos = 0, neu = 0, neg = 0, net = 0;
    rows.forEach(function (r) {
      var lb = sentLabel(r.title || '');
      if (lb === '利多') pos++;
      else if (lb === '利空') neg++;
      else neu++;
      net += sentScore(r.title || '');
    });
    var judge = pos > neg ? '利多' : (neg > pos ? '利空' : '中性');
    set('nwCount', fmt(rows.length) + ' 則', '');
    set('nwPos', fmt(pos) + ' 則', pos ? 'up' : '');
    set('nwNeu', fmt(neu) + ' 則', '');
    set('nwNeg', fmt(neg) + ' 則', neg ? 'down' : '');
    set('nwNet', fmtSigned(net), net > 0 ? 'up' : net < 0 ? 'down' : '');
    set('nwJudge', judge, judge === '利多' ? 'up' : judge === '利空' ? 'down' : '');
    if (!rows.length) {
      bar.innerHTML = '<div class="news-bar-empty">無相關新聞</div>';
      list.innerHTML = '<li class="peer-empty">此股票在新聞庫內無相關新聞（標題或查詢詞未提及代號／中文名）。新聞庫查詢清單已有 3 個個股查詢（台積電 2330、聯發科 2454、鴻海 2317），其餘個股覆蓋較薄；要補覆蓋需把個股查詢加入 loader 清單並重抓。</li>';
      $('nwNote').textContent = '相關新聞 0 則：標題或查詢詞皆未提及 ' + state.code + '／' + (state.name || state.code) + '，情緒無法判讀。';
      return;
    }
    var total = rows.length;
    var seg = function (n, cls) {
      if (!n) return '';
      return '<div class="news-bar-seg ' + cls + '" style="width:' + (n / total * 100).toFixed(1) + '%"></div>';
    };
    bar.innerHTML = seg(pos, 'pos') + seg(neu, 'neu') + seg(neg, 'neg');
    var pubs = rows.map(function (r) { return String(r.published_at || ''); }).filter(Boolean).sort();
    list.innerHTML = rows.slice(0, LIST_N).map(newsItemHtml).join('');
    $('nwNote').textContent = '相關新聞共 ' + rows.length + ' 則（標題日期 ' +
      (pubs.length ? pubs[0].slice(0, 10) + '～' + pubs[pubs.length - 1].slice(0, 10) : '--') +
      '），利多 ' + pos + ' 則／中性 ' + neu + ' 則／利空 ' + neg + ' 則，淨情緒分 ' + fmtSigned(net) +
      '，研判 ' + judge + '。下方列出最新 ' + Math.min(LIST_N, rows.length) + ' 則（依發布時間排序）。';
  }

  /* ================= 33b 大盤新聞 ================= */
  function renderMarket() {
    var list = $('mktList');
    if (!state.news || !Array.isArray(state.news.news) || !state.news.news.length) {
      list.innerHTML = '<li class="peer-empty">資料不足</li>';
      $('mktNote').textContent = '大盤新聞資料不足（/api/news 無法載入）。';
      return;
    }
    var rows = state.news.news.slice().sort(function (a, b) {
      return String(b.published_at || '') < String(a.published_at || '') ? -1 : 1;
    }).slice(0, LIST_N);
    list.innerHTML = rows.map(newsItemHtml).join('');
    var pubs = rows.map(function (r) { return String(r.published_at || ''); }).filter(Boolean).sort();
    $('mktNote').textContent = '最新 ' + rows.length + ' 則（標題日期 ' +
      (pubs.length ? pubs[0].slice(0, 10) + '～' + pubs[pubs.length - 1].slice(0, 10) : '--') +
      '），依發布時間排序；庫內共 ' + state.news.news.length + ' 則。';
  }

  function renderAll() {
    if (state.stock) renderKpis(state.stock);
    renderNews();
    renderMarket();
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
    if (btn.dataset.sec === 'fundamental') { location.href = '/stock-dashboard/fundamental'; return; }
    if (btn.dataset.sec === 'valuation') { location.href = '/stock-dashboard/valuation'; return; }
    if (btn.dataset.sec === 'others') { location.href = '/stock-dashboard/others'; return; }
    if (btn.disabled) { toast('「' + btn.textContent.replace('開發中', '').trim() + '」開發中，v1 共有總覽、主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒與其他 8 個區段'); return; }
    document.querySelectorAll('.db-nav-item').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
  });
  window.addEventListener('resize', function () {
    if (state.stock || state.news) renderAll();
  });

  /* ================= 啟動 ================= */
  $('tickerInput').value = startCode;
  loadStocksList().finally(function () { loadAll(startCode).catch(function () { /* 錯誤已顯示 */ }); });
})();
