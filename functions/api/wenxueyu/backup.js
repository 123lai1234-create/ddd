// GET  /api/wenxueyu/backup — 讀清空前的雲端備份（取代 Firebase users/{uid}/backup 讀取）
// POST /api/wenxueyu/backup — 寫清空前的雲端備份（取代 save.js cloudBackup()）
//
// 備份是單格：每次寫入直接覆蓋上一份。遊戲端時機不變——本機存檔被判定
// 異常清空前（backupSave）若已登入就先把清空前那份送來這裡，之後玩家
// 可以在「還原備份」裡用 restoreCloudBackup() 讀回。
// 未登入 401。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureWenxueyuTables,
  neonQuery,
  isValidPack,
} from "../../_lib/wenxueyu-db.js";

function unauthorized() {
  return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) return unauthorized();
  await ensureWenxueyuTables(env);
  const rows = await neonQuery(
    env,
    "SELECT save_pack, why, updated_at FROM wenxueyu_backup WHERE google_sub = $1",
    [user.sub],
  );
  if (!rows || !rows.length) {
    return Response.json({ ok: true, backup: null });
  }
  return Response.json({
    ok: true,
    backup: {
      pack: rows[0].save_pack,
      why: rows[0].why || "",
      at: rows[0].updated_at,
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) return unauthorized();

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad-json" }, { status: 400 });
  }
  if (!isValidPack(body && body.pack)) {
    return Response.json({ ok: false, error: "bad-pack" }, { status: 400 });
  }
  const why = typeof body.why === "string" ? body.why.slice(0, 200) : "";

  await ensureWenxueyuTables(env);
  await neonQuery(
    env,
    `INSERT INTO wenxueyu_backup (google_sub, save_pack, why)
     VALUES ($1, $2, $3)
     ON CONFLICT (google_sub) DO UPDATE SET
       save_pack = EXCLUDED.save_pack,
       why = EXCLUDED.why,
       updated_at = now()`,
    [user.sub, JSON.stringify(body.pack), why],
  );
  return Response.json({ ok: true });
}
