// 揪團公開頁 /scripts/* → LINE 後端同名路徑（v9，照缺一角 que1go 結構）。
// 實作在 ../_lib/party-proxy.js（與其他揪團路徑共用），這裡只負責路由綁定。
//
// ⚠️ 2026-12-30 修正：本站自有靜態 JS 也在 /scripts/ 底下（/scripts/*.js），
// Pages Function 的優先序高於靜態資產，原本無條件代理會把本站 JS 請求
// 全部送去後端、被當成劇本類型頁回 HTML，導致全站外部 JS 失效
// （bio-lab 圖表／基因平台／3D 全滅就是這樣來的）。
// 規則：路徑含「.」的是檔案（本站靜態資產）→ 直接走靜態資產；
// 沒副檔名的才是揪團劇本類型頁（/scripts/情感 這類）→ 才代理。
import { proxyPartyRequest } from "../_lib/party-proxy.js";

export async function onRequest(context) {
  const { pathname } = new URL(context.request.url);
  if (pathname.includes(".")) return context.next();
  return proxyPartyRequest(context);
}
