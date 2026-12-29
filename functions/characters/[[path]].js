// 機器人角色圖 /characters/* → LINE 後端同名路徑（PUBLIC_URL 改指本站的連帶項：LINE 伺服器匿名抓圖，後端原本就公開托管）。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
