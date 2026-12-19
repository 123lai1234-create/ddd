// 世界大廳 v1 的 DB 工具（Cloudflare Pages Functions 專用）。
//
// 存取方式照 functions/_lib/wenxueyu-db.js / stats-db.js 既有慣例：
// Neon HTTP /sql 端點、Neon-Connection-String header、參數化查詢。
// DATABASE_URL 未設定時 neonQuery 回 null、各端點安靜降級。
//
// 建表：repo 的 migrations/005_create_world_lobby.sql 是同一份 schema 的
// 人工審閱版；ensureLobbyTables() 會在第一次用到時 lazy 建表，所以
// migration 沒先跑也能運作。
//
// 分享碼的 decode 在這裡做（import share-code.js 的 side-effect 後讀
// globalThis.HH51Code）：發布時 server 自行解碼存展示欄位，不信任
// client 傳來的解碼結果。碼的編解碼規格見 share-code.js 檔頭。

import "./share-code.js";

export const HH51Code = globalThis.HH51Code;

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
  `CREATE TABLE IF NOT EXISTS lobby_profiles (
     google_sub   TEXT PRIMARY KEY,
     display_name TEXT,
     show_dex     BOOLEAN NOT NULL DEFAULT TRUE,
     show_wave    BOOLEAN NOT NULL DEFAULT TRUE,
     show_score   BOOLEAN NOT NULL DEFAULT TRUE,
     dex_count    INTEGER,
     wave_best    INTEGER,
     best_score   INTEGER,
     last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS lobby_codes (
     id           BIGSERIAL PRIMARY KEY,
     google_sub   TEXT NOT NULL,
     display_name TEXT,
     code         TEXT NOT NULL,
     title        TEXT,
     char_id      TEXT NOT NULL,
     char_name    TEXT,
     seed         INTEGER NOT NULL,
     wave         INTEGER NOT NULL,
     hp           INTEGER NOT NULL,
     spd          INTEGER NOT NULL,
     fav_count    INTEGER NOT NULL DEFAULT 0,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (google_sub, code)
   )`,
  `CREATE INDEX IF NOT EXISTS lobby_codes_recent_idx
     ON lobby_codes (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS lobby_favorites (
     google_sub TEXT NOT NULL,
     code_id    BIGINT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (google_sub, code_id)
   )`,
  `CREATE TABLE IF NOT EXISTS lobby_activity (
     id           BIGSERIAL PRIMARY KEY,
     google_sub   TEXT NOT NULL,
     display_name TEXT,
     kind         TEXT NOT NULL,
     detail       TEXT,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS lobby_activity_recent_idx
     ON lobby_activity (created_at DESC)`,
];

let ensurePromise = null;

// 同一 isolate 內只真的跑一次；失敗會清掉快取讓下次請求重試。
export function ensureLobbyTables(env) {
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

// 確保玩家在大廳有一列 profile（沒有就用 session 名稱建一列），回該列。
// 每次呼叫順手更新 last_seen_at（大廳「最近出現」排序靠它）。
export async function touchProfile(env, user) {
  const name = String(user.name || "").slice(0, 64);
  const rows = await neonQuery(
    env,
    `INSERT INTO lobby_profiles (google_sub, display_name)
     VALUES ($1, $2)
     ON CONFLICT (google_sub) DO UPDATE
       SET last_seen_at = now(), updated_at = now()
     RETURNING google_sub, display_name, show_dex, show_wave, show_score,
               dex_count, wave_best, best_score, last_seen_at, created_at`,
    [user.sub, name],
  );
  return rows && rows[0] ? rows[0] : null;
}

export async function logActivity(env, user, kind, detail) {
  try {
    await neonQuery(
      env,
      `INSERT INTO lobby_activity (google_sub, display_name, kind, detail)
       VALUES ($1, $2, $3, $4)`,
      [user.sub, String(user.name || "").slice(0, 64), kind, detail || null],
    );
  } catch {
    // 動態寫入失敗不擋主流程。
  }
}

// 把 profile 列轉成公開卡片：show_* 關掉的欄位直接不回（server 端遮，
// 不是前端藏）。own=true 時（自己的卡）全欄位照回、附公開設定。
export function publicCard(row, own = false) {
  if (!row) return null;
  const card = {
    name: row.display_name || "",
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
  if (own || row.show_dex) card.dexCount = row.dex_count;
  if (own || row.show_wave) card.waveBest = row.wave_best;
  if (own || row.show_score) card.bestScore = row.best_score;
  if (own) {
    card.showDex = row.show_dex;
    card.showWave = row.show_wave;
    card.showScore = row.show_score;
  }
  return card;
}

export function cleanTitle(v) {
  const s = String(v == null ? "" : v).trim().slice(0, 40);
  return s || null;
}

export function cleanStat(v, max) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}
