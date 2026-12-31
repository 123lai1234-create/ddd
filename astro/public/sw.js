// Service Worker for donttalk portfolio
// Strategy: network-first with cache fallback. Skip caching for any
// request with a ?v=... cache-bust query string (used by music page).

// 2026-09-24 v8: line 91 fetch() 加 .catch()，避免 network 抖動時
//   throw `Uncaught (in promise) TypeError: Failed to fetch`。
// 2026-09-30 v10: bump 強制重裝清舊 cache（修 deploy 切換期間 SW 對 /stock/macro
//   /rebalance 回 Response.error() 導致頁面沒 fallback 內容）；同時把 catch
//   block 從 `Response.error()` 改成 navigation fallback 到 offline.html，
//   避免 transient network 抖動讓使用者看到空白頁。
// 2026-10-13 v11: 補回 public/offline.html（之前 v10 引用但檔案不存在，導致
//   SW navigation fallback resolve undefined → browser console 印
//   "FetchEvent resulted in a network error response: the promise was
//    resolved with an error response object"）。offline.html 實檔建好後，
//   bump v11 強制重新 install 走 precache，navigation 失敗才能真的回
//   offline.html 而不是 undefined。
// 2026-11-02 v12: 新頁面 /facility-survival 上線後，舊 SW 對該頁回
//   Response.error()（console 再現 "FetchEvent resulted in a network
//   error response"）。主因是 fallback 鏈仍有缺口：navigation 快取與
//   /offline 都 miss 時 resolve undefined；非導覽的 HTML 請求在
//   /offline miss 時回 Response.error()。本版補上最後一層內嵌
//   offline 頁，保證導覽與 HTML 請求永遠拿到一個 200 HTML，
//   不再 resolve undefined / error；同時 bump 強制重裝清舊 cache。
// 2026-12-31 v13: 站主在 /3d-mascot 實錄抓到 sw.js:111
//   `Uncaught (in promise) TypeError: Failed to fetch`。來源是舊版
//   「帶 ?query 的請求一律 respondWith(fetch(request))」那條分支沒接
//   catch——而且它排在 navigate 判斷之前，連 /3d-mascot/?char=…
//   這種帶參數的導覽都被迫走無 fallback 的 network-only，fetch 一
//   失敗就拋錯、還可能整頁變網路錯誤。本版改成：導覽（含 query）
//   先走 network-first＋完整 fallback 鏈；帶 query 的非導覽資源
//   直接不攔截、交給瀏覽器原生處理；其餘資源的失敗 fallback 把
//   Response.error() 換成 504，不再製造 "FetchEvent resulted in a
//   network error response" 的 console 噪音。
// 2026-12-31 v14: 站主實測首頁日期牌停在寫死的 10.07（疑舊版 SW
//   快取的舊首頁沒汰換）。bump 強制重裝清舊 cache；日期牌本身已改
//   中性佔位＋緊貼 markup 的獨立更新 script，不再依賴頁尾 IIFE。
const CACHE_VERSION = 'v14';
const CACHE_NAME = `portfolio-${CACHE_VERSION}`;
// 2026-10-13: 改用 `/offline`（cleanUrls: true 把 .html 拿掉，Vercel 上
// `/offline.html` 會 404；本地 file:// 預覽時兩者皆可但 Vercel 只有 `/offline`）
const OFFLINE_URL = '/offline';

// Only assets that we *know* are static and small enough to safely cache
// at install time. Anything else is fetched through the network.
const PRECACHE_URLS = [
  '/offline',
  '/manifest.json',
];

// 最後一層 fallback：不依賴任何快取，永遠回一個 200 HTML。
// 用途：navigation 或 HTML 請求在 network 失敗、快取與 /offline
// 都 miss 時，絕對不能 resolve undefined 或 Response.error()，
// 否則瀏覽器直接顯示網路錯誤頁。
function offlineFallbackResponse() {
  const html = '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>目前無法連線</title></head><body style="font-family:system-ui,sans-serif;'
    + 'background:#08060e;color:#e8e6f0;text-align:center;padding:20vh 1rem">'
    + '<h1>目前無法連線</h1><p>網路暫時有問題，請檢查連線後再試一次。</p>'
    + '<p><a href="/" style="color:#9ecbff">回首頁</a> · '
    + '<a href="javascript:location.reload()" style="color:#9ecbff">重新整理</a></p>'
    + '</body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            fetch(url, { credentials: 'same-origin' })
              .then((res) => {
                if (res && res.status === 200 && res.type === 'basic') {
                  return cache.put(url, res);
                }
                return null;
              })
              .catch((err) => {
                console.warn('[SW] precache skipped', url, err && err.message);
              })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

// 接收 Base.astro 發出的 SKIP_WAITING 訊息，立即接管所有 clients
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        // 刪除所有舊版 cache (不只 v5)
        Promise.all(keys.filter((k) => k.startsWith('portfolio-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cross-origin: never cache, never intercept errors.
  if (url.origin !== self.location.origin) {
    return; // let the browser handle it normally
  }

  if (request.cache === 'no-store') {
    return;
  }

  // Network-first for HTML navigations（包含帶 ?char= 這類 query 的網址）:
  // fall back to cache, then offline page, then the inline fallback —
  // never undefined, never error.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .catch(() => caches.match(request, { ignoreSearch: true }).then(
          (cached) => cached
            || caches.match(OFFLINE_URL).then((off) => off || offlineFallbackResponse())
        ))
    );
    return;
  }

  // 帶 ?v=... cache-bust 參數的非導覽請求：不攔截，交給瀏覽器原生
  // 處理（本來就是 network-only 語意）。v12 以前在這裡
  // respondWith(fetch(request)) 又沒接 catch，網路一失敗就拋
  // Uncaught (in promise) TypeError: Failed to fetch（sw.js:111）。
  if (url.search.length > 1) {
    return;
  }

  // Only handle safe, same-origin basic requests.
  if (request.mode === 'no-cors') {
    return;
  }

  // 其他資源：cache-first（但 cache 是空的，新策略不 cache 進來）
  // 2026-09-24: 加 .catch() 避免網路錯誤拋 Uncaught (in promise) TypeError
  // 2026-09-30: navigation fallback 到 offline.html，避免 Response.error() 空白
  // 2026-12-31: 非 HTML 的失敗改回 504 而非 Response.error()，避免
  //   console 再出現 "FetchEvent resulted in a network error response"
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).catch((err) => {
      console.warn('[SW] resource fetch failed', request.url, err && err.message);
      // Accept: text/html → 視為 navigation 失敗，給 offline.html，連 offline
      // 都沒有時給內嵌 fallback（不再回 Response.error()）；其他→ 504
      if ((request.headers.get('Accept') || '').includes('text/html')) {
        return caches.match(OFFLINE_URL).then((off) => off || offlineFallbackResponse());
      }
      return new Response('', { status: 504, statusText: 'Offline' });
    }))
  );
});
