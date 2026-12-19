// PUT /api/lobby/profile — 更新我的公開卡片設定。
// body: {displayName?, showDex?, showWave?, showScore?}
// displayName 是大廳暱稱（不傳或空字串 = 恢復用 Google 名稱的預設行為：
// 存 NULL，顯示時前端退回 session 名稱）。show_* 決定圖鑑數／最佳波次／
// 最佳分數要不要出現在別人看到的卡片上（server 端遮蔽，見 lobby-db 的
// publicCard）。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
  touchProfile,
  publicCard,
} from "../../_lib/lobby-db.js";

export async function onRequestPut(context) {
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
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: false, error: "no-db" }, { status: 503 });
  }
  await ensureLobbyTables(env);
  await touchProfile(env, user);

  const sets = [];
  const params = [];
  if (typeof body.displayName === "string") {
    const name = body.displayName.trim().slice(0, 24);
    params.push(name || null);
    sets.push(`display_name = $${params.length}`);
  }
  for (const [key, col] of [
    ["showDex", "show_dex"],
    ["showWave", "show_wave"],
    ["showScore", "show_score"],
  ]) {
    if (typeof body[key] === "boolean") {
      params.push(body[key]);
      sets.push(`${col} = $${params.length}`);
    }
  }
  if (!sets.length) {
    return Response.json({ ok: false, error: "nothing-to-update" }, { status: 400 });
  }
  params.push(user.sub);
  const rows = await neonQuery(
    env,
    `UPDATE lobby_profiles SET ${sets.join(", ")}, updated_at = now()
     WHERE google_sub = $${params.length}
     RETURNING google_sub, display_name, show_dex, show_wave, show_score,
               dex_count, wave_best, best_score, last_seen_at, created_at`,
    params,
  );
  return Response.json({ ok: true, profile: publicCard(rows && rows[0], true) });
}
