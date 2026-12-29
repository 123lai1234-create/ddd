// 揪團單團頁 /g/:code（含 POST /g/:code/join、/g/:code/status）→ LINE 後端同名路徑。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
