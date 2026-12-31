// 揪團個人頁 /me（含 /me/data 等子路徑）→ LINE 後端同名路徑。
// v31 補上：header 頭像與底部「我的」tab 早就連 /me，但本站一直沒
// 有這條代理，請求穿過登入 gate 後落到 astro 靜態站 → 404。後端
// /me 本身公開（身分由 LIFF idToken 驗章／admin session 把關，
// 比照 /g 與 /party-admin 的模型），gate 豁免在 _middleware.js。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  return proxyPartyRequest(context);
}
