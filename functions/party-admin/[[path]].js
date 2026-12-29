// 揪團管理頁殼 /party-admin → LINE 後端同名路徑（資料授權由後端 admin session 把關）。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
