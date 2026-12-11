-- 001_create_users.sql
-- 全站會員登入（Google OAuth）用的 users 表。Neon Postgres，schema public。
--
-- 用法：上線前由管理者對正式 DB 執行一次（Neon Console SQL Editor 或 psql）。
-- /auth/callback 會在每次登入時 best-effort upsert 一列；表不存在時登入仍可
-- 完成（只寫 session cookie），只是沒有會員紀錄，所以請先跑這份 migration。
--
-- google_sub 是 Google 的穩定使用者 id（id_token 的 sub），當唯一鍵。

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  google_sub    TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL,
  name          TEXT,
  picture       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_email_idx ON users (email);
