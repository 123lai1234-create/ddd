// /line-admin/* 反向代理：把 LINE 機器人後台（面板 SPA＋其 /api/*）掛在
// donttalk.pages.dev 網域下，瀏覽器全程只碰本站網域。
//
// 背景（2026-12-14）：後台原本直接開在 Render 免費子網域
// line-bot-api-sxhz.onrender.com，該網域被 Chrome 安全瀏覽誤判為「危險
// 網站」（免費子網域＋密碼登入頁是常見誤判組合），站主點後台結合的 SSO
// 按鈕就撞紅色警告頁。改走本站代理後，Render 只在幕後被 Cloudflare 抓取。
//
// 做法：
// - 路徑去掉 /line-admin 前綴後轉給 Render 原站（面板 build 時已把 asset
//   與 API base 設為 /line-admin，所以回來的 HTML/JS 天然指向代理路徑）。
// - Origin/Referer 改寫成 Render 原站，讓後端的 ADMIN_ORIGINS 檢查照常通過。
// - 後端回的 302 Location 若指向原站或根路徑，改寫回 /line-admin 前綴
//   （SSO 驗證成功後導回 "/"，靠這條規則回到面板首頁）。
// - Set-Cookie 原樣透傳：admin_session cookie 從本站網域發出，之後瀏覽器
//   對 /line-admin/* 的請求會自動帶上。
// - 登入 gate 在 _middleware.js 對 /line-admin 放行，面板自有密碼＋SSO 把關。

const TARGET_ORIGIN = "https://line-bot-api-sxhz.onrender.com";
const PREFIX = "/line-admin";

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const rest = url.pathname.slice(PREFIX.length) || "/";
  const target = TARGET_ORIGIN + rest + url.search;

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.set("origin", TARGET_ORIGIN);
  headers.set("referer", TARGET_ORIGIN + "/");

  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
    init.duplex = "half";
  }

  const res = await fetch(target, init);

  const outHeaders = new Headers(res.headers);
  const location = res.headers.get("location");
  if (location) {
    if (location.startsWith(TARGET_ORIGIN)) {
      outHeaders.set("location", PREFIX + location.slice(TARGET_ORIGIN.length));
    } else if (location.startsWith("/")) {
      outHeaders.set("location", PREFIX + location);
    }
  }

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: outHeaders,
  });
}
