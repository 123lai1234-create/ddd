// GET /api/auth/google/start?back=/online — LBR 封面「Google 登入」。
// 本站全站已是 Google 登入（dt_session）：有 session 就清掉遊戲內
// 登出旗標、帶 ?login=ok 回 back；沒 session 導去站台登入頁，登入
// 完成後由登入流程回首頁，使用者再點一次即可（gate 會先把關）。
import { getSessionUser } from "../../../_lib/session.js";
import { offCookieHeader } from "../../../_lib/lbr-data.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const back = url.searchParams.get("back") || "/games/lockdown-survival/online.html";
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : "/games/lockdown-survival/online.html";
  const user = await getSessionUser(request, env);
  if (!user) {
    const selfUrl = `/api/auth/google/start?back=${encodeURIComponent(safeBack)}`;
    return new Response(null, {
      status: 302,
      headers: { Location: `/login?next=${encodeURIComponent(selfUrl)}` },
    });
  }
  const sep = safeBack.includes("?") ? "&" : "?";
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${safeBack}${sep}login=ok`,
      "Set-Cookie": offCookieHeader(false),
    },
  });
}
