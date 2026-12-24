// 《不說猜歌王》排行榜 DB 工具（Pages Functions 專用）。
// 表 song_guess_scores：每人每 scope（daily／battle）每天一列。
// daily 的「當日第一次成績」規則在 score.js 用 ON CONFLICT DO NOTHING 落實；
// battle 取當日最佳。顯示名與 show_score 隱私開關沿用 lobby_profiles。
// DATABASE_URL 未設定時 neonQuery 回 null、各端點安靜降級。

import { neonQuery } from "./lobby-db.js";

const CREATE_SQL = `CREATE TABLE IF NOT EXISTS song_guess_scores (
  google_sub TEXT NOT NULL,
  scope      TEXT NOT NULL,
  day        TEXT NOT NULL,
  score      INTEGER NOT NULL,
  correct    INTEGER NOT NULL DEFAULT 0,
  total_ms   INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (google_sub, scope, day)
)`;

let ensurePromise = null;

export function ensureSongGuessTables(env) {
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

export function todayTW() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function cleanScope(v) {
  return v === "daily" || v === "battle" ? v : null;
}

export function cleanInt(v, max) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

export { neonQuery };
