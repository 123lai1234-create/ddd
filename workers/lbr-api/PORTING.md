# 引擎移植紀錄（階段一）

## 搬了什麼

`src/vendor/` 四支是本站前端邏輯的原樣複本（來源
`frontend/games/lockdown-survival/js/`）：

| vendor 檔 | 來源 | 內容 |
|---|---|---|
| `data.js` | 同名 | 房間/物品/職業/規則靜態資料（LS.*） |
| `engine.js` | 同名 | 純邏輯引擎 `LS.engine`（回合結算、判定、道具、結局） |
| `bots.js` | 同名 | 機器人 AI `LS.bots`（playTurn / decideItemUses / wantsTrade） |
| `online-game.js` | 同名 | `LS.onlineCore`（建局、三段分配、快照/private 產生、宣讀文字）。瀏覽器半段（LS.onlineGame）在 Worker 裡因無 `document` 自動跳過，只用 onlineCore |

載入方式：`src/engine-host.js` 依原站 script 順序 import 四支
（IIFE 掛 `globalThis.LS`），再把 `LS / E / C / B / D` 具名匯出。

## 與來源的差異（只有兩處）

1. 每支 vendor 檔頭加了來源註解。
2. **`engine.js` 的 `mulberry32` 修補**：原版把 rng 內部狀態放在
   closure 變數 `a`，無法序列化。修補版把狀態掛在函式物件 `f.a`，
   產生的數列逐位元相同（已用 Node 實測：序列化→還原後下一個亂數
   與原物件完全一致）。這讓 DO 能把引擎 state 存進 storage、
   被喚醒後原地接續，不會因 DO 休眠/驅逐而讓亂數序列重來。

## 序列化策略（engine-host.js）

引擎 state 只有兩個函式欄位：`state.rng`（抽出 `rng.a` 另存）與
`state.tradeJudge`（`buildOnlineGame` 設的閉包，還原時以相同語意
重建：bot 目標走 `bots.wantsTrade`、真人目標回 null 掛起）。
其餘全是純資料，JSON 直存。state JSON 可能超過 DO storage 單值
上限，`RoomDO` 以 100KB 切塊存（`game:0..n`）。

## 編排對照（舊 Host → RoomDO）

舊架構房主瀏覽器 `online-game.js` 的 `Host` 物件逐項對應：

| 舊 Host | RoomDO |
|---|---|
| `Host.start()`（落地戰） | `buildGame()`（buildOnlineGame 後進 landing） |
| `setTimeout(LANDING_MS)` | DO alarm（`timings.landingMs`） |
| `pollActions()`（2 秒輪詢拉 action） | WS `webSocketMessage` 直接收 |
| `publish()`（寫快照到 Vercel DB） | `broadcast()`（WS 廣播公開快照＋逐座位 private） |
| `checkDeadline()`（房主分頁計時） | DO alarm（`syncAlarm()`/`alarm()`） |
| `advanceMove/advanceDecide/beginItems/processItemTurn/submitItemTurn/passItemTurn/finishSequentialItems/advanceItems/completeResolution/nextRound` | 同名方法，邏輯逐步照抄（含投毒票沿用、託管 flagAuto/unflagAuto、順位制道具） |
| `online.js hostSetupTick()`（開局三段） | `beginSetup()/setupTick()/setupTimeout()` |

行為差異（有意為之）：

- 舊制房主離線＝全房凍結；新制 DO 是權威，房主斷線不影響推進，
  房主本人走 resume 回座（直接解掉舊制最痛的房主重連問題）。
- 舊制 AI 座位由房主端 bots 驅動；新制由 DO 內 bots 驅動（同一支
  `bots.js`）。
- 座位身分：舊制 playerId/token 由 Vercel API 發；新制 seatId/
  resumeToken 由 RoomDO 發（token 只存 SHA-256 雜湊，與舊制密碼
  雜湊同一支 vendor `sha256Hex`，密碼雜湊格式 `sha256(code:pw)`
  與舊 api 完全相同）。

## 未搬/未做（留給後面階段）

- 前端（階段二/三）：大廳改打本 Worker、WS 渲染、`/auth/ws-token`。
- 觀戰視角收緊（階段四）：目前觀戰拿公開快照（含位置——與舊制
  觀戰相同）；階段四要改成觀戰專用 view（不給即時位置）。
- 成績榜：舊 `api/game` 的 score/leaderboard 不在本階段範圍，照舊。
- `LS.onlineGame`（瀏覽器渲染層）不搬：那是前端的事，留在 frontend/。
