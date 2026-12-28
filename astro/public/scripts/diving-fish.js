/* 東北角潛水頁 — 海洋生物 3D 檢視
   模型：Nachat's Aquarium（CC0），Light 版 GLB，ddd-models @v14 經 jsDelivr 提供。 */
(function () {
  'use strict';
  var FISH_MODEL_BASE = 'https://cdn.jsdelivr.net/gh/123lai1234-create/ddd-models@v14/models/fish/';
  // Original squid and shrimp assets are pinned to their Git commit.
  var INVERTEBRATE_MODEL_BASE = 'https://cdn.jsdelivr.net/gh/123lai1234-create/ddd-models@391362e62a9fbfa58683ed201baec7ffd356d6ec/models/fish/';
  var MV_BASE = '/games/confinement-escape/';
  /* 注意：魚 GLB 是標準 Y 朝上（長 X、高 Y、厚 Z），model-viewer 可直接顯示，
     不用加 orientation；先前誤以為 Z 朝上而加 -90deg 會把魚轉成直的，已拿掉。 */
  var MV_READY = null;
  function loadMV() {
    if (MV_READY) return MV_READY;
    var existing = null;
    try { existing = customElements.get('model-viewer'); } catch (e) {}
    if (existing) { MV_READY = Promise.resolve(); return MV_READY; }
    MV_READY = import(MV_BASE + 'model-viewer.min.js').catch(function (e) { MV_READY = null; throw e; });
    return MV_READY;
  }
  // WebGL 預檢：沒有 WebGL 時 model-viewer 只會留一片黑，提早改走封面圖
  function webglOK() {
    try {
      var c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { return false; }
  }
  var modal = document.getElementById('diveFishModal');
  var viewer = document.getElementById('diveFishViewer');
  var nameEl = document.getElementById('diveFishName');
  var noteEl = document.getElementById('diveFishNote');
  if (!modal || !viewer) return;
  var loadTimer = null;
  // 3D 任何一步失敗（無 WebGL／檢視器或模型載入失敗／逾時）→ 退回該卡片自己的封面圖 + 提示
  function showFallback(card, name) {
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
    var img = card ? card.querySelector('img') : null;
    var src = img ? img.getAttribute('src') : '';
    viewer.innerHTML = (src ? '<img src="' + src + '" alt="' + name + '" style="max-width:100%;height:auto;display:block;margin:0 auto;border-radius:12px">' : '') +
      '<p style="padding:16px 24px;text-align:center">3D 模型載入失敗，先看封面圖；請檢查網路後重試。</p>';
  }
  function openFish(card) {
    var id = card.getAttribute('data-fish');
    var modelBase = id === 'squid' || id === 'shrimp' ? INVERTEBRATE_MODEL_BASE : FISH_MODEL_BASE;
    var name = card.getAttribute('data-name') || '';
    var note = card.getAttribute('data-note') || '';
    nameEl.textContent = name;
    noteEl.textContent = note;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
    if (!webglOK()) { showFallback(card, name); return; }
    viewer.innerHTML = '<model-viewer src="' + modelBase + id + '_lo.glb"' +
      ' poster="' + modelBase + id + '_cover.webp"' +
      ' alt="' + name + ' 3D" camera-controls auto-rotate auto-rotate-delay="1000" rotation-per-second="20deg"' +
      ' field-of-view="30deg" shadow-intensity="0.5" exposure="1"></model-viewer>';
    var mv = viewer.querySelector('model-viewer');
    var settled = false;
    function fail() {
      if (settled) return;
      settled = true;
      showFallback(card, name);
    }
    if (mv) {
      mv.addEventListener('load', function () {
        settled = true;
        if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
      });
      mv.addEventListener('error', fail);
    }
    // 檢視器 script 載入失敗或模型遲遲沒 load → 10 秒逾時同樣退封面圖
    loadTimer = setTimeout(fail, 10000);
    loadMV().catch(fail);
  }
  function closeFish() {
    if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
    modal.hidden = true;
    document.body.style.overflow = '';
    viewer.innerHTML = '';
  }
  document.querySelectorAll('.dive-fish-card').forEach(function (card) {
    card.addEventListener('click', function () { openFish(card); });
    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFish(card); }
    });
  });
  modal.addEventListener('click', function (e) {
    if (e.target.closest('[data-close-fish]')) closeFish();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !modal.hidden) closeFish();
  });
})();
