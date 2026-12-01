// facility2-server/vercel.mjs — Vercel Node runtime glue: (req, res) => void.
// Web Request fallback is kept for local testing only.
import { createApp } from './engine.mjs';
import { createNeonStore, neonConfigured } from './neon.mjs';

const google = {
  clientId: process.env.GOOGLE_CLIENT_ID || '',
  clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  redirectUri: 'https://donttalk.vercel.app/api/games/accounts/google/callback',
  async exchange(code) {
    const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: google.clientId, client_secret: google.clientSecret, redirect_uri: google.redirectUri, grant_type: 'authorization_code' }) });
    return res.json().catch(() => ({}));
  },
  async userinfo(token) {
    const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + token } });
    return res.json().catch(() => ({}));
  },
};
const app = createApp(createNeonStore(), { google: (google.clientId && google.clientSecret) ? google : null });

// ── CORS（靜態站已搬 Cloudflare Pages，API 仍在 Vercel）────────────────
// 瀏覽器從 https://donttalk.pages.dev 跨來源呼叫本站 API 時需要這些標頭；
// 同源呼叫（Vercel 上）不受影響（沒 Origin 或 Origin 不符就不加標頭）。
// Pages 專案若取了別的名字，同步改這裡的 origin（共 4 檔：本檔、
// kitchen-server/vercel.mjs、api/[...catchall].mjs、api/game/[...all].mjs）
// 與 Render 聊天服務的 allowlist（見 MIGRATION.md）。
const CORS_ALLOWED_ORIGIN = 'https://donttalk.pages.dev';
const CORS_ALLOW_METHODS = 'GET, POST, OPTIONS';
const CORS_ALLOW_HEADERS = 'Content-Type, Authorization, X-Sync-Secret';
function reqOrigin(req) {
  try {
    if (req && req.headers && typeof req.headers.get === 'function') return req.headers.get('origin') || '';
    return (req && req.headers && (req.headers.origin || req.headers.Origin)) || '';
  } catch { return ''; }
}
function corsHeaders(req) {
  const origin = reqOrigin(req);
  if (origin !== CORS_ALLOWED_ORIGIN) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' };
}
function withCors(req, res) {
  const h = corsHeaders(req);
  for (const [k, v] of Object.entries(h)) { try { res.headers.set(k, v); } catch {} }
  return res;
}

async function readNodeBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf-8');
}
export default async function handler(req, res) {
  const isNode = res && typeof res.setHeader === 'function' && typeof res.end === 'function';
  try {
    let method, pathname, query, bodyText = '', headers = {};
    if (isNode) {
      method = req.method || 'GET';
      const u = new URL(req.url || '/', 'https://donttalk.vercel.app');
      pathname = u.pathname; query = Object.fromEntries(u.searchParams.entries()); headers = req.headers || {};
      if (method === 'POST' || method === 'PUT') bodyText = await readNodeBody(req);
    } else {
      method = req.method; const u = new URL(req.url);
      pathname = u.pathname; query = Object.fromEntries(u.searchParams.entries()); headers = {};
      if (method === 'POST') bodyText = await req.text().catch(() => '');
    }
    // ── CORS：OPTIONS 預檢提早回 204；Node 分支把標頭寫進 res，
    // 後面所有 res.end() 都帶著；Web 分支回傳前包 withCors。
    const cors = corsHeaders(req);
    if (method === 'OPTIONS') {
      const pre = {
        'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
        'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
        'Access-Control-Max-Age': '600',
        'Vary': 'Origin',
        ...cors,
      };
      if (isNode) { res.statusCode = 204; for (const [k, v] of Object.entries(pre)) try { res.setHeader(k, v); } catch {} res.end(); return; }
      return new Response(null, { status: 204, headers: pre });
    }
    if (isNode) { for (const [k, v] of Object.entries(cors)) try { res.setHeader(k, v); } catch {} }
    let body = {};
    if (bodyText) { try { body = JSON.parse(bodyText); } catch { body = {}; } }
    if (!neonConfigured() && !(method === 'GET' && pathname.endsWith('/world'))) {
      const r = { status: 503, json: { error: 'DATABASE_URL_NEON 未設定' } };
      if (isNode) { res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(r.json)); return; }
      return withCors(req, new Response(JSON.stringify(r.json), { status: 503, headers: { 'Content-Type': 'application/json' } }));
    }
    const result = await app.handle(method, pathname, query, body, headers);
    if (result.redirect) {
      if (isNode) { res.statusCode = 302; res.setHeader('Location', result.redirect); res.end(); return; }
      return new Response(null, { status: 302, headers: { Location: result.redirect } });
    }
    if (isNode) { res.statusCode = result.status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result.json)); return; }
    return withCors(req, new Response(JSON.stringify(result.json), { status: result.status, headers: { 'Content-Type': 'application/json' } }));
  } catch (e) {
    const msg = { error: String(e && e.message ? e.message : e) };
    if (isNode) { res.statusCode = 500; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(msg)); return; }
    return withCors(req, new Response(JSON.stringify(msg), { status: 500, headers: { 'Content-Type': 'application/json' } }));
  }
}
