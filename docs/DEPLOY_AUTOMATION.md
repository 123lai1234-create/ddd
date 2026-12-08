# 自動部署設定

> 2026-12-08 依實測重寫。舊版寫的是「Railway 後端 + Vercel/Netlify 前端為主」，
> 現況已經完全不同，兩者都會誤導。

## 現況架構

- **後端**：`https://donttalk-api.fly.dev`（fly.io app `donttalk-api`，region `nrt`）
  - 健康檢查是 `/healthz`（**沒有** `/api/healthz`，那是 404）
  - `/openapi.json` 有 70+ 條路由
- **頁面主站**：`https://donttalk.pages.dev`（Cloudflare Pages）
- **Vercel** `https://donttalk.vercel.app` 只負責 `/api/*`、`/chat-service`、`/.well-known/*`
  與有副檔名的檔案，其餘路徑一律 308 轉址到 pages.dev
  （host-scoped redirect，見根 `vercel.json` 的 `redirects`）
- **Render** 仍活著，stock 與 chat 走它：
  - `https://donttalk-catchall.onrender.com`（`/api/healthz`、`/api/stock/2330`）
  - `https://donttalk-chat-bot.onrender.com`（`/chat-service` 的 rewrite 目標）
- ⚠️ **Railway 已完全下線**：`donttalk-api-production.up.railway.app` 與
  `donttalk-production.up.railway.app` **都**回 `404 {"message":"Application not found"}`
  （2026-12-08 實測）。`deploy-backend.yml` 裡的 `deploy-railway` job 已標為 legacy，
  實際上對不到任何服務。

## push 到 main 會觸發哪些 workflow

| Workflow | 觸發條件 | 做什麼 | 現況 |
|---|---|---|---|
| `cloudflare-pages.yml` | push main，`paths: astro/**, frontend/**, vercel-build.mjs` | 部署靜態站到 Cloudflare Pages | ✅ 正常 |
| `fly-deploy.yml` | push main | `flyctl deploy --remote-only` | ❌ 被帳單擋住（403 overdue invoices） |
| `deploy-backend.yml` | push main，`paths: site_api/**, src/**, tests/**, Dockerfile` | lint + test → Fly.io（+ legacy Railway job） | Fly 部分同樣被帳單擋住 |
| `deploy-frontend.yml` | push main，`paths: astro/**, frontend/**, vercel.json, netlify.toml, package.json, scripts/build_static_site.sh` | Vercel prebuilt + Netlify | ⚠️ **兩個步驟都 no-op**，見下 |
| `test.yml` | push main / PR | lint + test | ✅ 正常 |
| `production-readonly-smoke.yml` | push main | 探 pages.dev + vercel.app/api | ⚠️ 10 條探測全 200，但額外斷言會紅，見下 |
| `deploy-platforms.yml` | **只有 `workflow_dispatch`**（不隨 push 觸發） | 手動全平台部署 | 需手動跑 |

### ⚠️ `deploy-frontend.yml` 顯示 success 但其實沒部署

Vercel 與 Netlify 兩個步驟都是 `continue-on-error: true`，而且開頭就自我跳過：

```bash
[ -z "$VERCEL_TOKEN" ] && echo "::warning::VERCEL_TOKEN not set" && exit 0
[ -z "$NETLIFY_AUTH_TOKEN" ] && echo "::warning::NETLIFY_AUTH_TOKEN not set" && exit 0
```

`VERCEL_TOKEN` 與 `NETLIFY_AUTH_TOKEN` 都沒設，所以這兩步 `exit 0`、job 報 success，
**但什麼都沒部署**。線上 `donttalk.vercel.app` 是靠 Vercel 自己的 Git integration
從 main 自動部署的，不是這條 workflow。改 `vercel.json` 會經由 Git integration 生效，
不要看 Actions 的綠燈就以為已上線。

### ⚠️ smoke 會被排程漏發拖紅

`production-readonly-smoke.yml` 在 10 條 HTTP 探測之外還有一條額外斷言：

```bash
jq -e '.enabled == true and .source != "stub"'   # /api/intraday_scan/status
```

`/api/intraday_scan/status` 的 `enabled` 取決於 `fresh_count`（近期報價數）。
`intraday-quotes.yml` 的 cron（`*/15 1-4 * * 1-5` + `0,15,30 5 * * 1-5` UTC）常被
GitHub 排程延遲或漏發，`fresh_count: 0` → `enabled: false` → 整個 job 紅。
這是排程問題，不是掃描程式壞掉。

## 需要的 GitHub Secrets

實際狀態（`gh secret list`，2026-12-08）：

| Secret | 狀態 | 用途 |
|---|---|---|
| `FLY_API_TOKEN` | ✅ 已設 | fly.io 部署 |
| `CLOUDFLARE_API_TOKEN` | ✅ 已設 | Cloudflare Pages |
| `CLOUDFLARE_ACCOUNT_ID` | ✅ 已設 | Cloudflare Pages |
| `DATABASE_URL` | ✅ 已設 | Neon |
| `LINE_CHANNEL_ACCESS_TOKEN` | ✅ 已設 | LINE bot |
| `SYNC_SECRET` | ❌ **未設** | 受保護的 sync endpoints（`/api/*/sync`） |
| `VERCEL_TOKEN` | ❌ 未設 | 缺了只會讓 `deploy-frontend.yml` 的 Vercel 步驟 no-op |
| `NETLIFY_AUTH_TOKEN` | ❌ 未設 | 缺了 Netlify 步驟會 skip（best-effort） |
| `RAILWAY_API_TOKEN` | ❌ 未設 | Railway 已下線，不需要了 |
| `DATABASE_URL_NEON` | ❌ 未設 | Railway 已下線，不需要了 |

### `SYNC_SECRET` 必須跟 fly.dev 上的值一致

`site_api/db.py` 的 `_require_sync_secret()` 只在**伺服器端**沒設 `SYNC_SECRET` 時才放行：

```python
secret = os.getenv("SYNC_SECRET", "").strip()
if not secret:
    return  # 沒設 → 開放
if not provided or provided.strip() != secret:
    raise HTTPException(status_code=401, detail="Missing or invalid X-Sync-Secret header.")
```

fly.dev 端**有**設，所以 GitHub 這邊沒設時，`scheduled-sync.yml` 的四條 curl
會全部 401（2026-12-08 實測）。要用 `fly secrets list` 或 fly dashboard 查出現有值，
再填進 GitHub Actions secret。

另外 `deploy-backend.yml` 會在部署時把 `SYNC_SECRET` 推到 fly
（`[ -n "$SYNC_SECRET" ] && vars="$vars SYNC_SECRET=$SYNC_SECRET"`），
有 `-n` 判斷所以空值不會覆蓋掉 fly 現有的值。

## Repo 內建命名

- 靜態站 / 作品集：`donttalk`
- API 服務：`donttalk-api`
- 前端 runtime 目前以 `donttalk` / `donttalk-api` 為唯一主命名。

## 目前 workflow 綁定的既有平台資源

- Fly.io app: `donttalk-api`（`fly.toml`，region `nrt`）
- Cloudflare Pages project: `donttalk`
- Vercel project: `donttalk`
- Netlify site: `donttalk`（`65af318c-45c6-413e-837b-685a4fc01444`）—— token 未設，實際不部署
- Railway project / service: `donttalk-api` —— 已下線

## 目前可用網址

- Cloudflare Pages（頁面主站）: `https://donttalk.pages.dev`
- Vercel（API + 轉址）: `https://donttalk.vercel.app`
- Fly.io API: `https://donttalk-api.fly.dev`
- Render stock API: `https://donttalk-catchall.onrender.com`
- Render chat: `https://donttalk-chat-bot.onrender.com`
- Netlify: `https://donttalk.netlify.app`（未在維護）
- ~~Railway API~~: 已下線

## 注意

- **驗證頁面要用 `curl.exe -sSL`** —— PowerShell 5.1 的 `Invoke-WebRequest` 不跟隨 308，
  而 `donttalk.vercel.app` 的頁面路徑全部 308 到 pages.dev，會被當成錯誤回報。
  這是常見的「網站明明正常卻驗收失敗」誤判來源。
- Cloudflare Pages 這條 CI 是用 Wrangler 做 direct upload，不是走 Cloudflare 的 Git integration。
  如果 `donttalk` 這個 Pages 專案是用 GitHub repo 直接連進 Cloudflare 建立的，
  Actions 內的 `wrangler pages deploy` 會失敗；請改成 Direct Upload 專案，
  或移除該專案的 Git 連動後再用 CI 上傳。
- Cloudflare API token 至少要有 `Account / Cloudflare Pages / Edit` 權限。
- `render.yaml`、`fly.toml`、`wrangler.toml` 已對齊為 `donttalk` / `donttalk-api` 命名。

## 平台權限提示

### Fly.io

- `flyctl deploy` 目前回
  `status 403: Your account has overdue invoices. Please update your payment information`
  （2026-12-08）。現有 fly.dev 服務仍活著但**無法部署新版**，
  要先處理 https://fly.io/dashboard/jt-lai/billing

### Netlify

- `NETLIFY_AUTH_TOKEN` 必須來自擁有 `donttalk` 站台的 Netlify 使用者或 team。
- 若 GitHub Actions log 出現 `JSONHTTPError: Forbidden`，通常代表 token 不屬於該站台所在的帳號或 team，或該 token 無法建立 production deploy。
- 目前目標 site id 是 `65af318c-45c6-413e-837b-685a4fc01444`；更新 token 後，請先確認它對這個 site id 有部署權限。

### Cloudflare Pages

- `CLOUDFLARE_API_TOKEN` 至少需要 `Account / Cloudflare Pages / Edit` 權限，而且要作用在 account `3c09721dfbc2ab9071ccd45f257813af`。
- 若 Wrangler log 出現 `Authentication error [code: 10000]`，優先檢查 token 是否綁到正確 account，以及是否缺少 Pages 編輯權限。
- 建議額外給 `User / User Details / Read`，避免 Wrangler 無法識別 token 身分時只回模糊錯誤。
- 目前 workflow 是用 `wrangler pages deploy` 做 direct upload，所以 `donttalk` 這個 Pages project 也必須接受 direct upload 流程。
