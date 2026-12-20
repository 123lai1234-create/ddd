// GET /api/boards/today — 網站看板「今日行程」的同源代理。
//
// 行程含標題/時間/地點,是隱私資料,不能讓瀏覽器直打後端裸奔:
// 先驗站台登入 session(dt_session,比照 functions/api/lobby 的驗法,
// 未登入回 401);且本站是會員制、任何 Google 帳號都能登入,故再驗
// 必須是站主本人(isAdminUser,比照 /api/admin/*;非站主回 403),
// 通過後才帶 X-Boards-Secret 轉打 Render 後端
// (line-bot-api 的 /api/boards/today;該端在 BOARDS_SECRET 有設定時
// 只認這個 header)。密鑰只放 Pages secret BOARDS_SECRET,不進前端,
// 值須與 Render 端的 BOARDS_SECRET 相同。

import { getSessionUser } from "../../_lib/session.js";
import { isAdminUser } from "../../_lib/stats-db.js";

const UPSTREAM = "https://line-bot-api-sxhz.onrender.com/api/boards/today";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!isAdminUser(user, env)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  if (!env || !env.BOARDS_SECRET) {
    return Response.json(
      { ok: false, error: "boards_not_configured" },
      { status: 503 },
    );
  }
  let upstream;
  try {
    upstream = await fetch(UPSTREAM, {
      headers: {
        "X-Boards-Secret": env.BOARDS_SECRET,
        Accept: "application/json",
      },
    });
  } catch {
    return Response.json({ ok: false, error: "upstream" }, { status: 502 });
  }
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      "Content-Type":
        upstream.headers.get("Content-Type") ||
        "application/json; charset=utf-8",
      // 行程是個人資料:只准私有短快取,不要進共用邊緣快取。
      "Cache-Control": "private, max-age=60",
    },
  });
}
