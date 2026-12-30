/* 《不說配音夜》client — 後端 dub-night-api Worker（WebSocket）。
 * 流程：建房/入房 → 大廳 → 每回合 watch（靜音看片）→ record
 * （MediaRecorder 錄配音、低碼率 opus base64 上傳）→ play
 * （原片靜音＋玩家配音輪播）→ vote → tally，3 回合後 podium。
 * 階段與計分由伺服器權威推進，這裡只負責呈現與採音。 */
"use strict";

const API = "https://dub-night-api.jtlai0921.workers.dev";
const WS_BASE = "wss://dub-night-api.jtlai0921.workers.dev";
const MAX_REC_MS = 12000;

const $ = (id) => document.getElementById(id);
const screens = ["home", "lobby", "stage", "podium"];
function show(name) {
  for (const s of screens) $("screen-" + s).classList.toggle("hidden", s !== name);
}
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 3200);
}

let ws = null;
let myPid = null;
let myCode = null;
let isHost = false;
let playersByPid = {};
let curPhase = "";
let curClip = null;
let phaseTimer = null;
let playTimers = [];
let playAudio = null;

/* ── 入口 ─────────────────────────────────────────── */
$("inName").value = localStorage.getItem("dubnight-name") || "";
function myName() {
  const n = $("inName").value.trim().slice(0, 12);
  if (n) localStorage.setItem("dubnight-name", n);
  return n;
}
async function postJson(path, body) {
  const res = await fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || "連線失敗，請再試一次");
  return data;
}
$("btnCreate").addEventListener("click", async () => {
  const name = myName();
  if (!name) return toast("先填你的名字");
  try {
    const data = await postJson("/api/rooms", { name });
    myCode = data.code; myPid = data.playerId; isHost = true;
    enterLobby();
    connectWs();
  } catch (e) { toast(e.message); }
});
$("btnJoin").addEventListener("click", async () => {
  const name = myName();
  const code = $("inCode").value.trim();
  if (!name) return toast("先填你的名字");
  if (!/^\d{4}$/.test(code)) return toast("房號是 4 位數字");
  try {
    const data = await postJson(`/api/rooms/${code}/join`, { name });
    myCode = code; myPid = data.playerId; isHost = false;
    enterLobby();
    connectWs();
  } catch (e) { toast(e.message); }
});
function enterLobby() {
  $("lobbyCode").textContent = myCode;
  show("lobby");
}
$("btnStart").addEventListener("click", () => {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "start" }));
});
$("btnAgain").addEventListener("click", () => location.reload());

/* ── WebSocket ────────────────────────────────────── */
function connectWs() {
  ws = new WebSocket(`${WS_BASE}/api/rooms/${myCode}/ws?pid=${myPid}`);
  ws.addEventListener("message", (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.t === "room") onRoom(msg);
    else if (msg.t === "phase") onPhase(msg);
    else if (msg.t === "tally") onTally(msg);
    else if (msg.t === "podium") onPodium(msg);
    else if (msg.t === "error") toast(msg.msg || "發生錯誤");
  });
  ws.addEventListener("close", () => {
    if (curPhase && curPhase !== "podium") {
      toast("連線中斷，嘗試重連…");
      setTimeout(() => { try { connectWs(); } catch { /* noop */ } }, 2000);
    }
  });
}

function playerLi(p, extra) {
  const li = document.createElement("li");
  const left = document.createElement("span");
  left.textContent = p.name + (p.pid === myPid ? "（你）" : "");
  if (!p.connected) left.className = "off";
  li.appendChild(left);
  if (p.host) {
    const tag = document.createElement("span");
    tag.className = "tag"; tag.textContent = "房主";
    li.appendChild(tag);
  } else if (extra) {
    const s = document.createElement("span");
    s.textContent = extra;
    li.appendChild(s);
  }
  return li;
}

function onRoom(msg) {
  playersByPid = {};
  for (const p of msg.players) playersByPid[p.pid] = p;
  const lobby = $("lobbyPlayers");
  lobby.innerHTML = "";
  for (const p of msg.players) lobby.appendChild(playerLi(p));
  const strip = $("stagePlayers");
  strip.innerHTML = "";
  for (const p of msg.players) strip.appendChild(playerLi(p, `${p.score} 分`));
  const canStart = isHost && msg.state === "lobby" && msg.players.length >= 2;
  $("btnStart").classList.toggle("hidden", !canStart);
  $("lobbyWait").textContent = isHost
    ? (msg.players.length >= 2 ? "人到齊了，隨時可以開始。" : "等朋友進來，至少要 2 人。")
    : "等房主開始…";
  if (msg.state === "playing") show("stage");
}

/* ── 階段 ─────────────────────────────────────────── */
const PHASE_TEXT = {
  watch: "看片中", record: "錄音時間", play: "輪流播放",
  vote: "投票時間", tally: "本回合結果",
};
function startTimer(endsAt) {
  clearInterval(phaseTimer);
  const total = Math.max(1, endsAt - Date.now());
  const fill = $("timerFill");
  phaseTimer = setInterval(() => {
    const left = Math.max(0, endsAt - Date.now());
    fill.style.width = (100 * left / total).toFixed(1) + "%";
    if (left <= 0) clearInterval(phaseTimer);
  }, 200);
}
function clearPlay() {
  for (const t of playTimers) clearTimeout(t);
  playTimers = [];
  if (playAudio) { try { playAudio.pause(); } catch { /* noop */ } playAudio = null; }
  $("nowPlaying").classList.add("hidden");
}
function setPanel(name) {
  for (const p of ["watch", "record", "play", "vote", "tally"]) {
    $("panel-" + p).classList.toggle("hidden", p !== name);
  }
}
function setClip(clip) {
  if (!clip) return;
  curClip = clip;
  const v = $("clipVideo");
  if (!v.src || !v.src.endsWith(clip.url)) {
    v.src = clip.url;
  }
  $("clipTitle").textContent = clip.title;
  $("clipHint").textContent = clip.hint;
  v.muted = true;
  v.loop = true;
  v.play().catch(() => { /* 使用者手勢前可能被擋，進階段後再試 */ });
}

function onPhase(msg) {
  show("stage");
  curPhase = msg.phase;
  $("roundLabel").textContent = `第 ${msg.round} / ${msg.totalRounds} 回合`;
  $("phaseLabel").textContent = PHASE_TEXT[msg.phase] || msg.phase;
  startTimer(msg.endsAt);
  setClip(msg.clip);

  if (msg.phase === "watch") {
    clearPlay();
    setPanel("watch");
  } else if (msg.phase === "record") {
    clearPlay();
    setPanel("record");
    resetRecorderUI();
    $("recStatus").textContent = "";
  } else if (msg.phase === "play") {
    setPanel("play");
    startPlayback(msg);
  } else if (msg.phase === "vote") {
    clearPlay();
    setPanel("vote");
    renderVote(msg);
  } else if (msg.phase === "tally") {
    clearPlay();
    setPanel("tally");
  }
  if (msg.phase === "record" && msg.submittedCount) {
    $("recStatus").textContent = `已交 ${msg.submittedCount} / ${msg.playerCount} 人`;
  }
}

/* ── 錄音 ─────────────────────────────────────────── */
let mediaStream = null;
let recorder = null;
let recChunks = [];
let myBlob = null;
let myMime = "audio/webm";
let recTimeout = null;
let submitted = false;

function resetRecorderUI() {
  submitted = false;
  myBlob = null;
  $("btnRec").disabled = false;
  $("btnRec").textContent = "🎙 開始錄音";
  $("btnRec").classList.remove("recording");
  $("recPreview").classList.add("hidden");
}
async function ensureStream() {
  if (mediaStream) return mediaStream;
  mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  return mediaStream;
}
function pickMime() {
  const cand = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  for (const c of cand) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}
$("btnRec").addEventListener("click", async () => {
  if (submitted) return;
  if (recorder && recorder.state === "recording") { stopRec(); return; }
  try {
    const stream = await ensureStream();
    recChunks = [];
    myMime = pickMime();
    recorder = new MediaRecorder(stream, {
      ...(myMime ? { mimeType: myMime } : {}),
      audioBitsPerSecond: 24000,
    });
    recorder.addEventListener("dataavailable", (e) => { if (e.data.size) recChunks.push(e.data); });
    recorder.addEventListener("stop", () => {
      myBlob = new Blob(recChunks, { type: myMime || "audio/webm" });
      $("recPreview").classList.remove("hidden");
      $("btnRec").textContent = "🎙 重新錄";
    });
    const v = $("clipVideo");
    v.currentTime = 0;
    v.play().catch(() => {});
    recorder.start();
    $("btnRec").textContent = "⏹ 停止錄音";
    $("btnRec").classList.add("recording");
    $("recPreview").classList.add("hidden");
    clearTimeout(recTimeout);
    recTimeout = setTimeout(() => { if (recorder && recorder.state === "recording") stopRec(); }, MAX_REC_MS);
  } catch (e) {
    toast("開不了麥克風：請允許麥克風權限再試");
  }
});
function stopRec() {
  clearTimeout(recTimeout);
  $("btnRec").classList.remove("recording");
  if (recorder && recorder.state === "recording") recorder.stop();
}
$("btnRedo").addEventListener("click", () => {
  myBlob = null;
  $("recPreview").classList.add("hidden");
  $("btnRec").textContent = "🎙 開始錄音";
});
$("btnPreview").addEventListener("click", () => {
  if (!myBlob) return;
  const url = URL.createObjectURL(myBlob);
  const a = new Audio(url);
  const v = $("clipVideo");
  v.currentTime = 0;
  v.play().catch(() => {});
  a.play().catch(() => {});
  a.addEventListener("ended", () => URL.revokeObjectURL(url));
});
$("btnSend").addEventListener("click", async () => {
  if (!myBlob || submitted) return;
  const dataUrl = await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(myBlob);
  });
  const b64 = String(dataUrl).split(",")[1] || "";
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ t: "dub", audio: b64, mime: myMime || "audio/webm" }));
    submitted = true;
    $("btnRec").disabled = true;
    $("recPreview").classList.add("hidden");
    $("recStatus").textContent = "已送出！等其他人錄好…";
  }
});

/* ── 輪播 ─────────────────────────────────────────── */
function startPlayback(msg) {
  clearPlay();
  const items = msg.items || [];
  const dots = $("playDots");
  dots.innerHTML = "";
  for (let i = 0; i < items.length; i++) dots.appendChild(document.createElement("span"));
  if (!items.length) { $("nowPlaying").textContent = "這一回合沒有人交配音"; $("nowPlaying").classList.remove("hidden"); return; }
  const itemMs = msg.itemMs || 10000;
  items.forEach((item, i) => {
    playTimers.push(setTimeout(() => playItem(item, i), 600 + i * itemMs));
  });
}
function playItem(item, idx) {
  const v = $("clipVideo");
  v.currentTime = 0;
  v.play().catch(() => {});
  if (playAudio) { try { playAudio.pause(); } catch { /* noop */ } }
  playAudio = new Audio(`data:${item.mime || "audio/webm"};base64,${item.audio}`);
  playAudio.play().catch(() => {});
  const np = $("nowPlaying");
  np.textContent = `🎧 ${item.name} 的配音`;
  np.classList.remove("hidden");
  const dots = $("playDots").children;
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle("on", i === idx);
}

/* ── 投票 ─────────────────────────────────────────── */
let votedFor = null;
function renderVote(msg) {
  votedFor = null;
  $("voteStatus").textContent = "";
  const list = $("voteList");
  list.innerHTML = "";
  const cands = (msg.candidates || []).filter((c) => c.pid !== myPid);
  if (!cands.length) {
    $("voteStatus").textContent = "這一回合只有你交配音，自動得分。";
    return;
  }
  for (const c of cands) {
    const b = document.createElement("button");
    b.className = "btn";
    b.textContent = `投給 ${c.name}`;
    b.addEventListener("click", () => {
      if (votedFor) return;
      votedFor = c.pid;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ t: "vote", target: c.pid }));
      }
      for (const el of list.children) el.classList.toggle("voted", el === b);
      $("voteStatus").textContent = "已投票，等其他人…";
    });
    list.appendChild(b);
  }
}

/* ── 結果 ─────────────────────────────────────────── */
function nameOf(pid) {
  return (playersByPid[pid] && playersByPid[pid].name) || "玩家";
}
function onTally(msg) {
  show("stage");
  curPhase = "tally";
  $("phaseLabel").textContent = PHASE_TEXT.tally;
  startTimer(msg.endsAt || Date.now() + 6000);
  setPanel("tally");
  const list = $("tallyList");
  list.innerHTML = "";
  const rows = (msg.standings || []).slice().sort((a, b) =>
    (msg.gained[b.pid] || 0) - (msg.gained[a.pid] || 0));
  for (const p of rows) {
    const li = document.createElement("li");
    const l = document.createElement("span");
    l.textContent = `${p.name}（${msg.voteCount[p.pid] || 0} 票）`;
    const r = document.createElement("span");
    r.textContent = `+${msg.gained[p.pid] || 0} 分`;
    li.appendChild(l); li.appendChild(r);
    list.appendChild(li);
  }
}
function onPodium(msg) {
  curPhase = "podium";
  clearInterval(phaseTimer);
  clearPlay();
  show("podium");
  const list = $("podiumList");
  list.innerHTML = "";
  (msg.standings || []).forEach((p, i) => {
    const li = document.createElement("li");
    const l = document.createElement("span");
    l.textContent = `${i + 1}. ${p.name}${p.pid === myPid ? "（你）" : ""}`;
    const r = document.createElement("span");
    r.textContent = `${p.score} 分`;
    li.appendChild(l); li.appendChild(r);
    list.appendChild(li);
  });
}
