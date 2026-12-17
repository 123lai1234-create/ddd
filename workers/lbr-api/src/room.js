/* ── RoomDO：一間房一個 Durable Object，房間狀態唯一權威 ─────────
 * 階段一（2026-12-17）把原本「房主瀏覽器跑引擎＋2.5 秒輪詢」的編排
 * （online-game.js 的 Host 物件）整組搬進 DO：
 *   - WebSocket（hibernation API）連線分 join / resume / watch 三種身分
 *   - 狀態有變動就廣播完整快照（座位另附本人 private 切片）
 *   - 階段截止由 DO alarm 持有：全員送出或逾時都由伺服器推進
 *   - 引擎邏輯原樣用本站 vendor/{data,engine,bots,online-game}.js
 *     的 LS.onlineCore，DO 只做編排（等同舊 Host 的角色）
 * 訊息協定見 README.md（kind 對照表）。
 * ──────────────────────────────────────────────────────────────── */
import { LS, E, C, B, D, serializeEngineState, rehydrateEngineState, roomSeed } from "./engine-host.js";
import { identityFromRequest } from "./auth.js";

const DEFAULT_TIMINGS = {
  setupMs: 3 * 60 * 1000,       /* 開局三段每段（志願／基因） */
  landingMs: 15 * 1000,         /* 落地戰宣讀（同舊 Host LANDING_MS） */
  moveMs: 10 * 60 * 1000,       /* 自由階段（同 FREE_PHASE_MS） */
  decideMs: 3 * 60 * 1000,      /* 行動階段（同 DECIDE_MS） */
  itemTurnMs: 3 * 60 * 1000,    /* 道具順位制每人（同 ITEM_TURN_MS） */
  itemsMs: 2 * 60 * 1000,       /* 道具同時制（同 ITEMS_MS） */
  resolutionMs: 3 * 60 * 1000,  /* 結算全程（同 RESOLUTION_TOTAL_MS） */
};

function hex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function clampTiming(v, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(60 * 60 * 1000, Math.max(1000, n));
}
function cleanName(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 10) || "玩家";
}

export class RoomDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.room = null;      /* 房間文件（可序列化部分） */
    this.state = null;     /* 引擎 state（live 物件，存檔時序列化） */
    this.loadError = null;
    ctx.blockConcurrencyWhile(async () => {
      try {
        await this.load();
      } catch (e) {
        this.loadError = e;
      }
    });
  }

  /* ── 持久化（引擎 JSON 可能超過單值上限，切塊存）────────────── */
  async putChunked(prefix, text) {
    const CHUNK = 100 * 1024;
    const n = Math.max(1, Math.ceil(text.length / CHUNK));
    const puts = {};
    for (let i = 0; i < n; i++) puts[`${prefix}:${i}`] = text.slice(i * CHUNK, (i + 1) * CHUNK);
    puts[`${prefix}:n`] = n;
    await this.ctx.storage.put(puts);
    /* 清掉舊的多餘塊 */
    const old = (await this.ctx.storage.get(`${prefix}:n`)) || 0;
    if (old > n) {
      const dels = [];
      for (let i = n; i < old; i++) dels.push(`${prefix}:${i}`);
      if (dels.length) await this.ctx.storage.delete(dels);
    }
  }
  async getChunked(prefix) {
    const n = (await this.ctx.storage.get(`${prefix}:n`)) || 0;
    if (!n) return null;
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(`${prefix}:${i}`);
    const map = await this.ctx.storage.get(keys);
    let out = "";
    for (const k of keys) out += map.get(k) || "";
    return out;
  }

  async load() {
    const doc = await this.ctx.storage.get("room");
    if (!doc) return;
    this.room = doc;
    const gameJson = await this.getChunked("game");
    if (gameJson) {
      const saved = JSON.parse(gameJson);
      this.state = rehydrateEngineState(saved);
    }
  }

  async save() {
    if (!this.room) return;
    const doc = { ...this.room };
    /* 明文 resume token 只在建立座位當下回傳一次，存檔只留雜湊 */
    doc.seats = (this.room.seats || []).map((s) => {
      const { resumePlain, ...rest } = s;
      return rest;
    });
    await this.ctx.storage.put("room", doc);
    if (this.state) {
      await this.putChunked("game", JSON.stringify(serializeEngineState(this.state)));
    } else {
      await this.ctx.storage.delete(["game:n"]);
    }
    await this.notifyLobby();
  }

  async notifyLobby() {
    if (!this.room) return;
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      await stub.fetch("https://lobby/put", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ summary: this.summary() }),
      });
    } catch { /* 索引更新失敗不擋遊戲 */ }
  }

  summary() {
    const r = this.room;
    const seats = r.seats || [];
    return {
      code: r.code,
      name: r.name,
      hostName: (seats.find((s) => s.isHost) || {}).name || "",
      players: seats.length,
      humans: seats.filter((s) => !s.isAi).length,
      aiCount: seats.filter((s) => s.isAi).length,
      maxPlayers: r.maxPlayers,
      status: r.status,
      phase: r.status === "playing" || r.status === "ended" ? r.phase : r.status,
      hasPassword: !!r.hasPassword,
      watchers: this.ctx.getWebSockets("watch").length,
      createdAt: r.createdAt,
      updatedAt: Date.now(),
    };
  }

  /* ── HTTP 入口：/init、/state、WS 升級 ─────────────────────── */
  async fetch(request) {
    if (this.loadError) {
      return Response.json({ ok: false, error: "room load failed: " + this.loadError.message }, { status: 500 });
    }
    const url = new URL(request.url);
    try {
      if (url.pathname === "/init" && request.method === "POST") {
        return await this.initRoom(await request.json());
      }
      if (url.pathname === "/state" && request.method === "GET") {
        if (!this.room) return Response.json({ ok: false, error: "房間不存在" }, { status: 404 });
        return Response.json({ ok: true, ...this.summary(), snapshot: this.roomSnapshotFor(null) });
      }
      if (url.pathname === "/ws") {
        if (request.headers.get("Upgrade") !== "websocket") {
          return new Response("expected websocket", { status: 426 });
        }
        return await this.handleWsUpgrade(request);
      }
      return Response.json({ ok: false, error: "not found" }, { status: 404 });
    } catch (e) {
      return Response.json({ ok: false, error: String((e && e.message) || e) }, { status: 500 });
    }
  }

  async initRoom(body) {
    if (this.room) return Response.json({ ok: false, error: "room exists" }, { status: 409 });
    const code = String(body.code || "");
    const maxPlayers = Math.min(12, Math.max(2, Math.round(Number(body.maxPlayers) || 12)));
    const password = typeof body.password === "string" ? body.password.slice(0, 32) : "";
    const timings = { ...DEFAULT_TIMINGS };
    if (body.timings && typeof body.timings === "object") {
      for (const k of Object.keys(DEFAULT_TIMINGS)) {
        if (body.timings[k] != null) timings[k] = clampTiming(body.timings[k], DEFAULT_TIMINGS[k]);
      }
    }
    const createdAt = Date.now();
    const hostSeat = this.newSeat({
      sub: body.host && body.host.sub,
      name: body.host && body.host.name,
      picture: body.host && body.host.picture,
      isHost: true,
    });
    this.room = {
      code,
      name: String(body.name || "").trim().slice(0, 24) || `${hostSeat.name}的房間`,
      maxPlayers,
      hasPassword: !!password,
      passwordHash: password ? C.sha256Hex(`${code}:${password}`) : null,
      createdAt,
      seed: roomSeed(code, createdAt),
      status: "lobby",
      seats: [hostSeat],
      setupStage: null,
      setupSubs: {},
      assignment: null,
      setupDeadline: null,
      phase: null,
      subs: { move: {}, decide: {}, items: {} },
      notices: {},
      announce: [],
      summary: null,
      history: [],
      deadline: null,
      roundDeadline: null,
      verdictAt: 0,
      itemsMode: "sequential",
      itemsModeNext: null,
      itemsOrder: [],
      itemsTurnIdx: 0,
      itemsSteps: [],
      autoPlayers: [],
      pendingSteps: null,
      maps: null,
      timings,
      version: 0,
    };
    await this.save();
    return Response.json({
      ok: true,
      code,
      seatId: hostSeat.seatId,
      resumeToken: hostSeat.resumePlain,
    });
  }

  newSeat({ sub, name, picture, isHost = false, isAi = false }) {
    const resumePlain = hex(24);
    return {
      seatId: "u" + hex(4),
      sub: sub ? String(sub).slice(0, 64) : null,
      name: isAi ? String(name || "AI") : cleanName(name),
      picture: String(picture || ""),
      isHost: !!isHost,
      isAi: !!isAi,
      ready: !!isAi,
      auto: false,
      resumeHash: C.sha256Hex(resumePlain),
      resumePlain, /* 只在建立當下回傳一次；存檔前會被拿掉（見 saveRoom 註） */
    };
  }

  /* ── WebSocket ─────────────────────────────────────────────── */
  async handleWsUpgrade(request) {
    if (!this.room) return new Response("room not found", { status: 404 });
    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") || "join";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    if (mode === "watch") {
      /* 觀戰：密碼房要先過密碼（query pw）。身分不強制（階段四再收緊）。 */
      if (this.room.hasPassword) {
        const pw = url.searchParams.get("pw") || "";
        if (C.sha256Hex(`${this.room.code}:${pw}`) !== this.room.passwordHash) {
          return new Response("wrong room password", { status: 403 });
        }
      }
      server.serializeAttachment({ role: "watch" });
      this.ctx.acceptWebSocket(server, ["watch"]);
      server.send(JSON.stringify({ type: "welcome", role: "watch", code: this.room.code }));
      server.send(JSON.stringify(this.roomMessageFor(null)));
      await this.notifyLobby();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (mode === "resume") {
      const seatId = url.searchParams.get("seat") || "";
      const rt = url.searchParams.get("rt") || "";
      const seat = this.room.seats.find((s) => s.seatId === seatId);
      if (!seat || seat.isAi || !rt || C.sha256Hex(rt) !== seat.resumeHash) {
        return new Response("resume rejected", { status: 401 });
      }
      /* 同座位的舊連線踢掉（被新連線取代） */
      for (const old of this.ctx.getWebSockets(`seat:${seatId}`)) {
        try { old.close(4000, "replaced"); } catch {}
      }
      server.serializeAttachment({ role: "seat", seatId });
      this.ctx.acceptWebSocket(server, [`seat:${seatId}`]);
      server.send(JSON.stringify({ type: "welcome", role: "seat", seatId, code: this.room.code, resumed: true }));
      server.send(JSON.stringify(this.roomMessageFor(seat)));
      return new Response(null, { status: 101, webSocket: client });
    }

    /* mode=join */
    const identity = await identityFromRequest(request, this.env);
    if (!identity) return new Response("unauthorized", { status: 401 });
    if (this.room.status !== "lobby") {
      /* 已開局：同身分回座（等同 resume），新玩家拒絕 */
      const existing = this.room.seats.find((s) => !s.isAi && s.sub === identity.sub);
      if (!existing) return new Response("game already started", { status: 409 });
      const pair2 = pair;
      server.serializeAttachment({ role: "seat", seatId: existing.seatId });
      this.ctx.acceptWebSocket(server, [`seat:${existing.seatId}`]);
      server.send(JSON.stringify({ type: "welcome", role: "seat", seatId: existing.seatId, code: this.room.code, resumed: true }));
      server.send(JSON.stringify(this.roomMessageFor(existing)));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (this.room.hasPassword) {
      const pw = url.searchParams.get("pw") || "";
      if (C.sha256Hex(`${this.room.code}:${pw}`) !== this.room.passwordHash) {
        return new Response("wrong room password", { status: 403 });
      }
    }
    const sameSub = this.room.seats.find((s) => !s.isAi && s.sub === identity.sub);
    if (sameSub) {
      server.serializeAttachment({ role: "seat", seatId: sameSub.seatId });
      this.ctx.acceptWebSocket(server, [`seat:${sameSub.seatId}`]);
      server.send(JSON.stringify({ type: "welcome", role: "seat", seatId: sameSub.seatId, code: this.room.code, resumed: true }));
      server.send(JSON.stringify(this.roomMessageFor(sameSub)));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (this.room.seats.length >= this.room.maxPlayers) {
      return new Response("room full", { status: 409 });
    }
    const seat = this.newSeat({ sub: identity.sub, name: identity.name, picture: identity.picture });
    this.room.seats.push(seat);
    server.serializeAttachment({ role: "seat", seatId: seat.seatId });
    this.ctx.acceptWebSocket(server, [`seat:${seat.seatId}`]);
    server.send(JSON.stringify({
      type: "welcome", role: "seat", seatId: seat.seatId, code: this.room.code,
      resumeToken: seat.resumePlain,
    }));
    delete seat.resumePlain;
    await this.save();
    await this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  seatOf(ws) {
    const att = ws.deserializeAttachment() || {};
    if (att.role !== "seat") return null;
    return this.room.seats.find((s) => s.seatId === att.seatId) || null;
  }

  isConnected(seatId) {
    return this.ctx.getWebSockets(`seat:${seatId}`).length > 0;
  }

  async webSocketMessage(ws, message) {
    if (!this.room) return;
    let msg;
    try { msg = JSON.parse(String(message)); } catch { return; }
    const kind = String(msg.k || msg.kind || "");
    if (kind === "ping") {
      try { ws.send(JSON.stringify({ type: "pong", t: Date.now() })); } catch {}
      return;
    }
    const att = ws.deserializeAttachment() || {};
    if (att.role === "watch") return; /* 觀戰唯讀 */
    const seat = this.seatOf(ws);
    if (!seat) return;
    try {
      await this.handleSeatMessage(seat, kind, msg || {});
    } catch (e) {
      try { ws.send(JSON.stringify({ type: "error", error: String((e && e.message) || e) })); } catch {}
    }
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    if (!this.room) return;
    if (att.role === "watch") { await this.notifyLobby(); return; }
    if (att.role === "seat") {
      /* 座位保留：只更新連線狀態，不退座（重連走 resume） */
      await this.broadcast();
    }
  }

  async webSocketError(ws) {
    try { ws.close(1011, "error"); } catch {}
  }

  /* ── 座位訊息路由 ──────────────────────────────────────────── */
  async handleSeatMessage(seat, kind, msg) {
    const r = this.room;
    switch (kind) {
      /* 大廳 */
      case "ready": {
        if (r.status !== "lobby") return this.err(seat, "遊戲已經開始");
        seat.ready = !!msg.ready;
        break;
      }
      case "start": {
        if (!seat.isHost) return this.err(seat, "只有房主可以開始");
        if (r.status !== "lobby") return this.err(seat, "已經開始了");
        if (r.seats.length < 2) return this.err(seat, "至少需要 2 位玩家才能開始");
        this.beginSetup();
        break;
      }
      case "add_ai": {
        if (!seat.isHost) return this.err(seat, "只有房主可以加 AI");
        if (r.status !== "lobby") return this.err(seat, "遊戲已經開始");
        if (r.seats.length >= r.maxPlayers) return this.err(seat, "房間已滿");
        const n = r.seats.filter((s) => s.isAi).length + 1;
        const ai = this.newSeat({ name: "AI-" + n, isAi: true });
        delete ai.resumePlain;
        r.seats.push(ai);
        break;
      }
      case "remove_ai": {
        if (!seat.isHost) return this.err(seat, "只有房主可以移除 AI");
        if (r.status !== "lobby") return this.err(seat, "遊戲已經開始");
        const t = r.seats.find((s) => s.seatId === msg.seatId);
        if (!t || !t.isAi) return this.err(seat, "找不到這位 AI 玩家");
        r.seats = r.seats.filter((s) => s !== t);
        break;
      }
      case "kick": {
        if (!seat.isHost) return this.err(seat, "只有房主可以踢人");
        const t = r.seats.find((s) => s.seatId === msg.seatId);
        if (!t || t.isHost) return this.err(seat, "不能踢房主");
        await this.kickSeat(t, String(msg.reason || "被房主踢除"));
        break;
      }
      case "leave": {
        if (seat.isHost && r.status === "lobby") { await this.dissolve("房主解散了房間"); return; }
        if (r.status === "lobby" || r.status === "setup") {
          r.seats = r.seats.filter((s) => s !== seat);
          if (seat.isHost) { await this.dissolve("房主離開，房間解散"); return; }
        } else {
          /* 進行中離開：座位保留、改託管，本人可 resume 回來 */
          seat.auto = true;
          this.syncAutoPlayers();
        }
        this.closeSeatSockets(seat, 4002, "left");
        break;
      }
      case "close": {
        if (!seat.isHost) return this.err(seat, "只有房主可以解散房間");
        await this.dissolve("房主解散了房間");
        return;
      }
      /* 開局三段 */
      case "career": {
        if (r.status !== "setup" || r.setupStage !== "career") return this.err(seat, "目前不在志願階段");
        const wishes = C.validWishes(msg.wishes);
        if (!wishes) return this.err(seat, "志願必須是 3 個不重複的有效職業");
        const sub = (r.setupSubs[seat.seatId] = r.setupSubs[seat.seatId] || {});
        if (sub.wishes) return this.err(seat, "志願已送出，不能重複送出");
        sub.wishes = wishes;
        this.setupTick();
        break;
      }
      case "genes":
      case "room_pick": {
        if (r.status !== "setup" || r.setupStage !== "genes") return this.err(seat, "目前不在基因／出生房階段");
        const genes = C.validGenes(msg.genes);
        if (!genes) return this.err(seat, "基因必須合計 10 點且速度至少 1");
        const spawn = String(msg.spawn || "");
        if (!D.SPAWN_POINTS.some((s) => s.id === spawn)) return this.err(seat, "出生房不合法");
        const sub = (r.setupSubs[seat.seatId] = r.setupSubs[seat.seatId] || {});
        sub.genes = genes;
        sub.spawn = spawn;
        this.setupTick();
        break;
      }
      /* 對局動作（對照表見 README） */
      case "move":
      case "g_plan": {
        if (!this.acceptGameSub(seat, "move", msg)) return;
        break;
      }
      case "decide":
      case "g_done": {
        if (!this.acceptGameSub(seat, "decide", msg)) return;
        break;
      }
      case "items": {
        if (r.status !== "playing" || r.phase !== "itemphase") return this.err(seat, "目前不在道具階段");
        if (r.itemsMode === "sequential") {
          this.submitItemTurn(this.engineIdOf(seat), msg.itemUses || []);
        } else if (this.acceptGameSub(seat, "items", msg)) {
          /* acceptGameSub 已處理 */
        }
        break;
      }
      case "answer_trade": {
        if (r.status !== "playing" || !this.state) return;
        E.answerTrade(this.state, msg.index, !!msg.accept);
        break;
      }
      case "autopilot": {
        seat.auto = !!msg.on;
        this.syncAutoPlayers();
        if (r.status === "playing") this.checkAdvance();
        break;
      }
      case "items_mode": {
        if (!seat.isHost) return this.err(seat, "只有房主可以切換道具模式");
        const mode = msg.mode;
        if (mode !== "sequential" && mode !== "simultaneous") return;
        if (r.phase === "itemphase") r.itemsModeNext = mode;
        else r.itemsMode = mode;
        break;
      }
      case "force": {
        if (!seat.isHost) return this.err(seat, "只有房主可以強制推進");
        this.forceAdvance();
        break;
      }
      default:
        return this.err(seat, "unknown kind: " + kind);
    }
    await this.save();
    await this.broadcast();
    await this.syncAlarm();
  }

  err(seat, message) {
    for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
      try { ws.send(JSON.stringify({ type: "error", error: message })); } catch {}
    }
  }

  closeSeatSockets(seat, code, reason) {
    for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
      try { ws.close(code, reason); } catch {}
    }
  }

  async kickSeat(target, reason) {
    const r = this.room;
    for (const ws of this.ctx.getWebSockets(`seat:${target.seatId}`)) {
      try { ws.send(JSON.stringify({ type: "kicked", reason })); } catch {}
      try { ws.close(4003, reason); } catch {}
    }
    if (r.status === "playing" && this.state) {
      /* 進行中踢除：座位轉 AI 接管（引擎玩家改 bot，比照託管旗標的永久版） */
      const engineId = this.engineIdOf(target);
      const p = engineId && this.state.players.find((x) => x.id === engineId);
      if (p) p.isBot = true;
      target.isAi = true;
      target.sub = null;
      target.auto = false;
    } else {
      r.seats = r.seats.filter((s) => s !== target);
      delete r.setupSubs[target.seatId];
    }
  }

  async dissolve(reason) {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(JSON.stringify({ type: "dissolved", reason })); } catch {}
      try { ws.close(4001, reason); } catch {}
    }
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      await stub.fetch("https://lobby/del", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: this.room.code }),
      });
    } catch {}
    await this.ctx.storage.deleteAll();
    this.room = null;
    this.state = null;
  }

  engineIdOf(seat) {
    return this.room && this.room.maps ? this.room.maps.engineIdByServerId[seat.seatId] : null;
  }
  seatByEngineId(engineId) {
    const sid = this.room && this.room.maps ? this.room.maps.serverIdByEngineId[engineId] : null;
    return sid ? this.room.seats.find((s) => s.seatId === sid) : null;
  }

  /* ── 開局三段（舊 online.js hostSetupTick 的伺服器版）────────── */
  beginSetup() {
    const r = this.room;
    r.status = "setup";
    r.setupStage = "career";
    r.setupSubs = {};
    r.assignment = null;
    r.setupDeadline = Date.now() + r.timings.setupMs;
    /* AI 座位立刻交志願 */
    for (const s of r.seats) {
      if (s.isAi) (r.setupSubs[s.seatId] = r.setupSubs[s.seatId] || {}).wishes = C.autoWishes();
    }
    this.setupTick();
  }

  setupTick() {
    const r = this.room;
    if (r.status !== "setup") return;
    if (r.setupStage === "career") {
      if (!r.seats.every((s) => r.setupSubs[s.seatId] && r.setupSubs[s.seatId].wishes)) return;
      const entries = r.seats.map((s) => ({ key: s.seatId, wishes: r.setupSubs[s.seatId].wishes }));
      r.assignment = C.assignCareers(entries, String(r.seed));
      r.setupStage = "genes";
      r.setupDeadline = Date.now() + r.timings.setupMs;
      for (const s of r.seats) {
        if (s.isAi) {
          const sub = (r.setupSubs[s.seatId] = r.setupSubs[s.seatId] || {});
          if (!sub.genes) sub.genes = C.autoGenes();
          if (!sub.spawn) sub.spawn = D.SPAWN_POINTS[0].id;
        }
      }
    }
    if (r.setupStage === "genes") {
      const done = r.seats.every((s) => {
        const sub = r.setupSubs[s.seatId];
        return sub && sub.genes && (s.isAi || sub.spawn);
      });
      if (done) this.buildGame();
    }
  }

  setupTimeout() {
    const r = this.room;
    if (r.status !== "setup") return;
    for (const s of r.seats) {
      const sub = (r.setupSubs[s.seatId] = r.setupSubs[s.seatId] || {});
      if (!sub.wishes) sub.wishes = C.autoWishes();
      if (r.assignment && !sub.genes) sub.genes = C.autoGenes();
      if (r.assignment && !s.isAi && !sub.spawn) sub.spawn = D.SPAWN_POINTS[0].id;
    }
    this.setupTick();
  }

  buildGame() {
    const r = this.room;
    const assign = r.assignment ? r.assignment.assignment : {};
    const humans = r.seats.filter((s) => !s.isAi).map((s) => {
      const sub = r.setupSubs[s.seatId] || {};
      return {
        serverId: s.seatId, name: s.name,
        spawn: sub.spawn || null, genes: sub.genes || null,
        career: assign[s.seatId] ? assign[s.seatId].career : null,
      };
    });
    const aiCareers = r.seats.filter((s) => s.isAi)
      .map((s) => (assign[s.seatId] ? assign[s.seatId].career : null));
    const built = C.buildOnlineGame({
      humans, aiCareers, maxPlayers: r.maxPlayers, seed: r.seed,
    });
    this.state = built.state;
    r.maps = {
      engineIdByServerId: built.engineIdByServerId,
      serverIdByEngineId: built.serverIdByEngineId,
    };
    r.status = "playing";
    r.setupStage = null;
    r.setupDeadline = null;
    r.phase = "landing";
    r.subs = { move: {}, decide: {}, items: {} };
    r.notices = {};
    r.summary = null;
    r.announce = [{ round: 0, title: "落地戰", lines: C.landingLines(this.state) }];
    r.history = [C.historyRow(this.state, "落地戰", null)];
    r.deadline = Date.now() + r.timings.landingMs;
    r.roundDeadline = null;
    r.itemsMode = "sequential";
    r.itemsOrder = []; r.itemsTurnIdx = 0; r.itemsSteps = [];
    this.syncAutoPlayers();
  }

  /* ── 回合編排（舊 online-game.js Host 的伺服器版）────────────── */
  syncAutoPlayers() {
    if (!this.room || !this.room.maps) return;
    this.room.autoPlayers = this.room.seats
      .filter((s) => s.auto && !s.isAi)
      .map((s) => this.room.maps.engineIdByServerId[s.seatId])
      .filter(Boolean);
  }
  isAuto(engineId) {
    return (this.room.autoPlayers || []).includes(engineId);
  }
  humans() {
    return this.state ? this.state.players.filter((p) => !p.isBot) : [];
  }
  subBucket() {
    const r = this.room;
    return r.subs[r.phase === "itemphase" ? "items" : r.phase] || {};
  }
  submittedMap() {
    const out = {};
    const sub = this.subBucket();
    for (const p of this.state.players) out[p.id] = !!sub[p.id] || this.isAuto(p.id);
    return out;
  }
  waitingFor() {
    const r = this.room;
    if (!["move", "decide", "itemphase"].includes(r.phase)) return [];
    const sub = this.subBucket();
    return this.humans().filter((p) => !sub[p.id] && !this.isAuto(p.id)).map((p) => p.id);
  }

  acceptGameSub(seat, bucket, msg) {
    const r = this.room;
    if (r.status !== "playing" || !this.state) { this.err(seat, "遊戲尚未開始"); return false; }
    const wantPhase = bucket === "items" ? "itemphase" : bucket;
    if (r.phase !== wantPhase) { this.err(seat, "目前不在這個階段"); return false; }
    if (msg.round != null && Number(msg.round) !== this.state.round) {
      this.err(seat, "回合不符");
      return false;
    }
    const engineId = this.engineIdOf(seat);
    if (!engineId) { this.err(seat, "座位未對應到玩家"); return false; }
    /* 手動操作即取消自己的託管（同舊 Host） */
    if ((bucket === "move" || bucket === "decide") && seat.auto) {
      seat.auto = false;
      this.syncAutoPlayers();
    }
    const payload = { ...msg };
    delete payload.k; delete payload.kind;
    r.subs[bucket][engineId] = payload;
    this.checkAdvance();
    return true;
  }

  checkAdvance() {
    const r = this.room;
    if (!this.state) return;
    if (r.phase === "itemphase" && r.itemsMode === "sequential") return;
    if (!["move", "decide", "itemphase"].includes(r.phase)) return;
    const sub = this.subBucket();
    const all = this.humans().every((p) => !!sub[p.id] || this.isAuto(p.id));
    if (!all) return;
    if (r.phase === "move") this.advanceMove();
    else if (r.phase === "decide") this.advanceDecide();
    else this.advanceItems();
  }

  forceAdvance() {
    const r = this.room;
    if (r.status === "setup") { this.setupTimeout(); return; }
    if (!this.state) return;
    if (r.phase === "landing") this.beginRound1();
    else if (r.phase === "move") this.advanceMove();
    else if (r.phase === "decide") this.advanceDecide();
    else if (r.phase === "itemphase") {
      if (r.itemsMode === "sequential") this.passItemTurn();
      else this.advanceItems();
    } else if (r.phase === "resolution") this.nextRound();
  }

  flagAuto() {
    this._autoFlagged = [];
    for (const p of this.state.players) {
      if (!p.isBot && this.isAuto(p.id)) {
        p.isBot = true;
        this._autoFlagged.push(p.id);
      }
    }
  }
  unflagAuto() {
    for (const id of this._autoFlagged || []) {
      const p = this.state.players.find((x) => x.id === id);
      if (p) p.isBot = false;
    }
    this._autoFlagged = [];
  }
  addNotice(engineId, msg) {
    (this.room.notices[engineId] = this.room.notices[engineId] || []).push(msg);
  }

  beginRound1() {
    const r = this.room;
    if (r.phase !== "landing" || !this.state) return;
    E.startRound(this.state);
    r.phase = "move";
    r.subs = { move: {}, decide: {}, items: {} };
    r.roundDeadline = Date.now() + r.timings.moveMs;
    r.deadline = r.roundDeadline;
  }

  advanceMove() {
    const r = this.room;
    this.flagAuto();
    const notices = C.applyMoves(this.state, r.subs.move);
    for (const [pid, lines] of Object.entries(notices)) {
      for (const ln of lines) this.addNotice(pid, ln);
    }
    r.phase = "decide";
    r.subs.decide = {};
    r.roundDeadline = null;
    r.deadline = Date.now() + r.timings.decideMs;
  }

  advanceDecide() {
    const r = this.room;
    /* 投毒票沿用移動步驟那一票（同舊 Host） */
    for (const p of this.humans()) {
      const dSub = r.subs.decide[p.id];
      const mSub = r.subs.move[p.id];
      if (mSub && mSub.gasVote && !(dSub && dSub.gasVote)) {
        r.subs.decide[p.id] = Object.assign({}, dSub || {}, { gasVote: mSub.gasVote });
      }
    }
    C.applyDecides(this.state, r.subs.decide);
    C.runBots(this.state);
    const hpBefore = {};
    for (const p of this.state.players) hpBefore[p.id] = p.isShadow ? null : p.hp;
    const steps = E.resolveVerdict(this.state);
    r.pendingSteps = steps;
    this.unflagAuto();
    r.announce.push(C.describeVerdict(this.state, steps, hpBefore));
    r.verdictAt = Date.now();
    r.roundDeadline = null;
    this.beginItems();
  }

  beginItems() {
    const r = this.room;
    r.phase = "itemphase";
    r.subs.items = {};
    if (r.itemsModeNext) { r.itemsMode = r.itemsModeNext; r.itemsModeNext = null; }
    if (r.itemsMode === "simultaneous") {
      r.deadline = r.verdictAt + r.timings.itemsMs;
      return;
    }
    r.itemsOrder = this.state.order.filter((id) => {
      const p = this.state.players.find((x) => x.id === id);
      return p && !p.isShadow;
    });
    r.itemsTurnIdx = 0;
    r.itemsSteps = [];
    this.processItemTurn();
  }

  processItemTurn() {
    const r = this.room;
    while (r.itemsTurnIdx < r.itemsOrder.length) {
      const pid = r.itemsOrder[r.itemsTurnIdx];
      const p = this.state.players.find((x) => x.id === pid);
      if (!p) { r.itemsTurnIdx += 1; continue; }
      if (p.isBot || this.isAuto(pid)) {
        const uses = B.decideItemUses(this.state, p);
        const step = C.applyItemUse(this.state, p, uses);
        if (step) r.itemsSteps.push(step);
        r.itemsTurnIdx += 1;
        continue;
      }
      r.deadline = Date.now() + r.timings.itemTurnMs;
      return;
    }
    this.finishSequentialItems();
  }

  submitItemTurn(engineId, uses) {
    const r = this.room;
    if (r.phase !== "itemphase" || r.itemsMode !== "sequential") return;
    if (r.itemsOrder[r.itemsTurnIdx] !== engineId) return;
    const p = this.state.players.find((x) => x.id === engineId);
    if (!p) return;
    const step = C.applyItemUse(this.state, p, uses || []);
    if (step) r.itemsSteps.push(step);
    r.itemsTurnIdx += 1;
    this.processItemTurn();
  }

  passItemTurn() {
    const r = this.room;
    if (r.phase !== "itemphase" || r.itemsMode !== "sequential") return;
    const pid = r.itemsOrder[r.itemsTurnIdx];
    if (pid) this.submitItemTurn(pid, []);
  }

  finishSequentialItems() {
    const steps2 = this.room.itemsSteps.concat(C.finishItemPhase(this.state));
    this.room.itemsSteps = [];
    this.completeResolution(steps2);
  }

  advanceItems() {
    const steps2 = C.applyItemPhase(this.state, this.room.subs.items);
    this.completeResolution(steps2);
  }

  completeResolution(steps2) {
    const r = this.room;
    const allSteps = (r.pendingSteps || []).concat(steps2);
    r.pendingSteps = null;
    r.announce.push(C.describeFinale(this.state, steps2));
    for (const b of C.describeSteps(this.state, steps2)) {
      if (b.title === "生命值公告") r.announce.push(b);
    }
    r.summary = C.summarizeSteps(this.state, allSteps);
    r.history.push(C.historyRow(this.state, `第 ${this.state.round} 回合`, allSteps));
    const end = E.checkEnd(this.state);
    r.phase = end ? "ended" : "resolution";
    if (end) r.status = "ended";
    r.notices = {};
    if (!end) {
      const remain = Math.max(5000, r.verdictAt + r.timings.resolutionMs - Date.now());
      r.deadline = Date.now() + remain;
    } else {
      r.deadline = null;
    }
  }

  nextRound() {
    const r = this.room;
    if (r.phase !== "resolution" || !this.state || this.state.phase === "ended") return;
    E.startRound(this.state);
    r.phase = "move";
    r.subs = { move: {}, decide: {}, items: {} };
    r.notices = {};
    r.roundDeadline = Date.now() + r.timings.moveMs;
    r.deadline = r.roundDeadline;
  }

  /* ── 快照與廣播 ────────────────────────────────────────────── */
  roomSnapshotFor(seat) {
    const r = this.room;
    if (!r) return null;
    if (r.status === "playing" || r.status === "ended") {
      const snap = C.buildSnapshot(this.state, {
        phase: r.phase,
        submitted: this.submittedMap(),
        waitingFor: this.waitingFor(),
        announce: r.announce.slice(-24),
        summary: r.summary,
        history: r.history,
        deadline: r.deadline,
        itemsTurn: r.phase === "itemphase" && r.itemsMode === "sequential"
          ? {
              mode: "sequential",
              current: r.itemsOrder[r.itemsTurnIdx] || null,
              orderIdx: r.itemsTurnIdx,
              order: r.itemsOrder.slice(),
            }
          : (r.phase === "itemphase" ? { mode: "simultaneous", current: null, orderIdx: 0, order: [] } : null),
        autoPlayers: r.autoPlayers.slice(),
      });
      snap.code = r.code;
      snap.status = r.status;
      snap.roomName = r.name;
      return snap;
    }
    return {
      v: 1,
      kind: "room",
      code: r.code,
      roomName: r.name,
      status: r.status,
      phase: r.status,
      setupStage: r.setupStage,
      maxPlayers: r.maxPlayers,
      hasPassword: !!r.hasPassword,
      deadline: r.status === "setup" ? r.setupDeadline : null,
      seats: r.seats.map((s) => ({
        seatId: s.seatId, name: s.name, picture: s.picture,
        isHost: s.isHost, isAi: s.isAi, ready: s.ready, auto: s.auto,
        connected: s.isAi ? true : this.isConnected(s.seatId),
        setup: r.status === "setup"
          ? {
              wishes: !!(r.setupSubs[s.seatId] && r.setupSubs[s.seatId].wishes),
              genes: !!(r.setupSubs[s.seatId] && r.setupSubs[s.seatId].genes),
              spawn: !!(r.setupSubs[s.seatId] && r.setupSubs[s.seatId].spawn),
              career: r.assignment && r.assignment.assignment[s.seatId]
                ? r.assignment.assignment[s.seatId].career : null,
            }
          : null,
      })),
      assignment: r.assignment || null,
      result: null,
    };
  }

  privateFor(seat) {
    const r = this.room;
    if (!seat) return null;
    if ((r.status === "playing" || r.status === "ended") && this.state) {
      const engineId = this.engineIdOf(seat);
      const p = engineId && this.state.players.find((x) => x.id === engineId);
      if (!p) return null;
      return C.buildPrivate(this.state, p, r.notices[engineId] || []);
    }
    const sub = r.setupSubs[seat.seatId] || {};
    return {
      you: seat.seatId,
      name: seat.name,
      isHost: seat.isHost,
      setup: {
        wishes: sub.wishes || null,
        genes: sub.genes || null,
        spawn: sub.spawn || null,
        career: r.assignment && r.assignment.assignment[seat.seatId]
          ? r.assignment.assignment[seat.seatId] : null,
      },
    };
  }

  roomMessageFor(seat) {
    return {
      type: "room",
      version: this.room ? ++this.room.version : 0,
      snapshot: this.roomSnapshotFor(seat),
      private: seat ? this.privateFor(seat) : null,
      spectate: !seat,
    };
  }

  async broadcast() {
    if (!this.room) return;
    /* 公開快照全房共用一份（version 只跳一次）；private 逐座位 */
    const publicSnap = this.roomSnapshotFor(null);
    this.room.version += 1;
    const version = this.room.version;
    for (const ws of this.ctx.getWebSockets("watch")) {
      try {
        ws.send(JSON.stringify({ type: "room", version, snapshot: publicSnap, private: null, spectate: true }));
      } catch {}
    }
    for (const seat of this.room.seats) {
      if (seat.isAi) continue;
      const msg = JSON.stringify({
        type: "room", version, snapshot: publicSnap,
        private: this.privateFor(seat), spectate: false,
      });
      for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
        try { ws.send(msg); } catch {}
      }
    }
  }

  /* ── 階段計時（DO alarm）────────────────────────────────────── */
  async syncAlarm() {
    if (!this.room) return;
    let next = null;
    if (this.room.status === "setup" && this.room.setupDeadline) next = this.room.setupDeadline;
    if (this.room.status === "playing" && this.room.deadline) {
      next = next == null ? this.room.deadline : Math.min(next, this.room.deadline);
    }
    if (next != null) await this.ctx.storage.setAlarm(next);
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    if (!this.room) return;
    const r = this.room;
    const now = Date.now();
    if (r.status === "setup" && r.setupDeadline && now >= r.setupDeadline) {
      this.setupTimeout();
    } else if (r.status === "playing") {
      if (r.phase === "landing" && r.deadline && now >= r.deadline) this.beginRound1();
      else if (r.phase === "move" && r.roundDeadline && now >= r.roundDeadline) this.advanceMove();
      else if (r.phase === "decide" && r.deadline && now >= r.deadline) this.advanceDecide();
      else if (r.phase === "itemphase" && r.deadline && now >= r.deadline) {
        if (r.itemsMode === "sequential") this.passItemTurn();
        else this.advanceItems();
      } else if (r.phase === "resolution" && r.deadline && now >= r.deadline) this.nextRound();
    }
    await this.save();
    await this.broadcast();
    await this.syncAlarm();
  }
}
