# lbr-api — Lockdown Survival 線上後端（Worker + Durable Object）

階段一（2026-12-17）：把連線架構從「房主瀏覽器跑引擎＋Vercel 輪詢」
換成與 LBR 線上版同形的伺服器權威架構。本階段**只做後端**：前端不動，
現行輪詢版照常服務，階段三才切換。

## 架構

- **Worker**（`src/index.js`）：路由、CORS、身分前驗。無狀態。
- **RoomDO**（`src/room.js`）：每間房一個 Durable Object（SQLite 儲存），
  是房間狀態的**唯一權威**：座位、開局三段、引擎 state、階段計時
  （DO alarm）都在這裡。WebSocket 用 hibernation API，斷線座位保留，
  resume token 回座。
- **LobbyDO**（`src/lobby.js`）：全域單一 instance，只存房間列表摘要
  （RoomDO 狀態變動時直呼更新），供 `GET /api/rooms`。
- **引擎**（`src/vendor/`）：本站自己的 `data/engine/bots/online-game`
  四支邏輯檔原樣搬入（見 `PORTING.md`），DO 只做編排——角色等同舊
  架構 `online-game.js` 裡的 Host 物件，但計時器換成 DO alarm、
  發布快照換成 WS 廣播。

## REST

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/online?v=` | 版本檢查：`{ ok, version, authMode }`，前端比對 version 判斷刷新 |
| GET | `/api/rooms` | 房間列表：房名、房號、人數（真人/AI 分開）、座位數、階段、是否有密碼、觀戰人數 |
| POST | `/api/rooms` | 建房 `{ name?, maxPlayers(2–12，預設 12), password?, timings? }` → `{ code(6 碼大寫英數), seatId, resumeToken, wsPath }` |
| GET | `/api/rooms/{code}` | 單房公開狀態 + 公開快照 |

CORS 只允許 `https://donttalk.pages.dev` 與本機開發來源
（localhost:8787 / 127.0.0.1:8899 等，見 `src/index.js`）。

`timings` 是測試用覆寫（各階段毫秒數，夾在 1 秒–1 小時）：正式前端不送，
吃 `src/room.js` 的 `DEFAULT_TIMINGS`（與範本實測節奏相同：自由階段
10 分、行動 3 分、道具順位每人 3 分、結算全程 3 分、落地戰 15 秒）。

## WebSocket

`WS /api/rooms/{code}/ws?mode=join|resume|watch&t=<身分JWT>&pw=<房間密碼>`

- **join**：大廳階段入座（密碼房驗 `pw`）。已開局時同身分 join = 回座，
  新身分拒絕。回 `welcome { seatId, resumeToken }`（token 只發這一次，
  之後只存雜湊）。
- **resume**：`&seat=<seatId>&rt=<resumeToken>`。斷線/重整回原座，
  立刻補最新完整快照 + 本人 private。舊連線會被新連線取代（close 4000）。
- **watch**：觀戰，不佔座位，只收公開快照（`private: null`）。
  密碼房觀戰也要 `pw`。⚠️ 階段四才收緊觀戰視角（不給即時位置）；
  階段一的觀戰快照與玩家公開快照相同（本來就公開的資訊）。

伺服器訊息：

- `{ type:"welcome", role, seatId?, code, resumed? }`
- `{ type:"room", version, snapshot, private }` — 每次狀態變動廣播；
  前端**只從快照渲染**，不自己推算。snapshot 形狀與舊架構
  `onlineCore.buildSnapshot` 相同（外加 code/status/roomName），
  大廳/開局階段則是 `kind:"room"` 的房間快照（座位表＋setup 進度＋
  assignment 分配報告）。
- `{ type:"pong" }`（回心跳）、`{ type:"error", error }`、
  `{ type:"kicked", reason }`、`{ type:"dissolved", reason }`。

客戶端訊息（`k` 欄位；與現行前端動作詞彙對齊，括號是 LBR 形狀對照）：

| k | 說明 |
|---|---|
| `ping` | 心跳（前端每 15 秒；階段三前端實作） |
| `ready` `{ready}` | 大廳準備切換 |
| `start` | 房主開始（≥2 座即進入開局三段） |
| `add_ai` / `remove_ai` `{seatId}` | 房主補/移除 AI 座位（AI 由伺服器 bots 驅動） |
| `kick` `{seatId, reason?}` | 房主踢人：大廳直接移除；進行中座位轉 AI 接管，被踢者收到 `kicked`＋原因、憑證失效 |
| `leave` | 大廳/開局：退座（房主＝解散）；進行中：座位保留＋改託管 |
| `close` | 房主解散房間 |
| `career` `{wishes:[3 個職業 id]}` | 開局三段・志願（伺服器驗證、只收一次） |
| `genes` / `room_pick` `{genes:{might,weight,speed}, spawn}` | 開局三段・基因（合計 10、速度 ≥1）＋出生房（白名單） |
| `move`（≒ g_plan）`{round, path, skillUse?, gasVote?}` | 自由階段：移動路徑＋技能宣告＋投毒票 |
| `decide`（≒ g_done）`{round, gasVote?, rocketTarget?, trade?, skillUse?, ...}` | 行動階段決定（投毒票未改時沿用 move 那票） |
| `items` `{itemUses:[...]}` | 道具階段：順位制輪到本人時送；同時制整包送 |
| `answer_trade` `{index, accept}` | 回覆交易請求 |
| `autopilot` `{on}` | 託管開關（伺服器 bots 代打；手動送 move/decide 自動取消） |
| `items_mode` `{mode:"sequential"\|"simultaneous"}` | 房主切換道具階段制（進行中切換下一回合生效） |
| `force` | 房主強制推進當前階段（除錯/卡房用） |

階段推進規則（伺服器持有）：全員送出（託管計入）→ 立即推進；
否則 `deadline` 到點由 DO alarm 推進，未送出者吃引擎預設行動。
階段序：`landing(15s) → [ move → decide → 判定 → itemphase → 結算 ]×6 回合 → ended`，
與舊 Host 編排逐步對應（見 `src/room.js` 各 advance* 函式）。

## 身分橋接（Google 登入保留）

全站 gate 是 Pages Functions 用 `SESSION_SECRET` 簽的 HS256 JWT
cookie（`functions/_lib/session.js`）。跨站 WS 帶不了那顆 cookie，
所以橋接設計（**階段二實作 Pages 那半**）：

1. Pages 新增 `/auth/ws-token`：驗 `dt_session` → 用共享密鑰
   `WS_AUTH_SECRET` 簽 5 分鐘短效 JWT `{ sub, name, picture, exp }`。
2. 前端拿 token 連 WS（`?t=`），Worker 在 `src/auth.js` 用同一套
   HS256 驗章（已完整實作：簽章 + exp + sub 都驗）。

階段一狀態：Worker 端驗證已就緒；`WS_AUTH_SECRET` **尚未設定**，
Worker 因此跑 **dev-open** 模式（連線可用 `?devSub=&devName=` 明示
身分、建房可用 body `devSub`），`/online` 會回 `authMode:"dev-open"`
自我揭露。**正式給玩家前必須**：① Pages 端做 `/auth/ws-token`；
② `wrangler secret put WS_AUTH_SECRET` 設同把密鑰。dev-open 下任何人
知道房號+resume token 才能回座（token 仍是真憑證），但 join 身分可
任意冒名——所以 dev-open 只供驗收。

## 部署

GitHub Actions `.github/workflows/deploy-lbr-worker.yml`：
push main 且 `workers/lbr-api/**` 變動時，用 `cloudflare/wrangler-action`
部署到 workers.dev。共用 repo 的 `CLOUDFLARE_API_TOKEN` /
`CLOUDFLARE_ACCOUNT_ID` secrets——⚠️ 現有 token 是 Pages 權限
（Pages Edit），Workers 部署需要 **Workers Scripts / Edit**（DO 隨之），
不足時 workflow 會在 deploy 步驟 403 失敗，補權限後重跑即可。

本機開發：`npm install && npx wrangler dev`（miniflare，DO SQLite +
WS hibernation 都支援），驗收腳本在 `~/workspace/lockdown-ws/stage1/`
（test-ws.mjs 雙客戶端全流程、test-full-game.mjs 整局跑完）。
