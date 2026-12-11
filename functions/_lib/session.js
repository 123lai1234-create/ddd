// 共用 session 工具（Cloudflare Pages Functions 專用）。
//
// 全站會員登入的 session 是一顆 HMAC-SHA256 簽章的 JWT（自簽，不依賴任何
// 第三方套件），放在 HttpOnly cookie `dt_session` 裡。簽章密鑰讀環境變數
// SESSION_SECRET（在 Cloudflare Pages 專案設定，不要寫死在程式裡）。
//
// 檔案放在底線開頭的 _lib/ 資料夾：Pages Functions 不會把底線開頭的
// 檔案／資料夾當成路由，但可以被其他 function import。

const enc = new TextEncoder();
const dec = new TextDecoder();

export const SESSION_COOKIE = "dt_session";
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 天

export function b64urlEncode(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(str) {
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

export async function signSession(payload, secret) {
  const header = { alg: "HS256", typ: "JWT" };
  const data =
    b64urlEncode(enc.encode(JSON.stringify(header))) +
    "." +
    b64urlEncode(enc.encode(JSON.stringify(payload)));
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return `${data}.${b64urlEncode(new Uint8Array(sig))}`;
}

export async function verifySession(token, secret) {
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
  return payload;
}

export function parseCookies(request) {
  const out = {};
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export async function getSessionUser(request, env) {
  if (!env || !env.SESSION_SECRET) return null;
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  return verifySession(token, env.SESSION_SECRET);
}

export function sessionCookieHeader(token, maxAgeSec = SESSION_MAX_AGE_SEC) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

export function clearCookieHeader(name, path = "/") {
  return `${name}=; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function randomToken(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 只允許站內相對路徑當登入後導向目標，避免 open redirect。
export function safeNext(raw, fallback = "/") {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) {
    return fallback;
  }
  return raw;
}

// 2026-12-11: trigger redeploy so Pages picks up DATABASE_URL env for member records.
