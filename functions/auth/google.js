// GET /auth/google — 把使用者送去 Google OAuth 同意畫面。
//
// 環境變數（Cloudflare Pages 專案設定）：
//   GOOGLE_CLIENT_ID     OAuth client id
//   GOOGLE_REDIRECT_URI  可選，預設 https://donttalk.pages.dev/auth/callback
//                        （必須與 Google Cloud Console 登記的 redirect URI 完全一致）
// state 隨機值放 HttpOnly cookie，callback 時比對，防 CSRF。
// 登入後要回的站內路徑放 dt_next cookie（只收站內相對路徑）。

import { randomToken, safeNext } from "../_lib/session.js";

const DEFAULT_REDIRECT_URI = "https://donttalk.pages.dev/auth/callback";

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.GOOGLE_CLIENT_ID) {
    return new Response("GOOGLE_CLIENT_ID is not configured.", { status: 500 });
  }
  const url = new URL(request.url);
  const nextPath = safeNext(url.searchParams.get("next"), "/");
  const state = randomToken(16);

  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  auth.searchParams.set("redirect_uri", env.GOOGLE_REDIRECT_URI || DEFAULT_REDIRECT_URI);
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("scope", "openid email profile");
  auth.searchParams.set("state", state);
  auth.searchParams.set("access_type", "online");
  auth.searchParams.set("prompt", "select_account");

  const headers = new Headers({ Location: auth.toString() });
  const cookieOpts = "Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600";
  headers.append("Set-Cookie", `dt_oauth_state=${state}; ${cookieOpts}`);
  headers.append("Set-Cookie", `dt_next=${encodeURIComponent(nextPath)}; ${cookieOpts}`);
  return new Response(null, { status: 302, headers });
}
