/* ╔══════════════════════════════════════════════════════════════╗
   ║  🤿 Diving Charts — 純 SVG 動態視覺化(零依賴)               ║
   ║  1. 波浪背景動畫  2. 指標儀表板  3. 互動羅盤               ║
   ║  4. 時序圖  5. 季節雷達圖  6. 進場動畫                      ║
   ╚══════════════════════════════════════════════════════════════╝ */

(function () {
  'use strict';

  /* ─────────────────────────────────────────────────────────────
     0. 工具:數值 tween 動畫
     ───────────────────────────────────────────────────────────── */
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  function tween(from, to, duration, onUpdate, onDone) {
    const start = performance.now();
    function frame(now) {
      const t = Math.min(1, (now - start) / duration);
      onUpdate(from + (to - from) * easeOutCubic(t), t);
      if (t < 1) requestAnimationFrame(frame);
      else onDone && onDone();
    }
    requestAnimationFrame(frame);
  }

  /* ─────────────────────────────────────────────────────────────
     1. 波浪背景(插在 .dive-hero 內)
     ───────────────────────────────────────────────────────────── */
  function mountWaves() {
    const hero = document.querySelector('.dive-hero');
    if (!hero || hero.querySelector('.hero-waves')) return;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'hero-waves');
    svg.setAttribute('viewBox', '0 0 1200 200');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = `
      <defs>
        <linearGradient id="waveGrad" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="#58d7ff" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="#58d7ff" stop-opacity="0.02"/>
        </linearGradient>
        <linearGradient id="waveGrad2" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="#3fb950" stop-opacity="0.25"/>
          <stop offset="100%" stop-color="#3fb950" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <path class="wave-back" fill="url(#waveGrad)"
            d="M0,100 Q300,60 600,100 T1200,100 V200 H0 Z"/>
      <path class="wave-front" fill="url(#waveGrad2)"
            d="M0,120 Q300,90 600,120 T1200,120 V200 H0 Z"/>
      <!-- 浮標 -->
      <g class="buoy" transform="translate(800,90)">
        <circle r="6" fill="#f85149"/>
        <line x1="0" y1="-6" x2="0" y2="-22" stroke="#f85149" stroke-width="1.5" opacity="0.6"/>
        <path d="M-5,-22 L5,-22 L0,-30 Z" fill="#f85149"/>
      </g>
    `;
    hero.appendChild(svg);
  }

  /* ─────────────────────────────────────────────────────────────
     2. 動態指標儀表板(8 個指標 → GO/CAUTION/NO-GO 條 + 大數字)
     ───────────────────────────────────────────────────────────── */
  // 全台潛點（CWA 資料浮標，2026-12-28 逐站實測 ChartData_48hr 有資料）
  // facing = 該潛點海岸朝向（度，風從此方向吹來＝迎岸風）
  const SITES = [
    { id: '46694A', name: '龍洞', area: '東北角', facing: 90 },
    { id: 'OAC004', name: '潮境', area: '基隆', facing: 45 },
    { id: 'C6AH2', name: '富貴角', area: '北海岸', facing: 0 },
    { id: '46706A', name: '蘇澳', area: '宜蘭', facing: 90 },
    { id: '46699A', name: '花蓮', area: '花蓮', facing: 90 },
    { id: '46761F', name: '成功', area: '臺東 · 三仙台', facing: 90 },
    { id: 'WRA007', name: '臺東', area: '臺東外海', facing: 90 },
    { id: 'C6S94', name: '蘭嶼', area: '蘭嶼', facing: 90 },
    { id: '46714D', name: '小琉球', area: '屏東', facing: 270 },
    { id: '46759A', name: '鵝鑾鼻', area: '墾丁', facing: 180 },
    { id: '46735A', name: '澎湖', area: '澎湖', facing: 270 },
    { id: 'C6W10', name: '七美', area: '澎湖 · 七美', facing: 180 },
    { id: 'C6W08', name: '馬祖', area: '連江', facing: 0 },
    { id: '46787A', name: '金門', area: '金門', facing: 0 }
  ];
  let currentSite = SITES[0];

  /* ── 判讀規則單一來源（brief 2026-12-28 定案）─────────────────
     燈號（levelOf／needlePos）與決策矩陣表（fillMatrix）都只讀這份
     RULES，不准在別處再寫一份閾值 — 兩邊對不上就從這裡改。 */
  const RULES = {
    // type 'max'：v < go → GO、v ≤ caution → CAUTION、其餘 NO-GO
    wave:    { type: 'max', go: 0.6, caution: 1.2, needleMax: 2.0,
               text: { go: '< 0.6', caution: '0.6 – 1.2', nogo: '> 1.2' } },
    wind:    { type: 'max', go: 5, caution: 8, needleMax: 13,
               text: { go: '< 5', caution: '5 – 8', nogo: '> 8' } },
    // type 'angular'：與潛點 facing 的夾角 diff（0–180）
    windDir: { type: 'angular', go: 67.5, caution: 112.5,
               text: { go: '迎岸（東 / 東北 / 東南）', caution: '沿岸（南 / 北）', nogo: '離岸（西 / 西北 / 西南）' } },
    // type 'min'：v > go → GO、v ≥ caution → CAUTION、其餘 NO-GO
    period:  { type: 'min', go: 9, caution: 6, needleMin: 3, needleMax: 14,
               text: { go: '> 9', caution: '6 – 9', nogo: '< 6' } },
    // type 'band'：[goLo, goHi] GO、[cauLo, goLo) 與 (goHi, cauHi] CAUTION、其餘 NO-GO
    temp:    { type: 'band', goLo: 24, goHi: 28, cauLo: 21, cauHi: 30, decimals: 1,
               text: { go: '24 – 28', caution: '21 – 24 / 28 – 30', nogo: '< 21 / > 30' } },
    vis:     { type: 'min', go: 8, caution: 3, needleMin: 0, needleMax: 16,
               text: { go: '> 8', caution: '3 – 8', nogo: '< 3' } },
    current: { type: 'max', go: 0.5, caution: 1.0, needleMax: 1.6,
               text: { go: '< 0.5', caution: '0.5 – 1.0', nogo: '> 1.0' } },
    tide:    { type: 'qualitative',
               text: { go: '平潮前後 1h', caution: '漲退潮中段', nogo: '大潮滿潮 / 乾潮' } }
  };

  // 夾角（風向 vs 潛點朝向），0 = 正迎岸、180 = 正離岸
  function angleDiff(v, facing) {
    let diff = Math.abs(((v - (facing ?? 90)) % 360 + 360) % 360);
    if (diff > 180) diff = 360 - diff;
    return diff;
  }

  // 依 RULES 判單一指標的燈號。v 非數字時回 'na'。
  function ruleLevel(ruleKey, v, facing) {
    const r = RULES[ruleKey];
    if (!r || v == null || typeof v !== 'number' || Number.isNaN(v)) return 'na';
    switch (r.type) {
      case 'max':
        return v < r.go ? 'go' : v <= r.caution ? 'caution' : 'nogo';
      case 'min':
        return v > r.go ? 'go' : v >= r.caution ? 'caution' : 'nogo';
      case 'band':
        if (v >= r.goLo && v <= r.goHi) return 'go';
        if (v >= r.cauLo && v <= r.cauHi) return 'caution';
        return 'nogo';
      case 'angular': {
        const diff = angleDiff(v, facing);
        return diff <= r.go ? 'go' : diff <= r.caution ? 'caution' : 'nogo';
      }
      default:
        return 'na';
    }
  }

  // 從 CWA snapshot 動態計算指標值
  function buildIndicators(snap, facing) {
    if (!snap) return null;
    // 能見度 CWA 沒給,先用週期推算(週期 ≥ 8s 通常能見度佳)
    const period = snap.wavePeriod;
    const visEst = period == null ? null : period >= 8 ? 12 : period >= 6 ? 6 : 3;

    // 流速/潮汐:此浮標沒設備 → N/A
    return [
      { key: 'wave',   rule: 'wave',    icon: '🌊', name: '浪高',   en: 'Wave',    unit: 'm',   v: snap.waveHeight },
      { key: 'wind',   rule: 'wind',    icon: '🌬️', name: '風速',   en: 'Wind',    unit: 'm/s', v: snap.windSpeed },
      { key: 'wdir',   rule: 'windDir', icon: '🧭', name: '風向',   en: 'Wind Dir', unit: '°',  v: snap.windDir?.deg, facing: facing ?? 90 },
      { key: 'period', rule: 'period',  icon: '📏', name: '週期',   en: 'Period',  unit: 's',   v: snap.wavePeriod },
      { key: 'temp',   rule: 'temp',    icon: '🌡️', name: '水溫',   en: 'Temp',    unit: '°C',  v: snap.seaTemp },
      { key: 'vis',    rule: 'vis',     icon: '👁️', name: '能見度', en: 'Vis',     unit: 'm',   v: visEst, est: true },
      { key: 'current', rule: 'current', icon: '🌀', name: '流速',  en: 'Current', unit: 'kn',  v: null, na: true },
      { key: 'tide',   rule: 'tide',    icon: '🌙', name: '潮汐',   en: 'Tide',    unit: '',    v: null, na: true }
    ];
  }

  function levelOf(ind, v) {
    if (ind.na || v == null) return 'na';
    return ruleLevel(ind.rule, v, ind.facing);
  }

  // 決策矩陣表由 RULES 填格（靜態 HTML 是同值 fallback，JS 載入後以此為準）
  function fillMatrix() {
    document.querySelectorAll('table.matrix tbody tr[data-rule]').forEach((row) => {
      const r = RULES[row.dataset.rule];
      if (!r) return;
      const set = (cls, txt) => {
        const code = row.querySelector(`.${cls} code`);
        if (code) code.textContent = txt;
      };
      set('col-go', r.text.go);
      set('col-caution', r.text.caution);
      set('col-nogo', r.text.nogo);
    });
  }

  function mountDashboard(snap, meta) {
    const target = document.getElementById('dive-dashboard');
    if (!target) return;

    const indicators = buildIndicators(snap, meta?.facing) || getFallbackIndicators();
    const grid = document.createElement('div');
    grid.className = 'dash-grid';
    indicators.forEach((ind) => {
      const lvl = levelOf(ind, ind.v);
      const card = document.createElement('div');
      card.className = `dash-card lvl-${lvl}`;
      card.dataset.key = ind.key;
      card.innerHTML = `
        <div class="dash-bar"><span class="dash-bar-fill"></span></div>
        <div class="dash-icon">${ind.icon}</div>
        <div class="dash-name">${ind.name}${ind.est ? ' <span class="dash-est" title="此浮標無觀測,以週期估算">≈</span>' : ''}</div>
        <div class="dash-value">
          <span class="dash-num">${formatValue(ind.v, ind)}</span>
          <span class="dash-unit">${ind.unit || ''}</span>
        </div>
        <div class="dash-track">
          <div class="dash-track-zones">
            <span class="zone z-go"></span>
            <span class="zone z-caution"></span>
            <span class="zone z-nogo"></span>
          </div>
          ${ind.na ? '' : `<div class="dash-needle" style="left:${needlePos(ind, ind.v)}%"></div>`}
        </div>
        <div class="dash-badge">${badgeText(lvl)}</div>
      `;
      grid.appendChild(card);
    });
    target.appendChild(grid);

    // 進場動畫
    const cards = grid.querySelectorAll('.dash-card');
    cards.forEach((card, i) => {
      const ind = indicators[i];
      const numEl = card.querySelector('.dash-num');
      const finalV = ind.v;
      if (typeof finalV !== 'number') return;
      numEl.textContent = '0';
      tween(0, finalV, 900 + i * 80, (cur) => {
        numEl.textContent = formatValue(cur, ind);
      });
    });

    // 總體判定
    const summary = document.getElementById('dive-dash-summary');
    if (summary) {
      const nogoCount = indicators.filter(i => levelOf(i, i.v) === 'nogo').length;
      const cautionCount = indicators.filter(i => levelOf(i, i.v) === 'caution').length;
      const goCount = indicators.filter(i => levelOf(i, i.v) === 'go').length;
      let cls, label, msg;
      if (nogoCount > 0) {
        cls = 'nogo'; label = `🔴 NO-GO · ${nogoCount} 項紅燈`;
        msg = '建議改期。潛水永遠有下一次。';
      } else if (cautionCount > 0) {
        cls = 'caution'; label = `🟡 CAUTION · ${cautionCount} 項黃燈`;
        msg = '看潛點經驗、人數、後備方案再決定。';
      } else {
        cls = 'go'; label = `🟢 GO · ${goCount}/${indicators.length - indicators.filter(i=>i.na).length} 項綠燈`;
        msg = '帶著愉快心情下水。';
      }
      summary.className = `dash-summary-box lvl-${cls}`;
      const fmtDT = (iso) => iso
        ? new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
        : '';
      const metaParts = [`資料來源：CWA ${meta?.siteName || '龍洞'}浮標 ${meta?.stationId || '46694A'}`];
      if (meta?.obsTime) metaParts.push(`觀測至 ${fmtDT(meta.obsTime)}`);
      if (meta?.fetchedAt) metaParts.push(`本頁抓取 ${fmtDT(meta.fetchedAt)}`);
      summary.innerHTML = `
        <div class="dsb-label">${label}</div>
        <div class="dsb-msg">${msg}</div>
        <div class="dsb-meta">${metaParts.join(' · ')}</div>
      `;
    }
    fillMatrix();
  }

  function formatValue(v, ind) {
    if (v == null) return '—';
    if (typeof v === 'string') return v;
    // 小數位數由 RULES 指定（水溫一律 1 位），未指定時沿用舊規則
    const dec = RULES[ind?.rule]?.decimals;
    if (dec != null) return v.toFixed(dec);
    return v.toFixed(v < 10 ? 1 : 0);
  }

  function getFallbackIndicators() {
    // 沒有資料時的 placeholder
    return [
      { key: 'wave', rule: 'wave', icon: '🌊', name: '浪高', unit: 'm', v: null, na: true },
      { key: 'wind', rule: 'wind', icon: '🌬️', name: '風速', unit: 'm/s', v: null, na: true },
      { key: 'wdir', rule: 'windDir', icon: '🧭', name: '風向', unit: '°', v: null, na: true },
      { key: 'period', rule: 'period', icon: '📏', name: '週期', unit: 's', v: null, na: true },
      { key: 'temp', rule: 'temp', icon: '🌡️', name: '水溫', unit: '°C', v: null, na: true },
      { key: 'vis', rule: 'vis', icon: '👁️', name: '能見度', unit: 'm', v: null, na: true },
      { key: 'current', rule: 'current', icon: '🌀', name: '流速', unit: 'kn', v: null, na: true },
      { key: 'tide', rule: 'tide', icon: '🌙', name: '潮汐', unit: '', v: null, na: true }
    ];
  }

  function badgeText(lvl) {
    return lvl === 'go' ? '🟢 GO' : lvl === 'caution' ? '🟡 CAUTION' : lvl === 'nogo' ? '🔴 NO-GO' : '⚪ N/A';
  }

  // 指針位置（%）：色帶三段等分（go 2–31、caution 35–65、nogo 69–98），
  // 依 RULES 的 band 邊界把值映射進它所屬的那一段，段內再依相對位置微調。
  function needlePos(ind, v) {
    if (v == null || typeof v !== 'number') return 50;
    const r = RULES[ind.rule];
    if (!r) return 50;
    const lvl = ruleLevel(ind.rule, v, ind.facing);
    const clamp01 = (x) => Math.max(0, Math.min(1, x));
    const zone = (frac) => lvl === 'go' ? 2 + clamp01(frac) * 29
      : lvl === 'caution' ? 35 + clamp01(frac) * 30
      : 69 + clamp01(frac) * 29;
    switch (r.type) {
      case 'max':
        if (lvl === 'go') return zone(v / r.go);
        if (lvl === 'caution') return zone((v - r.go) / (r.caution - r.go));
        return zone((v - r.caution) / ((r.needleMax ?? r.caution * 1.5) - r.caution));
      case 'min':
        if (lvl === 'go') return zone((v - r.go) / ((r.needleMax ?? r.go + 5) - r.go));
        if (lvl === 'caution') return zone((v - r.caution) / (r.go - r.caution));
        return zone(1 - v / r.caution);
      case 'band':
        if (lvl === 'go') return zone((v - r.goLo) / (r.goHi - r.goLo));
        if (lvl === 'caution') {
          // 低側黃燈落在黃段左半、高側黃燈落在右半
          return v < r.goLo ? zone(0.5 * (v - r.cauLo) / (r.goLo - r.cauLo))
                            : zone(0.5 + 0.5 * (v - r.goHi) / (r.cauHi - r.goHi));
        }
        // 紅燈：低側落紅段左半、高側落右半
        return v < r.cauLo ? zone(0.5 * (1 - (v - (r.cauLo - 5)) / 5))
                           : zone(0.5 + 0.5 * Math.min(1, (v - r.cauHi) / 5));
      case 'angular': {
        const diff = angleDiff(v, ind.facing);
        if (lvl === 'go') return zone(diff / r.go);
        if (lvl === 'caution') return zone((diff - r.go) / (r.caution - r.go));
        return zone((diff - r.caution) / (180 - r.caution));
      }
      default:
        return 50;
    }
  }

  /* ─────────────────────────────────────────────────────────────
     3. 互動風向羅盤(用滑鼠拖指針 → 即時算安全等級)
     ───────────────────────────────────────────────────────────── */
  function mountInteractiveCompass() {
    const wrap = document.getElementById('dive-compass-interactive');
    if (!wrap) return;

    // 龍洞口朝東（facing 90），扇區界線與 RULES.windDir 同一套八方界線：
    // 夾角 ≤67.5° 迎岸 GO、≤112.5° 沿岸 CAUTION、>112.5° 離岸 NO-GO
    // → 絕對方位 go 22.5–157.5、caution 157.5–202.5 與 337.5–360∪0–22.5、nogo 202.5–337.5
    const SAFETY = [
      { from:  22.5, to: 157.5, level: 'go',      label: '迎岸風', hint: '海面白沫但不推人出海' },
      { from: 157.5, to: 202.5, level: 'caution', label: '沿岸',   hint: '需規劃出水點' },
      { from: 202.5, to: 337.5, level: 'nogo',    label: '離岸',   hint: '推向外海 — 危險' },
      { from: 337.5, to: 360,   level: 'caution', label: '沿岸',   hint: '漂移,小心' },
      { from:   0,   to:  22.5, level: 'caution', label: '沿岸',   hint: '漂移,小心' }
    ];
    const lookup = (deg) => {
      const d = ((deg % 360) + 360) % 360;
      return SAFETY.find(s => d >= s.from && d < s.to) || SAFETY[0];
    };

    wrap.innerHTML = `
      <div class="compass-interactive">
        <svg viewBox="-110 -110 220 220" xmlns="http://www.w3.org/2000/svg" aria-label="互動風向羅盤">
          <defs>
            <radialGradient id="ic-bg" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#1c2438" stop-opacity="0.95"/>
              <stop offset="100%" stop-color="#0a0d14" stop-opacity="0.6"/>
            </radialGradient>
          </defs>
          <circle r="100" fill="url(#ic-bg)"/>
          <!-- 安全色塊 -->
          <g id="ic-sectors" opacity="0.7"></g>
          <!-- 刻度 -->
          <g stroke="rgba(120,180,255,0.4)" stroke-width="1" fill="none">
            <circle r="100"/>
            <circle r="86" stroke-opacity="0.18"/>
            <line x1="0" y1="-100" x2="0" y2="100" stroke-opacity="0.35" stroke-width="1.2"/>
            <line x1="-100" y1="0" x2="100" y2="0" stroke-opacity="0.35" stroke-width="1.2"/>
            <line x1="-70.7" y1="-70.7" x2="70.7" y2="70.7" stroke-opacity="0.18"/>
            <line x1="-70.7" y1="70.7" x2="70.7" y2="-70.7" stroke-opacity="0.18"/>
          </g>
          <!-- 標籤 -->
          <g font-family="'JetBrains Mono',monospace" font-weight="700" text-anchor="middle">
            <text x="0" y="-105" font-size="16" fill="#e6edf3">N</text>
            <text x="105" y="0" font-size="16" fill="#3fb950" dominant-baseline="middle">E</text>
            <text x="0" y="115" font-size="16" fill="#e6edf3" dominant-baseline="middle">S</text>
            <text x="-105" y="0" font-size="16" fill="#f85149" dominant-baseline="middle">W</text>
          </g>
          <!-- 入水方向箭頭 -->
          <path d="M18 0 L86 0 M86 0 L76 -7 M86 0 L76 7"
                stroke="#3fb950" stroke-width="2.4" fill="none" stroke-linecap="round"/>
          <text x="52" y="-9" text-anchor="middle" font-size="9" fill="#3fb950" font-weight="700">入水方向 →</text>
          <!-- 中心 -->
          <circle r="14" fill="rgba(88,215,255,0.18)" stroke="rgba(88,215,255,0.5)"/>
          <text y="-1" text-anchor="middle" font-size="14">🤿</text>
          <text y="14" text-anchor="middle" font-size="7" fill="#58d7ff" font-weight="600">龍洞口</text>
          <!-- 可拖動的指針(風從哪來) -->
          <g id="ic-needle" style="cursor:grab" transform="rotate(95)">
            <line x1="0" y1="0" x2="0" y2="-90" stroke="#58d7ff" stroke-width="3" stroke-linecap="round"/>
            <polygon points="0,-95 -7,-82 7,-82" fill="#58d7ff"/>
            <circle r="6" fill="#58d7ff" stroke="#fff" stroke-width="1.5"/>
          </g>
          <!-- 隱形拖曳區 -->
          <circle id="ic-handle" r="100" fill="transparent" style="cursor:grab"/>
        </svg>
        <div class="ic-readout">
          <div class="ic-row"><span class="ic-label">風向</span><span class="ic-val" id="ic-deg">95°</span></div>
          <div class="ic-row"><span class="ic-label">方位</span><span class="ic-val" id="ic-card">E</span></div>
          <div class="ic-result" id="ic-result">迎岸風 · 安全</div>
          <div class="ic-hint">拖圓盤上的箭頭(或點圓盤任一點)改變風向,看安全等級即時變化。</div>
        </div>
      </div>
    `;

    // 畫安全色塊
    const sectors = wrap.querySelector('#ic-sectors');
    SAFETY.forEach(s => {
      // 從 s.from 到 s.to,跨 0 時拆兩段
      const drawArc = (from, to, color) => {
        const a1 = (from - 90) * Math.PI / 180;
        const a2 = (to - 90) * Math.PI / 180;
        const x1 = Math.cos(a1) * 100, y1 = Math.sin(a1) * 100;
        const x2 = Math.cos(a2) * 100, y2 = Math.sin(a2) * 100;
        const large = (to - from) > 180 ? 1 : 0;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M0,0 L${x1.toFixed(2)},${y1.toFixed(2)} A100,100 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`);
        const fill = s.level === 'go' ? 'rgba(63,185,80,0.32)' :
                     s.level === 'caution' ? 'rgba(210,153,34,0.28)' :
                     'rgba(248,81,73,0.32)';
        path.setAttribute('fill', fill);
        sectors.appendChild(path);
      };
      if (s.to > s.from) drawArc(s.from, s.to);
      else { drawArc(s.from, 360, s.level); drawArc(0, s.to, s.level); }
    });

    const needle = wrap.querySelector('#ic-needle');
    const handle = wrap.querySelector('#ic-handle');
    const degEl = wrap.querySelector('#ic-deg');
    const cardEl = wrap.querySelector('#ic-card');
    const resultEl = wrap.querySelector('#ic-result');
    const svg = wrap.querySelector('svg');

    function setAngle(deg) {
      deg = ((deg % 360) + 360) % 360;
      needle.setAttribute('transform', `rotate(${deg})`);
      degEl.textContent = `${Math.round(deg)}°`;
      cardEl.textContent = degToCardinal(deg);
      const info = lookup(deg);
      resultEl.className = `ic-result lvl-${info.level}`;
      resultEl.textContent = `${info.label} · ${info.hint}`;
    }

    function degToCardinal(deg) {
      const cards = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
      return cards[Math.round(deg / 22.5) % 16];
    }

    function pointToAngle(evt) {
      const rect = svg.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const x = (evt.clientX || evt.touches?.[0]?.clientX) - cx;
      const y = (evt.clientY || evt.touches?.[0]?.clientY) - cy;
      // SVG y 軸向下,所以 -y
      let deg = Math.atan2(-y, x) * 180 / Math.PI;
      if (deg < 0) deg += 360;
      return deg;
    }

    let dragging = false;
    const startDrag = (e) => {
      dragging = true;
      needle.style.cursor = 'grabbing';
      handle.style.cursor = 'grabbing';
      setAngle(pointToAngle(e));
      e.preventDefault();
    };
    const moveDrag = (e) => {
      if (!dragging) return;
      setAngle(pointToAngle(e));
    };
    const endDrag = () => {
      dragging = false;
      needle.style.cursor = 'grab';
      handle.style.cursor = 'grab';
    };

    handle.addEventListener('mousedown', startDrag);
    handle.addEventListener('touchstart', startDrag, { passive: false });
    window.addEventListener('mousemove', moveDrag);
    window.addEventListener('touchmove', moveDrag, { passive: false });
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('touchend', endDrag);
    handle.addEventListener('click', (e) => {
      if (e.target === handle && !dragging) setAngle(pointToAngle(e));
    });

    setAngle(95); // 預設東風
  }

  /* ─────────────────────────────────────────────────────────────
     4. 過去 24 小時實測時序圖(浪高 + 風速 + 流速 三條折線)
     ───────────────────────────────────────────────────────────── */
  function mountTimeline(series, meta) {
    const target = document.getElementById('dive-timeline');
    if (!target) return;

    // 切片：nowIdx-24 .. nowIdx 共 25 點 = 過去 24 小時實測（nowIdx 之後是模式值，不畫）
    const N = 25;
    const hours = Array.from({ length: N }, (_, i) => i);
    let wave, wind, current, labels = null, hasReal = false;

    if (series && Array.isArray(series.waveHeight) && series.waveHeight.length) {
      hasReal = true;
      const nowIdx = typeof series.nowIdx === 'number' ? series.nowIdx : series.waveHeight.length - 1;
      const start = Math.max(0, nowIdx - (N - 1));
      const pick = (arr) => {
        const out = [];
        for (let i = start; i <= nowIdx; i++) out.push(arr && arr[i] != null ? arr[i] : null);
        return out;
      };
      wave = pick(series.waveHeight);
      wind = pick(series.windSpeed);
      // currentSpeedms 此浮標無資料 → 用週期當代理(週期大 → 流弱)
      const period = pick(series.wavePeriod);
      current = period.map(p => p == null ? null : Math.max(0.1, 1.2 - p / 12));
      if (Array.isArray(series.times)) {
        labels = [];
        for (let i = start; i <= nowIdx; i++) {
          const t = series.times[i];
          labels.push(t == null ? '' : new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }));
        }
      }
    } else {
      // fallback 模擬（無 CWA 資料時）— 時間軸用「現在往前 24h」的時鐘時間
      const now = Date.now();
      labels = [];
      wave = []; wind = []; current = [];
      for (let i = 0; i < N; i++) {
        const back = N - 1 - i;
        labels.push(new Date(now - back * 3600e3).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }));
        wave.push(0.4 + 0.8 * Math.sin((i - 6) / 24 * Math.PI * 2) + (Math.random() - 0.5) * 0.2);
        wind.push(3.5 + 4.0 * Math.abs(Math.sin((i - 9) / 24 * Math.PI)) + (Math.random() - 0.5) * 0.5);
        current.push(0.2 + 0.6 * Math.abs(Math.sin((i - 3) / 12 * Math.PI)) + (Math.random() - 0.5) * 0.1);
      }
    }

    const W = 800, H = 240, P = { l: 40, r: 16, t: 20, b: 32 };
    const innerW = W - P.l - P.r;
    const innerH = H - P.t - P.b;

    function scale(v, min, max) { return P.t + innerH * (1 - (v - min) / (max - min)); }
    const xAt = (h) => P.l + (h / 24) * innerW;

    function path(arr, min, max) {
      // null 點斷線(分多段子路徑)
      const segments = [[]];
      arr.forEach((v, i) => {
        if (v == null) {
          if (segments[segments.length - 1].length) segments.push([]);
        } else {
          segments[segments.length - 1].push([i, scale(v, min, max)]);
        }
      });
      return segments
        .filter(seg => seg.length > 0)
        .map(seg => seg.map(([i, y], j) => `${j === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${y.toFixed(1)}`).join(' '))
        .join(' ');
    }

    // y 軸刻度
    const yTicks = (min, max, steps) => {
      let html = '';
      for (let i = 0; i <= steps; i++) {
        const v = min + (max - min) * (i / steps);
        const y = scale(v, min, max);
        html += `<line x1="${P.l}" y1="${y.toFixed(1)}" x2="${W - P.r}" y2="${y.toFixed(1)}" stroke="rgba(120,180,255,0.06)"/>`;
        html += `<text x="${P.l - 6}" y="${(y + 3).toFixed(1)}" font-size="10" fill="#8b949e" text-anchor="end">${v.toFixed(1)}</text>`;
      }
      return html;
    };

    // x 軸刻度(每 3 小時 + 最右端)：標籤用該點的本地時間 HH:00
    const xTicks = hours.filter(h => h % 3 === 0 || h === N - 1).map(h =>
      `<text x="${xAt(h).toFixed(1)}" y="${H - 10}" font-size="10" fill="#8b949e" text-anchor="middle">${labels ? labels[h] : `${h}:00`}</text>`
    ).join('');

    // 「現在」垂直線 = 最右端（切片最後一點就是 nowIdx）
    const nowX = xAt(N - 1);

    target.innerHTML = `
      <div class="timeline-legend">
        <span><i style="background:#58d7ff"></i> 浪高 (m)</span>
        <span><i style="background:#3fb950"></i> 風速 (m/s)</span>
        <span><i style="background:#d29922"></i> 流速 (kn,推算)</span>
        <span class="timeline-now"><i style="background:#f85149"></i> 現在</span>
      </div>
      <svg class="timeline-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
        ${yTicks(0, 3, 3)}
        ${xTicks}
        <line x1="${nowX.toFixed(1)}" y1="${P.t}" x2="${nowX.toFixed(1)}" y2="${H - P.b}"
              stroke="#f85149" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.7"/>
        <text x="${nowX.toFixed(1)}" y="${P.t - 6}" font-size="10" fill="#f85149" text-anchor="middle" font-weight="700">現在</text>
        <!-- 警戒線 -->
        <line x1="${P.l}" y1="${scale(1.2, 0, 3).toFixed(1)}" x2="${W - P.r}" y2="${scale(1.2, 0, 3).toFixed(1)}"
              stroke="#f85149" stroke-width="0.8" stroke-dasharray="2 4" opacity="0.4"/>
        <text x="${W - P.r - 4}" y="${(scale(1.2, 0, 3) - 4).toFixed(1)}" font-size="9" fill="#f85149" text-anchor="end" opacity="0.7">浪 NO-GO 線</text>
        <!-- 折線 -->
        <path class="tl-line" d="${path(wave, 0, 3)}" stroke="#58d7ff" stroke-width="2" fill="none" stroke-linecap="round"/>
        <path class="tl-line" d="${path(wind, 0, 8)}" stroke="#3fb950" stroke-width="2" fill="none" stroke-linecap="round"/>
        <path class="tl-line" d="${path(current, 0, 1.5)}" stroke="#d29922" stroke-width="2" fill="none" stroke-linecap="round"/>
        <!-- 資料點 -->
        ${wave.map((v, i) => v == null ? '' : `<circle cx="${xAt(i).toFixed(1)}" cy="${scale(v, 0, 3).toFixed(1)}" r="2.5" fill="#58d7ff"/>`).join('')}
        ${wind.map((v, i) => v == null ? '' : `<circle cx="${xAt(i).toFixed(1)}" cy="${scale(v, 0, 8).toFixed(1)}" r="2.5" fill="#3fb950"/>`).join('')}
      </svg>
      <p class="timeline-foot">
        ${hasReal
          ? '📊 過去 24 小時實測（非預報）。流速為推估值（此浮標無流速計，以週期代理）。'
          : '📊 模擬資料（展示用）。實接 CWA 後會自動切換。'}
      </p>
    `;

    // 圖下方來源註記（與時間軸同源：站名/資料區間/抓取時間分開標）
    const srcEl = document.getElementById('dive-timeline-source');
    if (srcEl) {
      if (hasReal && meta) {
        const f = (iso) => iso ? new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
        const parts = [`資料來源：CWA ${meta.siteName || '龍洞'}浮標 ${meta.stationId || '46694A'}`];
        if (meta.dataStart && meta.dataEnd) parts.push(`資料區間 ${f(meta.dataStart)} – ${f(meta.dataEnd)}`);
        if (meta.fetchedAt) parts.push(`本頁抓取 ${f(meta.fetchedAt)}`);
        srcEl.textContent = parts.join(' · ');
      } else {
        srcEl.textContent = '';
      }
    }

    // 折線繪製動畫(opacity fade-in,因為現在 path 是多段斷線)
    const lines = target.querySelectorAll('.tl-line');
    lines.forEach((line, idx) => {
      line.style.opacity = 0;
      line.style.transition = 'opacity 0.9s ease-out';
      setTimeout(() => { line.style.opacity = 1; }, 200 + idx * 150);
    });
    // 資料點延遲出現
    const dots = target.querySelectorAll('.timeline-svg circle');
    dots.forEach((dot, idx) => {
      dot.style.opacity = 0;
      dot.style.transition = 'opacity 0.4s';
      setTimeout(() => { dot.style.opacity = 1; }, 600 + idx * 20);
    });
  }

  /* ─────────────────────────────────────────────────────────────
     5. 季節雷達圖(冬 vs 夏 6 維比較)
     ───────────────────────────────────────────────────────────── */
  function mountSeasonRadar() {
    const target = document.getElementById('dive-season-radar');
    if (!target) return;

    const WINTER = { wave: 8, wind: 9, temp: 3, vis: 5, current: 7, comfort: 4 };
    const SUMMER = { wave: 3, wind: 3, temp: 8, vis: 9, current: 4, comfort: 9 };
    const AXES = [
      { key: 'wave',    label: '浪平' },
      { key: 'wind',    label: '風弱' },
      { key: 'temp',    label: '水溫適中' },
      { key: 'vis',     label: '能見度' },
      { key: 'current', label: '流弱' },
      { key: 'comfort', label: '舒適度' }
    ];

    const size = 280, cx = size / 2, cy = size / 2, R = 110;
    function point(value, idx, total) {
      const angle = (idx / total) * Math.PI * 2 - Math.PI / 2;
      const r = (value / 10) * R;
      return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, angle];
    }

    function polygon(values) {
      return AXES.map((a, i) => point(values[a.key], i, AXES.length))
        .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
        .join(' ');
    }

    const gridLevels = [2, 4, 6, 8, 10];
    const grid = gridLevels.map(level => {
      const pts = AXES.map((_, i) => {
        const [x, y] = point(level, i, AXES.length);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="rgba(120,180,255,0.12)" stroke-width="0.8"/>`;
    }).join('');

    const axes = AXES.map((a, i) => {
      const [x, y, angle] = point(10, i, AXES.length);
      const lx = cx + Math.cos(angle) * (R + 18);
      const ly = cy + Math.sin(angle) * (R + 18);
      return `
        <line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(120,180,255,0.2)" stroke-width="0.8"/>
        <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="11" fill="#e6edf3" text-anchor="middle" dominant-baseline="middle" font-weight="600">${a.label}</text>
      `;
    }).join('');

    target.innerHTML = `
      <svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" aria-label="季節雷達圖">
        ${grid}
        ${axes}
        <polygon class="radar-poly radar-winter" points="${polygon(WINTER)}"
                 fill="rgba(88,215,255,0.18)" stroke="#58d7ff" stroke-width="2"/>
        <polygon class="radar-poly radar-summer" points="${polygon(SUMMER)}"
                 fill="rgba(63,185,80,0.18)" stroke="#3fb950" stroke-width="2"/>
        ${AXES.map((a, i) => {
          const [wx, wy] = point(WINTER[a.key], i, AXES.length);
          const [sx, sy] = point(SUMMER[a.key], i, AXES.length);
          return `
            <circle cx="${wx.toFixed(1)}" cy="${wy.toFixed(1)}" r="3" fill="#58d7ff"/>
            <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3" fill="#3fb950"/>
          `;
        }).join('')}
      </svg>
      <div class="radar-legend">
        <div><span style="background:#58d7ff"></span> ❄️ 東北季風期 (10–3 月)</div>
        <div><span style="background:#3fb950"></span> ☀️ 西南季風期 (4–9 月)</div>
      </div>
    `;

    // 進場動畫
    const polys = target.querySelectorAll('.radar-poly');
    polys.forEach((p, idx) => {
      p.style.transformOrigin = `${cx}px ${cy}px`;
      p.style.transform = 'scale(0)';
      p.style.transition = 'transform 0.8s cubic-bezier(0.34, 1.56, 0.64, 1)';
      setTimeout(() => { p.style.transform = 'scale(1)'; }, 300 + idx * 200);
    });
  }

  /* ─────────────────────────────────────────────────────────────
     6. 進場動畫(IntersectionObserver)
     ───────────────────────────────────────────────────────────── */
  function mountRevealAnim() {
    // 同時加 in-view(給 diving-charts.css) 與 visible(給全站 .reveal 規則)。
    // 只加其中一個會被另一套 CSS 的優先級蓋掉: .js-reveal .reveal:not(.visible)
    // 是 (0,3,0),高於 .dive-anim.in-view 的 (0,2,0),結果 opacity 永遠卡在 0。
    const reveal = (el) => {
      // 重點:必須清掉行內樣式。這些 section 帶著行內
      // style="...opacity: 0; transform: translate(0px, 40px)",
      // 而行內樣式優先度 高於 任何 CSS class 規則 —— 只加 class 永遠不會顯示。
      el.style.removeProperty('opacity');
      el.style.removeProperty('transform');
      el.style.removeProperty('translate');
      el.style.removeProperty('rotate');
      el.style.removeProperty('scale');
      el.classList.add('in-view');
      el.classList.add('visible');
    };

    const targets = document.querySelectorAll('.dive-anim');

    // 已經在視窗內的直接顯示,不排隊等 observer
    targets.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight && r.bottom > 0) reveal(el);
    });

    if (!('IntersectionObserver' in window)) {
      targets.forEach(reveal);
      return;
    }

    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          reveal(e.target);
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -10% 0px' });

    targets.forEach((el) => {
      if (!el.classList.contains('in-view')) io.observe(el);
    });

    // 保險:3 秒後仍未進場的直接顯示。動畫是加分項,不能是「看得到資料」的門檻。
    setTimeout(() => {
      targets.forEach((el) => {
        if (!el.classList.contains('in-view')) reveal(el);
      });
    }, 3000);
  }

  /* ─────────────────────────────────────────────────────────────
     Boot
     ───────────────────────────────────────────────────────────── */
  function renderSiteSwitch() {
    const wrap = document.getElementById('dive-site-switch');
    if (!wrap) return;
    wrap.innerHTML = '';
    SITES.forEach((site) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'site-chip';
      btn.dataset.siteId = site.id;
      btn.setAttribute('aria-pressed', String(site === currentSite));
      btn.innerHTML = `<span class="sc-name">${site.name}</span><span class="sc-area">${site.area}</span>`;
      btn.addEventListener('click', () => selectSite(site, true));
      wrap.appendChild(btn);
    });
  }

  function markActiveChip() {
    document.querySelectorAll('#dive-site-switch .site-chip').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.siteId === currentSite.id));
    });
  }

  let loadSeq = 0;
  async function loadSite(site) {
    const seq = ++loadSeq;
    const dashEl = document.getElementById('dive-dashboard');
    const summary = document.getElementById('dive-dash-summary');
    if (dashEl) dashEl.innerHTML = `<div class="dash-loading">⏳ 從 CWA ${site.name}浮標 ${site.id} 抓即時觀測…</div>`;
    if (summary) { summary.className = 'dash-summary-box lvl-loading'; summary.innerHTML = '<div class="dsb-label">⏳ 載入中</div><div class="dsb-msg">正在抓這個潛點的即時海況…</div>'; }

    // 走 cwa-loader.js 的 <script> 注入(免 CORS、免 server proxy)
    let cwaData = null;
    try {
      const result = await window.CWALoader.load(site.id);
      if (result.ok && result.data) cwaData = result.data;
      else console.warn('[diving] CWA load failed:', result && result.error);
    } catch (e) {
      console.warn('[diving] CWA load exception:', e && e.message);
    }
    if (seq !== loadSeq) return; // 使用者已切到別的站,丟棄這次結果

    if (dashEl) dashEl.innerHTML = '';
    const meta = {
      siteName: site.name, stationId: site.id, facing: site.facing,
      fetchedAt: cwaData?.fetchedAt, obsTime: cwaData?.obsTime,
      dataStart: cwaData?.dataStart, dataEnd: cwaData?.dataEnd
    };
    mountDashboard(cwaData?.snapshot, meta);

    // 互動羅盤指針跟著這個站的即時風向(扇區判讀仍以龍洞為準,見該區標題)
    if (cwaData?.snapshot?.windDir?.deg != null) {
      const needle = document.querySelector('#dive-compass-interactive #ic-needle');
      if (needle) {
        const deg = cwaData.snapshot.windDir.deg;
        needle.setAttribute('transform', `rotate(${deg})`);
        const degEl = document.querySelector('#dive-compass-interactive #ic-deg');
        const cardEl = document.querySelector('#dive-compass-interactive #ic-card');
        if (degEl) degEl.textContent = `${Math.round(deg)}°`;
        if (cardEl) cardEl.textContent = cwaData.snapshot.windDir.code;
        needle.dispatchEvent(new Event('cwa-loaded'));
      }
    }

    const tl = document.getElementById('dive-timeline');
    if (tl) tl.innerHTML = '';
    mountTimeline(cwaData?.series, meta);

    const stamp = document.getElementById('dive-cwa-stamp');
    if (stamp && cwaData?.fetchedAt) {
      const fDT = (iso) => new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      const parts = [`CWA ${site.name}浮標 ${site.id}`];
      if (cwaData.dataStart && cwaData.dataEnd) parts.push(`資料區間 ${fDT(cwaData.dataStart)} – ${fDT(cwaData.dataEnd)}`);
      parts.push(`本頁抓取 ${fDT(cwaData.fetchedAt)}`);
      stamp.textContent = parts.join(' · ');
      stamp.title = cwaData.range || '';
    }

    // 水族館同步跟著換站
    window.dispatchEvent(new CustomEvent('dive-site-change', { detail: { id: site.id, name: site.name } }));
  }

  function selectSite(site, updateHash) {
    currentSite = site;
    markActiveChip();
    if (updateHash) {
      try { history.replaceState(null, '', `#site=${site.id}`); } catch (_) {}
    }
    loadSite(site);
  }

  async function boot() {
    // 1. 視覺不需要資料的元件先掛上(立即有反饋)
    mountWaves();
    mountInteractiveCompass();
    mountSeasonRadar();
    mountRevealAnim();

    // 2. 潛點切換 + 初始站(URL #site=<浮標代碼> 可直達指定潛點)
    const m = /#site=([0-9A-Z]+)/.exec(location.hash || '');
    if (m) {
      const found = SITES.find((s) => s.id === m[1]);
      if (found) currentSite = found;
    }
    renderSiteSwitch();
    loadSite(currentSite);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();