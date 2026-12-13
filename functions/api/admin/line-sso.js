// GET /api/admin/line-sso — 從網站後台免密碼直達 LINE 機器人後台。
//
// middleware 對 /api/* 一律放行，所以管理員判定在這裡自己做（與
// /api/admin/stats 相同）：未登入 401、非站主 403。通過後用 SSO_SECRET
// 簽一顆 60 秒效期的一次性 token，302 導向 LINE 後台的 /api/auth/sso，
// 對方驗證通過會發自己的 session cookie 並導回其後台首頁。
// SSO_SECRET 只存在 Cloudflare Pages 與 Render 兩邊的環境變數裡。

import { getSessionUser } from "../../_lib/session.js";
import { isAdminUser } from "../../_lib/stats-db.js";

// 2026-12-14 起改導向本站 /line-admin/ 代理路徑：瀏覽器全程只碰
// donttalk.pages.dev，避開 onrender.com 被 Chrome 安全瀏覽誤判的問題；
// 代理會把請求轉給 Render 上的 LINE 後台驗證 token。
const LINE_SSO_URL = "https://donttalk.pages.dev/line-admin/api/auth/sso";
const SSO_TTL_MS = 60_000;

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env).catch(() => null);
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!isAdminUser(user, env)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  if (!env.SSO_SECRET) {
    return Response.json({ ok: false, error: "sso_not_configured" }, { status: 503 });
  }

  const payload = `sso.${Date.now() + SSO_TTL_MS}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(env.SSO_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");

  return Response.redirect(`${LINE_SSO_URL}?token=${payload}.${hex}`, 302);
}
