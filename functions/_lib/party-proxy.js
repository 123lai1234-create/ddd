// 揪團（party）反向代理共用 handler：把 donttalk.pages.dev 上的揪團路徑
// 轉給 LINE 後端（Render）原站，瀏覽器與 LINE 爬蟲全程只碰本站網域。
//
// 背景（2026-12-29）：揪團公開頁原本掛在 line-bot-api-sxhz.onrender.com
// （/party、/g/*、/og/*），分享出去是免費子網域網址。比照缺一角
// que1go.com 的做法（自有網域＋根路徑），改由本站 Pages Function 代理：
// 路徑 1:1 對應、不去前綴、不改寫 HTML（OG 標籤的絕對網址由後端以
// PUBLIC_BASE_URL env 生成，部署時把該 env 設成 https://donttalk.pages.dev
// 即正確；bot 卡片／歡迎訊息的連結走 PUBLIC_URL env，同理）。
//
// 與 /line-admin 代理（functions/line-admin/[[path]].js）的差異：
// - 路徑同名直通（後端本來就把 /party、/g/*、/og/*、/party-admin 掛在根
//   目錄），不需去前綴；只有 /auth/* 例外：後端 auth 路由實際掛在 /api
//   底下（/api/auth/*），所以該組由 route 檔把 upstreamPath 改寫過去。
// - Set-Cookie 逐顆把 Domain 屬性拿掉，確保 admin_session 落在本站網域
//   （後端目前沒設 Domain，這是防禦性處理；clearCookie 同理）。
// - Location 改寫：絕對網址指向原站的換成本站 origin；後端根路徑 "/"
//   是管理面板首頁，在本站對應 /line-admin/（SSO 登入落地用）。
// - 轉送 x-forwarded-proto / x-forwarded-host：後端 routes/party.ts 的
//   baseUrl(req) 在 PUBLIC_BASE_URL 未設定時以此組 OG 網址（env 優先，
//   這是退路正確性）。
// - 登入 gate 豁免在 _middleware.js：/party、/g/*、/og/*、/party-admin、
//   /characters/*、/loading51* 公開放行（後端原本就公開）；/party-admin
//   的資料授權仍由後端自己的 admin session 把關，代理只轉送不代替授權。
//   /api/* 本來就不經 gate。

const DEFAULT_TARGET_ORIGIN = "https://line-bot-api-sxhz.onrender.com";

// upstreamPath：後端實際路徑（不含 query）。不傳＝與請求路徑相同。
// 後端 origin 預設正式站；Pages env PARTY_BACKEND_ORIGIN 有設才覆寫
// （本機 harness／預覽環境驗證用，正式站不設此變數）。
export async function proxyPartyRequest(context, upstreamPath) {
  const { request } = context;
  const TARGET_ORIGIN = context.env?.PARTY_BACKEND_ORIGIN || DEFAULT_TARGET_ORIGIN;
  const url = new URL(request.url);
  const target = TARGET_ORIGIN + (upstreamPath || url.pathname) + url.search;

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.set("origin", TARGET_ORIGIN);
  headers.set("referer", TARGET_ORIGIN + "/");
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", url.host);

  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
    init.duplex = "half";
  }

  const res = await fetch(target, init);

  const outHeaders = new Headers(res.headers);

  const location = res.headers.get("location");
  if (location) {
    let rewritten = null;
    try {
      const abs = new URL(location, TARGET_ORIGIN);
      if (abs.origin === TARGET_ORIGIN) {
        rewritten =
          (abs.pathname === "/" ? "/line-admin/" : abs.pathname) +
          abs.search +
          abs.hash;
      }
    } catch {
      // 非合法 URL 的 Location 原樣透傳。
    }
    if (rewritten === null && location === "/") rewritten = "/line-admin/";
    if (rewritten !== null) outHeaders.set("location", rewritten);
  }

  // Set-Cookie 逐顆處理：拿掉 Domain 屬性，其餘（Path/Expires/HttpOnly…）
  // 原樣保留。getSetCookie 不可用時整段略過（後端未設 Domain，不影響現況）。
  if (typeof res.headers.getSetCookie === "function") {
    const cookies = res.headers.getSetCookie();
    if (cookies.length > 0) {
      outHeaders.delete("set-cookie");
      for (const cookie of cookies) {
        outHeaders.append(
          "set-cookie",
          cookie.replace(/;\s*domain=[^;]*/i, ""),
        );
      }
    }
  }

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: outHeaders,
  });
}
