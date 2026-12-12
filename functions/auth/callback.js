// GET /auth/callback — Google OAuth 回調。
//
// 流程：驗 state（防 CSRF）→ 用 code 換 token → 驗 id_token（RS256 簽章走
// Google JWKS、iss／aud／exp 都查）→ 把使用者 upsert 進 Neon 的 users 表
// （best-effort：DB 沒設或表還沒建好都不擋登入，migration 見 repo 根
// migrations/001_create_users.sql）→ 簽發 session cookie → 302 回原頁面。
//
// 環境變數：GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、SESSION_SECRET、
//           DATABASE_URL（Neon，選配）、GOOGLE_REDIRECT_URI（選配，同 google.js）

import {
  b64urlDecode,
  clearCookieHeader,
  parseCookies,
  safeNext,
  sessionCookieHeader,
  signSession,
  SESSION_MAX_AGE_SEC,
} from "../_lib/session.js";
import { ensureAnalyticsTables, neonQuery } from "../_lib/stats-db.js";

const DEFAULT_REDIRECT_URI = "https://donttalk.pages.dev/auth/callback";
const enc = new TextEncoder();
const dec = new TextDecoder();

// ── Google id_token 驗證（JWKS + RS256）────────────────────────────
let jwksCache = { keys: null, fetchedAt: 0 };
async function googleJwks() {
  if (jwksCache.keys && Date.now() - jwksCache.fetchedAt < 60 * 60 * 1000) {
    return jwksCache.keys;
  }
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const body = await res.json();
  jwksCache = { keys: body.keys || [], fetchedAt: Date.now() };
  return jwksCache.keys;
}

async function verifyGoogleIdToken(idToken, clientId) {
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) throw new Error("malformed id_token");
  const header = JSON.parse(dec.decode(b64urlDecode(parts[0])));
  const payload = JSON.parse(dec.decode(b64urlDecode(parts[1])));
  if (!["https://accounts.google.com", "accounts.google.com"].includes(payload.iss)) {
    throw new Error("bad iss");
  }
  if (payload.aud !== clientId) throw new Error("bad aud");
  if (typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) {
    throw new Error("id_token expired");
  }
  const keys = await googleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("unknown kid");
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlDecode(parts[2]),
    enc.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) throw new Error("bad signature");
  return payload;
}

// ── Neon users upsert（與 Vercel catchall 同一套 Neon HTTP /sql 慣例）──
async function upsertUser(env, profile) {
  if (!env.DATABASE_URL) return;
  const conn = env.DATABASE_URL;
  const host = new URL(conn).hostname;
  const sql =
    "INSERT INTO users (google_sub, email, name, picture, last_login_at) " +
    "VALUES ($1, $2, $3, $4, now()) " +
    "ON CONFLICT (google_sub) DO UPDATE SET " +
    "email = EXCLUDED.email, name = EXCLUDED.name, picture = EXCLUDED.picture, " +
    "last_login_at = now()";
  const res = await fetch(`https://${host}/sql`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Neon-Connection-String": conn,
    },
    body: JSON.stringify({
      query: sql,
      params: [profile.sub, profile.email, profile.name || null, profile.picture || null],
    }),
  });
  if (!res.ok) throw new Error(`Neon HTTP ${res.status}`);
}

function fail(origin, message) {
  const loginUrl = new URL("/login/", origin);
  loginUrl.searchParams.set("error", message);
  return Response.redirect(loginUrl.toString(), 302);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const origin = url.origin;
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SESSION_SECRET) {
    return new Response("OAuth is not configured.", { status: 500 });
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookies(request);
  if (!code || !state || !cookies.dt_oauth_state || state !== cookies.dt_oauth_state) {
    return fail(origin, "state");
  }

  // code → token
  let idToken;
  try {
    const body = new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI || DEFAULT_REDIRECT_URI,
      grant_type: "authorization_code",
    });
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const data = await res.json();
    if (!res.ok || !data.id_token) throw new Error("token exchange failed");
    idToken = data.id_token;
  } catch {
    return fail(origin, "token");
  }

  // 驗 id_token
  let profile;
  try {
    profile = await verifyGoogleIdToken(idToken, env.GOOGLE_CLIENT_ID);
  } catch {
    return fail(origin, "verify");
  }
  if (!profile.sub || !profile.email) return fail(origin, "profile");

  // users 資料（best-effort，不擋登入）
  try {
    await upsertUser(env, profile);
  } catch (e) {
    console.warn("users upsert skipped:", e && e.message ? e.message : e);
  }

  // 登入事件（best-effort）：給 /admin 的登入曲線用，users.last_login_at
  // 只有最後一次、做不出歷史。曲線自本功能上線日起累積。
  try {
    await ensureAnalyticsTables(env);
    await neonQuery(env, "INSERT INTO login_events (user_email) VALUES ($1)", [
      String(profile.email).toLowerCase(),
    ]);
  } catch (e) {
    console.warn("login event skipped:", e && e.message ? e.message : e);
  }

  const now = Math.floor(Date.now() / 1000);
  const session = await signSession(
    {
      sub: profile.sub,
      email: profile.email,
      name: profile.name || "",
      picture: profile.picture || "",
      iat: now,
      exp: now + SESSION_MAX_AGE_SEC,
    },
    env.SESSION_SECRET,
  );

  let nextPath = "/";
  try {
    nextPath = safeNext(decodeURIComponent(cookies.dt_next || "/"), "/");
  } catch {
    nextPath = "/";
  }

  const headers = new Headers({ Location: new URL(nextPath, origin).toString() });
  headers.append("Set-Cookie", sessionCookieHeader(session));
  headers.append("Set-Cookie", clearCookieHeader("dt_oauth_state", "/auth"));
  headers.append("Set-Cookie", clearCookieHeader("dt_next", "/auth"));
  return new Response(null, { status: 302, headers });
}
