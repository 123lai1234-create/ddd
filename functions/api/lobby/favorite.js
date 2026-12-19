// POST /api/lobby/favorite — 收藏/取消收藏一組大廳分享碼（toggle）。
// body: {codeId}
// 收藏關係存 lobby_favorites，lobby_codes.fav_count 同步增減（下限 0）。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
  touchProfile,
} from "../../_lib/lobby-db.js";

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
  const codeId = Math.floor(Number(body && body.codeId));
  if (!Number.isFinite(codeId) || codeId <= 0) {
    return Response.json({ ok: false, error: "bad-code-id" }, { status: 400 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: false, error: "no-db" }, { status: 503 });
  }
  await ensureLobbyTables(env);
  await touchProfile(env, user);

  const target = await neonQuery(
    env,
    "SELECT id FROM lobby_codes WHERE id = $1",
    [codeId],
  );
  if (!target || !target.length) {
    return Response.json({ ok: false, error: "code-not-found" }, { status: 404 });
  }
  const fav = await neonQuery(
    env,
    "SELECT 1 AS x FROM lobby_favorites WHERE google_sub = $1 AND code_id = $2",
    [user.sub, codeId],
  );
  let isFav;
  if (fav && fav.length) {
    await neonQuery(
      env,
      "DELETE FROM lobby_favorites WHERE google_sub = $1 AND code_id = $2",
      [user.sub, codeId],
    );
    await neonQuery(
      env,
      "UPDATE lobby_codes SET fav_count = GREATEST(fav_count - 1, 0) WHERE id = $1",
      [codeId],
    );
    isFav = false;
  } else {
    await neonQuery(
      env,
      `INSERT INTO lobby_favorites (google_sub, code_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [user.sub, codeId],
    );
    await neonQuery(
      env,
      "UPDATE lobby_codes SET fav_count = fav_count + 1 WHERE id = $1",
      [codeId],
    );
    isFav = true;
  }
  const rows = await neonQuery(
    env,
    "SELECT fav_count FROM lobby_codes WHERE id = $1",
    [codeId],
  );
  return Response.json({
    ok: true,
    isFav,
    favCount: rows && rows[0] ? rows[0].fav_count : 0,
  });
}
