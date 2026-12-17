/* 狼人殺上帝助手 v1 — 單機主持工具
   純前端、零對外請求，進行中的局存 localStorage。
   玩法與板子構成參考常見狼人殺板子（自行撰寫的說明與流程），
   程式、介面、文案皆為本站原創實作，未使用他人程式碼。 */
(function () {
  'use strict';

  /* ================= 資料 ================= */

  /* side: wolf 狼人 / god 神民 / folk 平民 / third 第三方 */
  var ROLES = {
    wolf:         { name: '狼人',     emoji: '🐺', side: 'wolf',  desc: '狼人陣營，每晚一起刀一個人。' },
    wolfking:     { name: '狼王',     emoji: '👑', side: 'wolf',  desc: '狼人陣營，被投票放逐時可以自爆帶走一個人。' },
    whitewolfking:{ name: '白狼王',   emoji: '🤍', side: 'wolf',  desc: '狼人陣營，被放逐時可以自爆帶走一個人，白天也能自爆。' },
    mechwolf:     { name: '機械狼',   emoji: '🤖', side: 'wolf',  desc: '狼人陣營，首夜學一個人的技能，之後每晚選刀人或用技能。' },
    nightmare:    { name: '夢魘',     emoji: '😈', side: 'wolf',  desc: '狼人陣營，每晚恐懼一個人，讓他當晚不能用技能。' },
    wolfbro:      { name: '狼兄',     emoji: '🐺', side: 'wolf',  desc: '狼人陣營，和狼弟是親兄弟，夜裡互相知道身分。' },
    wolfsis:      { name: '狼弟',     emoji: '🐺', side: 'wolf',  desc: '狼人陣營，和狼兄是親兄弟，夜裡互相知道身分。' },
    wolfbeauty:   { name: '狼美人',   emoji: '💋', side: 'wolf',  desc: '狼人陣營，每晚迷惑一個人，被迷惑的人會陪她一起出局。' },
    bloodmoon:    { name: '血月使者', emoji: '🌙', side: 'wolf',  desc: '狼人陣營，夜裡的刀不受守衛和女巫影響。' },
    seer:         { name: '預言家',   emoji: '🔮', side: 'god',   desc: '神民，每晚查驗一個人是狼人還是好人。' },
    witch:        { name: '女巫',     emoji: '🧪', side: 'god',   desc: '神民，有一瓶解藥和一瓶毒藥，整局各用一次。' },
    hunter:       { name: '獵人',     emoji: '🔫', side: 'god',   desc: '神民，出局時可以開槍帶走一個人。' },
    guard:        { name: '守衛',     emoji: '🛡️', side: 'god',   desc: '神民，每晚守護一個人，連續兩晚不能守同一個人。' },
    idiot:        { name: '白痴',     emoji: '🤪', side: 'god',   desc: '神民，白天被投票放逐時可以翻牌免死一次。' },
    psychic:      { name: '通靈師',   emoji: '👁️', side: 'god',   desc: '神民，每晚查驗一個人的具體身分。' },
    dreamer:      { name: '攝夢人',   emoji: '💤', side: 'god',   desc: '神民，每晚讓一個人夢遊，夢遊的人被刀不會死、當晚也不能用技能。' },
    knight:       { name: '騎士',     emoji: '⚔️', side: 'god',   desc: '神民，白天可以決鬥一個人，對方是狼人就出局，是好人自己出局。' },
    demonhunter:  { name: '獵魔人',   emoji: '🏹', side: 'god',   desc: '神民，每晚獵殺一個人，對方是狼人就出局，是好人自己出局。' },
    merchant:     { name: '黑市商人', emoji: '🛒', side: 'god',   desc: '神民，手握道具，可以買賣情報與道具（細節由上帝口頭主持）。' },
    folk:         { name: '平民',     emoji: '👤', side: 'folk',  desc: '平民，白天靠發言和投票找狼人。' },
    thief:        { name: '盜賊',     emoji: '🗡️', side: 'third', desc: '第三方，開局可以換一張底牌的身分，不換就當平民。' },
    cupid:        { name: '邱比特',   emoji: '💘', side: 'third', desc: '第三方，首夜把兩個人連成情侶，一個人出局另一個也殉情。' }
  };
  var SIDE_LABEL = { wolf: '狼人', god: '神民', folk: '平民', third: '第三方' };

  /* comp: 12 張（盜賊邱比特 14 張＝12 玩家＋2 底牌）。
     cat: standard 標準版 / special 特殊狼 / third 第三方陣營 */
  var BOARDS = [
    { id: 'seer-guard', name: '預言家守衛', cat: 'standard', tag: '經典',
      comp: ['wolf','wolf','wolf','wolf','seer','witch','hunter','guard','folk','folk','folk','folk'],
      intro: '最經典的 12 人局：四狼對四神四民，預言家帶隊、女巫守夜、獵人壓陣，適合第一次帶局的上帝。',
      flow: '每晚：守衛 → 狼人 → 女巫 → 預言家 → 獵人。' },
    { id: 'wolfking-guard', name: '狼王守衛', cat: 'standard', tag: '經典',
      comp: ['wolfking','wolf','wolf','wolf','seer','witch','hunter','guard','folk','folk','folk','folk'],
      intro: '狼王讓狼隊多了一次自爆反擊，白天投票不再是好人的單方面優勢。',
      flow: '每晚：守衛 → 狼人 → 女巫 → 預言家 → 獵人；狼王被放逐時可以自爆帶走一人。' },
    { id: 'whitewolf-guard', name: '白狼王守衛', cat: 'standard', tag: '經典',
      comp: ['whitewolfking','wolf','wolf','wolf','seer','witch','hunter','guard','folk','folk','folk','folk'],
      intro: '白狼王白天也能自爆，好人投票時要多想一層：這一票會不會被帶走？',
      flow: '每晚：守衛 → 狼人 → 女巫 → 預言家 → 獵人；白狼王被放逐時可以自爆帶走一人。' },
    { id: 'idiot-guard', name: '白痴守衛', cat: 'standard', tag: '經典',
      comp: ['wolf','wolf','wolf','wolf','seer','witch','hunter','idiot','guard','folk','folk','folk'],
      intro: '多了一個白痴，好人等於多一條命：第一次被放逐可以翻牌免死。',
      flow: '每晚：守衛 → 狼人 → 女巫 → 預言家 → 獵人；白痴第一次被放逐免死。' },
    { id: 'mech-psychic', name: '機械狼通靈師', cat: 'special', tag: '進階',
      comp: ['mechwolf','wolf','wolf','wolf','psychic','witch','guard','hunter','folk','folk','folk','folk'],
      intro: '機械狼首夜偷學一個人的技能，通靈師則直接查具體身分，資訊戰拉滿的一局。',
      flow: '首夜：機械狼（學習）→ 守衛 → 狼人 → 女巫 → 獵人 → 通靈師 → 機械狼（告知身分）；之後每夜：機械狼（今晚能否刀人）→ 守衛 → 狼人 → 女巫 → 通靈師 → 機械狼（使用技能）→ 獵人。' },
    { id: 'nightmare-guard', name: '夢魘守衛', cat: 'special', tag: '進階',
      comp: ['nightmare','wolf','wolf','wolf','seer','witch','hunter','guard','folk','folk','folk','folk'],
      intro: '夢魘每晚恐懼一個人，被恐懼的神民當晚技能直接失效，好人越打越被動。',
      flow: '每晚：夢魘 → 守衛 → 狼人 → 女巫 → 預言家 → 獵人。' },
    { id: 'nightmare-dreamer', name: '夢魘攝夢人', cat: 'special', tag: '進階',
      comp: ['nightmare','wolf','wolf','wolf','seer','witch','hunter','dreamer','folk','folk','folk','folk'],
      intro: '夢魘負責封技能，攝夢人負責保人：一邊恐懼、一邊夢遊，夜裡的攻防比守衛局更刺激。',
      flow: '每晚：夢魘 → 守衛（攝夢人一起行動）→ 狼人 → 女巫 → 預言家 → 獵人。' },
    { id: 'brothers-guard', name: '狼兄狼弟守衛', cat: 'special', tag: '進階',
      comp: ['wolfbro','wolfsis','wolf','wolf','seer','witch','hunter','guard','folk','folk','folk','folk'],
      intro: '狼兄狼弟晚上知道彼此是狼人，白天各自為戰：一個帶風向、一個裝好人。',
      flow: '首夜狼兄狼弟先相認；每晚：守衛 → 狼人 → 女巫 → 預言家 → 獵人。' },
    { id: 'beauty-knight', name: '狼美人騎士', cat: 'special', tag: '進階',
      comp: ['wolfbeauty','wolf','wolf','wolf','seer','witch','guard','knight','folk','folk','folk','folk'],
      intro: '狼美人夜裡迷惑一個人，被迷惑的人會陪她一起出局；騎士白天可以決鬥驗身分。',
      flow: '每晚：狼美人 → 守衛 → 狼人 → 女巫 → 預言家；白天騎士可以決鬥。' },
    { id: 'bloodmoon-hunter', name: '血月使者獵魔人', cat: 'special', tag: '進階',
      comp: ['bloodmoon','wolf','wolf','wolf','seer','witch','idiot','demonhunter','folk','folk','folk','folk'],
      intro: '血月使者的刀守衛和女巫都擋不住，獵魔人夜裡也能獵殺一個人：這一局死人特別快。',
      flow: '每晚：血月使者 → 守衛 → 狼人 → 女巫 → 預言家 → 獵魔人；白痴第一次被放逐免死。' },
    { id: 'brothers-merchant', name: '狼兄狼弟黑市商人', cat: 'special', tag: '進階',
      comp: ['wolfbro','wolfsis','wolf','wolf','seer','witch','guard','merchant','folk','folk','folk','folk'],
      intro: '狼兄狼弟互相掩護，黑市商人手握道具在暗處交易：白天多了一個變數。',
      flow: '首夜狼兄狼弟先相認；每晚：守衛 → 狼人 → 女巫 → 預言家。' },
    { id: 'thief-cupid', name: '盜賊邱比特', cat: 'third', tag: '進階',
      comp: ['wolfking','wolf','wolf','seer','witch','hunter','idiot','cupid','thief','folk','folk','folk','folk','folk'],
      intro: '14 張牌 12 個人：盜賊開局可以換一張底牌的身分，邱比特首夜連一對情侶，這一局隨時可能殉情。',
      flow: '首夜：邱比特（連情侶）→ 盜賊（選底牌）→ 狼人 → 女巫 → 預言家 → 獵人；白痴第一次被放逐免死，狼王被放逐可以自爆。' }
  ];
  var BOARD_BY_ID = {};
  BOARDS.forEach(function (b) { BOARD_BY_ID[b.id] = b; });
  var CATS = [
    { id: 'all', name: '全部' },
    { id: 'standard', name: '標準版' },
    { id: 'special', name: '特殊狼' },
    { id: 'third', name: '第三方陣營' }
  ];

  /* 預設玩家名（快速填入用） */
  var DEFAULT_NAMES = ['阿明','春花','小豆','阿哲','阿嬤','阿牛','阿花','阿土','阿金','阿銀','阿銅','阿鐵'];

  /* ================= 工具 ================= */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function compCounts(board) {
    var counts = {};
    board.comp.forEach(function (r) { counts[r] = (counts[r] || 0) + 1; });
    return counts;
  }
  function compChips(board) {
    var counts = compCounts(board);
    return Object.keys(counts).map(function (r) {
      var role = ROLES[r];
      var label = role.name + (counts[r] > 1 ? '×' + counts[r] : '');
      return '<span class="ww-comp-chip ' + role.side + '">' + role.emoji + ' ' + esc(label) + '</span>';
    }).join('');
  }
  function boardHas(board, role) { return board.comp.indexOf(role) >= 0; }

  /* 依板子內容決定要問哪些規則（全部預設值照常見玩法） */
  function boardRules(board) {
    var rules = [];
    if (boardHas(board, 'witch')) rules.push({ key: 'witchSelfSave', label: '女巫可以自救', hint: '女巫被刀的那晚，可以用自己的解藥救自己。', def: false });
    if (boardHas(board, 'hunter') || boardHas(board, 'wolfking') || boardHas(board, 'whitewolfking'))
      rules.push({ key: 'nightShot', label: '夜槍：夜裡出局的獵人／狼王，天亮後開的槍算夜間傷害', hint: '夜裡死的獵人，天亮時先開一槍再進白天；狼王同理。', def: true });
    if (boardHas(board, 'wolfking') || boardHas(board, 'whitewolfking'))
      rules.push({ key: 'wolfBoom', label: '狼王自爆可以帶走一名玩家', hint: '狼王／白狼王被投票放逐時，可以自爆帶走一人。', def: true });
    if (boardHas(board, 'mechwolf')) {
      rules.push({ key: 'mechShield', label: '機械狼的盾擋下女巫的毒時會反彈給女巫', hint: '女巫毒到機械狼，毒反彈，女巫自己出局。', def: true });
      rules.push({ key: 'doubleBoom', label: '雙刀狼可以自爆', hint: '機械狼出局時，可以自爆帶走一名玩家。', def: false });
    }
    if (boardHas(board, 'thief'))
      rules.push({ key: 'thiefSwap', label: '盜賊開局可以換一個底牌的身分', hint: '盜賊可以選一張底牌換身分，不換就當平民。', def: true });
    return rules;
  }

  /* ================= 存檔 ================= */
  var SAVE_KEY = 'werewolfModV1';
  var FAV_KEY = 'werewolfFavsV1';
  function loadGame() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function saveGame() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(G)); } catch (e) {}
  }
  function clearGame() { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} }
  function loadFavs() {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveFavs(list) {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (e) {}
  }

  /* ================= 狀態 ================= */
  var G = null; /* 進行中的局 */
  var ui = { screen: 'home', cat: 'all', query: '', setupBoard: null, favs: loadFavs() };

  function newGame(boardId) {
    return {
      boardId: boardId,
      godName: '上帝',
      names: DEFAULT_NAMES.slice(),
      seatMode: 'random',
      roleMode: 'night',
      rules: {},
      seats: [],          /* { name, role, alive } */
      bottomCards: [],    /* 盜賊邱比特的 2 張底牌 */
      night: 1,
      phase: 'assign',    /* assign | night | dawn | day | vote | eulogy | end */
      stepIndex: 0,
      steps: [],
      nightData: freshNightData(),
      dayData: null,
      sheriff: null,
      log: [],
      witchAntidote: true,
      witchPoison: true,
      idiotSaved: false,
      lastGuarded: null,
      mechLearned: null,
      charmed: null,
      lovers: null,
      winner: null,
      winText: ''
    };
  }
  function freshNightData() {
    return {
      wolfKill: null, bloodmoonKill: false, guard: null, dreamer: null,
      witchSave: false, witchPoison: null, feared: null,
      seerCheck: null, psychicCheck: null,
      mechMode: null, mechSkillTarget: null, mechGuard: null, mechPoison: null,
      demonhunt: null, cupidPair: null, thiefSwap: null,
      deaths: [],            /* { seat, cause } 今晚已結算的出局 */
      hunterShot: null       /* 夜槍目標 */
    };
  }
  function log(text, label) {
    G.log.push({ label: label || ('第' + G.night + '夜'), text: text });
  }
  function dayLabel() { return '第' + G.night + '天'; } /* 白天事件（投票、決鬥、自爆）的紀錄標籤 */

  /* ================= modal / toast ================= */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }
  function openModal(html) { $('modalRoot').innerHTML = '<div class="ww-modal-backdrop" data-action="backdrop"><div class="ww-modal">' + html + '</div></div>'; }
  function closeModal() { $('modalRoot').innerHTML = ''; }

  /* ================= 小幫手：座位與身分 ================= */
  function seatName(i) { return G.seats[i] ? G.seats[i].name : ('玩家' + (i + 1)); }
  function seatRole(i) { return G.seats[i] ? G.seats[i].role : null; }
  function aliveSeats() {
    var out = [];
    for (var i = 0; i < 12; i++) if (G.seats[i] && G.seats[i].alive) out.push(i);
    return out;
  }
  function seatByRole(role) {
    for (var i = 0; i < 12; i++) if (G.seats[i] && G.seats[i].alive && G.seats[i].role === role) return i;
    return -1;
  }
  function sideOf(role, seatIdx) {
    if (role === 'thief') return 'folk'; /* 盜賊不換牌就當平民；換過牌時座位身分已改成新角色 */
    if (role === 'cupid' && G.lovers) {
      var a = G.lovers[0], b = G.lovers[1];
      var ra = seatRole(a), rb = seatRole(b);
      if ((ROLES[ra].side === 'wolf') !== (ROLES[rb].side === 'wolf')) return 'third';
    }
    return ROLES[role].side;
  }
  function sideLabelOf(role, seatIdx) {
    if (role === 'thief') return '平民（盜賊未換牌）';
    return SIDE_LABEL[sideOf(role, seatIdx)] || ROLES[role].name;
  }

  /* ================= 畫面：首頁 ================= */
  function render() {
    var main = $('main');
    if (ui.screen === 'home') main.innerHTML = homeHtml();
    else if (ui.screen === 'boards') { main.innerHTML = boardsHtml(); renderBoardGrid(); }
    else if (ui.screen === 'setup') main.innerHTML = setupHtml();
    else if (ui.screen === 'game') renderGame();
    else if (ui.screen === 'end') main.innerHTML = endHtml();
    window.scrollTo(0, 0);
  }
  function savedGameExists() {
    var s = loadGame();
    return s && s.seats && s.seats.length === 12 && !s.winner;
  }
  function homeHtml() {
    var saved = loadGame();
    var favs = ui.favs.map(function (id) { return BOARD_BY_ID[id]; }).filter(Boolean);
    var h = '<div class="ww-hero"><div class="ww-hero-moon">🌙</div>' +
      '<h1>狼人殺上帝助手</h1><p class="ww-tagline">天黑請閉眼</p>' +
      '<p>12 人局、12 種板子。上帝一個人、一台手機就能帶完整局：<br>夜晚流程一步一步帶，守護解藥毒藥、投票放逐、勝負全都幫你記。</p></div>' +
      '<div class="ww-home-btns">' +
      '<button class="ww-btn primary block" type="button" data-action="new-game">🌙 開新的一局</button>';
    if (saved && saved.seats && saved.seats.length === 12) {
      h += '<button class="ww-btn block" type="button" data-action="continue-game">▶ 繼續上局：' + esc(BOARD_BY_ID[saved.boardId].name) + '・第 ' + saved.night + ' 夜</button>';
    }
    h += '</div>';
    if (favs.length) {
      h += '<div class="ww-fav-head">⭐ 我的收藏</div><div class="ww-fav-list">' +
        favs.map(function (b) { return '<button class="ww-fav-chip" type="button" data-action="fav-board" data-id="' + b.id + '">⭐ ' + esc(b.name) + '</button>'; }).join('') +
        '</div>';
    }
    h += '<p class="ww-note">單機版：同一台裝置主持，觀戰／接手上帝需要連線，日後再加。</p>';
    return h;
  }

  /* ================= 畫面：板子列表 ================= */
  function boardsHtml() {
    var h = '<div class="ww-card"><h2>選一張板子</h2><p class="ww-sub">全部 12 人局。點一張看角色、流程與規則，再決定。</p></div>' +
      '<div class="ww-search"><input class="ww-input" id="boardSearch" type="search" placeholder="🔍 搜板子、角色、標籤（例如：夢魘、騎士、進階）" value="' + esc(ui.query) + '"></div>' +
      '<div class="ww-cats">' +
      CATS.map(function (c) { return '<button class="ww-cat' + (ui.cat === c.id ? ' active' : '') + '" type="button" data-action="cat" data-id="' + c.id + '">' + esc(c.name) + '</button>'; }).join('') +
      '</div><div class="ww-board-grid" id="boardGrid"></div>';
    return h;
  }
  function filteredBoards() {
    var q = ui.query.trim();
    return BOARDS.filter(function (b) {
      if (ui.cat !== 'all' && b.cat !== ui.cat) return false;
      if (!q) return true;
      var hay = b.name + ' ' + b.tag + ' ' + b.intro + ' ' + b.flow + ' ' +
        b.comp.map(function (r) { return ROLES[r].name; }).join(' ');
      return hay.indexOf(q) >= 0;
    });
  }
  function renderBoardGrid() {
    var grid = $('boardGrid');
    if (!grid) return;
    var list = filteredBoards();
    if (!list.length) { grid.innerHTML = '<div class="ww-empty">找不到符合的板子，換個關鍵字試試。</div>'; return; }
    grid.innerHTML = list.map(function (b) {
      var fav = ui.favs.indexOf(b.id) >= 0;
      return '<div class="ww-board" role="button" tabindex="0" data-action="board-detail" data-id="' + b.id + '">' +
        '<div class="ww-board-top"><span class="ww-board-name">' + esc(b.name) + '</span>' +
        '<span><span class="ww-board-tag' + (b.tag === '進階' ? ' adv' : '') + '">' + esc(b.tag) + '</span> ' +
        '<button class="ww-star' + (fav ? ' on' : '') + '" type="button" data-action="fav-toggle" data-id="' + b.id + '" aria-label="收藏">' + (fav ? '★' : '☆') + '</button></span></div>' +
        '<div class="ww-board-comp">' + compChips(b) + (b.comp.length > 12 ? '<span class="ww-comp-chip third">🃏 14 張牌（含 2 張底牌）</span>' : '') + '</div>' +
        '<p class="ww-board-intro">' + esc(b.intro) + '</p></div>';
    }).join('');
  }
  function boardDetailHtml(b) {
    var counts = compCounts(b);
    var fav = ui.favs.indexOf(b.id) >= 0;
    var rows = Object.keys(counts).map(function (r) {
      var role = ROLES[r];
      return '<div class="ww-assign-row"><span class="ww-assign-role">' + role.emoji + ' ' + esc(role.name) +
        (counts[r] > 1 ? ' ×' + counts[r] : '') + ' <small>（' + SIDE_LABEL[role.side] + '）</small><br><small>' + esc(role.desc) + '</small></span></div>';
    }).join('');
    return '<button class="ww-close-x" type="button" data-action="close-modal" aria-label="關閉">✕</button>' +
      '<h2>' + esc(b.name) + ' <span class="ww-board-tag' + (b.tag === '進階' ? ' adv' : '') + '">' + esc(b.tag) + '</span></h2>' +
      '<p class="ww-sub">' + esc(b.intro) + '</p>' +
      '<h3>角色（12 人' + (b.comp.length > 12 ? '，14 張牌含 2 張底牌' : '') + '）</h3>' + rows +
      '<h3>流程</h3><p class="ww-sub">' + esc(b.flow) + '</p>' +
      '<div class="ww-actions">' +
      '<button class="ww-btn primary" type="button" data-action="pick-board" data-id="' + b.id + '">選這個板子</button>' +
      '<button class="ww-btn ghost" type="button" data-action="fav-toggle" data-id="' + b.id + '">' + (fav ? '★ 已收藏' : '☆ 收藏') + '</button>' +
      '</div>';
  }

  /* ================= 畫面：設定 ================= */
  function setupHtml() {
    var b = BOARD_BY_ID[G.boardId];
    var rules = boardRules(b);
    var h = '<div class="ww-card"><h2>開局設定</h2>' +
      '<p class="ww-sub">板子：<b>' + esc(b.name) + '</b>（12 人' + (b.comp.length > 12 ? '，14 張牌含 2 張底牌' : '') + '）</p>' +
      '<div class="ww-board-comp">' + compChips(b) + '</div>' +
      '<div class="ww-actions"><button class="ww-btn ghost small" type="button" data-action="change-board">換一張板子</button></div></div>' +
      '<div class="ww-card"><div class="ww-field"><label for="godName">上帝代號</label>' +
      '<input class="ww-input" id="godName" value="' + esc(G.godName) + '" maxlength="12"></div>' +
      '<div class="ww-field"><label>座位方式</label><div class="ww-seg">' +
      '<button class="ww-seg-btn' + (G.seatMode === 'random' ? ' active' : '') + '" type="button" data-action="seat-mode" data-id="random">🎲 隨機座位</button>' +
      '<button class="ww-seg-btn' + (G.seatMode === 'manual' ? ' active' : '') + '" type="button" data-action="seat-mode" data-id="manual">🪑 手動座位</button>' +
      '</div><p class="ww-sub">' + (G.seatMode === 'random' ? '開始遊戲時隨機排座位。' : '座位順序＝下面名字的順序，1 號就是第一個名字。') + '</p></div>' +
      '<div class="ww-field"><label>身分怎麼記錄</label><div class="ww-seg">' +
      '<button class="ww-seg-btn' + (G.roleMode === 'night' ? ' active' : '') + '" type="button" data-action="role-mode" data-id="night">🌙 首夜邊叫邊記</button>' +
      '<button class="ww-seg-btn' + (G.roleMode === 'setup' ? ' active' : '') + '" type="button" data-action="role-mode" data-id="setup">📝 開局先輸入</button>' +
      '</div><p class="ww-sub">' + (G.roleMode === 'night' ? '首夜叫角色睜眼時輸入座位，確認後直接使用技能。' : '現在就把 12 個身分指定到座位上，開始後直接照流程走。') + '</p></div></div>' +
      '<div class="ww-card"><h2>玩家名稱</h2>' +
      '<div class="ww-name-grid">' +
      G.names.map(function (n, i) {
        return '<div class="ww-name-row"><span>' + (i + 1) + ' 號</span><input data-name-idx="' + i + '" value="' + esc(n) + '" maxlength="10"></div>';
      }).join('') +
      '</div><div class="ww-actions"><button class="ww-btn ghost small" type="button" data-action="quick-names">✨ 快速填入</button></div></div>' +
      '<div class="ww-card"><h2>規則選項</h2>' +
      rules.map(function (r) {
        return '<label class="ww-rule"><input type="checkbox" data-rule="' + r.key + '"' + (G.rules[r.key] ? ' checked' : '') + '><span>' + esc(r.label) + '<small>' + esc(r.hint) + '</small></span></label>';
      }).join('') +
      (boardHas(b, 'thief') ? '<p class="ww-sub">底牌：隨機 2 張（發牌時由系統抽，盜賊步驟時再揭曉）。</p>' : '') +
      '</div>';
    if (G.roleMode === 'setup') {
      h += '<div class="ww-card"><h2>指定身分到座位</h2><p class="ww-sub">每個身分選一個座位，12 個座位都要有人。</p>' +
        assignBlockHtml() + '</div>';
    }
    h += '<button class="ww-btn primary block" type="button" data-action="start-game">▶ 開始遊戲</button>';
    return h;
  }

  /* 身分指派區：每張牌一個 row，選座位（盜賊板可選底牌）。
     供「開局先輸入」與舊版座位登記存檔使用。 */
  function assignBlockHtml() {
    var b = BOARD_BY_ID[G.boardId];
    var isThief = boardHas(b, 'thief');
    var h = '';
    if (isThief) h += '<div class="ww-actions" style="margin-top:0"><button class="ww-btn ghost small" type="button" data-action="draw-bottom">🎲 隨機抽 2 張底牌</button></div>';
    h += b.comp.map(function (role, i) {
      var r = ROLES[role];
      var opts = '<option value="">未指定</option>';
      for (var s = 0; s < 12; s++) opts += '<option value="' + s + '">座位 ' + (s + 1) + ' 號</option>';
      if (isThief) opts += '<option value="bottom">🃏 底牌</option>';
      return '<div class="ww-assign-row"><span class="ww-assign-role">' + r.emoji + ' ' + esc(r.name) + ' <small>（' + SIDE_LABEL[r.side] + '）</small></span>' +
        '<select class="ww-seat-sel" data-assign="' + i + '">' + opts + '</select></div>';
    }).join('');
    return h;
  }
  function collectAssign(root) {
    var b = BOARD_BY_ID[G.boardId];
    var sels = root.querySelectorAll('[data-assign]');
    var seatRoles = new Array(12).fill(null);
    var bottom = [];
    var used = {};
    for (var i = 0; i < sels.length; i++) {
      var v = sels[i].value;
      var role = b.comp[parseInt(sels[i].getAttribute('data-assign'), 10)];
      if (v === '') continue;
      if (v === 'bottom') { bottom.push(role); continue; }
      var seat = parseInt(v, 10);
      if (used[seat]) return { error: '座位 ' + (seat + 1) + ' 號指定了兩個身分，請檢查。' };
      used[seat] = true;
      seatRoles[seat] = role;
    }
    for (var s = 0; s < 12; s++) if (!seatRoles[s]) return { error: '座位 ' + (s + 1) + ' 號還沒有身分，請指定完再開始。' };
    if (boardHas(b, 'thief')) {
      if (bottom.length !== 2) return { error: '盜賊邱比特要剛好 2 張底牌（現在 ' + bottom.length + ' 張），請用「隨機抽 2 張底牌」或手動指定。' };
    } else if (bottom.length) {
      return { error: '這張板子沒有底牌，請把全部身分指定到座位上。' };
    }
    return { ok: true, seatRoles: seatRoles, bottom: bottom };
  }
  function applySeatNames() {
    /* 依座位方式把名字排進座位（還沒排過才排） */
    var names = G.seatMode === 'random' ? shuffle(G.names) : G.names.slice();
    G.seats = names.map(function (n, i) { return { name: n || ('玩家' + (i + 1)), role: null, alive: true }; });
  }
  function startGameFromSetup() {
    var b = BOARD_BY_ID[G.boardId];
    if (!G.seats.length) applySeatNames();
    if (G.roleMode === 'setup') {
      var res = collectAssign(document);
      if (res.error) { toast(res.error); return; }
      for (var i = 0; i < 12; i++) G.seats[i].role = res.seatRoles[i];
      G.bottomCards = res.bottom;
      G.phase = 'night';
      G.night = 1;
      G.nightData = freshNightData();
      G.steps = buildNightSteps();
      G.stepIndex = 0;
    } else {
      if (boardHas(b, 'thief')) G.phase = 'first-night-bottom';
      else beginLiveFirstNight(b.comp);
    }
    log('上帝「' + G.godName + '」開局，板子：' + b.name + '。', '開局');
    saveGame();
    ui.screen = 'game';
    render();
  }

  /* ================= 夜晚流程 ================= */
  var stepUI = { picked: null, picked2: null, result: '', witchMode: null, witchPoisonPick: false };

  function beginLiveFirstNight(deck) {
    G.firstNightDeck = deck.slice();
    G.phase = 'night';
    G.stepIndex = 0;
    G.nightData = freshNightData();
    G.steps = buildNightSteps();
    var scheduled = [];
    G.steps.forEach(function (step) {
      step.rolesToRegister = deck.filter(function (role) {
        if (role === 'folk' || scheduled.indexOf(role) >= 0) return false;
        if (step.kind === 'wolf') return ROLES[role].side === 'wolf';
        if (step.role === 'wolfbro') return role === 'wolfbro' || role === 'wolfsis';
        return role === step.role;
      });
      scheduled = scheduled.concat(step.rolesToRegister);
    });
    var extra = deck.filter(function (role) { return role !== 'folk' && scheduled.indexOf(role) < 0; });
    var beforeCheck = G.steps.findIndex(function (step) { return step.kind === 'seer' || step.kind === 'psychic' || step.kind === 'hunt'; });
    G.steps.splice.apply(G.steps, [beforeCheck < 0 ? G.steps.length : beforeCheck, 0].concat(extra.map(function (role) {
      return { kind: 'confirm', role: role, rolesToRegister: [role] };
    })));
  }
  function buildNightSteps() {
    var b = BOARD_BY_ID[G.boardId];
    var first = G.night === 1;
    var steps = [];
    var liveDeck = first && G.firstNightDeck;
    function alive(role) { return liveDeck ? liveDeck.indexOf(role) >= 0 || G.bottomCards.indexOf(role) >= 0 : seatByRole(role) >= 0; }
    function wolvesAlive() { return liveDeck ? liveDeck.concat(G.bottomCards).some(function (role) { return ROLES[role].side === 'wolf'; })
      : G.seats.some(function (s) { return s.alive && s.role && ROLES[s.role].side === 'wolf'; }); }
    if (boardHas(b, 'mechwolf')) {
      if (first) {
        if (alive('mechwolf')) steps.push({ kind: 'mechLearn', role: 'mechwolf' });
        if (alive('guard')) steps.push({ kind: 'guard', role: 'guard' });
        if (wolvesAlive()) steps.push({ kind: 'wolf', role: 'wolf' });
        if (alive('witch')) steps.push({ kind: 'witch', role: 'witch' });
        if (alive('hunter')) steps.push({ kind: 'confirm', role: 'hunter', text: '獵人請睜眼，確認你的身分。' });
        if (alive('psychic')) steps.push({ kind: 'psychic', role: 'psychic' });
        if (alive('mechwolf')) steps.push({ kind: 'mechInform', role: 'mechwolf' });
      } else {
        if (alive('mechwolf')) steps.push({ kind: 'mechMode', role: 'mechwolf' });
        if (alive('guard')) steps.push({ kind: 'guard', role: 'guard' });
        if (wolvesAlive()) steps.push({ kind: 'wolf', role: 'wolf' });
        if (alive('witch')) steps.push({ kind: 'witch', role: 'witch' });
        if (alive('psychic')) steps.push({ kind: 'psychic', role: 'psychic' });
        if (alive('hunter')) steps.push({ kind: 'confirm', role: 'hunter', text: '獵人請睜眼，確認你的身分。' });
      }
      return steps;
    }
    if (boardHas(b, 'nightmare') && alive('nightmare')) steps.push({ kind: 'fear', role: 'nightmare' });
    if (boardHas(b, 'wolfbro') && first && alive('wolfbro')) steps.push({ kind: 'confirm', role: 'wolfbro', text: '狼兄狼弟請睜眼，互相確認身分。' });
    if (boardHas(b, 'wolfbeauty') && alive('wolfbeauty')) steps.push({ kind: 'charm', role: 'wolfbeauty' });
    if (boardHas(b, 'bloodmoon') && alive('bloodmoon')) steps.push({ kind: 'bloodmoon', role: 'bloodmoon' });
    if (boardHas(b, 'cupid') && first && alive('cupid')) steps.push({ kind: 'cupid', role: 'cupid' });
    if (boardHas(b, 'thief') && first && alive('thief') && G.rules.thiefSwap) steps.push({ kind: 'thief', role: 'thief' });
    if (boardHas(b, 'guard') && alive('guard')) steps.push({ kind: 'guard', role: 'guard' });
    if (boardHas(b, 'dreamer') && alive('dreamer')) steps.push({ kind: 'dream', role: 'dreamer' });
    if (wolvesAlive()) steps.push({ kind: 'wolf', role: 'wolf' });
    if (boardHas(b, 'witch') && alive('witch')) steps.push({ kind: 'witch', role: 'witch' });
    if (boardHas(b, 'seer') && alive('seer')) steps.push({ kind: 'seer', role: 'seer' });
    if (boardHas(b, 'hunter') && alive('hunter')) steps.push({ kind: 'confirm', role: 'hunter', text: '獵人請睜眼，確認你的身分。' });
    if (boardHas(b, 'demonhunter') && alive('demonhunter')) steps.push({ kind: 'hunt', role: 'demonhunter' });
    return steps;
  }
  function stepActorSeat(step) {
    if (step.kind === 'wolf') return -1; /* 狼群行動，不受恐懼影響 */
    return seatByRole(step.role);
  }
  function stepFeared(step) {
    var a = stepActorSeat(step);
    return a >= 0 && G.nightData.feared === a;
  }

  /* ================= 對局畫面 ================= */
  function seatsHtml(pickable, pickedList) {
    var nd = G.nightData || {};
    return '<div class="ww-seats">' + G.seats.map(function (s, i) {
      var cls = 'ww-seat' + (s.alive ? '' : ' dead') + (pickable && s.alive ? ' pickable' : '') +
        (pickedList && pickedList.indexOf(i) >= 0 ? ' picked' : '');
      var marks = [];
      if (G.lovers && (G.lovers[0] === i || G.lovers[1] === i)) marks.push('♥ 情侶');
      if (G.charmed === i) marks.push('💋 被迷惑');
      if (nd.feared === i) marks.push('😈 被恐懼');
      if (nd.guard === i || nd.mechGuard === i) marks.push('🛡️ 被守護');
      if (nd.dreamer === i) marks.push('💤 夢遊中');
      var roleHtml = s.role ? '<div class="ww-seat-role ' + ROLES[s.role].side + '">' + ROLES[s.role].emoji + ' ' + esc(ROLES[s.role].name) + '</div>'
        : '<div class="ww-seat-role">？ 未記身分</div>';
      return '<div class="' + cls + '"' + (pickable && s.alive ? ' data-action="seat-pick" data-seat="' + i + '"' : '') + '>' +
        '<div class="ww-seat-num">' + (i + 1) + ' 號' + (s.alive ? '' : ' 💀') + '</div>' +
        '<div class="ww-seat-name">' + esc(s.name) + '</div>' + roleHtml +
        (marks.length ? '<div class="ww-seat-mark">' + marks.join(' ') + '</div>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function statusHtml(phaseLabel) {
    return '<div class="ww-status"><div class="ww-night">🌙 第 ' + G.night + ' 夜</div>' +
      '<div class="ww-phase">' + esc(phaseLabel) + '</div>' +
      '<div class="ww-god">上帝：' + esc(G.godName) + '・板子：' + esc(BOARD_BY_ID[G.boardId].name) + '</div></div>';
  }
  function renderGame() {
    var main = $('main');
    if (G.phase === 'first-night-bottom') { main.innerHTML = firstNightBottomHtml(); return; }
    if (G.phase === 'assign') { main.innerHTML = assignHtml(); return; }
    if (G.phase === 'night') {
      main.innerHTML = statusHtml('夜晚進行中・第 ' + (G.stepIndex + 1) + '／' + G.steps.length + ' 步') +
        seatsHtml(false) + renderStepHtml();
      return;
    }
    if (G.phase !== 'end' && G.phase !== 'night' && G.phase !== 'dawn' && G.sheriff != null && !G.seats[G.sheriff].alive) {
      main.innerHTML = '<div class="ww-card"><h2>⭐ 警徽交接</h2><p>警長出局。請選擇接任座位，或撕掉警徽。</p>' +
        electionButtons(aliveSeats(), [], 'badge-pass') +
        '<button class="ww-btn ghost" type="button" data-action="badge-tear">撕掉警徽</button></div>';
      return;
    }
    if (G.phase === 'dawn') { main.innerHTML = dawnHtml(); return; }
    if (G.phase === 'day') { main.innerHTML = dayHtml(); return; }
    if (G.phase === 'duel') { main.innerHTML = duelHtml(); return; }
    if (G.phase === 'sheriff-election') { main.innerHTML = electionHtml(); return; }
    if (G.phase === 'vote') { main.innerHTML = voteHtml(); return; }
    if (G.phase === 'boom') { main.innerHTML = boomHtml(); return; }
    if (G.phase === 'eulogy') { main.innerHTML = eulogyHtml(); return; }
    if (G.phase === 'end') { main.innerHTML = endHtml(); return; }
    main.innerHTML = homeHtml();
  }
  function firstNightBottomHtml() {
    var options = Object.keys(compCounts(BOARD_BY_ID[G.boardId])).filter(function (role) { return role !== 'thief'; })
      .map(function (role) { return '<option value="' + role + '">' + esc(ROLES[role].name) + '</option>'; }).join('');
    return '<div class="ww-card"><h2>盜賊底牌</h2><p>先記下兩張底牌，玩家座位等角色睜眼時再記。</p>' +
      [1, 2].map(function (n) {
        return '<label for="ww-bottom-' + n + '">底牌 ' + n + '</label> <select class="ww-seat-sel" id="ww-bottom-' + n +
          '"><option value="">請選擇</option>' + options + '</select>';
      }).join(' ') + '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="live-bottom-done">開始第一夜</button></div></div>';
  }
  function assignHtml() {
    var b = BOARD_BY_ID[G.boardId];
    return '<div class="ww-card"><h2>🌙 首夜記身分</h2>' +
      '<p class="ww-sub">上帝邊叫角色，邊把身分指定到座位上。叫完、指定完，就能開始第一夜。</p>' +
      '<p class="ww-sub">板子：' + esc(b.name) + '（' + b.comp.length + ' 張牌）</p></div>' +
      '<div class="ww-card" id="assignCard">' + assignBlockHtml() + '</div>' +
      '<button class="ww-btn primary block" type="button" data-action="assign-done">▶ 身分都記好了，開始第一夜</button>';
  }
  function stepTitle(step) {
    var r = ROLES[step.role];
    return r.emoji + ' ' + r.name + '請睜眼';
  }
  function registerStepHtml(step) {
    var optionsFor = function (row) {
      return '<option value="">請選座位</option>' + G.seats.map(function (seat, i) {
        if (seat.role) return '';
        var sel = step.registeredSeats && String(step.registeredSeats[row]) === String(i) ? ' selected' : '';
        return '<option value="' + i + '"' + sel + '>' + (i + 1) + ' 號 ' + esc(seat.name) + '</option>';
      }).join('');
    };
    var options = optionsFor(0);
    return '<div class="ww-phase reg">① 記座位——先記「誰是這個角色」</div>' +
      '<p class="ww-step-hint">角色睜眼後，在這裡記下他的座位；確認座位後，下一步才選技能目標，兩步分開不會搞混。</p>' + step.rolesToRegister.map(function (role, i) {
      return '<div class="ww-assign-row"><label for="ww-live-seat-' + i + '">' + esc(ROLES[role].name) + '</label>' +
        '<select class="ww-seat-sel" id="ww-live-seat-' + i + '" data-live-seat>' + optionsFor(i) + '</select></div>';
    }).join('') + '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="live-seats-done">確認座位</button></div>';
  }
  function recordNightSeats(step) {
    var picks = Array.from(document.querySelectorAll('[data-live-seat]'), function (input) { return input.value; });
    if (picks.length !== step.rolesToRegister.length || picks.some(function (pick) { return pick === '' || !G.seats[pick] || G.seats[pick].role; }) ||
        new Set(picks).size !== picks.length) {
      toast('請為每個角色選擇不同的空座位。'); return;
    }
    step.registeredRoles = step.rolesToRegister.slice();
    step.registeredSeats = picks.slice();
    picks.forEach(function (pick, i) { G.seats[pick].role = step.rolesToRegister[i]; delete G.seats[pick].autoFolk; });
    step.rolesToRegister = [];
    step.liveRegistered = true;
    if (!G.steps.slice(G.stepIndex + 1).some(function (next) { return next.rolesToRegister.length; })) {
      G.seats.forEach(function (seat) { if (!seat.role) { seat.role = 'folk'; seat.autoFolk = true; } });
    }
    saveGame(); render();
  }
  function renderStepHtml() {
    var step = G.steps[G.stepIndex];
    if (!step) return '<div class="ww-card">夜晚流程走完了。</div>';
    var actor = stepActorSeat(step);
    var actorText = actor >= 0 ? '（' + (actor + 1) + ' 號・' + esc(seatName(actor)) + '）' : '';
    var title = step.role === 'wolfbro' ? '🐺 狼兄、狼弟請睜眼' : stepTitle(step);
    if (step.rolesToRegister && step.rolesToRegister.length) return '<div class="ww-step"><div class="ww-step-title">' +
      title + '</div>' + registerStepHtml(step) + '</div>';
    if (step.liveRegistered) title = title.replace('請睜眼', '');
    var h = '<div class="ww-step"><div class="ww-step-title">' + title + actorText + '</div>';
    if (step.liveRegistered) {
      h += '<div class="ww-phase skill">② ' + (step.kind === 'guard' ? '選守護目標' : '使用技能') + '——座位已記好，這步選的是目標</div>' +
        '<div class="ww-actions" style="margin:6px 0"><button class="ww-btn ghost" type="button" data-action="live-seats-edit">✏️ 座位記錯了？改座位</button></div>';
    }
    if (G.firstNightDeck && G.night === 1 && step.kind !== 'wolf' && actor < 0) {
      return h + '<p>本局沒有這個角色。</p><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
    }
    if (stepFeared(step)) {
      h += '<p class="ww-step-hint">😈 這名玩家今晚被夢魘恐懼，無法使用技能，直接下一步。</p>' +
        '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div></div>';
      return h;
    }
    h += stepBodyHtml(step);
    h += '</div>';
    return h;
  }
  function pickGridHtml(pickedList, note) {
    return '<p class="ww-step-hint">' + (note || '點一位玩家。') + '</p>' + seatsHtml(true, pickedList);
  }
  function stepBodyHtml(step) {
    var nd = G.nightData;
    var h = '';
    switch (step.kind) {
      case 'confirm':
        h = '<p class="ww-step-hint">' + esc(step.liveRegistered ? '座位已記錄。' : (step.text || '請睜眼，確認你的身分。')) + '</p>' +
          '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
        break;
      case 'mechLearn':
        if (G.mechLearned) {
          h = '<div class="ww-step-result">學到了「' + esc(ROLES[G.mechLearned].name) + '」的技能。</div>' +
            '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
          break;
        }
        h = '<p class="ww-step-hint">機械狼首夜要學一個人的技能：點一位玩家，學他的技能（上帝才看得到學到什麼）。</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，學他的技能。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認學習</button></div>';
        break;
      case 'mechInform': {
        var target = nd.mechLearnTarget;
        var learnedRole = target == null ? G.mechLearned : seatRole(target);
        h = '<p class="ww-step-hint">上帝請告訴機械狼：他學到的身分是</p>' +
          '<div class="ww-step-result">' + (learnedRole ? ROLES[learnedRole].emoji + ' ' + esc(ROLES[learnedRole].name) : '（還沒學到技能）') + '</div>' +
          '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">告知完畢，下一步</button></div>';
        break;
      }
      case 'mechMode':
        h = '<p class="ww-step-hint">機械狼今晚要刀人，還是使用學到的技能？' + (G.mechLearned ? '（學到：' + esc(ROLES[G.mechLearned].name) + '）' : '') + '</p>' +
          '<div class="ww-actions"><button class="ww-btn danger" type="button" data-action="mech-mode" data-id="kill">🐺 今晚刀人</button>' +
          '<button class="ww-btn primary" type="button" data-action="mech-mode" data-id="skill">✨ 使用學到的技能</button></div>';
        break;
      case 'mechSkill': {
        var learned = G.mechLearned;
        var hint = '機械狼使用學到的技能：點一位玩家為目標。';
        if (learned === 'seer' || learned === 'psychic') hint = '學到查驗技能：點一位玩家，查他的身分。';
        else if (learned === 'guard') hint = '學到守護技能：點一位玩家，今晚守護他。';
        else if (learned === 'witch') hint = '學到毒藥技能：點一位玩家，今晚毒死他（守衛救不了，但機械狼的盾不反彈自己）。';
        h = '<p class="ww-step-hint">' + esc(hint) + '</p>' + pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家。');
        if (stepUI.result) h += '<div class="ww-step-result">' + stepUI.result + '</div>';
        if (stepUI.picked != null && !stepUI.result) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認</button></div>';
        if (stepUI.result) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
        break;
      }
      case 'fear':
        h = '<p class="ww-step-hint">夢魘每晚恐懼一個人：被恐懼的人今晚不能用技能。</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，今晚恐懼他。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認恐懼</button></div>';
        break;
      case 'charm':
        h = '<p class="ww-step-hint">狼美人每晚迷惑一個人：被迷惑的人會陪狼美人一起出局（每次迷惑會覆蓋上一次）。</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，今晚迷惑他。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認迷惑</button></div>';
        break;
      case 'bloodmoon':
        h = '<p class="ww-step-hint">血月使者今晚要不要親自動刀？他動刀的那晚，守衛和女巫都救不了被刀的人。</p>' +
          '<div class="ww-actions"><button class="ww-btn danger" type="button" data-action="bloodmoon-mode" data-id="on">🌙 今晚血月使者動刀</button>' +
          '<button class="ww-btn" type="button" data-action="bloodmoon-mode" data-id="off">🐺 今晚一般狼刀</button></div>';
        break;
      case 'cupid':
        h = '<p class="ww-step-hint">邱比特首夜把兩個人連成情侶：點兩位玩家，一個人出局，另一個也會殉情。</p>' +
          pickGridHtml([stepUI.picked, stepUI.picked2].filter(function (v) { return v != null; }), '點兩位玩家，連成情侶（已選 ' + ([stepUI.picked, stepUI.picked2].filter(function (v) { return v != null; }).length) + '／2）。');
        if (stepUI.picked != null && stepUI.picked2 != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認連接</button></div>';
        break;
      case 'thief': {
        var cards = G.bottomCards.map(function (r) { return ROLES[r].emoji + ' ' + ROLES[r].name; });
        h = '<p class="ww-step-hint">盜賊開局可以換一張底牌的身分。底牌是：<b>' + esc(cards.join('、')) + '</b></p>' +
          '<div class="ww-actions">' +
          '<button class="ww-btn primary" type="button" data-action="thief-swap" data-id="0">換成「' + esc(ROLES[G.bottomCards[0]].name) + '」</button>' +
          '<button class="ww-btn primary" type="button" data-action="thief-swap" data-id="1">換成「' + esc(ROLES[G.bottomCards[1]].name) + '」</button>' +
          '<button class="ww-btn ghost" type="button" data-action="thief-swap" data-id="-1">不換，當平民</button></div>';
        break;
      }
      case 'guard': {
        var last = G.lastGuarded;
        h = '<p class="ww-step-hint">守衛今晚守護誰？' + (last != null ? '（昨晚守了 ' + (last + 1) + ' 號 ' + esc(seatName(last)) + '，今晚不能連守同一個人。）' : '') + '</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，今晚守護他。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認守護</button></div>';
        break;
      }
      case 'dream':
        h = '<p class="ww-step-hint">攝夢人每晚讓一個人夢遊：夢遊的人被刀不會死，但當晚也不能用技能。</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，今晚讓他夢遊。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認夢遊</button></div>';
        break;
      case 'wolf':
        h = '<p class="ww-step-hint">狼人請睜眼，今晚刀誰？' + (nd.bloodmoonKill ? '（🌙 今晚血月使者動刀：守衛與女巫救不了。）' : '') + '</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，今晚刀他。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認刀人</button></div>';
        h += '<div class="ww-actions"><button class="ww-btn ghost" type="button" data-action="wolf-pass">今晚空刀（不殺人）</button></div>';
        break;
      case 'witch': {
        var kill = nd.wolfKill;
        var witchSeat = seatByRole('witch');
        var targetText = kill != null ? (kill + 1) + ' 號 ' + seatName(kill) : '今晚沒有人被刀';
        h = '<p class="ww-step-hint">女巫請睜眼。今晚被刀的是：<b>' + esc(targetText) + '</b>。解藥 ' + (G.witchAntidote ? '✅ 還在' : '❌ 已用') + '・毒藥 ' + (G.witchPoison ? '✅ 還在' : '❌ 已用') + '。</p>';
        if (stepUI.witchMode === 'poison') {
          h += pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '毒藥要毒誰？點一位玩家。');
          if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn danger" type="button" data-action="step-confirm">確認毒死他</button></div>';
          h += '<div class="ww-actions"><button class="ww-btn ghost" type="button" data-action="witch-back">← 回上一步</button></div>';
        } else {
          h += '<div class="ww-actions">';
          if (G.witchAntidote && kill != null) {
            var selfKill = kill === witchSeat;
            var canSave = !selfKill || G.rules.witchSelfSave;
            h += '<button class="ww-btn primary" type="button" data-action="witch-save"' + (canSave ? '' : ' disabled') + '>🧪 用解藥救他</button>';
            if (canSave && !nd.bloodmoonKill && nd.guard === kill && nd.feared !== seatByRole('guard')) {
              h += '<p class="ww-step-hint">這個座位已被守衛守護。若女巫也用解藥，天亮會判定奶穿出局。</p>';
            }
            if (selfKill && !canSave) h += '<p class="ww-step-hint">女巫被刀了，但這局不開放女巫自救，解藥不能用在自己身上。</p>';
          }
          if (G.witchPoison) h += '<button class="ww-btn danger" type="button" data-action="witch-poison">☠️ 用毒藥</button>';
          h += '<button class="ww-btn ghost" type="button" data-action="step-next">什麼都不做，下一步</button></div>';
        }
        break;
      }
      case 'seer':
        h = '<p class="ww-step-hint">預言家每晚查驗一個人：他是狼人還是好人？</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，查驗他。');
        if (stepUI.result) h += '<div class="ww-step-result">' + stepUI.result + '</div>';
        if (stepUI.picked != null && !stepUI.result) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認查驗</button></div>';
        if (stepUI.result) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
        break;
      case 'psychic':
        h = '<p class="ww-step-hint">通靈師每晚查驗一個人的具體身分。</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，查他的具體身分。');
        if (stepUI.result) h += '<div class="ww-step-result">' + stepUI.result + '</div>';
        if (stepUI.picked != null && !stepUI.result) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認查驗</button></div>';
        if (stepUI.result) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
        break;
      case 'hunt':
        h = '<p class="ww-step-hint">獵魔人每晚獵殺一個人：對方是狼人就出局，是好人自己出局。</p>' +
          pickGridHtml(stepUI.picked != null ? [stepUI.picked] : [], '點一位玩家，今晚獵殺他。');
        if (stepUI.picked != null) h += '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-confirm">確認獵殺</button></div>';
        break;
      default:
        h = '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="step-next">下一步</button></div>';
    }
    return h;
  }

  /* ================= 天亮結算 ================= */
  function resolveNight() {
    var nd = G.nightData;
    var deaths = [];
    function addDeath(seat, cause) {
      if (seat == null || seat < 0 || !G.seats[seat] || !G.seats[seat].alive) return false;
      if (deaths.some(function (d) { return d.seat === seat; })) return false;
      deaths.push({ seat: seat, cause: cause });
      return true;
    }
    var guardSeat = seatByRole('guard');
    var guardOk = guardSeat >= 0 && nd.feared !== guardSeat;
    var witchSeat = seatByRole('witch');
    var witchOk = witchSeat >= 0 && nd.feared !== witchSeat;
    if (nd.wolfKill != null) {
      var k = nd.wolfKill;
      var guarded = guardOk && nd.guard === k;
      var healed = witchOk && nd.witchSave;
      var milkThrough = !nd.bloodmoonKill && guarded && healed;
      var saved = false, saveHow = '';
      if (!nd.bloodmoonKill && !milkThrough) {
        if (guarded) { saved = true; saveHow = '守衛守住了他'; }
        else if (healed) { saved = true; saveHow = '女巫用解藥救了他'; }
        else if (nd.dreamer === k) { saved = true; saveHow = '攝夢人讓他夢遊，刀沒有砍下去'; }
        else if (nd.mechGuard === k) { saved = true; saveHow = '機械狼用學到的守護技能保住了他'; }
      }
      if (milkThrough) addDeath(k, '奶穿（守衛與女巫同守同救）');
      else if (saved) log((k + 1) + ' 號 ' + seatName(k) + ' 今晚被刀，但是被救下來了（' + saveHow + '）。');
      else addDeath(k, nd.bloodmoonKill ? '血月使者刀殺（守衛與女巫都救不了）' : '狼人刀殺');
    }
    if (nd.witchPoison != null) {
      var p = nd.witchPoison;
      if (seatRole(p) === 'mechwolf' && G.rules.mechShield) {
        addDeath(witchSeat, '毒藥被機械狼的盾反彈');
        log('女巫毒到了機械狼，毒被盾反彈，女巫自己出局。');
      } else addDeath(p, '女巫毒藥');
    }
    if (nd.mechPoison != null) addDeath(nd.mechPoison, '機械狼毒藥');
    if (nd.demonhunt != null) {
      var t = nd.demonhunt;
      if (ROLES[seatRole(t)].side === 'wolf') addDeath(t, '獵魔人獵殺');
      else addDeath(seatByRole('demonhunter'), '獵魔人誤殺好人，自己出局');
    }
    /* 連鎖：情侶殉情、狼美人陪葬 */
    var changed = true;
    while (changed) {
      changed = false;
      if (G.lovers) {
        var a = G.lovers[0], b = G.lovers[1];
        var aDead = deaths.some(function (d) { return d.seat === a; });
        var bDead = deaths.some(function (d) { return d.seat === b; });
        if (aDead && !bDead && G.seats[b].alive) { addDeath(b, '情侶殉情'); changed = true; }
        if (bDead && !aDead && G.seats[a].alive) { addDeath(a, '情侶殉情'); changed = true; }
      }
      if (G.charmed != null && G.seats[G.charmed].alive &&
          deaths.some(function (d) { return seatRole(d.seat) === 'wolfbeauty'; })) {
        if (addDeath(G.charmed, '陪狼美人一起出局')) changed = true;
      }
    }
    deaths.forEach(function (d) {
      G.seats[d.seat].alive = false;
      log('💀 ' + (d.seat + 1) + ' 號 ' + seatName(d.seat) + '（' + ROLES[seatRole(d.seat)].name + '）出局：' + d.cause + '。');
    });
    nd.deaths = deaths;
    /* 夜槍／夜裡死的狼王：天亮時先處理，算夜間傷害 */
    nd.dawnQueue = [];
    var hunterDead = deaths.some(function (d) { return seatRole(d.seat) === 'hunter'; });
    if (hunterDead && G.rules.nightShot) nd.dawnQueue.push({ kind: 'shot', done: false, pick: null });
    var kingDead = deaths.some(function (d) { return seatRole(d.seat) === 'wolfking' || seatRole(d.seat) === 'whitewolfking'; });
    if (kingDead && G.rules.nightShot) nd.dawnQueue.push({ kind: 'boom', done: false, pick: null });
    G.phase = 'dawn';
    if (G.night === 1) startSheriffElection('dawn');
    if (!deaths.length) log('昨晚是平安夜，沒有人出局。');
    saveGame();
    render();
  }
  function dawnHtml() {
    var nd = G.nightData;
    var h = '<div class="ww-status"><div class="ww-night">☀️ 天亮了</div>' +
      '<div class="ww-phase">第 ' + G.night + ' 天・上帝公布昨晚的結果</div></div>';
    if (!nd.deaths.length) {
      h += '<div class="ww-card"><h2>🌙 平安夜</h2><p class="ww-sub">昨晚沒有人出局。</p></div>';
    } else {
      h += '<div class="ww-card"><h2>💀 昨晚出局</h2><ul class="ww-death-list">' +
        nd.deaths.map(function (d) {
          return '<li><b>' + (d.seat + 1) + ' 號 ' + esc(seatName(d.seat)) + '</b>（' + esc(ROLES[seatRole(d.seat)].name) + '）：' + esc(d.cause) + '</li>';
        }).join('') + '</ul></div>';
    }
    nd.dawnQueue.forEach(function (q, qi) {
      if (q.done) return;
      if (q.kind === 'shot') {
        h += '<div class="ww-card"><h2>🔫 獵人夜槍</h2><p class="ww-sub">獵人夜裡出局，天亮先開一槍（算夜間傷害）。點一位玩家開槍，或不開槍。</p>' +
          seatsHtml(true, q.pick != null ? [q.pick] : []).replace(/data-action="seat-pick"/g, 'data-action="dawn-pick" data-kind="shot"') +
          '<div class="ww-actions">' +
          (q.pick != null ? '<button class="ww-btn danger" type="button" data-action="dawn-confirm" data-kind="shot">確認開槍</button>' : '') +
          '<button class="ww-btn ghost" type="button" data-action="dawn-skip" data-kind="shot">不開槍</button></div></div>';
      } else {
        h += '<div class="ww-card"><h2>💥 狼王夜爆</h2><p class="ww-sub">狼王夜裡出局，天亮可以自爆帶走一人（算夜間傷害）。點一位玩家，或不自爆。</p>' +
          seatsHtml(true, q.pick != null ? [q.pick] : []).replace(/data-action="seat-pick"/g, 'data-action="dawn-pick" data-kind="boom"') +
          '<div class="ww-actions">' +
          (q.pick != null ? '<button class="ww-btn danger" type="button" data-action="dawn-confirm" data-kind="boom">確認自爆</button>' : '') +
          '<button class="ww-btn ghost" type="button" data-action="dawn-skip" data-kind="boom">不自爆</button></div></div>';
      }
    });
    var pending = nd.dawnQueue.some(function (q) { return !q.done; });
    h += '<div class="ww-actions"><button class="ww-btn primary block" type="button" data-action="to-day"' + (pending ? ' disabled' : '') + '>☀️ 進入白天</button></div>';
    return h;
  }
  function applyDawnExtra(kind, pick) {
    var nd = G.nightData;
    var q = nd.dawnQueue.filter(function (x) { return x.kind === kind && !x.done; })[0];
    if (!q) return;
    q.done = true;
    if (pick == null) { saveGame(); render(); return; }
    var cause = kind === 'shot' ? '獵人夜槍' : '狼王自爆';
    var seat = pick;
    if (G.seats[seat].alive) {
      G.seats[seat].alive = false;
      nd.deaths.push({ seat: seat, cause: cause });
      log('💀 ' + (seat + 1) + ' 號 ' + seatName(seat) + '（' + ROLES[seatRole(seat)].name + '）出局：' + cause + '。');
      /* 連鎖：情侶殉情、狼美人陪葬 */
      if (G.lovers) {
        var other = G.lovers[0] === seat ? G.lovers[1] : (G.lovers[1] === seat ? G.lovers[0] : null);
        if (other != null && G.seats[other].alive) {
          G.seats[other].alive = false;
          nd.deaths.push({ seat: other, cause: '情侶殉情' });
          log('💀 ' + (other + 1) + ' 號 ' + seatName(other) + '（' + ROLES[seatRole(other)].name + '）出局：情侶殉情。');
        }
      }
      if (G.charmed != null && G.charmed !== seat && G.seats[G.charmed].alive && seatRole(seat) === 'wolfbeauty') {
        G.seats[G.charmed].alive = false;
        nd.deaths.push({ seat: G.charmed, cause: '陪狼美人一起出局' });
        log('💀 ' + (G.charmed + 1) + ' 號 ' + seatName(G.charmed) + '（' + ROLES[seatRole(G.charmed)].name + '）出局：陪狼美人一起出局。');
      }
    }
    saveGame();
    render();
  }

  /* ================= 勝負 ================= */
  function checkWin() {
    var alive = aliveSeats();
    if (!alive.length) return 'wolf';
    var wolves = alive.filter(function (i) { return sideOf(seatRole(i), i) === 'wolf'; });
    var gods = alive.filter(function (i) { return sideOf(seatRole(i), i) === 'god'; });
    var folk = alive.filter(function (i) { return sideOf(seatRole(i), i) === 'folk'; });
    if (G.lovers) {
      var a = G.lovers[0], b = G.lovers[1];
      if (alive.length === 2 && G.seats[a].alive && G.seats[b].alive) {
        var sa = sideOf(seatRole(a), a), sb = sideOf(seatRole(b), b);
        if ((sa === 'wolf') !== (sb === 'wolf')) return 'lovers';
      }
    }
    if (!wolves.length) return 'good';
    if (!gods.length || !folk.length) return 'wolf';
    return null;
  }
  function endGame(winner) {
    G.winner = winner;
    G.winText = winner === 'wolf' ? '狼人把全部神民或全部平民都殺光了。'
      : winner === 'good' ? '好人把全部狼人都找了出來。'
      : '最後只剩下相愛的兩個人，情侶獲勝。';
    G.phase = 'end';
    clearGame();
    log(winner === 'wolf' ? '🐺 狼人勝利！' : winner === 'good' ? '☀️ 好人勝利！' : '💘 情侶勝利！', '結局');
    render();
  }

  /* ================= 白天 ================= */
  function dayHtml() {
    var h = '<div class="ww-status"><div class="ww-night">☀️ 第 ' + G.night + ' 天</div>' +
      '<div class="ww-phase">白天・發言與投票</div></div>' +
      seatsHtml(false);
    if (G.sheriff != null && G.seats[G.sheriff].alive) {
      h += '<div class="ww-card">⭐ 警長：' + (G.sheriff + 1) + ' 號 ' + esc(seatName(G.sheriff)) + '</div>';
    }
    var knightSeat = seatByRole('knight');
    h += '<div class="ww-card"><h2>🗣️ 發言</h2><p class="ww-sub">活著的玩家輪流發言，說完就可以投票。' +
      (knightSeat >= 0 && !(G.dayData && G.dayData.duelUsed) ? '騎士還可以決鬥一次。' : '') + '</p>' +
      '<div class="ww-actions">' +
      (knightSeat >= 0 && !(G.dayData && G.dayData.duelUsed) ? '<button class="ww-btn" type="button" data-action="duel-start">⚔️ 騎士決鬥</button>' : '') +
      '<button class="ww-btn primary" type="button" data-action="to-vote">🗳️ 開始投票</button></div></div>';
    return h;
  }
  function electionButtons(seats, selected, action) {
    return '<div class="ww-actions">' + seats.map(function (i) {
      var checked = selected.indexOf(i) >= 0;
      return '<button class="ww-btn" type="button" data-action="' + action + '" data-seat="' + i +
        '" aria-pressed="' + checked + '">' + (checked ? '✓ ' : '') + (i + 1) + ' 號 ' + esc(seatName(i)) + '</button>';
    }).join('') + '</div>';
  }
  function electionHtml() {
    var v = G.dayData.vote;
    var stage = { signup: '上警報名', speeches: '競選發言與退水', ballot: v.round === 2 ? 'PK 投票' : '警下投票', 'pk-speeches': '平票 PK 發言' }[v.stage];
    var heading = '<div class="ww-status"><div class="ww-night">⭐ 首日警長競選</div><div class="ww-phase">' + stage +
      '</div></div><div class="ww-card">';
    var skip = '<button class="ww-btn ghost" type="button" data-action="sheriff-skip">結束競選，本局無警長</button>';
    var h;
    if (v.stage === 'signup') {
      h = '<p>請主持人點選所有舉手上警的座位。</p>' + electionButtons(electionSeats(v), v.candidates, 'election-signup') +
        '<button class="ww-btn primary" type="button" data-action="election-speeches"' + (v.candidates.length ? '' : ' disabled') + '>確認上警名單</button>';
    } else if (v.stage === 'speeches' || v.stage === 'pk-speeches') {
      var pk = v.stage === 'pk-speeches';
      var speakers = pk ? v.tied : v.candidates;
      h = '<p>' + (pk ? '平票候選人請再發言。' : '請上警玩家依序發言。有人退水時，點他的座位。') + '</p>' +
        (pk ? '<p>' + speakers.map(function (i) { return (i + 1) + ' 號 ' + esc(seatName(i)); }).join('、') + '</p>'
          : electionButtons(speakers, v.withdrawn, 'election-withdraw')) +
        '<button class="ww-btn primary" type="button" data-action="election-ballot">發言完畢，開始投票</button>';
    } else {
      var voter = v.voters[v.voterIndex];
      h = '<p>警下投票。每位警下玩家可投一票或棄票。退水者也沒有投票權。</p>' +
        (voter == null ? '<button class="ww-btn primary" type="button" data-action="vote-confirm">公布選舉結果</button>'
          : '<p>請 ' + (voter + 1) + ' 號 ' + esc(seatName(voter)) + ' 投票。</p>' +
          electionButtons(v.round === 2 ? v.tied : v.candidates.filter(function (i) { return v.withdrawn.indexOf(i) < 0; }), [], 'election-cast') +
          '<button class="ww-btn ghost" type="button" data-action="election-abstain">棄票</button>');
    }
    return heading + h + skip + '</div>';
  }
  function sheriffCanVote() {
    return G.phase === 'vote' && G.sheriff != null && G.seats[G.sheriff].alive;
  }
  function voteTotals(v) {
    var totals = Object.assign({}, v.counts);
    if (sheriffCanVote()) {
      var split = v.sheriffMode === 'split';
      (v.sheriffPicks || []).forEach(function (seat, index, picks) {
        if (split && picks.length !== 2) return;
        totals[seat] = (totals[seat] || 0) + (split ? 0.5 : 1.5);
      });
    }
    return totals;
  }
  function voteHtml() {
    var v = G.dayData.vote;
    var totals = voteTotals(v);
    var h = '<div class="ww-status"><div class="ww-night">🗳️ 投票放逐</div>' +
      '<div class="ww-phase">第 ' + G.night + ' 天' + (v.round === 2 ? '・平票 PK 再投' : '') + '</div></div>';
    if (v.round === 2) h += '<div class="ww-card"><p class="ww-sub">上一輪平票，只投這幾位：<b>' + v.tied.map(function (i) { return (i + 1) + ' 號 ' + esc(seatName(i)); }).join('、') + '</b>。再平票就今天沒人出局。' + '</p></div>';
    else h += '<div class="ww-card"><p class="ww-sub">' + '上帝代投：點一位玩家就記一張普通票。' + '</p></div>';
    var pickable = v.round === 2 ? v.tied : aliveSeats();
    h += '<div class="ww-seats">' + G.seats.map(function (s, i) {
      var canPick = s.alive && pickable.indexOf(i) >= 0;
      var c = totals[i] || 0;
      return '<div class="ww-seat' + (s.alive ? '' : ' dead') + (canPick ? ' pickable' : '') + '"' +
        (canPick ? ' data-action="vote-pick" data-seat="' + i + '"' : '') + '>' +
        '<div class="ww-seat-num">' + (i + 1) + ' 號' + (s.alive ? '' : ' 💀') + '</div>' +
        '<div class="ww-seat-name">' + esc(s.name) + '</div>' +
        '<div class="ww-seat-role ' + (s.role ? ROLES[s.role].side : '') + '">' + (s.role ? ROLES[s.role].emoji + ' ' + esc(ROLES[s.role].name) : '') + '</div>' +
        (s.alive ? '<div class="ww-vote-count">' + c + ' 票</div>' : '') + '</div>';
    }).join('') + '</div>';
    if (sheriffCanVote()) {
      var picks = v.sheriffPicks || [];
      h += '<div class="ww-card"><h2>⭐ 警長投票</h2><div class="ww-actions">' +
        '<button class="ww-btn" type="button" data-action="sheriff-single" aria-pressed="' + (v.sheriffMode === 'single') + '">指定一人（1.5 票）</button>' +
        '<button class="ww-btn" type="button" data-action="sheriff-split" aria-pressed="' + (v.sheriffMode === 'split') + '">分投兩人（各 0.5 票）</button>' +
        '<button class="ww-btn ghost" type="button" data-action="sheriff-abstain">清除警長票／棄票</button></div>';
      if (v.sheriffMode) {
        h += '<div class="ww-actions">' + pickable.map(function (i) {
          return '<button class="ww-btn" type="button" data-action="sheriff-pick" data-seat="' + i +
            '" aria-pressed="' + (picks.indexOf(i) >= 0) + '">' + (picks.indexOf(i) >= 0 ? '✓ ' : '') +
            (i + 1) + ' 號 ' + esc(seatName(i)) + '</button>';
        }).join('') + '</div>';
      }
      h += '</div>';
    }
    h += '<div class="ww-actions"><button class="ww-btn ghost" type="button" data-action="vote-clear">清除重投</button>' +
      '<button class="ww-btn primary" type="button" data-action="vote-confirm">確認投票結果</button></div>';
    return h;
  }
  function eulogyHtml() {
    var d = G.dayData;
    var h = '<div class="ww-status"><div class="ww-night">🕯️ 遺言</div><div class="ww-phase">第 ' + G.night + ' 天</div></div>';
    if (d.exiled == null) {
      h += '<div class="ww-card"><h2>' + (d.noExileReason || '今天沒有人出局') + '</h2><p class="ww-sub">直接進入下一夜。</p></div>';
    } else {
      var s = G.seats[d.exiled];
      h += '<div class="ww-card"><h2>💀 ' + (d.exiled + 1) + ' 號 ' + esc(s.name) + ' 出局</h2>' +
        '<p class="ww-sub">身分：' + ROLES[s.role].emoji + ' ' + esc(ROLES[s.role].name) + '（' + esc(sideLabelOf(s.role, d.exiled)) + '）</p>' +
        '<p class="ww-sub">請他留下遺言，然後天黑。</p></div>';
    }
    h += '<div class="ww-actions"><button class="ww-btn primary block" type="button" data-action="to-night">🌙 進入第 ' + (G.night + 1) + ' 夜</button></div>';
    return h;
  }
  function endHtml() {
    var w = G.winner;
    var emoji = w === 'wolf' ? '🐺' : w === 'good' ? '☀️' : '💘';
    var title = w === 'wolf' ? '狼人勝利' : w === 'good' ? '好人勝利' : '情侶勝利';
    return '<div class="ww-end"><div class="ww-end-emoji">' + emoji + '</div><h1>' + title + '</h1>' +
      '<p>' + esc(G.winText || '') + '</p>' +
      '<p class="ww-sub">板子：' + esc(BOARD_BY_ID[G.boardId].name) + '・共 ' + G.night + ' 夜・上帝：' + esc(G.godName) + '</p>' +
      '<div class="ww-actions"><button class="ww-btn primary" type="button" data-action="restart-board">🔄 用同一張板子再開一局</button>' +
      '<button class="ww-btn ghost" type="button" data-action="go-home">🏠 回首頁</button></div></div>';
  }

  /* ================= 步驟結算 ================= */
  function advanceStep() {
    var previous = G.steps[G.stepIndex];
    if (previous.kind === 'mechInform' && G.nightData.mechLearnTarget != null) {
      G.mechLearned = seatRole(G.nightData.mechLearnTarget);
    }
    stepUI = { picked: null, picked2: null, result: '', witchMode: null, witchPoisonPick: false };
    G.stepIndex++;
    if (G.stepIndex >= G.steps.length) { resolveNight(); return; }
    saveGame();
    render();
  }
  function completeStepConfirm() {
    var step = G.steps[G.stepIndex];
    var nd = G.nightData;
    switch (step.kind) {
      case 'mechLearn': {
        var t = stepUI.picked;
        var role = seatRole(t);
        if (!role) {
          G.nightData.mechLearnTarget = t;
          advanceStep(); return;
        }
        G.mechLearned = role;
        log('機械狼學習了 ' + (t + 1) + ' 號 ' + seatName(t) + ' 的技能（' + ROLES[role].name + '）。');
        stepUI.result = '學到了「' + ROLES[role].name + '」的技能。';
        saveGame(); render(); return;
      }
      case 'fear':
        nd.feared = stepUI.picked;
        log('夢魘恐懼了 ' + (nd.feared + 1) + ' 號 ' + seatName(nd.feared) + '，他今晚不能用技能。');
        break;
      case 'charm':
        G.charmed = stepUI.picked;
        log('狼美人迷惑了 ' + (G.charmed + 1) + ' 號 ' + seatName(G.charmed) + '。');
        break;
      case 'guard':
        nd.guard = stepUI.picked;
        G.lastGuarded = stepUI.picked;
        log('守衛今晚守護 ' + (nd.guard + 1) + ' 號 ' + seatName(nd.guard) + '。');
        break;
      case 'dream':
        nd.dreamer = stepUI.picked;
        log('攝夢人讓 ' + (nd.dreamer + 1) + ' 號 ' + seatName(nd.dreamer) + ' 今晚夢遊。');
        break;
      case 'wolf':
        nd.wolfKill = stepUI.picked;
        log('狼人今晚刀了 ' + (nd.wolfKill + 1) + ' 號 ' + seatName(nd.wolfKill) + '（尚未結算）。');
        break;
      case 'seer': {
        var s = stepUI.picked;
        nd.seerCheck = s;
        var checkedRole = seatRole(s);
        var isWolf = checkedRole && ROLES[checkedRole].side === 'wolf';
        stepUI.result = (s + 1) + ' 號 ' + seatName(s) + ' 是「' + (isWolf ? '狼人' : '好人') + '」。';
        log('預言家查驗了 ' + (s + 1) + ' 號（結果：' + (isWolf ? '狼人' : '好人') + '）。');
        saveGame(); render(); return;
      }
      case 'psychic': {
        var p2 = stepUI.picked;
        nd.psychicCheck = p2;
        stepUI.result = (p2 + 1) + ' 號 ' + seatName(p2) + ' 的身分是「' + ROLES[seatRole(p2)].name + '」。';
        log('通靈師查驗了 ' + (p2 + 1) + ' 號（結果：' + ROLES[seatRole(p2)].name + '）。');
        saveGame(); render(); return;
      }
      case 'witch': {
        var poisonTarget = stepUI.picked;
        if (stepUI.witchMode !== 'poison' || !G.witchPoison || poisonTarget == null ||
            !G.seats[poisonTarget] || !G.seats[poisonTarget].alive) return;
        nd.witchPoison = poisonTarget;
        G.witchPoison = false;
        log('女巫對 ' + (poisonTarget + 1) + ' 號 ' + seatName(poisonTarget) + ' 使用毒藥（天亮結算）。');
        break;
      }
      case 'hunt':
        nd.demonhunt = stepUI.picked;
        log('獵魔人今晚獵殺 ' + (nd.demonhunt + 1) + ' 號 ' + seatName(nd.demonhunt) + '。');
        break;
      case 'cupid':
        G.lovers = [stepUI.picked, stepUI.picked2];
        log('邱比特把 ' + (G.lovers[0] + 1) + ' 號和 ' + (G.lovers[1] + 1) + ' 號連成了情侶。');
        break;
      case 'mechSkill': {
        var m = stepUI.picked;
        var learned = G.mechLearned;
        if (learned === 'seer' || learned === 'psychic') {
          var isW = ROLES[seatRole(m)].side === 'wolf';
          stepUI.result = learned === 'seer'
            ? (m + 1) + ' 號 ' + seatName(m) + ' 是「' + (isW ? '狼人' : '好人') + '」。'
            : (m + 1) + ' 號 ' + seatName(m) + ' 的身分是「' + ROLES[seatRole(m)].name + '」。';
          log('機械狼用學到的查驗技能查了 ' + (m + 1) + ' 號。');
          saveGame(); render(); return;
        }
        if (learned === 'guard') { nd.mechGuard = m; log('機械狼用學到的守護技能守護 ' + (m + 1) + ' 號。'); }
        else if (learned === 'witch') { nd.mechPoison = m; log('機械狼用學到的毒藥技能毒了 ' + (m + 1) + ' 號。'); }
        else log('機械狼對 ' + (m + 1) + ' 號 ' + seatName(m) + ' 使用了學到的技能（' + ROLES[learned].name + '）。');
        break;
      }
      default: break;
    }
    advanceStep();
  }

  /* ================= 白天：投票與出局 ================= */
  function killSeatRaw(seat, cause, label) {
    if (seat == null || !G.seats[seat] || !G.seats[seat].alive) return;
    G.seats[seat].alive = false;
    log('💀 ' + (seat + 1) + ' 號 ' + seatName(seat) + '（' + ROLES[seatRole(seat)].name + '）出局：' + cause + '。', label);
  }
  function applyChains(label) {
    var changed = true;
    while (changed) {
      changed = false;
      if (G.lovers) {
        var a = G.lovers[0], b = G.lovers[1];
        if (!G.seats[a].alive && G.seats[b].alive) { killSeatRaw(b, '情侶殉情', label); changed = true; }
        if (!G.seats[b].alive && G.seats[a].alive) { killSeatRaw(a, '情侶殉情', label); changed = true; }
      }
      if (G.charmed != null && G.seats[G.charmed].alive) {
        var beautyDead = false;
        for (var i = 0; i < 12; i++) if (!G.seats[i].alive && seatRole(i) === 'wolfbeauty') beautyDead = true;
        if (beautyDead) { killSeatRaw(G.charmed, '陪狼美人一起出局', label); changed = true; }
      }
    }
  }
  function electionSeats(v) {
    // 首夜死訊尚未公布時，所有座位仍可參與。
    return v.returnPhase === 'dawn' ? G.seats.map(function (_, i) { return i; }) : aliveSeats();
  }
  function startSheriffElection(returnPhase) {
    G.dayData = { vote: { returnPhase: returnPhase, stage: 'signup', candidates: [], withdrawn: [], counts: {}, round: 1, tied: null } };
    G.phase = 'sheriff-election';
  }
  function finishSheriffElection(seat) {
    G.sheriff = seat;
    G.phase = G.dayData.vote.returnPhase || 'day';
    G.dayData.vote = null;
    log(seat == null ? '本局沒有選出警長。' : '⭐ ' + (seat + 1) + ' 號 ' + seatName(seat) + ' 當選警長。', dayLabel());
    saveGame(); render();
  }
  function confirmVote() {
    var v = G.dayData.vote;
    var election = G.phase === 'sheriff-election';
    if (sheriffCanVote() && v.sheriffMode && (v.sheriffPicks || []).length !== (v.sheriffMode === 'split' ? 2 : 1)) {
      toast('請完成警長投票，或選擇棄票。'); return;
    }
    var counts = voteTotals(v);
    var max = 0;
    Object.keys(counts).forEach(function (k) { if (counts[k] > max) max = counts[k]; });
    if (max === 0 && election) { finishSheriffElection(null); return; }
    if (max === 0) { toast('還沒有人得票，先點座位投票。'); return; }
    var top = [];
    Object.keys(counts).forEach(function (k) { if (counts[k] === max) top.push(parseInt(k, 10)); });
    if (top.length === 1) {
      if (election) finishSheriffElection(top[0]);
      else resolveExile(top[0]);
      return;
    }
    if (v.round === 1) {
      v.round = 2; v.tied = top; v.counts = {}; v.sheriffMode = null; v.sheriffPicks = [];
      if (election) v.stage = 'pk-speeches';
      log('投票平票（' + top.map(function (i) { return (i + 1) + ' 號'; }).join('、') + ' 各 ' + max + ' 票），PK 再投。', dayLabel());
      saveGame(); render(); return;
    }
    if (election) { finishSheriffElection(null); return; }
    log('PK 再投還是平票，今天沒有人出局。', dayLabel());
    G.dayData.exiled = null;
    G.dayData.noExileReason = '兩輪投票都平票，今天沒有人出局';
    G.phase = 'eulogy';
    saveGame(); render();
  }
  function resolveExile(seat) {
    var role = seatRole(seat);
    if (role === 'idiot' && !G.idiotSaved) {
      G.idiotSaved = true;
      log('白痴被投票放逐，翻牌免死，繼續留在場上。', dayLabel());
      G.dayData.exiled = null;
      G.dayData.noExileReason = '白痴翻牌免死，繼續留在場上';
      G.phase = 'eulogy';
      saveGame(); render(); return;
    }
    var boom = ((role === 'wolfking' || role === 'whitewolfking') && G.rules.wolfBoom) ||
      (role === 'mechwolf' && G.rules.doubleBoom);
    G.seats[seat].alive = false;
    log('🗳️ ' + (seat + 1) + ' 號 ' + seatName(seat) + '（' + ROLES[role].name + '）被投票放逐。', dayLabel());
    applyChains(dayLabel());
    G.dayData.exiled = seat;
    if (boom) {
      G.dayData.boomFor = seat;
      G.dayData.boomPick = null;
      G.phase = 'boom';
    } else {
      G.phase = 'eulogy';
    }
    saveGame(); render();
  }
  function boomHtml() {
    var seat = G.dayData.boomFor;
    var role = seatRole(seat);
    return '<div class="ww-status"><div class="ww-night">💥 自爆帶走</div>' +
      '<div class="ww-phase">' + (seat + 1) + ' 號 ' + esc(seatName(seat)) + '（' + esc(ROLES[role].name) + '）被放逐，可以自爆帶走一人</div></div>' +
      seatsHtml(true, G.dayData.boomPick != null ? [G.dayData.boomPick] : []).replace(/data-action="seat-pick"/g, 'data-action="boom-pick"') +
      '<div class="ww-actions">' +
      (G.dayData.boomPick != null ? '<button class="ww-btn danger" type="button" data-action="boom-confirm">確認自爆帶走他</button>' : '') +
      '<button class="ww-btn ghost" type="button" data-action="boom-skip">不自爆，直接遺言</button></div>';
  }
  function duelHtml() {
    return '<div class="ww-status"><div class="ww-night">⚔️ 騎士決鬥</div>' +
      '<div class="ww-phase">騎士選一個人決鬥：對方是狼人就出局，是好人騎士自己出局（一天一次）</div></div>' +
      seatsHtml(true, []).replace(/data-action="seat-pick"/g, 'data-action="duel-pick"') +
      '<div class="ww-actions"><button class="ww-btn ghost block" type="button" data-action="duel-cancel">取消決鬥</button></div>';
  }
  function resolveDuel(target) {
    var k = seatByRole('knight');
    G.dayData.duelUsed = true;
    if (ROLES[seatRole(target)].side === 'wolf') {
      G.seats[target].alive = false;
      log('⚔️ 騎士決鬥 ' + (target + 1) + ' 號 ' + seatName(target) + '：對方是狼人，出局！', dayLabel());
      applyChains(dayLabel());
    } else {
      G.seats[k].alive = false;
      log('⚔️ 騎士決鬥 ' + (target + 1) + ' 號 ' + seatName(target) + '：對方是好人，騎士自己出局。', dayLabel());
      applyChains(dayLabel());
    }
    G.phase = 'day';
    saveGame();
    var w = checkWin();
    if (w) { endGame(w); return; }
    render();
  }

  /* ================= 紀錄 / 說明 ================= */
  function logHtml() {
    var h = '<button class="ww-close-x" type="button" data-action="close-modal" aria-label="關閉">✕</button><h2>📜 對局紀錄</h2>';
    if (!G || !G.log.length) return h + '<p class="ww-sub">還沒有紀錄。開一局之後，每個夜晚和白天的事都會記在這裡。</p>';
    return h + '<div class="ww-log">' + G.log.map(function (e) {
      return '<div class="ww-log-item"><span class="ww-log-time">' + esc(e.label) + '</span>' + esc(e.text) + '</div>';
    }).join('') + '</div>';
  }
  function helpHtml() {
    return '<button class="ww-close-x" type="button" data-action="close-modal" aria-label="關閉">✕</button><h2>❓ 上帝怎麼主持</h2>' +
      '<p class="ww-sub">1．開新的一局，選一張板子（全部 12 人）。<br>' +
      '2．設定上帝代號、座位方式、玩家名字和規則。<br>' +
      '3．身分可以「首夜邊叫邊記」，也可以「開局先輸入」。<br>' +
      '4．夜晚照板子的順序一步一步走：每個角色睜眼時，上帝點座位記下他的選擇。<br>' +
      '5．天亮公布出局，獵人／狼王夜裡出局可以先開槍／自爆。<br>' +
      '6．首夜結束先選警長，再公布死訊。白天發言、放逐投票、遺言後進下一夜。<br>' +
      '7．勝負是屠邊制：狼人殺光全部神民或全部平民就狼人勝，好人殺光全部狼人就好人勝；同時達成算狼人勝。<br>' +
      '8．進行中的局會自動存在這台裝置，關掉再開可以繼續。</p>' +
      '<p class="ww-sub">注意：這是主持工具，不是玩家用的 App。所有身分都只有上帝看得到，不要把手機拿給玩家看。</p>';
  }

  /* ================= 事件分派 ================= */
  function onClick(e) {
    var t = e.target.closest('[data-action]');
    if (!t) return;
    var a = t.getAttribute('data-action');
    var id = t.getAttribute('data-id');
    if (a === 'backdrop') { if (e.target === t) closeModal(); return; }
    if (a === 'close-modal') { closeModal(); return; }
    switch (a) {
      case 'new-game':
        ui.screen = 'boards'; ui.cat = 'all'; ui.query = ''; render(); break;
      case 'continue-game': {
        var s = loadGame();
        if (!s) { toast('沒有進行中的局。'); break; }
        G = s; ui.screen = 'game'; render(); break;
      }
      case 'fav-board':
      case 'pick-board': {
        var b = BOARD_BY_ID[id];
        if (!b) break;
        G = newGame(id);
        boardRules(b).forEach(function (r) { G.rules[r.key] = r.def; });
        closeModal();
        ui.screen = 'setup'; render(); break;
      }
      case 'fav-toggle': {
        var i = ui.favs.indexOf(id);
        if (i >= 0) ui.favs.splice(i, 1); else ui.favs.push(id);
        saveFavs(ui.favs);
        if ($('boardGrid')) renderBoardGrid();
        if ($('modalRoot').innerHTML) {
          var bb = BOARD_BY_ID[id];
          if (bb) openModal(boardDetailHtml(bb));
        }
        toast(i >= 0 ? '已取消收藏。' : '已收藏。');
        break;
      }
      case 'board-detail': {
        var bd = BOARD_BY_ID[id];
        if (bd) openModal(boardDetailHtml(bd));
        break;
      }
      case 'cat': ui.cat = id; render(); break;
      case 'change-board': ui.screen = 'boards'; render(); break;
      case 'seat-mode': G.seatMode = id; render(); break;
      case 'role-mode': G.roleMode = id; render(); break;
      case 'quick-names':
        G.names = DEFAULT_NAMES.slice(); render(); toast('已填入預設名字。'); break;
      case 'draw-bottom': {
        var sels = Array.prototype.slice.call(document.querySelectorAll('[data-assign]'));
        var avail = sels.filter(function (x) { return x.value !== 'bottom'; });
        if (avail.length < 2) { toast('底牌已經抽過了。'); break; }
        shuffle(avail).slice(0, 2).forEach(function (x) { x.value = 'bottom'; x.disabled = true; });
        toast('已隨機抽出 2 張底牌。');
        break;
      }
      case 'start-game': {
        var gn = $('godName');
        if (gn && gn.value.trim()) G.godName = gn.value.trim();
        document.querySelectorAll('[data-name-idx]').forEach(function (inp) {
          var idx = parseInt(inp.getAttribute('data-name-idx'), 10);
          G.names[idx] = inp.value.trim() || ('玩家' + (idx + 1));
        });
        startGameFromSetup();
        break;
      }
      case 'live-bottom-done': {
        var deck = BOARD_BY_ID[G.boardId].comp.slice();
        var bottom = [$('ww-bottom-1').value, $('ww-bottom-2').value];
        for (var card = 0; card < bottom.length; card++) {
          var cardIndex = deck.indexOf(bottom[card]);
          if (cardIndex < 0 || bottom[card] === 'thief') { toast('請選兩張符合板子牌數的底牌。'); return; }
          deck.splice(cardIndex, 1);
        }
        G.bottomCards = bottom;
        beginLiveFirstNight(deck);
        saveGame(); render(); break;
      }
      case 'live-seats-done': recordNightSeats(G.steps[G.stepIndex]); break;
      case 'live-seats-edit': {
        var st = G.steps[G.stepIndex];
        if (st && st.registeredSeats) {
          st.registeredSeats.forEach(function (sv) { if (G.seats[sv]) { G.seats[sv].role = null; delete G.seats[sv].autoFolk; } });
          G.seats.forEach(function (seat) { if (seat.autoFolk) { seat.role = null; delete seat.autoFolk; } });
          st.rolesToRegister = (st.registeredRoles || []).slice();
          st.liveRegistered = false;
          saveGame(); render();
          toast('已回到記座位：改好後再按「確認座位」。');
        }
        break;
      }
      case 'assign-done': {
        var res = collectAssign(document);
        if (res.error) { toast(res.error); break; }
        for (var ai = 0; ai < 12; ai++) G.seats[ai].role = res.seatRoles[ai];
        G.bottomCards = res.bottom;
        G.phase = 'night'; G.night = 1; G.nightData = freshNightData();
        G.steps = buildNightSteps(); G.stepIndex = 0;
        log('身分都記好了，第一夜開始。', '第1夜');
        saveGame(); render();
        break;
      }
      case 'seat-pick': {
        var seat = parseInt(t.getAttribute('data-seat'), 10);
        var step = G.steps[G.stepIndex];
        if (!G.seats[seat] || !G.seats[seat].alive) break;
        if (step.kind === 'guard' && seat === G.lastGuarded) { toast('昨晚守過他了，今晚不能連守同一個人。'); break; }
        if (step.kind === 'cupid') {
          if (stepUI.picked === seat) stepUI.picked = null;
          else if (stepUI.picked2 === seat) stepUI.picked2 = null;
          else if (stepUI.picked == null) stepUI.picked = seat;
          else if (stepUI.picked2 == null) stepUI.picked2 = seat;
          else { toast('情侶已經選了兩位，點一下已選的人可以取消。'); break; }
        } else stepUI.picked = seat;
        render();
        break;
      }
      case 'step-confirm': completeStepConfirm(); break;
      case 'step-next': advanceStep(); break;
      case 'mech-mode': {
        var mode = id;
        G.nightData.mechMode = mode;
        log(mode === 'skill' ? '機械狼今晚使用學到的技能。' : '機械狼今晚刀人。');
        if (mode === 'skill') {
          var ins = { kind: 'mechSkill', role: 'mechwolf' };
          var pi = -1, hi = -1;
          for (var mi = G.stepIndex + 1; mi < G.steps.length; mi++) {
            if (G.steps[mi].kind === 'psychic') pi = mi;
            if (G.steps[mi].kind === 'confirm' && G.steps[mi].role === 'hunter') hi = mi;
          }
          if (pi >= 0) G.steps.splice(pi + 1, 0, ins);
          else if (hi >= 0) G.steps.splice(hi, 0, ins);
          else G.steps.push(ins);
        }
        advanceStep();
        break;
      }
      case 'bloodmoon-mode':
        G.nightData.bloodmoonKill = (id === 'on');
        log(id === 'on' ? '血月使者今晚親自動刀（守衛與女巫救不了）。' : '血月使者今晚不動刀，狼群一般刀人。');
        advanceStep();
        break;
      case 'thief-swap': {
        var ti = seatByRole('thief');
        if (id === '-1') log('盜賊不換牌，當平民。');
        else {
          var ni = parseInt(id, 10);
          var newRole = G.bottomCards[ni];
          G.seats[ti].role = newRole;
          G.bottomCards[ni] = 'thief';
          log('盜賊換成了「' + ROLES[newRole].name + '」。');
        }
        advanceStep();
        break;
      }
      case 'witch-save':
        G.nightData.witchSave = true;
        G.witchAntidote = false;
        log('女巫對 ' + (G.nightData.wolfKill + 1) + ' 號 ' + seatName(G.nightData.wolfKill) + ' 使用解藥（天亮結算）。');
        advanceStep();
        break;
      case 'witch-poison': stepUI.witchMode = 'poison'; render(); break;
      case 'witch-back': stepUI.witchMode = null; render(); break;
      case 'wolf-pass':
        G.nightData.wolfKill = null;
        log('狼人今晚空刀。');
        advanceStep();
        break;
      case 'dawn-pick': {
        var kind = t.getAttribute('data-kind');
        var ds = parseInt(t.getAttribute('data-seat'), 10);
        var q = G.nightData.dawnQueue.filter(function (x) { return x.kind === kind && !x.done; })[0];
        if (q) q.pick = ds;
        render();
        break;
      }
      case 'dawn-confirm': applyDawnExtra(t.getAttribute('data-kind'), (function () {
        var qq = G.nightData.dawnQueue.filter(function (x) { return x.kind === t.getAttribute('data-kind') && !x.done; })[0];
        return qq ? qq.pick : null;
      })()); break;
      case 'dawn-skip': applyDawnExtra(t.getAttribute('data-kind'), null); break;
      case 'to-day': {
        var w = checkWin();
        if (w) { endGame(w); break; }
        G.phase = 'day';
        G.dayData = { duelUsed: false, vote: null, exiled: null, noExileReason: '', boomFor: null, boomPick: null };
        saveGame(); render();
        break;
      }
      case 'duel-start': G.phase = 'duel'; render(); break;
      case 'duel-pick': resolveDuel(parseInt(t.getAttribute('data-seat'), 10)); break;
      case 'duel-cancel': G.phase = 'day'; render(); break;
      case 'to-vote':
        G.dayData.vote = { counts: {}, round: 1, tied: null };
        G.phase = 'vote'; saveGame(); render();
        break;
      case 'vote-pick': {
        var vs = parseInt(t.getAttribute('data-seat'), 10);
        var vc = G.dayData.vote.counts;
        vc[vs] = (vc[vs] || 0) + 1;
        saveGame(); render();
        break;
      }
      case 'election-signup':
      case 'election-withdraw': {
        var list = a === 'election-signup' ? G.dayData.vote.candidates : G.dayData.vote.withdrawn;
        var candidate = parseInt(t.getAttribute('data-seat'), 10);
        var position = list.indexOf(candidate);
        if (position < 0) list.push(candidate);
        else list.splice(position, 1);
        saveGame(); render(); break;
      }
      case 'election-speeches':
        G.dayData.vote.stage = 'speeches'; saveGame(); render(); break;
      case 'election-ballot': {
        var election = G.dayData.vote;
        if (election.withdrawn.length === election.candidates.length) { finishSheriffElection(null); break; }
        election.stage = 'ballot';
        election.voterIndex = 0;
        election.voters = electionSeats(election).filter(function (i) { return election.candidates.indexOf(i) < 0; });
        saveGame(); render(); break;
      }
      case 'election-cast':
      case 'election-abstain': {
        var electionVote = G.dayData.vote;
        if (electionVote.voterIndex >= electionVote.voters.length) break;
        if (a === 'election-cast') {
          var nominee = parseInt(t.getAttribute('data-seat'), 10);
          electionVote.counts[nominee] = (electionVote.counts[nominee] || 0) + 1;
        }
        electionVote.voterIndex++;
        saveGame(); render(); break;
      }
      case 'badge-pass':
      case 'badge-tear':
        G.sheriff = a === 'badge-pass' ? parseInt(t.getAttribute('data-seat'), 10) : null;
        log(G.sheriff == null ? '警徽已撕毀。' : '⭐ 警徽移交給 ' + (G.sheriff + 1) + ' 號 ' + seatName(G.sheriff) + '。', dayLabel());
        saveGame(); render(); break;
      case 'sheriff-skip': finishSheriffElection(null); break;
      case 'sheriff-single':
      case 'sheriff-split':
      case 'sheriff-abstain':
        G.dayData.vote.sheriffMode = a === 'sheriff-single' ? 'single' : a === 'sheriff-split' ? 'split' : null;
        G.dayData.vote.sheriffPicks = [];
        saveGame(); render(); break;
      case 'sheriff-pick': {
        var ballot = G.dayData.vote;
        var seat = parseInt(t.getAttribute('data-seat'), 10);
        var selected = ballot.sheriffPicks;
        var existing = selected.indexOf(seat);
        if (existing >= 0) selected.splice(existing, 1);
        else if (ballot.sheriffMode === 'single') ballot.sheriffPicks = [seat];
        else if (selected.length < 2) selected.push(seat);
        else { toast('請先取消其中一個分票座位。'); break; }
        saveGame(); render(); break;
      }
      case 'vote-clear':
        G.dayData.vote.counts = {};
        G.dayData.vote.sheriffMode = null;
        G.dayData.vote.sheriffPicks = [];
        saveGame(); render(); break;
      case 'vote-confirm': confirmVote(); break;
      case 'boom-pick': G.dayData.boomPick = parseInt(t.getAttribute('data-seat'), 10); render(); break;
      case 'boom-confirm': {
        var bp = G.dayData.boomPick;
        killSeatRaw(bp, '狼王自爆', dayLabel());
        applyChains(dayLabel());
        G.phase = 'eulogy';
        saveGame(); render();
        break;
      }
      case 'boom-skip': G.phase = 'eulogy'; saveGame(); render(); break;
      case 'to-night': {
        var wn = checkWin();
        if (wn) { endGame(wn); break; }
        G.night++;
        G.nightData = freshNightData();
        G.steps = buildNightSteps();
        G.stepIndex = 0;
        G.phase = 'night';
        G.dayData = null;
        log('天黑了，第 ' + G.night + ' 夜開始。', '第' + G.night + '夜');
        saveGame(); render();
        break;
      }
      case 'restart-board': {
        var rid = G.boardId;
        G = newGame(rid);
        boardRules(BOARD_BY_ID[rid]).forEach(function (r) { G.rules[r.key] = r.def; });
        ui.screen = 'setup'; render();
        break;
      }
      case 'go-home': G = null; ui.screen = 'home'; render(); break;
      default: break;
    }
  }
  function onInput(e) {
    var t = e.target;
    if (t.id === 'boardSearch') { ui.query = t.value; renderBoardGrid(); return; }
    if (t.id === 'godName' && G) { G.godName = t.value; return; }
    var ni = t.getAttribute && t.getAttribute('data-name-idx');
    if (ni != null && G) G.names[parseInt(ni, 10)] = t.value;
  }
  function onChange(e) {
    var t = e.target;
    var rk = t.getAttribute && t.getAttribute('data-rule');
    if (rk && G) G.rules[rk] = !!t.checked;
  }

  /* ================= 啟動 ================= */
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  $('logBtn').addEventListener('click', function () { openModal(logHtml()); });
  $('helpBtn').addEventListener('click', function () { openModal(helpHtml()); });
  function goHomeUI() { closeModal(); ui.screen = 'home'; render(); }
  $('homeBtn').addEventListener('click', goHomeUI);
  $('titleBtn').addEventListener('click', goHomeUI);
  render();
})();
