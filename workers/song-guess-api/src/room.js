/* ── SongRoomDO — 一間對戰房一個 instance ───────────────────────
 * 狀態機：lobby → playing ⇄ reveal → podium（→ closed）
 * 計分（伺服器權威）：速度分 500–1000（20 秒窗）、最快答對 +200、
 * 最後一題總分 ×2；同分比答對數、再比總耗時。
 * WebSocket 用 hibernation API（acceptWebSocket），狀態存 DO storage，
 * 題目逾時／reveal 自動推進／房間過期都靠 alarm。
 * ──────────────────────────────────────────────────────────────── */

const QUESTION_MS = 21000; // 20 秒作答窗＋1 秒寬限
const REVEAL_MS = 9000; // reveal 後房主沒按下一首的自動推進
const ROOM_TTL_MS = 3 * 60 * 60 * 1000; // 房間存活 3 小時

function newPid() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}
function cleanName(v) {
  return String(v || "").trim().slice(0, 12);
}

export class SongRoomDO {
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
      mode: body.mode === "host" ? "host" : "online",
      count: body.count === 5 ? 5 : 10,
      hostPlays: body.hostPlays !== false,
      hostPid: pid,
      state: "lobby",
      players: {},
      questions: [],
      qIndex: -1,
      qStartTs: 0,
      qDeadline: 0,
      revealDeadline: 0,
      answers: {},
      createdAt: Date.now(),
      expiresAt: Date.now() + ROOM_TTL_MS,
    };
    this.room.players[pid] = {
      pid, name, host: true, connected: false,
      score: 0, correct: 0, totalMs: 0,
    };
    await this.save();
    await this.scheduleAlarm();
    return Response.json({ ok: true, code: this.room.code, playerId: pid });
  }

  async handleJoin(request) {
    if (!this.room || this.room.state === "closed") {
      return Response.json({ ok: false, error: "房間不存在" }, { status: 404 });
    }
    if (this.room.state !== "lobby") {
      return Response.json({ ok: false, error: "對戰已開始，無法加入" }, { status: 409 });
    }
    const body = await request.json().catch(() => null);
    const name = cleanName(body && body.name);
    if (!name) return Response.json({ ok: false, error: "需要名字" }, { status: 400 });
    if (Object.keys(this.room.players).length >= 12) {
      return Response.json({ ok: false, error: "房間已滿" }, { status: 409 });
    }
    const pid = newPid();
    this.room.players[pid] = {
      pid, name, host: false, connected: false,
      score: 0, correct: 0, totalMs: 0,
    };
    await this.save();
    return Response.json({
      ok: true,
      playerId: pid,
      room: {
        mode: this.room.mode,
        count: this.room.count,
        hostPlays: this.room.hostPlays,
        state: this.room.state,
      },
    });
  }

  async handleState() {
    if (!this.room || this.room.state === "closed") {
      return Response.json({ ok: false, error: "房間不存在" }, { status: 404 });
    }
    return Response.json({
      ok: true,
      code: this.room.code,
      mode: this.room.mode,
      count: this.room.count,
      hostPlays: this.room.hostPlays,
      state: this.room.state,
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
    this.broadcastRoom();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketClose(ws) {
    await this.loaded;
    if (!this.room) return;
    const { pid } = ws.deserializeAttachment() || {};
    const player = this.room.players[pid];
    if (!player) return;
    // 同一玩家可能有新連線（重整）：還有同 pid 的 socket 就不算離線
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
    if (this.room.state === "playing") await this.maybeReveal();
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
    if (msg.t === "start" && pid === this.room.hostPid) await this.handleStart(msg);
    else if (msg.t === "answer") await this.handleAnswer(pid, msg);
    else if (msg.t === "next" && pid === this.room.hostPid) await this.handleNext();
  }

  participants() {
    // 實際要作答的人：房主在 hostPlays=false 時只主持不作答
    return Object.values(this.room.players)
      .filter((p) => p.host ? this.room.hostPlays : true);
  }

  async handleStart(msg) {
    const r = this.room;
    if (r.state !== "lobby") return;
    const qs = Array.isArray(msg.questions) ? msg.questions : [];
    const valid = qs.length === r.count && qs.every((q) =>
      q && typeof q.previewUrl === "string" && Array.isArray(q.options) &&
      q.options.length >= 2 && q.options.some((o) => o.id === q.answerId));
    if (!valid) {
      this.broadcast({ t: "error", msg: "題目資料不完整，無法開始。" });
      return;
    }
    r.questions = qs.map((q) => ({
      previewUrl: q.previewUrl,
      clipStart: Number(q.clipStart) || 0,
      options: q.options.map((o) => ({ id: o.id, title: String(o.title || ""), artist: String(o.artist || "") })),
      answerId: q.answerId,
    }));
    r.qIndex = 0;
    await this.startQuestion();
  }

  async startQuestion() {
    const r = this.room;
    r.state = "playing";
    r.answers = {};
    r.qStartTs = Date.now();
    r.qDeadline = r.qStartTs + QUESTION_MS;
    r.revealDeadline = 0;
    await this.save();
    const q = r.questions[r.qIndex];
    for (const ws of this.state.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() || {};
      const canListen = r.mode === "online" || pid === r.hostPid;
      this.sendTo(ws, {
        t: "question",
        q: r.qIndex,
        total: r.questions.length,
        previewUrl: canListen ? q.previewUrl : null,
        clipStart: q.clipStart,
        options: q.options,
      });
    }
    await this.scheduleAlarm();
  }

  async handleAnswer(pid, msg) {
    const r = this.room;
    if (r.state !== "playing") return;
    if (!this.participants().some((p) => p.pid === pid)) return;
    if (r.answers[pid]) return;
    const ms = Math.max(0, Math.min(Date.now() - r.qStartTs, QUESTION_MS));
    r.answers[pid] = { choiceId: msg.choiceId, ms };
    await this.save();
    await this.maybeReveal();
  }

  async maybeReveal() {
    const r = this.room;
    if (r.state !== "playing") return;
    const parts = this.participants();
    const pending = parts.filter((p) => p.connected && !r.answers[p.pid]);
    if (pending.length === 0) await this.reveal();
  }

  async reveal() {
    const r = this.room;
    if (r.state !== "playing") return;
    r.state = "reveal";
    const q = r.questions[r.qIndex];
    const isLast = r.qIndex === r.questions.length - 1;
    let fastestPid = null;
    let fastestMs = Infinity;
    const gained = {};
    const results = {};
    for (const p of this.participants()) {
      const ans = r.answers[p.pid];
      const ok = !!ans && Number(ans.choiceId) === Number(q.answerId);
      results[p.pid] = { ok };
      let pts = 0;
      if (ok) {
        const ms = Math.min(ans.ms, 20000);
        pts = Math.round(500 + 500 * (1 - ms / 20000));
        if (ans.ms < fastestMs) { fastestMs = ans.ms; fastestPid = p.pid; }
      }
      gained[p.pid] = pts;
      p.totalMs += ans ? ans.ms : 20000;
      if (ok) p.correct++;
    }
    for (const p of this.participants()) {
      let pts = gained[p.pid] || 0;
      if (pts > 0 && fastestPid === p.pid) pts += 200;
      if (isLast) pts *= 2;
      gained[p.pid] = pts;
      p.score += pts;
    }
    r.revealDeadline = Date.now() + REVEAL_MS;
    await this.save();
    const answerOpt = q.options.find((o) => Number(o.id) === Number(q.answerId)) || {};
    this.broadcast({
      t: "reveal",
      q: r.qIndex,
      answerId: q.answerId,
      title: answerOpt.title || "",
      artist: answerOpt.artist || "",
      gained,
      results,
      fastestPid,
      standings: this.standings(),
    });
    await this.scheduleAlarm();
  }

  standings() {
    return Object.values(this.room.players)
      .map((p) => ({ pid: p.pid, name: p.name, host: p.host, score: p.score, correct: p.correct, totalMs: p.totalMs }))
      .sort((a, b) => b.score - a.score || b.correct - a.correct || a.totalMs - b.totalMs);
  }

  async handleNext() {
    if (this.room.state !== "reveal") return;
    await this.advance();
  }

  async advance() {
    const r = this.room;
    if (r.qIndex + 1 >= r.questions.length) {
      r.state = "podium";
      r.revealDeadline = 0;
      await this.save();
      this.broadcast({ t: "podium", standings: this.standings() });
      await this.scheduleAlarm();
      return;
    }
    r.qIndex++;
    await this.startQuestion();
  }

  /* ── alarm：題目逾時／reveal 自動推進／房間過期 ── */
  async scheduleAlarm() {
    const r = this.room;
    if (!r) return;
    const times = [r.expiresAt];
    if (r.state === "playing" && r.qDeadline) times.push(r.qDeadline);
    if (r.state === "reveal" && r.revealDeadline) times.push(r.revealDeadline);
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
    if (r.state === "playing" && r.qDeadline && now >= r.qDeadline) await this.reveal();
    else if (r.state === "reveal" && r.revealDeadline && now >= r.revealDeadline) await this.advance();
    if (this.room) await this.scheduleAlarm();
  }

  /* ── 廣播小工具 ──────────────────────────────────── */
  roomMsg() {
    const r = this.room;
    return {
      t: "room",
      state: r.state,
      mode: r.mode,
      count: r.count,
      hostPlays: r.hostPlays,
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
}
