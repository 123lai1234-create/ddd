// /api/game-saves — 遊戲雲端存檔（遊戲加強第 5 項方案 A 試點：《51隻旅人》）。
//
// 同源 Pages Function：瀏覽器自動帶 dt_session cookie，進 handler 先用
// getSessionUser() 伺服器端驗章，未登入一律 401。身分鍵只用 google_sub，
// 不把 email／真名寫進 log、回應或存檔內容。
//
// GET  /api/game-saves?game=traveler-51
//   → 200 { ok:true, data:<存檔物件>, updated_at:<ISO> }
//   → 無存檔 200 { ok:true, data:null, updated_at:null }
// POST /api/game-saves   body: { game:"traveler-51", data:<存檔物件> }
//   → 200 { ok:true, stored:true, updated_at:<ISO> }
//   data 必須是 JSON 物件、序列化後 ≤ 64KB；game 只開白名單。
// DATABASE_URL 未設定時照全站慣例安靜降級（GET 回 data:null、POST 回 stored:false）。

import { getSessionUser } from "../_lib/session.js";
import {
  ensureGameSaveTables,
  neonQuery,
  cleanGameId,
} from "../_lib/game-saves-db.js";

const MAX_SAVE_BYTES = 64 * 1024;

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const game = cleanGameId(new URL(request.url).searchParams.get("game"));
  if (!game) {
    return Response.json({ ok: false, error: "bad_game" }, { status: 400 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: true, data: null, updated_at: null });
  }
  try {
    await ensureGameSaveTables(env);
    const rows = await neonQuery(
      env,
      `SELECT data, updated_at FROM game_saves
       WHERE google_sub = $1 AND game = $2`,
      [user.sub, game],
    );
    const row = rows && rows[0];
    if (!row) {
      return Response.json({ ok: true, data: null, updated_at: null });
    }
    return Response.json({
      ok: true,
      data: row.data,
      updated_at: row.updated_at || null,
    });
  } catch {
    return Response.json({ ok: true, data: null, updated_at: null });
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let body = null;
  try { body = await request.json(); } catch { /* fallthrough */ }
  const game = cleanGameId(body && body.game);
  const data = body && body.data;
  if (!game || !data || typeof data !== "object" || Array.isArray(data)) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const serialized = JSON.stringify(data);
  if (new TextEncoder().encode(serialized).length > MAX_SAVE_BYTES) {
    return Response.json({ ok: false, error: "too_large" }, { status: 413 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: true, stored: false });
  }
  try {
    await ensureGameSaveTables(env);
    const rows = await neonQuery(
      env,
      `INSERT INTO game_saves (google_sub, game, data)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (google_sub, game) DO UPDATE
         SET data = EXCLUDED.data, updated_at = now()
       RETURNING updated_at`,
      [user.sub, game, serialized],
    );
    const row = rows && rows[0];
    return Response.json({
      ok: true,
      stored: !!row,
      updated_at: row ? row.updated_at || null : null,
    });
  } catch {
    return Response.json({ ok: true, stored: false });
  }
}
