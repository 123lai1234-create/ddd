# song-guess-api — 《不說猜歌王》好友對戰後端

Worker + Durable Object（照 `workers/lbr-api` 模式），給站上
`astro/public/games/song-guess/` 的好友對戰用。免登入：暱稱＋playerId 識別。

## 端點

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| GET | `/online` | 版本檢查 |
| POST | `/api/rooms` | 建房 `{name, mode:"online"\|"host", count:5\|10, hostPlays}` → `{code, playerId}` |
| POST | `/api/rooms/{code}/join` | 加入 `{name}` → `{playerId, room}` |
| GET | `/api/rooms/{code}` | 房間公開狀態 |
| WS | `/api/rooms/{code}/ws?pid=` | 房間連線（訊息協定見 `src/room.js` 檔頭與前端 `battle.js`） |

計分在 DO 內權威計算：速度分 500–1000（20 秒窗）、最快答對 +200、
最後一題 ×2；房間存活 3 小時自動清除。

## 部署（待辦，尚未部署）

1. GitHub Actions：`.github/workflows/deploy-song-guess-worker.yml`
   已備好，push 到 main 且 `workers/song-guess-api/**` 有變動時自動部署，
   也可手動 `workflow_dispatch`。共用既有 secrets
   `CLOUDFLARE_API_TOKEN`（需含 Workers Scripts / Edit 權限，同 LBR 那把）
   與 `CLOUDFLARE_ACCOUNT_ID`。
2. 部署後驗證：`GET https://song-guess-api.jtlai0921.workers.dev/online`
   回 `{ok:true,...}`，再用兩支手機（或兩個瀏覽器分頁）實測建房→加入→
   開始→作答→頒獎台全流程。
3. 本機開發：`npm i && npx wrangler dev`（前端把 `BATTLE_API/BATTLE_WS`
   暫指 `localhost:8787` 即可，CORS 白名單已含 8787/8899）。
