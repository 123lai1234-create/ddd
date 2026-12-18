// /api/rooms/* → LBR Worker（lbr-api.jtlai0921.workers.dev）代理。
//
// donttalk.pages.dev 是 pages.dev 子網域、不是自有 zone，Worker 不能掛
// route 到這個網域，所以由 Pages Functions 把同源請求原封轉給 Worker：
// 含 WebSocket 升級（/api/rooms/{code}/ws）——fetch 透傳 Upgrade 後，
// Cloudflare 會把兩端 socket 配對，DO 那邊收到的就是一般 WS 連線。
//
// 路由涵蓋：GET /api/rooms、POST /api/rooms、GET /api/rooms/{code}、
// WS /api/rooms/{code}/ws。身分/密碼驗證都在 Worker/DO 內做，這裡不碰。

const UPSTREAM = "https://lbr-api.jtlai0921.workers.dev";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const target = UPSTREAM + url.pathname + url.search;
  return fetch(target, context.request);
}
