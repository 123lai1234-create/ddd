// GET /auth/ws-token — LBR WebSocket 身分橋接（加固，staging 2026-12-19）。
//
// 為什麼需要這一支：全站頁面有 dt_session（HttpOnly cookie）把關，但
// 瀏覽器沒辦法把 donttalk.pages.dev 的 cookie 帶到 workers.dev 的
// WebSocket 升級請求上（跨站＋WS 不能設 header）。所以由這個同源端點
// 先驗 dt_session，再用與 LBR Worker 共享的密鑰 WS_AUTH_SECRET 簽一顆
// 短效（5 分鐘）JWT，前端連 WS 時放在 query ?t= 帶過去，Worker 用
// 同一把密鑰驗章（workers/lbr-api/src/auth.js 的 verifyHs256Jwt，
// 與 _lib/session.js 相同 HS256 演算法，這裡直接重用 signSession 簽）。
//
// 注意：/auth/* 在 _middleware.js 的白名單內（不經全站 gate），所以
// 登入驗證必須在這支裡自己做——沒登入回 401，不導去 /login（前端是
// fetch 呼叫，收到 401 就知道沒登入）。
//
// 環境變數：
//   SESSION_SECRET  驗 dt_session 用（Pages 專案既有）。
//   WS_AUTH_SECRET  簽 WS token 用，必須與 Worker 端的 wrangler secret
//                   同值。未設定時回 503，前端會自動退回不帶 token 的
//                   連線（Worker 未設 secret 的 dev-open 階段照常運作；
//                   兩邊都設好後加固才真正生效，部署順序見 staging 回報）。

import { getSessionUser, signSession } from "../_lib/session.js";

const WS_TOKEN_TTL_SEC = 5 * 60; // 5 分鐘：夠連線＋重連緩衝，又不怕外洩

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "GET") {
    return json({ ok: false, error: "method not allowed" }, 405);
  }
  if (!env || !env.WS_AUTH_SECRET) {
    return json({ ok: false, error: "ws auth not configured" }, 503);
  }
  const user = await getSessionUser(request, env);
  if (!user) {
    return json({ ok: false, error: "not logged in" }, 401);
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = now + WS_TOKEN_TTL_SEC;
  const token = await signSession(
    {
      sub: user.sub,
      name: user.name || "",
      picture: user.picture || "",
      iat: now,
      exp,
    },
    env.WS_AUTH_SECRET,
  );
  return json({ ok: true, token, exp }, 200);
}
