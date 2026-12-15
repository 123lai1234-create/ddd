-- 2026-12-15 — 禁閉逃殺 Lockdown Survival 真人線上房間 v1
-- ---------------------------------------------------------------------------
-- 用途：線上房間（大廳／準備／房主制開始）與短輪詢同步的資料層。
--   game_rooms         一個房間一行；snapshot 是房主寫入的「公開狀態快照」(JSONB)
--   game_room_players  房間成員；token 是該玩家的房間憑證（只存本人列）
--                      private 是房主寫入的「只給本人看的快照切片」(JSONB)
--   game_room_actions  玩家送出的行動（setup/move/decide/instant/answer-trade）
--                      房主輪詢拉取、套用後標記 consumed
-- 密碼：password_hash 存 SHA-256(room code + ':' + password) 的 hex，不存明文。
-- 端點（api/game/rooms.mjs、api/game/rooms/[code].mjs）內有同內容的
-- CREATE TABLE IF NOT EXISTS lazy ensure（比照 game_scores 慣例），
-- 本檔供人工審閱／手動先行建立。執行前請確認，這支 migration 尚未上線執行。

CREATE TABLE IF NOT EXISTS game_rooms (
  code          VARCHAR(8) PRIMARY KEY,
  host_name     VARCHAR(24) NOT NULL,
  max_players   INTEGER NOT NULL DEFAULT 6,
  player_count  INTEGER NOT NULL DEFAULT 1,
  has_password  BOOLEAN NOT NULL DEFAULT FALSE,
  password_hash VARCHAR(128),
  status        VARCHAR(16) NOT NULL DEFAULT 'lobby',  -- lobby | setup | playing | ended
  snapshot      JSONB,
  version       INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS game_rooms_status_idx ON game_rooms (status, created_at DESC);

CREATE TABLE IF NOT EXISTS game_room_players (
  code       VARCHAR(8) NOT NULL REFERENCES game_rooms(code) ON DELETE CASCADE,
  player_id  VARCHAR(16) NOT NULL,
  name       VARCHAR(24) NOT NULL,
  token      VARCHAR(64) NOT NULL,
  is_host    BOOLEAN NOT NULL DEFAULT FALSE,
  ready      BOOLEAN NOT NULL DEFAULT FALSE,
  private    JSONB,
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (code, player_id)
);
CREATE INDEX IF NOT EXISTS game_room_players_token_idx ON game_room_players (code, token);

CREATE TABLE IF NOT EXISTS game_room_actions (
  id         BIGSERIAL PRIMARY KEY,
  code       VARCHAR(8) NOT NULL REFERENCES game_rooms(code) ON DELETE CASCADE,
  player_id  VARCHAR(16) NOT NULL,
  round      INTEGER NOT NULL DEFAULT 0,
  phase      VARCHAR(16) NOT NULL,  -- setup | move | decide | instant | answer-trade
  payload    JSONB NOT NULL,
  consumed   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS game_room_actions_poll_idx ON game_room_actions (code, consumed, id);

-- 第一段改版（2026-12-15，LBR 重做）：AI 補位計數／AI 旗標／身份顯示模式。
-- 端點的 lazy ensure 會自動補欄位，這裡留底對照。
ALTER TABLE game_rooms ADD COLUMN IF NOT EXISTS ai_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_room_players ADD COLUMN IF NOT EXISTS is_ai BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE game_room_players ADD COLUMN IF NOT EXISTS display_mode VARCHAR(8) NOT NULL DEFAULT 'name';
