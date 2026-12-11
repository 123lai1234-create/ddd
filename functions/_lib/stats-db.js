// 後台統計共用工具（Cloudflare Pages Functions 專用）。
//
// DB 存取照 functions/auth/callback.js 既有慣例：Neon HTTP /sql 端點、
// Neon-Connection-String header、參數化查詢。DATABASE_URL 未設定時所有
// 函式都安靜 no-op / 回空，讓統計永遠不擋站台本體功能。
//
// 表由 ensureAnalyticsTables() 在第一次用到時 CREATE TABLE IF NOT EXISTS
// 建好（VM 直連 Neon 會被切斷、無法預先從本機跑 migration；同一份 SQL
// 也留在 repo 的 migrations/002_create_analytics.sql 備案）。
//
// 管理員判定：env.ADMIN_EMAIL 優先，未設時 fallback 到站主帳號。
// 判斷只在 server 端做，前端不出現這個值。

const FALLBACK_ADMIN_EMAIL = "jtlai0921@gmail.com";

export function getAdminEmail(env) {
  const v = env && typeof env.ADMIN_EMAIL === "string" ? env.ADMIN_EMAIL.trim() : "";
  return (v || FALLBACK_ADMIN_EMAIL).toLowerCase();
}

export function isAdminUser(user, env) {
  if (!user || !user.email) return false;
  return String(user.email).toLowerCase() === getAdminEmail(env);
}

export async function neonQuery(env, sql, params = []) {
  if (!env || !env.DATABASE_URL) return null;
  const conn = env.DATABASE_URL;
  const host = new URL(conn).hostname;
  const res = await fetch(`https://${host}/sql`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Neon-Connection-String": conn,
    },
    body: JSON.stringify({ query: sql, params }),
  });
  if (!res.ok) throw new Error(`Neon HTTP ${res.status}`);
  const body = await res.json();
  return body && Array.isArray(body.rows) ? body.rows : [];
}

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS page_events (
     id         BIGSERIAL PRIMARY KEY,
     path       TEXT NOT NULL,
     user_email TEXT,
     ua_kind    TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS page_events_created_idx ON page_events (created_at)`,
  `CREATE INDEX IF NOT EXISTS page_events_path_idx ON page_events (path)`,
  `CREATE TABLE IF NOT EXISTS login_events (
     id         BIGSERIAL PRIMARY KEY,
     user_email TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS login_events_created_idx ON login_events (created_at)`,
  `CREATE INDEX IF NOT EXISTS login_events_email_idx ON login_events (user_email)`,
];

let ensurePromise = null;

// 同一 isolate 內只真的跑一次；失敗會清掉快取讓下次請求重試。
export function ensureAnalyticsTables(env) {
  if (!env || !env.DATABASE_URL) return Promise.resolve(false);
  if (!ensurePromise) {
    ensurePromise = (async () => {
      for (const sql of CREATE_STATEMENTS) {
        await neonQuery(env, sql);
      }
      return true;
    })().catch((e) => {
      ensurePromise = null;
      throw e;
    });
  }
  return ensurePromise;
}

// UA 簡化分類：只存種類不存原始 UA 字串。
export function uaKind(userAgent) {
  const ua = String(userAgent || "");
  if (!ua) return "unknown";
  if (/bot|crawler|spider|slurp|bingpreview|facebookexternalhit|curl|wget|python-requests/i.test(ua)) {
    return "bot";
  }
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return "mobile";
  return "desktop";
}
