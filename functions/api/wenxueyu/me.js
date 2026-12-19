// GET /api/wenxueyu/me — 文字獄向站台確認「我是誰」＋雲端存檔摘要。
//
// 身分只認站台的 dt_session cookie（_lib/session.js 的 getSessionUser，
// 與 /auth/me 同一個機制），遊戲不再有自己的帳號密碼。
// 未登入（無 cookie／簽章錯／過期）一律 401，遊戲端收到 401 就把 ACCT
// 清空並引導玩家重新登入站台（站台 _middleware 本來就會把未登入者導去
// /login，所以 401 主要發生在 session 剛過期的邊界情況）。
//
// DB 讀不到（未設 DATABASE_URL、表剛建、Neon 暫時錯誤）時 cloud 回 null，
// 身分回應照常，雲端功能降級成「本機存檔」，不擋玩家。

import { getSessionUser } from "../../_lib/session.js";
import { ensureWenxueyuTables, neonQuery } from "../../_lib/wenxueyu-db.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let cloud = null;
  try {
    await ensureWenxueyuTables(env);
    const rows = await neonQuery(
      env,
      "SELECT play_sec, updated_at FROM wenxueyu_saves WHERE google_sub = $1",
      [user.sub],
    );
    if (rows && rows.length) {
      cloud = { playSec: rows[0].play_sec, updatedAt: rows[0].updated_at };
    }
  } catch {
    cloud = null;
  }
  return Response.json({
    ok: true,
    // uid 是使用者自己的 Google sub（session payload 的 sub），不是憑證；
    // 遊戲端 ACCT.uid 用它當身分鍵（例如首殺榜比對），server 端一律以
    // session 為準、不信任 client 傳來的 uid。
    uid: user.sub,
    user: { name: user.name || "", email: user.email || "" },
    cloud,
  });
}
