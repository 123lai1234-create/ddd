// 遊戲雲端存檔 DB 工具（Pages Functions 專用，遊戲加強第 5 項方案 A）。
// 表 game_saves：一人一遊戲一列，data 存遊戲自己的存檔 JSON 原樣
// （server 不解讀內容，格式驗證由遊戲端載入時做，比照 wenxueyu_saves 慣例）。
// 身分鍵只用 session 的 google_sub，不存 email／真名。
// DATABASE_URL 未設定時 neonQuery 回 null、各端點安靜降級。
// 建表 SQL 的人工審閱版在 migrations/007_create_game_saves.sql，內容一致。

import { neonQuery } from "./lobby-db.js";

const CREATE_SQL = `CREATE TABLE IF NOT EXISTS game_saves (
  google_sub TEXT NOT NULL,
  game       TEXT NOT NULL,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (google_sub, game)
)`;

let ensurePromise = null;

export function ensureGameSaveTables(env) {
  if (!env || !env.DATABASE_URL) return Promise.resolve(false);
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await neonQuery(env, CREATE_SQL);
      return true;
    })().catch((e) => {
      ensurePromise = null;
      throw e;
    });
  }
  return ensurePromise;
}

// 先只開《51隻旅人》試點；之後其他遊戲要接雲端存檔再加白名單。
export const GAME_SAVE_WHITELIST = ["traveler-51"];

export function cleanGameId(v) {
  return GAME_SAVE_WHITELIST.includes(v) ? v : null;
}

export { neonQuery };
