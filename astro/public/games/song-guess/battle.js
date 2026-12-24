"use strict";
/* 《不說猜歌王》好友對戰 client — 後端 song-guess-api Worker（WebSocket）。
   協定：POST /api/rooms 建房、POST /api/rooms/:code/join 加入、
   WS /api/rooms/:code/ws?pid= 連線；訊息格式見 workers/song-guess-api。 */

const BATTLE_API = "https://song-guess-api.jtlai0921.workers.dev";
const BATTLE_WS = "wss://song-guess-api.jtlai0921.workers.dev";

const B = {
  ws: null, code: "", pid: "", isHost: false,
  mode: "online", count: 10, hostPlays: true,
  players: [], myScore: 0, answered: false, total: 0,
  scoreSubmitted: false, hostPid: "",
};

function myName(inputId) {
  const v = $(inputId).value.trim();
  if (v) { try { localStorage.setItem("sg-name", v); } catch { /* noop */ } return v; }
  try { return localStorage.getItem("sg-name") || ""; } catch { return ""; }
}
function fillSavedName() {
  try {
    const n = localStorage.getItem("sg-name") || "";
    if (n) { $("hostName").value = n; $("joinName").value = n; }
  } catch { /* noop */ }
}
function lobbyMsg(t) { $("lobbyMsg").textContent = t || ""; }

async function battleCreate() {
  const name = myName("hostName");
  if (!name) { lobbyMsg("先填你的名字再建房。"); return; }
  lobbyMsg("建立房間中…");
  try {
    const res = await fetch(`${BATTLE_API}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mode: B.mode, count: B.count, hostPlays: $("hostPlays").checked }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "建立失敗");
    B.code = data.code; B.pid = data.playerId; B.isHost = true;
    B.hostPlays = $("hostPlays").checked; B.scoreSubmitted = false;
    connectWS();
    showScreen("scr-room");
    $("roomCode").textContent = B.code;
    $("roomMsg").textContent = "把房號給朋友，等大家進來後按開始。";
  } catch (e) {
    lobbyMsg(`建立失敗：${e.message}（對戰後端可能尚未部署）`);
  }
}

async function battleJoin() {
  const code = $("joinCode").value.trim();
  const name = myName("joinName");
  if (!/^\d{4}$/.test(code)) { lobbyMsg("房號是 4 位數字。"); return; }
  if (!name) { lobbyMsg("先填你的名字再加入。"); return; }
  lobbyMsg("加入中…");
  try {
    const res = await fetch(`${BATTLE_API}/api/rooms/${code}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "加入失敗");
    B.code = code; B.pid = data.playerId; B.isHost = false;
    B.mode = data.room.mode; B.count = data.room.count; B.hostPlays = data.room.hostPlays;
    B.scoreSubmitted = false;
    connectWS();
    showScreen("scr-room");
    $("roomCode").textContent = code;
    $("roomMsg").textContent = "等房主開始…";
  } catch (e) {
    lobbyMsg(`加入失敗：${e.message}`);
  }
}

function connectWS() {
  closeWS();
  const ws = new WebSocket(`${BATTLE_WS}/api/rooms/${B.code}/ws?pid=${encodeURIComponent(B.pid)}`);
  B.ws = ws;
  ws.addEventListener("message", (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    onBattleMsg(msg);
  });
  ws.addEventListener("close", () => {
    if (B.ws === ws) {
      B.ws = null;
      const note = $("roomMsg");
      if (note && !$("scr-room").hidden) note.textContent = "連線中斷，請離開房間重進。";
      const bn = $("bNextNote");
      if (bn && !$("scr-battle").hidden) bn.textContent = "連線中斷，請離開對戰重進。";
    }
  });
  ws.addEventListener("error", () => { /* close 會接著觸發 */ });
}
function closeWS() {
  if (B.ws) { try { B.ws.close(); } catch { /* noop */ } B.ws = null; }
}
function wsSend(obj) {
  if (B.ws && B.ws.readyState === WebSocket.OPEN) B.ws.send(JSON.stringify(obj));
}

function renderRoomPlayers() {
  const ul = $("roomPlayers");
  ul.innerHTML = "";
  for (const p of B.players) {
    const li = document.createElement("li");
    const nm = document.createElement("span");
    nm.textContent = p.name + (p.pid === B.pid ? "（我）" : "") + (p.connected === false ? "（離線）" : "");
    li.appendChild(nm);
    if (p.host) {
      const tag = document.createElement("span");
      tag.className = "host-tag";
      tag.textContent = "房主";
      li.appendChild(tag);
    }
    ul.appendChild(li);
  }
  $("roomInfo").textContent =
    `${B.mode === "host" ? "主持模式（房主畫面放歌）" : "線上對戰（各自聽歌）"} · ${B.count} 題 · 玩家 ${B.players.length} 人`;
  $("btnBattleStart").hidden = !(B.isHost && B.players.length >= 1);
}

function renderStandings(list, ol) {
  ol.innerHTML = "";
  list.forEach((p, i) => {
    const li = document.createElement("li");
    if (p.pid === B.pid) li.className = "is-me";
    const rk = document.createElement("span"); rk.className = "rk"; rk.textContent = i + 1;
    const nm = document.createElement("span"); nm.className = "nm";
    nm.textContent = p.name + (p.pid === B.pid ? "（我）" : "");
    const sc = document.createElement("span"); sc.className = "sc"; sc.textContent = p.score;
    li.append(rk, nm, sc);
    ol.appendChild(li);
  });
  const meIdx = list.findIndex((p) => p.pid === B.pid);
  if (meIdx >= 0) {
    B.myScore = list[meIdx].score;
    $("bHudScore").textContent = B.myScore;
    $("bHudRank").textContent = `第 ${meIdx + 1} 名`;
  }
}

function hostStartBattle() {
  let pool = poolSongs();
  if (pool.length < B.count) pool = CATALOG.slice();
  if (pool.length < 4) { $("roomMsg").textContent = "題庫不足，無法開始。"; return; }
  const songs = shuffle(pool).slice(0, B.count);
  const questions = songs.map((song) => {
    const options = pickOptions(song, pool.length >= 4 ? pool : CATALOG)
      .map((o) => ({ id: o.id, title: o.title, artist: o.artist }));
    return { previewUrl: song.previewUrl, clipStart: song.clipStart || 0, options, answerId: song.id };
  });
  wsSend({ t: "start", questions });
  $("roomMsg").textContent = "開始中…";
}

function onBattleQuestion(msg) {
  B.total = msg.total;
  B.answered = false;
  showScreen("scr-battle");
  $("bHudQ").textContent = `${msg.q + 1} / ${msg.total}`;
  $("bFeedback").hidden = true;
  $("bWait").hidden = true;
  const box = $("bChoiceBox");
  box.innerHTML = "";
  for (const opt of msg.options) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sg-choice";
    b.dataset.songId = opt.id;
    b.append(document.createTextNode(opt.title));
    const sm = document.createElement("small");
    sm.textContent = opt.artist || "";
    b.appendChild(sm);
    b.addEventListener("click", () => {
      if (B.answered) return;
      B.answered = true;
      Player.stop();
      wsSend({ t: "answer", choiceId: opt.id });
      for (const x of box.querySelectorAll(".sg-choice")) x.disabled = true;
      b.style.outline = "3px solid var(--gold)"; // 標出自己選的，reveal 再公布正解
      $("bWait").hidden = false;
    });
    box.appendChild(b);
  }
  const canListen = !!msg.previewUrl;
  $("btnDiscB").style.display = canListen ? "" : "none";
  $("bStageNote").textContent = canListen
    ? (B.mode === "host" ? "主持模式：這台裝置負責放歌" : "點唱片聽片段，聽完點答案")
    : "主持模式：看房主的畫面聽歌，在這裡作答";
  if (canListen) {
    Player.load({ previewUrl: msg.previewUrl, clipStart: msg.clipStart || 0 });
    Player.allowed = 30;
    Player.onEnd = () => { $("discStateB").textContent = "↻ 再聽一次"; };
    $("discStateB").textContent = "點我播放";
  } else {
    Player.stop();
  }
}

function onBattleReveal(msg) {
  B.answered = true;
  Player.stop();
  for (const b of $("bChoiceBox").querySelectorAll(".sg-choice")) {
    b.disabled = true;
    b.style.outline = "";
    if (Number(b.dataset.songId) === Number(msg.answerId)) b.classList.add("is-correct");
  }
  const gained = (msg.gained || {})[B.pid] || 0;
  const mine = msg.results && msg.results[B.pid];
  $("bFeedback").hidden = false;
  $("bWait").hidden = true;
  $("bFbTitle").className = "sg-fb-title " + (mine && mine.ok ? "ok" : "ng");
  $("bFbTitle").textContent = mine
    ? (mine.ok ? `🎉 答對！+${gained} 分${msg.fastestPid === B.pid ? "（⚡ 最快答對 +200）" : ""}` : "❌ 答錯了")
    : "本題結束";
  $("bFbBody").textContent = `正解：《${msg.title}》— ${msg.artist}`;
  $("btnBattleNext").hidden = !B.isHost;
  $("bNextNote").textContent = B.isHost ? "" : "等房主按下一首（未按會自動繼續）";
  renderStandings(msg.standings || [], $("bStandings"));
}

async function onBattlePodium(msg) {
  Player.stop();
  renderStandings(msg.standings || [], $("podiumList"));
  const meIdx = (msg.standings || []).findIndex((p) => p.pid === B.pid);
  $("podiumNote").textContent = meIdx >= 0
    ? `你第 ${meIdx + 1} 名，${B.myScore} 分。`
    : "";
  showScreen("scr-podium");
  if (!B.scoreSubmitted && B.myScore > 0) {
    B.scoreSubmitted = true;
    const correct = (msg.standings || []).find((p) => p.pid === B.pid)?.correct || 0;
    await submitScore("battle", B.myScore, correct, 0);
  }
}

function onBattleMsg(msg) {
  switch (msg.t) {
    case "room":
      B.players = msg.players || [];
      B.hostPid = msg.hostPid || "";
      if (msg.mode) B.mode = msg.mode;
      if (msg.count) B.count = msg.count;
      if (!$("scr-room").hidden) renderRoomPlayers();
      break;
    case "question": onBattleQuestion(msg); break;
    case "reveal": onBattleReveal(msg); break;
    case "podium": onBattlePodium(msg); break;
    case "error":
      if (!$("scr-room").hidden) $("roomMsg").textContent = `⚠️ ${msg.msg}`;
      else if (!$("scr-lobby").hidden) lobbyMsg(`⚠️ ${msg.msg}`);
      else $("bNextNote").textContent = `⚠️ ${msg.msg}`;
      break;
  }
}

function leaveBattle() {
  closeWS();
  Player.stop();
  B.code = ""; B.pid = ""; B.isHost = false; B.players = [];
}

function bindBattleUI() {
  fillSavedName();
  for (const b of $("battleModeSeg").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      B.mode = b.dataset.bmode;
      for (const x of $("battleModeSeg").querySelectorAll("button")) x.classList.toggle("is-on", x === b);
    });
  }
  for (const b of $("battleCountSeg").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      B.count = Number(b.dataset.bcount) || 10;
      for (const x of $("battleCountSeg").querySelectorAll("button")) x.classList.toggle("is-on", x === b);
    });
  }
  $("btnCreateRoom").addEventListener("click", battleCreate);
  $("btnJoinRoom").addEventListener("click", battleJoin);
  $("btnBattleStart").addEventListener("click", hostStartBattle);
  $("btnBattleNext").addEventListener("click", () => wsSend({ t: "next" }));
  $("btnDiscB").addEventListener("click", () => { Player.play(); $("discStateB").textContent = "播放中…"; });
  $("btnLeaveRoom").addEventListener("click", () => { leaveBattle(); showScreen("scr-lobby"); });
  $("btnLeaveBattle").addEventListener("click", () => { leaveBattle(); showScreen("scr-home"); });
  $("btnPodiumBoard").addEventListener("click", () => showBoard("battle"));
}
bindBattleUI();
