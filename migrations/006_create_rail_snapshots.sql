-- 006_create_rail_snapshots.sql
-- 鐵道／捷運／公車資料的 DB 先行快照表（2026-12-21 架構改版）。Neon Postgres，schema public。
--
-- 背景：使用者下令所有 API 資料先進後端資料庫、前端再從資料庫取，
-- 不要前端每次即時轉打上游。TDX 免費額度很緊（實測連打就 429），
-- 舊做法（Pages Function 每次請求轉打 TDX＋邊緣快取）在 429 窗口期會
-- 直接讓首頁地圖缺線、缺班次。改成快照表後，上游同步與前端讀取脫鉤：
-- 同步失敗只會讓資料舊一點，不會讓畫面缺東西。
--
-- 表格：
--   rail_snapshots  一列一份資料集（key 見 functions/_lib/rail-db.js 與
--                   functions/api/rail/[[path]].js 的 SNAPSHOT_TTL）：
--                     tra:network / tra:timetable / tra:liveboard /
--                     metro:network / metro:board / metro:firstlast /
--                     bus:positions
--                   payload 是組好的回應內容（JSONB），updated_at 是上次
--                   成功同步時間；last_try_at＋fail_count 做同步節流與
--                   失敗退避（20s→40s→…→300s），last_error 留最近錯誤供查。
--                   同步採 stale-while-revalidate：過期先供舊資料、
--                   背景刷新寫回（見 rail-db.js 的 getRailSnapshot）。
--
-- 上線方式（擇一，效果相同）：
--   1. 管理者對正式 DB 執行本檔一次。
--   2. 不執行也可以：functions/_lib/rail-db.js 的 ensureRailTables()
--      會在第一次呼叫時用同內容 lazy 建表。
-- 本檔供人工審閱與手動先行建立。

CREATE TABLE IF NOT EXISTS rail_snapshots (
  key         TEXT PRIMARY KEY,
  payload     JSONB,
  updated_at  TIMESTAMPTZ,
  last_try_at TIMESTAMPTZ,
  fail_count  INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT
);
