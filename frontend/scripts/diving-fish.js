/* 東北角潛水頁 — 海洋生物 3D 檢視
   模型：Nachat's Aquarium（CC0），Light 版 GLB，路徑 /models/fish/。
   上線 hosting 建議：同農場，把模型推到 ddd-models repo 打 tag 後，
   把 FISH_MODEL_BASE 改成 jsDelivr 網址（見下方註解）。 */
(function () {
  'use strict';
  var FISH_MODEL_BASE = '/models/fish/';
  /* 上線建議：'https://cdn.jsdelivr.net/gh/123lai1234-create/ddd-models@v14/models/fish/' */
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
  var modal = document.getElementById('diveFishModal');
  var viewer = document.getElementById('diveFishViewer');
  var nameEl = document.getElementById('diveFishName');
  var noteEl = document.getElementById('diveFishNote');
  if (!modal || !viewer) return;
  function openFish(card) {
    var id = card.getAttribute('data-fish');
    var name = card.getAttribute('data-name') || '';
    var note = card.getAttribute('data-note') || '';
    nameEl.textContent = name;
    noteEl.textContent = note;
    viewer.innerHTML = '<model-viewer src="' + FISH_MODEL_BASE + id + '_lo.glb"' +
      ' poster="' + FISH_MODEL_BASE + id + '_cover.webp"' +
      ' alt="' + name + ' 3D" camera-controls auto-rotate auto-rotate-delay="1000" rotation-per-second="20deg"' +
      ' field-of-view="30deg" shadow-intensity="0.5" exposure="1"></model-viewer>';
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    loadMV().catch(function () {
      viewer.innerHTML = '<p style="padding:24px;text-align:center">3D 檢視器載入失敗，請檢查網路後重試。</p>';
    });
  }
  function closeFish() {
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
