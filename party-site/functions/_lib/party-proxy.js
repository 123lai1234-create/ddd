// 揪團獨立站（donttalk-party.pages.dev）反向代理共用 handler：
// 全部路徑 1:1 轉給 LINE 後端（Render）原站，瀏覽器與 LINE 爬蟲
// 全程只碰本站網域。與 donttalk 主站 functions/_lib/party-proxy.js
// 同一套邏輯，差異只有：後端轉址到根路徑 "/" 時，本站對應 /party
// （揪團列表），不是 /line-admin/。
//
// - Set-Cookie 逐顆把 Domain 屬性拿掉，確保 admin_session 落在本站網域。
// - 轉送 x-forwarded-proto / x-forwarded-host：後端 routes/party.ts 的
//   baseUrl(req) 在 PUBLIC_BASE_URL 未設定時以此組 OG 網址。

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
          (abs.pathname === "/" ? "/party" : abs.pathname) +
          abs.search +
          abs.hash;
      }
    } catch {
      // 非合法 URL 的 Location 原樣透傳。
    }
    if (rewritten === null && location === "/") rewritten = "/party";
    if (rewritten !== null) outHeaders.set("location", rewritten);
  }

  // Set-Cookie 逐顆處理：拿掉 Domain 屬性，其餘原樣保留。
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
