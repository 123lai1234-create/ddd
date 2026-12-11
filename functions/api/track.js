// POST /api/track — 前端 beacon 打點，寫一筆 page_events。
//
// 全程 best-effort：任何失敗（沒設 DB、表剛建、body 壞掉）都回 204，
// 絕不讓統計影響頁面本體。middleware 對 /api/* 直接放行，所以這裡自己
// 讀 session cookie 拿 user_email（拿不到就存 NULL）。
//
// 只記 HTML 頁面瀏覽：path 由 server 再驗一次，不記 /api、/auth、
// /admin 與帶副檔名的靜態資源；bot UA 不記。

import { getSessionUser } from "../_lib/session.js";
import { ensureAnalyticsTables, neonQuery, uaKind } from "../_lib/stats-db.js";

function noContent() {
  return new Response(null, { status: 204 });
}

function cleanPath(raw) {
  if (typeof raw !== "string") return null;
  let p = raw.split(/[?#]/)[0];
  if (!p.startsWith("/") || p.startsWith("//")) return null;
  if (p.length > 512) p = p.slice(0, 512);
  if (p.startsWith("/api/") || p.startsWith("/auth/") || p.startsWith("/admin")) return null;
  if (/\.[a-z0-9]{1,8}$/i.test(p)) return null; // 靜態資源（.js/.css/.png…）
  return p;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    let body = null;
    try {
      body = await request.json();
    } catch {
      return noContent();
    }
    const path = cleanPath(body && body.path);
    if (!path) return noContent();

    const kind = uaKind(request.headers.get("User-Agent"));
    if (kind === "bot") return noContent();

    const user = await getSessionUser(request, env).catch(() => null);
    const email = user && user.email ? String(user.email).toLowerCase() : null;

    await ensureAnalyticsTables(env);
    await neonQuery(
      env,
      "INSERT INTO page_events (path, user_email, ua_kind) VALUES ($1, $2, $3)",
      [path, email, kind],
    );
  } catch (e) {
    console.warn("track skipped:", e && e.message ? e.message : e);
  }
  return noContent();
}
