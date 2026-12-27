/* ── RoomDO：一間房一個 Durable Object，房間狀態唯一權威 ─────────
 * 階段一（2026-12-17）：房主瀏覽器編排搬進 DO（vendor 引擎權威）。
 * 階段二（2026-12-18）：WS 層改吃「原版 LBR 客戶端協定」
 * （online.html：welcome{pid,token}／{t:'room',...} 快照／t 值訊息），
 * 引擎與編排沿用階段一；原版專屬流程（多輪志願分配、逐步 setup、
 * 行動順位制、旁白 narr）在本檔的對接層（lbr 狀態）實現，純轉換
 * 函式在 lbr-proto.js。舊 k 協定（本站前端／階段一測試）保留相容。
 * 契約：~/workspace/lbr-mirror-full/SNAPSHOT-CONTRACT.md
 * ──────────────────────────────────────────────────────────────── */
import { LS, E, C, B, D, serializeEngineState, rehydrateEngineState, roomSeed } from "./engine-host.js";
import { evaluateSiteAchv, siteDefId } from "./achv-defs-site.js";
import { identityFromRequest, authMode } from "./auth.js";
import {
  floorToClient, floorToVendor, itemToClient, itemToVendor,
  genesToClient, genesToVendor, cleanGeneDraft, geneDraftComplete,
  handToClient, bonusOf, genesDisplay, validChoices, runPickRound,
  roundSeed, roundCommit, buildNarr, annRowsFromBlocks, skillStub,
  careerToClient, careerToVendor, reportToClient,
} from "./lbr-proto.js";

const DEFAULT_TIMINGS = {
  setupMs: 3 * 60 * 1000,       /* 開局設定每輪／每步的寬限 */
  landingMs: 15 * 1000,         /* 落地戰宣讀（同舊 Host LANDING_MS） */
  moveMs: 10 * 60 * 1000,       /* 自由階段（同 FREE_PHASE_MS） */
  decideMs: 3 * 60 * 1000,      /* 行動階段每人（同 DECIDE_MS） */
  itemTurnMs: 3 * 60 * 1000,    /* 道具順位制每人（同 ITEM_TURN_MS） */
  itemsMs: 2 * 60 * 1000,       /* 道具同時制（同 ITEMS_MS） */
  resolutionMs: 3 * 60 * 1000,  /* 結算宣讀全程（同 RESOLUTION_TOTAL_MS） */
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
    if (!this.room.lbr) this.room.lbr = this.freshLbr();
    if (!this.room.chat) this.room.chat = { msgs: [], groups: {} };
    if (!this.room.tele) this.room.tele = {};
    const gameJson = await this.getChunked("game");
    if (gameJson) {
      const saved = JSON.parse(gameJson);
      this.state = rehydrateEngineState(saved);
    }
  }

  freshLbr() {
    return {
      /* setup v2 */
      pickRound: 0, pickSeed: "", pickCommit: "", reports: [],
      /* 對局對接 */
      plans: {},          /* engineId -> { route:[roomId], poison: floorClient } */
      bombs: {},          /* engineId -> roomId（火箭筒目標） */
      readyMap: {},       /* engineId -> bool（free 準備／ann 繼續，逐階段重置） */
      earlyDone: {},      /* engineId -> decideSub（自由階段提前行動完） */
      actOrder: [],       /* engineId[] 行動順位 */
      actIdx: 0,
      actSubs: {},        /* engineId -> decideSub（本輪已收） */
      pendingFunc: {},    /* engineId -> {controlChoice?|geneRealloc?} */
      pendingSkill: {},   /* engineId -> skillUse（vendor 形狀） */
      pendingFx: {},      /* engineId -> {adrenaline, useRecycler} */
      trades: [],         /* 原版交易（客戶端形狀，no 為座位號） */
      vendorTrades: {},   /* engineId -> {targetId, give[], want[]} 待 decide 併入 */
      tradeSeq: 0,
      tradeMsg: {},       /* engineId -> string */
      itemAcc: {},        /* engineId -> [{itemId, brew?, targetId?}] 道具階段累積 */
      useTrack: {},       /* engineId -> {pill, adren, dice: []} */
      annMap: {},         /* round -> ann entry（客戶端形狀） */
      narr: null,
      hist: { routes: {}, gas: {}, pure: {} },  /* final 戰報地圖用 */
      roundStart: {},     /* engineId -> 本輪起點房 */
      gasLog: {},         /* engineId -> [{round, dmg, immune, note}] */
      lastSeenHuman: Date.now(),
    };
  }

  async save() {
    if (!this.room) return;
    const doc = { ...this.room };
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
    const host = seats.find((s) => s.isHost);
    return {
      code: r.code,
      name: r.name,
      hostName: host ? host.name : "",
      host: host ? host.name : "",          /* 原版列表欄位 */
      locked: !!r.hasPassword,              /* 原版列表欄位 */
      players: seats.length,
      humans: seats.filter((s) => !s.isAi).length,
      aiCount: seats.filter((s) => s.isAi).length,
      maxPlayers: r.maxPlayers,
      status: r.status,
      phase: r.status === "playing" || r.status === "ended" ? "playing" : r.status,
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
      /* 👀 看同房玩家的獎章牆（原版 12/23）：GET /wall/<座位編號> →
       * 座位的帳號 sub 去 LobbyDO 讀牆面；無帳號／無牆回空陣列。 */
      const wallMatch = url.pathname.match(/^\/wall\/(\d+)$/);
      if (wallMatch && request.method === "GET") {
        if (!this.room) return Response.json({ ok: false, error: "房間不存在" }, { status: 404 });
        const seat = this.room.seats.find((s) => s.no === (wallMatch[1] | 0));
        if (!seat || !seat.sub) return Response.json({ ok: true, wall: [] });
        try {
          const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
          const res = await stub.fetch("https://lobby/data", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ op: "wall_get", sub: seat.sub }),
          });
          const data = await res.json();
          return Response.json({ ok: true, wall: (data && data.wall) || [] });
        } catch {
          return Response.json({ ok: true, wall: [] });
        }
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
    /* 原版流程：POST 只建空房，房主是第一位 WS 加入者。
     * 階段一相容：body.host 有身分時先建房主座位（claim 時輪換 token）。 */
    const seats = [];
    let hostSeat = null;
    if (body.host && body.host.sub) {
      hostSeat = this.newSeat({
        sub: body.host.sub, name: body.host.name, picture: body.host.picture, isHost: true,
      });
      seats.push(hostSeat);
    }
    this.room = {
      code,
      name: String(body.name || "").trim().slice(0, 24) || "LBR 房間",
      mode: body.mode === "normal" ? "normal" : "pro",
      maxPlayers,
      hasPassword: !!password,
      passwordHash: password ? C.sha256Hex(`${code}:${password}`) : null,
      createdAt,
      seed: roomSeed(code, createdAt),
      status: "lobby",
      seats,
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
      lbr: this.freshLbr(),
      chat: { msgs: [], groups: {} },   /* 聊天（lbr-chat.js 協定）：近 200 則＋群組 */
      tele: {},                          /* engineId -> 成就遙測（逐回合快照累積） */
      resultRecorded: false,             /* 局終是否已送 LobbyDO 記錄 */
    };
    await this.save();
    const out = { ok: true, code };
    if (hostSeat) { out.seatId = hostSeat.seatId; out.resumeToken = hostSeat.resumePlain; }
    return Response.json(out);
  }

  newSeat({ sub, name, picture, isHost = false, isAi = false }) {
    const resumePlain = hex(24);
    const no = (this.room ? this.room.seats.reduce((m, s) => Math.max(m, s.no || 0), 0) : 0) + 1;
    return {
      seatId: "u" + hex(4),
      no,
      sub: sub ? String(sub).slice(0, 64) : null,
      name: isAi ? String(name || "AI") : cleanName(name),
      picture: String(picture || ""),
      isHost: !!isHost,
      isAi: !!isAi,
      ready: !!isAi,
      auto: false,
      resumeHash: C.sha256Hex(resumePlain),
      resumePlain, /* 只在建立當下回傳一次；存檔前會被拿掉 */
    };
  }

  /* setup v2 的每座位狀態（存 setupSubs[seatId]，JSON 可序列化） */
  sub2(seat) {
    const r = this.room;
    const s = (r.setupSubs[seat.seatId] = r.setupSubs[seat.seatId] || {});
    if (!s.v2) {
      s.v2 = {
        choices: [], confirmed: false, prof: null,
        stepIdx: -1,           /* -1=未進步驟；0..=steps 下標；>=len=done */
        geneDraft: null, spawnPick: null,
        wishes: null, genes: null, spawn: null,   /* 舊協定相容欄位 */
      };
    }
    return s.v2;
  }

  /* ══ WebSocket（原版協定為主、舊協定相容）══════════════════════
   * 連線 query：
   *   原版：?watch=1&pw= ／ ?pid=&token=（resume）／ ?name=&pw=（加入）
   *   相容：?mode=join|resume|watch&t=&seat=&rt=&devSub=&devName=
   *   加固（staging 2026-12-19）：jwt 模式下 join 與 watch 都必須帶
   *   ?t=（Pages /auth/ws-token 簽發的短效 token）；resume 仍走
   *   pid+resumeToken 座位憑證（join 時已驗身分才發），不受影響。
   * welcome：{t:'welcome', pid, token}（觀戰 {t:'welcome', watch:1}）
   * 快照：{t:'room', ...原版欄位, snapshot:舊快照, private:舊private}
   * ═══════════════════════════════════════════════════════════════ */
  async handleWsUpgrade(request) {
    if (!this.room) return new Response("room not found", { status: 404 });
    const url = new URL(request.url);
    const q = url.searchParams;
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const isWatch = q.get("watch") === "1" || q.get("mode") === "watch";
    /* 加固（staging 2026-12-19）：jwt 模式（有設 WS_AUTH_SECRET）下，
     * 觀戰也要先驗 ?t= 身分 token；dev-open 維持原本免身分觀戰。 */
    const jwtMode = authMode(this.env) === "jwt";

    if (isWatch) {
      if (jwtMode && !(await identityFromRequest(request, this.env))) {
        return this.rejectWs(pair, "請先登入網站再觀戰");
      }
      if (this.room.hasPassword) {
        const pw = q.get("pw") || "";
        if (C.sha256Hex(`${this.room.code}:${pw}`) !== this.room.passwordHash) {
          return this.rejectWs(pair, "房間密碼錯誤");
        }
      }
      server.serializeAttachment({ role: "watch" });
      this.ctx.acceptWebSocket(server, ["watch"]);
      server.send(JSON.stringify({ t: "welcome", type: "welcome", watch: 1, role: "watch", code: this.room.code }));
      server.send(JSON.stringify(this.roomMessageFor(null)));
      await this.notifyLobby();
      return new Response(null, { status: 101, webSocket: client });
    }

    /* resume：pid+token（原版）或 seat+rt（舊） */
    const pid = q.get("pid") || q.get("seat") || "";
    const token = q.get("token") || q.get("rt") || "";
    if (pid && token) {
      const seat = this.room.seats.find((s) => s.seatId === pid);
      if (!seat || seat.isAi || C.sha256Hex(token) !== seat.resumeHash) {
        return this.rejectWs(pair, "座位憑證不正確，請重新加入");
      }
      this.attachSeat(server, seat);
      server.send(JSON.stringify({
        t: "welcome", type: "welcome", pid: seat.seatId, token,
        seatId: seat.seatId, code: this.room.code, resumed: true, role: "seat",
        acct: !!seat.sub,
      }));
      server.send(JSON.stringify(this.roomMessageFor(seat)));
      this.sendChatHist(server, seat);
      return new Response(null, { status: 101, webSocket: client });
    }

    /* join：name（原版）或身分（jwt/dev，舊流程）
     * 加固（staging 2026-12-19）：name-only 匿名加入只在 dev-open 保留；
     * jwt 模式必須帶有效 ?t= token，否則下面 identity 為 null → 401。 */
    let identity = await identityFromRequest(request, this.env);
    const nameParam = q.get("name");
    if (!identity && nameParam && !jwtMode) {
      identity = { sub: null, name: cleanName(nameParam), picture: "" };
    }
    if (!identity) return new Response("unauthorized", { status: 401 });

    /* 密碼先驗（錯誤要走 error 訊息，不要讓客戶端無限重連） */
    if (this.room.hasPassword) {
      const pw = q.get("pw") || "";
      if (C.sha256Hex(`${this.room.code}:${pw}`) !== this.room.passwordHash) {
        return this.rejectWs(pair, "房間密碼錯誤");
      }
    }

    /* POST 先建的房主座位：同身分或「唯一未連線座位」時 claim */
    let seat = null;
    if (identity.sub) {
      seat = this.room.seats.find((s) => !s.isAi && s.sub === identity.sub) || null;
    }
    if (!seat && this.room.status === "lobby" && this.room.seats.length === 1) {
      const only = this.room.seats[0];
      if (only.isHost && !only.sub && !this.isConnected(only.seatId)) seat = only;
      else if (only.isHost && only.sub && !identity.sub && !this.isConnected(only.seatId)) seat = only;
    }
    if (seat) {
      /* claim：輪換 resume token（舊 POST 回傳的那顆作廢） */
      const plain = hex(24);
      seat.resumeHash = C.sha256Hex(plain);
      if (identity.sub && !seat.sub) seat.sub = identity.sub;
      this.attachSeat(server, seat);
      server.send(JSON.stringify({
        t: "welcome", type: "welcome", pid: seat.seatId, token: plain,
        seatId: seat.seatId, code: this.room.code, resumed: true, role: "seat", resumeToken: plain,
        acct: !!seat.sub,
      }));
      server.send(JSON.stringify(this.roomMessageFor(seat)));
      this.sendChatHist(server, seat);
      await this.save();
      await this.broadcast();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (this.room.status !== "lobby") {
      return this.rejectWs(pair, "遊戲已經開始，無法加入（可以觀戰）");
    }
    if (this.room.seats.length >= this.room.maxPlayers) {
      return this.rejectWs(pair, "房間已滿");
    }
    seat = this.newSeat({
      sub: identity.sub, name: identity.name, picture: identity.picture,
      isHost: this.room.seats.length === 0,
    });
    this.room.seats.push(seat);
    if (this.room.seats.length === 1) {
      this.room.name = this.room.name === "LBR 房間" ? `${seat.name}的房間` : this.room.name;
    }
    const plain = seat.resumePlain;
    this.attachSeat(server, seat);
    server.send(JSON.stringify({
      t: "welcome", type: "welcome", pid: seat.seatId, token: plain,
      seatId: seat.seatId, code: this.room.code, role: "seat", resumeToken: plain,
      acct: !!seat.sub,
    }));
    this.sendChatHist(server, seat);
    delete seat.resumePlain;
    await this.save();
    await this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  /* 先 accept 再送 error 並關閉：原版客戶端靠 error 訊息顯示原因，
   * 直接拒絕升級只會讓它無限重連。 */
  rejectWs(pair, message) {
    const [client, server] = Object.values(pair);
    server.serializeAttachment({ role: "reject" });
    this.ctx.acceptWebSocket(server, []);
    try { server.send(JSON.stringify({ t: "error", type: "error", message, error: message })); } catch {}
    try { server.close(4001, message); } catch {}
    return new Response(null, { status: 101, webSocket: client });
  }

  attachSeat(server, seat) {
    for (const old of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
      try { old.close(4000, "replaced"); } catch {}
    }
    server.serializeAttachment({ role: "seat", seatId: seat.seatId });
    this.ctx.acceptWebSocket(server, [`seat:${seat.seatId}`]);
    if (this.room) this.room.lbr.lastSeenHuman = Date.now();
  }

  seatOf(ws) {
    const att = ws.deserializeAttachment() || {};
    if (att.role !== "seat" || !this.room) return null;
    return this.room.seats.find((s) => s.seatId === att.seatId) || null;
  }

  isConnected(seatId) {
    return this.ctx.getWebSockets(`seat:${seatId}`).length > 0;
  }

  async webSocketMessage(ws, message) {
    if (!this.room) return;
    const raw = String(message);
    if (raw === "ping") {           /* 原版心跳：純文字 ping → pong */
      try { ws.send("pong"); } catch {}
      return;
    }
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== "object") return;
    const kind = String(msg.t || msg.k || msg.kind || "");
    if (kind === "ping") {
      try { ws.send(JSON.stringify({ type: "pong", t: Date.now() })); } catch {}
      return;
    }
    const att = ws.deserializeAttachment() || {};
    if (att.role === "watch") return; /* 觀戰唯讀 */
    const seat = this.seatOf(ws);
    if (!seat) return;
    if (kind === "chat" || kind === "chat_group" || kind === "chat_leave") {
      /* 聊天自有 fan-out，不觸發整房 broadcast；持久化在 handleChat 內做 */
      try { await this.handleChat(seat, kind, msg); } catch (e) { this.chatErr(seat, String((e && e.message) || e)); }
      return;
    }
    try {
      if (msg.t) await this.handleTMessage(seat, kind, msg);
      else await this.handleSeatMessage(seat, kind, msg);
    } catch (e) {
      this.err(seat, String((e && e.message) || e));
    }
    if (!this.room) return; /* 可能已解散 */
    await this.save();
    await this.broadcast();
    await this.syncAlarm();
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    if (!this.room) return;
    if (att.role === "watch") { await this.notifyLobby(); return; }
    if (att.role === "seat") await this.broadcast();
  }

  async webSocketError(ws) {
    try { ws.close(1011, "error"); } catch {}
  }

  err(seat, message) {
    for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
      try { ws.send(JSON.stringify({ t: "error", type: "error", message, error: message })); } catch {}
    }
  }

  closeSeatSockets(seat, code, reason) {
    for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
      try { ws.close(code, reason); } catch {}
    }
  }

  /* ══ 大廳操作（新舊協定共用）══════════════════════════════════ */
  opReady(seat, on) {
    if (this.room.status !== "lobby") return this.err(seat, "遊戲已開始");
    seat.ready = on == null ? !seat.ready : !!on;
  }

  opStart(seat) {
    const r = this.room;
    if (r.status !== "lobby") return this.err(seat, "遊戲已開始");
    if (!seat.isHost) return this.err(seat, "只有房主可以開始");
    if (r.seats.length < 2) return this.err(seat, "至少需要 2 位玩家");
    if (r.seats.some((s) => !s.isHost && !s.ready)) return this.err(seat, "還有人未準備");
    this.beginSetup();
  }

  opKick(seat, targetNo) {
    const r = this.room;
    if (r.status !== "lobby") return this.err(seat, "遊戲中不能踢人");
    if (!seat.isHost) return this.err(seat, "只有房主可以踢人");
    const target = r.seats.find((s) => s.no === (targetNo | 0));
    if (!target || target.seatId === seat.seatId) return this.err(seat, "找不到要踢的玩家");
    r.seats = r.seats.filter((s) => s.seatId !== target.seatId);
    delete r.setupSubs[target.seatId];
    for (const ws of this.ctx.getWebSockets(`seat:${target.seatId}`)) {
      try { ws.send(JSON.stringify({ t: "kicked", type: "kicked" })); } catch {}
    }
    this.closeSeatSockets(target, 4003, "kicked");
  }

  async opLeave(seat) {
    const r = this.room;
    if (r.status !== "lobby") return this.err(seat, "遊戲中不能離開（可直接關閉頁面）");
    const wasHost = seat.isHost;
    r.seats = r.seats.filter((s) => s.seatId !== seat.seatId);
    delete r.setupSubs[seat.seatId];
    this.closeSeatSockets(seat, 4002, "left");
    if (!r.seats.length) return this.dissolve("empty");
    if (wasHost) {
      const next = r.seats.find((s) => !s.isAi) || r.seats[0];
      next.isHost = true;
      next.ready = true;
    }
  }

  opAddBot(seat, name) {
    const r = this.room;
    if (r.status !== "lobby") return this.err(seat, "遊戲已開始");
    if (!seat.isHost) return this.err(seat, "只有房主可以加電腦");
    if (r.seats.length >= r.maxPlayers) return this.err(seat, "房間已滿");
    const bot = this.newSeat({ isAi: true, name: name || "電腦" });
    r.seats.push(bot);
  }

  async dissolve(reason) {
    for (const seat of this.room.seats) {
      for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
        try { ws.send(JSON.stringify({ t: "deleted", type: "deleted", reason })); } catch {}
      }
      this.closeSeatSockets(seat, 4004, "deleted");
    }
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      await stub.fetch("https://lobby/del", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: this.room.code }),
      });
    } catch {}
    this.room = null;
    this.state = null;
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
  }

  /* ══ Setup v2：多輪志願 → 基因 → 出生地（原版流程）═══════════ */
  beginSetup() {
    const r = this.room;
    r.status = "setup";
    r.setupStage = "pick";
    r.lbr.reports = [];
    r.lbr.pickRound = 1;
    for (const seat of r.seats) {
      const s2 = this.sub2(seat);
      s2.choices = []; s2.confirmed = false; s2.prof = null;
      s2.stepIdx = -1; s2.geneDraft = null; s2.spawnPick = null;
      s2.wishes = null; s2.genes = null; s2.spawn = null;
    }
    this.openPickRound();
  }

  openPickRound() {
    const r = this.room;
    const L = r.lbr;
    L.pickSeed = roundSeed(r.seed, r.code, L.pickRound);
    L.pickCommit = roundCommit(L.pickSeed);
    for (const seat of r.seats) {
      const s2 = this.sub2(seat);
      if (s2.prof) continue;
      s2.choices = []; s2.confirmed = false;
      if (seat.isAi) {
        const taken = this.takenProfs();
        s2.choices = this.botWishes(taken);
        s2.confirmed = true;
      }
    }
    r.setupDeadline = Date.now() + r.timings.setupMs;
    this.maybeRunPickRound();
  }

  takenProfs() {
    const taken = new Set();
    for (const seat of this.room.seats) {
      const s2 = this.sub2(seat);
      if (s2.prof) taken.add(s2.prof);
    }
    return taken;
  }

  maybeRunPickRound() {
    const r = this.room;
    if (r.setupStage !== "pick") return;
    const unbound = r.seats.filter((s) => !this.sub2(s).prof);
    if (!unbound.length) return this.enterSteps();
    if (unbound.some((s) => !this.sub2(s).confirmed)) return;
    const players = unbound.map((s) => {
      const s2 = this.sub2(s);
      return { pid: s.seatId, no: s.no, name: s.name, choices: s2.choices.slice() };
    });
    const { bound, report } = runPickRound({ seed: r.lbr.pickSeed, round: r.lbr.pickRound, players });
    r.lbr.reports.push(report);
    for (const seat of r.seats) {
      if (bound[seat.seatId]) this.sub2(seat).prof = bound[seat.seatId];
    }
    if (r.seats.every((s) => this.sub2(s).prof)) return this.enterSteps();
    r.lbr.pickRound += 1;
    if (r.lbr.pickRound > 30) {
      /* 防呆：剩餘職業隨機補滿（理論上 3 志願×多輪不會走到） */
      const taken = this.takenProfs();
      const left = D.CAREERS.map((c) => c.id).filter((id) => !taken.has(id));
      for (const seat of r.seats) {
        const s2 = this.sub2(seat);
        if (!s2.prof && left.length) s2.prof = left.shift();
      }
      return this.enterSteps();
    }
    this.openPickRound();
  }

  enterSteps() {
    const r = this.room;
    r.setupStage = "steps";
    for (const seat of r.seats) {
      const s2 = this.sub2(seat);
      s2.stepIdx = 0;
      if (seat.isAi) this.autoCompleteSteps(seat);
    }
    r.setupDeadline = Date.now() + r.timings.setupMs;
    this.maybeBuildGame();
  }

  setupSteps() { return ["gene", "start"]; }

  spawnOptionsFor(seat) {
    const s2 = this.sub2(seat);
    if (s2.prof === "gene_freak") return ["201"];
    return D.SPAWN_POINTS.map((sp) => sp.id);
  }

  autoCompleteSteps(seat) {
    const s2 = this.sub2(seat);
    if (!s2.geneDraft) {
      const genes = genesToVendor(s2.genes) || C.autoGenes(this.setupRng());
      s2.geneDraft = genesToClient(genes);
    }
    if (!s2.spawnPick) {
      const opts = this.spawnOptionsFor(seat);
      s2.spawnPick = opts[Math.floor(this.setupRng()() * opts.length)] || opts[0];
    }
    s2.stepIdx = this.setupSteps().length;
  }

  maybeBuildGame() {
    const r = this.room;
    if (r.setupStage !== "steps") return;
    if (!r.seats.every((s) => this.sub2(s).stepIdx >= this.setupSteps().length)) return;
    this.buildGame();
  }

  /* 舊協定相容：career（=pick+confirm）、genes（=gene+room_pick+done） */
  legacyCareer(seat, msg) {
    const r = this.room;
    if (r.status !== "setup" || r.setupStage !== "pick") return;
    const s2 = this.sub2(seat);
    if (s2.prof) return;
    const wishes = Array.isArray(msg.wishes) ? msg.wishes : msg.choices;
    const v = validChoices(wishes, this.takenProfs());
    if (!v) return this.err(seat, "志願不正確");
    s2.choices = v;
    s2.wishes = v;
    s2.confirmed = true;
    this.maybeRunPickRound();
  }

  legacyGenes(seat, msg) {
    const r = this.room;
    if (r.status !== "setup" || r.setupStage !== "steps") return;
    const s2 = this.sub2(seat);
    /* 舊協定 genes 是 vendor 欄位（might/speed/weight）；帶 str/spd/wgt 時才轉名 */
    const genes = msg.genes && msg.genes.might != null
      ? { might: Math.round(Number(msg.genes.might)), speed: Math.round(Number(msg.genes.speed)), weight: Math.round(Number(msg.genes.weight)) }
      : genesToVendor(msg.genes);
    if (genes && !C.validGenes(genes)) return this.err(seat, "基因配點不正確");
    if (genes) s2.geneDraft = genesToClient(genes);
    if (msg.spawn && this.spawnOptionsFor(seat).includes(String(msg.spawn))) s2.spawnPick = String(msg.spawn);
    s2.genes = msg.genes || null;
    s2.spawn = msg.spawn || null;
    if (!s2.geneDraft) return this.err(seat, "基因配點不正確");
    if (!s2.spawnPick) s2.spawnPick = this.spawnOptionsFor(seat)[0];
    s2.stepIdx = this.setupSteps().length;
    this.maybeBuildGame();
  }

  setupTimeout() {
    const r = this.room;
    if (r.status !== "setup") return;
    if (r.setupStage === "pick") {
      for (const seat of r.seats) {
        const s2 = this.sub2(seat);
        if (!s2.prof && !s2.confirmed) {
          if (!s2.choices.length) s2.choices = this.botWishes(this.takenProfs());
          s2.confirmed = true;
        }
      }
      this.maybeRunPickRound();
      if (r.setupStage === "pick") { r.setupDeadline = Date.now() + r.timings.setupMs; return; }
    }
    if (r.setupStage === "steps") {
      for (const seat of r.seats) {
        const s2 = this.sub2(seat);
        if (s2.stepIdx < this.setupSteps().length) this.autoCompleteSteps(seat);
      }
      this.maybeBuildGame();
      if (r.status === "setup") r.setupDeadline = Date.now() + r.timings.setupMs;
    }
  }

  /* ══ 原版 t 協定路由 ═══════════════════════════════════════════ */
  async handleTMessage(seat, kind, msg) {
    const r = this.room;
    const L = r.lbr;
    switch (kind) {
      /* ── 大廳 ── */
      case "ready": this.opReady(seat, msg.on); return;
      case "start": this.opStart(seat); return;
      case "kick": this.opKick(seat, msg.no); return;
      case "leave": await this.opLeave(seat); return;
      case "add_bot": this.opAddBot(seat, typeof msg.name === "string" ? cleanName(msg.name) : "電腦"); return;
      case "close_room": {
        if (!seat.isHost) return this.err(seat, "只有房主可以關閉房間");
        if (r.status !== "lobby") return this.err(seat, "遊戲已開始");
        return this.dissolve("closed");
      }
      /* ── Setup ── */
      case "pick": {
        if (r.status !== "setup" || r.setupStage !== "pick") return;
        const s2 = this.sub2(seat);
        if (s2.prof) return;
        if (s2.confirmed) return this.err(seat, "已確定，要改請先解除確定");
        const mapped = Array.isArray(msg.choices) ? msg.choices.map(careerToVendor) : null;
        if (!mapped || mapped.some((x) => !x)) return this.err(seat, "志願不正確（限剩餘職業、最多 3 個）");
        const v = validChoices(mapped, this.takenProfs());
        if (!v) return this.err(seat, "志願不正確（限剩餘職業、最多 3 個）");
        s2.choices = v;
        return;
      }
      case "confirm": {
        if (r.status !== "setup" || r.setupStage !== "pick") return;
        const s2 = this.sub2(seat);
        if (s2.prof) return;
        if (msg.on && !s2.choices.length) return this.err(seat, "先選志願再確定");
        s2.confirmed = !!msg.on;
        if (s2.confirmed) this.maybeRunPickRound();
        return;
      }
      case "gene": {
        if (r.status !== "setup" || r.setupStage !== "steps") return;
        const s2 = this.sub2(seat);
        if (this.setupSteps()[s2.stepIdx] !== "gene") return;
        const d = cleanGeneDraft(msg.gene);
        if (!d) return this.err(seat, "基因數值不正確");
        s2.geneDraft = d;
        return;
      }
      case "room_pick": {
        if (r.status !== "setup" || r.setupStage !== "steps") return;
        const s2 = this.sub2(seat);
        if (this.setupSteps()[s2.stepIdx] !== "start") return;
        const room = String(msg.room || "");
        if (!this.spawnOptionsFor(seat).includes(room)) return this.err(seat, "出生地不正確");
        s2.spawnPick = room;
        return;
      }
      case "step_ok": {
        if (r.status !== "setup" || r.setupStage !== "steps") return;
        const s2 = this.sub2(seat);
        const steps = this.setupSteps();
        const cur = steps[s2.stepIdx];
        if (cur === "gene") {
          if (!geneDraftComplete(s2.geneDraft, s2.prof)) {
            return this.err(seat, s2.prof === "gene_freak" ? "基因合計要 10 點" : "基因合計要 10 點、速度至少 1");
          }
        } else if (cur === "start") {
          if (!s2.spawnPick) return this.err(seat, "先選出生地");
        } else return;
        s2.stepIdx += 1;
        this.maybeBuildGame();
        return;
      }
      case "step_back": {
        if (r.status !== "setup" || r.setupStage !== "steps") return;
        const s2 = this.sub2(seat);
        s2.stepIdx = Math.max(0, s2.stepIdx - 1);
        return;
      }
      /* ── 對局（引擎編排在下方 op* 函式）── */
      case "g_plan": return this.opPlan(seat, msg);
      case "g_ready": return this.opGameReady(seat, msg);
      case "g_auto": {
        seat.auto = !!msg.on;
        if (this.state) this.flagAuto();
        return;
      }
      case "g_done": return this.opGameDone(seat, msg);
      case "g_pay": return this.opPay(seat, msg);
      case "g_draw": return this.opDraw(seat, msg);
      case "g_keep": return this.opKeep(seat, msg);
      case "g_drop": return this.opDrop(seat, msg);
      case "g_gold": return this.opGold(seat, msg);
      case "g_exchange": return this.opExchange(seat, msg);
      case "g_recycle": return this.opRecycle(seat, msg);
      case "g_rocket": return this.opRocket(seat, msg);
      case "g_use_done": return this.opUseDone(seat, msg);
      case "g_seqmode": return this.opSeqMode(seat, msg);
      case "g_swap": return this.opSwap(seat, msg);
      case "g_trade": return this.opTradeOpen(seat, msg);
      case "g_trade_set": return this.opTradeSet(seat, msg);
      case "g_trade_ok": return this.opTradeOk(seat, msg);
      case "g_trade_no": return this.opTradeNo(seat, msg);
      case "g_func": return this.opFunc(seat, msg);
      case "g_pill": return this.opPill(seat, msg);
      case "g_adren": return this.opAdren(seat, msg);
      case "g_air": return this.opAir(seat, msg);
      case "g_pick202": return this.opPick202(seat, msg);
      case "g_cheat": return this.opCheat(seat, msg);
      case "g_cheat_item": return this.opCheatItem(seat, msg);
      case "g_lucky": return this.opLucky(seat, msg);
      case "g_wine": return this.opWine(seat, msg);
      case "g_skill": return this.opSkill(seat, msg);
      default: return;
    }
  }

  /* ══ 引擎對應（engineId ↔ seat）═══════════════════════════════ */
  engineIdOf(seat) { return seat && seat.seatId ? this.room.maps && this.room.maps[seat.seatId] : null; }
  seatByEngineId(id) {
    if (!this.room.maps) return null;
    const sid = Object.keys(this.room.maps).find((k) => this.room.maps[k] === id);
    return sid ? this.room.seats.find((s) => s.seatId === sid) || null : null;
  }
  enginePlayer(id) { return this.state ? this.state.players.find((p) => p.id === id) || null : null; }
  myPlayer(seat) { const id = this.engineIdOf(seat); return id ? this.enginePlayer(id) : null; }
  seatNoByEngineId(id) { const s = this.seatByEngineId(id); return s ? s.no : 0; }
  noToEngineId(no) {
    const seat = this.room.seats.find((s) => s.no === (no | 0));
    return seat ? this.engineIdOf(seat) : null;
  }

  inGame(seat) {
    return this.state && (this.room.status === "playing" || this.room.status === "ended");
  }

  /* 託管旗標：離線或 auto 的真人，其引擎輸入在結算時用 AI 產生 */
  flagAuto() {
    if (!this.state) return;
    const auto = new Set(this.room.autoPlayers || []);
    for (const seat of this.room.seats) {
      if (seat.isAi) continue;
      const id = this.engineIdOf(seat);
      if (!id) continue;
      if (seat.auto || !this.isConnected(seat.seatId)) auto.add(id);
      else auto.delete(id);
    }
    this.room.autoPlayers = [...auto];
  }

  /* ── g_plan：路徑＋毒氣投票草稿（free 階段隨時可改）── */
  opPlan(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p || p.isShadow) return;
    if (this.room.phase !== "move") return;
    const plan = this.room.lbr.plans[id] || (this.room.lbr.plans[id] = { route: [], poison: null });
    if (Array.isArray(msg.route)) {
      plan.route = msg.route.filter((x) => typeof x === "string" && D.ROOM_MAP.has(x)).slice(0, 12);
    }
    if (typeof msg.poison === "string") {
      plan.poison = D.FLOOR_ORDER.includes(floorToVendor(msg.poison)) || msg.poison === "" ? msg.poison : plan.poison;
    }
  }

  /* ── g_ready：free 階段=準備完畢；ann 階段=旁白看完 ── */
  opGameReady(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    if (!id) return;
    const r = this.room;
    if (r.phase === "move") {
      r.lbr.readyMap[id] = msg.on == null ? true : !!msg.on;
      if (this.allHumansReady()) this.advanceMove();
    } else if (r.phase === "landing" || r.phase === "resolution") {
      r.lbr.readyMap[id] = true;
      if (this.allHumansReady()) {
        if (r.phase === "landing") this.beginRound1();
        else this.nextRound();
      }
    }
  }

  allHumansReady() {
    const r = this.room;
    for (const seat of r.seats) {
      if (seat.isAi || seat.auto || !this.isConnected(seat.seatId)) continue;
      const id = this.engineIdOf(seat);
      if (id && !r.lbr.readyMap[id]) return false;
    }
    return true;
  }

  /* ── g_done：act 階段送出本輪決定；free 階段=提前行動完畢 ── */
  opGameDone(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    if (!id) return;
    const r = this.room;
    if (r.phase === "move") {
      /* 自由階段提前行動：只接受目前順位第一位（與原版 actor 邏輯一致） */
      const order = r.lbr.actOrder.length ? r.lbr.actOrder : (this.state.order || this.state.players.map((p) => p.id));
      const first = order.find((x) => !r.lbr.earlyDone[x] && !r.lbr.actSubs[x]);
      if (first !== id) return this.err(seat, "還沒輪到你行動");
      r.lbr.earlyDone[id] = this.buildDecideSub(id);
      return;
    }
    if (r.phase !== "decide") return;
    if (this.currentActor() !== id) return this.err(seat, "還沒輪到你行動");
    r.lbr.actSubs[id] = this.buildDecideSub(id);
    this.advanceActor();
  }

  currentActor() {
    const L = this.room.lbr;
    return L.actOrder[L.actIdx] || null;
  }

  /* 把 adapter 累積的零碎輸入組成 vendor decide */
  buildDecideSub(id) {
    const r = this.room;
    const L = r.lbr;
    const p = this.enginePlayer(id);
    const sub = {};
    const plan = L.plans[id];
    if (plan && plan.poison) {
      const f = floorToVendor(plan.poison);
      if (f) sub.gasVote = f;
    }
    if (L.bombs[id]) sub.rocketTarget = L.bombs[id];
    const fx = L.pendingFx[id];
    if (fx) {
      if (fx.adrenaline) sub.adrenaline = true;
      if (fx.useRecycler) sub.useRecycler = true;
    }
    const fn = L.pendingFunc[id];
    if (fn) {
      if (fn.controlChoice) sub.controlChoice = fn.controlChoice;
      if (fn.geneRealloc) sub.geneRealloc = fn.geneRealloc;
    }
    if (L.pendingSkill[id]) sub.skillUse = L.pendingSkill[id];
    if (L.vendorTrades[id]) sub.trade = L.vendorTrades[id];
    if (p) {
      const session = this.pendingDrawSession(id);
      if (session) sub.drawChoice = { keep: session.keep.slice() };
    }
    /* 一次性輸入用完即清 */
    delete L.pendingFx[id];
    delete L.pendingFunc[id];
    delete L.pendingSkill[id];
    delete L.vendorTrades[id];
    return sub;
  }

  /* 行動順位推進：跳過 bot／託管／已提前完成者，輪到真人就停 */
  advanceActor() {
    const r = this.room;
    const L = r.lbr;
    while (L.actIdx < L.actOrder.length) {
      const id = L.actOrder[L.actIdx];
      if (L.actSubs[id] || L.earlyDone[id]) { L.actIdx += 1; continue; }
      const seat = this.seatByEngineId(id);
      const p = this.enginePlayer(id);
      if (!seat || seat.isAi || seat.auto || !this.isConnected(seat.seatId) || !p || p.isShadow) {
        L.actIdx += 1;
        continue;
      }
      r.deadline = Date.now() + r.timings.decideMs;
      return; /* 等這位真人 g_done */
    }
    this.finishAct();
  }

  actTimeout() {
    const r = this.room;
    if (r.phase !== "decide") return;
    const id = this.currentActor();
    if (id && !r.lbr.actSubs[id]) r.lbr.actSubs[id] = this.buildDecideSub(id);
    this.advanceActor();
  }

  finishAct() {
    const r = this.room;
    const L = r.lbr;
    const decides = {};
    for (const p of this.state.players) {
      decides[p.id] = L.actSubs[p.id] || L.earlyDone[p.id] || {};
    }
    r.subs.decide = decides;
    L.actSubs = {};
    L.earlyDone = {};
    this.advanceDecide();
  }

  /* ── g_pay：引擎在判定 supplies 步自動結算水糧，這裡只收草稿 ── */
  opPay(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    if (!id) return;
    const pay = { water: Math.max(0, msg.water | 0), rice: Math.max(0, msg.rice | 0) };
    this.room.lbr["pay_" + id] = pay;
  }

  /* ── 抽卡 session（原版互動式抽卡；引擎自動抽，adapter 補互動）──
   * 進功能房時引擎已自動抽卡入袋（applyRoomEntry）。原版流程是
   * 抽出→選保留。這裡用 pending session 表示「剛抽到、待確認」：
   * g_draw 產生一張 session 卡（從玩家手牌中尚未確認的最新卡），
   * g_keep 決定保留集合，其餘在下一次 decide 以 drawChoice 丟棄。
   * 引擎沒有等價的延遲入袋機制 → 差異記錄在契約文件。          */
  pendingDrawSession(id) {
    return this.room.lbr["draw_" + id] || null;
  }
  opDraw(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    if (this.pendingDrawSession(id)) return this.err(seat, "先處理手上的抽卡");
    const hand = handToClient(p);
    if (!hand.length) return this.err(seat, "沒有可抽的卡");
    const card = hand[hand.length - 1];
    this.room.lbr["draw_" + id] = { cards: [card], keep: [card], recycled: [] };
    if (p) p.session = { cards: [card], keep: [card], recycled: [] };
  }
  opKeep(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    const s = this.pendingDrawSession(id);
    if (!s) return;
    const keep = Array.isArray(msg.keep) ? msg.keep.filter((k) => typeof k === "string") : [];
    s.keep = keep;
    if (p) p.session = { cards: s.cards.slice(), keep: keep.slice(), recycled: (s.recycled || []).slice() };
  }

  /* ── 手牌操作（即時生效，用引擎公開 API）── */
  opDrop(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    /* 新版客戶端（12/23）：{keys:[...]} 一次丟多件（回收超重處理）；
     * 舊版 {key} 單件相容保留。 */
    const keys = Array.isArray(msg.keys) ? msg.keys : [msg.key];
    for (const k of keys) {
      const vid = itemToVendor(String(k || ""));
      if (vid) E.removeItem(p, vid, 1);
    }
  }
  opGold(seat, msg) {
    /* 金條：原版是「使用金條」入口；引擎無主動使用 → 當作丟棄一根
     * 不對：金條在引擎是被動計分道具。無對應動作時不動手牌。 */
    return this.err(seat, "金條是結算計分道具，不需要使用");
  }
  opExchange(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    const vid = itemToVendor(String(msg.key || ""));
    if (!p || !vid) return;
    if (vid === "junk") {
      /* 廢品回收是 decide 期動作；這裡只在 act 期登記 */
      return this.opRecycle(seat, msg);
    }
    return this.err(seat, "這個道具不能這樣交換");
  }
  /* ♻️ 循環回收裝置（新版客戶端 12/22 單一視窗，狀態由伺服器給）：
   * 行動階段輪到自己時即時使用——從棄牌堆隨機抽 1 張進手牌（有抽卡
   * session 時同時標進 session.recycled），結果記在 L.recUse 供快照
   * you.rec = {st:'used', got} 呈現；每輪限一次，回合重置。
   * 非行動階段沿用舊登記路徑（pendingFx.useRecycler，引擎結算時處理）。 */
  opRecycle(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    if (!id) return;
    const r = this.room;
    const p = this.enginePlayer(id);
    if (r.phase === "decide" && p && this.currentActor() === id) {
      if (E.itemCount(p, "recycler") < 1) return this.err(seat, "沒有循環回收裝置");
      const L = r.lbr;
      const used = L.recUse && L.recUse[id];
      if (used && used.round === this.state.round) return this.err(seat, "本輪已經用過循環回收裝置");
      const pile = (this.state.discardPile || []).filter((d) => d.quantity > 0);
      if (!pile.length) return this.err(seat, "棄牌堆目前沒有可抽的卡");
      const pick = pile[Math.floor(Math.random() * pile.length)];
      pick.quantity -= 1;
      E.addItem(p, pick.itemId, 1);
      const got = itemToClient(pick.itemId);
      (L.recUse = L.recUse || {})[id] = { round: this.state.round, got };
      const s = this.pendingDrawSession(id);
      if (s) {
        s.cards = [...(s.cards || []), got];
        s.keep = [...(s.keep || []), got];
        s.recycled = [...(s.recycled || []), got];
        if (p) p.session = { cards: s.cards.slice(), keep: s.keep.slice(), recycled: s.recycled.slice() };
      }
      return;
    }
    if (r.phase === "decide" || r.phase === "move") {
      const fx = r.lbr.pendingFx[id] || (r.lbr.pendingFx[id] = {});
      fx.useRecycler = true;
      return;
    }
    return this.err(seat, "回收裝置要在行動階段使用");
  }

  /* 快照 you.rec：新版客戶端 paintRecBars 的狀態來源（見原版註解
   * 「狀態由伺服器給（you.rec、you.overW），畫面只負責呈現」）。 */
  recStateFor(p) {
    if (!p || E.itemCount(p, "recycler") < 1) return null;
    const L = this.room.lbr;
    const used = L.recUse && L.recUse[p.id];
    if (used && used.round === this.state.round) return { st: "used", got: used.got };
    const stage = this.gameStage();
    if (stage === "free") return { st: "free" };
    if (stage !== "act") return { st: "wait" };
    if (L.actSubs[p.id] || L.earlyDone[p.id]) return { st: "done" };
    if (this.currentActor() !== p.id) return { st: "wait" };
    const pile = (this.state.discardPile || []).some((d) => d.quantity > 0);
    if (!pile) return { st: "empty" };
    return { st: "ready" };
  }
  opRocket(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    const room = String(msg.room || "");
    if (!D.ROOM_MAP.has(room)) return this.err(seat, "轟炸目標不正確");
    if (E.itemCount(p, "rocket_launcher") < 1) return this.err(seat, "沒有火箭筒");
    this.room.lbr.bombs[id] = room;
  }
  opAir(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    const vid = itemToVendor(String(msg.key || ""));
    if (!p || !vid) return;
    /* 空投＝把一件道具交給引擎的空投邏輯沒有對應 → 退化為丟棄 */
    E.removeItem(p, vid, 1);
  }
  opPick202(seat, msg) {
    /* B202 手術室選卡：引擎手術自動結算，無互動 → 記錄不處理 */
    return;
  }
  opLucky(seat, msg) {
    /* 幸運星許願：引擎無對應技能 → 記錄缺口，不動狀態 */
    return this.err(seat, "幸運許願尚未開放");
  }

  /* ── 道具階段累積 ── */
  accItem(id, use) {
    const L = this.room.lbr;
    (L.itemAcc[id] = L.itemAcc[id] || []).push(use);
    (L.usedKeys[id] = L.usedKeys[id] || []).push(itemToClient(use.itemId));
  }
  useTrack(id) {
    const L = this.room.lbr;
    return (L.useTrack[id] = L.useTrack[id] || { pill: 0, adren: false, dice: [] });
  }
  opPill(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    const L = this.room.lbr;
    const track = this.useTrack(id);
    /* 新版客戶端（12/23）：{set:N}＝本階段藥丸使用總量（set:0 撤銷）；
     * 舊版 {n}＝再吃 n 顆，相容保留。 */
    let target;
    if (typeof msg.set === "number") target = Math.max(0, Math.min(9, msg.set | 0));
    else target = track.pill + Math.max(1, Math.min(9, msg.n | 0 || 1));
    if (target > track.pill) {
      if (E.itemCount(p, "pill") < 1 && track.pill < 1) return this.err(seat, "沒有藥丸");
      target = Math.min(target, E.itemCount(p, "pill"));
      while (track.pill < target) { this.accItem(id, { itemId: "pill" }); track.pill += 1; }
    } else if (target < track.pill) {
      /* 撤銷：從 itemAcc／usedKeys 尾端把藥丸條目逐顆抽回 */
      let remove = track.pill - target;
      const acc = L.itemAcc[id] || [];
      for (let i = acc.length - 1; i >= 0 && remove > 0; i--) {
        if (acc[i] && acc[i].itemId === "pill") { acc.splice(i, 1); remove -= 1; track.pill -= 1; }
      }
      const uk = L.usedKeys[id] || [];
      let toPop = uk.filter((k) => k === "pill").length - track.pill;
      for (let i = uk.length - 1; i >= 0 && toPop > 0; i--) {
        if (uk[i] === "pill") { uk.splice(i, 1); toPop -= 1; }
      }
    }
  }
  opWine(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    const vid = itemToVendor(String(msg.key || ""));
    if (!p || (vid !== "wine" && vid !== "fine_wine")) return;
    if (E.itemCount(p, vid) < 1) return this.err(seat, "沒有這瓶酒");
    const use = { itemId: vid };
    if (p.career === "bartender" && Array.isArray(msg.faces)) {
      use.brew = msg.faces.filter((f) => Number.isInteger(f) && f >= 1 && f <= 6).slice(0, 6);
    }
    if (msg.to != null) {
      const tid = this.noToEngineId(msg.to);
      if (tid) use.targetId = tid;
    }
    this.accItem(id, use);
  }
  opAdren(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    const r = this.room;
    /* 新版客戶端（12/23）：{on:true/false} 明確開關；無 on 欄位視為 on（舊版相容） */
    if (msg && msg.on === false) {
      if (r.phase === "itemphase") {
        if (!this.useTrack(id).adren) return;
        E.addItem(p, "adrenaline", 1);
        if (p.adrenaline) p.adrenaline.active = false;
        if (p.stats && p.stats.adrenalsUsed > 0) p.stats.adrenalsUsed -= 1;
        this.useTrack(id).adren = false;
        const uk = r.lbr.usedKeys[id] || [];
        const ix = uk.lastIndexOf("adren");
        if (ix >= 0) uk.splice(ix, 1);
        const tele = this.teleFor(id);
        const ri = tele.adrenRounds.lastIndexOf(this.state.round);
        if (ri >= 0) tele.adrenRounds.splice(ri, 1);
        return;
      }
      const fx = r.lbr.pendingFx[id] || (r.lbr.pendingFx[id] = {});
      delete fx.adrenaline;
      this.useTrack(id).adren = false;
      return;
    }
    if (r.phase === "itemphase") {
      /* 道具階段腎上腺素：引擎只在 decide 期結算 → 這裡即時套用
       * playTurn 裡 adrenaline 的同一段邏輯（扣道具＋設旗標） */
      if (this.useTrack(id).adren) return; /* 已套用，重送 on 不重複扣 */
      if (E.itemCount(p, "adrenaline") < 1) return this.err(seat, "沒有腎上腺素");
      E.removeItem(p, "adrenaline", 1);
      if (p.adrenaline) { p.adrenaline.active = true; p.adrenaline.round = this.state.round; }
      if (p.stats) p.stats.adrenalsUsed = (p.stats.adrenalsUsed || 0) + 1;
      (r.lbr.usedKeys[id] = r.lbr.usedKeys[id] || []).push("adren");
      this.useTrack(id).adren = true;
      const teleA = this.teleFor(id);
      if (!teleA.adrenRounds.includes(this.state.round)) teleA.adrenRounds.push(this.state.round);
      return;
    }
    const fx = r.lbr.pendingFx[id] || (r.lbr.pendingFx[id] = {});
    fx.adrenaline = true;
    this.useTrack(id).adren = true;
    const teleB = this.teleFor(id);
    if (this.state && !teleB.adrenRounds.includes(this.state.round)) teleB.adrenRounds.push(this.state.round);
  }

  /* ── g_use_done：道具階段結束（順位制交棒／同時制標記完成）── */
  opUseDone(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    if (!id) return;
    const r = this.room;
    if (r.phase !== "itemphase") return;
    const uses = (r.lbr.itemAcc[id] || []).slice();
    delete r.lbr.itemAcc[id];
    if (r.itemsMode === "sequential") {
      this.submitItemTurn(id, uses);
    } else {
      r.subs.items[id] = { itemUses: uses };
      this.checkAdvance();
    }
  }

  /* ── g_seqmode：下一輪道具階段模式（房主投票，原版規則）── */
  opSeqMode(seat, msg) {
    const r = this.room;
    if (!seat.isHost) return;
    if (msg.mode !== "all" && msg.mode !== "order") return;
    r.itemsModeNext = msg.mode === "all" ? "simultaneous" : "sequential";
  }

  /* ── g_swap：順位交換（道具階段；引擎順位在 adapter 層）── */
  opSwap(seat, msg) {
    const r = this.room;
    if (r.phase !== "itemphase" || r.itemsMode !== "sequential") return;
    const id = this.engineIdOf(seat);
    if (!id) return;
    if (msg.cancel) {
      r.swaps = (r.swaps || []).filter((s) => s.from !== id);
      return;
    }
    const targetId = this.noToEngineId(msg.to);
    if (!targetId || targetId === id) return;
    const order = r.itemsOrder || [];
    const a = order.indexOf(id), b = order.indexOf(targetId);
    if (a < 0 || b < 0 || b <= a) return this.err(seat, "只能跟排在你後面的人交換順位");
    const targetSeat = this.seatByEngineId(targetId);
    const autoAccept = !targetSeat || targetSeat.isAi || targetSeat.auto || !this.isConnected(targetSeat.seatId);
    if (autoAccept) {
      [order[a], order[b]] = [order[b], order[a]];
      r.itemsOrder = order;
    } else {
      r.swaps = r.swaps || [];
      r.swaps = r.swaps.filter((s) => s.from !== id);
      r.swaps.push({ from: id, to: targetId });
    }
  }
  opSwapAnswer(seat, fromEngineId, accept) {
    const r = this.room;
    const id = this.engineIdOf(seat);
    r.swaps = (r.swaps || []).filter((s) => !(s.from === fromEngineId && s.to === id));
    if (!accept) return;
    const order = r.itemsOrder || [];
    const a = order.indexOf(fromEngineId), b = order.indexOf(id);
    if (a >= 0 && b >= 0) { [order[a], order[b]] = [order[b], order[a]]; r.itemsOrder = order; }
  }

  /* ── 交易（原版協商制）─────────────────────────────────────────
   * 原版：開單→雙方各自 set{ give }→雙方 ok→成交。
   * 引擎：decide 期一次性 offer＋目標在下一個 decide 回答。
   * 對接：雙方 ok 時把 a 的 give＋b 的 give 組成 vendor trade
   * （a 給 give、想換 b 的 give），在 a 的下一次 decide 併入；
   * b 是真人時 vendor 會用「b 下一個 decide 的 answer」判定——
   * b 已在原版流程 ok 過，adapter 會替 b 預置接受（見 finishAct
   * 前的 pendingAnswers 處理：直接在成交時以 E.applyTrade 執行
   * 更貼近原版「即時成交」；但 applyTrade 需要完整 state 檢查，
   * 失敗就退回 vendor 路徑）。先採 vendor 路徑保一致性。        */
  opTradeOpen(seat, msg) {
    if (!this.inGame(seat)) return;
    const r = this.room;
    const id = this.engineIdOf(seat);
    const targetId = this.noToEngineId(msg.to);
    if (!id || !targetId || targetId === id) return;
    if (r.lbr.trades.some((t) => t.a === id || t.b === id)) return this.err(seat, "你已經有一筆進行中的交易");
    const tid = "t" + (++r.lbr.tradeSeq) + "_" + id;
    r.lbr.trades.push({
      id: tid, a: id, b: targetId,
      aNo: seat.no, bNo: this.seatNoByEngineId(targetId),
      give: {}, ok: {},
    });
  }
  tradeOf(seat, tradeId) {
    const id = this.engineIdOf(seat);
    return this.room.lbr.trades.find((t) => t.id === tradeId && (t.a === id || t.b === id)) || null;
  }
  opTradeSet(seat, msg) {
    const t = this.tradeOf(seat, String(msg.id || ""));
    if (!t) return;
    /* give 以「給出者編號」為鍵（客戶端 giveOf(tr, no) 的讀法） */
    let keys = null;
    if (Array.isArray(msg.give)) keys = msg.give;
    else if (msg.swap && typeof msg.swap === "object" && Array.isArray(msg.swap[seat.no])) keys = msg.swap[seat.no];
    if (!keys) return;
    t.give[seat.no] = keys.filter((k) => typeof k === "string");
    t.ok = {};
  }
  opTradeOk(seat, msg) {
    const t = this.tradeOf(seat, String(msg.id || ""));
    if (!t) return;
    const id = this.engineIdOf(seat);
    t.ok[id] = true;
    const other = id === t.a ? t.b : t.a;
    const otherSeat = this.seatByEngineId(other);
    if (otherSeat && (otherSeat.isAi || otherSeat.auto || !this.isConnected(otherSeat.seatId))) t.ok[other] = true;
    if (t.ok[t.a] && t.ok[t.b]) this.settleTrade(t);
  }
  opTradeNo(seat, msg) {
    const t = this.tradeOf(seat, String(msg.id || ""));
    if (!t) return;
    this.room.lbr.trades = this.room.lbr.trades.filter((x) => x.id !== t.id);
    const other = this.engineIdOf(seat) === t.a ? t.b : t.a;
    this.room.lbr.tradeMsg[other] = "對方取消了交易";
  }
  settleTrade(t) {
    const r = this.room;
    this.teleFor(t.a).trades += 1;
    this.teleFor(t.b).trades += 1;
    const toVendor = (arr) => (arr || []).map(itemToVendor).filter(Boolean);
    const aGive = toVendor(t.give[t.aNo]);
    const bGive = toVendor(t.give[t.bNo]);
    r.lbr.vendorTrades[t.a] = { targetId: t.b, give: aGive, want: bGive };
    r.lbr.trades = r.lbr.trades.filter((x) => x.id !== t.id);
    r.lbr.tradeMsg[t.a] = "交易已成立，將在你的行動結算時執行";
    r.lbr.tradeMsg[t.b] = "交易已成立，將在對方行動結算時執行";
  }

  /* ── g_func：功能房操作 ── */
  opFunc(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    const r = this.room;
    if (msg.skip) return;
    if (msg.action === "poison10" || msg.action === "purify") {
      const fn = r.lbr.pendingFunc[id] || (r.lbr.pendingFunc[id] = {});
      fn.controlChoice = { action: msg.action, targetFloor: floorToVendor(msg.room) || undefined };
      return;
    }
    if (msg.str != null || msg.spd != null || msg.wgt != null) {
      const genes = genesToVendor({ str: msg.str, spd: msg.spd, wgt: msg.wgt });
      if (!genes) return this.err(seat, "基因數值不正確");
      const fn = r.lbr.pendingFunc[id] || (r.lbr.pendingFunc[id] = {});
      const keep = Array.isArray(msg.keep) ? msg.keep.map(itemToVendor).filter(Boolean) : [];
      fn.geneRealloc = { genes, keep };
      return;
    }
  }

  /* ── 技能（g_skill）：能對應 vendor skillUse 的才轉 ── */
  opSkill(seat, msg) {
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    if (!p) return;
    const su = {};
    if (msg.target != null) {
      const tid = this.noToEngineId(msg.target);
      if (tid) su.targetId = tid;
    }
    if (typeof msg.room === "string" && D.ROOM_MAP.has(msg.room)) su.roomId = msg.room;
    if (typeof msg.item === "string") { const v = itemToVendor(msg.item); if (v) su.itemId = v; }
    if (msg.action) su.action = String(msg.action);
    /* 原版各職業技能欄位與 vendor skillUse 大多對不上（見契約文件
     * 「已知落差」）；這裡只把通用欄位收下，引擎 sanitize 會丟掉
     * 不合法的組合，不會讓對局壞掉。 */
    this.room.lbr.pendingSkill[id] = su;
  }

  /* ── 作弊（g_cheat / g_cheat_item）：只在 dev-open 開放 ── */
  cheatAllowed() {
    return authMode(this.env) !== "google";
  }
  opCheat(seat, msg) {
    if (!this.cheatAllowed()) return this.err(seat, "作弊模式未開放");
    /* g_cheat 本身只是開關面板，狀態在客戶端；這裡回個確認快照即可 */
    return;
  }
  opCheatItem(seat, msg) {
    if (!this.cheatAllowed()) return this.err(seat, "作弊模式未開放");
    if (!this.inGame(seat)) return;
    const id = this.engineIdOf(seat);
    const p = this.enginePlayer(id);
    const vid = itemToVendor(String(msg.key || ""));
    if (!p || !vid) return;
    if (msg.del) E.removeItem(p, vid, 1);
    else E.addItem(p, vid, 1);
  }

  /* ══ 對局編排（照原版 Host 逐步對應，計時改房間 timings）══════ */
  setupRng() {
    return E.mulberry32((this.room.seed ^ (Date.now() & 0xffffff)) >>> 0);
  }
  botWishes(taken) {
    const rng = this.setupRng();
    let w = C.autoWishes(rng).filter((id) => !taken.has(id));
    if (!w.length) w = D.CAREERS.map((c) => c.id).filter((id) => !taken.has(id)).slice(0, 3);
    return w.slice(0, 3);
  }
  addNotice(engineId, msg) {
    const r = this.room;
    (r.notices[engineId] = r.notices[engineId] || []).push(msg);
  }
  /* 託管集合重算（真人座位：auto 或離線） */
  recomputeAuto() {
    const r = this.room;
    const out = [];
    for (const seat of r.seats) {
      if (seat.isAi) continue;
      const id = this.engineIdOf(seat);
      if (id && (seat.auto || !this.isConnected(seat.seatId))) out.push(id);
    }
    r.autoPlayers = out;
  }
  /* 結算窗內把託管真人暫標 bot，讓 runBots 代打（原版 flagAuto） */
  flagBots() {
    const r = this.room;
    r.autoFlagged = [];
    for (const id of r.autoPlayers || []) {
      const p = this.enginePlayer(id);
      if (p && !p.isBot) { p.isBot = true; r.autoFlagged.push(id); }
    }
  }
  unflagBots() {
    const r = this.room;
    for (const id of r.autoFlagged || []) {
      const p = this.enginePlayer(id);
      if (p) p.isBot = false;
    }
    r.autoFlagged = [];
  }

  buildGame() {
    const r = this.room;
    const seats = r.seats;
    const humans = seats.map((seat) => {
      const s2 = this.sub2(seat);
      return {
        serverId: seat.seatId,
        name: seat.name,
        genes: genesToVendor(s2.geneDraft) || { ...D.DEFAULT_GENES },
        career: s2.prof,
        spawn: s2.spawnPick || undefined,
      };
    });
    const taken = this.takenProfs();
    const pool = D.CAREERS.map((c) => c.id).filter((id) => !taken.has(id));
    const aiCareers = [];
    for (let i = seats.length; i < r.maxPlayers; i++) aiCareers.push(pool[i - seats.length]);
    const built = C.buildOnlineGame({ humans, aiCareers, maxPlayers: r.maxPlayers, seed: r.seed });
    this.state = built.state;
    r.maps = built.engineIdByServerId;
    /* AI 座位在引擎裡當 bot（playTurn 代打整回合） */
    for (const seat of seats) {
      if (!seat.isAi) continue;
      const p = this.enginePlayer(this.engineIdOf(seat));
      if (p) p.isBot = true;
    }
    /* 引擎補滿的 filler bot 沒有座位 → 補虛擬 AI 座位，讓每位引擎
     * 玩家都有座位號（原版快照的 order／ann result／profs 以座位號
     * 為鍵，缺號會讓客戶端表格出現 0 號列） */
    {
      const seated = new Set(Object.values(r.maps));
      for (const p of this.state.players) {
        if (seated.has(p.id)) continue;
        const vs = this.newSeat({ isAi: true, name: p.name });
        r.seats.push(vs);
        r.maps[vs.seatId] = p.id;
        const s2 = this.sub2(vs);
        s2.prof = p.career;
        s2.stepIdx = this.setupSteps().length;
      }
    }
    r.assignment = { seats: seats.map((s) => ({ seatId: s.seatId, career: this.sub2(s).prof })) };
    r.status = "playing";
    r.setupStage = null;
    r.setupDeadline = null;
    r.phase = "landing";
    r.subs = { move: {}, decide: {}, items: {} };
    r.notices = {};
    r.announce = [{ round: 0, title: "落地戰", lines: C.landingLines(this.state) }];
    r.history = [C.historyRow(this.state, "落地戰", null)];
    r.summary = null;
    r.itemsMode = "sequential";
    r.itemsModeNext = null;
    r.itemsOrder = [];
    r.itemsTurnIdx = 0;
    r.itemsSteps = [];
    r.pendingSteps = null;
    r.autoPlayers = [];
    r.swaps = [];
    r.deadline = Date.now() + r.timings.landingMs;
    r.roundDeadline = null;
    r.verdictAt = 0;
    const L = r.lbr;
    L.annMap = { 0: { judge: [], settle: [], result: this.annResult(), ev: {}, accum: [] } };
    L.hist = { routes: {}, gas: {}, pure: {} };
    L.gasLog = {};
    L.trades = [];
    L.vendorTrades = {};
    L.itemAcc = {};
    L.useTrack = {};
    L.usedKeys = {};
    L.narr = buildNarr({
      kind: "land", round: 0, title: "落地戰",
      rows: C.landingLines(this.state).map((v) => ({ k: "", v })),
      durMs: r.timings.landingMs,
    });
    L.actOrder = (this.state.order || []).slice();
    L.actIdx = 0;
    this.recordRoundStart();
    this.recomputeAuto();
  }

  recordRoundStart() {
    const L = this.room.lbr;
    L.roundStart = {};
    for (const p of this.state.players) L.roundStart[p.id] = p.roomId;
  }

  resetRoundLbr() {
    const L = this.room.lbr;
    L.plans = {};
    L.bombs = {};
    L.readyMap = {};
    L.actSubs = {};
    L.earlyDone = {};
    L.pendingFunc = {};
    L.pendingSkill = {};
    L.pendingFx = {};
    L.itemAcc = {};
    L.useTrack = {};
    L.usedKeys = {};
    L.trades = [];
    L.vendorTrades = {};
    L.tradeMsg = {};
    this.room.swaps = [];
    L.actOrder = (this.state.order || []).slice();
    L.actIdx = 0;
    this.recordRoundStart();
  }

  beginRound1() {
    const r = this.room;
    if (r.phase !== "landing" || !this.state) return;
    E.startRound(this.state);
    r.phase = "move";
    r.subs = { move: {}, decide: {}, items: {} };
    r.notices = {};
    r.roundDeadline = Date.now() + r.timings.moveMs;
    r.deadline = r.roundDeadline;
    this.resetRoundLbr();
    this.recomputeAuto();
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
    this.resetRoundLbr();
    this.recomputeAuto();
  }

  advanceMove() {
    const r = this.room;
    if (r.phase !== "move" || !this.state) return;
    this.recomputeAuto();
    this.flagBots();
    const subs = {};
    for (const p of this.state.players) {
      if (p.isBot) continue;
      const legacy = r.subs.move[p.id];
      if (legacy) { subs[p.id] = legacy; continue; }
      const plan = r.lbr.plans[p.id];
      if (plan) subs[p.id] = { path: [p.roomId, ...(plan.route || [])] };
    }
    const notices = C.applyMoves(this.state, subs);
    for (const [pid, lines] of Object.entries(notices)) {
      for (const ln of lines) this.addNotice(pid, ln);
    }
    r.phase = "decide";
    r.subs.decide = {};
    r.roundDeadline = null;
    const L = r.lbr;
    L.actOrder = (this.state.order || []).slice();
    L.actIdx = 0;
    this.advanceActor();
  }

  advanceDecide() {
    const r = this.room;
    if (r.phase !== "decide" || !this.state) return;
    C.applyDecides(this.state, r.subs.decide);
    C.runBots(this.state);
    const hpBefore = {};
    for (const p of this.state.players) hpBefore[p.id] = p.isShadow ? null : p.hp;
    const steps = E.resolveVerdict(this.state);
    r.pendingSteps = steps;
    r.verdictCache = { steps, hpBefore };
    this.unflagBots();
    r.announce.push(C.describeVerdict(this.state, steps, hpBefore));
    r.verdictAt = Date.now();
    r.roundDeadline = null;
    this.beginItems();
  }

  beginItems() {
    const r = this.room;
    r.phase = "itemphase";
    r.subs.items = {};
    r.lbr.itemAcc = {};
    if (r.itemsModeNext) { r.itemsMode = r.itemsModeNext; r.itemsModeNext = null; }
    if (r.itemsMode === "simultaneous") {
      r.deadline = r.verdictAt + r.timings.itemsMs;
      return;
    }
    r.itemsOrder = (this.state.order || []).filter((id) => {
      const p = this.enginePlayer(id);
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
      const p = this.enginePlayer(pid);
      if (!p) { r.itemsTurnIdx += 1; continue; }
      if (p.isBot || (r.autoPlayers || []).includes(pid)) {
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
    const p = this.enginePlayer(engineId);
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
    const steps2 = (this.room.itemsSteps || []).concat(C.finishItemPhase(this.state));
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
    const lifeBlocks = [];
    for (const b of C.describeSteps(this.state, steps2)) {
      if (b.title === "生命值公告") { r.announce.push(b); lifeBlocks.push(b); }
    }
    r.summary = C.summarizeSteps(this.state, allSteps);
    r.history.push(C.historyRow(this.state, `第 ${this.state.round} 回合`, allSteps));
    this.buildAnnEntry(this.state.round, allSteps, steps2, lifeBlocks);
    const end = E.checkEnd(this.state);
    r.phase = end ? "ended" : "resolution";
    if (end) r.status = "ended";
    this.snapshotTele();
    if (end) this.ctx.waitUntil(this.recordResult());
    r.notices = {};
    r.lbr.readyMap = {};
    if (!end) {
      const remain = Math.max(5000, r.verdictAt + r.timings.resolutionMs - Date.now());
      r.deadline = Date.now() + remain;
    } else {
      r.deadline = null;
    }
  }

  /* ── 原版 ann/narr/hist 的組裝 ── */
  annResult() {
    return this.state.players.map((p) => ({
      no: this.seatNoByEngineId(p.id),
      hp: p.isShadow ? (p.shadowHp != null ? p.shadowHp : 0) : p.hp,
      shadow: !!p.isShadow,
      used: (this.room.lbr.usedKeys && this.room.lbr.usedKeys[p.id]) || [],
    }));
  }

  buildAnnEntry(round, allSteps, itemSteps, lifeBlocks) {
    const r = this.room;
    const L = r.lbr;
    const cache = r.verdictCache || { steps: [], hpBefore: null };
    const verdict = C.describeVerdict(this.state, cache.steps, cache.hpBefore);
    const judge = (verdict.lines || []).map((v, i) => ({
      k: "", v, ...((verdict.hotLines || []).includes(i) ? { on: true } : {}),
    }));
    const finale = C.describeFinale(this.state, itemSteps || []);
    const settle = (finale.lines || []).map((v) => ({ k: "", v }));
    for (const b of lifeBlocks || []) {
      for (const ln of b.lines || []) settle.push({ k: b.title || "", v: ln });
    }
    const hr = C.historyRow(this.state, "", allSteps);
    const ev = {
      surgery: hr.events.surgery === "有",
      fight: hr.events.fight === "有",
      melee: hr.events.brawl === "有",
      shadow: hr.events.shadow === "有",
      poison: hr.events.gas !== "-",
      bomb: hr.events.bomb === "有",
    };
    L.annMap[round] = {
      judge,
      settle,
      result: this.annResult(),
      ev,
      accum: (this.state.gassedFloors || []).map(floorToClient),
    };
    L.narr = buildNarr({
      kind: "judge", round, title: `第 ${round} 回合判定`,
      rows: judge.concat(settle),
      durMs: r.timings.resolutionMs,
    });
    /* final 地圖累積（routes/gas/pure 以座位號為鍵、逐回合陣列） */
    const tally = this.state.lastGasTally || {};
    for (const p of this.state.players) {
      const no = this.seatNoByEngineId(p.id);
      if (!no) continue;
      (L.hist.routes[no] = L.hist.routes[no] || [])[round - 1] = p.roomId;
      let dmg = 0, immune = false, note = "";
      const t = tally[p.id];
      if (t && typeof t === "object") {
        dmg = t.damage != null ? t.damage : (t.dmg || 0);
        immune = !!t.immune;
      } else if (!p.isShadow) {
        const fl = (D.ROOM_MAP.get(p.roomId) || {}).floor;
        if (fl && (this.state.gassedFloors || []).includes(fl)) {
          immune = (p.detoxRounds > 0) || E.itemCount(p, "gas_mask") > 0;
          note = p.detoxRounds > 0 ? "解毒" : "防毒面具";
          dmg = immune ? 0 : (D.GAS_DAMAGE_BY_ROUND[round - 1] || 1);
        }
      }
      (L.hist.gas[no] = L.hist.gas[no] || [])[round - 1] = dmg;
      (L.hist.pure[no] = L.hist.pure[no] || [])[round - 1] = p.detoxRounds > 0;
      if (dmg > 0 || immune) {
        (L.gasLog[p.id] = L.gasLog[p.id] || []).push({ round, dmg, immune, note });
      }
    }
  }

  buildRanking() {
    const res = this.state.result;
    const byId = new Map(this.state.players.map((p) => [p.id, p]));
    let rows;
    if (res && Array.isArray(res.ranking) && res.ranking.length) {
      rows = res.ranking.map((x) => byId.get(x.id)).filter(Boolean);
    } else {
      rows = this.state.players.slice().sort((a, b) => {
        if (!!a.isShadow !== !!b.isShadow) return a.isShadow ? 1 : -1;
        return (b.hp || 0) - (a.hp || 0);
      });
    }
    return rows.map((p) => {
      const gd = genesDisplay(p);
      const rk = res && Array.isArray(res.ranking) ? res.ranking.find((x) => x.id === p.id) : null;
      return {
        no: this.seatNoByEngineId(p.id), name: p.name, prof: careerToClient(p.career),
        hp: p.isShadow ? (p.shadowHp != null ? p.shadowHp : 0) : p.hp,
        shadow: !!p.isShadow,
        str: gd.str, spd: gd.spd, wgt: gd.wgt,
        score: rk && rk.score != null ? rk.score : undefined,
      };
    });
  }

  buildFinal() {
    const L = this.room.lbr;
    return {
      ranking: this.buildRanking(),
      reports: [],
      routes: L.hist.routes,
      gas: L.hist.gas,
      pure: L.hist.pure,
    };
  }

  checkAdvance() {
    const r = this.room;
    if (!this.state) return;
    if (r.phase === "itemphase") {
      if (r.itemsMode === "sequential") return;
      const humans = this.state.players.filter((p) => !p.isBot);
      if (humans.every((p) => r.subs.items[p.id] || (r.autoPlayers || []).includes(p.id))) this.advanceItems();
      return;
    }
    if (r.phase === "move") {
      const humans = this.state.players.filter((p) => !p.isBot);
      if (humans.length && humans.every((p) => r.subs.move[p.id] || (r.autoPlayers || []).includes(p.id))) this.advanceMove();
    }
  }

  forceAdvance() {
    const r = this.room;
    if (r.phase === "move") this.advanceMove();
    else if (r.phase === "decide") {
      const cur = this.currentActor();
      if (cur && !r.lbr.actSubs[cur]) r.lbr.actSubs[cur] = this.buildDecideSub(cur);
      this.advanceActor();
    } else if (r.phase === "itemphase") {
      if (r.itemsMode === "sequential") this.passItemTurn();
      else this.advanceItems();
    } else if (r.phase === "landing") this.beginRound1();
    else if (r.phase === "resolution") this.nextRound();
  }

  /* ── Alarm（階段到點推進）── */
  async alarm() {
    if (!this.room) return;
    const r = this.room;
    const now = Date.now();
    try {
      if (r.status === "setup" && r.setupDeadline && now >= r.setupDeadline) this.setupTimeout();
      else if (r.status === "playing") {
        if (r.phase === "landing" && r.deadline && now >= r.deadline) this.beginRound1();
        else if (r.phase === "move" && r.roundDeadline && now >= r.roundDeadline) this.advanceMove();
        else if (r.phase === "decide" && r.deadline && now >= r.deadline) this.actTimeout();
        else if (r.phase === "itemphase" && r.deadline && now >= r.deadline) {
          if (r.itemsMode === "sequential") this.passItemTurn();
          else this.advanceItems();
        } else if (r.phase === "resolution" && r.deadline && now >= r.deadline) this.nextRound();
      }
    } catch (e) {
      console.error("lbr alarm", e);
    }
    if (this.room) {
      await this.save();
      await this.broadcast();
      await this.syncAlarm();
    }
  }

  async syncAlarm() {
    if (!this.room) return;
    const r = this.room;
    const times = [];
    if (r.status === "setup" && r.setupDeadline) times.push(r.setupDeadline);
    if (r.status === "playing") {
      if (r.deadline) times.push(r.deadline);
      if (r.roundDeadline) times.push(r.roundDeadline);
    }
    if (!times.length) {
      try { await this.ctx.storage.deleteAlarm(); } catch {}
      return;
    }
    const next = Math.max(Date.now() + 200, Math.min(...times));
    try { await this.ctx.storage.setAlarm(next); } catch {}
  }

  /* ══ 快照組裝 ═══════════════════════════════════════════════════ */
  gameStage() {
    switch (this.room.phase) {
      case "landing": return "ann";
      case "move": return "free";
      case "decide": return "act";
      case "itemphase": return "items";
      case "resolution": return "ann";
      case "ended": return "final";
      default: return "ann";
    }
  }

  buildSetupSnapshot(seat) {
    const r = this.room;
    const L = r.lbr;
    const setup = {
      stage: r.setupStage === "pick" ? "pick" : "steps",
      steps: this.setupSteps(),
      round: L.pickRound,
      commit: L.pickCommit,
      reports: (L.reports || []).map(reportToClient),
    };
    if (seat) {
      const s2 = this.sub2(seat);
      setup.you = {
        prof: careerToClient(s2.prof),
        choices: s2.choices || [],
        gene: s2.geneDraft,
        start: s2.spawnPick,
        rooms: this.spawnOptionsFor(seat),
      };
    }
    return setup;
  }

  tradeClient(t) {
    return {
      id: t.id, a: t.aNo, b: t.bNo, give: t.give || {},
      ok: { [t.aNo]: !!t.ok[t.a], [t.bNo]: !!t.ok[t.b] },
    };
  }

  buildYou(seat) {
    const r = this.room;
    const L = r.lbr;
    const p = this.myPlayer(seat);
    if (!p) return null;
    const st = this.state;
    const s2 = this.sub2(seat);
    const gd = genesDisplay(p);
    const bonus = bonusOf(p);
    const graph = {};
    for (const roomId of D.ROOM_MAP.keys()) {
      try { graph[roomId] = E.neighbors(st, p, roomId, {}) || []; } catch { graph[roomId] = []; }
    }
    const plan = L.plans[p.id] || { route: [], poison: "" };
    const gasEntries = L.gasLog[p.id] || [];
    const lastGas = gasEntries.length ? gasEntries[gasEntries.length - 1] : null;
    const playersLite = st.players.map((x) => ({ no: this.seatNoByEngineId(x.id), name: x.name }));
    return {
      prof: careerToClient(p.career),
      gene: s2.geneDraft,
      start: s2.spawnPick,
      rooms: this.spawnOptionsFor(seat),
      game: {
        hp: p.isShadow ? (p.shadowHp != null ? p.shadowHp : 0) : p.hp,
        hand: handToClient(p),
        start: L.roundStart[p.id] || p.roomId,
        speed: E.speedOf(p),
        str: gd.str, spd: gd.spd, wgt: gd.wgt,
        strTotal: gd.str + bonus.str,
        bonus,
        plan: { route: plan.route || [], poison: plan.poison || "" },
        pos: {
          round: st.round,
          start: L.roundStart[p.id] || p.roomId,
          route: (p.path || []).slice(1),
          mode: (p.path || []).length > 1 ? "manual" : "stay",
        },
        gas: {
          dmg: lastGas ? lastGas.dmg : 0,
          immune: gasEntries.filter((e) => e.immune).map((e) => e.note || "免疫"),
          pure: p.detoxRounds > 0 ? ["解毒中"] : [],
          round: st.round,
        },
        gasLog: gasEntries,
        poisonOpts: D.FLOOR_ORDER.filter((f) => !(st.gassedFloors || []).includes(f)).map(floorToClient),
        graph,
        noShortcut: !!p.noShortcut,
        skill: skillStub(p, {
          can: r.phase === "decide" && this.currentActor() === p.id,
          players: playersLite,
          start: s2.spawnPick,
          round: st.round,
        }),
        rocket: E.itemCount(p, "rocket_launcher") > 0,
        bomb: L.bombs[p.id] || "",
        session: this.pendingDrawSession(p.id),
        func: null,
        geneSnaps: [],
        pay: L["pay_" + p.id] || { water: 0, rice: 0 },
        dining: 0,
        use: {
          pill: (L.useTrack[p.id] || {}).pill || 0,
          adren: !!((L.useTrack[p.id] || {}).adren),
          dice: [],
        },
        overW: Math.max(0, E.totalItems(p) - E.capacityOf(p)),
        recycled: 0,
        rec: this.recStateFor(p),
        locked: !!p.cursedNoItems,
        cheat: this.cheatAllowed(),
        trades: L.trades.map((t) => this.tradeClient(t)),
        tradeMsg: L.tradeMsg[p.id] || "",
      },
    };
  }

  buildGameSnapshot() {
    const r = this.room;
    const L = r.lbr;
    const st = this.state;
    const orderIds = st.order && st.order.length ? st.order : st.players.map((p) => p.id);
    const order = orderIds.map((id) => this.seatNoByEngineId(id)).filter(Boolean);
    const ready = {};
    const done = {};
    for (const p of st.players) {
      const no = this.seatNoByEngineId(p.id);
      if (!no) continue;
      ready[no] = !!L.readyMap[p.id];
      done[no] = r.phase === "decide"
        ? !!(L.actSubs[p.id] || L.earlyDone[p.id])
        : r.phase === "move" ? !!L.earlyDone[p.id] : false;
    }
    let actor = 0;
    let busy = null;
    if (r.phase === "decide") {
      const cur = this.currentActor();
      actor = cur ? this.seatNoByEngineId(cur) : 0;
      busy = actor || null;
    } else if (r.phase === "move") {
      const first = (L.actOrder.length ? L.actOrder : orderIds).find((id) => !L.earlyDone[id]);
      actor = first ? this.seatNoByEngineId(first) : 0;
    }
    const g = {
      round: st.round,
      stage: this.gameStage(),
      now: Date.now(),
      deadline: (r.phase === "move" ? r.roundDeadline : r.deadline) || 0,
      order,
      actor,
      ready,
      done,
      shadows: st.players.filter((p) => p.isShadow).map((p) => this.seatNoByEngineId(p.id)),
      seqMode: r.itemsMode === "sequential" ? "order" : "all",
      seqTurn: r.phase === "itemphase" && r.itemsMode === "sequential"
        ? (this.seatNoByEngineId(r.itemsOrder[r.itemsTurnIdx]) || 0) : 0,
      seqList: r.phase === "itemphase" ? (r.itemsOrder || []).map((id) => this.seatNoByEngineId(id)) : [],
      swaps: (r.swaps || []).map((s) => ({ from: this.seatNoByEngineId(s.from), to: this.seatNoByEngineId(s.to) })),
      accum: (st.gassedFloors || []).map(floorToClient),
      ann: L.annMap,
      narr: L.narr,
      orderBy: "system",
      orderPending: false,
      busy,
    };
    if (r.phase === "ended") {
      g.ranking = this.buildRanking();
      g.final = this.buildFinal();
    }
    return g;
  }

  buildOriginalSnapshot(seat) {
    const r = this.room;
    const inSetup = r.status === "setup";
    const players = r.seats.map((s) => {
      const s2 = this.sub2(s);
      let step = "";
      if (inSetup) {
        if (!s2.prof) step = "";
        else if (r.setupStage === "steps") {
          step = s2.stepIdx >= this.setupSteps().length ? "done" : this.setupSteps()[s2.stepIdx];
        } else step = "bound";
      }
      return {
        pid: s.seatId, no: s.no, name: s.name, bot: !!s.isAi, ready: !!s.ready,
        prof: r.status === "lobby" ? null : careerToClient(s2.prof || null),
        choices: s2.prof ? [] : (s2.choices || []),
        confirmed: s2.prof ? true : !!s2.confirmed,
        step,
        online: s.isAi ? true : this.isConnected(s.seatId),
        auto: !!s.auto,
      };
    });
    const host = r.seats.find((s) => s.isHost);
    const snap = {
      code: r.code,
      mode: r.mode,
      phase: r.status,
      hostPid: host ? host.seatId : null,
      maxPlayers: r.maxPlayers,
      players,
      watchers: this.ctx.getWebSockets("watch").length,
      now: Date.now(),
    };
    if (inSetup) snap.setup = this.buildSetupSnapshot(seat);
    if ((r.status === "playing" || r.status === "ended") && this.state) {
      snap.game = this.buildGameSnapshot();
      snap.profs = {};
      for (const p of this.state.players) {
        const no = this.seatNoByEngineId(p.id);
        if (no) snap.profs[no] = careerToClient(p.career);
      }
      if (seat) snap.you = this.buildYou(seat);
      else snap.gene = this.state.players.some((p) => p.career === "gene_freak");
    }
    return snap;
  }

  buildLegacySnapshot() {
    const r = this.room;
    const submitted = {};
    const bucket = r.phase === "itemphase" ? r.subs.items : (r.subs[r.phase] || {});
    for (const p of this.state.players) submitted[p.id] = !!bucket[p.id] || (r.autoPlayers || []).includes(p.id);
    const waitingFor = ["move", "decide", "itemphase"].includes(r.phase)
      ? this.state.players.filter((p) => !p.isBot && !bucket[p.id]).map((p) => p.id)
      : [];
    return C.buildSnapshot(this.state, {
      phase: r.phase,
      submitted,
      waitingFor,
      announce: (r.announce || []).slice(-24),
      summary: r.summary,
      history: r.history || [],
      deadline: r.phase === "move" ? r.roundDeadline : r.deadline,
      itemsTurn: r.phase === "itemphase" && r.itemsMode === "sequential"
        ? { mode: "sequential", current: r.itemsOrder[r.itemsTurnIdx] || null, orderIdx: r.itemsTurnIdx, order: (r.itemsOrder || []).slice() }
        : (r.phase === "itemphase" ? { mode: "simultaneous", current: null, orderIdx: 0, order: [] } : null),
      autoPlayers: (r.autoPlayers || []).slice(),
    });
  }

  privateFor(seat) {
    const p = this.myPlayer(seat);
    if (!p) return null;
    return C.buildPrivate(this.state, p, (this.room.notices || {})[p.id] || []);
  }

  roomMessageFor(seat) {
    const r = this.room;
    r.version = (r.version || 0) + 1;
    const orig = this.buildOriginalSnapshot(seat);
    const msg = { t: "room", type: "room", code: r.code, version: r.version, status: r.status, ...orig };
    msg.snapshot = this.state && (r.status === "playing" || r.status === "ended") ? this.buildLegacySnapshot() : null;
    msg.private = seat && !seat.isAi && this.state ? this.privateFor(seat) : null;
    return msg;
  }

  /* ══ 聊天（lbr-chat.js 協定，2026-12-22 補上）══════════════════
   * 頻道：all（房內真人全員）／dm（p:<pid>）／群組（g 開頭 id）。
   * 伺服器只把訊息送給看得到的人；觀戰者不參與（handleWsUpgrade
   * 的 watch 路徑不送 chat_hist、webSocketMessage 對 watch 直接返回）。
   * 歷史存 room.chat（隨 save() 持久化），上限 200 則。 */
  chatState() {
    const r = this.room;
    if (!r.chat) r.chat = { msgs: [], groups: {} };
    return r.chat;
  }

  sendToSeat(seatId, obj) {
    for (const ws of this.ctx.getWebSockets(`seat:${seatId}`)) {
      try { ws.send(JSON.stringify(obj)); } catch { /* 已斷線 */ }
    }
  }

  chatErr(seat, message) {
    this.sendToSeat(seat.seatId, { t: "chat_err", message });
  }

  chatVisibleTo(seat, m) {
    if (m.ch === "all") return true;
    if (m.ch === "dm") return m.from === seat.seatId || m.to === seat.seatId;
    const g = this.chatState().groups[m.ch];
    return !!g && g.members.includes(seat.seatId);
  }

  sendChatHist(server, seat) {
    const c = this.chatState();
    const msgs = c.msgs.filter((m) => this.chatVisibleTo(seat, m));
    const groups = Object.values(c.groups).filter((g) => g.members.includes(seat.seatId));
    try { server.send(JSON.stringify({ t: "chat_hist", msgs, groups })); } catch { /* 已斷線 */ }
  }

  chatPush(m, recipients) {
    const c = this.chatState();
    c.msgs.push(m);
    while (c.msgs.length > 200) c.msgs.shift();
    for (const sid of recipients) this.sendToSeat(sid, { t: "chat", msg: m });
  }

  async handleChat(seat, kind, msg) {
    const r = this.room;
    const c = this.chatState();
    if (kind === "chat") {
      const text = String(msg.text || "").trim().slice(0, 200);
      if (!text) return;
      const to = String(msg.to || "all");
      const me = seat.seatId;
      if (to === "all") {
        const all = r.seats.filter((s) => !s.isAi).map((s) => s.seatId);
        this.chatPush({ ch: "all", from: me, name: seat.name, text, at: Date.now() }, all);
      } else if (to.startsWith("p:")) {
        const target = to.slice(2);
        const t = r.seats.find((s) => s.seatId === target && !s.isAi);
        if (!t) return this.chatErr(seat, "對方不在房間裡");
        this.chatPush({ ch: "dm", from: me, to: target, name: seat.name, text, at: Date.now() }, [me, target]);
      } else {
        const g = c.groups[to];
        if (!g || !g.members.includes(me)) return this.chatErr(seat, "你不在這個群組裡");
        this.chatPush({ ch: to, from: me, name: seat.name, text, at: Date.now() }, g.members.slice());
      }
      await this.save();
      return;
    }
    if (kind === "chat_group") {
      const ids = Array.isArray(msg.members) ? msg.members.filter((x) => typeof x === "string") : [];
      const members = [...new Set([seat.seatId, ...ids])].filter((pid) => {
        const s = r.seats.find((x) => x.seatId === pid);
        return s && !s.isAi;
      });
      if (members.length < 2) return this.chatErr(seat, "群組至少要 2 位玩家");
      const nameOf = (pid) => { const s = r.seats.find((x) => x.seatId === pid); return s ? s.name : ""; };
      const name = String(msg.name || "").trim().slice(0, 12) || members.map(nameOf).filter(Boolean).join("、").slice(0, 12);
      const g = { id: "g" + hex(6), name, members, by: seat.seatId };
      c.groups[g.id] = g;
      const sys = { ch: g.id, from: seat.seatId, name: seat.name, text: `${seat.name} 建立了群組「${name}」`, at: Date.now(), sys: true };
      c.msgs.push(sys);
      while (c.msgs.length > 200) c.msgs.shift();
      for (const pid of members) this.sendToSeat(pid, { t: "chat_group", group: g, msg: sys });
      await this.save();
      return;
    }
    if (kind === "chat_leave") {
      const g = c.groups[String(msg.id || "")];
      if (!g || !g.members.includes(seat.seatId)) return;
      const remain = g.members.filter((x) => x !== seat.seatId);
      const sys = { ch: g.id, from: seat.seatId, name: seat.name, text: `${seat.name} 退出了群組`, at: Date.now(), sys: true };
      if (remain.length < 2) {
        const gone = { ...g, members: remain, gone: true };
        delete c.groups[g.id];
        this.sendToSeat(seat.seatId, { t: "chat_group", group: gone });
        for (const pid of remain) this.sendToSeat(pid, { t: "chat_group", group: gone, msg: sys });
      } else {
        g.members = remain;
        c.msgs.push(sys);
        while (c.msgs.length > 200) c.msgs.shift();
        this.sendToSeat(seat.seatId, { t: "chat_group", group: g });
        for (const pid of remain) this.sendToSeat(pid, { t: "chat_group", group: g, msg: sys });
      }
      await this.save();
    }
  }

  /* ══ 成就遙測與局終記錄 ═══════════════════════════════════════
   * tele[engineId]：逐回合在 completeResolution 快照 hp／房間／freeGot，
   * 交易在 settleTrade 計數、腎上腺素在 opAdren 記回合。局終把排名＋
   * 旗標送 LobbyDO /game-result 評估（acct-store.js），新解鎖再以
   * {t:'achv'} 推回座位（lbr-acct.js 的 got）。 */
  teleFor(engineId) {
    const tele = this.room.tele || (this.room.tele = {});
    return tele[engineId] || (tele[engineId] = {
      minHp: null, hp6: null, maxHp6: null, everShadow: false,
      trades: 0, adrenRounds: [], airdrop: false, lastFreeGot: 0,
    });
  }

  snapshotTele() {
    if (!this.state) return;
    for (const p of this.state.players) {
      const t = this.teleFor(p.id);
      if (!p.isShadow) {
        t.minHp = t.minHp == null ? p.hp : Math.min(t.minHp, p.hp);
        if (this.state.round >= 6) { t.hp6 = p.hp; t.maxHp6 = p.maxHp; }
      } else {
        t.everShadow = true;
      }
      const fg = (p.stats && p.stats.freeGot) || 0;
      if (p.roomId === "202" && fg > (t.lastFreeGot || 0)) t.airdrop = true;
      t.lastFreeGot = fg;
    }
  }

  async recordResult() {
    const r = this.room;
    if (r.resultRecorded || !this.state || !this.state.result) return;
    r.resultRecorded = true;
    const st = this.state;
    const reason = st.result.reason;
    const kind = reason === "all_shadow" ? "all_shadow" : reason === "last_survivor" ? "sole_survivor" : "rounds";
    const byId = new Map(st.players.map((p) => [p.id, p]));
    const botRanks = st.result.ranking.filter((x) => x.isBot).map((x) => x.rank);
    const minBotRank = botRanks.length ? Math.min(...botRanks) : null;
    const players = [];
    const trades = {};
    const flags = {};
    const site = {};
    for (const x of st.result.ranking) {
      const p = byId.get(x.id);
      const seat = this.seatByEngineId(x.id);
      const sub = seat && !seat.isAi ? seat.sub : null;
      const prof = careerToClient(p ? p.career : null);
      players.push({ sub, name: x.name, bot: !!x.isBot, prof, rank: x.rank, alive: !x.isShadow, hp: x.hp });
      if (!sub) continue;
      const t = (r.tele || {})[x.id] || {};
      const stats = (p && p.stats) || {};
      trades[sub] = t.trades || 0;
      flags[sub] = {
        flawless: t.hp6 != null && t.maxHp6 != null && t.hp6 >= t.maxHp6,
        lastBreath: t.minHp === 1 && !x.isShadow,
        revive: (stats.revives || 0) >= 1 && !x.isShadow,
        selfSufficient: !x.isShadow && (stats.damageSupply || 0) === 0,
        goldHeist: (x.goldBars || 0) >= 3,
        airdrop: !!t.airdrop,
        undying: (t.adrenRounds || []).filter((n) => n >= 1 && n <= 6).length >= 6,
        flyer: (stats.flights || 0) >= 2,
        vsAi: minBotRank != null && x.rank < minBotRank,
      };
      /* 本站自建成就（achv-defs-site.js）：用局終引擎玩家本體跑
       * 來源 achievementsFor＋移植修正，達成清單隨 game 送 LobbyDO
       * 入帳。引擎玩家不在 byId 時（理論上不發生）跳過不擋結算。 */
      if (p) {
        site[sub] = evaluateSiteAchv(E, p, { playerCount: st.players.length }).map(siteDefId);
      }
    }
    const game = {
      id: `${r.code}-${r.createdAt}`, code: r.code, endedAt: Date.now(),
      kind, rounds: st.round, trades, flags, players, site,
    };
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      const res = await stub.fetch("https://lobby/game-result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game }),
      });
      const data = await res.json();
      const unlocked = (data && data.unlocked) || {};
      for (const [sub, list] of Object.entries(unlocked)) {
        const seat = r.seats.find((s) => s.sub === sub && !s.isAi);
        if (seat && list.length) this.sendToSeat(seat.seatId, { t: "achv", list });
      }
    } catch { /* 紀錄失敗不擋結算 */ }
  }

  async broadcast() {
    if (!this.room) return;
    for (const seat of this.room.seats) {
      if (seat.isAi) continue;
      const msg = JSON.stringify(this.roomMessageFor(seat));
      for (const ws of this.ctx.getWebSockets(`seat:${seat.seatId}`)) {
        try { ws.send(msg); } catch {}
      }
    }
    const watchMsg = JSON.stringify(this.roomMessageFor(null));
    for (const ws of this.ctx.getWebSockets("watch")) {
      try { ws.send(watchMsg); } catch {}
    }
  }

  /* ══ 舊 k 協定路由（本站前端／階段一測試相容）══════════════════ */
  async handleSeatMessage(seat, kind, msg) {
    const r = this.room;
    const id = this.engineIdOf(seat);
    switch (kind) {
      case "ready": this.opReady(seat, msg.on); return;
      case "start": this.opStart(seat); return;
      case "kick": {
        const target = r.seats.find((s) => s.seatId === msg.seatId);
        if (target) this.opKick(seat, target.no);
        return;
      }
      case "leave": await this.opLeave(seat); return;
      case "add_ai": this.opAddBot(seat); return;
      case "close": {
        if (!seat.isHost) return this.err(seat, "只有房主可以關閉房間");
        if (r.status !== "lobby") return this.err(seat, "遊戲已開始");
        return this.dissolve("closed");
      }
      case "career": this.legacyCareer(seat, msg); return;
      case "genes": this.legacyGenes(seat, msg); return;
      case "move": {
        if (!id || r.phase !== "move") return;
        const path = Array.isArray(msg.path) ? msg.path.filter((x) => typeof x === "string" && D.ROOM_MAP.has(x)).slice(0, 16) : [];
        r.subs.move[id] = { path, gasVote: typeof msg.gasVote === "string" ? msg.gasVote : undefined, skillUse: msg.skillUse || undefined };
        this.checkAdvance();
        return;
      }
      case "decide": {
        if (!id || r.phase !== "decide") return;
        r.lbr.actSubs[id] = (msg.decide && typeof msg.decide === "object") ? msg.decide : msg;
        const humans = this.state.players.filter((p) => !p.isBot);
        if (humans.every((p) => r.lbr.actSubs[p.id] || r.lbr.earlyDone[p.id] || (r.autoPlayers || []).includes(p.id))) this.finishAct();
        return;
      }
      case "items": {
        if (!id || r.phase !== "itemphase") return;
        const uses = Array.isArray(msg.itemUses) ? msg.itemUses : ((msg.payload || {}).itemUses || []);
        if (r.itemsMode === "sequential") this.submitItemTurn(id, uses);
        else { r.subs.items[id] = { itemUses: uses }; this.checkAdvance(); }
        return;
      }
      case "answer_trade": {
        if (!this.state) return;
        E.answerTrade(this.state, msg.index, !!msg.accept);
        return;
      }
      case "swap_answer": {
        if (!this.state) return;
        const fromSeat = r.seats.find((s) => s.seatId === msg.fromSeatId);
        const fromId = fromSeat ? this.engineIdOf(fromSeat) : null;
        if (fromId) this.opSwapAnswer(seat, fromId, !!msg.accept);
        return;
      }
      case "autopilot": {
        seat.auto = !!msg.on;
        this.recomputeAuto();
        return;
      }
      case "items_mode": {
        if (!seat.isHost) return;
        const mode = msg.mode === "all" ? "simultaneous" : "sequential";
        if (r.phase === "itemphase") r.itemsModeNext = mode;
        else r.itemsMode = mode;
        return;
      }
      case "force": {
        if (!seat.isHost) return this.err(seat, "只有房主可以強制推進");
        this.forceAdvance();
        return;
      }
      default: return;
    }
  }
}
