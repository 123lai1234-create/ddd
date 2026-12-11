-- 002_create_analytics.sql
-- 後台統計（/admin）用的兩張事件表。Neon Postgres，schema public。
--
-- 線上實際建表方式：Pages Functions 在第一次使用時以 CREATE TABLE
-- IF NOT EXISTS 自動建立（見 functions/_lib/stats-db.js），因為 VM 直連
-- Neon 會被切斷、無法預先從本機跑 migration。這份 SQL 留檔備案，內容與
-- 程式內建的建表語句一致；也可以由管理者在 Neon Console 手動先跑。
--
-- page_events：頁面瀏覽事件（前端 beacon 打 /api/track 寫入）。
--   user_email 可空（session 過期或未登入的零星瀏覽）；ua_kind 只存
--   desktop/mobile/tablet/bot/unknown 分類，不存原始 UA。
-- login_events：登入事件（/auth/callback 登入成功時寫入一筆）。
--   users.last_login_at 只有最後一次、做不出歷史曲線，所以另開這張表；
--   登入曲線自本功能上線日起算，之前的登入沒有紀錄。

CREATE TABLE IF NOT EXISTS page_events (
  id         BIGSERIAL PRIMARY KEY,
  path       TEXT NOT NULL,
  user_email TEXT,
  ua_kind    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS page_events_created_idx ON page_events (created_at);
CREATE INDEX IF NOT EXISTS page_events_path_idx ON page_events (path);

CREATE TABLE IF NOT EXISTS login_events (
  id         BIGSERIAL PRIMARY KEY,
  user_email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_events_created_idx ON login_events (created_at);
CREATE INDEX IF NOT EXISTS login_events_email_idx ON login_events (user_email);
