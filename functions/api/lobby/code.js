// DELETE /api/lobby/code — 刪掉我自己發布的一組分享碼。
// body: {codeId}。只能刪自己的（WHERE 帶 google_sub），別人的回 404。
// 收藏關係一併清掉。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
} from "../../_lib/lobby-db.js";

export async function onRequestDelete(context) {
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
  const rows = await neonQuery(
    env,
    "DELETE FROM lobby_codes WHERE id = $1 AND google_sub = $2 RETURNING id",
    [codeId, user.sub],
  );
  if (!rows || !rows.length) {
    return Response.json({ ok: false, error: "code-not-found" }, { status: 404 });
  }
  await neonQuery(env, "DELETE FROM lobby_favorites WHERE code_id = $1", [codeId]);
  return Response.json({ ok: true });
}
