// 揪團劇本專屬頁 /s/:id → LINE 後端同名路徑（v8，對照缺一角 /s 頁）。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
