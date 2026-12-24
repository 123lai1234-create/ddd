"use strict";
/* 《不說猜歌王》— 單人四模式（經典／生存／闖關／每日）＋排行榜 client。
   好友對戰在 battle.js（WebSocket → song-guess-api Worker）。
   題庫：./catalog.json（iTunes／Deezer 公開 30 秒試聽）。
   排行榜：/api/song-guess/*（Pages Functions，未登入自動降級）。 */

const $ = (id) => document.getElementById(id);
const ANSWER_MS = 20000; // 每題作答窗（毫秒），速度分 500–1000
const CLIP_BASE = 5; // 初始片段秒數
const CLIP_STEP = 4; // 每次「聽長一點」加的秒數
const EXT_MULT = [1, 0.6, 0.35]; // 延長次數 → 分數係數

/* ── 文字正規化（打字判定：繁簡視為相同、去標點空白、容錯字） ── */
const T2S = {};
{
  // 兩兩一組：繁→簡（只收歌名常見字，查不到就原字比對）
  const PAIRS =
    "愛爱國国們们這这還还過过來来時时點点長长聽听說说寫写讀读學学會会開开關关" +
    "門门車车馬马龍龙鳳凤飛飞風风雲云電电腦脑網网頁页圖图書书畫画聲声東东亞亚" +
    "歐欧義义氣气實实際际現现當当應应該该將将對对與与為为發发頭头髮发乾干淨净" +
    "讓让給给誰谁認认识麼么萬万兩两嚴严並并個个豐丰臨临專专業业叢丛丟丢喪丧" +
    "麽么麼么";
  for (let i = 0; i + 1 < PAIRS.length; i += 2) T2S[PAIRS[i]] = PAIRS[i + 1];
}

function normText(s) {
  const nfkc = String(s || "").normalize("NFKC").toLowerCase();
  let out = "";
  for (const ch of nfkc) out += T2S[ch] || ch;
  return out.replace(/[^a-z0-9\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, "");
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 99;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[m][n];
}

function typeAnswerOk(input, song) {
  const inp = normText(input);
  if (!inp) return false;
  const targets = [song.title, ...(song.aliases || [])].map(normText).filter(Boolean);
  for (const t of targets) {
    if (inp === t) return true;
    const d = lev(inp, t);
    if (t.length >= 7 && d <= 2) return true;
    if (t.length >= 4 && d <= 1) return true;
  }
  return false;
}

/* ── 工具 ─────────────────────────────────────────── */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffleSeeded(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function todayTW() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function speedBase(elapsedMs) {
  const t = Math.max(0, Math.min(elapsedMs, ANSWER_MS));
  return Math.round(500 + 500 * (1 - t / ANSWER_MS));
}
function showScreen(id) {
  for (const el of document.querySelectorAll(".sg-screen")) el.hidden = el.id !== id;
  window.scrollTo({ top: 0 });
}

/* ── 片段播放器（單人與對戰共用一個 <audio>） ─────── */
const Player = {
  audio: $("sgAudio"),
  song: null, allowed: CLIP_BASE, raf: 0, onEnd: null,
  load(song) {
    this.stop();
    this.song = song;
    this.audio.src = song.previewUrl;
    this.audio.load();
  },
  play() {
    if (!this.song) return;
    try { this.audio.currentTime = this.song.clipStart || 0; } catch { /* loadedmetadata 再補 */ }
    const p = this.audio.play();
    if (p) p.catch(() => {});
    this.watch();
  },
  watch() {
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.song) return;
      const end = (this.song.clipStart || 0) + this.allowed;
      if (!this.audio.paused && this.audio.currentTime >= end) {
        this.audio.pause();
        if (this.onEnd) this.onEnd();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  },
  progress() {
    if (!this.song || !this.allowed) return 0;
    const done = (this.audio.currentTime || 0) - (this.song.clipStart || 0);
    return Math.max(0, Math.min(1, done / this.allowed));
  },
  stop() {
    cancelAnimationFrame(this.raf);
    try { this.audio.pause(); } catch { /* noop */ }
  },
};
Player.audio.addEventListener("loadedmetadata", () => {
  if (Player.song && Player.audio.currentTime < (Player.song.clipStart || 0)) {
    try { Player.audio.currentTime = Player.song.clipStart || 0; } catch { /* noop */ }
  }
});

/* ── 題庫與首頁設定 ───────────────────────────────── */
let CATALOG = [];
const ALL_LANGS = ["華", "台", "粵", "英", "日", "韓"];
const settings = {
  mode: "classic",
  langs: new Set(ALL_LANGS),
  themes: new Set(),
  answer: "choice",
};
let ALL_THEMES = [];

function poolSongs() {
  return CATALOG.filter((s) =>
    settings.langs.has(s.lang) &&
    (settings.themes.size === 0 || (s.themes || []).some((t) => settings.themes.has(t))));
}

function buildChips() {
  const langBox = $("langChips");
  langBox.innerHTML = "";
  for (const lang of ALL_LANGS) {
    const n = CATALOG.filter((s) => s.lang === lang).length;
    if (!n) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sg-chip is-on";
    b.textContent = `${lang}語 ${n}`;
    b.dataset.lang = lang;
    b.addEventListener("click", () => {
      if (settings.langs.has(lang)) { settings.langs.delete(lang); b.classList.remove("is-on"); }
      else { settings.langs.add(lang); b.classList.add("is-on"); }
      refreshPoolNote();
    });
    langBox.appendChild(b);
  }
  const themeBox = $("themeChips");
  themeBox.innerHTML = "";
  for (const theme of ALL_THEMES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sg-chip";
    b.textContent = theme;
    b.dataset.theme = theme;
    b.addEventListener("click", () => {
      if (settings.themes.has(theme)) { settings.themes.delete(theme); b.classList.remove("is-on"); }
      else { settings.themes.add(theme); b.classList.add("is-on"); }
      refreshPoolNote();
    });
    themeBox.appendChild(b);
  }
  refreshPoolNote();
}
function refreshPoolNote() {
  const n = poolSongs().length;
  $("poolNote").textContent = CATALOG.length
    ? `題庫共 ${CATALOG.length} 首，目前範圍可出 ${n} 首。`
    : "題庫載入失敗，請重新整理。";
}

/* 干擾項：同歌手優先，其次同語言同年代，再同語言、最後全題庫 */
function pickOptions(song, pool) {
  const others = pool.filter((s) => s.id !== song.id);
  const decade = Math.floor((song.year || 2000) / 10);
  const sources = [
    shuffle(others.filter((s) => s.artist === song.artist)),
    shuffle(others.filter((s) => s.artist !== song.artist && s.lang === song.lang && Math.floor((s.year || 2000) / 10) === decade)),
    shuffle(others.filter((s) => s.lang === song.lang)),
    shuffle(others),
  ];
  const picks = [];
  for (const src of sources) {
    for (const s of src) {
      if (picks.length >= 3) break;
      if (!picks.some((p) => p.id === s.id)) picks.push(s);
    }
    if (picks.length >= 3) break;
  }
  return shuffle([song, ...picks]);
}

/* ── 單人遊戲引擎 ─────────────────────────────────── */
const G = {
  active: false, mode: "classic", level: 0, pool: [], queue: [], qi: 0,
  score: 0, combo: 0, bestCombo: 0, lives: 3, correct: 0, totalMs: 0,
  items: { half: 1, free: 1, swap: 1 }, results: [],
  cur: null, options: [], extUsed: 0, freeUsed: false, event: null,
  answered: false, playing: false, qStart: 0, raf: 0, passed: false,
};

function clipSeconds() {
  let base = CLIP_BASE;
  if (G.mode === "survival") base = Math.max(2, CLIP_BASE - 0.5 * Math.floor(G.correct / 5));
  if (G.mode === "levels") base = Math.max(2.5, CLIP_BASE - 0.3 * (G.level - 1));
  if (G.event === "blitz") base = Math.max(1.5, base / 2);
  return base;
}

function startSolo(mode, level = 0) {
  const isDaily = mode === "daily";
  let pool = isDaily ? CATALOG.slice() : poolSongs();
  if (pool.length < 4) pool = CATALOG.slice();
  if (pool.length < 4) { refreshPoolNote(); return; }
  G.mode = mode; G.level = level; G.pool = pool;
  if (isDaily) {
    const rng = mulberry32(hashStr("sg-daily-" + todayTW()));
    G.queue = shuffleSeeded(pool, rng).slice(0, 5);
  } else if (mode === "classic") {
    G.queue = shuffle(pool).slice(0, 10);
  } else if (mode === "survival") {
    G.queue = shuffle(pool);
  } else if (mode === "levels") {
    G.queue = shuffle(pool).slice(0, 5);
  }
  G.qi = 0; G.score = 0; G.combo = 0; G.bestCombo = 0;
  G.lives = 3; G.correct = 0; G.totalMs = 0; G.results = [];
  G.items = isDaily ? { half: 0, free: 0, swap: 0 } : { half: 1, free: 1, swap: 1 };
  G.active = true; G.passed = false;
  $("itemRow").style.display = isDaily ? "none" : "";
  $("hudLivesCell").hidden = mode !== "survival";
  $("hudQLabel").textContent = mode === "survival" ? "存活" : "題目";
  showScreen("scr-game");
  startQuestion();
}

function startQuestion() {
  if (G.qi >= G.queue.length) { finishGame(); return; }
  const song = G.queue[G.qi];
  G.cur = song;
  G.options = pickOptions(song, G.pool.length >= 4 ? G.pool : CATALOG);
  G.extUsed = 0; G.freeUsed = false;
  G.answered = false; G.playing = false; G.qStart = 0;
  G.event = null;
  if (G.mode !== "daily") {
    const r = Math.random();
    if (r < 0.10) G.event = "double";
    else if (r < 0.18) G.event = "blitz";
    else if (r < 0.26) G.event = "chest";
  }
  const banner = $("eventBanner");
  if (G.event) {
    banner.hidden = false;
    banner.className = "sg-event" + (G.event === "chest" ? " ev-chest" : G.event === "blitz" ? " ev-blitz" : "");
    banner.textContent = G.event === "double" ? "🔥 雙倍分數題！這題分數 ×2"
      : G.event === "blitz" ? "⚡ 極速題！片段減半，答對分數 ×1.5"
      : "🎁 寶箱題！答對隨機送一個道具";
  } else banner.hidden = true;

  Player.load(song);
  Player.allowed = clipSeconds();
  Player.onEnd = () => { $("discState").textContent = "↻ 再聽一次"; $("btnDisc").classList.remove("is-playing"); };
  $("discState").textContent = "點我播放";
  $("btnDisc").classList.remove("is-playing");
  $("clipFill").style.width = "0%";
  $("qTimer").textContent = "⏱ 20.0";
  $("qTimer").classList.remove("is-low");
  $("feedback").hidden = true;
  updateExtendBtn();
  renderItems();
  renderAnswerUI();
  updateHUD();
}

function updateHUD() {
  $("hudQ").textContent = G.mode === "survival"
    ? `${G.correct} 首` : `${Math.min(G.qi + 1, G.queue.length)} / ${G.queue.length}`;
  $("hudLives").textContent = "❤️".repeat(Math.max(0, G.lives)) || "💀";
  $("hudScore").textContent = G.score;
  $("hudCombo").textContent = G.combo >= 2 ? `🔥×${G.combo}` : "—";
}
function updateExtendBtn() {
  const b = $("btnExtend");
  if (G.extUsed >= 2) { b.disabled = true; $("extendInfo").textContent = "（已最長）"; }
  else { b.disabled = false; $("extendInfo").textContent = `（×${EXT_MULT[G.extUsed + 1]}）`; }
}
function renderItems() {
  $("cntHalf").textContent = G.items.half;
  $("cntFree").textContent = G.items.free;
  $("cntSwap").textContent = G.items.swap;
  $("itemHalf").disabled = G.items.half <= 0;
  $("itemFree").disabled = G.items.free <= 0;
  $("itemSwap").disabled = G.items.swap <= 0;
}

function renderAnswerUI() {
  const isType = settings.answer === "type";
  $("choiceBox").hidden = isType;
  $("typeBox").hidden = !isType;
  $("typeHint").hidden = true;
  if (isType) {
    $("typeInput").value = "";
    return;
  }
  const box = $("choiceBox");
  box.innerHTML = "";
  for (const opt of G.options) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sg-choice";
    b.dataset.songId = opt.id;
    b.innerHTML = "";
    b.append(document.createTextNode(opt.title));
    const sm = document.createElement("small");
    sm.textContent = `${opt.artist} · ${opt.year || ""}`;
    b.appendChild(sm);
    b.addEventListener("click", () => judgeAnswer(Number(opt.id) === Number(G.cur.id), b));
    box.appendChild(b);
  }
}

function startTick() {
  cancelAnimationFrame(G.raf);
  const tick = () => {
    if (!G.active || G.answered) return;
    $("clipFill").style.width = `${Math.round(Player.progress() * 100)}%`;
    $("btnDisc").classList.toggle("is-playing", !Player.audio.paused);
    if (G.playing) {
      const remain = ANSWER_MS - (performance.now() - G.qStart);
      $("qTimer").textContent = `⏱ ${Math.max(0, remain / 1000).toFixed(1)}`;
      $("qTimer").classList.toggle("is-low", remain < 5000);
      if (remain <= 0) { judgeAnswer(false, null, "timeout"); return; }
    }
    G.raf = requestAnimationFrame(tick);
  };
  G.raf = requestAnimationFrame(tick);
}

function onDisc() {
  if (!G.active || G.answered) return;
  Player.play();
  $("discState").textContent = "播放中…";
  if (!G.playing) {
    G.playing = true;
    G.qStart = performance.now();
    startTick();
  }
}

function doExtend(free) {
  if (!G.active || G.answered) return;
  if (free) {
    if (G.items.free <= 0 || G.freeUsed) return;
    G.items.free--; G.freeUsed = true;
    renderItems();
  } else {
    if (G.extUsed >= 2) return;
    G.extUsed++;
    updateExtendBtn();
  }
  Player.allowed += CLIP_STEP;
  $("discState").textContent = "已延長，再點唱片聽";
}

function useItem(kind) {
  if (!G.active || G.answered) return;
  if (kind === "free") { doExtend(true); return; }
  if (kind === "half") {
    if (G.items.half <= 0) return;
    G.items.half--; renderItems();
    if (settings.answer === "type") {
      const t = G.cur.title;
      const hint = $("typeHint");
      hint.hidden = false;
      hint.textContent = t.length <= 1
        ? `提示：歌名只有 1 個字，${G.cur.artist} 唱的。`
        : `提示：歌名共 ${t.length} 字，開頭是「${t[0]}」。`;
    } else {
      const wrong = shuffle([...$("choiceBox").querySelectorAll(".sg-choice")]
        .filter((b) => Number(b.dataset.songId) !== Number(G.cur.id) && !b.classList.contains("is-cut")));
      wrong.slice(0, 2).forEach((b) => b.classList.add("is-cut"));
    }
    return;
  }
  if (kind === "swap") {
    if (G.items.swap <= 0) return;
    const used = new Set(G.queue.map((s) => s.id));
    const cand = G.pool.filter((s) => !used.has(s.id));
    if (!cand.length) return;
    G.items.swap--;
    G.queue[G.qi] = cand[Math.floor(Math.random() * cand.length)];
    Player.stop();
    startQuestion();
  }
}

function judgeAnswer(ok, pickedBtn, via) {
  if (!G.active || G.answered) return;
  G.answered = true;
  cancelAnimationFrame(G.raf);
  Player.stop();
  $("btnDisc").classList.remove("is-playing");
  const elapsed = G.playing ? Math.min(performance.now() - G.qStart, ANSWER_MS) : ANSWER_MS;
  G.totalMs += Math.round(elapsed);
  let pts = 0;
  const notes = [];
  if (ok) {
    const mult = EXT_MULT[G.extUsed]
      * (settings.answer === "type" ? 1.6 : 1)
      * (G.event === "double" ? 2 : G.event === "blitz" ? 1.5 : 1);
    const comboBonus = G.combo >= 1 ? Math.min(G.combo, 3) * 100 : 0;
    pts = Math.round(speedBase(elapsed) * mult) + comboBonus;
    G.score += pts;
    G.combo++; G.bestCombo = Math.max(G.bestCombo, G.combo);
    G.correct++;
    if (comboBonus) notes.push(`連擊加成 +${comboBonus}`);
    if (G.event === "chest") {
      const kinds = ["half", "free", "swap"];
      const k = kinds[Math.floor(Math.random() * kinds.length)];
      G.items[k]++;
      notes.push("🎁 寶箱：道具 +1");
      renderItems();
    }
    if (G.mode === "survival" && G.correct % 10 === 0 && G.lives < 3) {
      G.lives++;
      notes.push("❤️ 答對 10 首，回復 1 條命");
    }
  } else {
    G.combo = 0;
    if (G.mode === "survival") { G.lives--; notes.push("💔 扣一條命"); }
  }
  G.results.push({ title: G.cur.title, artist: G.cur.artist, ok, pts });

  if (settings.answer === "choice") {
    for (const b of $("choiceBox").querySelectorAll(".sg-choice")) {
      b.disabled = true;
      if (Number(b.dataset.songId) === Number(G.cur.id)) b.classList.add("is-correct");
    }
    if (pickedBtn && !ok) pickedBtn.classList.add("is-wrong");
  }
  const fb = $("feedback");
  fb.hidden = false;
  $("fbTitle").className = "sg-fb-title " + (ok ? "ok" : "ng");
  $("fbTitle").textContent = ok ? `🎉 答對了！+${pts} 分`
    : via === "timeout" ? "⏰ 時間到！" : via === "giveup" ? "🏳️ 這題跳過" : "❌ 答錯了";
  $("fbBody").textContent =
    `正解：《${G.cur.title}》— ${G.cur.artist}${G.cur.year ? `（${G.cur.year}）` : ""}` +
    (notes.length ? `\n${notes.join("；")}` : "");
  const isLast = G.qi + 1 >= G.queue.length || (G.mode === "survival" && G.lives <= 0);
  $("btnNext").textContent = isLast ? "看結算 →" : "下一首 →";
  updateHUD();
}

function nextQuestion() {
  G.qi++;
  if (G.mode === "survival" && G.lives <= 0) { finishGame(); return; }
  startQuestion();
}

/* ── 闖關進度（localStorage） ─────────────────────── */
const LEVELS_KEY = "sg-levels-v1";
const LEVEL_TARGET = (lv) => 1500 + 300 * lv;
function loadLevels() {
  try { return JSON.parse(localStorage.getItem(LEVELS_KEY)) || { unlocked: 1, best: {} }; }
  catch { return { unlocked: 1, best: {} }; }
}
function saveLevels(p) { try { localStorage.setItem(LEVELS_KEY, JSON.stringify(p)); } catch { /* noop */ } }
function renderLevels() {
  const prog = loadLevels();
  const grid = $("levelGrid");
  grid.innerHTML = "";
  for (let lv = 1; lv <= 10; lv++) {
    const b = document.createElement("button");
    b.type = "button";
    const locked = lv > (prog.unlocked || 1);
    const done = (prog.best || {})[lv] != null && prog.best[lv] >= LEVEL_TARGET(lv);
    b.className = "sg-level" + (locked ? " is-locked" : done ? " is-done" : "");
    b.innerHTML = "";
    b.append(document.createTextNode(`第 ${lv} 關`));
    const sm = document.createElement("small");
    sm.textContent = locked ? "🔒 未解鎖"
      : prog.best && prog.best[lv] != null ? `最佳 ${prog.best[lv]}／目標 ${LEVEL_TARGET(lv)}`
      : `目標 ${LEVEL_TARGET(lv)}`;
    b.appendChild(sm);
    if (!locked) b.addEventListener("click", () => startSolo("levels", lv));
    grid.appendChild(b);
  }
  showScreen("scr-levels");
}

/* ── 結算 ─────────────────────────────────────────── */
async function finishGame() {
  G.active = false;
  Player.stop();
  const modeName = { classic: "經典單人", survival: "生存模式", levels: `闖關 · 第 ${G.level} 關`, daily: "每日挑戰" }[G.mode];
  $("resultTitle").textContent = `${modeName} · 結算`;
  $("resultScore").textContent = G.score;
  $("resultMeta").textContent =
    `答對 ${G.correct}／${G.results.length} 題 · 最高連擊 ${G.bestCombo} · 總耗時 ${(G.totalMs / 1000).toFixed(1)} 秒`;
  let note = "";
  $("shareText").hidden = true;
  $("btnCopyShare").hidden = true;
  $("btnResultBoard").hidden = G.mode !== "daily";

  if (G.mode === "levels") {
    const prog = loadLevels();
    const target = LEVEL_TARGET(G.level);
    G.passed = G.score >= target;
    prog.best = prog.best || {};
    if (G.score > (prog.best[G.level] || 0)) prog.best[G.level] = G.score;
    if (G.passed) prog.unlocked = Math.max(prog.unlocked || 1, Math.min(10, G.level + 1));
    saveLevels(prog);
    note = G.passed
      ? `🎉 過關！（目標 ${target} 分）${G.level < 10 ? `第 ${G.level + 1} 關已解鎖。` : "全關制霸！"}`
      : `差一點，目標 ${target} 分，再拚一次。`;
  }
  if (G.mode === "survival") {
    note = `你存活了 ${G.correct} 首歌${G.lives <= 0 ? "，命用完了" : ""}。`;
  }
  if (G.mode === "daily") {
    const day = todayTW();
    const key = `sg-daily-${day}`;
    let firstToday = true;
    try { firstToday = !localStorage.getItem(key); localStorage.setItem(key, String(G.score)); } catch { /* noop */ }
    const share = `🎵 不說猜歌王 每日挑戰 ${day}\n得分 ${G.score}｜答對 ${G.correct}/5｜最高連擊 ${G.bestCombo}\nhttps://donttalk.pages.dev/games/song-guess/`;
    const ta = $("shareText");
    ta.value = share; ta.hidden = false;
    $("btnCopyShare").hidden = false;
    if (firstToday) {
      note = "成績送出中…";
      $("resultNote").textContent = note;
      const res = await submitScore("daily", G.score, G.correct, G.totalMs);
      note = res === "ok" ? "✅ 今日成績已上排行榜（當日以第一次成績計）。"
        : res === "unauthorized" ? "登入站台後，成績才會上排行榜；這次成績已存在本機。"
        : "排行榜暫時連不上，這次成績已存在本機。";
    } else {
      note = "今天已挑戰過，排行榜以第一次成績計；這次就當練習。";
    }
  }
  $("resultNote").textContent = note;

  const list = $("resultList");
  list.innerHTML = "";
  G.results.forEach((r, i) => {
    const row = document.createElement("div");
    row.className = "sg-result-row";
    const left = document.createElement("span");
    left.textContent = `${i + 1}. 《${r.title}》— ${r.artist}`;
    const right = document.createElement("span");
    right.className = "r-score " + (r.ok ? "ok" : "ng");
    right.textContent = r.ok ? `+${r.pts}` : "✗";
    row.append(left, right);
    list.appendChild(row);
  });
  showScreen("scr-result");
}

/* ── 排行榜 client（/api/song-guess/*） ───────────── */
async function submitScore(scope, score, correct, totalMs) {
  try {
    const res = await fetch("/api/song-guess/score", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, score, correct, totalMs }),
    });
    if (res.status === 401) return "unauthorized";
    const data = await res.json().catch(() => null);
    return data && data.ok ? "ok" : "error";
  } catch { return "error"; }
}

let boardScope = "daily";
async function showBoard(scope) {
  boardScope = scope || boardScope;
  for (const b of $("boardSeg").querySelectorAll("button")) {
    b.classList.toggle("is-on", b.dataset.scope === boardScope);
  }
  showScreen("scr-board");
  $("boardNote").textContent = "載入中…";
  $("boardList").innerHTML = "";
  $("boardMe").textContent = "";
  let data = null;
  try {
    const res = await fetch(`/api/song-guess/leaderboard?scope=${boardScope}`);
    if (res.status === 401) {
      $("boardNote").textContent = "登入站台後才能看排行榜（排行榜只記錄會員成績）。";
      return;
    }
    data = await res.json();
  } catch { /* fallthrough */ }
  if (!data || !data.ok) {
    $("boardNote").textContent = "排行榜暫時連不上，請稍後再試。";
    return;
  }
  const label = boardScope === "daily" ? `每日挑戰 · ${data.day || todayTW()}` : `今日對戰 · ${data.day || todayTW()}`;
  $("boardNote").textContent = data.top.length ? label : `${label}：還沒有成績，來當第一名。`;
  const list = $("boardList");
  data.top.forEach((row, i) => {
    const li = document.createElement("li");
    if (row.isMe) li.className = "is-me";
    const rk = document.createElement("span"); rk.className = "rk"; rk.textContent = i + 1;
    const nm = document.createElement("span"); nm.className = "nm"; nm.textContent = row.name || "（未命名）";
    const sc = document.createElement("span"); sc.className = "sc"; sc.textContent = row.score;
    li.append(rk, nm, sc);
    list.appendChild(li);
  });
  $("boardMe").textContent = data.me
    ? `我的名次：第 ${data.me.rank} 名（${data.me.score} 分）`
    : "我還沒有上榜成績，先去玩一局吧。";
}

/* ── 初始化與事件綁定 ─────────────────────────────── */
function bindUI() {
  for (const b of $("modeGrid").querySelectorAll(".sg-mode")) {
    b.addEventListener("click", () => {
      settings.mode = b.dataset.mode;
      for (const x of $("modeGrid").querySelectorAll(".sg-mode")) x.classList.toggle("is-on", x === b);
      const isBattle = settings.mode === "battle";
      $("scopePanel").style.opacity = isBattle ? ".55" : "";
      $("answerPanel").style.opacity = isBattle ? ".55" : "";
    });
  }
  for (const b of $("answerSeg").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      settings.answer = b.dataset.answer;
      for (const x of $("answerSeg").querySelectorAll("button")) x.classList.toggle("is-on", x === b);
    });
  }
  $("btnStart").addEventListener("click", () => {
    if (settings.mode === "battle") { showScreen("scr-lobby"); return; }
    if (settings.mode === "levels") { renderLevels(); return; }
    startSolo(settings.mode);
  });
  $("btnShowBoard").addEventListener("click", () => showBoard("daily"));
  $("btnResultBoard").addEventListener("click", () => showBoard("daily"));
  for (const b of document.querySelectorAll("[data-goto]")) {
    b.addEventListener("click", () => { Player.stop(); G.active = false; showScreen("scr-" + b.dataset.goto); });
  }
  $("btnDisc").addEventListener("click", onDisc);
  $("btnReplay").addEventListener("click", () => { if (G.active && !G.answered) onDisc(); });
  $("btnExtend").addEventListener("click", () => doExtend(false));
  $("itemHalf").addEventListener("click", () => useItem("half"));
  $("itemFree").addEventListener("click", () => useItem("free"));
  $("itemSwap").addEventListener("click", () => useItem("swap"));
  $("btnTypeSubmit").addEventListener("click", () => {
    if (!G.active || G.answered) return;
    const v = $("typeInput").value;
    if (!v.trim()) return;
    judgeAnswer(typeAnswerOk(v, G.cur), null);
  });
  $("typeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("btnTypeSubmit").click(); });
  $("btnTypeGiveUp").addEventListener("click", () => judgeAnswer(false, null, "giveup"));
  $("btnNext").addEventListener("click", nextQuestion);
  $("btnQuit").addEventListener("click", () => {
    G.active = false; Player.stop(); showScreen("scr-home");
  });
  $("btnAgain").addEventListener("click", () => {
    if (G.mode === "levels") { renderLevels(); return; }
    startSolo(G.mode, G.level);
  });
  $("btnCopyShare").addEventListener("click", async () => {
    const ta = $("shareText");
    ta.select();
    try { await navigator.clipboard.writeText(ta.value); $("btnCopyShare").textContent = "✅ 已複製"; }
    catch { document.execCommand("copy"); $("btnCopyShare").textContent = "✅ 已複製"; }
    setTimeout(() => { $("btnCopyShare").textContent = "📋 複製成績文字"; }, 1600);
  });
  for (const b of $("boardSeg").querySelectorAll("button")) {
    b.addEventListener("click", () => showBoard(b.dataset.scope));
  }
}

async function init() {
  bindUI();
  try {
    const res = await fetch("./catalog.json");
    const data = await res.json();
    CATALOG = data.songs || [];
    const themeSet = new Set();
    for (const s of CATALOG) for (const t of s.themes || []) themeSet.add(t);
    ALL_THEMES = [...themeSet];
    buildChips();
  } catch {
    $("poolNote").textContent = "題庫載入失敗，請重新整理。";
  }
}
init();
