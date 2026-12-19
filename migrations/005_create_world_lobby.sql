-- 005_create_world_lobby.sql
-- 世界大廳 v1（SAO 式玩家大廳＋《51隻大冒險》波次守衛挑戰分享碼）。Neon Postgres，schema public。
--
-- 表格：
--   lobby_profiles   一位玩家一列：公開卡片設定（暱稱、哪些欄位公開）＋
--                    最近回報的成績快照（圖鑑數、最佳波次、最佳分數）＋
--                    最後出現時間。大廳玩家列表讀這張表。
--   lobby_codes      玩家發布的挑戰分享碼，一列一組。分享碼本身是離線
--                    編碼（見 share-code.js），server 存字串＋解碼後的
--                    展示欄位（由 server 端自行 decode，不信任 client）。
--   lobby_favorites  收藏關係（誰收藏了哪組碼），(google_sub, code_id)
--                    主鍵防重複；lobby_codes.fav_count 是其計數快取。
--   lobby_activity   大廳動態流水（加入大廳、發布新碼、最佳波次進步、
--                    圖鑑新增），只留展示用，定期可清。
--
-- 身分鍵一律是網站 session 的 Google sub；比照 wenxueyu 003/004 的理由，
-- 不加 FOREIGN KEY 到 users(google_sub)，避免 FK 反過來擋大廳寫入。
--
-- 上線方式（擇一，效果相同）：
--   1. 管理者對正式 DB 執行本檔一次。
--   2. 不執行也可以：functions/_lib/lobby-db.js 的 ensureLobbyTables()
--      會在第一次呼叫時用同內容 lazy 建表。
-- 本檔供人工審閱與手動先行建立；staging 階段尚未對任何正式 DB 執行。

CREATE TABLE IF NOT EXISTS lobby_profiles (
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
);

CREATE TABLE IF NOT EXISTS lobby_codes (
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
);

CREATE INDEX IF NOT EXISTS lobby_codes_recent_idx
  ON lobby_codes (created_at DESC);

CREATE TABLE IF NOT EXISTS lobby_favorites (
  google_sub TEXT NOT NULL,
  code_id    BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (google_sub, code_id)
);

CREATE TABLE IF NOT EXISTS lobby_activity (
  id           BIGSERIAL PRIMARY KEY,
  google_sub   TEXT NOT NULL,
  display_name TEXT,
  kind         TEXT NOT NULL,
  detail       TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lobby_activity_recent_idx
  ON lobby_activity (created_at DESC);
