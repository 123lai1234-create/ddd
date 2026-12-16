"use strict";
/* =====================================================================
   MIRROR FEATURES — 本站鏡像專屬功能（上游 gagatim/confinement-escape-text 沒有）
   同步上游新版後，本檔不被覆蓋；只需在 index.html 補上本檔的 <script> 標籤
   （patch-game-html.py 會自動補）。各功能的掛鉤點與重套方式見 MIRROR_FEATURES.md。
   本檔載入順序：所有上游 js 之後、boot.js 之前。
   ===================================================================== */

/* ===== MIRROR FEATURE: 存檔遷移 — 鏡像版舊存檔（chv>=8）章節編號轉新編號 =====
   舊鏡像編號：15=鏡像第 16 章「最後一頁」、16=深淵、17~21=肥宅物語。
   新編號：15=深淵、16~20=肥宅物語、36=特別篇「最後一頁」（MIRROR_CH）。
   簽章鹽與上游相同，舊存檔可直接讀入。注意：SAVE 在 save.js 載入時就已讀好
   （let SAVE=loadSave()），所以本檔先就地修正手邊的 SAVE，趕在 boot.js 的
   validSave 之前；另外再包一層 migrate，照顧之後匯入的舊存檔代碼。 */
function mirrorRemapSave(s) {
  if (!s || !s.prog || !(s.chv >= 8)) return;
  const remap = c => c === 15 ? 36 : c === 16 ? 15 : (c >= 17 && c <= 21) ? c - 1 : c;
  if (s.prog.cleared > 15) s.prog.cleared = 15;
  if (s.prog.clears) {
    const nb = {};
    for (const k of Object.keys(s.prog.clears)) { const nk = remap(+k); nb[nk] = (nb[nk] || 0) + s.prog.clears[k]; }
    s.prog.clears = nb;
  }
  if (s.prog.dclears) {
    const nb = {};
    for (const k of Object.keys(s.prog.dclears)) {
      const nk = remap(+k), dst = nb[nk] || (nb[nk] = {});
      for (const dm of Object.keys(s.prog.dclears[k])) dst[dm] = (dst[dm] || 0) + s.prog.dclears[k][dm];
    }
    s.prog.dclears = nb;
  }
  if (s.run) s.run.ch = remap(s.run.ch);
  if (s.runCk) s.runCk.ch = remap(s.runCk.ch);
  s.chv = 7; // 轉換完成，回到上游編號
}
if (typeof SAVE !== "undefined" && SAVE) mirrorRemapSave(SAVE);
const _origMigrate = migrate;
migrate = function (s) {
  if (s && s.prog) {
    mirrorRemapSave(s);
    /* ===== MIRROR FEATURE: DAILY QUESTS / ENHANCE PITY 存檔欄位（舊存檔自動補）===== */
    if (!s.dailyq) s.dailyq = { d: "", run: 0, arena: 0, gacha: 0, claimed: {} };
    if (s.enhBonus == null) s.enhBonus = 0;
  }
  return _origMigrate(s);
};

/* ===== MIRROR FEATURE: CHAPTER 16 特別篇「最後一頁」 =====
   上游第三季把主線延伸到第 30 章（CHAPTERS 21~35），鏡像原創章節改放全表最後
   （特別篇，通關主線第 15 章後開放），劇情接續第 15 章《名冊》：
   晴寫下所有人的名字、老國王交棒。魔王沿用編輯者（editor）、小怪沿用抹除者
   （eraser）、同伴沿用阿燼與晴。強度借第 15 章（eq:14，CH_POW 2.05）。 */
// 第16章《名冊》：最後一頁（第 7 層殘頁之間、第 10 層墨水池、第 13 層提燈之間）
// 注意：魔王房名不用「最後一頁」，因為 ROOM_EV 已把「最後一頁」對應到第 14 章的晴劇情（qing2）；
// 魔王房改名「終章之間」對應 helipad，準備房「未寫完的桌子」對應 gene
const FLOORS_LAST = mkFloors("M", [1, 4, 5, 6, 5, 6, 5, 1, 6, 5, 1, 5, 4, 2]);
Object.assign(ROOM_NAME, {
  M101: "未寫完的走廊", M201: "藥房", M203: "配給站", M301: "武器庫", M303: "手術室", M401: "金庫", M404: "樂透房", M501: "水塔", M505: "控制室",
  M601: "手術室", M605: "樂透房", M701: "殘頁之間", M801: "酒窖", M803: "糧倉", M901: "控制室", M904: "大倉庫", M1001: "墨水池", M1101: "傳送室",
  M1104: "金庫", M1201: "手術室", M1203: "藥房", M1301: "提燈之間", M1303: "武器庫", M1401: "未寫完的桌子", M1402: "終章之間"
});
Object.assign(ROOM_EV, { 未寫完的走廊: "morgue", 殘頁之間: "shade", 墨水池: "shade", 提燈之間: "shade", 未寫完的桌子: "gene", 終章之間: "helipad" });
const MIRROR_CH = CHAPTERS.length;
if (MIRROR_CH !== 36) console.warn("[mirror] CHAPTERS 數量變了（預期特別篇在 36，實際 " + MIRROR_CH + "），存檔遷移的 remap 目標要同步檢查 mirrorRemapSave");
CHAPTERS.push({
  name: "最後一頁", sub: "M1 未寫完的走廊 → M14 終章之間", icon: "🪶", floors: FLOORS_LAST, minion: "eraser", boss: "editor", bossScale: 2.1, bossHp: n => 190 + n * 42, noSeats: true, mates: ["ashen", "qing"],
  mirror: true, eq: 14,
  veh: "升降梯", vehIcon: "🛗", bossLoc: "M14 · M1402 終章之間", bossRoom: "終章之間", prepLoc: "M14 · M1401 未寫完的桌子",
  startLoc: "M101 · 未寫完的走廊", startTitle: "🪶 還沒寫完",
  intro: it => ["升降梯又往下了一層。這一層沒有廣播，也沒有守衛，只有一條鋪著白紙的走廊——紙上寫滿了名字，又被一條一條劃掉。",
    "晴蹲下來，撿起一張紙。「……這些，都是被剪掉的人。」她輕聲說。「名冊寫到這裡，就沒有下一頁了。」",
    "走廊的盡頭有一扇門，門後傳來羽毛筆寫字的聲音，沙沙的，沒有停過。<b>「還沒寫完。」</b>有人在門後說，「……還沒寫完。」",
    `你們在紙堆裡摸到了 ${it}。`,
    "阿燼推開門。門後坐著一個戴著眼鏡的人，桌上堆著一疊又一疊的名冊。他沒有抬頭。「……你們來早了，」他說，「這一頁，我還沒剪完。」"],
  shade: ["墨水在地上自己流動，拼成一個被劃掉的名字，又慢慢暈開。", "有人在耳邊低語：「不要寫下來。寫下來，就會被帶走。」", "走廊的牆上貼滿了寫到一半的紙。每一張的結尾，都是空白。"],
  prep: "桌子上只有一支羽毛筆，和一小瓶墨水。老國王的聲音從很遠的地方傳來——他說，這是最後一瓶「記得」的墨水，寫下去，就不能改了。只夠用一次。",
  bossTitle: "🪶 終章之間", bossLines: ["編輯者終於抬起頭。他的眼睛後面，是一整座圖書館的影子。",
    "「名冊寫滿了，故事就結束了。」他把羽毛筆指向你們——<b style='color:var(--red)'>編輯者</b>。「你們不該，再往下寫。」"],
  story: ["編輯者原本也是參賽者。", "他是第一個從禁閉室逃出去的人——但他沒有離開。他留了下來，接下了這份工作：把每一季的故事，剪成「好看的樣子」。", "被剪掉的人，就變成了無名者。被剪掉的結局，就變成了空白的最後一頁。", "他不是壞人。他只是怕——怕故事沒有結局，怕所有人白白被記得。"],
  recap: ["升降梯又往下一層——名冊的最底層，編輯者的終章之間。", "編輯者正在把名字一個一個劃掉。他說：寫滿，就是結束。", "你們打倒了他。晴在最後一頁寫下了所有人的名字——最後一個，是老國王的。"],
  finale: "📖 <b>《名冊》第二部完。</b>……但升降梯的按鈕，又多了一顆。<br>💖 老國王出現在招募所了！",
  bossIntro: "「寫滿，就是結束。」", lose: "編輯者合上名冊。你們的名字，從紙上被輕輕劃掉。",
  fall: "編輯者手裡的羽毛筆掉在地上，墨水灑了一桌，像一場小小的雨。",
  escape: "晴翻開名冊，翻到最後一頁。那一頁是空白的——她深吸一口氣，寫下了第一個名字。然後是第二個、第三個……每寫一個，終章之間就亮起一盞燈。<br>最後一個名字，是老國王的。晴寫完，把筆放下。「……守夜的事，」老國王站在門口，第一次沒有穿著那件舊斗篷，「交給你們了。」<br>升降梯的門打開了。這一次，往上的燈全是亮著的。按鈕盤上，多了一顆以前沒有的按鈕，上面沒有編號，只有一個小小的、羽毛的圖案。<br>晴合上名冊。「……故事，還沒有結束。」"
});

/* ===== MIRROR FEATURE: CHAPTER 16 通關獎勵角色：老國王（通關特別篇後進入招募池；美術用 👑 emoji，不新增立繪）===== */
Object.assign(CARDS, {
  oldking: {
    name: "老國王", r: "SSR", story: true, gachaCh: 9999, emoji: "👑", hp: 40, atk: 5, def: 3, spd: 3,
    skill: {
      name: "守夜人的提燈", cd: 4, t: "none", kind: "buff", desc: "全體隊友防禦+3（3回合），並各恢復10%最大生命（至少3）。",
      use(B, u) { mates(B, u).forEach(m => { buff(B, m, "def", 3, 3); heal(B, m, Math.max(3, Math.round(m.maxHp * .1))); }); blog(B, `${nm(u)} 舉起提燈：「夜還長，別怕。」`); }
    },
    passive: { name: "守夜", desc: "每回合開始時，生命最低的隊友恢復5%最大生命（至少2）。" }
  }
});
// 老國王進招募池的條件：通關特別篇（gachaCh 設 9999 擋掉上游以 prog.cleared 判斷的路徑，改在這裡掛鉤）
const _origGachaPool = gachaPool;
gachaPool = function (r) {
  const p = _origGachaPool(r);
  if (r === "SSR" && typeof SAVE !== "undefined" && SAVE && SAVE.prog && (SAVE.prog.clears || {})[MIRROR_CH] > 0 && !p.includes("oldking")) p.push("oldking");
  return p;
};

/* ===== MIRROR FEATURE: CHAPTER 16 成就 ===== */
ACH.push({ g: "遠征", id: "ch16", n: "最後一頁", d: "通關特別篇「最後一頁」（老國王進入招募池）", v: s => (s.prog.clears && s.prog.clears[MIRROR_CH]) || 0, t: 1, r: { stone: 14 } });

/* ===== MIRROR FEATURE: DAILY QUESTS（每日任務）=====
   主頁每日登入獎勵下方顯示。每天 3 個任務（遠征／競技場／招募各 1 次），
   依日期重置（沿用 dateStr，與每日登入獎勵、合作討伐同一套日期邏輯）。
   每個任務獎勵 🪙150，三項全完成可再領 💎突破石×2。
   進度掛鉤：endRun（遠征結算）、startArena 的 onEnd 勝場、doPull（招募）。
   存檔欄位 SAVE.dailyq（migrate 補預設值；packSave 全量序列化，無白名單問題）。 */
const DAILYQ_DEFS = [
  { id: "run", icon: "🪜", name: "完成 1 次遠征" },
  { id: "arena", icon: "⚔️", name: "競技場勝利 1 次" },
  { id: "gacha", icon: "🎴", name: "招募 1 次" }];
const DAILYQ_GOLD = 150, DAILYQ_ALL_STONE = 2;
function dailyQ() {
  if (!SAVE.dailyq || SAVE.dailyq.d !== dateStr()) SAVE.dailyq = { d: dateStr(), run: 0, arena: 0, gacha: 0, claimed: {} };
  return SAVE.dailyq;
}
function dailyQuestProgress(id) {
  const q = dailyQ();
  if (q[id]) return;
  q[id] = 1;
  const def = DAILYQ_DEFS.find(d => d.id === id);
  toast(`📋 每日任務完成：${def ? def.name : id}，回主頁領取 🪙${DAILYQ_GOLD}！`);
}
function claimDailyQuest(id) {
  const q = dailyQ();
  if (!q[id] || q.claimed[id]) return;
  q.claimed[id] = 1; SAVE.gold += DAILYQ_GOLD; save(); SFX.sr();
  toast(`📋 每日任務獎勵：🪙${DAILYQ_GOLD}`); render();
}
function claimDailyQuestBonus() {
  const q = dailyQ();
  if (q.claimed.all || !(q.run && q.arena && q.gacha)) return;
  q.claimed.all = 1; SAVE.charms.stone += DAILYQ_ALL_STONE; save(); SFX.ssr();
  toast(`📋 每日任務全完成：💎突破石×${DAILYQ_ALL_STONE}`); render();
}
function dailyQuestPanel() {
  const q = dailyQ(), allDone = !!(q.run && q.arena && q.gacha);
  return `<div class="panel"><div class="row"><b style="margin-right:auto">📋 每日任務</b><span class="dim small">每天重置</span></div>
    ${DAILYQ_DEFS.map(d => `<div class="row" style="margin-top:6px"><span>${d.icon} ${d.name}</span>
      <span style="margin-left:auto">${q[d.id] ? `<span style="color:var(--green)">✅ 已完成</span>` : `<span class="dim">⭕ 未完成</span>`}
      ${q[d.id] && !q.claimed[d.id] ? `<button class="gold mini" style="margin-left:8px" onclick="claimDailyQuest('${d.id}')">領取 🪙${DAILYQ_GOLD}</button>` : q.claimed[d.id] ? `<span class="dim small" style="margin-left:8px">已領取</span>` : ""}</span></div>`).join("")}
    <div class="row" style="margin-top:6px"><span>🏆 三項全完成獎勵：💎突破石×${DAILYQ_ALL_STONE}</span>
      <span style="margin-left:auto">${q.claimed.all ? `<span class="dim small">已領取</span>` : allDone ? `<button class="gold mini" onclick="claimDailyQuestBonus()">領取</button>` : `<span class="dim small">${(q.run ? 1 : 0) + (q.arena ? 1 : 0) + (q.gacha ? 1 : 0)}／3</span>`}</span></div></div>`;
}

/* ===== MIRROR FEATURE: 3D VIEWER — 51 隻 Q 版娃娃 GLB（jsDelivr CDN）=====
   model-viewer 與 Draco 解碼器為本站自帶檔案（model-viewer.min.js、draco/）；
   模型本體走 jsDelivr CDN（github.com/123lai1234-create/ddd-models@v6），不放進部署。 */
const GLB3D = new Set(['arsonist', 'ashen', 'assassin', 'bartender', 'berserker', 'bodyguard', 'bomb', 'boss', 'butcher', 'chair', 'chef', 'chemist', 'climber', 'courier', 'detective', 'diver', 'exorcist', 'fatty', 'fatty2', 'gambler', 'geneFreak', 'gourmet', 'hacker', 'herbalist', 'hunter', 'janitor', 'leader', 'locker', 'lucky', 'medic', 'mediocre', 'merc', 'miner', 'paramedic', 'qing', 'quilt', 'runner', 'scavenger', 'sentinel', 'shade', 'sniper', 'sock', 'survivor', 'tamer', 'tin', 'torch', 'trucker', 'tycoon', 'vampire', 'veteran', 'witch']);
let MV_READY = null;
function mvLoad() {
  if (MV_READY) return MV_READY;
  self.ModelViewerElement = Object.assign(self.ModelViewerElement || {}, { dracoDecoderLocation: 'draco/' });
  MV_READY = import('./model-viewer.min.js').then(() => {
    const MV = customElements.get('model-viewer');
    if (MV && MV.setDRACODecoderLocation) MV.setDRACODecoderLocation('draco/');
  }).catch(e => { MV_READY = null; throw e; });
  return MV_READY;
}
function open3D(id) {
  const c = CARDS[id];
  openModal(`<h3 style="margin:0 0 8px">🎥 ${c.name} · 3D 檢視</h3>
  <div class="mvwrap"><div class="mvloading">載入 3D 模型中…</div></div>
  <div class="dim small" style="margin-top:8px">拖曳旋轉、滾輪／雙指縮放</div>
  <div class="row" style="margin-top:12px"><button onclick="showCard('${id}')">← 返回角色</button><button onclick="closeModal()" style="margin-left:auto">關閉</button></div>`);
  mvLoad().then(() => {
    const wrap = document.querySelector('.mvwrap');
    if (!wrap) return;
    wrap.innerHTML = `<model-viewer src="https://cdn.jsdelivr.net/gh/123lai1234-create/ddd-models@v6/models/${id}.glb" alt="${c.name} 3D" camera-controls camera-orbit="0deg 82deg 5.2m" camera-target="0m 1.0m 0m" field-of-view="30deg" exposure="0.85" shadow-intensity="0.7" interaction-prompt="none" ar-modes="none"></model-viewer>`;
    const mv = wrap.querySelector('model-viewer');
    mv.addEventListener('error', () => {
      if (document.querySelector('.mvwrap') === wrap) wrap.innerHTML = `<div class="mverr">3D 模型載入失敗，請檢查連線後再試一次。</div>`;
    });
  }).catch(() => {
    const el = document.querySelector('.mvloading');
    if (el) el.textContent = '3D 檢視器載入失敗，請檢查連線後再試一次。';
  });
}

/* ===== MIRROR FEATURE: DESIGN SHEETS ===== */
// 51 隻角色的三視圖設計稿（主視覺 + 正面／側面／背面），放在 images/views/<id>.webp。
// 6 隻 N 白卡（物件角色）另有新版 Format A 畫風卡面，放在 images/avatars-v2/<id>.webp。
const VIEWS = new Set(['arsonist', 'ashen', 'assassin', 'bartender', 'berserker', 'bodyguard', 'bomb', 'boss', 'butcher', 'chair', 'chef', 'chemist', 'climber', 'courier', 'detective', 'diver', 'exorcist', 'fatty', 'fatty2', 'gambler', 'geneFreak', 'gourmet', 'hacker', 'herbalist', 'hunter', 'janitor', 'leader', 'locker', 'lucky', 'medic', 'mediocre', 'merc', 'miner', 'paramedic', 'qing', 'quilt', 'runner', 'scavenger', 'sentinel', 'shade', 'sniper', 'sock', 'survivor', 'tamer', 'tin', 'torch', 'trucker', 'tycoon', 'vampire', 'veteran', 'witch']);
const AV2 = new Set(['chair', 'locker', 'quilt', 'sock', 'tin', 'torch']);
function openView(id) {
  const nm = (CARDS[id] && CARDS[id].name) || (JUNK[id] && JUNK[id].name) || id;
  openModal(`<h3 style="margin:0 0 8px">📐 ${nm} · 設計稿</h3>
  <img src="images/views/${id}.webp" alt="${nm} 三視圖設計稿" loading="lazy" decoding="async" style="width:100%;border-radius:10px;background:#0e1014;display:block">
  <div class="dim small" style="margin-top:8px">左：角色主視覺　右：正面／側面／背面（轉面 0° → 90° → 180°）</div>
  <div class="row" style="margin-top:12px"><button onclick="closeModal()">關閉</button><button onclick="location.href='/3d-gallery'">📚 51 隻一覽</button>${GLB3D.has(id) ? `<button class="pri" style="margin-left:auto" onclick="open3D('${id}')">🎥 3D 檢視</button>` : ""}</div>`);
}
function viewBtn(id) {
  return `<button onclick="openView('${id}')">📐 設計稿</button>`;
}
/* ===== END MIRROR FEATURE: DESIGN SHEETS ===== */
