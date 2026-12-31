# 鏡像版專屬功能（MIRROR FEATURES）

> 這些功能**只存在於本站鏡像**（`astro/public/games/confinement-escape/`），
> 不在上游 `gagatim/confinement-escape-text`。同步上游會覆蓋檔案，改動必須**手動重套**。
> 新增程式碼都用 `MIRROR FEATURE` 註解標記，同步時先 `grep -rn "MIRROR FEATURE" js/ css/ index.html` 列出全部改動點。

## 2026-12-16 第三季同步：上游改多檔架構（重要）

上游已從單一 `index.html` 拆成 `index.html`（外殼）＋ `css/style.css` ＋ `js/*.js`（26 支）。
鏡像專屬功能改放兩個地方：

1. **`js/mirror.js`（鏡像自有檔案，上游沒有、不會被覆蓋）**：存檔遷移、特別篇章節資料、
   老國王卡、成就、每日任務本體、3D 檢視、設計稿 JS。
   載入順序必須在所有上游 js 之後、`js/boot.js` 之前（`patch-game-html.py` 第 6 步會自動補 script 標籤；
   版本參數 `?v=20261216m1`，改 mirror.js 時要 bump）。
2. **上游檔案裡的小型直改**（皆有 MIRROR FEATURE 註解）：見下方各節。

同步流程（新版）：
1. 從上游 repo 覆蓋 `index.html`、`css/`、`js/`、`images/`、`music/`、`voice/`、`sfx/` 到鏡像資料夾
   （`images/views/`、`images/avatars-v2/` 是鏡像自有，不會被蓋掉；**`videos/` 要收**——54 支共 116MB、
   最大單檔 7.2MB 在 Cloudflare Pages 單檔 25MB 上限內；2026-12-16 使用者指示補齊，commit d0474f5 已上線。
   遊戲程式對缺片本有 fallback，所以缺片不影響玩法，但同步時照收。）
2. 音樂：`music/` 與 `music/boss/` 的 .ogg 全部轉 mp3 後刪 .ogg（本站只出 mp3，iOS 才有聲音）；
   再把 `index.html`、`js/*.js` 裡的 `music/*.ogg` 引用改成 `.mp3`。
3. `python astro/scripts/patch-game-html.py`（補 base href、刪頁尾 BGM 標示與 YouTube 播放器容器、補 mirror.js 標籤）。
   舊的第 2/4/5 步（img lazy、3D viewer、設計稿）錨點在 js 檔裡，對外殼跑會顯示 0 或警告，屬正常——那些功能已改放 mirror.js＋直改。
4. 照下方清單把「直改」重套回上游 js（2026-12-16 的重套腳本留存於工作紀錄，錨點全是 exact string＋計數斷言）。
5. 驗證：`node --check js/*.js` 全過；headless 開頁零 console error；用舊鏡像存檔（chv=8）實測遷移。

## A. 每日任務系統（DAILY QUESTS）

- 本體在 `js/mirror.js`：`DAILYQ_DEFS`、`dailyQ()`、`dailyQuestProgress(id)`、`claimDailyQuest(id)`、
  `claimDailyQuestBonus()`、`dailyQuestPanel()`（每天 3 任務各 🪙150、全完成 💎突破石×2，依 `dateStr()` 重置）。
- 直改掛鉤：
  - `js/ui-core.js` `viewHome()`：`${loginPanel()}` 後加 `${dailyQuestPanel()}`。
  - `js/ui-gacha.js` `doPull()`：`SAVE.pulls+=n;` 後呼叫 `dailyQuestProgress("gacha")`。
  - `js/pvp.js` `startArena()` 的 `onEnd`：`SAVE.stats.arenaWins++;` 後呼叫 `dailyQuestProgress("arena")`。
  - `js/run.js` `endRun()`：函式開頭呼叫 `dailyQuestProgress("run")`（逃出或全滅都算）。
- 存檔欄位 `SAVE.dailyq`：由 mirror.js 包裝的 `migrate()` 補預設值。

## B. 特別篇「最後一頁」（原鏡像第 16 章，CHAPTER 16 → SPECIAL）

- 上游第三季占用主線第 16～30 章（CHAPTERS 21～35，`s3:true`），鏡像原創章節改放 **CHAPTERS 最後一號
  （目前 36，`mirror:true`、`eq:14`）**，在主線遠征清單顯示為「特別篇　最後一頁」，通關主線第 15 章後開放。
- 資料全在 `js/mirror.js`：章節物件（`CHAPTERS.push`）、`FLOORS_LAST`（`mkFloors("M", …)`）、
  `ROOM_NAME`／`ROOM_EV` 的 M 棟對應（魔王房「終章之間」→ helipad；準備房「未寫完的桌子」→ gene；
  魔王房**不能**叫「最後一頁」，那是第 14 章晴劇情 qing2 的鍵）。
- 直改掛鉤：
  - `js/story-views.js` `unlocked()`：開頭加 mirror 分支（`SAVE.prog.cleared>=ABYSS` 才開放）。
  - `js/run.js` `endRun()`：`mir=!!C.mirror` 加入 fat/s3 解構；`firstClear` 加 mir 判斷
    （看 `prog.clears[ch]`）；結算鏈加 mir 分支（首通 +🪙500＋finale，**不動 prog.cleared**）；
    主線分支條件加 `!mir`（漏了會把 cleared 推到 37、被 validSave 判異常清檔）。
  - `js/run.js` 章節卡與 `openDiff()` 標題：mirror 章顯示「特別篇」而非「第 37 章」。
- 通關獎勵角色 `CARDS.oldking`「老國王」在 mirror.js 用 `Object.assign` 加入（SSR、劇情角色、👑 emoji 無立繪；
  技能「守夜人的提燈」；被動「守夜」在 `js/battle.js` 回合開始處直改實作）。
  進招募池條件：通關特別篇——mirror.js 包裝 `gachaPool()`，`prog.clears[MIRROR_CH]>0` 時把 oldking 加進 SSR 池
  （卡片本身 `gachaCh:9999` 擋掉上游以 cleared 判斷的路徑）。
- 成就 `ch16` 在 mirror.js 用 `ACH.push` 加入（v 看 `prog.clears[MIRROR_CH]`，💎突破石×14）。

### 存檔遷移（舊鏡像存檔 → 新編號）

- 舊鏡像編號：15=特別篇、16=深淵、17~21=肥宅物語；舊存檔特徵 `chv>=8`（上游自己的 chv 只到 7）。
- mirror.js 的 `mirrorRemapSave()`：cleared 16→15（封頂）、clears/dclears 鍵 15→36、16→15、17~21→16~20、
  進行中 run/runCk 同步換號、chv 改回 7。
- **時機關鍵**：`SAVE` 在 `js/save.js` 載入當下就 `loadSave()` 了，所以 mirror.js 一載入就先對全域 `SAVE`
  就地跑一次 remap，趕在 `boot.js` 的 `validSave(SAVE)` 之前；同時包裝 `migrate()` 照顧之後匯入的舊存檔代碼。
- 簽章鹽與上游相同（`jbts::禁閉逃殺::v1::7f3a9c`），舊存檔簽章可通過；舊存檔 appv=8 < 新版 12，走 migrate 路徑不觸發 STALE。

## C. 強化保底（ENHANCE PITY）

- 規則：每次強化失敗累積 +5% 成功率加成（`SAVE.enhBonus`，上限 +25%），下次強化計入；
  超頻區（等級 +10 以上）加成減半；成功後歸零。
- 直改位置（`js/ui-gear.js`）：`enhBonusNow(g)`（加在 `openEnhance` 前）、`openEnhance()` 的 rate 計算與
  成功率顯示（加成標示＋規則說明行）、`doEnhance()` 的 rate 計算與結算（save 前）。
- 存檔欄位 `SAVE.enhBonus`：mirror.js 包裝的 `migrate()` 補 0；讀取處一律 `SAVE.enhBonus||0`。

## D. 魔王改名「編輯者」（BOSS RENAME，2026-11-16）

- 「剪輯師」→「編輯者」共 9 處出現（`js/data-cards.js` MONSTERS.editor.name、`js/data-run.js` 第 14 章劇情 6 段、
  `js/run.js` qingLastPage 事件選項、`js/battle.js` hit() 註解）。同步後對這四檔全文替換即可。
- **刻意不改**：房間名「剪輯室」、技能「剪掉」、被動「無情剪輯」、emoji ✂️、怪物代號 `editor`。

## E. 三視圖設計稿＋3D 檢視（DESIGN SHEETS / 3D VIEWER）

- 素材（鏡像自有資料夾，上游沒有）：`images/views/<id>.webp`（51 張）、`images/avatars-v2/<id>.webp`（6 張物件角色）。
- JS 本體在 `js/mirror.js`：`VIEWS`、`openView(id)`、`viewBtn(id)`、`AV2`（6 隻物件角色 id）、
  `GLB3D`、`mvLoad()`、`open3D(id)`（GLB 走 jsDelivr CDN `ddd-models@v6`；model-viewer 與 draco 為本站自帶檔）。
- CSS 在 `css/style.css` 尾端（`.mvwrap` 等，MIRROR FEATURE 標記）。
- 直改掛鉤：
  - `js/ui-team.js` `showCard()`：數值列（💨 那行）後加一列按鈕（🎥 3D 檢視＋📐 設計稿，依 GLB3D／VIEWS 判斷）。
  - `js/ui-team.js` `junkPanel()`：每張白卡的遣散按鈕前加「📐 設計稿」按鈕。
  - `js/data-gear.js` `avatar()`：JUNK 分支路徑改 `images/${AV2.has(id)?"avatars-v2":"avatars"}/…`。
- 獨立頁：`/3d-mascot/`（51 隻一覽；原 `/3d-gallery/` 已於 2026-12-31 併入並轉址）。

## F. YouTube 播放器移除（YOUTUBE REMOVAL）

- 外殼部分由 patch 腳本處理（bgmBox 容器、頁尾 YouTube 標示行、BGM 標示整段）。
- `js/audio.js` 直改：刪 `BGM_ID`、`YT.Player` 注入、`BGM_READY` 分支；
  一般戰鬥配樂改 `"arena"`（Epic Boss Battle）、逃出成功改 `"ach"`（Triumphant），皆為 music/ 既有 CC0 曲。
- 驗證：`grep -rn "youtube\|BGM_ID\|BGM_READY" js/ index.html` 應為 0（說明文字裡的刻意提及除外）。

## 2026-12-17 遊戲修復階段 B（鏡像本地文案修正，同步上游後需重套）
- `js/ui-core.js`：GUIDE ⑥「主線共 12 章」改為佔位字串 `__MAIN_CH__`／`__S3_CH__`，`openGuide` 渲染時以 `ABYSS` 與 `CHAPTERS.filter(c=>c.s3).length` 替換（章數由資料生成）。
- `js/story-views.js`：故事頁「12 章是一條連續的故事」改以 `${ABYSS}` 生成並註明老國王低語收錄前 `${KING_TALK.intro.length}` 章；已聽段數分母 `36` 改為 `KING_TALK.intro.length*3`（含 ratebar）。
- `js/ui-gacha.js`：碎片兌換提示「到『隊伍』頁」改為「到『整備室』的『隊伍』分頁」（與頂欄整備室統一）。
- `js/run.js`：進行中頁首難度標籤在普通／困難時加註「（敵人數值與掉落 ×N）」。
- 以上四檔在 index.html 的 `?v=` 已 bump 為 202612171905。
- 2026-12-17 階段 C：`js/ui-core.js` viewHome 在下一步提示下方加主線 CTA 按鈕（進行中顯示「繼續遠征」、否則「開始第 N 章」直接 openDiff）；故事模式卡片文案改 `${ABYSS}` 生成；`?v=` bump 202612171930。

## 2026-12-19 網站會員登入（MIRROR FEATURE）
- 帳號與雲端存檔改走站台本身：遊戲端向 /api/wenxueyu/{me,save,history,backup} 讀寫（Pages Functions 驗 dt_session、存檔存 Neon wenxueyu_saves 等三表），不再使用外部雲端帳號服務。舊雲端存檔自然淘汰、本機存檔不受影響。meta.js 帳號段與 save.js 雲端備份段為本站替換版，上游同步時勿覆蓋回原版。

## 2026-12-19 首殺榜站台化＋網路對戰移除（MIRROR FEATURE）
- 首殺榜改走 /api/wenxueyu/firstkill（Neon wenxueyu_firstkill），新榜從零開始。
- 雙人對決的網路對戰整段移除（只剩同機對戰與競技場）：pvp.js、boot.js 為本站替換版，ui-core.js 導覽與 docs.js Q&A 已同步。上游同步時勿把網路對戰與外部雲端參照帶回來。
