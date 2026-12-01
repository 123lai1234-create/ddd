# 搬家：靜態站 → Cloudflare Pages，API 留 Vercel

> 狀態：分支 `cloudflare-pages`，本機作業，未合併 main、未部署。
> 本文件是切換手冊；完整驗證紀錄在 `~/workspace/research/firebase-migration/REPORT.md`。
>
> **前情**：2026-12-01 原本要搬 Firebase Hosting（專案 donttalk-9ea05 已建），
> 但 Firebase 免費方案每天只有 360MB 流量，太少，改走 Cloudflare Pages。
> Firebase 專案 donttalk-9ea05 **已廢棄**：建了、沒用過、沒綁卡、沒部署過，
> 放著不用即可（有空再刪，不影響任何東西）。Firebase 的完整版遷移紀錄
> 留在 git 歷史（`firebase-migration` 分支，commit 0445d60），本分支不含
> firebase.json、.firebaserc、firebase-deploy.yml、functions/。

## 決策（定案）

| 項目 | 去向 |
| --- | --- |
| 靜態站（222 頁，astro/dist） | **Cloudflare Pages 免費方案**（流量無限、不用綁卡；每月 500 次部署、單站 2 萬檔、單檔 25MB；本站 1,166 檔、最大單檔 3.6MB，全在額度內） |
| API（廚房、排行榜、healthz、遊戲） | **永久留在 Vercel**（`https://donttalk.vercel.app`） |
| 聊天機器人 | Render（`donttalk-chat-bot`），不動程式，只加 CORS allowlist |
| Vercel | **永遠不刪**——它是 API 後端，不是舊站。舊的「搬完刪 Vercel」決定已作廢 |
| Neon、Fly、jsDelivr | 不動 |

## 本分支改了什麼（vs main 62d25da）

**前端 API 指回 Vercel（6 處）**——靜態站搬走後 `/api/*` 同源呼叫會 404，
改成絕對網址後，在 Vercel 同源、在 Pages 跨來源，同一份程式兩邊都通：

| 檔案 | 改動 |
| --- | --- |
| `astro/src/components/Chatbot.astro` | `/chat-service` → `https://donttalk.vercel.app/chat-service` |
| `astro/src/pages/facility-survival.astro` | `fetch('/api/games/'+path)` → Vercel 絕對網址 |
| `astro/src/pages/facility-world.astro` | `/api/games/world` → Vercel 絕對網址 |
| `astro/src/pages/facility-review.astro` | `/api/games/records` → Vercel 絕對網址 |
| `astro/public/games/kitchen/game.js` | `var API = '/api/games/kitchen'` → Vercel 絕對網址 |
| `frontend/games/lockdown-survival/js/cloud.js`（canonical；已跑 `sync_frontend.mjs` 同步到 `astro/public/games/lockdown-survival/js/cloud.js`） | `/api/game/score`、`/api/game/leaderboard` → Vercel 絕對網址 |

不動的（本來就走絕對網址或已有探測機制）：stock-app 19 頁（`_RENDER` 包裝）、
`app-config.js`／`index-live.js`（resolveApiBase 絕對候選網址＋探測；見下）、
`ai-demo.astro`（寫死 Fly）、confinement-escape 鏡像（無 `/api/` 呼叫）。
**`stock.astro` 不動——它的 healthz 探測是死碼**：`astro/public/stock/index.html`
是靜態檔，Astro 建完頁後拷 public 會蓋掉 `stock.astro` 的輸出（線上 `/stock`
同樣沒有 healthz，可 curl 驗證）；該頁實際走 `_RENDER` 包裝 → Render，不動。

**Vercel 端 CORS（4 檔）**——瀏覽器從 Pages 跨來源呼叫 Vercel API 時需要
`Access-Control-Allow-Origin`，否則 preflight／讀取都會被擋：

| 檔案 | 做法 |
| --- | --- |
| `api/[...catchall].mjs` | OPTIONS 提早 204；全部回傳包 `withCors` |
| `api/game/[...all].mjs` | 同上 |
| `facility2-server/vercel.mjs` | OPTIONS 提早 204；Node 分支提早寫標頭；Web 回傳包 `withCors` |
| `kitchen-server/vercel.mjs` | 同上 |

只允許 `https://donttalk.pages.dev`（見下「專案名稱假設」）；允許方法
GET／POST／OPTIONS、標頭 Content-Type／Authorization／X-Sync-Secret、
Max-Age 600；不設 Allow-Credentials。同源呼叫（Vercel 上）不受影響——
沒 Origin 或 Origin 不符就不加標頭。Google OAuth redirectUri 仍寫死
vercel.app（callback 走 Vercel），不用改。

**Cloudflare Pages 設定（3 檔）**：

| 檔案 | 內容 |
| --- | --- |
| `astro/public/_redirects` | vercel.json 的 21 條轉址 1:1 移植（放 `astro/public/`，Astro 會原樣拷到 dist 根目錄） |
| `astro/public/_headers` | vercel.json 的 4 組快取規則 1:1 移植（confinement-escape 媒體副檔名因 Pages 不支援 regex，拆成 10 條規則，語義相同） |
| `.github/workflows/cloudflare-pages.yml` | push main 時 build＋`wrangler pages deploy`（`CLOUDFLARE_API_TOKEN`＋`CLOUDFLARE_ACCOUNT_ID` secrets；不用綁卡） |

### 專案名稱假設（重要）

本分支假設 Pages 專案名稱是 **`donttalk`**，網址就是
**`https://donttalk.pages.dev`**。CORS 允許的 origin（上面 4 檔的
`CORS_ALLOWED_ORIGIN` 常數）、workflow 的預設 project name、Render 聊天
allowlist，寫的都是這個網址。**建專案時若取了別的名字**，三處要同步改：
(1) 4 檔的 `CORS_ALLOWED_ORIGIN`、(2) GitHub repo variable
`CLOUDFLARE_PROJECT_NAME`（workflow 會用它；不設就預設 `donttalk`）、
(3) Render 聊天服務的 allowlist。

## 使用者要做的事（依序）

1. **辦免費 Cloudflare 帳號**：dash.cloudflare.com/sign-up，不用綁卡。
2. **建 Pages 專案（名稱 `donttalk`）**：Dashboard → Workers & Pages →
   Create → Pages → **Upload assets** → 專案名稱填 `donttalk` → 隨便傳一個
   小檔 → Create。**不要在這裡接 GitHub**——部署只走下面的 GitHub Actions；
   接了 Git 的話每次 push 會部署兩次（Cloudflare 自動部署＋Actions）。
3. **建 API token**：Dashboard 右上頭像 → My Profile → API Tokens →
   Create Token → Create Custom Token，權限：
   - Account / Cloudflare Pages / Edit
   - Account / Account Settings / Read
   拷貝 token（只顯示一次）。
4. **拿 Account ID**：Dashboard 右側欄（Workers & Pages 頁面也有）→ 拷貝。
5. **存進 GitHub secrets**：repo 123lai1234-create/ddd → Settings →
   Secrets and variables → Actions → New repository secret：
   - `CLOUDFLARE_API_TOKEN`＝步驟 3 的 token
   - `CLOUDFLARE_ACCOUNT_ID`＝步驟 4 的 Account ID
   專案名稱不是 `donttalk` 才需要再加 repo variable `CLOUDFLARE_PROJECT_NAME`。
6. **聊天機器人 Render allowlist（切換前做，否則聊天先壞）**：
   Render 上 `donttalk-chat-bot` 的 `ALLOWED_ORIGINS` 加上
   `https://donttalk.pages.dev`（Render Dashboard → 服務 → Environment 加
   環境變數，或改 `config.py` 預設值），然後重部署 Render。
   沒做這步的話，Pages 上的聊天在 preflight 就失敗（已驗：未列入的 origin
   → OPTIONS 400 `Disallowed CORS origin`）。
7. **合併本分支到 main**：合併後 Actions 自動部署 Pages；同一筆 push 也會
   觸發 Vercel 自動部署（CORS 上線）。合併前若 main 又移了，照家規先
   `git ls-remote origin main` 拿最新 HEAD 再 rebase／cherry-pick，不要從
   本機 main 直接推。

## 切換檢查清單（合併後，在 https://donttalk.pages.dev 上驗）

等 Vercel 部署約 3–5 分鐘、Pages 部署約 1–2 分鐘再驗。

- [ ] `https://donttalk.pages.dev/` 200；`/about`、`/3d-gallery`、`/games`
      跟隨轉址後 200（Pages 會先 308 到帶尾斜線的網址，屬正常行為）
- [ ] 轉址：`/stock` → `/stock-app`（301）；`/about_me` → `/about`（301）；
      `/index.html` → `/`（301）；`/demo_notebook.ipynb` → jsDelivr（301）
- [ ] 快取標頭：`/_astro/` 下的檔有 `Cache-Control: public, max-age=31536000, immutable`；
      `/stock/*` 有 `no-store`；`/games/confinement-escape/` 下的 `.webp` 有 immutable
- [ ] API（從 Pages 跨來源）：`/api/healthz`（經 Vercel）200 且帶
      `Access-Control-Allow-Origin: https://donttalk.pages.dev`；
      排行榜 GET、廚房開房／加入／輪詢、facility world／records 正常
- [ ] 聊天：在 Pages 上開右下聊天機器人，問一句話，串流回覆正常
      （需先完成步驟 6 的 Render allowlist）
- [ ] Google 登入：facility 帳號登入流程正常（callback 仍走 vercel.app，不用改）
- [ ] 股票頁：`/stock` 301 到 `/stock-app` 後正常載入，API 仍走 Render
     （`_RENDER` 包裝，不動；`stock.astro` 的探測是死碼，見上）
- [ ] 舊站 `https://donttalk.vercel.app` 仍正常（它是 API 後端，本來就不刪）

## 行為差異（已知，接受）

- **尾斜線方向反過來**：Vercel 的 `trailingSlash: false` 把 `/about/` 308 轉
  `/about`；Cloudflare Pages 反向操作——`/about` 308 轉 `/about/`（目錄頁一律
  帶尾斜線），且 `/x.html` 308 轉 `/x`（去副檔名）。站內連結本來就寫無尾斜線，
  所以每次點連結會多一次 308，但最終都 200 正常顯示；`/stock` 會走
  `/stock` → 301 `/stock-app` → 308 `/stock-app/` 兩跳。功能相同，SEO 上
  canonical（目前仍指 vercel.app 無尾斜線）與實際 served URL（帶尾斜線）
  不一致，是已知小差異。
- **canonical／sitemap 仍指 vercel.app**：`astro.config.mjs` 的 `site` 還是
  `https://donttalk.vercel.app`，所以 sitemap 與 canonical 目前仍以 Vercel 為準。
  切換完成、確定新網域後，再把 `site` 改成最終網域（自訂網域或 pages.dev），
  另開一筆改動。
- **API 探測會多一次 404**：`app-config.js`／`index-live.js` 的 resolveApiBase
  會先探當前 origin（Pages 上是 `https://donttalk.pages.dev/api/healthz` →
  404），再探 Fly（`/healthz` 回 200 但 JSON 沒有 `status: 'ok'`，跳過），
  最後探 Vercel（`/api/healthz` 回 `status: 'ok'`，CORS 已加）才定案。
  只是一次無害的失敗探測，不用改程式。
- **Vercel API 曾經不穩的舊紀錄**：`AGENTS.md` 記著 2026-11-02 Vercel api/
  逾時、真正後端是 Fly。2026-12-01 實測 Vercel `/api/healthz` 有回應，
  但合併後仍要照檢查清單逐條驗 Vercel 的 `/api/healthz`、`/api/games/*`、
  `/api/game/*`——CORS 上線不代表舊的逾時問題不存在。

## 還原

Vercel 完全沒動過：停用 `.github/workflows/cloudflare-pages.yml`（或刪掉
workflow 檔）就停止部署 Pages；Pages 專案可以留著或刪掉。Vercel 站與 API
全程不受影響。

## 本機驗證（2026-12-01，見 REPORT.md Cloudflare 段）

- `npm run build` 過（222 頁）；dist 根目錄有 `_redirects`、`_headers`
- wrangler pages dev 實測轉址／標頭行為
- 本機跑 Vercel api 程式驗 CORS 標頭（curl Origin／OPTIONS）＋瀏覽器跨來源實測
- 未驗：真正的 `donttalk.pages.dev`（專案還沒建）；Render allowlist 改動
  （要使用者在 Render 上操作）
