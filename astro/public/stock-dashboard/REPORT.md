# 台股 AI 儀表板 v1（總覽）— 實作報告

只做第 1 項「總覽」。未 commit、未 push；`xian/`、`xian-godot/`、`dontalk-import/`、`frontend/`、`vercel-build.mjs`、`vercel.json`、`prepare-deploy.ps1` 皆未動。

## 檔案

- `astro/public/stock-dashboard/index.html` — 頁面骨架（所有資源路徑一律絕對路徑，`cleanUrls` 下無尾斜線頁面相對路徑會從根目錄解析）
- `astro/public/stock-dashboard/dashboard.js` — 全部邏輯，plain JS，無框架、無第三方圖表庫（K 線與雷達圖皆手繪 Canvas 2D）
- `astro/public/stock-dashboard/style.css` — 自有深色靛夜主題
- `astro/public/stock-dashboard/REPORT.md` — 本報告

## 版面（參考 FB 截圖版面，自有程式與 CSS 重做）

- 左側欄 8 區段：總覽／主力動能／K線工作台／產業星鏈／基本面／財報估值／新聞情緒／其他；v1 只有總覽可用，其餘灰掉標「開發中」，點了只跳提示不跳頁。
- 頂部：代號輸入（預設 2330，可 `?code=` 帶入）＋分析按鈕、資料來源標示（日K：Render 後端／Neon）。
- KPI 列（9 格）：今日收盤價、漲跌、漲幅、成交量、開/高/低、最新交易日、資料筆數，全部由抓回的 K 線算出。
- 01 主K線圖：K 線（紅漲綠跌）＋後端 MA5/10/20/60＋本機算的布林通道(20,2)＋成交量＋壓力／支撐／成交均價標註線，顯示最近 120 根。
- 02 AI 決策核心：趨勢判斷、短線狀態、價量健康度（只用價格＋成交量）；主力行為／籌碼結構／隔日沖風險需法人與分點資料，一律顯示「資料不足」，不編數字。
- 03 多維度判讀：綜合評分＋六軸雷達（法人／動能／趨勢／籌碼／波動／流動性），法人與籌碼軸缺資料、不計入評分。
- 頁尾免責聲明：「本圖為 AI 技術分析整理，僅供參考，不構成投資建議；日資料非即時報價，請依實際成交與官方資訊為準。投資有風險，請審慎評估並自負盈虧。」

## 資料來源與 API 形狀（實測）

- 個股日K：`https://donttalk-catchall.onrender.com/api/stock/<ticker>?days=260&_=<timestamp>`（Render，`api/[...catchall].mjs` 的 `stockKlines`）。**不用 Vercel 的 `/api/stock/2330`（平台 404）**；個股不 fallback Yahoo；每次加 `?_=${Date.now()}` cache-buster。
- 股票清單（代號驗證／取中文名）：`https://donttalk.vercel.app/api/stocks`（Vercel，200，137 檔，含 2330 台積電）。
- `stockKlines` 回傳（2026-12-02 實測 2330，260 根，2025-11-10～2026-12-02）：
  - `ok/source/code/count`、`candles[]`（`date` 民國、`time` unix 秒、`time_iso`、`open/high/low/close`、`volume` 以**股**計）、`volumes[]`、`ma{ma5,ma10,ma20,ma60,ma240}`（`{time,value}`）、`latest{code,name:null,close,change,changePct,change_pct,date,time_iso,ma5,ma10,ma20,ma60,ma240,aboveAll,isVolMax,market}`、`capital{shares_outstanding,market_cap_億}`、`financial{period,revenue,gross_profit,operating_income,net_income,eps,gross_margin_pct,operating_margin_pct,net_margin_pct}`、`valuation{pe_ratio,price,eps}`。

## 重要驗證發現（影響設計）

1. **回應沒有 `symbol` 欄位，只有 `code`**：驗證條件改為 `d.ok && d.code === ticker && d.count > 0 && d.latest`。未知代號 9999 實測回 `source:"empty"、count:0、latest:null`——**本次部署沒有「靜默回 2330」的行為**，但代號驗證仍保留（另先以 `/api/stocks` 清單擋掉不在清單內的代號）。
2. **`financial`／`valuation` 是 synth 假資料，不可顯示**：2330 回傳 `period 2026-Q2、revenue 1,000,000,000、gross 350,000,000、op 200,000,000、net 150,000,000、eps 5.5、三率恰好 35%/20%/15%、PE 419.09`——整數種子值（程式註解：無 `FINMIND_TOKEN` 時 fallback `synth_v2_60`）。v1 完全不讀這兩個物件；合理價與財報相關欄位顯示「資料不足」。
3. **20 日均量口徑**：不含今日的過去 20 個交易日均量（與後端 `isVolMax` 的 `slice(-21,-1)` 同口徑）。
4. 測試覆寫：`?api=<Render base>&stocksApi=<Vercel base>` 僅供本機 harness 用，預設即正式端點。

## 公式（全部寫死在 dashboard.js，規則如下）

- **KPI**：收盤＝最後一根 close；漲跌＝收盤－前一根收盤；漲幅＝漲跌／前收 ×100%；成交量（張）＝最後一根 volume ÷ 1000（後端 volume 單位是股）；開／高／低＝最後一根 OHLC；最新交易日＝最後一根 `time_iso`；資料筆數＝`count`。
- **01 標註**：壓力區＝近 60 日最高價；支撐區＝近 60 日最低價；成交均價＝20 日 VWAP＝Σ(典型價(H+L+C)/3 × 量)／Σ量；布林通道＝20 日 SMA ± 2σ（由收盤價本機算）；合理價＝估值中位數（本益比／淨值比／殖利率法），v1 無真實財報資料故不顯示。
- **02 趨勢判斷**（收盤 vs MA5/20/60）：多頭排列（收盤>MA5>MA20>MA60）／中性偏多（收盤>MA20 且 MA20>MA60）／偏多反彈（收盤>MA5>MA20 且收盤<MA60）／空頭排列（收盤<MA5<MA20<MA60）／中性偏空（收盤<MA20 且 MA20<MA60）／其餘區間震盪。
- **02 短線狀態**：近 5 日漲跌幅 ≥+3% 強勢上漲、≤-3% 弱勢回檔、|漲跌|<2% 區間震盪、其餘盤整偏多／偏空。
- **02 價量健康度（0–100）**＝0.4×量能分＋0.3×均線分＋0.3×波動分；量能分＝clamp((今日量/20日均量－0.5)×100)；均線分＝clamp(50＋(收盤/MA20－1)×500)；波動分＝clamp(100－ATR%×15)，ATR 為 14 日。≥60 健康、40–59 中性、<40 偏弱。另顯示後端 `aboveAll`／`isVolMax` 徽章。
- **03 各軸（0–100）**：動能＝clamp((RSI(14)－30)/40×100)；趨勢＝多頭排列 90／中性偏多 70／偏多反彈 60／區間震盪 50／中性偏空 30／空頭排列 10；波動＝clamp(100－ATR%×15)；流動性＝min(100, 20日均量(張)/200)；法人、籌碼＝缺資料（不計分）。綜合評分＝有資料軸的平均（四捨五入）；等級 A ≥80、B ≥65、C ≥50、D ≥35、其餘 E。

## 驗證結果（本機、真實 JSON）

- `node --check dashboard.js` 通過。
- 沙箱 Chromium 連不到外站：先用 curl 把 Render `/api/stock/2330` 真實 JSON（2026-12-02，77,239 bytes）與 Vercel `/api/stocks` 抓下來，本機兩個 http.server（頁面 8321、API mirror 8322，補 CORS 標頭）＋自寫 Node CDP harness（`~/workspace/stock-dash-check/harness.mjs`）跑兩輪。
- **1280×800 與 390×844 皆全過，JS 錯誤 0、失敗請求 0、無橫向溢出**（scrollWidth 1265/1280、390/390）。
- 數字與 JSON／獨立 Python 交叉驗算一致（2330，2026-12-02）：收盤 2,305.00、+25.00、+1.10%、量 16,823 張、開 2,340／高 2,350／低 2,295、260 日；壓力 2,590.00、支撐 1,970.00、VWAP 2,180.66；RSI(14) 53.7、5 日 +7.21%、ATR 4.43%；趨勢偏多反彈、短線強勢上漲、健康度 31 分偏弱；雷達動能 59／趨勢 60／波動 34／流動性 100、法人與籌碼缺資料；綜合 63 分 C 級。K 線與雷達 canvas 皆有實際繪製像素。
- 截圖目測（`~/workspace/stock-dash-check/dash-1280.png`、`dash-390.png`）後修了 3 處：圖例由 canvas 內改放 HTML（原與壓力標籤重疊）、靠近頂部的標註改放線下方、最新交易日不換行；修完兩寬度重跑全過。

## 驗過

- 預設 2330 載入、KPI 與 JSON 一致、K 線圖有畫出來、02/03 面板有內容、390px 無橫向溢出、JS 錯誤 0、截圖目測乾淨。

## 未驗過／未做

- 未上線驗證（未推 main）；正式環境 Render 免費層冷啟動可能讓首次載入等數十秒（程式設 60 秒逾時，逾時顯示「後端逾時請重試」，未實測）。
- 法人資料未接：`FINMIND_TOKEN` 是否有設未知；02 的主力行為／籌碼結構／隔日沖風險、03 的法人／籌碼軸都顯示資料不足。
- 代號切換（分析按鈕）未實機點過；查無代號／無 K 線的錯誤路徑只用 curl 驗過（9999 回 empty），未在瀏覽器點過。
- 其餘 7 項未做：主力動能、K線工作台、產業星鏈、基本面、財報估值、新聞情緒、其他。
- 手機真機未驗（只驗 390px 模擬器寬度）。
