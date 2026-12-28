// api/game/[...all].mjs — 禁閉逃殺 Lockdown Survival 成績榜（純前端遊戲的「成績層」）
//
// ── 為什麼要另外開一個檔案（2026-11-03 實測）─────────────────────────────
// Vercel git build 上，api/ 目錄裡的 catch-all 檔只會被路由到「單一段」路徑：
//   /api/healthz                     → 200（api/[...catchall].mjs 有吃到）
//   /api/debug-all-200/extra         → Vercel 平台 404（catchall 沒吃到）
//   /api/games/leaderboard           → api/games/[...all].mjs 有吃到
//   /api/games/a/b/c/d/e             → Vercel 平台 404
//   /api/games/rooms/201             → 明確檔案路由 api/games/rooms/[code].mjs 有吃到
// 所以多段路徑要通，只能走「明確檔案路由」——這也是本 repo 2026-11-02 commit 7d152609
// 修 join／輪詢 NOT_FOUND 的同一套做法。這裡用同樣的寫法：
//   /api/game/score        (POST)
//   /api/game/leaderboard  (GET)
//
// ── 資料層 ────────────────────────────────────────────────────────────
// Neon HTTP SQL API（不需要 pg driver），跟 api/[...catchall].mjs 用同一個 DB。
// 邏輯與 catchall 裡的 gameScoreHandler / gameLeaderboardHandler 相同；
// 依本 repo 慣例（api/ 下的 function 檔案不跨檔 import），這裡各自獨立一份。
//
// 遊戲本體 100% 純前端、離線可玩；這個端點只是跨裝置排行榜。
// 前端上傳失敗會靜默降級到 localStorage，不影響遊玩。

import { createHash, randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

/* ── 請求追查（2026-12-17）：每筆請求配一個 requestId，貫穿回應 body、
 * X-Request-Id 標頭與錯誤 log；錯誤回應一律帶 errorCode（結構化原因），
 * 前端可用編號回報、後端可用編號查 log。error 字串欄位保留相容。 */
const als = new AsyncLocalStorage();
function makeRequestId() { return "rq_" + randomBytes(6).toString("hex"); }
function defaultErrorCode(status) {
  return { 400: "BAD_REQUEST", 401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED", 409: "CONFLICT", 500: "INTERNAL", 503: "DB_UNAVAILABLE" }[status] || ("HTTP_" + status);
}

// ── inline Neon HTTP SQL helper（與 catchall 同款）─────────────────────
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
  const status = init.status || 200;
  const store = als.getStore();
  const requestId = store ? store.requestId : null;
  let out = body;
  if (requestId && body && typeof body === "object" && !Array.isArray(body)) {
    out = { ...body, requestId };
    if (out.ok === false) {
      if (!out.errorCode) out.errorCode = defaultErrorCode(status);
      console.error(`[game-api] ${requestId} status=${status} code=${out.errorCode} error=${out.error || ""}`);
    }
  }
  const headers = { ...H_JSON, ...(init.headers || {}) };
  if (requestId) headers["X-Request-Id"] = requestId;
  return new Response(JSON.stringify(out), { status, headers });
}

// ── CORS（靜態站已搬 Cloudflare Pages，API 仍在 Vercel）───────────────
// 瀏覽器從 https://donttalk.pages.dev 跨來源呼叫本站 API 時需要這些標頭；
// 同源呼叫（Vercel 上）不受影響（沒 Origin 或 Origin 不符就不加標頭）。
// Pages 專案若取了別的名字，同步改這裡的 origin（共 4 檔：本檔、
// api/[...catchall].mjs、facility2-server/vercel.mjs、kitchen-server/vercel.mjs）
// 與 Render 聊天服務的 allowlist（見 MIGRATION.md）。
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

let _gameScoresReady = false;
let _gameScoreInserts = 0;

async function ensureGameScoresTable() {
  if (_gameScoresReady) return true;
  try {
    await q(`
      CREATE TABLE IF NOT EXISTS game_scores (
        id BIGSERIAL PRIMARY KEY,
        game VARCHAR(32) NOT NULL DEFAULT 'lockdown-survival',
        name VARCHAR(40) NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        hp INTEGER NOT NULL DEFAULT 0,
        rank INTEGER NOT NULL DEFAULT 0,
        players INTEGER NOT NULL DEFAULT 0,
        difficulty VARCHAR(16) NOT NULL DEFAULT 'normal',
        reason VARCHAR(32) NOT NULL DEFAULT '',
        achievements INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await q(`CREATE INDEX IF NOT EXISTS game_scores_score_idx ON game_scores (score DESC, created_at DESC)`);
    _gameScoresReady = true;
    return true;
  } catch (e) {
    console.error("game_scores table init failed:", String(e && e.message));
    return false;
  }
}

function _cleanName(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 24) || "玩家";
}
function _int(v, lo, hi) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}
const GAME_DIFFICULTIES = new Set(["easy", "normal", "boss"]);
const GAME_REASONS = new Set(["last_survivor", "all_shadow", "six_rounds"]);
// 分榜白名單（2026-12-28）：未帶 game 或不在名單內一律落回 lockdown-survival，既有禁閉逃殺榜行為不變
const GAME_IDS = new Set(["lockdown-survival", "traveler-51"]);
function _gameId(v) { return GAME_IDS.has(v) ? v : "lockdown-survival"; }

// ── handlers ──────────────────────────────────────────────────────────
async function gameScoreHandler(request) {
  if (request.method !== "POST") return json({ ok: false, error: "POST only" }, { status: 405 });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid body" }, { status: 400 });

  const game = _gameId(body.game);
  const name = _cleanName(body.name);
  const score = _int(body.score, 0, 100000);
  const hp = _int(body.hp, 0, 999);
  const rank = _int(body.rank, 0, 999);
  const players = _int(body.players, 1, 99);
  const achievements = _int(body.achievements, 0, 999);
  const difficulty = GAME_DIFFICULTIES.has(body.difficulty) ? body.difficulty : "normal";
  const reason = GAME_REASONS.has(body.reason) ? body.reason : "six_rounds";

  if (!(await ensureGameScoresTable())) {
    return json({ ok: false, error: "db unavailable" }, { status: 503 });
  }
  try {
    const res = await q(
      `INSERT INTO game_scores (game, name, score, hp, rank, players, difficulty, reason, achievements)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, created_at`,
      [game, name, score, hp, rank, players, difficulty, reason, achievements],
    );
    const row = (res.rows && res.rows[0]) || {};

    // 表不要無限長：每 50 次插入清一次，只留前 500 名
    _gameScoreInserts += 1;
    if (_gameScoreInserts % 50 === 0) {
      try {
        await q(`DELETE FROM game_scores WHERE game = $1 AND id NOT IN (
                  SELECT id FROM game_scores WHERE game = $1 ORDER BY score DESC, created_at DESC LIMIT 500)`, [game]);
      } catch { /* 清理失敗不影響寫入 */ }
    }
    return json({ ok: true, id: row.id, createdAt: row.created_at });
  } catch (e) {
    console.error("game score insert failed:", String(e && e.message));
    return json({ ok: false, error: "insert failed" }, { status: 503 });
  }
}

async function gameLeaderboardHandler(request) {
  const u = new URL(request.url);
  const game = _gameId(u.searchParams.get("game"));
  const limit = Math.min(50, Math.max(1, Number(u.searchParams.get("limit") || 20)));
  if (!(await ensureGameScoresTable())) {
    return json({ ok: false, rows: [], error: "db unavailable" }, { status: 503 });
  }
  try {
    const res = await q(
      `SELECT name, score, hp, rank, players, difficulty, reason, achievements, created_at
       FROM game_scores
       WHERE game = $1
       ORDER BY score DESC, created_at DESC
       LIMIT $2`,
      [game, limit],
    );
    const rows = (res.rows || []).map((r) => ({
      name: r.name,
      score: Number(r.score) || 0,
      hp: Number(r.hp) || 0,
      rank: Number(r.rank) || 0,
      players: Number(r.players) || 0,
      difficulty: r.difficulty || "",
      reason: r.reason || "",
      achievements: Number(r.achievements) || 0,
      createdAt: r.created_at || null,
    }));
    return json({ ok: true, rows });
  } catch (e) {
    console.error("game leaderboard read failed:", String(e && e.message));
    return json({ ok: false, rows: [], error: "query failed" }, { status: 503 });
  }
}

// ═══════════════════════════════════════════════════════════════════
// 線上房間（2026-12-15 由 api/game/rooms.mjs + api/game/rooms/[code].mjs 併入）
// ───────────────────────────────────────────────────────────────────
// Vercel Hobby 每筆部署最多 12 個 Serverless Functions，原本 12 檔已滿，
// 新增兩檔變 14 檔 → 部署在 Deploy 階段被拒，故併回本檔（總數回到 12）。
// 本站 catchall 只收得到「單一段」路徑，/api/game/rooms/<code> 兩段路徑
// 到不了函式，所以房間操作改走 query 參數：
//   POST /api/game/rooms                        建立房間 → { code, playerId, token, name }
//   GET  /api/game/rooms                        大廳列表（lobby/setup/playing，含 status 與 aiCount）
//   GET  /api/game/rooms?code=<c>&op=state&token=<t>   房間狀態（帶 token 才回本人 private）
//   POST /api/game/rooms?code=<c>  body { op, token, ... }：
//     join     { name, password?, displayMode? }  加入（只限 lobby）→ { playerId, token, name }
//     leave    { token }                    離開（房主離開＝解散房間）
//     ready    { token, ready }             準備切換
//     add-ai   { token }                    房主限定：AI 虛擬玩家補位（自動準備）
//     start    { token }                    房主限定：滿員＋全員準備後開始 → status=setup
//     action   { token, phase, payload }    送出行動（setup/career/genes/move/decide/instant/answer-trade；
//                                            career/genes/setup 限 setup 階段且伺服器驗證：志願 3 個不重複
//                                            且僅能送一次、基因合計 10 且速度 ≥1、出生房限 6 間）
//     actions  { token }                    房主限定：拉未處理的行動（不自動 consume）
//     consume  { token, ids:[...] }         房主限定：標記行動已套用
//     snapshot { token, snapshot, privates, status? }  房主限定：寫公開快照＋各人私有切片
//     close    { token }                    房主限定：解散房間
// 憑證模型：token 是加入時發的隨機字串，只存在本人那一列；
// private 切片只在 token 對上時回傳，別人（或沒帶 token）只拿得到公開快照。
// 房間密碼只存 SHA-256(code + ':' + password) hex，不存明文。
// 建表 SQL 同 migrations/2026-12-15-game-rooms.sql，這裡 lazy ensure。

function _cleanRoomName(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 10) || "玩家";
}
function _intRoom(v, lo, hi, dflt) {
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
/* 身份顯示（2026-12-15 第一段改版）：displayMode='anon' 時公開顯示名由伺服器
   生成「匿名玩家#XXXX」（playerId 末 4 碼），body 傳來的真名直接丟棄、DB 只存
   顯示名 → 給其他玩家的任何回應都不可能洩漏匿名者的真實名稱。 */
function displayNameFor(displayMode, rawName, playerId) {
  if (displayMode === "anon") {
    return "匿名玩家#" + String(playerId || "").slice(-4).toUpperCase();
  }
  return _cleanRoomName(rawName);
}
function cleanDisplayMode(v) { return v === "anon" ? "anon" : "name"; }
function hashPassword(code, password) {
  if (!password) return null;
  return createHash("sha256").update(`${code}:${password}`).digest("hex");
}
const ACTION_PHASES = new Set(["setup", "career", "genes", "move", "decide", "items", "instant", "answer-trade", "autopilot", "items-mode"]);
const ROOM_STATUSES = new Set(["lobby", "setup", "playing", "ended"]);

/* 第二段改版（開局三段）：職業 id 與出生房 id 白名單（與前端 data.js 的
   LS.CAREERS／LS.SPAWN_POINTS 對應；本檔依 repo 慣例不跨檔 import，故各存一份）。 */
const CAREER_IDS = new Set([
  "shadow_envoy", "beast_tamer", "hacker", "bartender", "mortician", "detective",
  "influencer", "mercenary", "truck_driver", "chemist", "hypnotist", "virus_carrier",
  "vampire", "monk", "warlock", "poisoner", "gene_freak", "lucky", "cheerleader",
  "phantom_thief", "succubus",
]);
const SPAWN_IDS = new Set(["103", "B103", "B303", "B307", "B402", "B603"]);
/* 基因規則（照範本）：三項合計 = 10、速度 ≥ 1、武力／負重可為 0、單項 0–10。 */
function validGenesPayload(g) {
  if (!g || typeof g !== "object" || Array.isArray(g)) return null;
  const out = {};
  let total = 0;
  for (const k of ["might", "weight", "speed"]) {
    const n = Math.round(Number(g[k]));
    if (!Number.isFinite(n) || n < 0 || n > 10) return null;
    out[k] = n; total += n;
  }
  if (out.speed < 1 || total !== 10) return null;
  return out;
}
function validWishesPayload(w) {
  if (!Array.isArray(w) || w.length !== 3) return null;
  const seen = new Set();
  for (const id of w) {
    if (typeof id !== "string" || !CAREER_IDS.has(id) || seen.has(id)) return null;
    seen.add(id);
  }
  return w.slice();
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
    /* 第一段改版（2026-12-15）：AI 補位計數、AI 旗標、身份顯示模式（向後相容補欄位） */
    await q(`ALTER TABLE game_rooms ADD COLUMN IF NOT EXISTS ai_count INTEGER NOT NULL DEFAULT 0`);
    await q(`ALTER TABLE game_room_players ADD COLUMN IF NOT EXISTS is_ai BOOLEAN NOT NULL DEFAULT FALSE`);
    await q(`ALTER TABLE game_room_players ADD COLUMN IF NOT EXISTS display_mode VARCHAR(8) NOT NULL DEFAULT 'name'`);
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

async function createRoomHandler(request) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, { status: 400 }); }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid body" }, { status: 400 });

  const displayMode = cleanDisplayMode(body.displayMode);
  const maxPlayers = _intRoom(body.maxPlayers, 2, 12, 6);
  const password = typeof body.password === "string" ? body.password.slice(0, 32) : "";

  if (!(await ensureRoomTables())) return json({ ok: false, error: "db unavailable" }, { status: 503 });
  await cleanupOldRooms();

  /* 房號撞號就重抽（最多 5 次） */
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newRoomCode();
    const playerId = newPlayerId();
    const token = newToken();
    const name = displayNameFor(displayMode, body.name, playerId);
    try {
      await q(
        `INSERT INTO game_rooms (code, host_name, max_players, player_count, has_password, password_hash, status)
         VALUES ($1, $2, $3, 1, $4, $5, 'lobby')`,
        [code, name, maxPlayers, !!password, hashPassword(code, password)],
      );
    } catch { continue; /* 主鍵撞號 → 重抽 */ }
    try {
      await q(
        `INSERT INTO game_room_players (code, player_id, name, token, is_host, ready, is_ai, display_mode)
         VALUES ($1, $2, $3, $4, TRUE, FALSE, FALSE, $5)`,
        [code, playerId, name, token, displayMode],
      );
    } catch (e) {
      try { await q(`DELETE FROM game_rooms WHERE code = $1`, [code]); } catch {}
      console.error("room host insert failed:", String(e && e.message));
      return json({ ok: false, error: "create failed" }, { status: 503 });
    }
    return json({ ok: true, code, playerId, token, maxPlayers, name, displayMode });
  }
  return json({ ok: false, error: "create failed" }, { status: 503 });
}

async function listRoomsHandler() {
  if (!(await ensureRoomTables())) return json({ ok: false, rooms: [], error: "db unavailable" }, { status: 503 });
  try {
    const res = await q(
      `SELECT code, host_name, max_players, player_count, ai_count, has_password, status, created_at
       FROM game_rooms
       WHERE status IN ('lobby', 'setup', 'playing')
       ORDER BY created_at DESC
       LIMIT 50`,
    );
    const rooms = (res.rows || []).map((r) => ({
      code: r.code,
      hostName: r.host_name,
      players: Number(r.player_count) || 0,
      maxPlayers: Number(r.max_players) || 0,
      aiCount: Number(r.ai_count) || 0,
      hasPassword: !!r.has_password,
      status: r.status || "lobby",
      createdAt: r.created_at || null,
    }));
    return json({ ok: true, rooms });
  } catch (e) {
    console.error("room list failed:", String(e && e.message));
    return json({ ok: false, rooms: [], error: "query failed" }, { status: 503 });
  }
}

async function getRoom(code) {
  const res = await q(
    `SELECT code, host_name, max_players, player_count, ai_count, has_password, password_hash, status, snapshot, version
     FROM game_rooms WHERE code = $1`,
    [code],
  );
  return (res.rows && res.rows[0]) || null;
}
async function listPlayers(code) {
  const res = await q(
    `SELECT player_id, name, is_host, ready, is_ai, display_mode, joined_at
     FROM game_room_players WHERE code = $1 ORDER BY joined_at ASC, player_id ASC`,
    [code],
  );
  return res.rows || [];
}
async function getPlayerByToken(code, token) {
  if (!token || typeof token !== "string") return null;
  const res = await q(
    `SELECT player_id, name, is_host, ready, is_ai, display_mode, private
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
    isAi: !!r.is_ai,
    displayMode: r.display_mode || "name",
  }));
}

// ── 房間 ops ─────────────────────────────────────────────────────────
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
  const displayMode = cleanDisplayMode(body.displayMode);
  const playerId = newPlayerId();
  let name = displayNameFor(displayMode, body.name, playerId);
  const existing = await listPlayers(code);
  const names = new Set(existing.map((p) => p.name));
  if (names.has(name)) {
    let i = 2;
    while (names.has(name.slice(0, 8) + "#" + i)) i++;
    name = name.slice(0, 8) + "#" + i;
  }
  const token = newToken();
  await q(
    `INSERT INTO game_room_players (code, player_id, name, token, is_host, ready, is_ai, display_mode)
     VALUES ($1, $2, $3, $4, FALSE, FALSE, FALSE, $5)`,
    [code, playerId, name, token, cleanDisplayMode(body.displayMode)],
  );
  await q(`UPDATE game_rooms SET player_count = player_count + 1, updated_at = NOW() WHERE code = $1`, [code]);
  return json({ ok: true, code, playerId, token, name, displayMode });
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

/* 房主補位：AI 以虛擬玩家入房（is_ai、ready=true），token 只存 DB 不外發，
   對局開始後由房主端引擎 bots 實際驅動這些座位（第一段改版）。 */
async function opAddAi(code, room, me) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以加 AI" }, { status: 403 });
  if (room.status !== "lobby") return json({ ok: false, error: "遊戲已經開始" }, { status: 409 });
  if ((Number(room.player_count) || 0) >= (Number(room.max_players) || 12)) {
    return json({ ok: false, error: "房間已滿" }, { status: 409 });
  }
  const existing = await listPlayers(code);
  const names = new Set(existing.map((p) => p.name));
  let n = existing.filter((p) => p.is_ai).length + 1;
  let name = "AI-" + n;
  while (names.has(name)) { n++; name = "AI-" + n; }
  const playerId = "ai" + randomBytes(4).toString("hex");
  await q(
    `INSERT INTO game_room_players (code, player_id, name, token, is_host, ready, is_ai, display_mode)
     VALUES ($1, $2, $3, $4, FALSE, TRUE, TRUE, 'name')`,
    [code, playerId, name, newToken()],
  );
  await q(`UPDATE game_rooms SET player_count = player_count + 1, ai_count = ai_count + 1, updated_at = NOW() WHERE code = $1`, [code]);
  return json({ ok: true, playerId, name, aiCount: (Number(room.ai_count) || 0) + 1 });
}

/* 房主逐個移除 AI（僅限等候室、僅限 AI 玩家列） */
async function opRemoveAi(code, room, me, body) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以移除 AI" }, { status: 403 });
  if (room.status !== "lobby") return json({ ok: false, error: "遊戲已經開始" }, { status: 409 });
  const targetId = String(body.playerId || "");
  const players = await listPlayers(code);
  const target = players.find((p) => p.player_id === targetId);
  if (!target || !target.is_ai) return json({ ok: false, error: "找不到這位 AI 玩家" }, { status: 404 });
  await q(`DELETE FROM game_room_players WHERE code = $1 AND player_id = $2`, [code, targetId]);
  await q(`UPDATE game_rooms SET player_count = player_count - 1, ai_count = ai_count - 1, updated_at = NOW() WHERE code = $1 AND player_count > 0`, [code]);
  return json({ ok: true, aiCount: Math.max(0, (Number(room.ai_count) || 0) - 1) });
}

async function opStart(code, room, me) {
  if (!me.is_host) return json({ ok: false, error: "只有房主可以開始" }, { status: 403 });
  if (room.status !== "lobby") return json({ ok: false, error: "已經開始了" }, { status: 409 });
  const players = await listPlayers(code);
  /* 範本制：無準備制、不需滿員，滿 2 人房主即可開始 */
  if (players.length < 2) {
    return json({ ok: false, error: "至少需要 2 位玩家才能開始", missing: 2 - players.length }, { status: 409 });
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
  /* 第二段（開局三段）：setup 階段限定的三種行動，伺服器端驗證規則 */
  if (phase === "career" || phase === "genes" || phase === "setup") {
    if (room.status !== "setup") return json({ ok: false, error: "目前不在開局設定階段" }, { status: 409 });
    if (phase === "career") {
      if (!validWishesPayload(payload.wishes)) {
        return json({ ok: false, error: "志願必須是 3 個不重複的有效職業" }, { status: 400 });
      }
      const dup = await q(
        `SELECT id FROM game_room_actions WHERE code = $1 AND player_id = $2 AND phase = 'career' LIMIT 1`,
        [code, me.player_id],
      );
      if (dup.rows && dup.rows.length) {
        return json({ ok: false, error: "志願已送出，不能重複送出" }, { status: 409 });
      }
    } else if (phase === "genes") {
      if (!validGenesPayload(payload.genes)) {
        return json({ ok: false, error: "基因必須合計 10 點且速度至少 1" }, { status: 400 });
      }
    } else {
      if (!SPAWN_IDS.has(String(payload.spawn || ""))) {
        return json({ ok: false, error: "出生房不合法" }, { status: 400 });
      }
      if (payload.genes != null && !validGenesPayload(payload.genes)) {
        return json({ ok: false, error: "基因必須合計 10 點且速度至少 1" }, { status: 400 });
      }
    }
  }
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

async function roomStateHandler(code, request) {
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
    aiCount: Number(room.ai_count) || 0,
    hasPassword: !!room.has_password,
    players: publicPlayers(players),
    snapshot: room.snapshot != null ? room.snapshot : null,
    private: priv,
    you: me ? { playerId: me.player_id, isHost: !!me.is_host, ready: !!me.ready } : null,
  });
}

async function roomOpsHandler(code, request) {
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
    case "add-ai": return opAddAi(code, room, me);
    case "remove-ai": return opRemoveAi(code, room, me, body);
    case "start": return opStart(code, room, me);
    case "action": return opAction(code, room, me, body);
    case "actions": return opActions(code, room, me);
    case "consume": return opConsume(code, room, me, body);
    case "snapshot": return opSnapshot(code, room, me, body);
    case "close": return opClose(code, room, me);
    default: return json({ ok: false, error: "unknown op" }, { status: 400 });
  }
}

/* /api/game/rooms 入口：無 code → 建房（POST）／列表（GET）；
   有 ?code= → 狀態（GET）／操作（POST，op 在 body）。 */
async function roomsHandler(request) {
  const u = new URL(request.url);
  const codeParam = (u.searchParams.get("code") || "").toUpperCase();
  if (!codeParam) {
    if (request.method === "POST") return createRoomHandler(request);
    if (request.method === "GET") return listRoomsHandler();
    return json({ ok: false, error: "method not allowed" }, { status: 405 });
  }
  if (!/^[A-Z0-9]{4,8}$/.test(codeParam)) return json({ ok: false, error: "invalid room code" }, { status: 400 });
  if (!(await ensureRoomTables())) return json({ ok: false, error: "db unavailable" }, { status: 503 });
  if (request.method === "GET") return roomStateHandler(codeParam, request);
  if (request.method === "POST") return roomOpsHandler(codeParam, request);
  return json({ ok: false, error: "method not allowed" }, { status: 405 });
}

// ── router ────────────────────────────────────────────────────────────
async function handleGameRequest(request) {
  return als.run({ requestId: makeRequestId() }, () => routeGameRequest(request));
}

async function routeGameRequest(request) {
  try {
    const u = new URL(request.url);
    if (request.method === "OPTIONS") return preflightResponse(request);
    // /api/game/score 與 /api/game/leaderboard → 取最後一段
    const seg = (u.pathname.replace(/^\/api\/?/, "").replace(/\/+$/, "") || "").split("/").pop() || "";
    if (seg === "score" && request.method === "POST") return withCors(request, await gameScoreHandler(request));
    if (seg === "leaderboard" && request.method === "GET") return withCors(request, await gameLeaderboardHandler(request));
    if (seg === "rooms") return withCors(request, await roomsHandler(request));
    if (seg === "score") return withCors(request, json({ ok: false, error: "POST only" }, { status: 405 }));
    if (seg === "leaderboard") return withCors(request, json({ ok: false, error: "GET only" }, { status: 405 }));
    return withCors(request, json({ ok: false, error: "not found", path: u.pathname }, { status: 404 }));
  } catch (e) {
    return withCors(request, json({ ok: false, error: (e && e.message) || "伺服器錯誤" }, { status: 500 }));
  }
}

// ── Node runtime wrapper（Vercel Node runtime 要 (req, res) 寫法）──────
async function readNodeBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  const isNodeRes = res && typeof res.setHeader === "function" && typeof res.end === "function";
  if (!isNodeRes) {
    return handleGameRequest(req);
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
    const webRes = await handleGameRequest(webReq);
    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      try { res.setHeader(key, value); } catch {}
    });
    const text = await webRes.text();
    res.end(text);
  } catch (e) {
    try {
      const rid = makeRequestId();
      console.error(`[game-api] ${rid} unhandled:`, String(e && e.message));
      if (!res.headersSent) res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: (e && e.message) || "伺服器錯誤", errorCode: "INTERNAL", requestId: rid }));
    } catch {}
  }
}

export const config = { maxDuration: 60 };
