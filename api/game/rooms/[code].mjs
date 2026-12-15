// api/game/rooms/[code].mjs — 禁閉逃殺線上房間：單一房間的操作
//
// 路由（Vercel 明確檔案路由，見 api/game/[...all].mjs 檔頭的實測說明）：
//   GET  /api/game/rooms/<code>?token=<t>   房間狀態（帶 token 才回本人 private 切片）
//   POST /api/game/rooms/<code>  body { op, token, ... }：
//     join     { name, password? }          加入（只限 lobby）→ { playerId, token }
//     leave    { token }                    離開（房主離開＝解散房間）
//     ready    { token, ready }             準備切換
//     start    { token }                    房主限定：全員準備後開始 → status=setup
//     action   { token, phase, payload }    送出行動（setup/move/decide/instant/answer-trade）
//     actions  { token }                    房主限定：拉未處理的行動（不自動 consume）
//     consume  { token, ids:[...] }         房主限定：標記行動已套用
//     snapshot { token, snapshot, privates, status? }  房主限定：寫入公開快照＋各人私有切片
//     close    { token }                    房主限定：解散房間
//
// 憑證模型：token 是加入時發的隨機字串，只存在本人那一列；
// private 切片只在 token 對上時回傳，別人（或沒帶 token）只拿得到公開快照。
// 資料層與 api/game/rooms.mjs 同款（inline Neon helper，不跨檔 import）。

import { createHash, randomBytes } from "node:crypto";

// ── inline Neon HTTP SQL helper（與 api/game/[...all].mjs 同款）────────────
const FALLBACK_DB_URL =
  "postgresql://neondb_owner:npg_ulB9zySiAr8J@ep-aged-waterfall-amnn2xye-pooler.c-5.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
const _UA = "Mozilla/5.0 (compatible; donttalk-games/1.0)";
function _dbUrl() { return process.env.DATABASE_URL || FALLBACK_DB_URL; }
function _endpoint(url) { const u = new URL(url); return `https://${u.hostname}/sql`; }
let _dbEndpoint = null, _dbSrc = null;
function _conn() { const url = _dbUrl(); if (url !== _dbSrc) { _dbSrc = url; _dbEndpoint = _endpoint(url); } return _dbEndpoint; }
async function dbq(sql, params = []) {
  const url = _dbUrl();
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6000);
  let res;
  try {
    res = await fetch(_conn(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": _UA, "Neon-Connection-String": url },
      body: JSON.stringify({ query: sql, params }),
      signal: ctrl.signal,
    });
  } catch (e) { clearTimeout(tid); throw new Error(`Neon fetch failed: ${e.name}: ${e.message}`); }
  clearTimeout(tid);
  const text = await res.text();
  if (!res.ok) throw new Error(`Neon HTTP ${res.status}: ${text.slice(0, 200)}`);
  let parsed; try { parsed = JSON.parse(text); } catch (e) { throw new Error(`Neon JSON parse: ${e.message}`); }
  if (parsed.error) throw new Error(parsed.error.message || "Neon error");
  return { rows: Array.isArray(parsed.rows) ? parsed.rows : [] };
}
async function q(sql, params = []) { return await dbq(sql, params); }

// ── helpers ───────────────────────────────────────────────────────────
const H_JSON = { "Content-Type": "application/json; charset=utf-8" };
function json(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status || 200,
    headers: { ...H_JSON, ...(init.headers || {}) },
  });
}

// ── CORS（與 api/game/[...all].mjs 同款）──────────────────────────────
const CORS_ALLOWED_ORIGIN = 'https://donttalk.pages.dev';
const CORS_ALLOW_METHODS = 'GET, POST, OPTIONS';
const CORS_ALLOW_HEADERS = 'Content-Type, Authorization, X-Sync-Secret';
function corsHeaders(request) {
  const origin = request?.headers?.get?.('origin') || '';
  if (origin !== CORS_ALLOWED_ORIGIN) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' };
}
function withCors(request, res) {
  const h = corsHeaders(request);
  for (const [k, v] of Object.entries(h)) { try { res.headers.set(k, v); } catch {} }
  return res;
}
function preflightResponse(request) {
  const origin = request?.headers?.get?.('origin') || '';
  const headers = {
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
  };
  if (origin === CORS_ALLOWED_ORIGIN) headers['Access-Control-Allow-Origin'] = origin;
  return new Response(null, { status: 204, headers });
}

// ── 小工具 ────────────────────────────────────────────────────────────
function _cleanName(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 10) || "玩家";
}
function newToken() { return randomBytes(24).toString("hex"); }
function newPlayerId() { return "u" + randomBytes(4).toString("hex"); }
function hashPassword(code, password) {
  if (!password) return null;
  return createHash("sha256").update(`${code}:${password}`).digest("hex");
}
const ACTION_PHASES = new Set(["setup", "move", "decide", "instant", "answer-trade"]);
const ROOM_STATUSES = new Set(["lobby", "setup", "playing", "ended"]);

let _roomsReady = false;
async function ensureRoomTables() {
  if (_roomsReady) return true;
  try {
    await q(`
      CREATE TABLE IF NOT EXISTS game_rooms (
        code VARCHAR(8) PRIMARY KEY,
        host_name VARCHAR(24) NOT NULL,
        max_players INTEGER NOT NULL DEFAULT 6,
        player_count INTEGER NOT NULL DEFAULT 1,
        has_password BOOLEAN NOT NULL DEFAULT FALSE,
        password_hash VARCHAR(128),
        status VARCHAR(16) NOT NULL DEFAULT 'lobby',
        snapshot JSONB,
        version INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await q(`
      CREATE TABLE IF NOT EXISTS game_room_players (
        code VARCHAR(8) NOT NULL REFERENCES game_rooms(code) ON DELETE CASCADE,
        player_id VARCHAR(16) NOT NULL,
        name VARCHAR(24) NOT NULL,
        token VARCHAR(64) NOT NULL,
        is_host BOOLEAN NOT NULL DEFAULT FALSE,
        ready BOOLEAN NOT NULL DEFAULT FALSE,
        private JSONB,
        joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (code, player_id)
      )`);
    await q(`
      CREATE TABLE IF NOT EXISTS game_room_actions (
        id BIGSERIAL PRIMARY KEY,
        code VARCHAR(8) NOT NULL REFERENCES game_rooms(code) ON DELETE CASCADE,
        player_id VARCHAR(16) NOT NULL,
        round INTEGER NOT NULL DEFAULT 0,
        phase VARCHAR(16) NOT NULL,
        payload JSONB NOT NULL,
        consumed BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await q(`CREATE INDEX IF NOT EXISTS game_rooms_status_idx ON game_rooms (status, created_at DESC)`);
    await q(`CREATE INDEX IF NOT EXISTS game_room_players_token_idx ON game_room_players (code, token)`);
    await q(`CREATE INDEX IF NOT EXISTS game_room_actions_poll_idx ON game_room_actions (code, consumed, id)`);
    _roomsReady = true;
    return true;
  } catch (e) {
    console.error("game_rooms table init failed:", String(e && e.message));
    return false;
  }
}

async function getRoom(code) {
  const res = await q(
    `SELECT code, host_name, max_players, player_count, has_password, password_hash, status, snapshot, version
     FROM game_rooms WHERE code = $1`,
    [code],
  );
  return (res.rows && res.rows[0]) || null;
}
async function listPlayers(code) {
  const res = await q(
    `SELECT player_id, name, is_host, ready, joined_at
     FROM game_room_players WHERE code = $1 ORDER BY joined_at ASC, player_id ASC`,
    [code],
  );
  return res.rows || [];
}
async function getPlayerByToken(code, token) {
  if (!token || typeof token !== "string") return null;
  const res = await q(
    `SELECT player_id, name, is_host, ready, private
     FROM game_room_players WHERE code = $1 AND token = $2`,
    [code, token],
  );
  return (res.rows && res.rows[0]) || null;
}
function publicPlayers(rows) {
  return rows.map((r) => ({
    playerId: r.player_id,
    name: r.name,
    isHost: !!r.is_host,
    ready: !!r.ready,
  }));
}

// ── ops ───────────────────────────────────────────────────────────────
async function opJoin(code, room, body) {
  if (room.status !== "lobby") return json({ ok: false, error: "遊戲已經開始，不能加入" }, { status: 409 });
  if ((Number(room.player_count) || 0) >= (Number(room.max_players) || 8)) {
    return json({ ok: false, error: "房間已滿" }, { status: 409 });
  }
  if (room.has_password) {
    const pw = typeof body.password === "string" ? body.password.slice(0, 32) : "";
    if (!pw || hashPassword(code, pw) !== room.password_hash) {
      return json({ ok: false, error: "房間密碼錯誤" }, { status: 403 });
    }
  }
  let name = _cleanName(body.name);
  const existing = await listPlayers(code);
  const names = new Set(existing.map((p) => p.name));
  if (names.has(name)) {
    let i = 2;
    while (names.has(name.slice(0, 8) + "#" + i)) i++;
    name = name.slice(0, 8) + "#" + i;
  }
  const playerId = newPlayerId();
  const token = newToken();
  await q(
    `INSERT INTO game_room_players (code, player_id, name, token, is_host, ready)
     VALUES ($1, $2, $3, $4, FALSE, FALSE)`,
    [code, playerId, name, token],
  );
  await q(`UPDATE game_rooms SET player_count = player_count + 1, updated_at = NOW() WHERE code = $1`, [code]);
  return json({ ok: true, code, playerId, token, name });
}

async function opLeave(code, room, me) {
  if (me.is_host) {
    await q(`DELETE FROM game_rooms WHERE code = $1`, [code]);
    return json({ ok: true, dissolved: true });
  }
  await q(`DELETE FROM game_room_players WHERE code = $1 AND player_id = $2`, [code, me.player_id]);
  await q(`UPDATE game_rooms SET player_count = player_count - 1, updated_at = NOW() WHERE code = $1 AND player_count > 0`, [code]);
  return json({ ok: true });
}

async function opReady(code, room, me, body) {
  if (room.status !== "lobby") return json({ ok: false, error: "遊戲已經開始" }, { status: 409 });
  const ready = !!body.ready;
  await q(`UPDATE game_room_players SET ready = $1 WHERE code = $2 AND player_id = $3`, [ready, code, me.player_id]);
  return json({ ok: true, ready });
}

async function opStart(code, room, me) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以開始" }, { status: 403 });
  if (room.status !== "lobby") return json({ ok: false, error: "已經開始了" }, { status: 409 });
  const players = await listPlayers(code);
  if (players.length < 2) return json({ ok: false, error: "至少要 2 位玩家" }, { status: 409 });
  const notReady = players.filter((p) => !p.is_host && !p.ready);
  if (notReady.length) {
    return json({ ok: false, error: "還有玩家未準備", notReady: notReady.map((p) => p.name) }, { status: 409 });
  }
  const res = await q(
    `UPDATE game_rooms SET status = 'setup', version = version + 1, updated_at = NOW()
     WHERE code = $1 RETURNING version`,
    [code],
  );
  return json({ ok: true, status: "setup", version: Number((res.rows[0] || {}).version) || 0 });
}

async function opAction(code, room, me, body) {
  const phase = String(body.phase || "");
  if (!ACTION_PHASES.has(phase)) return json({ ok: false, error: "unknown phase" }, { status: 400 });
  const payload = body.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ ok: false, error: "invalid payload" }, { status: 400 });
  }
  if (JSON.stringify(payload).length > 20000) return json({ ok: false, error: "payload too large" }, { status: 413 });
  const round = Math.max(0, Math.min(99, Math.round(Number(payload.round) || 0)));
  const res = await q(
    `INSERT INTO game_room_actions (code, player_id, round, phase, payload)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [code, me.player_id, round, phase, JSON.stringify(payload)],
  );
  return json({ ok: true, id: Number((res.rows[0] || {}).id) || null });
}

async function opActions(code, room, me) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以拉取行動" }, { status: 403 });
  const res = await q(
    `SELECT id, player_id, round, phase, payload, created_at
     FROM game_room_actions
     WHERE code = $1 AND consumed = FALSE
     ORDER BY id ASC LIMIT 100`,
    [code],
  );
  const actions = (res.rows || []).map((r) => ({
    id: Number(r.id),
    playerId: r.player_id,
    round: Number(r.round) || 0,
    phase: r.phase,
    payload: r.payload,
    createdAt: r.created_at || null,
  }));
  return json({ ok: true, actions });
}

async function opConsume(code, room, me, body) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以標記行動" }, { status: 403 });
  const ids = Array.isArray(body.ids) ? body.ids.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n > 0).slice(0, 200) : [];
  for (const id of ids) {
    await q(`UPDATE game_room_actions SET consumed = TRUE WHERE code = $1 AND id = $2`, [code, id]);
  }
  return json({ ok: true, consumed: ids.length });
}

async function opSnapshot(code, room, me, body) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以寫入快照" }, { status: 403 });
  const snapshot = body.snapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return json({ ok: false, error: "invalid snapshot" }, { status: 400 });
  }
  if (JSON.stringify(snapshot).length > 120000) return json({ ok: false, error: "snapshot too large" }, { status: 413 });
  const status = ROOM_STATUSES.has(body.status) && body.status !== "lobby" ? body.status : null;
  const res = await q(
    `UPDATE game_rooms
     SET snapshot = $1, version = version + 1, updated_at = NOW(),
         status = COALESCE($2, status)
     WHERE code = $3 RETURNING version`,
    [JSON.stringify(snapshot), status, code],
  );
  const privates = body.privates && typeof body.privates === "object" ? body.privates : {};
  for (const [playerId, priv] of Object.entries(privates)) {
    if (priv == null) {
      await q(`UPDATE game_room_players SET private = NULL WHERE code = $1 AND player_id = $2`, [code, playerId]);
    } else {
      if (JSON.stringify(priv).length > 40000) continue;
      await q(`UPDATE game_room_players SET private = $1 WHERE code = $2 AND player_id = $3`,
        [JSON.stringify(priv), code, playerId]);
    }
  }
  return json({ ok: true, version: Number((res.rows[0] || {}).version) || 0 });
}

async function opClose(code, room, me) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以解散房間" }, { status: 403 });
  await q(`DELETE FROM game_rooms WHERE code = $1`, [code]);
  return json({ ok: true });
}

// ── handlers ──────────────────────────────────────────────────────────
async function stateHandler(code, request) {
  const room = await getRoom(code);
  if (!room) return json({ ok: false, error: "房間不存在" }, { status: 404 });
  const u = new URL(request.url);
  const token = u.searchParams.get("token") || "";
  const players = await listPlayers(code);
  let me = null;
  let priv = null;
  if (token) {
    me = await getPlayerByToken(code, token);
    if (me) priv = me.private != null ? me.private : null;
  }
  return json({
    ok: true,
    code,
    status: room.status,
    version: Number(room.version) || 0,
    maxPlayers: Number(room.max_players) || 0,
    hasPassword: !!room.has_password,
    players: publicPlayers(players),
    snapshot: room.snapshot != null ? room.snapshot : null,
    private: priv,
    you: me ? { playerId: me.player_id, isHost: !!me.is_host, ready: !!me.ready } : null,
  });
}

async function opsHandler(code, request) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, { status: 400 }); }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid body" }, { status: 400 });
  const op = String(body.op || "");

  const room = await getRoom(code);
  if (!room) return json({ ok: false, error: "房間不存在" }, { status: 404 });

  if (op === "join") return opJoin(code, room, body);

  const me = await getPlayerByToken(code, body.token);
  if (!me) return json({ ok: false, error: "unauthorized" }, { status: 401 });

  switch (op) {
    case "leave": return opLeave(code, room, me);
    case "ready": return opReady(code, room, me, body);
    case "start": return opStart(code, room, me);
    case "action": return opAction(code, room, me, body);
    case "actions": return opActions(code, room, me);
    case "consume": return opConsume(code, room, me, body);
    case "snapshot": return opSnapshot(code, room, me, body);
    case "close": return opClose(code, room, me);
    default: return json({ ok: false, error: "unknown op" }, { status: 400 });
  }
}

async function handleRoomRequest(request) {
  try {
    if (request.method === "OPTIONS") return preflightResponse(request);
    const u = new URL(request.url);
    const seg = (u.pathname.replace(/\/+$/, "").split("/").pop() || "").toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(seg)) return withCors(request, json({ ok: false, error: "invalid room code" }, { status: 400 }));
    if (!(await ensureRoomTables())) return withCors(request, json({ ok: false, error: "db unavailable" }, { status: 503 }));
    if (request.method === "GET") return withCors(request, await stateHandler(seg, request));
    if (request.method === "POST") return withCors(request, await opsHandler(seg, request));
    return withCors(request, json({ ok: false, error: "method not allowed" }, { status: 405 }));
  } catch (e) {
    return withCors(request, json({ ok: false, error: (e && e.message) || "伺服器錯誤" }, { status: 500 }));
  }
}

// ── Node runtime wrapper（與 api/game/[...all].mjs 同款）────────────────
async function readNodeBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  const isNodeRes = res && typeof res.setHeader === "function" && typeof res.end === "function";
  if (!isNodeRes) {
    return handleRoomRequest(req);
  }
  try {
    const host = (req.headers && req.headers.host) || "localhost";
    const proto = (req.headers && req.headers["x-forwarded-proto"]) || "https";
    const url = `${proto}://${host}${req.url || "/"}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (v === undefined) continue;
      try { headers.set(k, Array.isArray(v) ? v.join(", ") : String(v)); } catch {}
    }
    let body;
    if (req.method && req.method !== "GET" && req.method !== "HEAD") {
      const buf = await readNodeBody(req);
      if (buf.length > 0) body = buf;
    }
    const webReq = new Request(url, { method: req.method || "GET", headers, body });
    const webRes = await handleRoomRequest(webReq);
    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      try { res.setHeader(key, value); } catch {}
    });
    const text = await webRes.text();
    res.end(text);
  } catch (e) {
    try {
      if (!res.headersSent) res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: (e && e.message) || "伺服器錯誤" }));
    } catch {}
  }
}

export const config = { maxDuration: 60 };
