-- 004_create_wenxueyu_firstkill.sql
-- 《禁閉逃殺：文字獄》第二期（Firebase 整包拔除）：首殺榜搬 Neon。Neon Postgres，schema public。
--
-- 用途：取代 Firebase Realtime Database 的 firstKill/{魔王代號}/{1,2,3}
-- （原本用 RTDB transaction 搶名額、每格只能寫一次）。新榜從零開始：
-- 舊榜名額的身分鍵是 Firebase uid，跟網站 Google sub 本來就對不上，
-- 使用者已裁決舊資料不搬、自然淘汰。
--
--   wenxueyu_firstkill  每隻魔王 3 個名額，一列一個名額。
--                       PRIMARY KEY (boss, rank) 保證每格只能有一人；
--                       (boss, google_sub) 唯一索引保證同一人對同一魔王
--                       只能上榜一次。搶名額由 /api/wenxueyu/firstkill
--                       以「讀取佔位 → INSERT → 主鍵衝突就重讀重試」完成，
--                       語義等同原 RTDB transaction 的 first-come-first-served。
--
-- 身分鍵一樣是網站 session 的 Google sub，不加 FOREIGN KEY 到
-- users(google_sub)，理由同 003（避免 FK 反過來擋遊戲功能寫入）。
--
-- 上線方式（擇一，效果相同）：
--   1. 管理者對正式 DB 執行本檔一次。
--   2. 不執行也可以：functions/_lib/wenxueyu-db.js 的
--      ensureWenxueyuTables() 會在第一次呼叫時用同內容 lazy 建表。
-- 本檔供人工審閱與手動先行建立；staging 階段尚未對任何正式 DB 執行。

CREATE TABLE IF NOT EXISTS wenxueyu_firstkill (
  boss         TEXT NOT NULL,
  rank         INTEGER NOT NULL,
  google_sub   TEXT NOT NULL,
  display_name TEXT,
  claimed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (boss, rank)
);

CREATE UNIQUE INDEX IF NOT EXISTS wenxueyu_firstkill_user_idx
  ON wenxueyu_firstkill (boss, google_sub);
