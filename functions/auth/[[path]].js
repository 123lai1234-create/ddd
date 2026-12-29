// /auth/* 落地代理：只接本站沒有明確檔案路由的路徑（如 /auth/sso），
// 轉給 LINE 後端的 /api/auth/*（後端 auth 路由實際掛載位置）。
// 本站自有的 /auth/google、/auth/callback、/auth/logout、/auth/me 是
// 明確檔案路由，優先序高於本 catch-all，維持原行為不受影響。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const rest = url.pathname.slice("/auth".length) || "/";
  return proxyPartyRequest(context, "/api/auth" + rest);
}
