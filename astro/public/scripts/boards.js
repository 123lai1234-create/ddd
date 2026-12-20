/* ═══════════════════════════════════════════════
   boards.js — 我的看板(三合一)
   資料打 LINE 機器人後端彙整的公開唯讀 API:
     小鎮  GET https://line-bot-api-sxhz.onrender.com/api/town/state
     生活  GET https://line-bot-api-sxhz.onrender.com/api/life
     行程  GET /api/boards/today(同源 Pages Function:先驗站台登入,
           再帶 X-Boards-Secret 轉打後端——行程是隱私資料不直打)
   Render 免費層會冷啟動(最久約 1 分鐘):抓取逾時設 60 秒,
   6 秒沒回就提示「伺服器喚醒中」,失敗給重試鈕,不白屏。
   ?only=town|life|today → 只顯示該看板並換 document.title,
   方便分別「加到主畫面」當獨立小工具。
   自動刷新:小鎮/行程 60 秒、生活 5 分鐘。
   ═══════════════════════════════════════════════ */
(function () {
  'use strict';

  var API = 'https://line-bot-api-sxhz.onrender.com';
  var FETCH_TIMEOUT_MS = 60000;
  var SLOW_HINT_MS = 6000;

  var BOARDS = {
    town: { title: '小鎮現況 | 不說', url: API + '/api/town/state', refreshMs: 60000 },
    life: { title: '生活資訊 | 不說', url: API + '/api/life', refreshMs: 300000 },
    today: { title: '今日行程 | 不說', url: '/api/boards/today', refreshMs: 60000 },
  };

  var params = new URLSearchParams(location.search);
  var only = params.get('only');
  if (!only || !BOARDS[only]) only = null;

  if (only) {
    document.title = BOARDS[only].title;
    document.body.classList.add('boards-only');
    var head = document.getElementById('boardsHead');
    if (head) head.hidden = true;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtClock(d) {
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }

  function fetchJson(url) {
    var ctrl = 'AbortController' in window ? new AbortController() : null;
    var timeout = setTimeout(function () { if (ctrl) ctrl.abort(); }, FETCH_TIMEOUT_MS);
    return fetch(url, ctrl ? { signal: ctrl.signal } : {})
      .then(function (res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      })
      .finally(function () { clearTimeout(timeout); });
  }

  // ── 小鎮 ──────────────────────────────────────────
  function renderTown(body, data) {
    if (!data || data.enabled === false || !data.state) {
      body.innerHTML = '<p class="board-empty">AI 小鎮尚未啟用。</p>';
      return;
    }
    var s = data.state;
    var html = '';
    html += '<div class="board-big">' + esc(s.time || '') + '</div>';
    var residents = (s.residents || []).slice(0, 5);
    if (residents.length) {
      html += '<ul class="board-list">';
      residents.forEach(function (r) {
        html += '<li><span class="board-item-main">' + esc(r.name) +
          ' <span class="board-item-sub">' + esc(r.job || '') + '</span></span>' +
          '<span class="board-item-note">' + esc(r.place || '') + '・' + esc(r.activity || '') + '</span>' +
          '<span class="board-item-money">$' + esc(r.money != null ? r.money : '—') + '</span></li>';
      });
      html += '</ul>';
    }
    var anns = s.announcements || [];
    if (anns.length) {
      var a = anns[anns.length - 1];
      html += '<div class="board-note"><span class="board-note-tag">最新公告</span>' +
        esc(a.text || '') + ' <span class="board-item-sub">' + esc(a.time || '') + '</span></div>';
    }
    var tail = s.events_tail || [];
    if (tail.length) {
      html += '<div class="board-note board-note-soft">' + esc(tail[tail.length - 1].text || '') + '</div>';
    }
    body.innerHTML = html || '<p class="board-empty">小鎮暫時沒有資料。</p>';
  }

  // ── 生活 ──────────────────────────────────────────
  function renderLife(body, data) {
    if (!data) { body.innerHTML = '<p class="board-empty">暫時無法取得,請稍後再試。</p>'; return; }
    var rows = '';
    if (data.weather && data.weather.slots && data.weather.slots.length) {
      var w = data.weather.slots[0];
      rows += '<div class="board-row"><span class="board-row-label">天氣</span><span class="board-row-main">' +
        esc(w.wx) + ' ' + esc(w.minT) + '–' + esc(w.maxT) + '°C' +
        (w.pop != null ? '・降雨 ' + esc(w.pop) + '%' : '') +
        '</span><span class="board-row-sub">' + esc(data.weather.county || '') + ' ' + esc(w.label || '') + '</span></div>';
    }
    if (data.aqi && data.aqi.worst) {
      rows += '<div class="board-row"><span class="board-row-label">空氣</span><span class="board-row-main">AQI ' +
        esc(data.aqi.worst.aqi) + '（' + esc(data.aqi.worst.status) + '）</span>' +
        '<span class="board-row-sub">' + esc(data.aqi.worst.site || '') + '站</span></div>';
    }
    if (data.fx && data.fx.rates) {
      var picks = data.fx.rates.filter(function (r) { return r.code === 'USD' || r.code === 'JPY'; });
      picks.forEach(function (r) {
        rows += '<div class="board-row"><span class="board-row-label">匯率</span><span class="board-row-main">' +
          esc(r.name) + ' ' + (r.unit > 1 ? esc(r.unit) + ' = ' : '= ') + esc(Number(r.twd).toFixed(r.unit > 1 ? 2 : 3)) + ' 台幣</span>' +
          '<span class="board-row-sub">' + esc(r.code) + '</span></div>';
      });
    }
    if (data.invoice) {
      rows += '<div class="board-row"><span class="board-row-label">發票</span><span class="board-row-main">' +
        esc(data.invoice.title) + '</span>' +
        '<span class="board-row-sub">特別獎 ' + esc(data.invoice.special) + '</span></div>';
    }
    body.innerHTML = rows || '<p class="board-empty">暫時無法取得,請稍後再試。</p>';
  }

  // ── 今日行程 ──────────────────────────────────────
  function renderToday(body, data) {
    var events = (data && data.events) || [];
    if (!events.length) {
      body.innerHTML = '<p class="board-empty board-empty-big">今天沒有行程</p>';
      return;
    }
    var now = Date.now();
    var sorted = events.slice().sort(function (a, b) {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return String(a.start || '').localeCompare(String(b.start || ''));
    });
    // 下一件事:第一個還沒結束的有時間事件(進行中也算)
    var nextIdx = -1;
    for (var i = 0; i < sorted.length; i++) {
      var ev = sorted[i];
      if (ev.allDay) continue;
      var endMs = ev.end ? new Date(ev.end).getTime() : (ev.start ? new Date(ev.start).getTime() : 0);
      if (endMs > now) { nextIdx = i; break; }
    }
    var html = '<ul class="board-timeline">';
    sorted.forEach(function (ev, idx) {
      var timeLabel;
      if (ev.allDay) {
        timeLabel = '全天';
      } else {
        timeLabel = ev.start ? fmtClock(new Date(ev.start)) : '';
        if (ev.end && ev.start && String(ev.end).slice(0, 10) === String(ev.start).slice(0, 10)) {
          timeLabel += '–' + fmtClock(new Date(ev.end));
        }
      }
      var cls = '';
      var badge = '';
      if (idx === nextIdx) {
        cls = ' is-next';
        var startMs = ev.start ? new Date(ev.start).getTime() : 0;
        badge = startMs <= now ? '進行中' : '下一件事';
      } else if (!ev.allDay && ev.end && new Date(ev.end).getTime() <= now) {
        cls = ' is-past';
      }
      html += '<li class="board-tl-item' + cls + '">' +
        '<span class="board-tl-time">' + esc(timeLabel) + '</span>' +
        '<span class="board-tl-main">' + esc(ev.title) +
        (ev.location ? '<span class="board-item-sub"> 📍' + esc(ev.location) + '</span>' : '') +
        (badge ? '<span class="board-next-badge">' + badge + '</span>' : '') +
        '</span></li>';
    });
    html += '</ul>';
    body.innerHTML = html;
  }

  var RENDER = { town: renderTown, life: renderLife, today: renderToday };

  function makeLoader(key) {
    var card = document.querySelector('[data-board="' + key + '"]');
    if (!card) return null;
    var status = card.querySelector('[data-role="status"]');
    var body = card.querySelector('[data-role="body"]');
    var retry = card.querySelector('[data-role="retry"]');
    var loading = false;
    function load() {
      if (loading) return;
      loading = true;
      retry.hidden = true;
      status.textContent = '載入中…';
      var slow = setTimeout(function () {
        status.textContent = '伺服器可能正在喚醒（免費方案休眠中），請稍候…';
      }, SLOW_HINT_MS);
      fetchJson(BOARDS[key].url).then(function (data) {
        clearTimeout(slow);
        loading = false;
        RENDER[key](body, data);
        status.textContent = '更新於 ' + fmtClock(new Date());
      }).catch(function () {
        clearTimeout(slow);
        loading = false;
        status.textContent = '資料抓取失敗，可能是伺服器正在喚醒。';
        retry.hidden = false;
      });
    }
    retry.addEventListener('click', load);
    return load;
  }

  var loaders = {};
  Object.keys(BOARDS).forEach(function (key) {
    var card = document.querySelector('[data-board="' + key + '"]');
    if (!card) return;
    if (only && key !== only) { card.hidden = true; return; }
    if (only) {
      var solo = card.querySelector('[data-role="solo"]');
      if (solo) { solo.setAttribute('href', '/boards'); solo.textContent = '← 全部看板'; }
    }
    var load = makeLoader(key);
    if (load) {
      loaders[key] = load;
      load();
      setInterval(load, BOARDS[key].refreshMs);
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    Object.keys(loaders).forEach(function (key) { loaders[key](); });
  });
})();
