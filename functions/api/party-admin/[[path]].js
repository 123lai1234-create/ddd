// 揪團後端 API /api/party-admin/* → LINE 後端同名路徑。
// 實作在 ../../_lib/party-proxy.js，這裡只負責路由綁定。
import { proxyPartyRequest } from "../../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
