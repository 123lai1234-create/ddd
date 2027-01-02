// 揪團玩過清單 /played → LINE 後端同名路徑（v38 起玩過清單獨立成頁）。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
// 2027-01-02 補上：先前本站網域沒有這支綁定、gate 也沒放行，/played
// 在 donttalk.pages.dev 上點過去會被導去 /login（獨立站則正常）。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
