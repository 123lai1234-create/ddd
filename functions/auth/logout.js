// /auth/logout — 清掉 session cookie，回登入頁。GET／POST 都接受。

import { clearCookieHeader, SESSION_COOKIE } from "../_lib/session.js";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const headers = new Headers({ Location: new URL("/login/", url.origin).toString() });
  headers.append("Set-Cookie", clearCookieHeader(SESSION_COOKIE, "/"));
  return new Response(null, { status: 302, headers });
}
