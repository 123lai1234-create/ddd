// 揪團獨立站 catch-all：根路徑導向揪團列表，其餘全部 1:1 代理到
// LINE 後端（/party、/g/*、/s/*、/me、/scripts、/stores、/played、
// /party-admin、/api/*、/og/* …）。實作在 ./_lib/party-proxy.js。
import { proxyPartyRequest } from "./_lib/party-proxy.js";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.pathname === "/") {
    return Response.redirect(url.origin + "/party", 302);
  }
  return proxyPartyRequest(context);
}
