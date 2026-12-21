/* ═══════════════════════════════════════════════
   life.js — 生活看板
   資料打 LINE 機器人後端彙整的公開唯讀 API:
     GET https://line-bot-api-sxhz.onrender.com/api/life?county=臺北市
   Render 免費層會冷啟動(最久約 1 分鐘):抓取逾時設 60 秒,
   6 秒沒回就提示「伺服器喚醒中」,失敗給重試鈕,不白屏。
   任一區塊為 null → 該卡顯示「暫時無法取得」,不拖累整頁。
   ═══════════════════════════════════════════════ */
(function () {
  'use strict';

  var API = 'https://line-bot-api-sxhz.onrender.com/api/life';
  var COUNTIES = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市'];
  var FETCH_TIMEOUT_MS = 60000;
  var SLOW_HINT_MS = 6000;

  var county = '臺北市';
  var els = {
    counties: document.getElementById('lifeCounties'),
    refresh: document.getElementById('lifeRefresh'),
    updated: document.getElementById('lifeUpdated'),
    alert: document.getElementById('lifeAlert'),
    status: document.getElementById('lifeStatus'),
    statusText: document.getElementById('lifeStatusText'),
    retry: document.getElementById('lifeRetry'),
    grid: document.getElementById('lifeGrid'),
  };
  if (!els.grid) return;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtNum(n) {
    if (n == null || !isFinite(n)) return '—';
    if (Math.abs(n) >= 100) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (Math.abs(n) >= 10) return String(Number(n.toFixed(3)));
    return String(Number(n.toFixed(4)));
  }

  function cardBody(id) {
    var card = document.getElementById(id);
    return card ? card.querySelector('[data-role="body"]') : null;
  }

  function setEmpty(id) {
    var body = cardBody(id);
    if (body) body.innerHTML = '<p class="life-empty">暫時無法取得,請稍後再試。</p>';
  }

  function renderWeather(d) {
    var body = cardBody('cardWeather');
    if (!body) return;
    if (!d.weather || !d.weather.slots || d.weather.slots.length === 0) { setEmpty('cardWeather'); return; }
    var now = d.weather.slots[0];
    var next = d.weather.slots[1];
    var html = '<div class="life-wx-now">' + esc(now.wx) + '</div>';
    var meta = [];
    if (now.minT != null && now.maxT != null) meta.push(now.minT + ' ~ ' + now.maxT + ' °C');
    if (now.pop != null) meta.push('降雨機率 ' + now.pop + '%');
    html += '<div class="life-wx-meta">' + esc(now.label) + (meta.length ? '・' + esc(meta.join('・')) : '') + '</div>';
    if (next) {
      var nmeta = [];
      if (next.minT != null && next.maxT != null) nmeta.push(next.minT + ' ~ ' + next.maxT + ' °C');
      if (next.pop != null) nmeta.push('降雨 ' + next.pop + '%');
      html += '<div class="life-wx-next">下一時段（' + esc(next.label) + '）:<b>' + esc(next.wx) + '</b>' +
        (nmeta.length ? '・' + esc(nmeta.join('・')) : '') + '</div>';
    }
    body.innerHTML = html;
  }

  function renderQuake(d) {
    var body = cardBody('cardQuake');
    if (!body) return;
    if (!d.quake) { body.innerHTML = '<p class="life-empty">最近沒有顯著有感地震報告。</p>'; return; }
    var q = d.quake;
    var html = '';
    if (q.magnitude != null) html += '<div class="life-quake-mag">M ' + esc(q.magnitude) + '</div>';
    if (q.location) html += '<div class="life-quake-loc">' + esc(q.location) + '</div>';
    if (q.originTime) html += '<div class="life-quake-row">時間:' + esc(q.originTime) + (q.depthKm != null ? '・深度 ' + esc(q.depthKm) + ' 公里' : '') + '</div>';
    if (q.topIntensity && q.topIntensity.length) {
      html += '<div class="life-quake-row">最大震度:' +
        q.topIntensity.map(function (a) { return esc(a.county) + ' ' + esc(a.intensity) + ' 級'; }).join('、') + '</div>';
    }
    body.innerHTML = html;
  }

  function renderAqi(d) {
    var body = cardBody('cardAqi');
    if (!body) return;
    if (!d.aqi) { setEmpty('cardAqi'); return; }
    var a = d.aqi;
    var cls = a.worst.aqi <= 50 ? 'life-aqi-good' : a.worst.aqi <= 100 ? 'life-aqi-mid' : 'life-aqi-bad';
    var html = '<div class="life-aqi-main"><span class="life-aqi-num ' + cls + '">' + esc(a.worst.aqi) + '</span>' +
      '<span>' + esc(a.worst.site) + '測站・' + esc(a.worst.status) +
      (a.worst.pm25 != null ? '・PM2.5 ' + esc(a.worst.pm25) : '') + '</span></div>';
    if (a.stations && a.stations.length > 1) {
      html += '<div class="life-aqi-list">' + a.stations.map(function (s) {
        return '<div><span>' + esc(s.site) + '</span><span>AQI ' + esc(s.aqi) + '（' + esc(s.status) + '）</span></div>';
      }).join('') + '</div>';
    }
    if (a.advice) html += '<div class="life-aqi-advice">' + esc(a.advice) + '</div>';
    if (a.publishTime) html += '<div class="life-quake-row">資料時間:' + esc(a.publishTime) + '</div>';
    body.innerHTML = html;
  }

  function renderFx(d) {
    var body = cardBody('cardFx');
    if (!body) return;
    if (!d.fx || !d.fx.rates || d.fx.rates.length === 0) { setEmpty('cardFx'); return; }
    body.innerHTML = d.fx.rates.map(function (r) {
      return '<div class="life-fx-row"><span class="life-fx-name">' + esc(r.flag) + ' ' + esc(r.name) + ' ' + esc(r.code) + '</span>' +
        '<span class="life-fx-val">' + esc(r.unit) + ' ' + esc(r.code) + ' ≈ ' + esc(fmtNum(r.twd)) + ' 台幣</span></div>';
    }).join('');
  }

  function renderInvoice(d) {
    var body = cardBody('cardInvoice');
    if (!body) return;
    if (!d.invoice) { setEmpty('cardInvoice'); return; }
    var inv = d.invoice;
    var html = '<p style="margin-bottom:12px;color:var(--life-ink)">' + esc(inv.title) + ' 中獎號碼</p>';
    html += '<div class="life-inv-grid">' +
      '<div class="life-inv-box"><div class="k">特別獎（1000 萬）</div><div class="v gold">' + esc(inv.special) + '</div></div>' +
      '<div class="life-inv-box"><div class="k">特獎（200 萬）</div><div class="v">' + esc(inv.grand) + '</div></div>' +
      '<div class="life-inv-box"><div class="k">頭獎（20 萬）</div><div class="v life-inv-first">' +
      (inv.first || []).map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('') + '</div></div>' +
      '</div>';
    html += '<p style="margin-top:10px;font-size:.85rem">頭獎末三碼相同也有六獎 200 元。</p>';
    body.innerHTML = html;
  }

  function renderAlerts(d) {
    if (d.alerts && d.alerts.length) {
      els.alert.hidden = false;
      els.alert.textContent = '⚠️ ' + d.county + '目前警特報:' +
        d.alerts.map(function (w) { return w.phenomena + w.significance; }).join('、') + '（中央氣象署）';
    } else {
      els.alert.hidden = true;
      els.alert.textContent = '';
    }
  }

  function render(d) {
    document.querySelectorAll('[data-role="county-name"]').forEach(function (n) {
      n.textContent = '・' + d.county;
    });
    renderWeather(d);
    renderQuake(d);
    renderAqi(d);
    renderFx(d);
    renderInvoice(d);
    renderAlerts(d);
    var t = new Date(d.generatedAt);
    els.updated.textContent = '最後更新:' + (isNaN(t.getTime()) ? '—' :
      t.toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' }));
    els.status.hidden = true;
    els.grid.hidden = false;
  }

  function setLoading(slow) {
    els.status.hidden = false;
    els.grid.hidden = true;
    els.retry.hidden = true;
    els.statusText.textContent = slow
      ? '伺服器可能正在喚醒（免費方案休眠中），請稍候…'
      : '正在抓取最新資料…';
  }

  function setError() {
    els.status.hidden = false;
    els.grid.hidden = true;
    els.retry.hidden = false;
    els.statusText.textContent = '資料抓取失敗,可能是伺服器正在喚醒,請按重試。';
    els.updated.textContent = '載入失敗';
  }

  function load() {
    setLoading(false);
    var slowTimer = setTimeout(function () {
      if (!els.grid.hidden) return;
      if (!els.status.hidden) setLoading(true);
    }, SLOW_HINT_MS);
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timeout = setTimeout(function () { if (ctrl) ctrl.abort(); }, FETCH_TIMEOUT_MS);
    fetch(API + '?county=' + encodeURIComponent(county), ctrl ? { signal: ctrl.signal } : {})
      .then(function (res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      })
      .then(function (d) { render(d); })
      .catch(function () { setError(); })
      .finally(function () {
        clearTimeout(slowTimer);
        clearTimeout(timeout);
      });
  }

  // 縣市切換鈕
  COUNTIES.forEach(function (c) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'life-county-btn';
    btn.textContent = c;
    btn.setAttribute('aria-pressed', c === county ? 'true' : 'false');
    btn.addEventListener('click', function () {
      if (county === c) return;
      county = c;
      els.counties.querySelectorAll('.life-county-btn').forEach(function (b) {
        b.setAttribute('aria-pressed', b.textContent === c ? 'true' : 'false');
      });
      load();
    });
    els.counties.appendChild(btn);
  });
  els.refresh.addEventListener('click', load);
  els.retry.addEventListener('click', load);

  load();
})();
