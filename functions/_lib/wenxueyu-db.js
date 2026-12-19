// 《禁閉逃殺：文字獄》網站登入版雲端存檔的 DB 工具（Cloudflare Pages Functions 專用）。
//
// 第二期（Firebase 整包拔除）版：內容與第一期相同，只多一張首殺榜表
// wenxueyu_firstkill（見 migrations/004）。部署時以本檔取代第一期的
// wenxueyu-db.js；第一期的 me/save/history/backup 端點行為不受影響。
//
// 存取方式照 functions/_lib/stats-db.js 既有慣例：Neon HTTP /sql 端點、
// Neon-Connection-String header、參數化查詢。DATABASE_URL 未設定時
// neonQuery 回 null、各端點安靜降級（身分照常回、雲端存檔視為無）。
//
// 建表：repo 的 migrations/003_create_wenxueyu_saves.sql 是同一份 schema 的
// 人工審閱版；ensureWenxueyuTables() 會在第一次用到時 lazy 建表（比照
// stats-db.js 的 ensureAnalyticsTables），所以 migration 沒先跑也能運作。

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
  `CREATE TABLE IF NOT EXISTS wenxueyu_saves (
     google_sub   TEXT PRIMARY KEY,
     display_name TEXT,
     save_pack    JSONB NOT NULL,
     play_sec     INTEGER,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS wenxueyu_save_history (
     id         BIGSERIAL PRIMARY KEY,
     google_sub TEXT NOT NULL,
     save_pack  JSONB NOT NULL,
     play_sec   INTEGER,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS wenxueyu_history_user_idx
     ON wenxueyu_save_history (google_sub, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS wenxueyu_backup (
     google_sub TEXT PRIMARY KEY,
     save_pack  JSONB NOT NULL,
     why        TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // 首殺榜（第二期）：取代 Firebase RTDB firstKill/{boss}/{1,2,3}。
  // (boss, rank) 主鍵保證每格只能有一人；(boss, google_sub) 唯一索引
  // 保證同一人同一魔王只能上榜一次。搶名額的原子性靠主鍵衝突重試
  // （見 api/wenxueyu/firstkill.js）。
  `CREATE TABLE IF NOT EXISTS wenxueyu_firstkill (
     boss         TEXT NOT NULL,
     rank         INTEGER NOT NULL,
     google_sub   TEXT NOT NULL,
     display_name TEXT,
     claimed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (boss, rank)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wenxueyu_firstkill_user_idx
     ON wenxueyu_firstkill (boss, google_sub)`,
];

let ensurePromise = null;

// 同一 isolate 內只真的跑一次；失敗會清掉快取讓下次請求重試。
export function ensureWenxueyuTables(env) {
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

// 遊戲 packSave() 的產物固定是 {d: string, h: string}；server 只驗形狀與
// 大小，內容（簽章、數值）由遊戲端 unpackSave/validSave 自己把關。
export const PACK_MAX_CHARS = 2_000_000;

export function isValidPack(pack) {
  return (
    !!pack &&
    typeof pack === "object" &&
    typeof pack.d === "string" &&
    typeof pack.h === "string" &&
    pack.d.length > 0 &&
    pack.d.length <= PACK_MAX_CHARS &&
    pack.h.length > 0 &&
    pack.h.length <= 128
  );
}

export function cleanPlaySec(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
}
