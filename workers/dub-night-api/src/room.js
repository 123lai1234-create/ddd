/* ── DubRoomDO — 一間配音房一個 instance ───────────────────────
 * 狀態機：lobby → watch → record → play → vote → tally
 *          →（下一回合 watch | podium）→ closed
 * 玩法：每回合抽一段站上人偶短片，全房同步靜音看片 → 各自用
 * MediaRecorder 錄一段配音（低碼率 opus、base64 經 WS 上傳）
 * → 輪流播放「原片靜音＋玩家配音」→ 全員投票（不能投自己），
 * 每票 100 分，共 3 回合，伺服器權威計分。
 * 錄音分開存 storage key（dub:<round>:<pid>），回合結束即刪。
 * WebSocket 用 hibernation API，階段推進靠 alarm。
 * ──────────────────────────────────────────────────────────────── */

const ROUNDS = 3;
const WATCH_MS = 9000;          // 靜音看片（片段循環播）
const RECORD_MS = 25000;        // 錄音窗（錄音本體 ≤12 秒，client 強制）
const PLAY_ITEM_MS = 10000;     // 每份配音的輪播時間
const PLAY_BUFFER_MS = 2500;    // 輪播前後緩衝
const VOTE_MS = 15000;
const TALLY_MS = 6000;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_PLAYERS = 8;
const MIN_PLAYERS = 2;
const MAX_AUDIO_B64 = 140000;   // ~100KB 音訊上限（24kbps × 12s 綽綽有餘）
const VOTE_POINTS = 100;

/* 片段庫：站上 3D 人偶短片（同源檔案、無對白、天生適合配音） */
const CLIPS = [
  { id: "chef",     title: "主廚的得意之作", hint: "他端出了自信滿滿的一道菜，正在等大家驚呼。" },
  { id: "bartender", title: "酒保的招牌特調", hint: "深夜酒吧，酒保一邊甩壺一邊聽客人訴苦。" },
  { id: "boss",     title: "老闆在訓話",     hint: "老闆今天心情很差，正在對空氣發表重要談話。" },
  { id: "courier",  title: "快遞員趕時間",   hint: "這包裹再不送到就要遲到了，他跑得比風還急。" },
  { id: "gourmet",  title: "美食家試吃中",   hint: "美食家咬下第一口，表情說明了一切。" },
  { id: "hacker",   title: "駭客攻防戰",     hint: "倒數十秒，駭客的手指在鍵盤上飛。" },
  { id: "runner",   title: "跑者的最後衝刺", hint: "終點就在前面，他的腿已經不是自己的了。" },
  { id: "fatty",    title: "阿宅的快樂時間", hint: "阿宅打開了最愛的遊戲，今晚不睡了。" },
];
function clipUrl(id) {
  return `https://donttalk.pages.dev/3d-gallery/puppets/${id}.webm`;
}

function newPid() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}
function cleanName(v) {
  return String(v || "").trim().slice(0, 12);
}

export class DubRoomDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.room = null;
    this.loaded = state.blockConcurrencyWhile(async () => {
      this.room = (await state.storage.get("room")) || null;
    });
  }

  async save() {
    if (this.room) await this.state.storage.put("room", this.room);
  }

  /* ── HTTP（Worker 轉來） ─────────────────────────── */
  async fetch(request) {
    await this.loaded;
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/create" && request.method === "POST") return this.handleCreate(request);
    if (path === "/join" && request.method === "POST") return this.handleJoin(request);
    if (path === "/state" && request.method === "GET") return this.handleState();
    if (path === "/ws") return this.handleWS(request, url);
    return new Response("not found", { status: 404 });
  }

  async handleCreate(request) {
    if (this.room && this.room.state !== "closed") {
      return Response.json({ ok: false, error: "房間使用中" }, { status: 409 });
    }
    const body = await request.json().catch(() => null);
    const name = cleanName(body && body.name);
    if (!name) return Response.json({ ok: false, error: "需要名字" }, { status: 400 });
    const pid = newPid();
    this.room = {
      code: String(body.code || ""),
      hostPid: pid,
      state: "lobby",
      phase: "lobby",
      phaseEndsAt: 0,
      round: 0,
      clip: null,
      usedClips: [],
      submitted: {},
      votes: {},
      players: {},
      createdAt: Date.now(),
      expiresAt: Date.now() + ROOM_TTL_MS,
    };
    this.room.players[pid] = { pid, name, host: true, connected: false, score: 0, votesGot: 0 };
    await this.save();
    await this.scheduleAlarm();
    return Response.json({ ok: true, code: this.room.code, playerId: pid });
  }

  async handleJoin(request) {
    if (!this.room || this.room.state === "closed") {
      return Response.json({ ok: false, error: "房間不存在" }, { status: 404 });
    }
    if (this.room.state !== "lobby") {
      return Response.json({ ok: false, error: "遊戲已開始，無法加入" }, { status: 409 });
    }
    const body = await request.json().catch(() => null);
    const name = cleanName(body && body.name);
    if (!name) return Response.json({ ok: false, error: "需要名字" }, { status: 400 });
    if (Object.keys(this.room.players).length >= MAX_PLAYERS) {
      return Response.json({ ok: false, error: "房間已滿" }, { status: 409 });
    }
    const pid = newPid();
    this.room.players[pid] = { pid, name, host: false, connected: false, score: 0, votesGot: 0 };
    await this.save();
    return Response.json({ ok: true, playerId: pid, room: { state: this.room.state } });
  }

  async handleState() {
    if (!this.room || this.room.state === "closed") {
      return Response.json({ ok: false, error: "房間不存在" }, { status: 404 });
    }
    return Response.json({
      ok: true,
      code: this.room.code,
      state: this.room.state,
      phase: this.room.phase,
      players: Object.values(this.room.players).map((p) => ({
        name: p.name, host: p.host, connected: p.connected,
      })),
    });
  }

  /* ── WebSocket ───────────────────────────────────── */
  async handleWS(request, url) {
    if (!this.room || this.room.state === "closed") {
      return new Response("room not found", { status: 404 });
    }
    const pid = url.searchParams.get("pid") || "";
    const player = this.room.players[pid];
    if (!player) return new Response("unknown player", { status: 403 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server, [pid]);
    server.serializeAttachment({ pid });
    player.connected = true;
    await this.save();
    this.sendTo(server, this.roomMsg());
    if (this.room.state === "playing") this.sendTo(server, this.phaseMsg());
    this.broadcastRoom();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketClose(ws) {
    await this.loaded;
    if (!this.room) return;
    const { pid } = ws.deserializeAttachment() || {};
    const player = this.room.players[pid];
    if (!player) return;
    const stillIn = this.state.getWebSockets(pid).length > 0;
    if (!stillIn) player.connected = false;
    if (pid === this.room.hostPid && this.room.state === "lobby") {
      this.broadcast({ t: "error", msg: "房主離開，房間關閉。" });
      this.room.state = "closed";
      await this.save();
      for (const s of this.state.getWebSockets()) { try { s.close(1000, "host left"); } catch { /* noop */ } }
      return;
    }
    await this.save();
    this.broadcastRoom();
    if (this.room.state === "playing") await this.maybeAdvance();
  }

  webSocketError(ws) {
    try { ws.close(1011, "error"); } catch { /* noop */ }
  }

  /* ── 訊息處理 ────────────────────────────────────── */
  async webSocketMessage(ws, raw) {
    await this.loaded;
    if (!this.room || this.room.state === "closed") return;
    const { pid } = ws.deserializeAttachment() || {};
    const player = this.room.players[pid];
    if (!player) return;
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg.t === "start" && pid === this.room.hostPid) await this.handleStart();
    else if (msg.t === "dub") await this.handleDub(pid, msg);
    else if (msg.t === "vote") await this.handleVote(pid, msg);
  }

  participants() {
    return Object.values(this.room.players);
  }
  activeParticipants() {
    // 還連著線的人（推進判定只等他們）
    return this.participants().filter((p) => p.connected);
  }

  /* ── 階段流 ──────────────────────────────────────── */
  async handleStart() {
    const r = this.room;
    if (r.state !== "lobby") return;
    if (this.participants().length < MIN_PLAYERS) {
      this.broadcast({ t: "error", msg: `至少要 ${MIN_PLAYERS} 人才能開始。` });
      return;
    }
    r.state = "playing";
    r.round = 0;
    await this.nextRound();
  }

  pickClip() {
    const r = this.room;
    const pool = CLIPS.filter((c) => !r.usedClips.includes(c.id));
    const pick = pool[Math.floor(Math.random() * pool.length)] || CLIPS[0];
    r.usedClips.push(pick.id);
    return { ...pick, url: clipUrl(pick.id) };
  }

  async nextRound() {
    const r = this.room;
    r.round += 1;
    r.clip = this.pickClip();
    r.submitted = {};
    r.votes = {};
    await this.setPhase("watch", WATCH_MS);
  }

  async setPhase(phase, ms) {
    const r = this.room;
    r.phase = phase;
    r.phaseEndsAt = Date.now() + ms;
    await this.save();
    this.broadcast(this.phaseMsg());
    await this.scheduleAlarm();
  }

  phaseMsg() {
    const r = this.room;
    const base = {
      t: "phase",
      phase: r.phase,
      round: r.round,
      totalRounds: ROUNDS,
      endsAt: r.phaseEndsAt,
      clip: r.clip,
      submittedCount: Object.keys(r.submitted).length,
      playerCount: this.participants().length,
    };
    if (r.phase === "vote") {
      base.candidates = this.participants()
        .filter((p) => r.submitted[p.pid])
        .map((p) => ({ pid: p.pid, name: p.name }));
    }
    return base;
  }

  async handleDub(pid, msg) {
    const r = this.room;
    if (r.state !== "playing" || r.phase !== "record") return;
    if (r.submitted[pid]) return;
    const audio = String(msg.audio || "");
    if (!audio || audio.length > MAX_AUDIO_B64) {
      this.sendToPid(pid, { t: "error", msg: "錄音太長或格式不對，請重錄短一點。" });
      return;
    }
    const mime = String(msg.mime || "audio/webm").slice(0, 60);
    await this.state.storage.put(`dub:${r.round}:${pid}`, { audio, mime });
    r.submitted[pid] = true;
    await this.save();
    this.broadcast(this.phaseMsg());
    await this.maybeAdvance();
  }

  async handleVote(pid, msg) {
    const r = this.room;
    if (r.state !== "playing" || r.phase !== "vote") return;
    if (r.votes[pid]) return;
    const target = String(msg.target || "");
    if (target === pid) return;                    // 不能投自己
    if (!r.submitted[target]) return;              // 只能投有交配音的人
    if (!this.room.players[target]) return;
    r.votes[pid] = target;
    await this.save();
    this.broadcast(this.phaseMsg());
    await this.maybeAdvance();
  }

  /* 全員（連線中）都完成當前階段就提早推進 */
  async maybeAdvance() {
    const r = this.room;
    if (r.state !== "playing") return;
    const active = this.activeParticipants();
    if (r.phase === "record") {
      if (active.length > 0 && active.every((p) => r.submitted[p.pid])) {
        await this.enterPlay();
      }
    } else if (r.phase === "vote") {
      const voters = active.filter((p) => r.submitted[p.pid] || true); // 所有人都能投票
      if (voters.length > 0 && voters.every((p) => r.votes[p.pid])) {
        await this.enterTally();
      }
    }
  }

  async enterPlay() {
    const r = this.room;
    const items = [];
    for (const p of this.participants()) {
      if (!r.submitted[p.pid]) continue;
      const rec = await this.state.storage.get(`dub:${r.round}:${p.pid}`);
      if (rec) items.push({ pid: p.pid, name: p.name, audio: rec.audio, mime: rec.mime });
    }
    if (items.length === 0) { await this.enterTally(); return; }
    r.phase = "play";
    r.phaseEndsAt = Date.now() + PLAY_BUFFER_MS + items.length * PLAY_ITEM_MS;
    await this.save();
    this.broadcast({ ...this.phaseMsg(), items, itemMs: PLAY_ITEM_MS });
    await this.scheduleAlarm();
  }

  async enterTally() {
    const r = this.room;
    const gained = {};
    const voteCount = {};
    for (const p of this.participants()) { gained[p.pid] = 0; voteCount[p.pid] = 0; }
    for (const target of Object.values(r.votes)) {
      if (voteCount[target] !== undefined) {
        voteCount[target] += 1;
        gained[target] += VOTE_POINTS;
      }
    }
    for (const p of this.participants()) {
      p.score += gained[p.pid] || 0;
      p.votesGot += voteCount[p.pid] || 0;
    }
    // 本回合錄音清掉，不留存
    const keys = this.participants().map((p) => `dub:${r.round}:${p.pid}`);
    await this.state.storage.delete(keys);
    r.phase = "tally";
    r.phaseEndsAt = Date.now() + TALLY_MS;
    await this.save();
    this.broadcast({
      t: "tally",
      round: r.round,
      gained,
      voteCount,
      standings: this.standings(),
      endsAt: r.phaseEndsAt,
    });
    await this.scheduleAlarm();
  }

  standings() {
    return Object.values(this.room.players)
      .map((p) => ({ pid: p.pid, name: p.name, host: p.host, score: p.score, votesGot: p.votesGot }))
      .sort((a, b) => b.score - a.score || b.votesGot - a.votesGot);
  }

  async advancePhase() {
    const r = this.room;
    if (r.state !== "playing") return;
    if (r.phase === "watch") await this.setPhase("record", RECORD_MS);
    else if (r.phase === "record") await this.enterPlay();
    else if (r.phase === "play") {
      if (Object.keys(r.submitted).length === 0) await this.enterTally();
      else await this.setPhase("vote", VOTE_MS);
    }
    else if (r.phase === "vote") await this.enterTally();
    else if (r.phase === "tally") {
      if (r.round >= ROUNDS) {
        r.state = "podium";
        r.phase = "podium";
        r.phaseEndsAt = 0;
        await this.save();
        this.broadcast({ t: "podium", standings: this.standings() });
        await this.scheduleAlarm();
      } else {
        await this.nextRound();
      }
    }
  }

  /* ── alarm：階段逾時推進／房間過期 ── */
  async scheduleAlarm() {
    const r = this.room;
    if (!r) return;
    const times = [r.expiresAt];
    if (r.state === "playing" && r.phaseEndsAt) times.push(r.phaseEndsAt);
    await this.state.storage.setAlarm(Math.max(Date.now() + 250, Math.min(...times)));
  }

  async alarm() {
    await this.loaded;
    const r = this.room;
    if (!r) return;
    const now = Date.now();
    if (now >= r.expiresAt) {
      r.state = "closed";
      await this.save();
      for (const ws of this.state.getWebSockets()) { try { ws.close(1000, "room expired"); } catch { /* noop */ } }
      await this.state.storage.deleteAll();
      this.room = null;
      return;
    }
    if (r.state === "playing" && r.phaseEndsAt && now >= r.phaseEndsAt) {
      await this.advancePhase();
    }
    if (this.room) await this.scheduleAlarm();
  }

  /* ── 廣播小工具 ──────────────────────────────────── */
  roomMsg() {
    const r = this.room;
    return {
      t: "room",
      state: r.state,
      phase: r.phase,
      hostPid: r.hostPid,
      players: Object.values(r.players).map((p) => ({
        pid: p.pid, name: p.name, host: p.host,
        score: p.score, connected: p.connected,
      })),
    };
  }
  broadcastRoom() { this.broadcast(this.roomMsg()); }
  broadcast(obj) {
    const s = JSON.stringify(obj);
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(s); } catch { /* noop */ }
    }
  }
  sendTo(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch { /* noop */ }
  }
  sendToPid(pid, obj) {
    for (const ws of this.state.getWebSockets(pid)) this.sendTo(ws, obj);
  }
}
