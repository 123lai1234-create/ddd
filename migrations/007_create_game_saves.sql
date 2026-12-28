-- 007_create_game_saves.sql
-- 遊戲雲端存檔表（遊戲加強第 5 項方案 A，試點《51隻旅人》）。Neon Postgres，schema public。
--
-- 用途：把遊戲原本只存 localStorage 的存檔，同步一份到登入帳號底下，
-- 換裝置也能取回。身分鍵用網站 session 的 Google sub（users.google_sub）。
-- data 是遊戲自己的存檔 JSON 原樣存 JSONB，server 不解讀內容
-- （格式驗證由遊戲端載入時做，比照 wenxueyu_saves 慣例）。
--
-- 刻意不加 FOREIGN KEY 到 users(google_sub)：理由同 003——/auth/callback
-- 對 users 是 best-effort upsert，加 FK 會在極端情況下反過來擋住存檔寫入。
--
-- 上線方式（擇一，效果相同）：
--   1. 管理者對正式 DB 執行本檔一次（Neon Console SQL Editor 或 psql）。
--   2. 不執行也可以：functions/_lib/game-saves-db.js 的 ensureGameSaveTables()
--      會在第一次呼叫時用同內容 lazy 建表（比照 _lib/song-guess-db.js 慣例）。
-- 本檔供人工審閱與手動先行建立。

CREATE TABLE IF NOT EXISTS game_saves (
  google_sub TEXT NOT NULL,
  game       TEXT NOT NULL,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (google_sub, game)
);
