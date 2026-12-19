// GET /api/lobby/me — 世界大廳：我是誰＋我的公開卡片現況。
//
// 身分只認站台 dt_session（_lib/session.js 的 getSessionUser）。大廳是
// 會員區，所有 /api/lobby/* 端點一律要求登入，未登入 401（不像文字獄
// 首殺榜有公開讀取的需求）。
// 呼叫本端點會順手 touch profile（建列＋更新 last_seen_at），所以玩家
// 只要打開大廳頁就會出現在玩家列表裡。
// DB 未設定/錯誤時 profile 回 null，身分照常回，前端降級顯示。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  touchProfile,
  publicCard,
} from "../../_lib/lobby-db.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let profile = null;
  try {
    await ensureLobbyTables(env);
    const row = await touchProfile(env, user);
    profile = publicCard(row, true);
  } catch {
    profile = null;
  }
  return Response.json({
    ok: true,
    uid: user.sub,
    user: { name: user.name || "", email: user.email || "" },
    profile,
  });
}
