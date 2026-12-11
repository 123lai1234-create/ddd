// GET /auth/me — 回目前登入者（給前端會員小顯示用）。未登入回 401 JSON，
// 不走 middleware 的 302（middleware 對 /auth/* 一律放行，由這裡自己判斷）。

import { getSessionUser } from "../_lib/session.js";

export async function onRequestGet(context) {
  const user = await getSessionUser(context.request, context.env);
  if (!user) {
    return Response.json({ ok: false }, { status: 401 });
  }
  return Response.json({
    ok: true,
    user: { name: user.name || "", email: user.email || "", picture: user.picture || "" },
  });
}
