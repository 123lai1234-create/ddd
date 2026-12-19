// GET /api/wenxueyu/history — 雲端歷史存檔清單（取代 Firebase users/{uid}/history 讀取）。
//
// 回最新 5 份，含 pack 本體（遊戲端 openCloudHistory 要顯示摘要、
// restoreCloudHist 要能直接還原，所以不只回 metadata）。
// 歷史的產生與修剪在 POST /api/wenxueyu/save 裡做，這支只讀。
// 未登入 401。

import { getSessionUser } from "../../_lib/session.js";
import { ensureWenxueyuTables, neonQuery } from "../../_lib/wenxueyu-db.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  await ensureWenxueyuTables(env);
  const rows = await neonQuery(
    env,
    `SELECT id, save_pack, play_sec, created_at
     FROM wenxueyu_save_history
     WHERE google_sub = $1
     ORDER BY created_at DESC
     LIMIT 5`,
    [user.sub],
  );
  return Response.json({
    ok: true,
    items: (rows || []).map((r) => ({
      id: String(r.id),
      pack: r.save_pack,
      playSec: r.play_sec,
      createdAt: r.created_at,
    })),
  });
}
