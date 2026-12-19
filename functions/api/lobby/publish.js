// POST /api/lobby/publish — 把一組挑戰分享碼發布到大廳。
// body: {code, title?}
//
// 碼在 server 端用 share-code.js 自行 decode 驗證（格式、校驗字元、
// 版本、範圍），展示欄位（角色/波次/HP/敵速/種子）一律取 server 解碼
// 結果，不信任 client 自帶的解碼欄位。每位玩家最多同時發布 30 組
// （超過請先刪舊的）；同一人重複發布同一組碼回 already（冪等）。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
  touchProfile,
  logActivity,
  cleanTitle,
  HH51Code,
} from "../../_lib/lobby-db.js";

const MAX_CODES_PER_USER = 30;

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad-json" }, { status: 400 });
  }
  let decoded;
  try {
    decoded = HH51Code.decode(body && body.code);
  } catch (e) {
    return Response.json(
      { ok: false, error: "bad-code", detail: e.code || "bad-format" },
      { status: 400 },
    );
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: false, error: "no-db" }, { status: 503 });
  }
  await ensureLobbyTables(env);
  const profile = await touchProfile(env, user);
  const displayName = (profile && profile.display_name) || String(user.name || "").slice(0, 64);

  const existing = await neonQuery(
    env,
    "SELECT id FROM lobby_codes WHERE google_sub = $1 AND code = $2",
    [user.sub, decoded.code],
  );
  if (existing && existing.length) {
    return Response.json({ ok: true, already: true, id: existing[0].id, code: decoded.code });
  }
  const countRows = await neonQuery(
    env,
    "SELECT COUNT(*)::int AS n FROM lobby_codes WHERE google_sub = $1",
    [user.sub],
  );
  if (countRows && countRows[0] && countRows[0].n >= MAX_CODES_PER_USER) {
    return Response.json({ ok: false, error: "too-many-codes" }, { status: 409 });
  }
  const rows = await neonQuery(
    env,
    `INSERT INTO lobby_codes
       (google_sub, display_name, code, title, char_id, char_name, seed, wave, hp, spd)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, created_at`,
    [
      user.sub,
      displayName,
      decoded.code,
      cleanTitle(body.title),
      decoded.charId,
      decoded.charName,
      decoded.seed,
      decoded.wave,
      decoded.hp,
      decoded.spd,
    ],
  );
  const id = rows && rows[0] ? rows[0].id : null;
  await logActivity(
    env,
    user,
    "code",
    `發布挑戰碼 ${decoded.code}（${HH51Code.describe(decoded)}）`,
  );
  return Response.json({ ok: true, id, code: decoded.code, settings: decoded });
}
