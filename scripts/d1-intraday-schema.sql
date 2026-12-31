-- 盤中報價池 D1 schema（2026-12-31，Neon → D1 根治搬移）
-- 資料庫：donttalk-rail（b5625871-87ef-47fe-85db-6aa746bea1a3，與 rail_snapshots 同一顆）
--
-- 讀取端（api/[...catchall].mjs 的 d1Query）與寫入端（scripts/sync_intraday.py）
-- 都會在首次使用時自動 CREATE TABLE IF NOT EXISTS，所以這份 SQL 只是
-- 預建/驗證用，不跑也能上線。手動執行方式任選一：
--   1) Cloudflare Dashboard → D1 → donttalk-rail → Console，整段貼上執行。
--   2) wrangler d1 execute donttalk-rail --remote --file scripts/d1-intraday-schema.sql
--
-- 設計對照 Neon 舊表 market_intraday_quotes (symbol PK, price numeric,
-- quoted_at timestamptz, fetched_at timestamptz)：
--   * 一代號一列（PRIMARY KEY symbol）→ 列數上限 = 代號數（~137），不會膨脹。
--   * 時間存 epoch ms（INTEGER）：避免 ISO 字串在 SQLite 做範圍/時區比較出錯；
--     讀取端轉回 ISO 字串回應，對外形狀與 Neon 時代一致。
--   * 清理策略：寫入端每輪 DELETE fetched_at 超過 7 天的列（下市/移出
--     watchlist 的殭屍代號），不需要另外的 TTL 排程。

CREATE TABLE IF NOT EXISTS intraday_quotes (
  symbol     TEXT PRIMARY KEY,
  price      REAL NOT NULL,
  quoted_at  INTEGER NOT NULL,  -- epoch ms (UTC)
  fetched_at INTEGER NOT NULL   -- epoch ms (UTC)
);

CREATE INDEX IF NOT EXISTS idx_intraday_quotes_quoted_at
  ON intraday_quotes (quoted_at);
