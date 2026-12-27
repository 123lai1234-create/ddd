/* 不說農場 — 香菇柯基的種田小遊戲
   純前端、零對外請求，進度存 localStorage。
   玩法為原創實作，角色與美術皆為本站自有（香菇柯基與原創村民）。 */
(function () {
  'use strict';

  /* ---------- 資料 ---------- */
  var CROPS = {
    cabbage:    { name: '白菜',   emoji: '🥬', days: 2, seed: 10, sell: 22 },
    carrot:     { name: '紅蘿蔔', emoji: '🥕', days: 3, seed: 15, sell: 38 },
    corn:       { name: '玉米',   emoji: '🌽', days: 3, seed: 20, sell: 48 },
    tomato:     { name: '番茄',   emoji: '🍅', days: 4, seed: 25, sell: 60 },
    strawberry: { name: '草莓',   emoji: '🍓', days: 4, seed: 35, sell: 85 },
    pumpkin:    { name: '南瓜',   emoji: '🎃', days: 5, seed: 40, sell: 95 }
  };
  var CROP_KEYS = Object.keys(CROPS);

  /* 30 種昆蟲（原創圖鑑名單，皆為台灣常見昆蟲） */
  var BUGS = [
    { id: 'bf1', name: '白粉蝶', emoji: '🦋', rarity: 'common', place: '草地' },
    { id: 'bf2', name: '黃蝶', emoji: '🦋', rarity: 'common', place: '草地' },
    { id: 'bf3', name: '青斑蝶', emoji: '🦋', rarity: 'uncommon', place: '草地' },
    { id: 'bf4', name: '紫斑蝶', emoji: '🦋', rarity: 'uncommon', place: '花叢' },
    { id: 'bf5', name: '大鳳蝶', emoji: '🦋', rarity: 'rare', place: '花叢' },
    { id: 'bf6', name: '枯葉蝶', emoji: '🍂', rarity: 'rare', place: '樹下' },
    { id: 'bf7', name: '閃蝶', emoji: '🦋', rarity: 'legendary', place: '花叢' },
    { id: 'gh1', name: '蚱蜢', emoji: '🦗', rarity: 'common', place: '草地' },
    { id: 'gh2', name: '螽斯', emoji: '🦗', rarity: 'uncommon', place: '草地' },
    { id: 'gh3', name: '蟋蟀', emoji: '🦗', rarity: 'common', place: '田邊' },
    { id: 'bt1', name: '獨角仙', emoji: '🪲', rarity: 'rare', place: '樹下' },
    { id: 'bt2', name: '鍬形蟲', emoji: '🪲', rarity: 'uncommon', place: '樹下' },
    { id: 'bt3', name: '金龜子', emoji: '🪲', rarity: 'common', place: '花叢' },
    { id: 'bt4', name: '天牛', emoji: '🪲', rarity: 'rare', place: '樹下' },
    { id: 'bt5', name: '彩虹鍬形蟲', emoji: '🪲', rarity: 'legendary', place: '樹下' },
    { id: 'lb1', name: '瓢蟲', emoji: '🐞', rarity: 'common', place: '田邊' },
    { id: 'lb2', name: '七星瓢蟲', emoji: '🐞', rarity: 'uncommon', place: '田邊' },
    { id: 'fw1', name: '螢火蟲', emoji: '✨', rarity: 'rare', place: '池塘邊' },
    { id: 'cc1', name: '蟬', emoji: '🪰', rarity: 'common', place: '樹下' },
    { id: 'df1', name: '紅蜻蜓', emoji: '🪰', rarity: 'common', place: '池塘邊' },
    { id: 'df2', name: '豆娘', emoji: '🦋', rarity: 'uncommon', place: '池塘邊' },
    { id: 'be1', name: '蜜蜂', emoji: '🐝', rarity: 'common', place: '花叢' },
    { id: 'be2', name: '熊蜂', emoji: '🐝', rarity: 'uncommon', place: '花叢' },
    { id: 'at1', name: '螞蟻', emoji: '🐜', rarity: 'common', place: '田邊' },
    { id: 'at2', name: '紅螞蟻', emoji: '🐜', rarity: 'common', place: '田邊' },
    { id: 'sp1', name: '蜘蛛', emoji: '🕷️', rarity: 'uncommon', place: '草地' },
    { id: 'sn1', name: '蝸牛', emoji: '🐌', rarity: 'common', place: '田邊' },
    { id: 'ct1', name: '毛毛蟲', emoji: '🐛', rarity: 'common', place: '田邊' },
    { id: 'ct2', name: '菜蟲', emoji: '🐛', rarity: 'common', place: '田邊' },
    { id: 'mt1', name: '螳螂', emoji: '🌿', rarity: 'rare', place: '草地' }
  ];
  var BUG_BY_ID = {};
  BUGS.forEach(function (b) { BUG_BY_ID[b.id] = b; });
  var RARITY_LABEL = { common: '常見', uncommon: '少見', rare: '稀有', legendary: '傳說' };
  var RARITY_CHANCE = { common: 1.0, uncommon: 0.8, rare: 0.6, legendary: 0.4 };
  var RARITY_GOLD = { common: 5, uncommon: 12, rare: 30, legendary: 80 };

  /* 10 種台灣魚 */
  /* model：Nachat's Aquarium（CC0）對應的 3D 模型 id（Light 版 GLB）。
     4 種完全對得上（鯉魚→錦鯉、鯽魚→銀鯽、石斑→赤點石斑、香魚→香魚）；
     溪哥→淡色鱲（同為溪流鱲屬，近親）；其餘 5 種無同種模型，以外形最接近者代替：
     吳郭魚→奧斯卡（同為慈鯛科、深身形）、草魚→鰍鮀（同為長身鯉科）、
     鰻魚→帶魚（長條銀身、鰻形輪廓；園鰻是直立沙中型態不適合）、
     虱目魚→烏鯔（同為銀灰沿岸魚）、台灣鯛→淡色鱲雌魚（素銀淡水魚；
     台灣鯛本就是吳郭魚的育種名，模型與吳郭魚分開用不同隻避免重複）。 */
  var FISH = [
    { id: 'tilapia', name: '吳郭魚', emoji: '🐟', rarity: 'common', diff: 1, price: 18, model: 'oscar' },
    { id: 'carp', name: '鯉魚', emoji: '🐟', rarity: 'common', diff: 2, price: 25, model: 'koi_kohaku' },
    { id: 'crucian', name: '鯽魚', emoji: '🐟', rarity: 'common', diff: 2, price: 22, model: 'ginbuna' },
    { id: 'grasscarp', name: '草魚', emoji: '🐟', rarity: 'uncommon', diff: 3, price: 40, model: 'kamatsuka' },
    { id: 'eel', name: '鰻魚', emoji: '🐟', rarity: 'rare', diff: 4, price: 90, model: 'tachiuo' },
    { id: 'grouper', name: '石斑', emoji: '🐟', rarity: 'rare', diff: 4, price: 110, model: 'kijihata' },
    { id: 'milkfish', name: '虱目魚', emoji: '🐟', rarity: 'uncommon', diff: 3, price: 55, model: 'bora' },
    { id: 'taiwandia', name: '台灣鯛', emoji: '🐟', rarity: 'common', diff: 2, price: 28, model: 'oikawa_female' },
    { id: 'shiner', name: '溪哥', emoji: '🐟', rarity: 'uncommon', diff: 3, price: 48, model: 'oikawa_male' },
    { id: 'ayu', name: '香魚', emoji: '🐟', rarity: 'legendary', diff: 5, price: 180, model: 'ayu' }
  ];
  /* 3D 魚模型位置：ddd-models @v19，經 jsDelivr 提供（與人偶同一套做法），
     本站不存模型檔。 */
  var FISH_MODEL_BASE = 'https://cdn.jsdelivr.net/gh/123lai1234-create/ddd-models@v19/models/fish/';
  /* 村民人偶模型位置：ddd-models @v15，經 jsDelivr 提供（與 3D 魚同一套做法），
     本站不存模型檔。 */
  var DOLL_MODEL_BASE = 'https://cdn.jsdelivr.net/gh/123lai1234-create/ddd-models@v15/models/';
  /* 注意：魚 GLB 是標準 Y 朝上（長 X、高 Y、厚 Z），model-viewer 可直接顯示，
     不用加 orientation；先前誤以為 Z 朝上而加 -90deg 會把魚轉成直的，已拿掉。 */
  var FISH_BY_ID = {};
  FISH.forEach(function (f) { FISH_BY_ID[f.id] = f; });

  /* 5 種蝦（跟魚混養同池）：米蝦入門、水晶蝦進階（品系花紋變化最豐富）、
     白蝦/草蝦是台灣養殖經濟種、泰國蝦高手線。分線照 diff 走既有 speciesTier。 */
  var SHRIMP = [
    { id: 'neocaridina', name: '米蝦', emoji: '🦐', rarity: 'common', diff: 1, price: 12 },
    { id: 'vannamei', name: '白蝦', emoji: '🦐', rarity: 'common', diff: 2, price: 30 },
    { id: 'crystal', name: '水晶蝦', emoji: '🦐', rarity: 'uncommon', diff: 3, price: 65 },
    { id: 'monodon', name: '草蝦', emoji: '🦐', rarity: 'uncommon', diff: 3, price: 55 },
    { id: 'rosenbergii', name: '泰國蝦', emoji: '🦐', rarity: 'rare', diff: 5, price: 160 }
  ];
  var SHRIMP_BY_ID = {};
  SHRIMP.forEach(function (f) { SHRIMP_BY_ID[f.id] = f; });
  /* 魚蝦合併查詢：養殖系統（選育/訂單/拍賣/圖鑑）一律用 SP_BY_ID，id 不衝突 */
  var SP_BY_ID = {};
  FISH.forEach(function (f) { SP_BY_ID[f.id] = f; });
  SHRIMP.forEach(function (f) { SP_BY_ID[f.id] = f; });

  var NPCS = [
    {
      id: 'chunhua', name: '春花阿婆', avatar: '👵', role: '村裡最會種菜的阿婆',
      lines: [
        '白菜長得快，兩天就能收，新手先種白菜準沒錯。',
        '菜要天天澆水，乾著是不會長大的喔。',
        '看到田裡有菜蟲要馬上抓掉，不然整株都會被吃光。',
        '我年輕的時候，一天能收二十顆南瓜呢。'
      ],
      task: { label: '交 3 顆白菜', need: function (s) { return (s.bag.cabbage || 0) >= 3; },
        pay: function (s) { s.bag.cabbage -= 3; }, gold: 120, xp: 30,
        doneText: '阿婆笑著收下白菜：「好新鮮！這是給你的謝禮。」' }
    },
    {
      id: 'aming', name: '阿明', avatar: '🎣', role: '池塘邊的釣魚達人', model: 'aming',
      lines: [
        '釣魚要等浮標沉下去、心裡數到三再收竿，太急魚就跑了。',
        '吳郭魚最不挑，池塘裡到處都是，練手就釣牠。',
        '香魚只在水最清的時候出現，竿子不夠好很難釣到。',
        '昨晚我釣到一條好大的石斑，差點把竿子拖走。'
      ],
      task: { label: '交 1 條吳郭魚', need: function (s) { return (s.fishCounts.tilapia || 0) >= 1; },
        pay: function (s) { s.fishCounts.tilapia -= 1; }, gold: 100, xp: 20,
        doneText: '阿明豎起大拇指：「這條吳郭魚夠肥！拿去買新魚餌吧。」' }
    },
    {
      id: 'xiaodou', name: '小豆', avatar: '🧒', role: '最愛抓蟲的村裡小孩',
      lines: [
        '我昨天抓到一隻獨角仙！超大隻的！',
        '蝴蝶都在花叢那邊，草地比較多蚱蜢。',
        '你抓到閃蝶的話，一定要先給我看！',
        '長大以後我要當昆蟲學家，抓遍全世界的蟲！'
      ],
      task: { label: '今天捕到 2 隻昆蟲', need: function (s) { return s.bugsToday >= 2; },
        pay: function () {}, gold: 80, xp: 20,
        doneText: '小豆開心地跳起來：「你好厲害！我也要加油抓蟲！」' }
    }
  ];
  var CHAMPION = { name: '阿哲', avatar: '🏆', role: '村裡的競賽冠軍' };

  var CONTESTS = [
    { id: 'fish', name: '釣魚大賽', emoji: '🎣', scoreLabel: '今天釣到的魚',
      score: function (s) { return s.fishToday; }, base: 3, spread: 3 },
    { id: 'bugs', name: '捕蟲大賽', emoji: '🦋', scoreLabel: '今天捕到的昆蟲',
      score: function (s) { return s.bugsToday; }, base: 3, spread: 3 },
    { id: 'harvest', name: '豐收大賽', emoji: '🌾', scoreLabel: '今天收成的作物',
      score: function (s) { return s.harvestToday; }, base: 4, spread: 4 }
  ];

  var UPGRADES = {
    net: { name: '捕蟲網', max: 3, costs: [0, 150, 320], desc: '捕捉成功率每級 +10%' },
    shovel: { name: '鏟子', max: 3, costs: [0, 120, 280], desc: '每日可挖掘次數每級 +1' },
    rod: { name: '釣竿', max: 3, costs: [0, 180, 380], desc: '釣魚命中圈每級加寬' }
  };

  /* ---------- 養殖場系統（品系選育＋生態模擬＋訂單交易） ---------- */
  /* 品系：稀有度色階 白（野生）→綠（緋紅）→藍（墨紋）→紫（雪花）→金（鎏金） */
  var STRAINS = {
    wild: { name: '野生系', cls: '',     mult: 1.00, traits: [] },
    red:  { name: '緋紅系', cls: 'red',  mult: 1.06, traits: ['紅斑', '漸層'] },
    ink:  { name: '墨紋系', cls: 'ink',  mult: 1.10, traits: ['墨紋', '虎紋'] },
    snow: { name: '雪花系', cls: 'snow', mult: 1.14, traits: ['雪花', '長鰭'] },
    gold: { name: '鎏金系', cls: 'gold', mult: 1.20, traits: ['金鱗', '螢光'] }
  };
  var STRAIN_KEYS = Object.keys(STRAINS);
  var ALL_TRAITS = ['紅斑', '漸層', '墨紋', '虎紋', '雪花', '長鰭', '金鱗', '螢光'];
  var RARE_TRAITS = { '金鱗': 1, '螢光': 1 };
  /* 難度路線：照魚種 diff 分三線（易 diff≤2／中 diff=3／難 diff≥4） */
  function speciesTier(f) { return f.diff <= 2 ? 'easy' : f.diff === 3 ? 'mid' : 'hard'; }
  var TIER_LABEL = { easy: '入門線', mid: '進階線', hard: '高手線' };
  var FRY_COST = { easy: 30, mid: 90, hard: 220 };

  /* 擴建路線：小農場 → 工作室 → 專業養殖場 → 展示館 */
  var FACILITIES = [
    { name: '小農場', cap: 10, cost: 0, lv: 1 },
    { name: '工作室', cap: 20, cost: 800, lv: 3 },
    { name: '專業養殖場', cap: 36, cost: 2200, lv: 5 },
    { name: '展示館', cap: 60, cost: 5500, lv: 8 }
  ];
  /* 造景佈置（比賽評分用） */
  var DECOR = [
    { id: 'grass', name: '水草叢', emoji: '🌿', cost: 80, pts: 5 },
    { id: 'wood', name: '沉木', emoji: '🪵', cost: 150, pts: 9 },
    { id: 'rock', name: '石景', emoji: '🪨', cost: 220, pts: 13 },
    { id: 'light', name: '景觀燈', emoji: '💡', cost: 300, pts: 16 },
    { id: 'coral', name: '珊瑚礁', emoji: '🪸', cost: 420, pts: 21 },
    { id: 'castle', name: '水中城堡', emoji: '🏰', cost: 650, pts: 27 }
  ];
  var DECOR_BY_ID = {};
  DECOR.forEach(function (d) { DECOR_BY_ID[d.id] = d; });
  /* 訂單買家（依玩家現有品系上門收購） */
  var BUYERS = [
    { name: '海鮮餐廳・阿海師', avatar: '👨‍🍳' },
    { name: '水族館・林館長', avatar: '🏛️' },
    { name: '收藏家・陳董', avatar: '🎩' },
    { name: '熱炒店・珠姐', avatar: '🍳' },
    { name: '壽司店・小林師傅', avatar: '🍣' }
  ];
  /* 獎章 */
  var MEDALS = [
    { id: 'firstBreed', emoji: '🐣', name: '初次繁殖', desc: '完成第一次繁殖', test: function (s) { return s.stats.bred >= 1; } },
    { id: 'gen5', emoji: '🌳', name: '五代同堂', desc: '擁有第 5 代個體', test: function (s) { return s.stats.maxGen >= 5; } },
    { id: 'orders10', emoji: '📦', name: '訂單達人', desc: '完成 10 張訂單', test: function (s) { return s.ordersDone >= 10; } },
    { id: 'rich', emoji: '💰', name: '金幣破萬', desc: '金幣曾達到 10000', test: function (s) { return s.stats.maxGold >= 10000; } },
    { id: 'photo10', emoji: '📸', name: '攝影師', desc: '拍下 10 張照片', test: function (s) { return s.stats.photos >= 10; } },
    { id: 'auction5', emoji: '🔨', name: '拍賣常客', desc: '拍賣成交 5 次', test: function (s) { return s.stats.auctions >= 5; } },
    { id: 'traits8', emoji: '🌈', name: '花紋收藏家', desc: '集滿 8 種遺傳特徵', test: function (s) { return Object.keys(s.traitSeen).length >= 8; } },
    { id: 'showcase', emoji: '🏛️', name: '展示館主', desc: '擴建到展示館', test: function (s) { return s.facility >= 3; } },
    { id: 'mixMaster', emoji: '🦐', name: '混養高手', desc: '同池養 3 種魚＋2 種蝦', test: function (s) { var fs = {}, ss = {}; s.pond.fish.forEach(function (f) { if (f.kind === 'shrimp') ss[f.sp] = true; else fs[f.sp] = true; }); return Object.keys(fs).length >= 3 && Object.keys(ss).length >= 2; } }
  ];

  var SAVE_KEY = 'farmGameV1';
  var BUG_SPOTS = [
    { x: 8, y: 12 }, { x: 34, y: 26 }, { x: 58, y: 10 },
    { x: 74, y: 34 }, { x: 20, y: 52 }, { x: 46, y: 58 }, { x: 68, y: 62 }
  ];

  /* ---------- 狀態 ---------- */
  function defaultState() {
    return {
      gold: 300, xp: 0, level: 1, day: 1,
      plots: Array.from({ length: 12 }, function () { return { crop: null, growth: 0, watered: false, pest: false }; }),
      seeds: { cabbage: 2, carrot: 1, corn: 0, tomato: 0, strawberry: 0, pumpkin: 0 },
      bag: {},
      fertilizer: 0,
      tools: { net: 1, shovel: 1, rod: 1 },
      bugsCaught: {}, fishCaught: {}, fishCounts: {},
      fieldBugs: [],
      digSpots: [],
      digsLeft: 3,
      fishToday: 0, bugsToday: 0, harvestToday: 0,
      trophies: 0, contestDone: false,
      npcDone: {},
      todayEvent: null,
      eventLog: [],
      /* 養殖場（老存檔沒有這些欄位時，load 會自動補預設值） */
      pond: { fish: [], feed: 2, pollution: 8, temp: 24, speed: 1, paused: false, hours: 0, nextId: 1 },
      facility: 0,
      autoFeed: false, autoFilter: false,
      orders: [], orderSeq: 1, ordersDone: 0,
      photos: [],
      medals: {},
      challenge: null, challengesDone: 0,
      tradeOffer: null,
      decorOwned: [],
      lastDecorDay: 0, lastAuctionDay: 0, collectLeft: 3,
      strainSeen: {}, traitSeen: {}, shrimpSeen: {},
      stats: { bred: 0, sold: 0, auctions: 0, photos: 0, maxGen: 0, maxGold: 0 }
    };
  }
  var state = defaultState();
  var hadSave = false;
  var selectedSeed = 'cabbage';
  var activeTab = 'farm';
  var npcLineIdx = {};
  /* 養殖場 UI / 模擬用（不存檔） */
  var pondSort = 'power';
  var pondTank = 'all';
  var pondKind = 'all';
  var selSireId = 0, selDamId = 0;
  var pondAccum = 0, pondRenderAt = 0, pondDeaths = 0;
  var auction = null;
  var fishing = { phase: 'idle', fish: null, zoneStart: 30, zoneWidth: 30, marker: 0, raf: 0, waitTimer: 0, startT: 0 };

  function load() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      hadSave = true;
      var saved = JSON.parse(raw);
      var fresh = defaultState();
      for (var k in fresh) if (saved[k] !== undefined) fresh[k] = saved[k];
      state = fresh;
    } catch (e) { /* 存檔損壞就用新局 */ }
  }
  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function rand(n) { return Math.floor(Math.random() * n); }
  function pickWeighted(items, weightFn) {
    var total = 0, i;
    for (i = 0; i < items.length; i++) total += weightFn(items[i]);
    var r = Math.random() * total;
    for (i = 0; i < items.length; i++) { r -= weightFn(items[i]); if (r <= 0) return items[i]; }
    return items[items.length - 1];
  }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function logEvent(text) {
    state.eventLog.unshift('第 ' + state.day + ' 天：' + text);
    if (state.eventLog.length > 12) state.eventLog.length = 12;
  }
  function addXp(n) {
    state.xp += n;
    var need = state.level * 100;
    if (state.xp >= need) {
      state.xp -= need;
      state.level += 1;
      state.gold += 50;
      toast('升級了！現在是 Lv.' + state.level + '，獎勵 50 金幣 🎉');
    }
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  /* ---------- 昆蟲生成 ---------- */
  function spawnBugs(count) {
    var present = {};
    state.fieldBugs.forEach(function (id) { present[id] = true; });
    var pool = BUGS.filter(function (b) { return !present[b.id]; });
    var guard = 0;
    while (state.fieldBugs.length < 5 && pool.length > 0 && guard++ < 40) {
      var b = pickWeighted(pool, function (x) {
        var w = x.rarity === 'common' ? 5 : x.rarity === 'uncommon' ? 3 : x.rarity === 'rare' ? 1.5 : 0.6;
        if (!state.bugsCaught[x.id]) w *= 1.6;
        return w;
      });
      state.fieldBugs.push(b.id);
      pool = pool.filter(function (x) { return x.id !== b.id; });
    }
  }

  /* ---------- 挖寶 ---------- */
  function rollDigReward() {
    var r = Math.random();
    if (r < 0.45) { var g = 30 + rand(91); return { type: 'gold', amount: g, label: '挖到 ' + g + ' 金幣！🪙' }; }
    if (r < 0.70) { var c = CROP_KEYS[rand(CROP_KEYS.length)]; return { type: 'seed', crop: c, amount: 2, label: '挖到 ' + CROPS[c].name + '種子 ×2！🌱' }; }
    if (r < 0.85) { return { type: 'fertilizer', amount: 1, label: '挖到肥料 ×1！💩' }; }
    return { type: 'stone', amount: 0, label: '只挖到一顆石頭……🪨' };
  }
  function newDigSpots() {
    state.digSpots = [0, 1, 2].map(function () { return { dug: false, reward: rollDigReward() }; });
    state.digsLeft = 2 + state.tools.shovel;
  }

  /* ---------- 渲染 ---------- */
  function renderTop() {
    if (state.gold > state.stats.maxGold) state.stats.maxGold = state.gold;
    $('goldVal').textContent = state.gold;
    $('dayVal').textContent = '第 ' + state.day + ' 天';
    $('xpVal').textContent = state.xp + '/' + (state.level * 100);
    $('lvBadge').textContent = 'Lv.' + state.level;
    var bar = $('eventBar');
    if (state.todayEvent) {
      bar.hidden = false;
      bar.textContent = state.todayEvent.text;
      bar.className = 'fm-event ' + (state.todayEvent.good ? 'good' : 'bad');
    } else {
      bar.hidden = true;
      bar.className = 'fm-event';
    }
  }

  function plotEmoji(p) {
    if (!p.crop) return '🕳️';
    var c = CROPS[p.crop];
    if (p.growth >= c.days) return c.emoji;
    if (p.growth === 0) return '🌱';
    if (p.growth < c.days / 2) return '🌿';
    return '🌾';
  }
  function plotLabel(p) {
    if (!p.crop) return '空地';
    var c = CROPS[p.crop];
    if (p.growth >= c.days) return c.name + '・可收成';
    return c.name + ' ' + p.growth + '/' + c.days + ' 天・預計第 ' + (state.day + (c.days - p.growth)) + ' 天成熟' + (p.watered ? '・已澆水' : '・缺水');
  }

  function renderFarm() {
    var el = $('tab-farm');
    var plotsHtml = state.plots.map(function (p, i) {
      var cls = 'fm-plot' + (p.watered ? ' watered' : '') + (p.crop && p.growth >= CROPS[p.crop].days ? ' ready' : '') + (p.pest ? ' pest' : '');
      return '<button type="button" class="' + cls + '" data-plot="' + i + '" aria-label="田地 ' + (i + 1) + ' ' + esc(plotLabel(p)) + '">' +
        '<span>' + plotEmoji(p) + '</span>' +
        '<span class="fm-plot-label">' + esc(plotLabel(p)) + '</span>' +
        (p.pest ? '<span class="fm-pest">🐛</span>' : '') + '</button>';
    }).join('');
    var seedsHtml = CROP_KEYS.map(function (k) {
      var c = CROPS[k];
      return '<button type="button" class="fm-seed' + (selectedSeed === k ? ' sel' : '') + '" data-seed="' + k + '">' +
        c.emoji + ' ' + c.name + '<br>種子 ' + c.seed + ' 金・持有 ' + (state.seeds[k] || 0) + '<br>生長 ' + c.days + ' 天・售價 ' + c.sell + ' 金</button>';
    }).join('');
    var bagItems = Object.keys(state.bag).filter(function (k) { return state.bag[k] > 0; });
    var bagHtml = bagItems.length
      ? bagItems.map(function (k) { return '<span class="fm-chip">' + CROPS[k].emoji + ' ' + CROPS[k].name + ' ×' + state.bag[k] + '</span>'; }).join('')
      : '<span class="fm-chip">背包是空的，收成後作物會放在這裡</span>';
    var bagValue = bagItems.reduce(function (sum, k) { return sum + state.bag[k] * CROPS[k].sell; }, 0);
    el.innerHTML =
      '<h2>🌱 農田</h2>' +
      '<p class="fm-sub">點空地播種，點作物澆水，長好就點收成。每天記得澆水才會長大，看到菜蟲要馬上點掉。</p>' +
      '<div class="fm-card"><div class="fm-row">' +
      '<button type="button" class="fm-btn blue" data-action="water-all">💧 全部澆水</button>' +
      '<button type="button" class="fm-btn gold" data-action="harvest-all">🌾 一鍵採收（' + state.plots.filter(function (p) { return p.crop && p.growth >= CROPS[p.crop].days; }).length + ' 格可收）</button>' +
      '<button type="button" class="fm-btn gold" data-action="fertilize">💩 施肥（持有 ' + state.fertilizer + '）</button>' +
      '<button type="button" class="fm-btn" data-action="end-day">🌙 結束今天 → 第 ' + (state.day + 1) + ' 天</button>' +
      '</div></div>' +
      '<div class="fm-plots">' + plotsHtml + '</div>' +
      '<div class="fm-card" style="margin-top:12px"><h3>🌾 選種子播種</h3><div class="fm-seed-picker">' + seedsHtml + '</div>' +
      '<p class="fm-sub">沒種子就去商店買。肥料可以讓一株長最慢的作物立刻長大 1 天。</p></div>' +
      '<div class="fm-card"><h3>🎒 背包</h3><div class="fm-bag">' + bagHtml + '</div>' +
      '<div class="fm-row" style="margin-top:10px"><button type="button" class="fm-btn gold" data-action="sell-all" ' + (bagValue <= 0 ? 'disabled' : '') + '>💰 全部賣出（' + bagValue + ' 金）</button></div></div>' +
      '<div class="fm-card"><h3>📜 事件紀錄</h3><ul class="fm-log">' +
      (state.eventLog.length ? state.eventLog.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') : '<li>還沒有事件發生，結束今天後可能會遇到突發事件。</li>') +
      '</ul></div>';
  }

  function renderBugs() {
    var el = $('tab-bugs');
    var caught = Object.keys(state.bugsCaught).length;
    var spots = state.fieldBugs.map(function (id, i) {
      var b = BUG_BY_ID[id];
      var pos = BUG_SPOTS[i % BUG_SPOTS.length];
      return '<button type="button" class="fm-critter" style="left:' + pos.x + '%;top:' + pos.y + '%" data-bug="' + id + '" aria-label="捕捉' + esc(b.name) + '">' + b.emoji + '</button>';
    }).join('');
    el.innerHTML =
      '<h2>🦋 捕蟲</h2>' +
      '<p class="fm-sub">昆蟲出現在草地上了，點一下就能用捕蟲網抓。圖鑑已收集 ' + caught + ' / 30 種，稀有昆蟲比較難抓，升級捕蟲網可以提高成功率。</p>' +
      '<div class="fm-field">' + (spots || '<p style="padding:20px">草地靜悄悄的……</p>') + '</div>' +
      '<div class="fm-row" style="margin-top:10px">' +
      '<button type="button" class="fm-btn" data-action="reshuffle-bugs">🔄 換一批昆蟲</button>' +
      '<span class="fm-chip">今天已捕 ' + state.bugsToday + ' 隻</span>' +
      '<span class="fm-chip">捕蟲網 Lv.' + state.tools.net + '</span>' +
      '</div>';
  }

  function renderFish() {
    var el = $('tab-fish');
    var caught = Object.keys(state.fishCaught).length;
    var body = '';
    if (fishing.phase === 'idle') {
      body = '<div class="fm-fishwait">🐟💦<br>池塘很平靜……</div>' +
        '<button type="button" class="fm-btn blue" data-action="cast">🎣 拋竿釣魚</button>';
    } else if (fishing.phase === 'waiting') {
      body = '<div class="fm-fishwait">🎣<br>等待魚上鉤……</div>' +
        '<button type="button" class="fm-btn ghost" data-action="cancel-fish">放棄</button>';
    } else {
      body = '<div class="fm-fishwait">❗有魚上鉤了！<br><small>紅色標記進到綠色區間時按收竿</small></div>' +
        '<div class="fm-fishbar"><div class="fm-fishzone" id="fishZone" style="left:' + fishing.zoneStart + '%;width:' + fishing.zoneWidth + '%"></div>' +
        '<div class="fm-fishmark" id="fishMark" style="left:' + fishing.marker + '%"></div></div>' +
        '<button type="button" class="fm-btn blue" data-action="reel">🎣 收竿！</button>';
    }
    el.innerHTML =
      '<h2>🎣 釣魚</h2>' +
      '<p class="fm-sub">拋竿後等魚上鉤，紅色標記進綠區就收竿。魚圖鑑已收集 ' + caught + ' / 10 種，今天已釣 ' + state.fishToday + ' 條，釣竿 Lv.' + state.tools.rod + '。</p>' +
      '<div class="fm-field pond"><div class="fm-card" style="margin:12px">' + body + '</div></div>';
  }

  function renderDig() {
    var el = $('tab-dig');
    var mounds = state.digSpots.map(function (s, i) {
      var pos = [{ x: 8, y: 18 }, { x: 40, y: 40 }, { x: 68, y: 16 }][i];
      if (s.dug) return '<div class="fm-mound" style="left:' + pos.x + '%;top:' + pos.y + '%">🕳️<small>' + esc(s.reward.label) + '</small></div>';
      return '<button type="button" class="fm-mound" style="left:' + pos.x + '%;top:' + pos.y + '%" data-dig="' + i + '" aria-label="挖掘藏寶點 ' + (i + 1) + '">⛰️<small>挖挖看</small></button>';
    }).join('');
    el.innerHTML =
      '<h2>⛏️ 挖寶藏</h2>' +
      '<p class="fm-sub">每天會出現 3 個藏寶點，今天還能挖 ' + state.digsLeft + ' 次。可能挖到金幣、稀有種子或肥料，也可能只是一顆石頭。鏟子升級可以增加每日次數。</p>' +
      '<div class="fm-field dig">' + mounds + '</div>';
  }

  function renderNpc() {
    var el = $('tab-npc');
    var contest = CONTESTS[state.day % CONTESTS.length];
    var npcHtml = NPCS.map(function (n) {
      var done = !!state.npcDone[n.id];
      var canDo = n.task.need(state);
      var idx = npcLineIdx[n.id] || 0;
      return '<div class="fm-card"><div class="fm-npc">' +
        '<div class="fm-npc-avatar">' + n.avatar + '</div>' +
        '<div class="fm-npc-body"><h3>' + esc(n.name) + '</h3><div class="fm-role">' + esc(n.role) + '</div>' +
        '<div class="fm-npc-say">「' + esc(n.lines[idx % n.lines.length]) + '」</div>' +
        '<div class="fm-row"><button type="button" class="fm-btn ghost small" data-talk="' + n.id + '">💬 聊天</button>' +
        (n.model ? '<button type="button" class="fm-btn ghost small" data-npc3d="' + n.id + '">🧍 看 3D</button>' : '') +
        '<button type="button" class="fm-btn small" data-task="' + n.id + '" ' + (done || !canDo ? 'disabled' : '') + '>' +
        (done ? '✅ 今天已完成' : '🎁 ' + esc(n.task.label) + '（獎勵 ' + n.task.gold + ' 金）') + '</button></div>' +
        '</div></div></div>';
    }).join('');
    el.innerHTML =
      '<h2>🧑‍🌾 村民</h2>' +
      '<p class="fm-sub">跟村民聊天拿提示，每天可以各完成一次小任務。每天還有一場競賽，跟冠軍阿哲比成績。</p>' +
      npcHtml +
      '<div class="fm-card"><h3>' + CHAMPION.avatar + ' ' + esc(CHAMPION.name) + '・' + esc(CHAMPION.role) + '</h3>' +
      '<p class="fm-sub">今天的競賽：' + contest.emoji + contest.name + '（比' + contest.scoreLabel + '，目前你今天是 ' + contest.score(state) + '）</p>' +
      '<div class="fm-row"><button type="button" class="fm-btn gold" data-action="contest" ' + (state.contestDone ? 'disabled' : '') + '>' +
      (state.contestDone ? '✅ 今天已比過了' : '🏆 參加' + contest.name) + '</button>' +
      '<span class="fm-chip">獎盃 ×' + state.trophies + '</span></div>' +
      '<p class="fm-sub">贏了得 150 金幣＋1 座獎盃，輸了也有 20 金幣安慰獎。</p></div>';
  }

  function renderDex() {
    var el = $('tab-dex');
    var bugsCaught = Object.keys(state.bugsCaught).length;
    var fishCaught = Object.keys(state.fishCaught).length;
    var bugHtml = BUGS.map(function (b) {
      var got = !!state.bugsCaught[b.id];
      return '<div class="fm-dex-item' + (got ? '' : ' locked') + '"><span class="fm-dex-emoji">' + (got ? b.emoji : '❓') + '</span>' +
        (got ? esc(b.name) : '???') + '<br><span class="fm-rarity' + (b.rarity === 'rare' || b.rarity === 'legendary' ? ' ' + b.rarity : '') + '">' +
        RARITY_LABEL[b.rarity] + '・' + esc(b.place) + '</span></div>';
    }).join('');
    var fishHtml = FISH.map(function (f) {
      var n = state.fishCounts[f.id] || 0;
      var got = n > 0;
      var thumb = got
        ? '<img class="fm-dex-thumb" src="' + FISH_MODEL_BASE + f.model + '_cover.webp" alt="' + esc(f.name) + '" loading="lazy">'
        : '<span class="fm-dex-emoji">❓</span>';
      return '<div class="fm-dex-item' + (got ? '' : ' locked') + '"' + (got ? ' data-fish3d="' + f.id + '" role="button" title="點開看 3D"' : '') + '>' + thumb +
        (got ? esc(f.name) + ' ×' + n : '???') + '<br><span class="fm-rarity' + (f.rarity === 'rare' || f.rarity === 'legendary' ? ' ' + f.rarity : '') + '">' +
        RARITY_LABEL[f.rarity] + '・售價 ' + f.price + ' 金</span></div>';
    }).join('');
    var shrimpKinds = Object.keys(state.shrimpSeen || {}).length;
    var shrimpHtml = SHRIMP.map(function (f) {
      var got = !!state.shrimpSeen[f.id];
      var n = state.pond.fish.filter(function (x) { return x.sp === f.id; }).length;
      return '<div class="fm-dex-item' + (got ? '' : ' locked') + '"><span class="fm-dex-emoji">' + (got ? f.emoji : '❓') + '</span>' +
        (got ? esc(f.name) + '・目前 ' + n + ' 隻' : '???') + '<br><span class="fm-rarity">' + TIER_LABEL[speciesTier(f)] + '・售價 ' + f.price + ' 金</span></div>';
    }).join('');
    var strainHtml = STRAIN_KEYS.map(function (k) {
      var got = !!state.strainSeen[k];
      return '<div class="fm-dex-item' + (got ? '' : ' locked') + '"><span class="fm-dex-emoji">' + (got ? '🐠' : '❓') + '</span>' +
        (got ? STRAINS[k].name : '???') + '<br><span class="fm-rarity">售價倍率 ×' + STRAINS[k].mult.toFixed(2) + '</span></div>';
    }).join('');
    var traitHtml = ALL_TRAITS.map(function (t) {
      var got = !!state.traitSeen[t];
      return '<div class="fm-dex-item' + (got ? '' : ' locked') + '"><span class="fm-dex-emoji">' + (got ? '✨' : '❓') + '</span>' +
        (got ? t : '???') + '<br><span class="fm-rarity">遺傳特徵</span></div>';
    }).join('');
    var photoHtml = state.photos.length ? '<div class="fm-photos">' + state.photos.slice(0, 12).map(function (ph) {
      return '<div class="fm-photo"><span class="fm-photo-emoji">' + SP_BY_ID[ph.sp].emoji + '</span><b>' + esc(SP_BY_ID[ph.sp].name) + '</b>' +
        STRAINS[ph.strain].name + '・第 ' + ph.gen + ' 代<br>體型 ' + ph.size + '・品質 ' + ph.quality + '<br>評分 ' + ph.score + ' 分・第 ' + ph.day + ' 天</div>';
    }).join('') + '</div>' : '<p class="fm-sub">還沒有照片。去養殖場幫你的魚拍照，第一張照片等你來拍 📷</p>';
    var medalHtml = '<div class="fm-medals">' + MEDALS.map(function (m) {
      var got = !!state.medals[m.id];
      return '<div class="fm-medal ' + (got ? 'got' : 'locked') + '"><span class="fm-medal-emoji">' + (got ? m.emoji : '🔒') + '</span>' +
        (got ? esc(m.name) : '???') + '<br><span class="fm-rarity">' + esc(m.desc) + (got ? '・第 ' + state.medals[m.id] + ' 天' : '') + '</span></div>';
    }).join('') + '</div>';
    el.innerHTML =
      '<h2>📖 圖鑑</h2>' +
      '<p class="fm-sub">昆蟲圖鑑 ' + bugsCaught + ' / 30・魚圖鑑 ' + fishCaught + ' / 10・蝦圖鑑 ' + shrimpKinds + ' / 5・獎盃 ' + state.trophies + ' 座・等級 Lv.' + state.level + '</p>' +
      '<div class="fm-card"><h3>🦋 昆蟲圖鑑</h3><div class="fm-dex">' + bugHtml + '</div></div>' +
      '<div class="fm-card"><h3>🐟 魚圖鑑</h3><div class="fm-dex">' + fishHtml + '</div></div>' +
      '<div class="fm-card"><h3>🦐 蝦圖鑑</h3><div class="fm-dex">' + shrimpHtml + '</div><p class="fm-sub">蝦跟魚混養同池：蝦吃殘餌清水質、對水質比魚敏感；品系與遺傳特徵跟魚共用同一套收集。</p></div>' +
      '<div class="fm-card"><h3>🧬 品系與遺傳特徵圖鑑</h3><div class="fm-dex">' + strainHtml + traitHtml + '</div>' +
      '<p class="fm-sub">品系 ' + Object.keys(state.strainSeen).length + ' / 5・特徵 ' + Object.keys(state.traitSeen).length + ' / 8：不同品系混配繁殖有機會讓子代帶上新特徵，也可能返祖。</p></div>' +
      '<div class="fm-card"><h3>📸 攝影收藏（' + state.photos.length + ' 張）</h3>' + photoHtml + '</div>' +
      '<div class="fm-card"><h3>🏅 獎章牆（' + Object.keys(state.medals).length + ' / ' + MEDALS.length + '）</h3>' + medalHtml + '</div>' +
      '<div class="fm-card"><h3>📜 事件紀錄</h3><ul class="fm-log">' +
      (state.eventLog.length ? state.eventLog.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') : '<li>還沒有事件紀錄。</li>') +
      '</ul></div>';
  }

  function renderTab() {
    document.querySelectorAll('.fm-bottom button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === activeTab);
    });
    document.querySelectorAll('.fm-tab').forEach(function (s) {
      s.hidden = s.getAttribute('data-tab') !== activeTab;
    });
    if (activeTab === 'farm') renderFarm();
    else if (activeTab === 'bugs') renderBugs();
    else if (activeTab === 'fish') renderFish();
    else if (activeTab === 'dig') renderDig();
    else if (activeTab === 'npc') renderNpc();
    else if (activeTab === 'pond') renderPond();
    else if (activeTab === 'dex') renderDex();
  }
  function renderAll() { renderTop(); renderTab(); }

  /* ---------- 農田操作 ---------- */
  function plotClick(i) {
    var p = state.plots[i];
    if (p.pest) {
      p.pest = false;
      addXp(5);
      toast('抓掉菜蟲了！作物保住了 🐛');
      save(); renderAll();
      return;
    }
    if (p.crop && p.growth >= CROPS[p.crop].days) {
      var c = CROPS[p.crop];
      var amount = (state.todayEvent && state.todayEvent.kind === 'harvest') ? 2 : 1;
      state.bag[p.crop] = (state.bag[p.crop] || 0) + amount;
      state.harvestToday += amount;
      addXp(5);
      toast('收成 ' + c.name + ' ×' + amount + '！' + (amount > 1 ? '今天是豐收日，收成加倍！' : ''));
      p.crop = null; p.growth = 0; p.watered = false;
      save(); renderAll();
      return;
    }
    if (!p.crop) {
      if ((state.seeds[selectedSeed] || 0) <= 0) { toast('沒有' + CROPS[selectedSeed].name + '種子了，去商店買吧 🛒'); return; }
      state.seeds[selectedSeed] -= 1;
      p.crop = selectedSeed; p.growth = 0; p.watered = false;
      toast('播下' + CROPS[selectedSeed].name + '種子 🌱');
      save(); renderAll();
      return;
    }
    if (!p.watered) {
      p.watered = true;
      toast('澆水了 💧（結束今天時會長大 1 天）');
      save(); renderAll();
      return;
    }
    toast('已經澆過水了，等結束今天就會長大 🌱');
  }
  function harvestAll() {
    var n = 0, total = 0;
    state.plots.forEach(function (p) {
      if (p.crop && p.growth >= CROPS[p.crop].days) {
        var amount = (state.todayEvent && state.todayEvent.kind === 'harvest') ? 2 : 1;
        state.bag[p.crop] = (state.bag[p.crop] || 0) + amount;
        state.harvestToday += amount;
        p.crop = null; p.growth = 0; p.watered = false; p.pest = false;
        n++; total += amount;
      }
    });
    if (n > 0) { addXp(5 * n); toast('一鍵採收完成 🌾 共 ' + n + ' 格、' + total + ' 份作物進背包！'); }
    else toast('還沒有成熟的作物，再等等 🌱');
    save(); renderAll();
  }
  function waterAll() {
    var n = 0;
    state.plots.forEach(function (p) { if (p.crop && !p.watered) { p.watered = true; n++; } });
    toast(n > 0 ? '全部澆水完成 💧（' + n + ' 株）' : '沒有需要澆水的作物');
    save(); renderAll();
  }
  function fertilize() {
    if (state.fertilizer <= 0) { toast('沒有肥料了，挖寶或商店可以取得 💩'); return; }
    var target = null;
    state.plots.forEach(function (p) {
      if (p.crop && p.growth < CROPS[p.crop].days && (!target || p.growth < target.growth)) target = p;
    });
    if (!target) { toast('沒有正在生長的作物可以施肥'); return; }
    state.fertilizer -= 1;
    target.growth += 1;
    toast('施肥了！' + CROPS[target.crop].name + '立刻長大 1 天 💩');
    save(); renderAll();
  }
  function sellAll() {
    var total = 0;
    Object.keys(state.bag).forEach(function (k) { total += (state.bag[k] || 0) * CROPS[k].sell; state.bag[k] = 0; });
    if (total <= 0) { toast('背包是空的，沒東西可賣'); return; }
    state.gold += total;
    addXp(5);
    toast('賣出作物，賺了 ' + total + ' 金幣！💰');
    save(); renderAll();
  }

  /* ---------- 捕蟲 ---------- */
  function catchBug(id) {
    var b = BUG_BY_ID[id];
    if (!b) return;
    var chance = RARITY_CHANCE[b.rarity] + (state.tools.net - 1) * 0.1;
    if (chance > 0.95) chance = 0.95;
    if (Math.random() > chance) {
      state.fieldBugs = state.fieldBugs.filter(function (x) { return x !== id; });
      spawnBugs(0);
      toast(b.name + '跑掉了……（成功率 ' + Math.round(chance * 100) + '%）💨');
      save(); renderAll();
      return;
    }
    var first = !state.bugsCaught[id];
    state.bugsCaught[id] = true;
    state.bugsToday += 1;
    state.gold += RARITY_GOLD[b.rarity];
    addXp(b.rarity === 'legendary' ? 15 : b.rarity === 'rare' ? 10 : 5);
    state.fieldBugs = state.fieldBugs.filter(function (x) { return x !== id; });
    spawnBugs(0);
    toast((first ? '新發現！' : '') + '抓到' + b.name + '！＋' + RARITY_GOLD[b.rarity] + ' 金幣 ' + b.emoji);
    save(); renderAll();
  }

  /* ---------- 3D 魚檢視（model-viewer，點開才載入） ---------- */
  var MV_BASE = '/games/confinement-escape/';
  var MV_READY = null;
  function loadModelViewer() {
    if (MV_READY) return MV_READY;
    var existing = null;
    try { existing = customElements.get('model-viewer'); } catch (e) {}
    if (existing) { MV_READY = Promise.resolve(); return MV_READY; }
    MV_READY = import(MV_BASE + 'model-viewer.min.js').catch(function (e) { MV_READY = null; throw e; });
    return MV_READY;
  }
  function fishViewerHtml(fish, poster) {
    var src = FISH_MODEL_BASE + fish.model + '_lo.glb';
    return '<model-viewer class="fm-fish3d" src="' + src + '"' +
      (poster ? ' poster="' + poster + '"' : '') +
      ' alt="' + esc(fish.name) + ' 3D" camera-controls auto-rotate auto-rotate-delay="1000" rotation-per-second="20deg"' +
      ' field-of-view="30deg" shadow-intensity="0.5" exposure="1"></model-viewer>';
  }
  function showFish3D(fish) {
    var n = state.fishCounts[fish.id] || 0;
    var poster = FISH_MODEL_BASE + fish.model + '_cover.webp';
    openModal('<h2>🎣 ' + esc(fish.name) + '</h2>' +
      '<p class="fm-sub">' + RARITY_LABEL[fish.rarity] + '・已釣到 ×' + n + '・售價 ' + fish.price + ' 金</p>' +
      '<div class="fm-fish3d-wrap">' + fishViewerHtml(fish, poster) + '</div>' +
      '<p class="fm-sub">可以拖著轉，看看牠的真面目 🐟</p>' +
      '<div class="fm-row"><button type="button" class="fm-btn" data-action="close-modal">收起來</button></div>');
    loadModelViewer().catch(function () {
      var wrap = document.querySelector('.fm-fish3d-wrap');
      if (wrap) wrap.innerHTML = '<div class="fm-fishwait">3D 檢視器載入失敗，請檢查網路後重試。</div>';
    });
  }

  /* ---------- 村民 3D 檢視（model-viewer，阿明的人偶在 ddd-models @v15） ---------- */
  var NPC_BY_ID = {};
  NPCS.forEach(function (n) { NPC_BY_ID[n.id] = n; });
  function npcViewerHtml(npc) {
    var src = DOLL_MODEL_BASE + npc.model + '.glb';
    return '<model-viewer class="fm-fish3d" src="' + src + '"' +
      ' alt="' + esc(npc.name) + ' 3D" camera-controls auto-rotate auto-rotate-delay="1000" rotation-per-second="20deg"' +
      ' field-of-view="30deg" shadow-intensity="0.5" exposure="1" camera-target="0m 0.85m 0m"></model-viewer>';
  }
  function showNpc3D(npc) {
    if (!npc || !npc.model) return;
    openModal('<h2>🧍 ' + esc(npc.name) + '</h2>' +
      '<p class="fm-sub">' + esc(npc.role) + '</p>' +
      '<div class="fm-fish3d-wrap">' + npcViewerHtml(npc) + '</div>' +
      '<p class="fm-sub">可以拖著轉，看看他的真面目 🧍</p>' +
      '<div class="fm-row"><button type="button" class="fm-btn" data-action="close-modal">收起來</button></div>');
    loadModelViewer().catch(function () {
      var wrap = document.querySelector('.fm-fish3d-wrap');
      if (wrap) wrap.innerHTML = '<div class="fm-fishwait">3D 檢視器載入失敗，請檢查網路後重試。</div>';
    });
  }

  /* ---------- 釣魚 ---------- */
  function stopFishingTimers() {
    clearTimeout(fishing.waitTimer);
    cancelAnimationFrame(fishing.raf);
  }
  function startFishing() {
    if (fishing.phase !== 'idle') return;
    fishing.phase = 'waiting';
    renderTab();
    fishing.waitTimer = setTimeout(function () {
      if (fishing.phase !== 'waiting') return;
      fishing.phase = 'bite';
      var fish = pickWeighted(FISH, function (f) {
        return f.rarity === 'common' ? 5 : f.rarity === 'uncommon' ? 3 : f.rarity === 'rare' ? 1.5 : 0.6;
      });
      fishing.fish = fish;
      fishing.zoneWidth = Math.max(14, 34 - fish.diff * 3 + (state.tools.rod - 1) * 6);
      fishing.zoneStart = 8 + rand(Math.max(1, 84 - fishing.zoneWidth));
      fishing.startT = performance.now();
      renderTab();
      var tick = function () {
        if (fishing.phase !== 'bite') return;
        var t = (performance.now() - fishing.startT) / 1000;
        var speed = 1.1 + fish.diff * 0.35;
        fishing.marker = 50 + 46 * Math.sin(t * speed * Math.PI);
        var mark = $('fishMark');
        if (mark) mark.style.left = fishing.marker + '%';
        fishing.raf = requestAnimationFrame(tick);
      };
      fishing.raf = requestAnimationFrame(tick);
    }, 1200 + rand(2200));
  }
  function reelIn() {
    if (fishing.phase !== 'bite') return;
    stopFishingTimers();
    var m = fishing.marker;
    var ok = m >= fishing.zoneStart && m <= fishing.zoneStart + fishing.zoneWidth;
    var fish = fishing.fish;
    fishing.phase = 'idle';
    if (ok && fish) {
      state.fishCaught[fish.id] = true;
      state.fishCounts[fish.id] = (state.fishCounts[fish.id] || 0) + 1;
      state.fishToday += 1;
      state.gold += fish.price;
      addXp(fish.rarity === 'legendary' ? 15 : fish.rarity === 'rare' ? 10 : 5);
      toast('釣到' + fish.name + '！賣了 ' + fish.price + ' 金幣 🎣' + (fish.rarity === 'legendary' ? '（傳說！）' : ''));
      showFish3D(fish);
    } else {
      toast('魚跑掉了……再試一次！🐟');
    }
    save(); renderAll();
  }
  function cancelFishing() {
    stopFishingTimers();
    fishing.phase = 'idle';
    renderTab();
  }

  /* ---------- 挖寶 ---------- */
  function digSpot(i) {
    var s = state.digSpots[i];
    if (!s || s.dug) return;
    if (state.digsLeft <= 0) { toast('今天的挖掘次數用完了，明天再來 ⛏️'); return; }
    state.digsLeft -= 1;
    s.dug = true;
    var r = s.reward;
    if (r.type === 'gold') state.gold += r.amount;
    if (r.type === 'seed') state.seeds[r.crop] = (state.seeds[r.crop] || 0) + r.amount;
    if (r.type === 'fertilizer') state.fertilizer += r.amount;
    addXp(5);
    logEvent('挖寶：' + r.label);
    toast(r.label);
    save(); renderAll();
  }

  /* ---------- NPC 與競賽 ---------- */
  function talkNpc(id) {
    npcLineIdx[id] = (npcLineIdx[id] || 0) + 1;
    renderTab();
  }
  function completeTask(id) {
    var n = NPCS.find(function (x) { return x.id === id; });
    if (!n || state.npcDone[id] || !n.task.need(state)) return;
    n.task.pay(state);
    state.npcDone[id] = true;
    state.gold += n.task.gold;
    addXp(n.task.xp);
    toast(n.task.doneText + '（＋' + n.task.gold + ' 金幣）');
    save(); renderAll();
  }
  function enterContest() {
    if (state.contestDone) return;
    var contest = CONTESTS[state.day % CONTESTS.length];
    var mine = contest.score(state);
    var champ = contest.base + rand(contest.spread + 1) + Math.floor(state.level / 2);
    state.contestDone = true;
    if (mine >= champ) {
      state.trophies += 1;
      state.gold += 150;
      addXp(20);
      logEvent(contest.name + '獲勝！' + mine + ' 比 ' + champ + '，贏得獎盃 🏆');
      toast('🏆 ' + contest.name + '獲勝！' + mine + ' 比 ' + champ + '，＋150 金幣＋1 獎盃！');
    } else {
      state.gold += 20;
      logEvent(contest.name + '落敗，' + mine + ' 比 ' + champ + '，阿哲獲勝');
      toast(contest.name + '落敗……' + mine + ' 比 ' + champ + '，安慰獎 20 金幣，再接再厲！');
    }
    save(); renderAll();
  }

  /* ---------- 突發事件與換天 ---------- */
  function rollEvent() {
    if (Math.random() > 0.3) { state.todayEvent = null; return; }
    var r = Math.random();
    if (r < 0.4) {
      var planted = state.plots.map(function (p, i) { return p.crop ? i : -1; }).filter(function (i) { return i >= 0; });
      if (planted.length > 0) {
        var idx = planted[rand(planted.length)];
        state.plots[idx].pest = true;
        state.todayEvent = { kind: 'pest', good: false, text: '🐛 突發事件：菜蟲偷吃作物！第 ' + (idx + 1) + ' 號田的' + CROPS[state.plots[idx].crop].name + '被菜蟲盯上了，快點那格田把蟲抓掉，不然明天就枯掉了！' };
        logEvent('菜蟲偷吃作物（第 ' + (idx + 1) + ' 號田）');
        return;
      }
    }
    if (r < 0.6) {
      state.todayEvent = { kind: 'harvest', good: true, text: '🌞 突發事件：今天是豐收日！今天收成的作物全部加倍！' };
      logEvent('豐收日：收成加倍');
      return;
    }
    if (r < 0.8) {
      state.fertilizer += 1;
      var giftSeed = CROP_KEYS[rand(CROP_KEYS.length)];
      state.seeds[giftSeed] = (state.seeds[giftSeed] || 0) + 2;
      state.todayEvent = { kind: 'visitor', good: true, text: '🎁 突發事件：路過的旅人很喜歡你的農場，送了你肥料 ×1 和' + CROPS[giftSeed].name + '種子 ×2！（農場沒有保底收入，物資就是最好的禮物）' };
      logEvent('訪客送禮：肥料 ×1、' + CROPS[giftSeed].name + '種子 ×2');
      return;
    }
    state.plots.forEach(function (p) { if (p.crop) p.watered = true; });
    state.todayEvent = { kind: 'rain', good: true, text: '🌧️ 突發事件：午後下了一場雨，所有作物都澆好水了！' };
    logEvent('午後陣雨：全部作物已澆水');
  }
  function endDay() {
    cancelFishing();
    var withered = 0, grown = 0;
    state.plots.forEach(function (p) {
      if (p.pest) { p.crop = null; p.growth = 0; p.pest = false; p.watered = false; withered++; return; }
      if (p.crop && p.watered) { p.growth = Math.min(CROPS[p.crop].days, p.growth + 1); grown++; }
      p.watered = false;
    });
    state.day += 1;
    state.fishToday = 0; state.bugsToday = 0; state.harvestToday = 0;
    state.contestDone = false;
    state.npcDone = {};
    state.todayEvent = null;
    state.collectLeft = 3;
    spawnBugs(0);
    newDigSpots();
    /* 經濟：每日營運成本（農場維護＋養殖飼料），收入全靠產出、沒有保底 */
    var upkeep = 8 + pondCounts().fish * 2 + pondCounts().shrimp + state.facility * 6;
    state.gold -= upkeep;
    logEvent('營運成本 －' + upkeep + ' 金（維護＋飼料）');
    if (state.gold < 60 && state.gold >= 0) toast('⚠️ 金幣只剩 ' + state.gold + '，快把產出賣掉，扣成負數會破產歸零！');
    /* 訂單：到期扣天數、過期移除、新訂單照現有品系上門 */
    state.orders.forEach(function (o) { o.daysLeft -= 1; });
    var expired = state.orders.filter(function (o) { return o.daysLeft <= 0; });
    if (expired.length) logEvent(expired.length + ' 張訂單過期未交');
    state.orders = state.orders.filter(function (o) { return o.daysLeft > 0; });
    var newOrder = genOrder(false) || (state.orders.length === 0 ? genOrder(true) : null);
    if (newOrder) toast('📋 新訂單！' + newOrder.buyer + ' 想收購' + newOrder.label + '，去養殖場訂單板看看');
    /* 限時挑戰：過期換新 */
    if (state.challenge) {
      state.challenge.daysLeft -= 1;
      if (state.challenge.daysLeft <= 0) { logEvent('限時挑戰過期'); state.challenge = null; }
    }
    if (!state.challenge) genChallenge();
    /* 私藏交換：每天新提議 */
    if (!state.tradeOffer || Math.random() < 0.5) genTradeOffer();
    /* 水溫隨季節緩慢變化（環境因素） */
    var seasonTarget = 24 + Math.round(4 * Math.sin(state.day / 9));
    if (state.pond.temp < seasonTarget) state.pond.temp += 1;
    else if (state.pond.temp > seasonTarget) state.pond.temp -= 1;
    rollEvent();
    checkMedals();
    var summary = '第 ' + state.day + ' 天開始了！';
    if (grown > 0) summary += ' ' + grown + ' 株作物長大了。';
    if (withered > 0) summary += ' ' + withered + ' 株作物被菜蟲吃枯了……';
    if (state.todayEvent) summary += ' ' + state.todayEvent.text;
    toast(summary);
    save(); renderAll();
    checkBankrupt();
  }

  /* ---------- 商店與說明 ---------- */
  function openModal(html) {
    $('modalRoot').innerHTML = '<div class="fm-modal-backdrop"><div class="fm-modal">' + html + '</div></div>';
    var backdrop = $('modalRoot').firstChild;
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeModal(); });
    backdrop.firstChild.addEventListener('click', handleModalClick);
  }
  function handleModalClick(e) {
    var t = e.target.closest('[data-buy-seed],[data-buy-upgrade],[data-buy-fertilizer],[data-action],[data-auction],[data-auction-sell],[data-buy-fry],[data-buy-auto]');
    if (!t) return;
    if (t.hasAttribute('data-auction')) { auctionAction(t.getAttribute('data-auction')); return; }
    if (t.hasAttribute('data-auction-sell')) { startAuctionSell(parseInt(t.getAttribute('data-auction-sell'), 10)); return; }
    if (t.hasAttribute('data-buy-fry')) {
      var fsp = SP_BY_ID[t.getAttribute('data-buy-fry')];
      var fcost = FRY_COST[speciesTier(fsp)];
      if (pondFull()) { toast('池塘滿了，先清出空間'); return; }
      if (state.gold < fcost) { toast('金幣不夠'); return; }
      state.gold -= fcost;
      var nf = makeFish(fsp.id, rollStrain(fsp.id), { tank: 'nursery' });
      save(); showShop(); renderTop();
      toast('買了' + fsp.name + (nf.kind === 'shrimp' ? '蝦苗' : '魚苗') + '（' + STRAINS[nf.strain].name + '・' + (nf.sex === 'M' ? '♂' : '♀') + '），已放進育苗池 ' + (nf.kind === 'shrimp' ? '🦐' : '🐟'));
      return;
    }
    if (t.hasAttribute('data-buy-auto')) {
      var kind = t.getAttribute('data-buy-auto');
      var acost = kind === 'feeder' ? 600 : 900;
      if (state.gold < acost) { toast('金幣不夠'); return; }
      state.gold -= acost;
      if (kind === 'feeder') state.autoFeed = true; else state.autoFilter = true;
      save(); showShop(); renderTop();
      toast((kind === 'feeder' ? '自動餵食器' : '自動濾水器') + '安裝完成！⚙️');
      return;
    }
    if (t.hasAttribute('data-buy-seed')) {
      var k = t.getAttribute('data-buy-seed');
      if (state.gold < CROPS[k].seed) { toast('金幣不夠'); return; }
      state.gold -= CROPS[k].seed;
      state.seeds[k] = (state.seeds[k] || 0) + 1;
      save(); showShop(); renderTop();
      toast('買了' + CROPS[k].name + '種子 🌱');
      return;
    }
    if (t.hasAttribute('data-buy-upgrade')) {
      var u = t.getAttribute('data-buy-upgrade');
      var lv = state.tools[u];
      var cost = UPGRADES[u].costs[lv];
      if (state.gold < cost) { toast('金幣不夠'); return; }
      state.gold -= cost;
      state.tools[u] = lv + 1;
      if (u === 'shovel') state.digsLeft += 1;
      save(); showShop(); renderTop();
      toast(UPGRADES[u].name + '升到 Lv.' + state.tools[u] + '！🔧');
      return;
    }
    if (t.hasAttribute('data-buy-fertilizer')) {
      if (state.gold < 25) { toast('金幣不夠'); return; }
      state.gold -= 25;
      state.fertilizer += 1;
      save(); showShop(); renderTop();
      toast('買了肥料 ×1 💩');
      return;
    }
    if (t.getAttribute('data-action') === 'bankrupt-reset') {
      localStorage.removeItem(SAVE_KEY);
      state = defaultState();
      selSireId = 0; selDamId = 0; auction = null;
      seedStarterFish();
      genChallenge();
      spawnBugs(5);
      newDigSpots();
      closeModal();
      save(); renderAll();
      toast('新的農場開始了！🌱 開局資金 300 金，記得留周轉金');
      return;
    }
    if (t.getAttribute('data-action') === 'close-modal') closeModal();
  }
  function closeModal() { $('modalRoot').innerHTML = ''; }
  function showShop() {
    var seedHtml = CROP_KEYS.map(function (k) {
      var c = CROPS[k];
      return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + c.emoji + ' ' + c.name + '種子</b><small>生長 ' + c.days + ' 天・收成售價 ' + c.sell + ' 金・持有 ' + (state.seeds[k] || 0) + '</small></div>' +
        '<button type="button" class="fm-btn small" data-buy-seed="' + k + '"' + (state.gold < c.seed ? ' disabled' : '') + '>' + c.seed + ' 金買 1 顆</button></div>';
    }).join('');
    var upHtml = Object.keys(UPGRADES).map(function (k) {
      var u = UPGRADES[k];
      var lv = state.tools[k];
      if (lv >= u.max) return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + u.name + ' Lv.' + lv + '（已滿級）</b><small>' + u.desc + '</small></div></div>';
      var cost = u.costs[lv];
      return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + u.name + ' Lv.' + lv + ' → Lv.' + (lv + 1) + '</b><small>' + u.desc + '</small></div>' +
        '<button type="button" class="fm-btn small" data-buy-upgrade="' + k + '"' + (state.gold < cost ? ' disabled' : '') + '>' + cost + ' 金升級</button></div>';
    }).join('');
    var fryHtml = FISH.map(function (f) {
      var tier = speciesTier(f);
      var cost = FRY_COST[tier];
      return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + f.emoji + ' ' + f.name + '魚苗</b><small>' + TIER_LABEL[tier] + '・品系隨機（多為野生系）・養大後售價基準 ' + f.price + ' 金</small></div>' +
        '<button type="button" class="fm-btn small" data-buy-fry="' + f.id + '"' + (state.gold < cost || pondFull() ? ' disabled' : '') + '>' + cost + ' 金買 1 隻</button></div>';
    }).join('');
    var shrimpFryHtml = SHRIMP.map(function (f) {
      var tier = speciesTier(f);
      var cost = FRY_COST[tier];
      return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + f.emoji + ' ' + f.name + '蝦苗</b><small>' + TIER_LABEL[tier] + '・品系隨機' + (f.id === 'crystal' ? '（花紋變化最豐富）' : '') + '・養大後售價基準 ' + f.price + ' 金・可與魚混養</small></div>' +
        '<button type="button" class="fm-btn small" data-buy-fry="' + f.id + '"' + (state.gold < cost || pondFull() ? ' disabled' : '') + '>' + cost + ' 金買 1 隻</button></div>';
    }).join('');
    var autoHtml =
      '<div class="fm-shop-item"><div class="fm-shop-info"><b>⚙️ 自動餵食器' + (state.autoFeed ? '（已安裝）' : '') + '</b><small>餵食量低於「正常」時自動補到正常（需工作室以上規模購買）</small></div>' +
      (state.autoFeed ? '<span class="fm-chip">✅</span>' : '<button type="button" class="fm-btn small" data-buy-auto="feeder"' + (state.gold < 600 || state.facility < 1 ? ' disabled' : '') + '>600 金安裝</button>') + '</div>' +
      '<div class="fm-shop-item"><div class="fm-shop-info"><b>⚙️ 自動濾水器' + (state.autoFilter ? '（已安裝）' : '') + '</b><small>持續降低殘餌污染（需工作室以上規模購買）</small></div>' +
      (state.autoFilter ? '<span class="fm-chip">✅</span>' : '<button type="button" class="fm-btn small" data-buy-auto="filter"' + (state.gold < 900 || state.facility < 1 ? ' disabled' : '') + '>900 金安裝</button>') + '</div>';
    openModal('<h2>🛒 商店</h2><p class="fm-sub">金幣：' + state.gold + ' 🪙・肥料持有 ' + state.fertilizer + '</p>' +
      '<h3>🌱 種子</h3>' + seedHtml +
      '<h3>🧰 工具升級</h3>' + upHtml +
      '<div class="fm-shop-item"><div class="fm-shop-info"><b>💩 肥料</b><small>讓一株長最慢的作物立刻長大 1 天</small></div>' +
      '<button type="button" class="fm-btn small" data-buy-fertilizer ' + (state.gold < 25 ? 'disabled' : '') + '>25 金買 1 包</button></div>' +
      '<h3>🐟 魚苗（養殖場）</h3>' + fryHtml +
      '<h3>🦐 蝦苗（養殖場・與魚混養同池）</h3>' + shrimpFryHtml +
      '<h3>⚙️ 養殖自動化</h3>' + autoHtml +
      '<div class="fm-row" style="margin-top:14px"><button type="button" class="fm-btn ghost" data-action="close-modal">關閉</button></div>');
  }
  function showHelp() {
    openModal('<h2>❓ 怎麼玩</h2>' +
      '<p><b>🌱 種田：</b>點空地播種，點作物澆水，結束今天後澆過水的作物長大 1 天，長好點一下收成，背包賣出換金幣。</p>' +
      '<p><b>🦋 捕蟲：</b>點草地上的昆蟲就能抓，稀有昆蟲成功率較低，升級捕蟲網可提高成功率，抓到的會進圖鑑。</p>' +
      '<p><b>🎣 釣魚：</b>拋竿等魚上鉤，紅色標記進綠區時收竿。魚有 10 種，越難釣的越值錢。</p>' +
      '<p><b>⛏️ 挖寶：</b>每天 3 個藏寶點，點了就挖，可能挖到金幣、種子或肥料。</p>' +
      '<p><b>🧑‍🌾 村民：</b>每天可找三位村民各完成一次小任務；每天一場競賽，跟冠軍阿哲比今天的成績。</p>' +
      '<p><b>🐠 養殖場：</b>養魚是農場的大生意。餵食量、殘餌污染、密度與水溫會影響成長與存活；把一公一母移到種魚池配對繁殖，子代會繼承雙親的潛力與品質，偶爾突變、混品系還可能返祖。好個體標記保留、弱的標記淘汰批量出售，逐代把整群表現拉高。</p>' +
      '<p><b>🦐 魚蝦混養：</b>蝦跟魚養在同一池，蝦會吃殘餌、讓污染累積變慢（混養紅利），一隻蝦只占半隻的空間；但蝦對污染和水溫比魚敏感，水質差時蝦先出事。蝦繁殖快、一胎多：米蝦入門、水晶蝦花紋最豐富、白蝦草蝦是經濟種、泰國蝦是高手線。</p>' +
      '<p><b>📋 訂單與拍賣：</b>買家會照你養的品系送來高價收購訂單（指定品系/表現/性別/數量），是主要收入來源；好魚也能送拍賣會讓 NPC 競標。還有私藏交換、限時挑戰與造景比賽可以賺外快。</p>' +
      '<p><b>💸 經濟：</b>開局資金固定 300 金，沒有保底收入，收入全靠賣產出；每天結算要扣營運成本，金幣被扣成負數就會破產歸零，記得留周轉金。</p>' +
      '<p><b>🕐 時間：</b>養殖場有自己的時鐘（×1/×5/×15/×60、暫停、快轉 7 天）；離開頁面時養殖時間暫停，回來不會偷偷死魚。</p>' +
      '<p><b>⚠️ 突發事件：</b>換天時可能遇到菜蟲偷吃（當天點掉田裡的蟲就沒事）、豐收日、訪客送禮或午後陣雨。</p>' +
      '<p>進度會自動存在瀏覽器裡，關掉再開還在。</p>' +
      '<div class="fm-row"><button type="button" class="fm-btn" data-action="close-modal">知道了</button></div>');
  }

  /* ---------- 養殖場：個體與生態 ---------- */
  function fishById(id) {
    for (var i = 0; i < state.pond.fish.length; i++) if (state.pond.fish[i].id === id) return state.pond.fish[i];
    return null;
  }
  function markSeen(f) {
    state.strainSeen[f.strain] = true;
    if (f.kind === 'shrimp') state.shrimpSeen[f.sp] = true;
    f.traits.forEach(function (t) { state.traitSeen[t] = true; });
  }
  /* 買苗/採集時的品系 roll：水晶蝦花紋變化最豐富，較容易 roll 到緋紅/墨紋 */
  function rollStrain(spId) {
    if (spId === 'crystal') { var r = Math.random(); return r < 0.5 ? 'wild' : r < 0.75 ? 'red' : 'ink'; }
    return Math.random() < 0.75 ? 'wild' : 'red';
  }
  function makeFish(spId, strain, opts) {
    opts = opts || {};
    var sp = SP_BY_ID[spId];
    var st = STRAINS[strain] || STRAINS.wild;
    var f = {
      id: state.pond.nextId++,
      sp: spId, strain: strain,
      sex: opts.sex || (Math.random() < 0.5 ? 'M' : 'F'),
      ageH: opts.ageH !== undefined ? opts.ageH : 0,
      health: opts.health !== undefined ? opts.health : 100,
      size: opts.size !== undefined ? opts.size : 6 + rand(5),
      pot: opts.pot !== undefined ? opts.pot : Math.round((34 + rand(30)) * st.mult),
      quality: opts.quality !== undefined ? opts.quality : Math.round((38 + rand(28)) * st.mult),
      kind: SHRIMP_BY_ID[spId] ? 'shrimp' : 'fish',
      gen: opts.gen || 1,
      sire: opts.sire || 0, dam: opts.dam || 0,
      traits: (opts.traits || []).slice(),
      tank: opts.tank || 'main',
      mark: null, restH: 0
    };
    if (f.pot > 100) f.pot = 100;
    if (f.quality > 100) f.quality = 100;
    if (!opts.traits && strain !== 'wild' && Math.random() < 0.6) {
      var pool = st.traits;
      if (pool.length) f.traits.push(pool[rand(pool.length)]);
    }
    state.pond.fish.push(f);
    markSeen(f);
    if (f.gen > state.stats.maxGen) state.stats.maxGen = f.gen;
    return f;
  }
  function fishStage(f) {
    if (f.kind === 'shrimp') {
      if (f.ageH < 48) return '幼蝦';
      if (f.ageH < 168) return '成長中';
      if (f.ageH > 720) return '老蝦';
      return '成蝦';
    }
    if (f.ageH < 72) return '幼魚';
    if (f.ageH < 240) return '成長中';
    if (f.ageH > 1440) return '老魚';
    return '成魚';
  }
  function fishPower(f) { return Math.round(f.size * 0.6 + f.quality * 0.4); }
  function fishPrice(f) {
    var sp = SP_BY_ID[f.sp];
    var base = sp.price * (0.35 + f.size / 100) * (0.35 + f.quality / 100) * (1 + f.traits.length * 0.3) * STRAINS[f.strain].mult;
    return Math.max(3, Math.round(base));
  }
  function pondCap() { return FACILITIES[state.facility].cap; }
  /* 混養密度：魚蝦分開計數，負荷合計——蝦體型小，一隻蝦算半隻的空間負荷 */
  function pondCounts() {
    var fish = 0, shrimp = 0;
    state.pond.fish.forEach(function (f) { if (f.kind === 'shrimp') shrimp++; else fish++; });
    return { fish: fish, shrimp: shrimp, used: fish + shrimp * 0.5 };
  }
  function pondFull() { return pondCounts().used >= pondCap(); }
  function tankName(t) { return t === 'nursery' ? '育苗池' : t === 'breeder' ? '種魚池' : '主池'; }

  function seedStarterFish() {
    makeFish('tilapia', 'wild', { sex: 'M', ageH: 200, size: 46, pot: 58, quality: 55 });
    makeFish('tilapia', 'wild', { sex: 'F', ageH: 200, size: 42, pot: 62, quality: 58 });
    makeFish('crucian', 'wild', { sex: 'M', ageH: 160, size: 34, pot: 50, quality: 50 });
    makeFish('crucian', 'red', { sex: 'F', ageH: 160, size: 36, pot: 55, quality: 52 });
    makeFish('neocaridina', 'wild', { sex: 'M', ageH: 120, size: 30, pot: 52, quality: 50 });
    makeFish('neocaridina', 'red', { sex: 'F', ageH: 120, size: 28, pot: 56, quality: 54 });
  }

  /* 生態模擬：每 1 遊戲小時推一格。餵食/污染/密度/水溫共同決定成長、品質、健康與存活。 */
  function pondTickHour() {
    var p = state.pond;
    p.hours += 1;
    var cnt = pondCounts();
    var density = cnt.used / pondCap();
    var feedEff = state.autoFeed && p.feed < 2 ? 2 : p.feed;
    /* 混養紅利：蝦吃殘餌，每隻蝦讓污染累積變慢（合計有上限，不會無限抵） */
    var scavenge = Math.min(0.9, cnt.shrimp * 0.08);
    p.pollution += feedEff * 0.55 + density * 0.9 - 0.55 - scavenge - (state.autoFilter ? 1.3 : 0);
    if (p.pollution < 0) p.pollution = 0;
    if (p.pollution > 100) p.pollution = 100;
    if (Math.random() < 0.12) { p.temp += Math.random() < 0.5 ? -1 : 1; if (p.temp < 14) p.temp = 14; if (p.temp > 34) p.temp = 34; }
    var feedF = [0, 0.45, 1, 1.3][feedEff];
    var envF = (p.temp >= 20 && p.temp <= 28) ? 1 : (p.temp >= 16 && p.temp <= 31) ? 0.75 : 0.5;
    var denF = density > 1 ? 0.45 : density > 0.85 ? 0.75 : 1;
    var polF = p.pollution > 70 ? 0.35 : p.pollution > 40 ? 0.7 : 1;
    /* 蝦對環境比魚敏感（同一套參數的延伸）：適溫較窄 22–27°C、污染門檻較低 45/65 */
    var envFS = (p.temp >= 22 && p.temp <= 27) ? 1 : (p.temp >= 19 && p.temp <= 30) ? 0.7 : 0.45;
    var polFS = p.pollution > 65 ? 0.3 : p.pollution > 45 ? 0.55 : 1;
    var died = [];
    p.fish.forEach(function (f) {
      var shrimp = f.kind === 'shrimp';
      var eF = shrimp ? envFS : envF;
      var pF = shrimp ? polFS : polF;
      var qTarget = 25 + feedF * 35 + pF * 25 + (density <= 0.85 ? 12 : 0);
      f.ageH += 1;
      if (f.size < f.pot) {
        f.size = Math.min(f.pot, f.size + 0.3 * feedF * eF * denF * pF * (f.ageH < 72 ? 1.6 : 1) * (shrimp ? 1.15 : 1));
        f.size = Math.round(f.size * 10) / 10;
      }
      f.quality += (qTarget - f.quality) * 0.01;
      if (f.quality < 5) f.quality = 5;
      if (f.quality > 100) f.quality = 100;
      var dh = 0;
      if (feedEff === 0) dh -= shrimp ? 1.1 : 0.9;
      if (shrimp) {
        if (p.pollution > 65) dh -= 1.4; else if (p.pollution > 45) dh -= 0.6;
        if (p.temp < 18 || p.temp > 31) dh -= 0.4;
      } else {
        if (p.pollution > 75) dh -= 1.1; else if (p.pollution > 55) dh -= 0.4;
      }
      if (density > 1.15) dh -= 0.5;
      if (dh === 0) dh = 0.5;
      f.health += dh;
      if (f.health > 100) f.health = 100;
      if (f.health <= 0) died.push(f);
    });
    if (died.length) {
      var deadIds = {};
      died.forEach(function (f) { deadIds[f.id] = true; pondDeaths += 1; });
      p.fish = p.fish.filter(function (f) { return !deadIds[f.id]; });
      logEvent('養殖場有 ' + died.length + ' 隻魚蝦因環境不良死亡（' + died.map(function (f) { return SP_BY_ID[f.sp].name; }).join('、') + '）');
    }
  }
  var pondLastSave = 0;
  function pondAfterTicks() {
    if (pondDeaths > 0 && activeTab === 'pond') { toast('⚠️ 養殖場有 ' + pondDeaths + ' 隻魚蝦死亡，先檢查餵食與水質！'); pondDeaths = 0; }
    var now = Date.now();
    if (now - pondLastSave > 2000) { pondLastSave = now; save(); }
    if (activeTab === 'pond' && !$('modalRoot').innerHTML && now - pondRenderAt > 900) { pondRenderAt = now; renderTab(); }
  }
  function startPondTimer() {
    setInterval(function () {
      if (state.pond.paused) return;
      pondAccum += state.pond.speed * 0.0625; /* 250ms × 速度；×1 = 每 4 秒 1 遊戲小時 */
      var whole = Math.floor(pondAccum);
      if (whole > 0) {
        pondAccum -= whole;
        for (var i = 0; i < whole; i++) pondTickHour();
        pondAfterTicks();
      }
    }, 250);
  }
  function fastForward7() {
    var before = state.pond.fish.length;
    pondDeaths = 0;
    for (var i = 0; i < 168; i++) pondTickHour();
    var died = pondDeaths; pondDeaths = 0;
    save();
    toast('⏩ 快轉 7 天養殖時間：魚蝦 ' + before + ' → ' + state.pond.fish.length + ' 隻' + (died ? '，期間死亡 ' + died + ' 隻' : '，全員存活') + '。');
    renderAll();
  }
  function changeWater() {
    if (state.gold < 15) { toast('金幣不夠換水（15 金）'); return; }
    state.gold -= 15;
    state.pond.pollution = Math.max(0, state.pond.pollution - 35);
    toast('換水完成，污染降到 ' + Math.round(state.pond.pollution) + ' 💧');
    save(); renderAll();
  }

  /* ---------- 基因選育 ---------- */
  function breedFish() {
    var sire = fishById(selSireId), dam = fishById(selDamId);
    if (!sire || !dam) { toast('先在種魚池裡選好一公一母當親本'); return; }
    if (sire.tank !== 'breeder' || dam.tank !== 'breeder') { toast('親本要先移到「種魚池」才能配對繁殖'); return; }
    if ((sire.kind === 'shrimp') !== (dam.kind === 'shrimp')) { toast('魚和蝦不能配對，請選同類的一公一母'); return; }
    var isShrimpPair = sire.kind === 'shrimp';
    var matureH = isShrimpPair ? 72 : 96;
    if (sire.ageH < matureH || dam.ageH < matureH) { toast('親本還沒成熟（' + (isShrimpPair ? '蝦需成長 3 天以上' : '魚需成長 4 天以上') + '）'); return; }
    if (sire.health < 40 || dam.health < 40) { toast('親本健康太差，先把環境顧好再繁殖'); return; }
    if (state.pond.hours < dam.restH) { toast('母魚還在休息，等牠恢復後再配對'); return; }
    if (state.gold < 20) { toast('金幣不夠繁殖飼料（20 金）'); return; }
    var room = Math.floor(pondCap() - pondCounts().used);
    if (room <= 0) { toast('池塘滿了，先出售或淘汰一些魚再繁殖'); return; }
    state.gold -= 20;
    var litter = Math.min(room, isShrimpPair ? 5 + rand(6) : 2 + rand(3));
    var kids = [];
    for (var i = 0; i < litter; i++) {
      var strain;
      var r = Math.random();
      if (sire.strain === dam.strain) strain = sire.strain;
      else if (r < 0.15) strain = 'wild'; /* 混養不同品系：返祖 */
      else strain = r < 0.575 ? sire.strain : dam.strain;
      var pot = Math.round((sire.pot + dam.pot) / 2) + rand(17) - 8;
      var quality = Math.round((sire.quality + dam.quality) / 2) + rand(17) - 8;
      var traits = [];
      var pool = {};
      sire.traits.concat(dam.traits).forEach(function (t) { pool[t] = true; });
      Object.keys(pool).forEach(function (t) { if (Math.random() < 0.5) traits.push(t); });
      if (strain === 'wild' && (sire.strain !== 'wild' || dam.strain !== 'wild') && Math.random() < 0.6) traits = []; /* 返祖多半失去特殊花紋 */
      var mut = Math.random();
      if (mut < 0.04) { /* 優良突變 */
        pot += 12;
        var extra = ALL_TRAITS[rand(ALL_TRAITS.length)];
        if (traits.indexOf(extra) < 0) traits.push(extra);
        kids.push('突變');
      } else if (mut < 0.10) {
        var t2 = ALL_TRAITS[rand(ALL_TRAITS.length)];
        if (traits.indexOf(t2) < 0) traits.push(t2);
      }
      var kid = makeFish(sire.sp, strain, {
        pot: Math.max(15, Math.min(100, pot)),
        quality: Math.max(5, Math.min(100, quality)),
        gen: Math.max(sire.gen, dam.gen) + 1,
        sire: sire.id, dam: dam.id, traits: traits, tank: 'nursery'
      });
      kids.push(kid);
    }
    dam.restH = state.pond.hours + (isShrimpPair ? 12 : 24);
    state.stats.bred += 1;
    addXp(10);
    var hadMut = kids.indexOf('突變') >= 0;
    logEvent('繁殖成功：' + SP_BY_ID[sire.sp].name + ' 第 ' + (Math.max(sire.gen, dam.gen) + 1) + ' 代 ×' + litter + (hadMut ? '（出現優良突變！）' : ''));
    toast('繁殖成功！生了 ' + litter + ' 隻第 ' + (Math.max(sire.gen, dam.gen) + 1) + ' 代' + (isShrimpPair ? '蝦苗' : '魚苗') + '，已放進育苗池' + (hadMut ? '，其中有優良突變！✨' : '') + ' 🐣');
    checkMedals();
    save(); renderAll();
  }
  function sellFish(id, silent) {
    var f = fishById(id);
    if (!f) return 0;
    var price = fishPrice(f);
    state.pond.fish = state.pond.fish.filter(function (x) { return x.id !== id; });
    if (selSireId === id) selSireId = 0;
    if (selDamId === id) selDamId = 0;
    state.gold += price;
    state.stats.sold += 1;
    if (!silent) { toast('賣出' + SP_BY_ID[f.sp].name + '（' + STRAINS[f.strain].name + '），＋' + price + ' 金 💰'); save(); renderAll(); }
    return price;
  }
  function bulkSellCull() {
    var culls = state.pond.fish.filter(function (f) { return f.mark === 'cull'; });
    if (!culls.length) { toast('還沒有標記「淘汰」的魚'); return; }
    var total = 0;
    culls.forEach(function (f) { total += sellFish(f.id, true); });
    toast('批量出售 ' + culls.length + ' 隻淘汰魚，共 ＋' + total + ' 金 💰');
    logEvent('批量出售淘汰魚 ' + culls.length + ' 隻，＋' + total + ' 金');
    checkMedals();
    save(); renderAll();
  }
  function takePhoto(id) {
    var f = fishById(id);
    if (!f) return;
    var score = Math.round(f.size + f.quality + f.traits.length * 15);
    state.photos.unshift({
      sp: f.sp, strain: f.strain, sex: f.sex, gen: f.gen,
      size: Math.round(f.size), quality: Math.round(f.quality),
      traits: f.traits.slice(), score: score, day: state.day
    });
    if (state.photos.length > 60) state.photos.length = 60;
    state.stats.photos += 1;
    toast('📸 拍下了' + SP_BY_ID[f.sp].name + '！照片評分 ' + score + ' 分，已收進圖鑑的攝影收藏');
    checkMedals();
    save(); renderAll();
  }
  function collectWild() {
    if (state.collectLeft <= 0) { toast('今天的野外採集次數用完了，明天再來 🌿'); return; }
    if (pondFull()) { toast('池塘滿了，先清出空間'); return; }
    state.collectLeft -= 1;
    var shrimp = Math.random() < 0.3;
    var pool, sp;
    if (shrimp) {
      pool = SHRIMP.filter(function (f) { return speciesTier(f) === (Math.random() < 0.7 ? 'easy' : 'mid'); });
    } else {
      pool = FISH.filter(function (f) { return speciesTier(f) === (Math.random() < 0.7 ? 'easy' : 'mid'); });
    }
    sp = pool[rand(pool.length)];
    var strain = Math.random() < 0.8 ? 'wild' : (Math.random() < 0.5 ? 'red' : 'ink');
    var f = makeFish(sp.id, strain, { tank: 'nursery' });
    toast('🌿 野外採集：在溪邊撈到一隻' + sp.name + (shrimp ? '蝦苗' : '魚苗') + '（' + STRAINS[strain].name + '），已放進育苗池');
    logEvent('野外採集到' + sp.name + (shrimp ? '蝦苗' : '魚苗') + '（' + STRAINS[strain].name + '）');
    save(); renderAll();
    return f;
  }
  /* ---------- 訂單交易 ---------- */
  function ownedGroups() {
    var bySp = {}, byStrain = {};
    state.pond.fish.forEach(function (f) {
      bySp[f.sp] = (bySp[f.sp] || 0) + 1;
      byStrain[f.strain] = (byStrain[f.strain] || 0) + 1;
    });
    return { sp: bySp, strain: byStrain };
  }
  function genOrder(force) {
    if (state.orders.length >= 3) return null;
    var g = ownedGroups();
    var spCands = Object.keys(g.sp).filter(function (k) { return g.sp[k] >= 2; });
    var stCands = Object.keys(g.strain).filter(function (k) { return g.strain[k] >= 2 && k !== 'wild'; });
    if (!spCands.length && !stCands.length) return null;
    if (!force && Math.random() < 0.35) return null;
    var buyer = BUYERS[rand(BUYERS.length)];
    var useStrain = stCands.length && (Math.random() < 0.45 || !spCands.length);
    var o = {
      id: state.orderSeq++, buyer: buyer.name, avatar: buyer.avatar,
      minPower: 35 + rand(41), count: 1 + rand(3),
      sex: Math.random() < 0.4 ? (Math.random() < 0.5 ? 'M' : 'F') : null,
      daysLeft: 3 + rand(3)
    };
    if (useStrain) {
      o.strain = stCands[rand(stCands.length)];
      o.label = STRAINS[o.strain].name + '・任意魚種';
      o.price = Math.round(55 * STRAINS[o.strain].mult * (0.9 + o.minPower / 100));
    } else {
      o.sp = spCands[rand(spCands.length)];
      o.label = SP_BY_ID[o.sp].name;
      o.price = Math.round(SP_BY_ID[o.sp].price * 2.2 * (0.9 + o.minPower / 100));
    }
    state.orders.push(o);
    logEvent('新訂單：' + o.buyer + ' 收購' + o.label + '（' + o.price + ' 金/隻）');
    return o;
  }
  function orderMatches(o) {
    return state.pond.fish.filter(function (f) {
      if (o.sp && f.sp !== o.sp) return false;
      if (o.strain && f.strain !== o.strain) return false;
      if (o.sex && f.sex !== o.sex) return false;
      return fishPower(f) >= o.minPower;
    }).sort(function (a, b) { return fishPower(a) - fishPower(b); });
  }
  function fulfillOrder(id) {
    var o = null;
    state.orders.forEach(function (x) { if (x.id === id) o = x; });
    if (!o) return;
    var match = orderMatches(o);
    if (match.length < o.count) { toast('符合條件的魚還不夠（' + match.length + ' / ' + o.count + '），先選育出更強的個體'); return; }
    var chosen = match.slice(0, o.count);
    var ids = {};
    chosen.forEach(function (f) { ids[f.id] = true; });
    state.pond.fish = state.pond.fish.filter(function (f) { return !ids[f.id]; });
    var pay = o.price * o.count;
    state.gold += pay;
    state.ordersDone += 1;
    state.stats.sold += o.count;
    addXp(15);
    state.orders = state.orders.filter(function (x) { return x.id !== id; });
    logEvent('完成訂單：' + o.buyer + '（' + o.label + ' ×' + o.count + '），＋' + pay + ' 金');
    toast('📦 訂單完成！' + o.buyer + ' 收走 ' + o.count + ' 隻，＋' + pay + ' 金幣');
    checkMedals();
    save(); renderAll();
  }

  /* ---------- 副玩法：限時挑戰／私藏交換／拍賣會／造景比賽 ---------- */
  function genChallenge() {
    var g = ownedGroups();
    var spCands = Object.keys(g.sp).filter(function (k) { return g.sp[k] >= 1; });
    var c = { daysLeft: 3, reward: 150 + rand(151) };
    if (spCands.length && Math.random() < 0.6) {
      c.sp = spCands[rand(spCands.length)];
      c.minPower = 45 + rand(31);
      c.label = '育成一隻表現 ' + c.minPower + '+ 的' + SP_BY_ID[c.sp].name;
    } else {
      var sts = Object.keys(g.strain).filter(function (k) { return g.strain[k] >= 1; });
      if (!sts.length) { c.sp = 'tilapia'; c.minPower = 40; c.label = '育成一隻表現 40+ 的吳郭魚'; }
      else {
        c.strain = sts[rand(sts.length)];
        c.minPower = 45 + rand(31);
        c.label = '育成一隻表現 ' + c.minPower + '+ 的' + STRAINS[c.strain].name + '魚';
      }
    }
    state.challenge = c;
    return c;
  }
  function challengeMet() {
    var c = state.challenge;
    if (!c) return false;
    return state.pond.fish.some(function (f) {
      if (c.sp && f.sp !== c.sp) return false;
      if (c.strain && f.strain !== c.strain) return false;
      return fishPower(f) >= c.minPower;
    });
  }
  function claimChallenge() {
    if (!state.challenge || !challengeMet()) return;
    state.gold += state.challenge.reward;
    state.challengesDone += 1;
    toast('🎯 限時挑戰完成！＋' + state.challenge.reward + ' 金幣');
    logEvent('完成限時挑戰，＋' + state.challenge.reward + ' 金');
    state.challenge = null;
    checkMedals();
    save(); renderAll();
  }
  function genTradeOffer() {
    var shrimpPool = SHRIMP.filter(function (f) { return speciesTier(f) !== 'easy'; });
    var pool = (Math.random() < 0.35 && shrimpPool.length) ? shrimpPool : FISH.filter(function (f) { return speciesTier(f) !== 'easy' || Math.random() < 0.4; });
    var sp = pool[rand(pool.length)];
    var strainKeys = STRAIN_KEYS.filter(function (k) { return k !== 'wild'; });
    var strain = strainKeys[rand(strainKeys.length)];
    var st = STRAINS[strain];
    var traits = st.traits.length ? [st.traits[rand(st.traits.length)]] : [];
    state.tradeOffer = {
      from: BUYERS[rand(BUYERS.length)],
      sp: sp.id, strain: strain, sex: Math.random() < 0.5 ? 'M' : 'F',
      pot: 55 + rand(36), quality: 55 + rand(36), traits: traits,
      wantPower: 45 + rand(21)
    };
    return state.tradeOffer;
  }
  function acceptTrade() {
    var t = state.tradeOffer;
    if (!t) return;
    var cands = state.pond.fish.filter(function (f) { return fishPower(f) >= t.wantPower; })
      .sort(function (a, b) { return fishPower(a) - fishPower(b); });
    if (!cands.length) { toast('你還沒有表現 ' + t.wantPower + '+ 的魚可以交換'); return; }
    if (pondFull() && cands[0]) { /* 換出換入同數，容量不變 */ }
    var give = cands[0];
    state.pond.fish = state.pond.fish.filter(function (f) { return f.id !== give.id; });
    var got = makeFish(t.sp, t.strain, { sex: t.sex, ageH: 240, size: 40 + rand(21), pot: t.pot, quality: t.quality, traits: t.traits, tank: 'main' });
    state.tradeOffer = null;
    toast('🔄 交換完成！送出' + SP_BY_ID[give.sp].name + '，換到' + t.from.avatar + t.from.name + ' 的' + SP_BY_ID[got.sp].name + '（' + STRAINS[got.strain].name + '）');
    logEvent('私藏交換：換入' + SP_BY_ID[got.sp].name + '（' + STRAINS[got.strain].name + '）');
    save(); renderAll();
  }
  function decorScore() {
    var pts = state.decorOwned.reduce(function (s, id) { return s + (DECOR_BY_ID[id] ? DECOR_BY_ID[id].pts : 0); }, 0);
    var species = {};
    state.pond.fish.forEach(function (f) { species[f.sp] = true; });
    var avgQ = state.pond.fish.length ? state.pond.fish.reduce(function (s, f) { return s + f.quality; }, 0) / state.pond.fish.length : 0;
    return Math.round(pts + Object.keys(species).length * 3 + avgQ / 5);
  }
  function decorContest() {
    if (state.day - state.lastDecorDay < 7) { toast('造景比賽每 7 天辦一次，下次在第 ' + (state.lastDecorDay + 7) + ' 天'); return; }
    state.lastDecorDay = state.day;
    var mine = decorScore();
    var rivals = [40 + rand(50), 55 + rand(55), 70 + rand(50)];
    var rank = 1 + rivals.filter(function (r) { return r > mine; }).length;
    var prize = rank === 1 ? 400 : rank === 2 ? 200 : rank === 3 ? 80 : 30;
    state.gold += prize;
    addXp(15);
    logEvent('造景比賽第 ' + rank + ' 名（評分 ' + mine + '），＋' + prize + ' 金');
    toast('🏆 造景比賽結果：你的池塘評分 ' + mine + ' 分，第 ' + rank + ' 名，＋' + prize + ' 金！');
    checkMedals();
    save(); renderAll();
  }
  /* 拍賣會：賣魚模式（NPC 輪流出價）／買魚模式（競標稀有魚） */
  function auctionNames() { return ['阿海師', '林館長', '陳董', '珠姐', '小林師傅']; }
  function showAuction() {
    if (!auction) return;
    var a = auction;
    var logHtml = a.log.map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('');
    var body = '';
    if (a.mode === 'sell') {
      var f = fishById(a.fishId);
      if (!f) { auction = null; closeModal(); return; }
      body = '<h2>🔨 拍賣會・出售</h2>' +
        '<p class="fm-sub">拍品：' + SP_BY_ID[f.sp].emoji + ' ' + esc(SP_BY_ID[f.sp].name) + '（' + STRAINS[f.strain].name + '・表現 ' + fishPower(f) + '・第 ' + f.gen + ' 代）</p>' +
        '<p>目前最高價：<b>' + a.bid + ' 金</b>' + (a.leader ? '（' + esc(a.leader) + '）' : '（尚無人出價）') + '・第 ' + a.round + ' / 5 輪</p>' +
        '<div class="fm-auction-log">' + logHtml + '</div>' +
        '<div class="fm-row">' +
        (a.round < 5 ? '<button type="button" class="fm-btn" data-auction="next">下一輪出價</button>' : '') +
        '<button type="button" class="fm-btn gold" data-auction="settle" ' + (a.leader ? '' : 'disabled') + '>✅ 成交</button>' +
        '<button type="button" class="fm-btn ghost" data-auction="cancel">撤回拍品</button></div>';
    } else {
      body = '<h2>🔨 拍賣會・競標稀有魚蝦</h2>' +
        '<p class="fm-sub">拍品：' + SP_BY_ID[a.sp].emoji + ' ' + esc(SP_BY_ID[a.sp].name) + '（' + STRAINS[a.strain].name + '・特徵：' + (a.traits.join('、') || '無') + '・潛力 ' + a.pot + '）</p>' +
        '<p>目前最高價：<b>' + a.bid + ' 金</b>' + (a.leader ? '（' + esc(a.leader) + '）' : '') + '・第 ' + a.round + ' / 5 輪・你的金幣 ' + state.gold + '</p>' +
        '<div class="fm-auction-log">' + logHtml + '</div>' +
        '<div class="fm-row">' +
        (a.round < 5 ? '<button type="button" class="fm-btn" data-auction="bid50">＋50 出價</button><button type="button" class="fm-btn" data-auction="bid100">＋100 出價</button>' : '') +
        '<button type="button" class="fm-btn gold" data-auction="settle">✅ 結算</button>' +
        '<button type="button" class="fm-btn ghost" data-auction="cancel">離開拍賣</button></div>' +
        '<p class="fm-sub">第 5 輪結束自動結算：你領先就付錢帶魚回家，被超價就不花錢。</p>';
    }
    openModal(body);
  }
  function auctionNpcBid(a, prob, minUp, maxUp) {
    var names = auctionNames();
    var name = names[rand(names.length)];
    if (name === a.leader) return;
    if (Math.random() < prob) {
      a.bid = Math.round(a.bid * (minUp + Math.random() * (maxUp - minUp)));
      a.leader = name;
      a.log.push('🔨 ' + name + ' 出價 ' + a.bid + ' 金');
    } else {
      a.log.push(name + ' 這輪觀望');
    }
  }
  function startAuctionSell(fishId) {
    var f = fishById(fishId);
    if (!f) return;
    auction = { mode: 'sell', fishId: fishId, round: 1, bid: fishPrice(f), leader: '', log: ['起拍價 ' + fishPrice(f) + ' 金（市場估價）'] };
    showAuction();
  }
  function startAuctionBuy() {
    var pool = FISH.filter(function (f) { return speciesTier(f) === 'hard'; }).concat(SHRIMP.filter(function (f) { return speciesTier(f) === 'hard'; }));
    var sp = pool[rand(pool.length)];
    var strainKeys = ['snow', 'gold', 'ink'];
    var strain = strainKeys[rand(strainKeys.length)];
    var st = STRAINS[strain];
    var traits = st.traits.slice(0, 2);
    auction = { mode: 'buy', sp: sp.id, strain: strain, traits: traits, pot: 65 + rand(31), quality: 60 + rand(31),
      round: 1, bid: 150 + rand(151), leader: '陳董', log: ['起拍價由陳董開出'] };
    showAuction();
  }
  function openAuctionHall() {
    if (state.day === state.lastAuctionDay) { toast('今天的拍賣會已經參加過了，明天再來 🔨'); return; }
    var mine = state.pond.fish.length
      ? '<p class="fm-sub">選一隻你的魚送拍，NPC 會輪流出價 5 輪：</p>' + state.pond.fish.slice().sort(function (a, b) { return fishPower(b) - fishPower(a); }).slice(0, 6).map(function (f) {
          return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + SP_BY_ID[f.sp].emoji + ' ' + esc(SP_BY_ID[f.sp].name) + '（' + STRAINS[f.strain].name + '）</b><small>表現 ' + fishPower(f) + '・估價 ' + fishPrice(f) + ' 金</small></div>' +
            '<button type="button" class="fm-btn small" data-auction-sell="' + f.id + '">送拍</button></div>';
        }).join('')
      : '<p class="fm-sub">你還沒有魚可以送拍。</p>';
    openModal('<h2>🔨 拍賣會</h2><p class="fm-sub">每天可參加一場。可以送拍自己的魚，或競標今天的稀有魚。</p>' +
      mine +
      '<div class="fm-shop-item"><div class="fm-shop-info"><b>🎩 今日稀有魚蝦競標</b><small>高手線魚蝦＋特殊品系，5 輪競標</small></div>' +
      '<button type="button" class="fm-btn small gold" data-auction="buylot">進場競標</button></div>' +
      '<div class="fm-row" style="margin-top:14px"><button type="button" class="fm-btn ghost" data-action="close-modal">關閉</button></div>');
  }
  function auctionAction(act) {
    var a = auction;
    if (!a) return;
    if (act === 'cancel') {
      if (a.mode === 'sell') state.lastAuctionDay = state.day;
      auction = null; closeModal(); renderAll();
      return;
    }
    if (act === 'buylot') { startAuctionBuy(); return; }
    if (a.mode === 'sell') {
      if (act === 'next' && a.round < 5) {
        a.round += 1;
        auctionNpcBid(a, 0.6, 1.08, 1.3);
        auctionNpcBid(a, 0.35, 1.05, 1.2);
        showAuction();
        return;
      }
      if (act === 'settle') {
        var f = fishById(a.fishId);
        var price = a.bid, leader = a.leader;
        auction = null;
        state.lastAuctionDay = state.day;
        closeModal();
        if (f && leader) {
          state.pond.fish = state.pond.fish.filter(function (x) { return x.id !== f.id; });
          state.gold += price;
          state.stats.auctions += 1;
          state.stats.sold += 1;
          toast('🔨 成交！' + leader + ' 以 ' + price + ' 金標下' + SP_BY_ID[f.sp].name + '（市場估價 ' + fishPrice(f) + ' 金）');
          logEvent('拍賣成交：' + SP_BY_ID[f.sp].name + ' ＋' + price + ' 金');
        }
        checkMedals();
        save(); renderAll();
        return;
      }
    } else {
      if (act === 'bid50' || act === 'bid100') {
        var add = act === 'bid50' ? 50 : 100;
        if (state.gold < a.bid + add) { toast('金幣不夠出這個價'); return; }
        a.bid += add;
        a.leader = '你';
        a.log.push('🙋 你出價 ' + a.bid + ' 金');
        a.round += 1;
        if (a.round <= 5) auctionNpcBid(a, 0.55, 1.06, 1.22);
        showAuction();
        return;
      }
      if (act === 'settle') {
        var won = a.leader === '你';
        var price2 = a.bid;
        var lot = a;
        auction = null;
        state.lastAuctionDay = state.day;
        closeModal();
        if (won) {
          if (pondFull()) { toast('池塘滿了，競標到的魚沒地方放，交易取消'); renderAll(); return; }
          state.gold -= price2;
          var got = makeFish(lot.sp, lot.strain, { ageH: 240, size: 45, pot: lot.pot, quality: lot.quality, traits: lot.traits, tank: 'main' });
          state.stats.auctions += 1;
          toast('🔨 競標成功！以 ' + price2 + ' 金標下' + SP_BY_ID[got.sp].name + '（' + STRAINS[got.strain].name + '）');
          logEvent('拍賣標下' + SP_BY_ID[got.sp].name + '（' + STRAINS[got.strain].name + '），－' + price2 + ' 金');
        } else {
          toast('競標結束，稀有魚被 ' + lot.leader + ' 以 ' + price2 + ' 金標走');
        }
        checkMedals();
        save(); renderAll();
        return;
      }
    }
  }

  /* ---------- 擴建與獎章 ---------- */
  function upgradeFacility() {
    var next = FACILITIES[state.facility + 1];
    if (!next) { toast('已經是最高規模「展示館」了 🏛️'); return; }
    if (state.level < next.lv) { toast('升級到' + next.name + '需要等級 Lv.' + next.lv); return; }
    if (state.gold < next.cost) { toast('金幣不夠升級（需要 ' + next.cost + ' 金）'); return; }
    state.gold -= next.cost;
    state.facility += 1;
    addXp(30);
    toast('🏗️ 擴建完成！農場升級為「' + next.name + '」，養殖容量 ' + next.cap + ' 隻');
    logEvent('擴建為' + next.name + '，容量 ' + next.cap);
    checkMedals();
    save(); renderAll();
  }
  function checkMedals() {
    var got = [];
    MEDALS.forEach(function (m) {
      if (!state.medals[m.id] && m.test(state)) { state.medals[m.id] = state.day; got.push(m); }
    });
    got.forEach(function (m) { toast('🏅 獲得獎章：' + m.emoji + ' ' + m.name + '（' + m.desc + '）'); logEvent('獲得獎章：' + m.name); });
    return got;
  }
  function checkBankrupt() {
    if (state.gold >= 0) return false;
    openModal('<h2>💸 農場破產了</h2>' +
      '<p>營運成本把資金燒光了（金幣 ' + state.gold + '）。這座農場只能歸零重來——記得：收入全靠產出，沒有保底收入，手邊要留周轉金。</p>' +
      '<div class="fm-row"><button type="button" class="fm-btn gold" data-action="bankrupt-reset">🌱 歸零重開新農場</button></div>');
    return true;
  }

  /* ---------- 養殖場渲染 ---------- */
  function strainBadge(f) {
    return '<span class="fm-strain ' + STRAINS[f.strain].cls + '">' + STRAINS[f.strain].name + '</span>';
  }
  function traitBadges(f) {
    return f.traits.map(function (t) { return '<span class="fm-trait' + (RARE_TRAITS[t] ? ' rare' : '') + '">' + esc(t) + '</span>'; }).join(' ');
  }
  function fishCardHtml(f) {
    var sp = SP_BY_ID[f.sp];
    var hpCls = f.health > 55 ? '' : f.health > 30 ? ' mid' : ' low';
    var ageD = Math.floor(f.ageH / 24);
    var parents = (f.sire || f.dam) ? '親本 ♂#' + (f.sire || '?') + ' × ♀#' + (f.dam || '?') : '野生／購入';
    var isSire = selSireId === f.id, isDam = selDamId === f.id;
    return '<div class="fm-fish' + (f.kind === 'shrimp' ? ' shrimp' : '') + (f.mark === 'keep' ? ' keept' : f.mark === 'cull' ? ' cullt' : '') + '">' +
      '<div class="fm-fish-head"><span class="fm-fish-name">' + sp.emoji + ' ' + esc(sp.name) + ' #' + f.id + '</span>' +
      strainBadge(f) +
      '<span class="fm-sex ' + (f.sex === 'M' ? 'm' : 'f') + '">' + (f.sex === 'M' ? '♂ 公' : '♀ 母') + '</span>' +
      '<span class="fm-fish-sub">' + tankName(f.tank) + '・第 ' + f.gen + ' 代・' + fishStage(f) + '（' + ageD + ' 天）</span></div>' +
      '<div class="fm-fish-stats">' +
      '<span>表現 <b>' + fishPower(f) + '</b></span><span>體型 <b>' + Math.round(f.size) + '</b>/潛力 ' + f.pot + '</span><span>品質 <b>' + Math.round(f.quality) + '</b></span>' +
      '<span>售價 <b>' + fishPrice(f) + '</b> 金</span><span style="grid-column: span 2">' + parents + '</span></div>' +
      '<div class="fm-meter hp' + hpCls + '"><i style="width:' + Math.max(0, Math.round(f.health)) + '%"></i></div>' +
      '<div style="font-size:12px;color:var(--muted)">健康 ' + Math.round(f.health) + (f.traits.length ? '・特徵：' : '') + '</div>' +
      (f.traits.length ? '<div style="margin:2px 0">' + traitBadges(f) + '</div>' : '') +
      (f.mark ? '<div style="font-size:12px;font-weight:700">' + (f.mark === 'keep' ? '⭐ 已標記保留' : '🗑️ 已標記淘汰') + '</div>' : '') +
      '<div class="fm-fish-acts">' +
      (f.sex === 'M'
        ? '<button type="button" class="fm-fish-act' + (isSire ? ' sel' : '') + '" data-fish-sire="' + f.id + '">' + (isSire ? '✅ 種公' : '選為種公') + '</button>'
        : '<button type="button" class="fm-fish-act' + (isDam ? ' sel' : '') + '" data-fish-dam="' + f.id + '">' + (isDam ? '✅ 種母' : '選為種母') + '</button>') +
      '<button type="button" class="fm-fish-act" data-fish-move="' + f.id + '">🚚 移池</button>' +
      '<button type="button" class="fm-fish-act" data-fish-mark="keep:' + f.id + '">⭐ 保留</button>' +
      '<button type="button" class="fm-fish-act warn" data-fish-mark="cull:' + f.id + '">🗑️ 淘汰</button>' +
      '<button type="button" class="fm-fish-act" data-fish-photo="' + f.id + '">📷 拍照</button>' +
      '<button type="button" class="fm-fish-act" data-fish-sell="' + f.id + '">💰 賣 ' + fishPrice(f) + '</button>' +
      '</div></div>';
  }
  function renderPond() {
    var el = $('tab-pond');
    var p = state.pond;
    var cap = pondCap();
    var cnt = pondCounts();
    var density = cnt.used / cap;
    var fac = FACILITIES[state.facility];
    var nextFac = FACILITIES[state.facility + 1];
    /* 時間列 */
    var speeds = [1, 5, 15, 60];
    var timeHtml = '<div class="fm-timebar">' +
      '<button type="button" class="fm-time-btn' + (p.paused ? ' sel' : '') + '" data-action="pond-pause">' + (p.paused ? '▶ 繼續' : '⏸ 暫停') + '</button>' +
      speeds.map(function (s) { return '<button type="button" class="fm-time-btn' + (!p.paused && p.speed === s ? ' sel' : '') + '" data-speed="' + s + '">×' + s + '</button>'; }).join('') +
      '<button type="button" class="fm-time-btn wide" data-action="pond-ff7">⏩ 快轉 7 天</button>' +
      '<span class="fm-clock">🕐 養殖第 ' + Math.floor(p.hours / 24) + ' 天 ' + (p.hours % 24) + ' 時</span></div>';
    /* 環境卡 */
    var polCls = p.pollution > 55 ? ' dirty' : '';
    var feedNames = ['不餵', '少量', '正常', '加量'];
    var envHtml = '<div class="fm-card"><h3>🌡️ 生態環境（' + fac.name + '・負荷 ' + (Math.round(cnt.used * 10) / 10) + ' / ' + cap + '・共 ' + p.fish.length + ' 隻）</h3>' +
      '<p class="fm-sub">餵太多污染升、餵太少長不大；密度太高、污染太重都會掉健康甚至死亡。魚蝦混養：蝦會吃殘餌讓污染累積變慢，但蝦對污染與水溫比魚敏感，水質差時蝦先出事。離開頁面時時間暫停，不會偷偷死魚。</p>' +
      '<div class="fm-env-grid">' +
      '<span>🦠 殘餌污染 <b>' + Math.round(p.pollution) + '</b></span><span>🌡️ 水溫 <b>' + p.temp + '°C</b>（魚適溫 20–28・蝦 22–27）</span>' +
      '<span>🐟 魚 <b>' + cnt.fish + '</b> 隻・🦐 蝦 <b>' + cnt.shrimp + '</b> 隻</span><span>📦 總負荷 <b>' + Math.round(density * 100) + '%</b>（蝦算半隻）</span>' +
      '<span>⚙️ 自動化 ' + (state.autoFeed ? '餵食器✅' : '餵食器✖') + '／' + (state.autoFilter ? '濾水器✅' : '濾水器✖') + '</span>' +
      (cnt.shrimp ? '<span>🦐 蝦群清殘餌中：污染累積變慢（混養紅利）</span>' : '<span>🦐 還沒有蝦：蝦會吃殘餌幫忙清水質，去商店買蝦苗</span>') + '</div>' +
      '<div class="fm-meter' + polCls + '" style="margin:8px 0"><i style="width:' + Math.round(p.pollution) + '%"></i></div>' +
      '<div style="font-size:13px;margin-bottom:6px">🍽️ 餵食量</div><div class="fm-seg">' +
      [0, 1, 2, 3].map(function (n) { return '<button type="button" data-feed="' + n + '" class="' + (p.feed === n ? 'sel' : '') + '">' + feedNames[n] + '</button>'; }).join('') +
      '</div>' +
      '<div class="fm-row" style="margin-top:10px"><button type="button" class="fm-pd-btn blue" data-action="change-water">💧 換水（15 金，污染 −35）</button>' +
      '<span class="fm-chip">主池 ' + p.fish.filter(function (f) { return f.tank === 'main'; }).length + '・育苗 ' + p.fish.filter(function (f) { return f.tank === 'nursery'; }).length + '・種魚 ' + p.fish.filter(function (f) { return f.tank === 'breeder'; }).length + '・魚 ' + cnt.fish + '・蝦 ' + cnt.shrimp + '</span></div></div>';
    /* 訂單板 */
    var ordersHtml = state.orders.length ? state.orders.map(function (o) {
      var match = orderMatches(o);
      return '<div class="fm-order"><h4>' + o.avatar + ' ' + esc(o.buyer) + '</h4>' +
        '<div class="fm-req">收購：' + esc(o.label) + (o.sex ? '・' + (o.sex === 'M' ? '♂ 公' : '♀ 母') : '・不限性別') + '・表現 ≥ ' + o.minPower + '・' + o.count + ' 隻・' + o.price + ' 金/隻（高於市價）</div>' +
        '<div class="fm-prog">符合：' + match.length + ' / ' + o.count + ' 隻・剩 ' + o.daysLeft + ' 天</div>' +
        '<div class="fm-row" style="margin-top:8px"><button type="button" class="fm-pd-btn gold" data-order-fulfill="' + o.id + '" ' + (match.length < o.count ? 'disabled' : '') + '>📦 交貨（＋' + (o.price * o.count) + ' 金）</button></div></div>';
    }).join('') : '<p class="fm-sub">目前沒有訂單。買家會照你養的品系找上門——先養出 2 隻以上同品系/同魚種，訂單就會來。</p>';
    var ordersCard = '<div class="fm-card"><h3>📋 訂單板（已完成 ' + state.ordersDone + ' 張）</h3>' + ordersHtml + '</div>';
    /* 挑戰＋交換 */
    var chHtml = '<div class="fm-card"><h3>🎯 限時挑戰</h3>';
    if (state.challenge) {
      var met = challengeMet();
      chHtml += '<p class="fm-sub">' + esc(state.challenge.label) + '（剩 ' + state.challenge.daysLeft + ' 天・獎勵 ' + state.challenge.reward + ' 金）</p>' +
        '<button type="button" class="fm-pd-btn gold" data-action="challenge-claim" ' + (met ? '' : 'disabled') + '>' + (met ? '✅ 交差領獎' : '尚未達成') + '</button>';
    } else chHtml += '<p class="fm-sub">新挑戰會在換天時送來。</p>';
    chHtml += '</div>';
    var trHtml = '<div class="fm-card"><h3>🔄 私藏交換</h3>';
    if (state.tradeOffer) {
      var t = state.tradeOffer;
      trHtml += '<p class="fm-sub">' + t.from.avatar + ' ' + esc(t.from.name) + ' 想用他的「' + SP_BY_ID[t.sp].name + '（' + STRAINS[t.strain].name + '・潛力 ' + t.pot + '・特徵 ' + (t.traits.join('、') || '無') + '）」換你一隻表現 ' + t.wantPower + '+ 的魚。</p>' +
        '<div class="fm-row"><button type="button" class="fm-pd-btn" data-action="trade-accept">🔄 交換（送出最弱的符合魚）</button>' +
        '<button type="button" class="fm-pd-btn ghost" data-action="trade-decline">婉拒</button></div>';
    } else trHtml += '<p class="fm-sub">目前沒有交換提議，換天後可能有藏家上門。</p>';
    trHtml += '</div>';
    /* 擴建＋造景 */
    var decorHtml = DECOR.map(function (d) {
      var owned = state.decorOwned.indexOf(d.id) >= 0;
      return '<div class="fm-shop-item"><div class="fm-shop-info"><b>' + d.emoji + ' ' + d.name + '</b><small>美觀 +' + d.pts + ' 分' + (owned ? '・已佈置' : '') + '</small></div>' +
        (owned ? '<span class="fm-chip">✅</span>' : '<button type="button" class="fm-pd-btn small" data-decor-buy="' + d.id + '"' + (state.gold < d.cost ? ' disabled' : '') + '>' + d.cost + ' 金</button>') + '</div>';
    }).join('');
    var facHtml = '<div class="fm-card"><h3>🏗️ 擴建與造景</h3>' +
      '<p class="fm-sub">目前規模：<b>' + fac.name + '</b>（容量 ' + cap + ' 隻）' +
      (nextFac ? '・下一階「' + nextFac.name + '」需 Lv.' + nextFac.lv + '＋' + nextFac.cost + ' 金' : '・已是最高規模') + '</p>' +
      (nextFac ? '<div class="fm-row"><button type="button" class="fm-pd-btn" data-action="facility-up">🏗️ 擴建為' + nextFac.name + '</button>' +
        '<button type="button" class="fm-pd-btn gold" data-action="auction-open">🔨 拍賣會</button></div>' :
        '<div class="fm-row"><button type="button" class="fm-pd-btn gold" data-action="auction-open">🔨 拍賣會</button></div>') +
      '<h3 style="margin-top:14px">🎨 造景佈置（評分 ' + decorScore() + ' 分）</h3>' + decorHtml +
      '<div class="fm-row" style="margin-top:8px"><button type="button" class="fm-pd-btn blue" data-action="decor-contest">🏆 參加造景比賽（每 7 天）</button></div></div>';
    /* 繁殖卡 */
    var sire = fishById(selSireId), dam = fishById(selDamId);
    var breedHtml = '<div class="fm-card"><h3>🧬 基因選育・繁殖</h3>' +
      '<p class="fm-sub">把要配對的一公一母移到「種魚池」，在下面魚隻卡片選為種公/種母再繁殖。子代繼承雙親的潛力與品質（±變異），有機會突變出新特徵；不同品系混配有 15% 返祖成野生系。蝦成熟較快（3 天）、一胎較多（5–10 隻）、母蝦休息較短（12 小時）。分池飼養、標記保留好個體、淘汰弱的，逐代把整群拉高。</p>' +
      '<div class="fm-row"><span class="fm-chip">種公：' + (sire ? SP_BY_ID[sire.sp].name + ' #' + sire.id + '（表現 ' + fishPower(sire) + '）' : '未選') + '</span>' +
      '<span class="fm-chip">種母：' + (dam ? SP_BY_ID[dam.sp].name + ' #' + dam.id + '（表現 ' + fishPower(dam) + '）' : '未選') + '</span>' +
      '<button type="button" class="fm-pd-btn gold" data-action="breed">🧬 繁殖（20 金）</button></div></div>';
    /* 魚隻列表 */
    var list = p.fish.slice();
    if (pondTank !== 'all') list = list.filter(function (f) { return f.tank === pondTank; });
    if (pondKind !== 'all') list = list.filter(function (f) { return (f.kind || 'fish') === pondKind; });
    var sorters = {
      power: function (a, b) { return fishPower(b) - fishPower(a); },
      size: function (a, b) { return b.size - a.size; },
      quality: function (a, b) { return b.quality - a.quality; },
      gen: function (a, b) { return b.gen - a.gen || fishPower(b) - fishPower(a); },
      age: function (a, b) { return b.ageH - a.ageH; }
    };
    list.sort(sorters[pondSort] || sorters.power);
    var cullCount = p.fish.filter(function (f) { return f.mark === 'cull'; }).length;
    var listHtml = '<div class="fm-card"><h3>🐟🦐 魚蝦名冊（' + list.length + ' / ' + p.fish.length + ' 隻）</h3>' +
      '<div class="fm-sortbar"><label style="font-size:13px">排序 <select id="pondSortSel">' +
      [['power', '表現值'], ['size', '體型'], ['quality', '品質'], ['gen', '世代'], ['age', '年齡']].map(function (x) {
        return '<option value="' + x[0] + '"' + (pondSort === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
      }).join('') + '</select></label>' +
      [['all', '全部池'], ['main', '主池'], ['nursery', '育苗池'], ['breeder', '種魚池']].map(function (x) {
        return '<button type="button" class="fm-pd-btn ' + (pondTank === x[0] ? '' : 'ghost') + '" data-tank-filter="' + x[0] + '">' + x[1] + '</button>';
      }).join('') +
      [['all', '魚蝦全看'], ['fish', '🐟 只看魚'], ['shrimp', '🦐 只看蝦']].map(function (x) {
        return '<button type="button" class="fm-pd-btn ' + (pondKind === x[0] ? '' : 'ghost') + '" data-kind-filter="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="fm-row" style="margin-bottom:10px">' +
      '<button type="button" class="fm-pd-btn gold" data-action="bulk-sell-cull" ' + (cullCount ? '' : 'disabled') + '>💰 批量出售淘汰標記（' + cullCount + ' 隻）</button>' +
      '<button type="button" class="fm-pd-btn" data-action="collect-wild" ' + (state.collectLeft > 0 ? '' : 'disabled') + '>🌿 野外採集魚苗（今日剩 ' + state.collectLeft + ' 次）</button>' +
      '<span class="fm-chip">魚苗也能在商店買</span></div>' +
      (list.length ? list.map(fishCardHtml).join('') : '<p class="fm-sub">這個池子目前沒有魚蝦。</p>') +
      '</div>';
    el.innerHTML = '<h2>🐠 養殖場</h2>' +
      '<p class="fm-sub">養魚養蝦選育賺大錢：魚蝦混養同一池，蝦會吃殘餌幫忙清水質；顧好餵食與水質，配對繁殖把表現一代代拉高，再交訂單、送拍賣，讓買家用高價收走你的好魚好蝦。</p>' +
      timeHtml + envHtml + ordersCard + chHtml + trHtml + facHtml + breedHtml + listHtml;
    var sel = $('pondSortSel');
    if (sel) sel.addEventListener('change', function () { pondSort = sel.value; renderTab(); });
  }

  /* ---------- 事件綁定 ---------- */
  function bind() {
    $('shopBtn').addEventListener('click', showShop);
    $('helpBtn').addEventListener('click', showHelp);
    $('titleBtn').addEventListener('click', function () { switchTab('farm'); });
    $('resetBtn').addEventListener('click', function () {
      if (window.confirm('確定要重開新局嗎？現在的進度會全部清除。')) {
        localStorage.removeItem(SAVE_KEY);
        state = defaultState();
        selSireId = 0; selDamId = 0; auction = null;
        seedStarterFish();
        genChallenge();
        genOrder(true);
        spawnBugs(5);
        newDigSpots();
        save(); renderAll();
        toast('新的農場開始了！🌱');
      }
    });
    document.querySelectorAll('.fm-bottom button').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });
    $('main').addEventListener('click', function (e) {
      var t = e.target.closest('[data-plot],[data-seed],[data-action],[data-bug],[data-dig],[data-talk],[data-task],[data-fish3d],[data-npc3d],[data-feed],[data-speed],[data-fish-sire],[data-fish-dam],[data-fish-move],[data-fish-mark],[data-fish-photo],[data-fish-sell],[data-order-fulfill],[data-decor-buy],[data-tank-filter],[data-kind-filter]');
      if (!t) return;
      /* 養殖場操作 */
      if (t.hasAttribute('data-feed')) { state.pond.feed = parseInt(t.getAttribute('data-feed'), 10); save(); renderTab(); return; }
      if (t.hasAttribute('data-speed')) { state.pond.speed = parseInt(t.getAttribute('data-speed'), 10); state.pond.paused = false; save(); renderTab(); return; }
      if (t.hasAttribute('data-tank-filter')) { pondTank = t.getAttribute('data-tank-filter'); renderTab(); return; }
      if (t.hasAttribute('data-kind-filter')) { pondKind = t.getAttribute('data-kind-filter'); renderTab(); return; }
      if (t.hasAttribute('data-fish-sire')) { selSireId = parseInt(t.getAttribute('data-fish-sire'), 10); renderTab(); return; }
      if (t.hasAttribute('data-fish-dam')) { selDamId = parseInt(t.getAttribute('data-fish-dam'), 10); renderTab(); return; }
      if (t.hasAttribute('data-fish-move')) {
        var mf = fishById(parseInt(t.getAttribute('data-fish-move'), 10));
        if (mf) {
          mf.tank = mf.tank === 'main' ? 'nursery' : mf.tank === 'nursery' ? 'breeder' : 'main';
          toast(SP_BY_ID[mf.sp].name + ' #' + mf.id + ' 移到' + tankName(mf.tank));
          save(); renderTab();
        }
        return;
      }
      if (t.hasAttribute('data-fish-mark')) {
        var parts = t.getAttribute('data-fish-mark').split(':');
        var kf = fishById(parseInt(parts[1], 10));
        if (kf) { kf.mark = kf.mark === parts[0] ? null : parts[0]; save(); renderTab(); }
        return;
      }
      if (t.hasAttribute('data-fish-photo')) { takePhoto(parseInt(t.getAttribute('data-fish-photo'), 10)); return; }
      if (t.hasAttribute('data-fish-sell')) { sellFish(parseInt(t.getAttribute('data-fish-sell'), 10)); return; }
      if (t.hasAttribute('data-order-fulfill')) { fulfillOrder(parseInt(t.getAttribute('data-order-fulfill'), 10)); return; }
      if (t.hasAttribute('data-decor-buy')) {
        var d = DECOR_BY_ID[t.getAttribute('data-decor-buy')];
        if (d && state.gold >= d.cost && state.decorOwned.indexOf(d.id) < 0) {
          state.gold -= d.cost;
          state.decorOwned.push(d.id);
          toast('佈置了' + d.emoji + ' ' + d.name + '，造景評分 ' + decorScore() + ' 分 🎨');
          save(); renderAll();
        }
        return;
      }
      if (t.hasAttribute('data-fish3d')) { var ff = FISH_BY_ID[t.getAttribute('data-fish3d')]; if (ff) showFish3D(ff); return; }
      if (t.hasAttribute('data-npc3d')) { var nn = NPC_BY_ID[t.getAttribute('data-npc3d')]; if (nn) showNpc3D(nn); return; }
      if (t.hasAttribute('data-plot')) { plotClick(parseInt(t.getAttribute('data-plot'), 10)); return; }
      if (t.hasAttribute('data-seed')) {
        selectedSeed = t.getAttribute('data-seed');
        renderTab();
        return;
      }
      if (t.hasAttribute('data-bug')) { catchBug(t.getAttribute('data-bug')); return; }
      if (t.hasAttribute('data-dig')) { digSpot(parseInt(t.getAttribute('data-dig'), 10)); return; }
      if (t.hasAttribute('data-talk')) { talkNpc(t.getAttribute('data-talk')); return; }
      if (t.hasAttribute('data-task')) { completeTask(t.getAttribute('data-task')); return; }
      var a = t.getAttribute('data-action');
      if (a === 'water-all') waterAll();
      if (a === 'harvest-all') harvestAll();
      else if (a === 'fertilize') fertilize();
      else if (a === 'sell-all') sellAll();
      else if (a === 'end-day') endDay();
      else if (a === 'reshuffle-bugs') { state.fieldBugs = []; spawnBugs(5); save(); renderAll(); toast('草地上的昆蟲換了一批 🦋'); }
      else if (a === 'cast') startFishing();
      else if (a === 'reel') reelIn();
      else if (a === 'cancel-fish') cancelFishing();
      else if (a === 'contest') enterContest();
      else if (a === 'pond-pause') { state.pond.paused = !state.pond.paused; save(); renderTab(); }
      else if (a === 'pond-ff7') fastForward7();
      else if (a === 'change-water') changeWater();
      else if (a === 'breed') breedFish();
      else if (a === 'bulk-sell-cull') bulkSellCull();
      else if (a === 'collect-wild') collectWild();
      else if (a === 'challenge-claim') claimChallenge();
      else if (a === 'trade-accept') acceptTrade();
      else if (a === 'trade-decline') { state.tradeOffer = null; save(); renderTab(); toast('婉拒了交換提議'); }
      else if (a === 'facility-up') upgradeFacility();
      else if (a === 'decor-contest') decorContest();
      else if (a === 'auction-open') openAuctionHall();
      else if (a === 'close-modal') closeModal();
    });
  }
  function switchTab(name) {
    activeTab = name;
    renderAll();
  }

  /* ---------- 對外測試介面（不影響玩法） ---------- */
  window.Farm = {
    state: function () { return state; },
    CROPS: CROPS, BUGS: BUGS, FISH: FISH, SHRIMP: SHRIMP, STRAINS: STRAINS, FACILITIES: FACILITIES, MEDALS: MEDALS,
    switchTab: switchTab, plotClick: plotClick, catchBug: catchBug,
    startFishing: startFishing, reelIn: reelIn, showFish3D: showFish3D, showNpc3D: showNpc3D, digSpot: digSpot,
    completeTask: completeTask, enterContest: enterContest,
    endDay: endDay, rollEvent: rollEvent, spawnBugs: spawnBugs,
    fishing: function () { return fishing; },
    /* 養殖場測試介面 */
    makeFish: makeFish, makeShrimp: makeFish, pondCounts: pondCounts, pondFull: pondFull, fishById: fishById, fishPower: fishPower, fishPrice: fishPrice,
    pondTickHour: pondTickHour, fastForward7: fastForward7, breedFish: breedFish,
    setParents: function (s, d) { selSireId = s; selDamId = d; },
    sellFish: sellFish, bulkSellCull: bulkSellCull, takePhoto: takePhoto, collectWild: collectWild,
    genOrder: genOrder, orderMatches: orderMatches, fulfillOrder: fulfillOrder,
    genChallenge: genChallenge, challengeMet: challengeMet, claimChallenge: claimChallenge,
    genTradeOffer: genTradeOffer, acceptTrade: acceptTrade,
    decorScore: decorScore, decorContest: decorContest, upgradeFacility: upgradeFacility,
    openAuctionHall: openAuctionHall, startAuctionSell: startAuctionSell, startAuctionBuy: startAuctionBuy,
    auctionAction: auctionAction, checkMedals: checkMedals, checkBankrupt: checkBankrupt
  };
  window.__farm = window.Farm;

  /* ---------- 啟動 ---------- */
  load();
  /* 老存檔正規化：新系統欄位缺什麼補什麼（pond 子欄位逐項補預設） */
  (function normalize() {
    var fresh = defaultState();
    for (var k in fresh) if (state[k] === undefined) state[k] = fresh[k];
    for (var pk in fresh.pond) if (!state.pond || state.pond[pk] === undefined) {
      if (!state.pond) state.pond = {};
      state.pond[pk] = fresh.pond[pk];
    }
    if (!Array.isArray(state.pond.fish)) state.pond.fish = [];
    state.pond.fish.forEach(function (f) { if (!f.kind) f.kind = SHRIMP_BY_ID[f.sp] ? 'shrimp' : 'fish'; });
    if (state.shrimpSeen === undefined) state.shrimpSeen = {};
  })();
  if (!state.fieldBugs.length) spawnBugs(5);
  if (!state.digSpots.length) newDigSpots();
  else if (state.digsLeft === undefined) state.digsLeft = 3;
  if (!hadSave) {
    /* 新局：給 4 隻起始種魚，讓選育線第一天就能開工 */
    if (!state.pond.fish.length) seedStarterFish();
    if (!state.challenge) genChallenge();
    genOrder(true);
  } else {
    if (!state.challenge) genChallenge();
    /* 離線暫停：養殖時鐘只在頁面開啟時走，離線期間不推進、不死魚 */
    setTimeout(function () { toast('🕐 養殖時間在離線期間是暫停的，魚都好好的'); }, 600);
  }
  bind();
  renderAll();
  startPondTimer();
})();
