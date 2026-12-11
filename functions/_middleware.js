// 全站登入 gate（Cloudflare Pages Functions middleware）。
//
// 2026-12-11 使用者定案：全站頁面都要 Google 登入後才能看。這支 middleware
// 在 Pages 邊緣對每個請求先驗 session cookie（HMAC 簽章 JWT，見
// _lib/session.js），沒登入或簽章不對一律 302 到 /login。這是 server-side
// 擋人，不是前端遮罩——未登入者連 HTML 本體都拿不到。
//
// 白名單（不需登入）：
//   /login            登入頁本體（頁面自帶 inline 樣式，不需其他資產）
//   /auth/*           OAuth 流程（google / callback / logout / me）
//   /favicon.svg、/favicon.ico、/robots.txt
//   /p/<token>/       104 履歷專用公開作品頁（2026-12-12）：路徑含隨機 token、
//                     站上無任何連結指向它、不寫進 robots.txt/sitemap，頁面與
//                     回應皆帶 noindex。只放行這個前綴，/p/ 其他路徑照舊擋。
// /api/* 不在這個 gate 的範圍（API 走 Vercel／fly.dev，不經 Pages），直接放行。

import { getSessionUser } from "./_lib/session.js";

const WHITELIST_EXACT = new Set(["/login", "/favicon.svg", "/favicon.ico", "/robots.txt"]);
const PUBLIC_PAGE_PREFIX = "/p/5s5lwh08vy/";

function isPublicPage(pathname) {
  return pathname === PUBLIC_PAGE_PREFIX.slice(0, -1) || pathname.startsWith(PUBLIC_PAGE_PREFIX);
}

function isWhitelisted(pathname) {
  if (pathname.startsWith("/auth/")) return true;
  if (isPublicPage(pathname)) return true;
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return WHITELIST_EXACT.has(p);
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname.startsWith("/api/")) return next();
  if (isPublicPage(pathname)) {
    const res = await next();
    const out = new Response(res.body, res);
    out.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return out;
  }
  if (isWhitelisted(pathname)) return next();

  const user = await getSessionUser(request, env);
  if (user) {
    context.data.user = user;
    return next();
  }

  const loginUrl = new URL("/login", url.origin);
  loginUrl.searchParams.set("next", pathname + url.search);
  return Response.redirect(loginUrl.toString(), 302);
}
