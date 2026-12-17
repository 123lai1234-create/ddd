/* ── 身分橋接（階段一：Worker 端驗證 stub）────────────────────────
 * 全站 gate（functions/_middleware.js）用 HMAC-SHA256 簽的 JWT
 * （cookie dt_session，密鑰 SESSION_SECRET，payload {sub,email,name,
 * picture,iat,exp}）認人。瀏覽器沒辦法把 donttalk.pages.dev 的 cookie
 * 帶到 workers.dev 的 WebSocket 升級請求上（跨站 + WS 不能設 header），
 * 所以橋接方式（階段二實作前端那半）：
 *
 *   1. Pages 新增一個 Function 端點（例如 /auth/ws-token）：驗過
 *      dt_session 後，用與本 Worker 共享的密鑰 WS_AUTH_SECRET 簽一顆
 *      短效（5 分鐘）JWT，payload { sub, name, picture, room?, exp }，
 *      回給前端。
 *   2. 前端連 WS 時把這顆 token 放在 query（?t=...），Worker 在這裡
 *      用同一套 HS256 驗章（與 functions/_lib/session.js 相同演算法）。
 *
 * 階段一只做 Worker 端：verifyWsToken() 已完整實作（簽章 + exp 都驗）。
 * 若 env.WS_AUTH_SECRET 未設定 → dev-open 模式：接受連線 query 裡
 * 明示的 dev 身分（?devSub=&devName=），只供本機/階段一驗收測試，
 * /online 會回 authMode:"dev-open" 自我揭露。正式環境必須設定
 * WS_AUTH_SECRET（wrangler secret put），設定後 dev 身分一律拒絕。
 * ──────────────────────────────────────────────────────────────── */

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64urlDecode(str) {
  const b64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/* 驗一顆 HS256 JWT（格式與 gate session 相同）。回 payload 或 null。 */
export async function verifyHs256Jwt(token, secret) {
  if (!token || typeof token !== "string" || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let ok = false;
  try {
    const key = await hmacKey(secret);
    ok = await crypto.subtle.verify(
      "HMAC",
      key,
      b64urlDecode(parts[2]),
      enc.encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return null;
  }
  if (!ok) return null;
  let payload;
  try {
    payload = JSON.parse(dec.decode(b64urlDecode(parts[1])));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== "number") return null;
  if (payload.exp * 1000 <= Date.now()) return null;
  if (!payload.sub) return null;
  return payload;
}

/* 簽一顆 HS256 JWT（測試腳本與日後本機除錯用；正式簽發在 Pages 端）。 */
export async function signHs256Jwt(payload, secret) {
  const b64url = (bytes) => {
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const header = { alg: "HS256", typ: "JWT" };
  const data =
    b64url(enc.encode(JSON.stringify(header))) +
    "." +
    b64url(enc.encode(JSON.stringify(payload)));
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return `${data}.${b64url(new Uint8Array(sig))}`;
}

export function authMode(env) {
  return env && env.WS_AUTH_SECRET ? "jwt" : "dev-open";
}

/* 從 WS 升級請求解析身分。
 * jwt 模式：只認 ?t=<JWT>。dev-open：?t= 有給也驗（沒 secret 驗不了就
 * 退回 dev 身分）；或 ?devSub=&devName=&devPicture=。
 * 回 { sub, name, picture } 或 null（拒絕連線）。 */
export async function identityFromRequest(request, env) {
  const url = new URL(request.url);
  const secret = env && env.WS_AUTH_SECRET;
  const token = url.searchParams.get("t");
  if (secret) {
    const payload = await verifyHs256Jwt(token, secret);
    if (!payload) return null;
    return {
      sub: String(payload.sub),
      name: String(payload.name || "玩家").slice(0, 24),
      picture: String(payload.picture || ""),
    };
  }
  /* dev-open（未設定 WS_AUTH_SECRET）：只供階段一驗收與本機開發。 */
  const devSub = url.searchParams.get("devSub");
  if (devSub) {
    return {
      sub: String(devSub).slice(0, 64),
      name: String(url.searchParams.get("devName") || "玩家").slice(0, 24),
      picture: String(url.searchParams.get("devPicture") || ""),
    };
  }
  return null;
}
