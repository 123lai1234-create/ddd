-- 003_create_wenxueyu_saves.sql
-- 《禁閉逃殺：文字獄》改用網站會員登入後的雲端存檔表。Neon Postgres，schema public。
--
-- 用途：把原本放在 Firebase Realtime Database 的三份資料搬到 Neon，
-- 身分鍵從 Firebase uid 換成網站 session 的 Google sub（users.google_sub）：
--   wenxueyu_saves    網站 user ↔ 文字獄雲端存檔（一人一列）
--                     save_pack 是遊戲 packSave() 產生的 {d, h} 簽章包，原樣存
--                     JSONB，server 不解讀內容（防作弊簽章由遊戲端自己驗）。
--                     原 Firebase users/{uid}/save。
--   wenxueyu_save_history  上傳覆蓋前的歷史存檔（原 users/{uid}/history，
--                     最多留 5 份、間隔至少 30 分鐘，由 /api/wenxueyu/save
--                     在寫入前自動留存並修剪）。
--   wenxueyu_backup   清空存檔前的單格雲端備份（原 users/{uid}/backup）。
--
-- 刻意不加 FOREIGN KEY 到 users(google_sub)：/auth/callback 對 users 是
-- best-effort upsert（表不存在或寫入失敗時登入仍完成、只發 session），
-- 若加 FK，極端情況下會反過來擋住遊戲存檔寫入。google_sub 欄位與
-- users.google_sub 是同一個值，靠應用層對應。
--
-- 上線方式（擇一，效果相同）：
--   1. 管理者對正式 DB 執行本檔一次（Neon Console SQL Editor 或 psql）。
--   2. 不執行也可以：functions/_lib/wenxueyu-db.js 的 ensureWenxueyuTables()
--      會在第一次呼叫時用同內容 lazy 建表（比照 _lib/stats-db.js 慣例）。
-- 本檔供人工審閱與手動先行建立；staging 階段尚未對任何正式 DB 執行。

CREATE TABLE IF NOT EXISTS wenxueyu_saves (
  google_sub   TEXT PRIMARY KEY,
  display_name TEXT,
  save_pack    JSONB NOT NULL,
  play_sec     INTEGER,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 備份獨立一張表：清空備份可能發生在玩家還沒上傳過任何存檔之前，
-- 不能被 wenxueyu_saves.save_pack 的 NOT NULL 擋住。
CREATE TABLE IF NOT EXISTS wenxueyu_backup (
  google_sub TEXT PRIMARY KEY,
  save_pack  JSONB NOT NULL,
  why        TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wenxueyu_save_history (
  id         BIGSERIAL PRIMARY KEY,
  google_sub TEXT NOT NULL,
  save_pack  JSONB NOT NULL,
  play_sec   INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wenxueyu_history_user_idx
  ON wenxueyu_save_history (google_sub, created_at DESC);
