// api/knowledge/summary.mjs — proxy to the Fly backend (donttalk-api.fly.dev).
// Why a proxy: the Fly backend's CORS allowlist only includes
// https://donttalk.vercel.app, not https://donttalk.pages.dev, so browsers on
// the live site cannot call it directly. This Vercel function fetches
// server-to-server (no CORS involved) and answers with the Pages origin
// allowed, following the CORS convention in api/[...catchall].mjs.
// GET only; only this one upstream path is allowed.
const UPSTREAM = 'https://donttalk-api.fly.dev/api/knowledge/summary';
const CORS_ALLOWED_ORIGIN = 'https://donttalk.pages.dev';

export default async function handler(req, res) {
  const origin = req.headers?.origin || '';
  const cors = origin === CORS_ALLOWED_ORIGIN
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
    : {};
  const setCors = () => {
    for (const [k, v] of Object.entries(cors)) {
      try { res.setHeader(k, v); } catch {}
    }
  };
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    setCors();
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    res.statusCode = 405;
    setCors();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'method not allowed' }));
    return;
  }
  try {
    const upstream = await fetch(UPSTREAM, {
      signal: AbortSignal.timeout(20000),
      headers: { Accept: 'application/json', 'User-Agent': 'donttalk-proxy/1.0' },
    });
    const text = await upstream.text();
    res.statusCode = upstream.status;
    setCors();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=60');
    res.end(text);
  } catch {
    res.statusCode = 502;
    setCors();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'upstream unavailable' }));
  }
}

export const config = { maxDuration: 30 };
