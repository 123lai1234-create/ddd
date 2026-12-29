// 等待卡角色圖（靜態版）/loading51/* → LINE 後端同名路徑（同 /characters 的連帶項）。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
