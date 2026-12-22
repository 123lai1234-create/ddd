// LBR 帳號／成就資料橋接：Pages /api/me 家族 → LBR Worker /api/lbr-data。
// Worker 端資料存在 LobbyDO（acct-store.js）；這裡只做 HMAC 簽章轉呼，
// 密鑰與 ws-token 共用 WS_AUTH_SECRET（Pages 與 Worker 兩邊同值）。
// 未設定 WS_AUTH_SECRET 時整組功能關閉（/api/me 回 enabled 但無 user 資料來源）。

const WORKER_URL = "https://lbr-api.jtlai0921.workers.dev";

export const LBR_OFF_COOKIE = "lbr_acct_off";

let defsCache = null;

export async function lbrData(env, body) {
  if (!env || !env.WS_AUTH_SECRET) return null;
  const raw = JSON.stringify(body);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.WS_AUTH_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const sig = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const res = await fetch(`${WORKER_URL}/api/lbr-data`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-lbr-sig": sig },
      body: raw,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/* 成就目錄是靜態資料，模組層級快取即可（與 Worker 內的目錄同源）。 */
export async function lbrDefs(env) {
  if (defsCache) return defsCache;
  const data = await lbrData(env, { op: "defs" });
  if (data && Array.isArray(data.defs)) defsCache = data.defs;
  return defsCache || [];
}

export function lbrJson(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export function offCookieHeader(on) {
  const base = `${LBR_OFF_COOKIE}=${on ? "1" : ""}; Path=/; SameSite=Lax`;
  return on ? `${base}; Max-Age=${30 * 24 * 60 * 60}` : `${base}; Max-Age=0`;
}
