// api/game/rooms.mjs — 禁閉逃殺線上房間：建立房間（POST）／公開房間列表（GET）
//
// 路由（Vercel 明確檔案路由，見 api/game/[...all].mjs 檔頭的實測說明）：
//   POST /api/game/rooms   建立房間，回傳 { code, playerId, token }
//   GET  /api/game/rooms   大廳列表（只列 lobby 中的房間）
// 單一房間的操作在 api/game/rooms/[code].mjs。
//
// 資料層：Neon HTTP SQL API，與 api/game/[...all].mjs 同款 inline helper
// （依本 repo 慣例，api/ 下的 function 檔案不跨檔 import，各自獨立一份）。
// 建表 SQL 同 migrations/2026-12-15-game-rooms.sql，這裡 lazy ensure。
// 房間密碼只存 SHA-256(code + ':' + password) hex，不存明文。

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

// ── CORS（靜態站在 Cloudflare Pages，API 在 Vercel；與 [...all].mjs 同款）──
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

// ── 房間共用小工具 ────────────────────────────────────────────────────
function _cleanName(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 10) || "玩家";
}
function _int(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newRoomCode() {
  const b = randomBytes(6);
  let s = "";
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
}
function newToken() { return randomBytes(24).toString("hex"); }
function newPlayerId() { return "u" + randomBytes(4).toString("hex"); }
function hashPassword(code, password) {
  if (!password) return null;
  return createHash("sha256").update(`${code}:${password}`).digest("hex");
}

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

/* 機會式清理：超過 12 小時的房間（連同成員／行動，靠 FK cascade） */
async function cleanupOldRooms() {
  try {
    await q(`DELETE FROM game_rooms WHERE created_at < NOW() - INTERVAL '12 hours'`);
  } catch { /* 清理失敗不影響主流程 */ }
}

// ── handlers ──────────────────────────────────────────────────────────
async function createRoomHandler(request) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, { status: 400 }); }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid body" }, { status: 400 });

  const name = _cleanName(body.name);
  const maxPlayers = _int(body.maxPlayers, 2, 8, 6);
  const password = typeof body.password === "string" ? body.password.slice(0, 32) : "";

  if (!(await ensureRoomTables())) return json({ ok: false, error: "db unavailable" }, { status: 503 });
  await cleanupOldRooms();

  /* 房號撞號就重抽（最多 5 次） */
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newRoomCode();
    const playerId = newPlayerId();
    const token = newToken();
    try {
      await q(
        `INSERT INTO game_rooms (code, host_name, max_players, player_count, has_password, password_hash, status)
         VALUES ($1, $2, $3, 1, $4, $5, 'lobby')`,
        [code, name, maxPlayers, !!password, hashPassword(code, password)],
      );
    } catch { continue; /* 主鍵撞號 → 重抽 */ }
    try {
      await q(
        `INSERT INTO game_room_players (code, player_id, name, token, is_host, ready)
         VALUES ($1, $2, $3, $4, TRUE, FALSE)`,
        [code, playerId, name, token],
      );
    } catch (e) {
      try { await q(`DELETE FROM game_rooms WHERE code = $1`, [code]); } catch {}
      console.error("room host insert failed:", String(e && e.message));
      return json({ ok: false, error: "create failed" }, { status: 503 });
    }
    return json({ ok: true, code, playerId, token, maxPlayers });
  }
  return json({ ok: false, error: "create failed" }, { status: 503 });
}

async function listRoomsHandler() {
  if (!(await ensureRoomTables())) return json({ ok: false, rooms: [], error: "db unavailable" }, { status: 503 });
  try {
    const res = await q(
      `SELECT code, host_name, max_players, player_count, has_password, created_at
       FROM game_rooms
       WHERE status = 'lobby'
       ORDER BY created_at DESC
       LIMIT 50`,
    );
    const rooms = (res.rows || []).map((r) => ({
      code: r.code,
      hostName: r.host_name,
      players: Number(r.player_count) || 0,
      maxPlayers: Number(r.max_players) || 0,
      hasPassword: !!r.has_password,
      createdAt: r.created_at || null,
    }));
    return json({ ok: true, rooms });
  } catch (e) {
    console.error("room list failed:", String(e && e.message));
    return json({ ok: false, rooms: [], error: "query failed" }, { status: 503 });
  }
}

// ── router ────────────────────────────────────────────────────────────
async function handleRoomsRequest(request) {
  try {
    if (request.method === "OPTIONS") return preflightResponse(request);
    if (request.method === "POST") return withCors(request, await createRoomHandler(request));
    if (request.method === "GET") return withCors(request, await listRoomsHandler());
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
    return handleRoomsRequest(req);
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
    const webRes = await handleRoomsRequest(webReq);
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
