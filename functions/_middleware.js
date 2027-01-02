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
//   /favicon.svg、/favicon.ico、/robots.txt、/manifest.json（PWA manifest 不含機密，被 gate 302 會讓瀏覽器噴 Syntax error）
//   /p/<token>/       104 履歷專用公開作品頁（2026-12-12）：路徑含隨機 token、
//                     站上無任何連結指向它、不寫進 robots.txt/sitemap，頁面與
//                     回應皆帶 noindex。只放行這個前綴，/p/ 其他路徑照舊擋。
//   /line             LINE 機器人後台短入口（2026-12-13）：302 轉到 Render 上
//                     的管理面板（面板自有密碼登入），讓站主不用記 Render 網址。
//   /party、/g/*、/og/* 揪團公開頁（2026-12-29）：Pages Function 反向代理到
//                     LINE 後端（functions/_lib/party-proxy.js），後端原本就
//                     公開（給 LINE 爬蟲抓 OG 與匿名訪客看團），本站比照放行。
//   /scripts、/stores、/store、/played（含裸路徑，2027-01-02 補）：同上代理
//                     的揪團目錄／玩過清單頁；先前只放行帶尾斜線的子路徑，
//                     裸路徑會被誤導去 /login。
//   /party-admin      揪團管理頁殼（同上代理）：頁殼本身不含資料，資料走
//                     /api/party-admin/*、由後端 admin session 把關（同
//                     /line-admin 先例：gate 放行、面板自理授權）。
//   /characters/*、/loading51/*、/loading51-anim/*
//                     機器人圖片（同上代理）：PUBLIC_URL 改指本站後，LINE
//                     伺服器改從本站匿名抓這些圖，後端原本就公開托管。
// /api/* 不在這個 gate 的範圍（API 走 Vercel／fly.dev，不經 Pages），直接放行。
//
// 安全標頭（2026-12-13 健檢 #1）：所有經這支 middleware 的回應（gate 302、
// /api/*、/auth/*、靜態頁面）一律補上 SECURITY_HEADERS。_headers 只涵蓋
// 靜態資產、涵蓋不到 Functions 回應，所以在這裡統一補；astro/public/_headers
// 另有一份 /* 規則當第二層（靜態資產直出時也帶得到）。
//
// CSP 分兩層：
// - 正式（enforcing）只放與來源清單無關的低風險指令：object-src 'none'、
//   base-uri 'self'、frame-ancestors 'self'、form-action 'self'（站上表單
//   全是站內相對路徑、登入是連結導向 Google 而非 form，已盤點確認）。
// - 完整 policy 先以 Report-Only 上線：站台大量使用 inline script 且無
//   nonce 機制，加上外部來源長尾很長（jsdelivr／cdnjs／unpkg／plot.ly、
//   RCSB／UniProt／Ensembl／ESM Atlas 等瀏覽器直打 API、YouTube／Wokwi
//   嵌入），一次上正式版只要漏一個來源就會打壞某頁功能。Report-Only 的
//   內容就是未來正式版的草稿，違規只會出現在瀏覽器 console、不擋功能；
//   待違規收斂後再把同一條 policy 轉正式。

import {
  getSessionUser,
  signSession,
  sessionCookieHeader,
  SESSION_MAX_AGE_SEC,
} from "./_lib/session.js";
import { isAdminUser } from "./_lib/stats-db.js";

const WHITELIST_EXACT = new Set(["/login", "/favicon.svg", "/favicon.ico", "/robots.txt", "/manifest.json"]);

// 滑動續期門檻（健檢 #8）：session 簽發超過 7 天才在回應時順手重簽一顆
// 新的 30 天 cookie。活躍使用者因此不會被固定 30 天效期踢出；門檻設 7 天
// 是避免每個請求都 Set-Cookie（每週最多重簽一次）。
const RENEW_AFTER_SEC = 7 * 24 * 60 * 60;

// session 還夠新就不動作；夠舊才重簽並把新 cookie 附加到本次回應。
// 保留原 payload 的 sub/email/name/picture，只更新 iat/exp。
// 重簽失敗不影響本次回應（舊 session 在原 exp 前仍有效）。
async function maybeRenewSession(user, env, response) {
  if (!env || !env.SESSION_SECRET) return;
  if (typeof user.iat !== "number") return;
  const now = Math.floor(Date.now() / 1000);
  if (now - user.iat <= RENEW_AFTER_SEC) return;
  try {
    const fresh = await signSession(
      {
        sub: user.sub,
        email: user.email,
        name: user.name || "",
        picture: user.picture || "",
        iat: now,
        exp: now + SESSION_MAX_AGE_SEC,
      },
      env.SESSION_SECRET,
    );
    response.headers.append("Set-Cookie", sessionCookieHeader(fresh));
  } catch {
    // 重簽失敗就略過，不擋使用者看頁面。
  }
}

const PUBLIC_PAGE_PREFIX = "/p/5s5lwh08vy/";

// LINE 後台短入口：/line（或 /line/）直接 302 到管理面板，不經登入 gate
// （面板本身有管理員密碼）。站主 2026-12-13 要求加開，方便記網址。
// 2026-12-14 起改導向本站 /line-admin/（反向代理到 Render）：onrender.com
// 免費子網域被 Chrome 安全瀏覽誤判為危險網站，瀏覽器不再直接碰它。
const LINE_ADMIN_URL = "/line-admin/";

const CSP_ENFORCING = [
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join("; ");

// 未來正式版草稿（現以 Report-Only 上線）。來源清單依 2026-12-13 盤點：
// script/style CDN、字型、嵌入（YouTube/Wokwi/Calendar/Windguru/Investing）、
// 瀏覽器直打的 API（本站後端三家、生醫資料庫群、天氣、Supabase）。
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://cdn.plot.ly https://www.gstatic.com https://browser.sentry-cdn.com https://www.youtube.com https://aframe.io https://3dmol.org https://ajax.googleapis.com",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://cdn.plot.ly https://fonts.googleapis.com https://fonts.googleapis.cn",
  "font-src 'self' data: https://fonts.gstatic.com https://fonts.gstatic.cn https://fonts.googleapis.cn https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://wokwi.com https://calendar.google.com https://www.windguru.cz https://www.investing.com",
  "connect-src 'self' blob: https://www.gstatic.com https://donttalk.vercel.app https://donttalk-api.fly.dev https://donttalk-catchall.onrender.com https://donttalk-api-z3qh.onrender.com wss://donttalk-api-z3qh.onrender.com wss://donttalk.vercel.app wss://donttalk-api.fly.dev wss://donttalk-catchall.onrender.com https://*.supabase.co wss://*.supabase.co https://dayongjian.replit.app https://finmind.replit.app https://donttalk123-web.hf.space https://api.open-meteo.com https://ipapi.co https://ipwho.is https://files.rcsb.org https://data.rcsb.org https://search.rcsb.org https://models.rcsb.org https://rest.uniprot.org https://rest.ensembl.org https://eutils.ncbi.nlm.nih.gov https://api.esmatlas.com https://api.github.com https://openapi.twse.com.tw https://mopsov.twse.com.tw https://wttr.in",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join("; ");

const SECURITY_HEADERS = {
  "X-Frame-Options": "SAMEORIGIN",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  // 首頁樂園用 Geolocation（park-env.js），geolocation 只留 self；
  // 全站無 getUserMedia 使用、model-viewer 皆 ar-modes="none"，camera／
  // microphone 可全關；payment／usb／magnetometer 站上用不到。
  "Permissions-Policy":
    "camera=(), microphone=(), payment=(), usb=(), magnetometer=(), geolocation=(self)",
  "Content-Security-Policy": CSP_ENFORCING,
  "Content-Security-Policy-Report-Only": CSP_REPORT_ONLY,
};

function withSecurityHeaders(res, extra) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if (extra) for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
  return out;
}

function isPublicPage(pathname) {
  return pathname === PUBLIC_PAGE_PREFIX.slice(0, -1) || pathname.startsWith(PUBLIC_PAGE_PREFIX);
}

function isWhitelisted(pathname) {
  if (pathname.startsWith("/auth/")) return true;
  // LINE 後台面板自有密碼＋SSO 登入，放行 gate，交給面板自己把關。
  if (pathname === "/line-admin" || pathname.startsWith("/line-admin/")) return true;
  // 揪團公開頁（代理到 LINE 後端，後端原本就公開）：列表、單團頁、OG 海報。
  if (pathname === "/party" || pathname.startsWith("/party/")) return true;
  if (pathname.startsWith("/g/")) return true;
  if (pathname.startsWith("/s/")) return true;
  if (pathname.startsWith("/groups/")) return true;
  // 裸路徑也要放行（2027-01-02 修）：只寫 /scripts/ 前綴時，/scripts 本身
  // 不匹配 → 未登入訪客被 302 到 /login，但子路徑與獨立站都正常。
  if (pathname === "/scripts" || pathname.startsWith("/scripts/")) return true;
  if (pathname === "/stores" || pathname.startsWith("/stores/")) return true;
  if (pathname === "/store" || pathname.startsWith("/store/")) return true;
  // 玩過清單 /played（v38 起，代理綁定在 functions/played/）：先前 gate
  // 沒放行、也沒有代理綁定，本站網域點過去一律被導去登入頁。
  if (pathname === "/played" || pathname.startsWith("/played/")) return true;
  if (pathname.startsWith("/og/")) return true;
  // 揪團 SEO sitemap（代理到 LINE 後端）：給搜尋引擎爬蟲公開讀取。
  if (pathname === "/sitemap-party.xml") return true;
  // 揪團管理頁殼：頁殼不含資料，資料授權由後端 admin session 把關。
  if (pathname === "/party-admin" || pathname.startsWith("/party-admin/")) return true;
  // 揪團個人頁 /me（代理到 LINE 後端）：頁面本身公開，身分由 LIFF
  // idToken 驗章／後端 admin session 把關（v31 補上代理與放行前，
  // 此路徑會落到靜態站 404）。
  if (pathname === "/me" || pathname.startsWith("/me/")) return true;
  // 機器人圖片：LINE 伺服器匿名抓圖用，後端原本就公開托管。
  if (pathname.startsWith("/characters/")) return true;
  if (pathname.startsWith("/loading51/")) return true;
  if (pathname.startsWith("/loading51-anim/")) return true;
  if (isPublicPage(pathname)) return true;
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return WHITELIST_EXACT.has(p);
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const { pathname } = url;

  // 舊路徑轉址（2026-12-17 遊戲修復階段 A）：/games/facility-survival/* 早期不存在
  // 實體頁面、會落到首頁 fallback。_redirects 在本 gate 之後才生效（未登入會先被
  // 302 到 /login），故在此處、驗登入之前直接 301 到現行 /facility-* 路徑；
  // 目標頁本身照常走 gate 驗登入。
  const FACILITY_REDIRECTS = {
    "/games/facility-survival": "/facility-survival/",
    "/games/facility-survival/": "/facility-survival/",
    "/games/facility-survival/world": "/facility-world/",
    "/games/facility-survival/world/": "/facility-world/",
    "/games/facility-survival/review": "/facility-review/",
    "/games/facility-survival/review/": "/facility-review/",
  };
  if (Object.prototype.hasOwnProperty.call(FACILITY_REDIRECTS, pathname)) {
    return withSecurityHeaders(Response.redirect(new URL(FACILITY_REDIRECTS[pathname], url.origin), 301));
  }
  if (pathname === "/line" || pathname === "/line/") {
    // Response.redirect 只吃絕對網址，相對路徑要先補上本站 origin。
    return withSecurityHeaders(Response.redirect(new URL(LINE_ADMIN_URL, url.origin), 302));
  }
  if (pathname.startsWith("/api/")) return withSecurityHeaders(await next());
  if (isPublicPage(pathname)) {
    return withSecurityHeaders(await next(), {
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    });
  }
  if (isWhitelisted(pathname)) return withSecurityHeaders(await next());

  const user = await getSessionUser(request, env);
  if (user) {
    // /boards 看板頁（2026-12-20 站主本人要求）：整頁只給站主。
    // 本站是會員制、任何 Google 帳號都能登入，故在此再驗站主身分，
    // 非站主一律 403、頁面本體不給（比照 /api/boards/today 的檢查）。
    if (
      (pathname === "/boards" || pathname.startsWith("/boards/")) &&
      !isAdminUser(user, env)
    ) {
      return withSecurityHeaders(
        new Response("此頁面僅站主本人可使用。", {
          status: 403,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        }),
      );
    }
    context.data.user = user;
    const response = withSecurityHeaders(await next());
    await maybeRenewSession(user, env, response);
    return response;
  }

  // 直接導 /login/（含尾斜線）：登入頁是 directory 產出，導 /login 會被
  // Pages 再 308 到 /login/，每次登入多一跳（健檢 #8）。
  const loginUrl = new URL("/login/", url.origin);
  loginUrl.searchParams.set("next", pathname + url.search);
  return withSecurityHeaders(Response.redirect(loginUrl.toString(), 302));
}
