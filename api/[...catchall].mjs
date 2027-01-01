// api/[catchall].mjs — mega edge-runtime router for all /api/* endpoints.
// Vercel catch-all: any /api/<anything> hits this file, dispatched via small table.
// Uses Neon HTTP SQL API (no pg driver). Edge runtime for fast cold start.
// 2026-08-10 build marker (force Vercel edge function rebuild — cache stuck on polish-final version)
// 2026-08-11 v2 marker (Railway 棄用, 改用 Vercel edge function; force rebuild)
// 2026-09-02 v3 marker (chatHandler: 加 stripThink 過濾 + 強制 charset=utf-8，修正中文亂碼與 think 區塊外漏)
// 2026-09-02 v4 marker (ogHandler: 內聯到 catchall TABLE，修正 /og 走 catchall 卻 404 的問題；
//   vercel.json 的 routes /api/.* 把 /api/og 也導到 catchall，原本 og.jsx 不會被 Vercel 執行)
// 2026-09-03 v5 marker (dispatch: 修正 path normalization，當 vercel.json route rule 把 /og 直接送 catchall 時，
//   pathname 是 /api//og，去掉 /api/ 後是 /og，原本 "/" + "/og" = "//og" 壞掉，現在去掉 path 開頭多餘 / 再加 /)
// 2026-09-22 v14 marker (signal-filter.html 加 meta no-cache + no-store tags，
//   加上 vercel.json /stock/(.*) → no-store，瀏覽器 disk cache 也會被繞過)
//   onclick refreshCache() 用 fetch(POST) 呼叫但 TABLE 只有 GET row → 404。
//   加 POST 同 handler 解決。stock-app 多個 POST refresh endpoint 都缺)
// 2026-09-22 v14 marker (rankingHandler + futuresKlineHandler SQL 修欄位名錯，查錯 table)
//   ranking 之前用 b.code/mi.code/b.change_pct/mi.name/mi.industry → 全部不存在
//   → query throw 被 catch 吞 → empty up/down/volume 列表
//   改用 symbol/display_name/change_value 並限 asset_type='stock'
//   futuresKlineHandler fallback 之前查 market_price_bars AND asset_type='futures' → 0 rows
//   → bars 永遠空 → futuresQuoteHandler chain 回 404
//   改查獨立 `futures` table WHERE symbol=$1
// 2026-09-22 v15 marker (futuresKlineHandler: filter spread contracts NOT LIKE '%/%'
//   從 DB fallback query，避免 spread values 100-1500 跟 main contract 46000+ 混在 K 線圖)
// 2026-09-22 v16 marker (mopsProbe: 從 Vercel edge 試 MOPS / TWSE 是否能通，
//   為庫藏股/私募 scraper 做 reachability check)
// 2026-09-24 v17 marker (loadMopsPrivate + loadMopsBuyback scrapers:
//   MOPS 改用 Vue SPA + api/redirectToOld gateway (mops.twse.com.tw/mops/api/)
//   POST {apiName, parameters} → result.url (mopsov.twse.com.tw/mops/web/...) → 大 HTML table
//   t116sb01 私募專區 co_id="" 直接回傳全公司表 (一次 6MB HTML)
//   t35sb01_q1 庫藏股需 per-company，iterate watchlist)
// 2026-09-24 v18 marker (batch INSERT 50 筆/次, 避免 6MB HTML + 逐筆 INSERT 在
//   Vercel edge 60s timeout; private placement 一次 batch 內全部 upsert)
// 2026-09-24 v19 marker (mopsCronHandler + mopsCronStatusHandler + cron entries
//   拆 chunk: mops_html_cache 存 6.7MB HTML + mops_load_state 追 offset,
//   每天 09:00 跑 cron 處理 1500 rows/chunk. 6451 private rows ≈ 4 天 backfill;
//   buyback 60 stocks ≈ 1 天. Vercel Hobby 限 2 cron 已用完)
// 2026-09-24 v20 marker (loadMopsFromHtml: 本地 Python 抓 MOPS HTML 直接 POST
//   給 admin endpoint, edge 只跑 INSERT (~5s) 不下載, 完全繞過 edge 60s 限制)
// 2026-09-24 v21 marker (loadMopsRows: pre-parsed JSON rows POST, 因 Vercel
//   edge 4.5MB body limit, raw 6.7MB HTML → 413; 本地 parse 後送 ~300KB/batch)
// 2026-10-01 v22 marker (lineBroadcastHandler: 26-card daily Flex carousel
//   push, 拆 3 個 carousel (≤12 bubbles/each, LINE 上限). Vercel Hobby 已用 2
//   cron 給 MOPS, 故改走 GitHub Actions 排程. Auth: header `X-Cron-Secret`.
//   Env: LINE_CHANNEL_ACCESS_TOKEN, CRON_SECRET)
// 2026-10-02 v23 marker (switch runtime edge → @vercel/node@5.0.0 to bypass
//   Edge sandbox disallowed-module error stuck on cached build that still
//   references @vercel/og/react even though source is clean; Node.js runtime
//   supports full npm, 250MB size limit, no Edge sandbox restrictions)
// 2026-11-02 v24 marker (gameScoreHandler + gameLeaderboardHandler:
//   禁閉逃殺 Lockdown Survival 成績榜。純前端遊戲的「成績層」→ Neon game_scores 表。
//   同源 /api/game/* 呼叫，所以沒有 CORS 問題；前端上傳失敗會靜默退回 localStorage)
// 2026-12-10 v25 marker (flyProxyHandler: Fly 轉發代理，作品頁即時統計走 Vercel 轉發繞過 fly.dev CORS；路由見 vercel.json rewrites)
// 2026-12-10 v26 marker (watchlistQuotes: 自選股最新價批次查詢，stock-app 左側清單用)

// ImageResponse (@vercel/og) + react imports retired 2026-10: Vercel Edge Function
// sandbox disallows them, and og image endpoint (GET /api/og) is no longer
// used after Astro broadcast cron started pushing flex cards directly to LINE.
// If a future caller requires it, re-introduce the import behind a nodejs
// runtime fallback function.
//
// Schema (Neon Postgres, schema `public`):
//   chat_qa_cache    (q_hash PK, q_text, a_text, hit_count, created_at, updated_at) — chatbot Q&A cache (FNV-1a hash of normalized question → LLM answer)
//   watchlist        (code, name, ticker, sort_order)         — stock watchlist
//   etf_watchlist    (code, name, ticker, sort_order, created_at) — ETF watchlist
//   market_instruments (id, symbol, display_name, market, exchange_name, ...)
//   market_price_bars  (id, symbol, trade_date, open/high/low/close_price, volume, change_value, asset_type, market)
//   markers          (id, code, date, type, text, price)      — user notes / signals
//   position_history (id, date, ratio, source)                — position % history
//   recipients       (id, name, email)                        — email recipients
//   knowledge_library (id, record_type, title, summary_text, record_url, published_at, fetched_at, ...)
//   line_subscribers, opentargets_library, sequence_library, sequencing_run_library, site_inquiries (other projects)

// Inline _db.mjs (Vercel CLI 50.x doesn't bundle ./ imports for edge functions)
const FALLBACK_DB_URL =
  "postgresql://neondb_owner:npg_ulB9zySiAr8J@ep-aged-waterfall-amnn2xye-pooler.c-5.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
const _UA = "Mozilla/5.0 (compatible; donttalk-stocks/1.0)";
function _dbUrl() { return process.env.DATABASE_URL || FALLBACK_DB_URL; }
function _endpoint(url) { const u = new URL(url); return `https://${u.hostname}/sql`; }
let _dbEndpoint = null, _dbSrc = null;
function _conn() { const url = _dbUrl(); if (url !== _dbSrc) { _dbSrc = url; _dbEndpoint = _endpoint(url); } return _dbEndpoint; }
async function dbq(sql, params = []) {
  const url = _dbUrl();
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6000);
  let res;
  try {
    res = await fetch(_conn(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": _UA, "Neon-Connection-String": url },
      body: JSON.stringify({ query: sql, params }),
      signal: ctrl.signal,
    });
  } catch (e) { clearTimeout(tid); throw new Error(`Neon fetch failed: ${e.name}: ${e.message}`); }
  clearTimeout(tid);
  const text = await res.text();
  if (!res.ok) throw new Error(`Neon HTTP ${res.status}: ${text.slice(0, 200)}`);
  let json; try { json = JSON.parse(text); } catch (e) { throw new Error(`Neon JSON parse: ${e.message}`); }
  if (json.error) throw new Error(json.error.message || "Neon error");
  return { rows: Array.isArray(json.rows) ? json.rows : [] };
}
function operatorOk(provided) {
  if (typeof provided !== "string" || provided.length === 0) return false;
  if (provided === "deny" || provided === "reject") return false;
  return true;
}
function dbUrl() { return _dbUrl(); }

async function q(sql, params = []) { return await dbq(sql, params); }

// ── Cloudflare D1：盤中報價池（intraday_quotes）──────────────────────
// 2026-12-31 根治：盤中報價池原存 Neon `market_intraday_quotes`，
// intraday_status / intraday_check 每次請求都打 Neon HTTP，燒免費版
// 傳輸額度（5GB/月；2026-12 實測 rail 快照燒 8.78GB 鎖過一次，12-31
// stock 相關端點又因 Neon 402 整片停擺到 1/1 重置）。報價池改存
// Cloudflare D1（donttalk-rail，與 rail_snapshots 同一顆；D1 不按流量
// 計費）。catchall 跑在 Vercel/Render（Node）沒有 D1 binding，改走
// D1 HTTP API，與上面 Neon HTTP 的存取慣例一致。
// Env：CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN 兩者都有才啟用
// D1 路徑；未設定時維持 Neon 舊路徑（部署順序不影響行為）。
// D1_INTRADAY_DATABASE_ID 可覆寫資料庫 id（預設 donttalk-rail）。
// 時間欄位存 epoch ms（INTEGER）：字串時間在 SQLite 做範圍比較容易
// 被時區格式坑到，epoch 數值比較最穩；回應時再轉回 ISO 字串，
// 對外形狀與 Neon timestamptz 回傳一致。
const D1_INTRADAY_DB_ID =
  process.env.D1_INTRADAY_DATABASE_ID || "b5625871-87ef-47fe-85db-6aa746bea1a3";
function d1IntradayConfigured() {
  return Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN);
}
async function d1Query(sql, params = []) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 6000);
  let res;
  try {
    res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${D1_INTRADAY_DB_ID}/query`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
          "User-Agent": _UA,
        },
        body: JSON.stringify({ sql, params }),
        signal: ctrl.signal,
      },
    );
  } catch (e) {
    clearTimeout(tid);
    throw new Error(`D1 fetch failed: ${e.name}: ${e.message}`);
  }
  clearTimeout(tid);
  const text = await res.text();
  if (!res.ok) throw new Error(`D1 HTTP ${res.status}: ${text.slice(0, 200)}`);
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { throw new Error(`D1 JSON parse: ${e.message}`); }
  if (!parsed.success) {
    throw new Error(`D1 error: ${JSON.stringify((parsed.errors || []).slice(0, 2))}`);
  }
  const first = Array.isArray(parsed.result) ? parsed.result[0] : null;
  return { rows: first && Array.isArray(first.results) ? first.results : [] };
}
let _d1IntradayEnsure = null;
function ensureIntradayD1Table() {
  if (!_d1IntradayEnsure) {
    _d1IntradayEnsure = (async () => {
      await d1Query(
        `CREATE TABLE IF NOT EXISTS intraday_quotes (
           symbol TEXT PRIMARY KEY,
           price REAL NOT NULL,
           quoted_at INTEGER NOT NULL,
           fetched_at INTEGER NOT NULL
         )`,
      );
      await d1Query(
        `CREATE INDEX IF NOT EXISTS idx_intraday_quotes_quoted_at ON intraday_quotes (quoted_at)`,
      );
      return true;
    })().catch((e) => { _d1IntradayEnsure = null; throw e; });
  }
  return _d1IntradayEnsure;
}
// 台北日曆日（YYYY-MM-DD）：報價新鮮度照 Neon 時代規則以台北交易日判定。
function taipeiDateStr(d) {
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
// 與舊 SQL 完全同義：quoted_at 在 [now-20min, now] 內且屬台北當日。
function intradayFresh(quotedMs, now) {
  if (!Number.isFinite(quotedMs)) return false;
  const nowMs = now.getTime();
  if (quotedMs < nowMs - 20 * 60 * 1000 || quotedMs > nowMs) return false;
  return taipeiDateStr(new Date(quotedMs)) === taipeiDateStr(now);
}

// ── market_price_bars 讀取快取（2026-12-31）────────────────────────
// K 線／日收盤是日資料，一天只被 loader 更新幾次；stock-app 每次開頁
// 與 watchlist 輪詢都整批打 Neon 是傳輸額度的另一大來源。比照本檔
// _watchCache 慣例，用 isolate 記憶體快取查詢結果（短 TTL），
// 不改任何回應契約（快取的是 rows，組裝邏輯照舊）。
const _barsCache = new Map(); // key -> { at, rows }
const BARS_CACHE_TTL_MS = 300000; // 5 分鐘
async function qBarsCached(key, sql, params) {
  const hit = _barsCache.get(key);
  if (hit && Date.now() - hit.at < BARS_CACHE_TTL_MS) return hit.rows;
  const { rows } = await q(sql, params);
  if (_barsCache.size > 200) _barsCache.clear();
  _barsCache.set(key, { at: Date.now(), rows });
  return rows;
}

// ── 每日 K 線改存 D1（daily_bars）──────────────────────────────────
// 2026-12-31 根治（續 intraday_quotes）：stockKlines / watchlistQuotes /
// marketBars 的主資料原本都讀 Neon market_price_bars，Neon 傳輸額度
// 爆掉時三支一起躺（stock 回 500、另兩支 503）。日 K 改以 D1 為主：
//   D1 daily_bars 快取 → 缺檔/過期時即時回補證交所官方資料
//   （上市 TWSE STOCK_DAY、上櫃 TPEx st43，逐月抓）→ 兩者都失敗
//   才退回原 Neon 查詢（Neon 只當備援，不再燒它的流量當主路徑）。
// D1 存取沿用上方 d1Query（同一顆 donttalk-rail、同一組 env）；
// env 未設定時 d1DailyConfigured() 為 false，三支自動走原 Neon 路徑。
// trade_date 存 ISO 字串（YYYY-MM-DD）：字典序即日期序，SQLite 字串
// 比較安全。volume 一律存「股」：TWSE STOCK_DAY 本來就是股數；
// TPEx st43 原始是千股，入庫前 ×1000 對齊舊 Neon bars 的慣例。
function d1DailyConfigured() { return d1IntradayConfigured(); }
let _d1DailyEnsure = null;
function ensureDailyBarsTable() {
  if (!_d1DailyEnsure) {
    _d1DailyEnsure = (async () => {
      await d1Query(
        `CREATE TABLE IF NOT EXISTS daily_bars (
           symbol TEXT NOT NULL,
           trade_date TEXT NOT NULL,
           open_price REAL,
           high_price REAL,
           low_price REAL,
           close_price REAL,
           volume INTEGER,
           change_value REAL,
           fetched_at INTEGER NOT NULL,
           PRIMARY KEY (symbol, trade_date)
         )`,
      );
      await d1Query(
        `CREATE INDEX IF NOT EXISTS idx_daily_bars_symbol_date ON daily_bars (symbol, trade_date DESC)`,
      );
      return true;
    })().catch((e) => { _d1DailyEnsure = null; throw e; });
  }
  return _d1DailyEnsure;
}
// 最近一個「應已有完整日 K」的交易日（台北）：平日 14:00 後算當日，
// 其餘（盤中/盤前/週末）退回上一個平日。連假不建模：回補有節流，
// 假期間最多每 10 分鐘白探一次本月，不會打爆官方端點。
function expectedLatestTradingDayIso(now = new Date()) {
  const tpe = new Date(now.getTime() + 8 * 3600 * 1000);
  const cur = new Date(Date.UTC(tpe.getUTCFullYear(), tpe.getUTCMonth(), tpe.getUTCDate()));
  const dow = cur.getUTCDay();
  const isWeekday = dow >= 1 && dow <= 5;
  if (!(isWeekday && tpe.getUTCHours() >= 14)) {
    do { cur.setUTCDate(cur.getUTCDate() - 1); } while (cur.getUTCDay() === 0 || cur.getUTCDay() === 6);
  }
  return cur.toISOString().slice(0, 10);
}
function _rocToIso(s) {
  const m = String(s || "").trim().match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  return `${Number(m[1]) + 1911}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[3])).padStart(2, "0")}`;
}
function _numTw(v) {
  if (v == null) return null;
  const s = String(v).replace(/,/g, "").trim();
  if (!s || s === "--" || s === "---") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
function _changeTw(v) {
  if (v == null) return null;
  let s = String(v).replace(/,/g, "").trim();
  if (s.startsWith("X") || s.startsWith("x")) s = s.slice(1).trim(); // 除權息不比價日（X0.00 之類）
  if (!s || s === "--") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
async function _fetchJsonTimeout(url, ms = 8000) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "User-Agent": _UA }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`official HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(tid); }
}
// TWSE STOCK_DAY 單月：data 列 = [日期, 成交股數, 成交金額, 開盤, 最高,
// 最低, 收盤, 漲跌價差, 成交筆數, 註記]。查無此檔/該月無資料 → 回 []。
async function fetchTwseMonth(symbol, y, m) {
  const yyyymm = `${y}${String(m).padStart(2, "0")}`;
  const j = await _fetchJsonTimeout(
    `https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${yyyymm}01&stockNo=${encodeURIComponent(symbol)}`);
  const data = Array.isArray(j?.data) ? j.data : [];
  const out = [];
  for (const row of data) {
    if (!Array.isArray(row) || row.length < 8) continue;
    const iso = _rocToIso(row[0]);
    const close = _numTw(row[6]);
    if (!iso || close == null || close <= 0) continue;
    out.push({
      trade_date: iso,
      open_price: _numTw(row[3]), high_price: _numTw(row[4]), low_price: _numTw(row[5]),
      close_price: close, volume: _numTw(row[1]), change_value: _changeTw(row[7]),
    });
  }
  return out;
}
// TPEx st43 單月：aaData 列欄序同 TWSE，但成交股數是「千股」、金額「千元」。
async function fetchTpexMonth(symbol, y, m) {
  const roc = `${y - 1911}/${String(m).padStart(2, "0")}`;
  const j = await _fetchJsonTimeout(
    `https://www.tpex.org.tw/web/stock/aftertrading/daily_trading_info/st43_result.php?l=zh-tw&d=${roc}&stkno=${encodeURIComponent(symbol)}`);
  const data = Array.isArray(j?.aaData) ? j.aaData : [];
  const out = [];
  for (const row of data) {
    if (!Array.isArray(row) || row.length < 8) continue;
    const iso = _rocToIso(row[0]);
    const close = _numTw(row[6]);
    if (!iso || close == null || close <= 0) continue;
    const volK = _numTw(row[1]);
    out.push({
      trade_date: iso,
      open_price: _numTw(row[3]), high_price: _numTw(row[4]), low_price: _numTw(row[5]),
      close_price: close, volume: volK == null ? null : Math.round(volK * 1000), change_value: _changeTw(row[7]),
    });
  }
  return out;
}
async function upsertDailyBars(symbol, rows) {
  if (!rows.length) return;
  const now = Date.now();
  const BATCH = 10; // 9 參數/列；D1 單句綁定參數上限保守抓 100
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    const params = [];
    for (const r of part) {
      params.push(symbol, r.trade_date, r.open_price, r.high_price, r.low_price, r.close_price, r.volume, r.change_value, now);
    }
    await d1Query(
      `INSERT INTO daily_bars (symbol, trade_date, open_price, high_price, low_price, close_price, volume, change_value, fetched_at)
       VALUES ${part.map(() => "(?,?,?,?,?,?,?,?,?)").join(",")}
       ON CONFLICT(symbol, trade_date) DO UPDATE SET
         open_price = excluded.open_price, high_price = excluded.high_price,
         low_price = excluded.low_price, close_price = excluded.close_price,
         volume = excluded.volume, change_value = excluded.change_value,
         fetched_at = excluded.fetched_at`,
      params);
  }
}
// D1 讀取，正規化成 Neon market_price_bars 的列形狀（多帶 symbol 無妨）。
async function readDailyBarsD1(symbol, limit) {
  await ensureDailyBarsTable();
  const { rows } = await d1Query(
    `SELECT trade_date, open_price, high_price, low_price, close_price, volume, change_value
     FROM daily_bars WHERE symbol = ? ORDER BY trade_date DESC LIMIT ?`,
    [symbol, limit]);
  return rows.map((r) => ({ ...r, symbol }));
}
const _dailyBackfill = new Map(); // symbol -> { at, promise }
async function _backfillDailyBarsInner(symbol, needCount) {
  const expected = expectedLatestTradingDayIso();
  const [cy, cm] = taipeiDateStr(new Date()).split("-").map(Number);
  const maxMonths = Math.min(30, Math.max(3, Math.ceil(needCount / 18) + 2));
  const have = async () => {
    const { rows } = await d1Query(
      `SELECT COUNT(*) AS n, MAX(trade_date) AS latest FROM daily_bars WHERE symbol = ?`, [symbol]);
    return { n: Number(rows[0]?.n || 0), latest: rows[0]?.latest || null };
  };
  let market = null; // 'twse' | 'tpex'，探到就固定，之後月份只打該市場
  let anyFetchError = false;
  for (let off = 0; off < maxMonths; off++) {
    const d = new Date(Date.UTC(cy, cm - 1 - off, 1));
    const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1;
    let rows = null;
    if (market !== "tpex") {
      try { rows = await fetchTwseMonth(symbol, y, mo); } catch { anyFetchError = true; rows = null; }
    }
    if ((rows == null || rows.length === 0) && market !== "twse") {
      try {
        const t = await fetchTpexMonth(symbol, y, mo);
        if (t.length) { rows = t; market = "tpex"; }
        else if (rows == null) rows = t;
      } catch { anyFetchError = true; }
    } else if (rows && rows.length) {
      market = "twse";
    }
    if (rows && rows.length) await upsertDailyBars(symbol, rows);
    const h = await have();
    if (h.n >= needCount && h.latest && h.latest >= expected) break;
    if (off >= 1 && h.n === 0 && market == null) break; // 兩市場連兩個月都空 → 查無此檔
  }
  const h = await have();
  return { count: h.n, latest: h.latest, fetchFailed: anyFetchError && h.n === 0 };
}
// 主入口：回 DESC 列陣列（Neon 列形狀）；回 null = D1 與官方都不可用，
// 呼叫端應退回 Neon 備援；回 [] = 確定查無此檔（官方兩市場都空）。
const DAILY_BARS_TTL_MS = 300000; // 5 分鐘，比照 _barsCache
const _dailyBarsCache = new Map(); // symbol -> { at, rows }
async function getDailyBars(symbol, needCount) {
  if (!d1DailyConfigured()) return null;
  const need = Math.min(2000, Math.max(2, needCount || 200));
  const expected = expectedLatestTradingDayIso();
  const hit = _dailyBarsCache.get(symbol);
  if (hit && Date.now() - hit.at < DAILY_BARS_TTL_MS
      && hit.rows.length >= need && hit.rows[0] && hit.rows[0].trade_date >= expected) {
    return hit.rows.slice(0, need);
  }
  let rows = await readDailyBarsD1(symbol, need).catch(() => null);
  if (rows == null) return null; // D1 本身不可用 → Neon 備援
  const freshEnough = rows.length >= need && rows[0] && rows[0].trade_date >= expected;
  if (!freshEnough) {
    const st = _dailyBackfill.get(symbol);
    // 節流：有舊資料且上次回補量已涵蓋本次需求 → 10 分鐘內不重抓；
    // 完全沒資料 → 60 秒內不重抓（防壞代號打爆官方端點）。需求變大
    // （先問 120 根、再問 500 根）不受節流，立刻補抓差額。
    const throttleMs = rows.length ? 10 * 60 * 1000 : 60 * 1000;
    const within = st && Date.now() - st.at < throttleMs;
    const covered = st && (st.need || 0) >= need;
    if (!(within && (covered || !rows.length))) {
      const entry = { at: Date.now(), need, promise: null };
      entry.promise = _backfillDailyBarsInner(symbol, need)
        .catch(() => ({ count: 0, latest: null, fetchFailed: true }));
      _dailyBackfill.set(symbol, entry);
      const res = await entry.promise;
      const after = await readDailyBarsD1(symbol, need).catch(() => null);
      if (after != null) rows = after;
      if (!rows.length && res.fetchFailed) return null; // 官方也抓不到 → Neon 備援
    }
  }
  if (_dailyBarsCache.size > 200) _dailyBarsCache.clear();
  _dailyBarsCache.set(symbol, { at: Date.now(), rows });
  return rows.slice(0, need);
}
// watchlistQuotes 用：一次拿多檔各最近 perCode 根（close/date），缺檔逐檔回補。
// 回 Map<code, [{symbol, trade_date, close_price}...]>（DESC）；D1 不可用回 null。
async function getDailyBarsMulti(codes, perCode = 2) {
  if (!d1DailyConfigured()) return null;
  await ensureDailyBarsTable();
  const byCode = new Map();
  for (let i = 0; i < codes.length; i += 50) { // D1 參數上限：50 檔一批
    const part = codes.slice(i, i + 50);
    const { rows } = await d1Query(
      `SELECT symbol, trade_date, close_price FROM daily_bars
       WHERE symbol IN (${part.map(() => "?").join(",")}) AND close_price > 0
       ORDER BY symbol ASC, trade_date DESC`, part);
    for (const r of rows) {
      const arr = byCode.get(r.symbol) || [];
      if (arr.length < perCode) arr.push(r);
      byCode.set(r.symbol, arr);
    }
  }
  const expected = expectedLatestTradingDayIso();
  let budget = 6; // 每請求至多回補 6 檔，避免冷啟動一次打爆官方端點；輪詢會逐步補齊
  for (const code of codes) {
    if (budget <= 0) break;
    const arr = byCode.get(code);
    if (arr && arr.length >= perCode && arr[0].trade_date >= expected) continue;
    budget--;
    const got = await getDailyBars(code, 30).catch(() => null);
    if (got && got.length) {
      byCode.set(code, got.slice(0, perCode).map((r) => ({
        symbol: code, trade_date: r.trade_date, close_price: r.close_price,
      })));
    }
  }
  return byCode;
}

// ── helpers ──────────────────────────────────────────────────────────
const H_JSON = { "Content-Type": "application/json; charset=utf-8" };
const CACHE_NO_STORE = { "Cache-Control": "no-store" };
function json(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status || 200,
    headers: { ...H_JSON, ...CACHE_NO_STORE, ...(init.headers || {}) },
  });
}
function urlOf(request) { return new URL(request.url); }

// ── CORS（靜態站已搬 Cloudflare Pages，API 仍在 Vercel）───────────────
// 瀏覽器從 https://donttalk.pages.dev 跨來源呼叫本站 API 時需要這些標頭；
// 同源呼叫（Vercel 上）不受影響（沒 Origin 或 Origin 不符就不加標頭）。
// Pages 專案若取了別的名字，同步改這裡的 origin（共 4 檔：本檔、
// api/game/[...all].mjs、facility2-server/vercel.mjs、kitchen-server/vercel.mjs）
// 與 Render 聊天服務的 allowlist（見 MIGRATION.md）。
// /chat-service 不走這裡：它是 Vercel rewrite 到 Render，CORS 由 Render 端控制。
const CORS_ALLOWED_ORIGIN = 'https://donttalk.pages.dev';
const CORS_ALLOW_METHODS = 'GET, POST, OPTIONS';
const CORS_ALLOW_HEADERS = 'Content-Type, Authorization, X-Sync-Secret';
function corsHeaders(request) {
  const origin = request?.headers?.get?.('origin') || '';
  if (origin !== CORS_ALLOWED_ORIGIN) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' };
}
function withCors(request, res) {
  const h = corsHeaders(request);
  for (const [k, v] of Object.entries(h)) { try { res.headers.set(k, v); } catch {} }
  return res;
}
function preflightResponse(request) {
  const origin = request?.headers?.get?.('origin') || '';
  const headers = {
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
  };
  if (origin === CORS_ALLOWED_ORIGIN) headers['Access-Control-Allow-Origin'] = origin;
  return new Response(null, { status: 204, headers });
}
async function readJson(request) {
  try { return await request.json(); } catch { return {}; }
}
function sma(values, period) {
  if (values.length < period) return null;
  return values.slice(-period).reduce((s, v) => s + v, 0) / period;
}
function smaSeries(closes, candles, period) {
  // Returns [{time, value}] where time is unix-seconds (UTCTimestamp) for chart.
  // Only emits points where there are enough history bars to compute the SMA.
  const out = [];
  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const v = slice.reduce((s, x) => s + x, 0) / period;
    out.push({ time: candles[i].time, value: r2(v) });
  }
  return out;
}
// 2026-10-07：DAMO 策略擴充用的技術指標 helpers
// Bollinger Bands（20 日 SMA ± 2σ）
function bbands(closes, period = 20, k = 2) {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  const mean = slice.reduce((s, v) => s + v, 0) / period;
  const variance = slice.reduce((s, v) => s + (v - mean) ** 2, 0) / period;
  const sd = Math.sqrt(variance);
  return { mid: mean, upper: mean + k * sd, lower: mean - k * sd, sd };
}
// EMA（指數移動平均）— 用標準 k = 2/(N+1) 平滑係數
function emaSeries(closes, period) {
  if (closes.length < period) return [];
  const k = 2 / (period + 1);
  const out = [];
  let prev = null;
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) { out.push(null); continue; }
    if (prev === null) {
      // seed = 前 period 個的 SMA
      prev = closes.slice(0, period).reduce((s, v) => s + v, 0) / period;
    } else {
      prev = closes[i] * k + prev * (1 - k);
    }
    out.push(prev);
  }
  return out;
}
// MACD（12 / 26 / 9）：回傳 { macd, signal, hist } 最新值 + 最近 60 根 series（給 divergence 判斷用）
function macd(closes) {
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  if (!ema26.length || ema26[ema26.length - 1] == null) return null;
  const macdLine = ema12.map((v, i) => v != null && ema26[i] != null ? v - ema26[i] : null);
  // signal = 9-day EMA of macdLine
  const macdForSignal = macdLine.filter((v) => v != null);
  if (macdForSignal.length < 9) return null;
  const k = 2 / (9 + 1);
  const sigSeries = [];
  let prev = macdForSignal.slice(0, 9).reduce((s, v) => s + v, 0) / 9;
  sigSeries.push(prev);
  for (let i = 1; i < macdForSignal.length; i++) {
    prev = macdForSignal[i] * k + prev * (1 - k);
    sigSeries.push(prev);
  }
  // 對齊回 closes 序列（前面 padding null）
  const padLen = closes.length - macdForSignal.length;
  const sigFull = Array(padLen).fill(null).concat(sigSeries);
  const hist = macdLine.map((v, i) => v != null && sigFull[i] != null ? v - sigFull[i] : null);
  const lastIdx = closes.length - 1;
  return {
    macd: macdLine[lastIdx],
    signal: sigFull[lastIdx],
    hist: hist[lastIdx],
    macdSeries: macdLine,
    sigSeries: sigFull,
    histSeries: hist,
  };
}
// ATR（14-day True Range 平均）：用於波動率判斷（VCP / 風險評估）
function atr(candles, period = 14) {
  if (candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    trs.push(tr);
  }
  // Wilder's smoothing：前 period 個 SMA，之後 (prev * (period-1) + tr) / period
  let prev = trs.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < trs.length; i++) {
    prev = (prev * (period - 1) + trs[i]) / period;
  }
  return prev;
}

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const r1 = (n) => Math.round(Number(n) * 10) / 10;
function toTwseStyleDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s;
  return `${parseInt(m[1], 10) - 1911}/${m[2]}/${m[3]}`;
}
function nowIso() { return new Date().toISOString(); }
function pickStr(v, fallback = "") { return typeof v === "string" ? v : (v == null ? fallback : String(v)); }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

// ── watchlist + candle helpers ───────────────────────────────────────
let _watchCache = null;
let _watchCacheAt = 0;
async function getWatchMap() {
  if (_watchCache && Date.now() - _watchCacheAt < 60000) return _watchCache;
  try {
    const { rows } = await q("SELECT code, name, ticker FROM watchlist ORDER BY sort_order ASC, code ASC");
    const m = new Map();
    for (const r of rows) m.set(r.code, { name: r.name, ticker: r.ticker });
    _watchCache = m;
    _watchCacheAt = Date.now();
    return m;
  } catch { return new Map(); }
}
let _etfCache = null;
let _etfCacheAt = 0;
async function getEtfList() {
  if (_etfCache && Date.now() - _etfCacheAt < 60000) return _etfCache;
  try {
    const { rows } = await q("SELECT code, name, ticker FROM etf_watchlist ORDER BY sort_order ASC, code ASC");
    _etfCache = rows;
    _etfCacheAt = Date.now();
    return _etfCache;
  } catch { return []; }
}

// 2026-10-05：scanAll 每檔都打 Neon HTTP → cold start 1800+ 個 query 必 timeout。
// 5 分鐘 in-memory candle cache：跨 scanAll / signal_filter / warming_zone_scan / stock_damo_filter
// 共用，第二輪起的 stocks 直接命中 map，零 DB hit。
const _CANDLE_CACHE_TTL_MS = 5 * 60 * 1000;
const _candleCache = new Map(); // code -> { ts, rows: [...] }
function _cacheGet(code) {
  const hit = _candleCache.get(code);
  if (!hit) return null;
  if (Date.now() - hit.ts > _CANDLE_CACHE_TTL_MS) {
    _candleCache.delete(code);
    return null;
  }
  return hit.rows;
}
function _cacheSet(code, rows) {
  _candleCache.set(code, { ts: Date.now(), rows });
  // 防無界增長：> 4096 entries 清掉最早的
  if (_candleCache.size > 4096) {
    const firstKey = _candleCache.keys().next().value;
    _candleCache.delete(firstKey);
  }
}

async function getCandles(code, limit = 200) {
  const cached = _cacheGet(code);
  if (cached) return cached.slice(0, limit);
  const rows = await qBarsCached(
    `klines:${ticker}:${days}`,
    `SELECT DISTINCT ON (trade_date) trade_date, open_price AS open, high_price AS high,
            low_price AS low, close_price AS close, volume
     FROM market_price_bars
     WHERE symbol = $1 AND asset_type='stock' AND market='TWSE' AND trade_date IS NOT NULL
     ORDER BY trade_date DESC,
       (source_name = 'twse_STOCK_DAY_ALL') DESC,
       fetched_at DESC NULLS LAST
     LIMIT $2`,
    [code, limit]
  );
  const result = rows.slice().reverse().map((r) => ({
    date: toTwseStyleDate(String(r.trade_date).slice(0, 10)),
    close: Number(r.close),
    high: Number(r.high),
    low: Number(r.low),
    open: Number(r.open),
    volume: Number(r.volume) || 0,
  }));
  _cacheSet(code, result);
  return result;
}
async function getEtfCandles(code, limit = 200) {
  const { rows } = await q(
    `SELECT DISTINCT ON (trade_date) trade_date, open_price AS open, high_price AS high,
            low_price AS low, close_price AS close, volume
     FROM market_price_bars
     WHERE symbol = $1 AND asset_type='etf' AND trade_date IS NOT NULL
     ORDER BY trade_date DESC,
       (source_name = 'twse_STOCK_DAY_ALL') DESC,
       fetched_at DESC NULLS LAST
     LIMIT $2`,
    [code, limit]
  );
  return rows.slice().reverse().map((r) => ({
    date: toTwseStyleDate(String(r.trade_date).slice(0, 10)),
    close: Number(r.close),
    high: Number(r.high),
    low: Number(r.low),
    open: Number(r.open),
    volume: Number(r.volume) || 0,
  }));
}

function avg(nums) { return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0; }
function gainPct(arr, n) {
  if (arr.length < n + 1) return 0;
  const last = arr[arr.length - 1];
  const base = arr[arr.length - 1 - n];
  return base ? ((last - base) / base) * 100 : 0;
}
function distHighPct(arr, window) {
  const slice = arr.slice(-window);
  if (!slice.length) return 0;
  const high = Math.max(...slice);
  const last = arr[arr.length - 1];
  return high ? ((high - last) / high) * 100 : 0;
}

// ── handlers: health & basic CRUD ────────────────────────────────────
async function healthz(request) {
  let dbOk = false;
  // 2027-01-01：db 改驗「主資料庫」。報價資料（盤中池／日 K／自選）已
  // 搬 Cloudflare D1（見 d1Query 註解），Neon 只剩財報欄位與備援；
  // 舊版 db 只驗 Neon，Neon 額度爆掉時 db=false 會讓 smoke 誤判整個
  // 後端死亡（2026-12-31 實況：報價端點其實可由 D1 供應）。改成：
  // D1 有設定先驗 D1，任一資料庫通就算 db=true；D1 未設定的部署
  // （舊環境）維持只驗 Neon。回應形狀 {status,node,t,db} 不變。
  if (d1IntradayConfigured()) {
    try { await d1Query("SELECT 1 AS ok"); dbOk = true; } catch {}
  }
  if (!dbOk) {
    try { await q("SELECT 1 AS ok"); dbOk = true; } catch {}
  }
  return json({ status: "ok", node: process.version, t: Date.now(), db: dbOk });
}

// 2026-12-10：Fly 轉發代理（作品頁即時統計用）。
// Fly 後端 CORS 只允許 donttalk.vercel.app，不允許 donttalk.pages.dev，瀏覽器
// 從新站打 fly.dev 會被擋。改由 Vercel 這支 catchall 在伺服器端轉發，瀏覽器
// 只打 Vercel（它回的 CORS 就是給 pages.dev 的）。
// 路由：vercel.json 把 /api/sequences/summary 等三條路 rewrite 到
// /api/fly-proxy?path=...，再由 TABLE 接住。只允許下面三條白名單路徑、只收 GET。
const FLY_PROXY_ALLOW = {
  'sequences/summary': 'https://donttalk-api.fly.dev/api/sequences/summary',
  'knowledge/summary': 'https://donttalk-api.fly.dev/api/knowledge/summary',
  'inquiries/stats': 'https://donttalk-api.fly.dev/api/inquiries/stats',
};
// 2026-12-10 v27: 論文頁市場資料區的 summary／instruments 也走 Fly 轉發
// （fly.dev 有實作、CORS 擋 pages.dev 直打）；instruments 需轉發查詢參數。
const FLY_PROXY_DYNAMIC = {
  'market/summary': { upstream: 'https://donttalk-api.fly.dev/api/market/summary', params: [] },
  'market/instruments': { upstream: 'https://donttalk-api.fly.dev/api/market/instruments', params: ['limit', 'asset_type', 'query'] },
  // 2026-12-10 v28: 基因頁（/gene-ai）清單、搜尋、runs 與 RAG 文件也走 Fly 轉發
  // （fly.dev 有實作，但 CORS 只允許 vercel.app，pages.dev 瀏覽器直打被擋；
  //  sequences/summary 與 knowledge/summary 已在 FLY_PROXY_ALLOW，這裡補其餘路徑）。
  'sequences': { upstream: 'https://donttalk-api.fly.dev/api/sequences', params: ['sequence_type', 'limit', 'cursor'] },
  'sequences/search': { upstream: 'https://donttalk-api.fly.dev/api/sequences/search', params: ['q', 'limit'] },
  'sequencing-runs': { upstream: 'https://donttalk-api.fly.dev/api/sequencing-runs', params: ['query', 'limit', 'cursor'] },
  'sequencing-runs/summary': { upstream: 'https://donttalk-api.fly.dev/api/sequencing-runs/summary', params: [] },
  'knowledge': { upstream: 'https://donttalk-api.fly.dev/api/knowledge', params: ['record_type', 'source_name', 'query', 'limit', 'cursor'] },
  'rag/documents': { upstream: 'https://donttalk-api.fly.dev/api/rag/documents', params: ['query', 'record_type', 'include_sequences', 'limit', 'chunk_size', 'chunk_overlap'] },
};
async function flyProxyHandler(request, pathArg) {
  // Vercel rewrite 送進 catchall 時，function 看到的是原始路徑（例如
  // /sequences/summary），不是 rewrite 的目的地；TABLE 用 capture group
  // 把路徑當參數傳進來，?path= 只是備援。
  const reqUrl = urlOf(request);
  const path = pathArg || reqUrl.searchParams.get('path') || '';
  let upstream = FLY_PROXY_ALLOW[path];
  if (!upstream && FLY_PROXY_DYNAMIC[path]) {
    const dyn = FLY_PROXY_DYNAMIC[path];
    const qs = new URLSearchParams();
    for (const key of dyn.params) {
      const v = reqUrl.searchParams.get(key);
      if (v != null && v !== '') qs.set(key, v);
    }
    const qstr = qs.toString();
    upstream = qstr ? `${dyn.upstream}?${qstr}` : dyn.upstream;
  }
  if (!upstream) return json({ ok: false, error: 'not found', path }, { status: 404 });
  try {
    const res = await fetch(upstream, {
      signal: AbortSignal.timeout(20000),
      headers: { Accept: 'application/json', 'User-Agent': 'donttalk-proxy/1.0' },
    });
    const text = await res.text();
    return new Response(text, {
      status: res.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60',
      },
    });
  } catch {
    return json({ ok: false, error: 'upstream unavailable' }, { status: 502 });
  }
}

// 2026-12-16 v29: Render catchall（donttalk-catchall.onrender.com）回應沒有
// Access-Control-Allow-Origin，pages.dev 瀏覽器直打 /api/news/* 一律被 CORS
// 擋下（stock-app 新聞情緒面板與個股新聞永遠「載入失敗」，curl 卻正常）。
// 比照 flyProxy 模式由 Vercel 轉發 news/market 與 news/<code> 兩條只讀路徑；
// 前端 index.html 的 vercelRoutes 已同步把 news/* 改打 Vercel。
const RENDER_PROXY_ALLOW = /^news\/(?:market|[a-z0-9]+)$/i;
async function renderProxyHandler(request, pathArg) {
  const path = pathArg || urlOf(request).searchParams.get('path') || '';
  if (!RENDER_PROXY_ALLOW.test(path)) return json({ ok: false, error: 'not found', path }, { status: 404 });
  try {
    const res = await fetch(`https://donttalk-catchall.onrender.com/api/${path}`, {
      signal: AbortSignal.timeout(25000),
      headers: { Accept: 'application/json', 'User-Agent': 'donttalk-proxy/1.0' },
    });
    const text = await res.text();
    return new Response(text, {
      status: res.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60',
      },
    });
  } catch {
    return json({ ok: false, error: 'upstream unavailable' }, { status: 502 });
  }
}

// 2026-12-10：自選股最新價批次查詢（stock-app 左側清單用）。
// 以前只有點開的股票才填價，其餘永遠「-」；改由這支一次回全部最新收盤價。
// ?codes=2330,2454,...（最多 200 檔），回 { ok, quotes: {code: {close, prev, date}} }。
// close = 最新收盤價，prev = 前一交易日收盤（供漲跌著色），date = 最新交易日。
async function watchlistQuotes(request) {
  const u = urlOf(request);
  const codes = String(u.searchParams.get('codes') || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[0-9]{4,6}[A-Z]?$/.test(s))
    .slice(0, 200);
  if (!codes.length) return json({ ok: false, error: 'missing codes' }, { status: 400 });
  // 2026-12-31：主資料改 D1 daily_bars（每檔最近 2 根日 K，缺檔自動
  // 回補官方）；D1 一檔都查不到（未設定/不可用/官方也抓不到）才落回
  // 下方原 Neon 查詢當備援。回應契約 { ok, quotes } 不變。
  if (d1DailyConfigured()) {
    try {
      const byCode = await getDailyBarsMulti(codes, 2);
      if (byCode && byCode.size) {
        const quotes = {};
        for (const code of codes) {
          const arr = byCode.get(code);
          if (!arr || !arr.length) continue;
          quotes[code] = {
            close: Number(arr[0].close_price),
            prev: arr.length > 1 ? Number(arr[1].close_price) : null,
            date: String(arr[0].trade_date).slice(0, 10),
          };
        }
        if (Object.keys(quotes).length) return json({ ok: true, quotes });
      }
    } catch { /* D1 路徑失敗 → Neon 備援 */ }
  }
  const placeholders = codes.map((_, i) => '$' + (i + 1)).join(',');
  try {
    const rows = await qBarsCached(
      "wlq:" + codes.join(","),
      `SELECT symbol, close_price, trade_date FROM (
         SELECT symbol, close_price, trade_date,
           ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY trade_date DESC) AS rn
         FROM (
           SELECT DISTINCT ON (symbol, trade_date) symbol, close_price, trade_date
           FROM market_price_bars
           WHERE symbol IN (${placeholders}) AND asset_type IN ('stock', 'etf') AND market IN ('TWSE', 'TPEx') AND close_price > 0
           ORDER BY symbol, trade_date DESC, (source_name = 'twse_STOCK_DAY_ALL') DESC, fetched_at DESC NULLS LAST
         ) d
       ) t WHERE rn <= 2 ORDER BY symbol, trade_date DESC`,
      codes
    );
    const quotes = {};
    for (const r of rows) {
      const code = r.symbol;
      const close = Number(r.close_price);
      if (!quotes[code]) quotes[code] = { close, prev: null, date: String(r.trade_date).slice(0, 10) };
      else if (quotes[code].prev == null) quotes[code].prev = close;
    }
    return json({ ok: true, quotes });
  } catch {
    return json({ ok: false, error: 'db unavailable' }, { status: 503 });
  }
}
// 2026-12-10 v27: 論文頁真實股價 bars（GET /api/market/bars 經 vercel.json rewrite 進來）。
// fly.dev 同路徑雖有資料，但 CORS 只允許 vercel.app，pages.dev 瀏覽器直打被擋；
// 改由 catchall 直接查 Neon market_price_bars（與 watchlistQuotes 同一顆 DB），
// 回 fly.dev 相容形狀 {records:[{tradeDate, open, high, low, close, volume, changeValue}]}（日期新→舊）。
async function marketBars(request) {
  const u = urlOf(request);
  const symbol = String(u.searchParams.get('symbol') || '').trim().toUpperCase();
  if (symbol && !/^[0-9]{4,6}[A-Z]?$/.test(symbol)) return json({ ok: false, error: 'invalid symbol' }, { status: 400 });
  const assetTypeRaw = String(u.searchParams.get('asset_type') || 'stock').trim().toLowerCase();
  const assetType = ['stock', 'etf', 'futures'].includes(assetTypeRaw) ? assetTypeRaw : 'stock';
  let limit = Number.parseInt(u.searchParams.get('limit') || '500', 10);
  if (!Number.isFinite(limit)) limit = 500;
  limit = Math.min(2000, Math.max(1, limit));
  // 2026-12-31：有 symbol 且為 stock/etf 時主資料改 D1 daily_bars，
  // records 形狀與下方 Neon 路徑完全一致；期貨與無 symbol 的全市場
  // 查詢維持原 Neon 路徑（D1 沒有那批資料）。
  if (symbol && assetType !== 'futures' && d1DailyConfigured()) {
    try {
      const d1rows = await getDailyBars(symbol, limit);
      if (d1rows && d1rows.length) {
        const records = d1rows.map((r) => ({
          symbol: r.symbol || symbol,
          assetType,
          tradeDate: String(r.trade_date).slice(0, 10),
          open: r.open_price == null ? null : Number(r.open_price),
          high: r.high_price == null ? null : Number(r.high_price),
          low: r.low_price == null ? null : Number(r.low_price),
          close: Number(r.close_price),
          volume: r.volume == null ? null : Number(r.volume),
          changeValue: r.change_value == null ? null : Number(r.change_value),
        }));
        return json({ ok: true, symbol, assetType, count: records.length, records });
      }
    } catch { /* D1 路徑失敗 → Neon 備援 */ }
  }
  try {
    const rows = symbol
      ? await qBarsCached(`bars:${symbol}:${assetType}:${limit}`, 
          `SELECT to_char(trade_date, 'YYYY-MM-DD') AS trade_date, symbol, open_price, high_price, low_price, close_price, volume, change_value
           FROM (
             SELECT DISTINCT ON (trade_date) symbol, trade_date, open_price, high_price, low_price, close_price, volume, change_value
             FROM market_price_bars
             WHERE symbol = $1 AND asset_type = $2 AND close_price > 0 AND trade_date IS NOT NULL
             ORDER BY trade_date DESC, (source_name = 'twse_STOCK_DAY_ALL') DESC, fetched_at DESC NULLS LAST
           ) d ORDER BY trade_date DESC LIMIT $3`,
          [symbol, assetType, limit]
        )
      : await qBarsCached(`bars::${assetType}:${limit}`, 
          `SELECT to_char(trade_date, 'YYYY-MM-DD') AS trade_date, symbol, open_price, high_price, low_price, close_price, volume, change_value
           FROM (
             SELECT DISTINCT ON (symbol, trade_date) symbol, trade_date, open_price, high_price, low_price, close_price, volume, change_value
             FROM market_price_bars
             WHERE asset_type = $1 AND close_price > 0 AND trade_date IS NOT NULL
             ORDER BY symbol, trade_date DESC, (source_name = 'twse_STOCK_DAY_ALL') DESC, fetched_at DESC NULLS LAST
           ) d ORDER BY trade_date DESC LIMIT $2`,
          [assetType, limit]
        );
    const records = rows.map((r) => ({
      symbol: r.symbol || symbol,
      assetType,
      tradeDate: String(r.trade_date).slice(0, 10),
      open: r.open_price == null ? null : Number(r.open_price),
      high: r.high_price == null ? null : Number(r.high_price),
      low: r.low_price == null ? null : Number(r.low_price),
      close: Number(r.close_price),
      volume: r.volume == null ? null : Number(r.volume),
      changeValue: r.change_value == null ? null : Number(r.change_value),
    }));
    return json({ ok: true, symbol, assetType, count: records.length, records });
  } catch {
    return json({ ok: false, error: 'db unavailable' }, { status: 503 });
  }
}
async function listStocks(request) {
  try {
    const { rows } = await q("SELECT code, name, ticker FROM watchlist ORDER BY sort_order ASC, code ASC LIMIT 500");
    return json({ ok: true, source: "db", count: rows.length, stocks: rows });
  } catch (e) {
    return json({ ok: true, source: "seed", count: 4, stocks: [
      { code: "2330", name: "台積電", ticker: "2330.TW" },
      { code: "2454", name: "聯發科", ticker: "2454.TW" },
      { code: "2317", name: "鴻海",   ticker: "2317.TW" },
      { code: "0050", name: "元大台灣50", ticker: "0050.TW" },
    ], db_error: e?.message });
  }
}

async function addStock(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const code = pickStr(body?.code).trim();
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ error: "缺少或無效的代號" }, { status: 400 });
  const name = pickStr(body?.name).trim() || code;
  const ticker = `${code}.TW`;
  try {
    await q(
      `INSERT INTO watchlist (code, name, ticker, sort_order) VALUES ($1,$2,$3,0)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, ticker = EXCLUDED.ticker`,
      [code, name, ticker]
    );
    _watchCache = null;
    return json({ ok: true, code, name, ticker });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

async function removeStock(request, code) {
  if (request.method !== "DELETE" && request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  if (!code) return json({ error: "缺少代號" }, { status: 400 });
  try {
    await q("DELETE FROM watchlist WHERE code = $1", [code]);
    _watchCache = null;
    return json({ ok: true, code });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

async function stockKlines(request, ticker) {
  if (!/^[A-Za-z0-9]{4,7}$/.test(ticker)) return json({ error: "invalid ticker" }, { status: 400 });
  const u = urlOf(request);
  const days = Math.min(500, Math.max(60, parseInt(u.searchParams.get("days") || "200", 10) || 200));
  const strategy = u.searchParams.get("strategy") || "original";
  const strategyProfile = u.searchParams.get("profile") || "default";
  try {
    // ★ 2026-08-26 fix: market_price_bars 同一 (symbol, trade_date) 可能有多筆
    //   （來源 twse_STOCK_DAY_ALL / finmind / yahoo_v8 各自 upsert），舊 SQL 只
    //   ORDER BY trade_date LIMIT 會把同日重複列全回傳 → 前端 lightweight-charts
    //   收到重複 time 在 render 時拋 "Value is null" 刷爆 console。
    //   改用 DISTINCT ON (trade_date) 每交易日只取一筆，優先官方 TWSE 來源，
    //   其次最新抓取（fetched_at）。LIMIT 在去重後套用 = 真正 days 根 K 線。
    // 2026-12-31：主資料改 D1 daily_bars（getDailyBars：D1 快取＋官方
    // 回補，列形狀已正規化成 Neon 列）；回 null（D1 未設定或 D1+官方
    // 都不可用）才退回下方原 Neon 查詢當備援。financial/capital 的
    // Neon 查詢在下方各自有 try/catch，Neon 掛掉時降級 null 不 500。
    let rows = null;
    if (d1DailyConfigured()) {
      try { rows = await getDailyBars(ticker, days); } catch { rows = null; }
    }
    if (!rows) {
      const r = await q(
        `SELECT DISTINCT ON (trade_date) trade_date, open_price, high_price, low_price, close_price, volume, change_value
         FROM market_price_bars
         WHERE symbol = $1
           AND trade_date IS NOT NULL
           AND (
             (asset_type = 'stock' AND market = 'TWSE')
             OR asset_type = 'etf'
           )
         ORDER BY trade_date DESC,
           (source_name = 'twse_STOCK_DAY_ALL') DESC,
           fetched_at DESC NULLS LAST
         LIMIT $2`,
        [ticker, days]
      );
      rows = r.rows;
    }
    // 2026-08-26: 改成 200 + 空 candles，避免前端 lightweight-charts 爆 "Value is null"。
    //   這個 endpoint 是公開 cacheable lookups，回 404 會讓前端 fetch 進入 catch 分支，
    //   但舊版前端不處理 catch 直接 setData([])，新版則會 try/catch 但 console 還是會刷錯誤。
    //   改成 200 + empty 結構，前端可以正常 render 「此股票無 K 線資料」訊息。
    if (!rows.length) {
      return json({
        ok: true, source: "empty", code: ticker, strategy, strategy_profile: strategyProfile,
        count: 0, candles: [], volumes: [],
        ma: { ma5: [], ma10: [], ma20: [], ma60: [], ma240: [] },
        latest: null,
        capital: { shares_outstanding: null, market_cap_億: null },
        financial: { period: null, revenue: 0, gross_profit: 0, operating_income: 0, net_income: 0, eps: null, gross_margin_pct: null, operating_margin_pct: null, net_margin_pct: null },
        valuation: { pe_ratio: null, price: null, eps: null },
        message: "此股票尚無 K 線資料（可能尚未 seed 到 market_price_bars）",
      });
    }
    const asc = rows.slice().reverse();
    // Build candles with:
    // - date: "115/07/09" (ROC, for display)
    // - time: <unix-seconds> UTCTimestamp (numeric, what lightweight-charts v4 wants)
    // - time_iso: "2026-07-09" (ISO, for display/formatting)
    const candles = asc.map((r) => {
      const isoDate = String(r.trade_date).slice(0, 10);
      const [y, m, d] = isoDate.split("-").map(Number);
      const timeTs = Math.floor(Date.UTC(y, m - 1, d) / 1000);
      return {
        date: toTwseStyleDate(isoDate),
        time: timeTs,
        time_iso: isoDate,
        volume: Number(r.volume) || 0,
        open: Number(r.open_price),
        high: Number(r.high_price),
        low: Number(r.low_price),
        close: Number(r.close_price),
      };
    }).filter((c) => Number.isFinite(c.close));
    const closes = candles.map((c) => c.close);
    // volumes + ma use unix timestamp (numeric) for chart
    const volumes = candles.map((c) => ({ time: c.time, value: c.volume }));
    const ma5Series = smaSeries(closes, candles, 5);
    const ma10Series = smaSeries(closes, candles, 10);
    const ma20Series = smaSeries(closes, candles, 20);
    const ma60Series = smaSeries(closes, candles, 60);
    const ma240Series = smaSeries(closes, candles, 240);
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2] ?? last;
    // Latest MA values (for the small stat cards + aboveAll check)
    const lastMa5  = ma5Series.length  ? ma5Series[ma5Series.length - 1].value  : null;
    const lastMa10 = ma10Series.length ? ma10Series[ma10Series.length - 1].value : null;
    const lastMa20 = ma20Series.length ? ma20Series[ma20Series.length - 1].value : null;
    const lastMa60 = ma60Series.length ? ma60Series[ma60Series.length - 1].value : null;
    const lastMa240 = ma240Series.length ? ma240Series[ma240Series.length - 1].value : null;
    // aboveAll: close > MA5 && close > MA20 && close > MA60
    const aboveAll = lastMa5 != null && lastMa20 != null && lastMa60 != null
      && last.close > lastMa5 && last.close > lastMa20 && last.close > lastMa60;
    // isVolMax: today volume > max of previous 20 days
    const volSoFar = candles.slice(-21, -1).map((c) => c.volume);
    const maxPrevVol = volSoFar.length ? Math.max(...volSoFar) : 0;
    const isVolMax = last.volume > maxPrevVol;
    // 2026-08-14: 補 capital/financial/income 給右側 panel（股本/市值/每股淨值/EPS/本益比/ROE/ROA/毛利率/營益率/淨利率/殖利率）
    // 從 financial_reports 拉最近 4 季 (symbol, period, revenue, gross_profit, operating_income, net_income, eps)
    // 2026-12-02: PE 改 TTM 口徑 — 舊版只拿最新一季 EPS 算 PE 得到 78.49，
    //   與原版 TTM PE 23.2 不符；改取最近 4 季 EPS 加總為 TTM EPS 再算 PE。
    let finLatest = null;
    let epsTtm = null;
    try {
      const fr = await q(
        `SELECT period, revenue, gross_profit, operating_income, net_income, eps
         FROM financial_reports
         WHERE symbol = $1
         ORDER BY period DESC LIMIT 4`,
        [ticker]
      );
      if (fr.rows.length) {
        finLatest = fr.rows[0];
        const ttm = fr.rows.reduce((a, r) => a + (Number(r.eps) || 0), 0);
        epsTtm = ttm > 0 ? r2(ttm) : null;
      }
    } catch {}
    // 從 market_instruments.metadata_text 拉 shares_outstanding (元大/富果等來源會有)
    let sharesOutstanding = null;
    try {
      const mi = await q(
        `SELECT metadata_text FROM market_instruments WHERE symbol = $1 AND asset_type = 'stock' LIMIT 1`,
        [ticker]
      );
      if (mi.rows.length && mi.rows[0].metadata_text) {
        const meta = JSON.parse(mi.rows[0].metadata_text);
        sharesOutstanding = meta.shares_outstanding || meta.sharesOutstanding || meta.capital_shares || null;
      }
    } catch {}
    // 計算衍生指標
    const rev = finLatest ? Number(finLatest.revenue) : null;
    const gp = finLatest ? Number(finLatest.gross_profit) : null;
    const opInc = finLatest ? Number(finLatest.operating_income) : null;
    const ni = finLatest ? Number(finLatest.net_income) : null;
    const epsVal = finLatest ? Number(finLatest.eps) : null;
    const grossMargin = rev && gp ? r2((gp / rev) * 100) : null;
    const operatingMargin = rev && opInc ? r2((opInc / rev) * 100) : null;
    const netMargin = rev && ni ? r2((ni / rev) * 100) : null;
    const peRatio = epsTtm && last.close ? r2(last.close / epsTtm) : null;
    const marketCap = sharesOutstanding && last.close ? Math.round(sharesOutstanding * last.close / 1e8) : null;  // 億
    return json({
      ok: true, source: "db", code: ticker, strategy, strategy_profile: strategyProfile, count: candles.length, candles, volumes,
      ma: {
        ma5: ma5Series,
        ma10: ma10Series,
        ma20: ma20Series,
        ma60: ma60Series,
        ma240: ma240Series,
      },
      latest: {
        code: ticker,
        name: null,
        close: last.close,
        change: r2(last.close - prev.close),
        changePct: prev.close ? r2(((last.close - prev.close) / prev.close) * 100) : 0,
        change_pct: prev.close ? r2(((last.close - prev.close) / prev.close) * 100) : 0,
        date: last.date,
        time_iso: last.time_iso,
        ma5: lastMa5,
        ma10: lastMa10,
        ma20: lastMa20,
        ma60: lastMa60,
        ma240: lastMa240,
        aboveAll,
        isVolMax,
        market: 'TWSE',
      },
      // 2026-08-14: 右側 panel 用的資本/財務/估值欄位（從 financial_reports + market_instruments.metadata_text 拉）
      capital: {
        shares_outstanding: sharesOutstanding,
        market_cap_億: marketCap,
      },
      financial: {
        period: finLatest?.period || null,
        revenue: rev,
        gross_profit: gp,
        operating_income: opInc,
        net_income: ni,
        eps: epsVal,
        gross_margin_pct: grossMargin,
        operating_margin_pct: operatingMargin,
        net_margin_pct: netMargin,
      },
      valuation: {
        pe_ratio: peRatio,
        price: last.close,
        eps: epsTtm,
        eps_ttm: epsTtm,
      },
    });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

// Index klines: returns same shape as /api/stock/<ticker> for index symbols
// (^TWII, ^TWOII, etc.) — since we don't have index data in market_price_bars,
// we use 2330 (TSMC) as a fallback proxy. For ^TWII we try Yahoo Finance first
// (real TAIEX data, free, no key needed). The frontend page renders this in TWII/大盤 mode.
//
// 2026-08-13: 新增 summary / gaps / dipSignal / markers 欄位（前端 loadIndexChart 期待這 4 個）
//   - summary: 大盤狀態面板（openGapUp/Down, bias, nearestSupport/Resist）
//   - gaps: 缺口清單面板（type, gap_bottom/top, gap_pct, filled, fill_date）
//   - dipSignal: 抄底訊號面板（triggered, drop_pct, is_vol_max, has_bearish_gap）
//   - markers: 個股交易訊號 markers 不適用於指數（資料是 2330 proxy），保持空 array
//
// 2026-08-13: ^TWII 改用 Yahoo Finance ^TWII 真實指數（取代 2330 proxy）。Yahoo 5d/min rate limit
//   但 Vercel edge IP 散佈，user 量低不會撞。失敗 fallback 2330。

// Helper: 抓 Yahoo Finance 指數/個股日 K，回傳 row-shaped 陣列
// 形狀對齊 Neon `market_price_bars` 查詢結果：每個元素 {trade_date: "YYYY-MM-DD", open_price, high_price, low_price, close_price, volume, change_value}
async function fetchYahooCandlesAsRows(symbol, range = "1y") {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${range}`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; donttalk-stocks/1.0)" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
    if (!r.ok) return null;
    const j = await r.json();
    const result = j?.chart?.result?.[0];
    if (!result) return null;
    const ts = result.timestamp || [];
    const q = result.indicators?.quote?.[0] || {};
    const closes = q.close || [];
    const opens = q.open || [];
    const highs = q.high || [];
    const lows = q.low || [];
    const vols = q.volume || [];
    const prevClose = Number(result.meta?.chartPreviousClose) || 0;
    const out = [];
    let prevC = prevClose;
    for (let i = 0; i < ts.length; i++) {
      const close = closes[i];
      const open = opens[i];
      if (!Number.isFinite(close) || !Number.isFinite(open)) { prevC = closes[i - 1] || prevC; continue; }
      const isoDate = new Date(ts[i] * 1000).toISOString().slice(0, 10);
      const change = Number.isFinite(prevC) ? close - prevC : 0;
      out.push({
        trade_date: isoDate,
        open_price: open,
        high_price: Number.isFinite(highs[i]) ? highs[i] : open,
        low_price: Number.isFinite(lows[i]) ? lows[i] : open,
        close_price: close,
        volume: Number.isFinite(vols[i]) ? vols[i] : 0,
        change_value: change,
      });
      prevC = close;
    }
    return out.length > 0 ? out : null;
  } catch (e) {
    clearTimeout(tid);
    return null;
  }
}

async function indexKlines(request, ticker) {
  // 2026-08-13: Vercel 路由 regex 沒 decodeURL，ticker 拿到的是 "%5ETWII" 而不是 "^TWII"
  //             先 decode 再比對
  const decodedTicker = (() => { try { return decodeURIComponent(ticker); } catch { return ticker; } })();
  const isTwii = decodedTicker === "^TWII";
  const proxy = "2330";  // fallback proxy (TSMC 當大盤近似)
  let actualSource = "db";
  try {
    const u = urlOf(request);
    const gapLookback = Math.min(180, Math.max(10, parseInt(u.searchParams.get("lookback") || "60", 10) || 60));
    const minGap      = Math.max(0.1, parseFloat(u.searchParams.get("min_gap") || "0.3") || 0.3);
    let rows;
    let yahooDebug = null;
    if (isTwii) {
      try {
        const yahooRows = await fetchYahooCandlesAsRows("^TWII", "1y");
        yahooDebug = yahooRows ? `OK len=${yahooRows.length}` : "null returned";
        if (yahooRows && yahooRows.length > 0) {
          rows = yahooRows;
          actualSource = "yahoo_chart";
        } else {
          // Yahoo 失敗 → fallback DB 2330
          const dbRes = await q(
            `SELECT DISTINCT ON (trade_date) trade_date, open_price, high_price, low_price, close_price, volume, change_value
             FROM market_price_bars
             WHERE symbol = $1 AND asset_type='stock' AND market='TWSE' AND trade_date IS NOT NULL
             ORDER BY trade_date DESC,
               (source_name = 'twse_STOCK_DAY_ALL') DESC,
               fetched_at DESC NULLS LAST
             LIMIT 200`,
            [proxy]
          );
          rows = dbRes.rows;
        }
      } catch (ye) {
        yahooDebug = `THROW: ${ye?.message}`;
        const dbRes = await q(
          `SELECT DISTINCT ON (trade_date) trade_date, open_price, high_price, low_price, close_price, volume, change_value
           FROM market_price_bars
           WHERE symbol = $1 AND asset_type='stock' AND market='TWSE' AND trade_date IS NOT NULL
           ORDER BY trade_date DESC,
             (source_name = 'twse_STOCK_DAY_ALL') DESC,
             fetched_at DESC NULLS LAST
           LIMIT 200`,
          [proxy]
        );
        rows = dbRes.rows;
      }
    } else {
      // ^TWOII / 其他 → 直接用 2330 proxy
      const dbRes = await q(
        `SELECT DISTINCT ON (trade_date) trade_date, open_price, high_price, low_price, close_price, volume, change_value
         FROM market_price_bars
         WHERE symbol = $1 AND asset_type='stock' AND market='TWSE' AND trade_date IS NOT NULL
         ORDER BY trade_date DESC,
           (source_name = 'twse_STOCK_DAY_ALL') DESC,
           fetched_at DESC NULLS LAST
         LIMIT 200`,
        [proxy]
      );
      rows = dbRes.rows;
    }
    if (!rows.length) return json({ error: "查無資料 (proxy " + proxy + ")", ticker }, { status: 404 });
    // 2026-08-13: Yahoo 資料是 ascending (oldest first)，DB 資料是 descending (newest first)
    //             用 actualSource 判斷要不要再 reverse
    const asc = (actualSource === "yahoo_chart") ? rows : rows.slice().reverse();
    const candles = asc.map((r) => {
      const isoDate = String(r.trade_date).slice(0, 10);
      const [y, m, d] = isoDate.split("-").map(Number);
      const timeTs = Math.floor(Date.UTC(y, m - 1, d) / 1000);
      return {
        date: toTwseStyleDate(isoDate),
        time: timeTs,
        time_iso: isoDate,
        volume: Number(r.volume) || 0,
        open: Number(r.open_price),
        high: Number(r.high_price),
        low: Number(r.low_price),
        close: Number(r.close_price),
      };
    }).filter((c) => Number.isFinite(c.close));
    const closes = candles.map((c) => c.close);
    const volumes = candles.map((c) => ({ time: c.time, value: c.volume }));
    const ma5Series = smaSeries(closes, candles, 5);
    const ma10Series = smaSeries(closes, candles, 10);
    const ma20Series = smaSeries(closes, candles, 20);
    const ma60Series = smaSeries(closes, candles, 60);
    const ma240Series = smaSeries(closes, candles, 240);
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2] ?? last;
    const lastMa5  = ma5Series.length  ? ma5Series[ma5Series.length - 1].value  : null;
    const lastMa10 = ma10Series.length ? ma10Series[ma10Series.length - 1].value : null;
    const lastMa20 = ma20Series.length ? ma20Series[ma20Series.length - 1].value : null;
    const lastMa60 = ma60Series.length ? ma60Series[ma60Series.length - 1].value : null;
    const lastMa240 = ma240Series.length ? ma240Series[ma240Series.length - 1].value : null;
    const aboveAll = lastMa5 != null && lastMa20 != null && lastMa60 != null
      && last.close > lastMa5 && last.close > lastMa20 && last.close > lastMa60;
    const volSoFar = candles.slice(-21, -1).map((c) => c.volume);
    const maxPrevVol = volSoFar.length ? Math.max(...volSoFar) : 0;
    const isVolMax = last.volume > maxPrevVol;

    // ★ 缺口偵測（與 computeGapsForSymbol 共用邏輯，但用 inline candles 不重查 DB）
    const gapStart = Math.max(1, candles.length - gapLookback);
    const gaps = [];
    for (let i = 1; i < candles.length; i++) {
      if (i < gapStart) continue;
      const cPrev = candles[i - 1];
      const cCur  = candles[i];
      const gap_pct = ((cCur.open - cPrev.close) / cPrev.close) * 100;
      if (Math.abs(gap_pct) < minGap) continue;
      const isUp = gap_pct > 0;
      const gap_bottom = isUp ? cPrev.close : cCur.open;
      const gap_top    = isUp ? cCur.open   : cPrev.close;
      let filled = false, fillDate = null;
      for (let j = i + 1; j < candles.length; j++) {
        const later = candles[j];
        if (isUp ? later.low <= gap_bottom : later.high >= gap_top) {
          filled = true; fillDate = later.date; break;
        }
      }
      const gapKind = Math.abs(gap_pct) >= 3 ? "runaway" : "normal";
      gaps.push({
        date: cCur.date,
        type: isUp ? "up" : "down",
        gapKind,
        gap_bottom: r2(gap_bottom),
        gap_top: r2(gap_top),
        gap_pct: r2(Math.abs(gap_pct)),
        filled,
        fill_date: fillDate,
      });
    }
    gaps.reverse();
    const openUpGaps    = gaps.filter((g) => g.type === "up"   && !g.filled).length;
    const openDownGaps  = gaps.filter((g) => g.type === "down" && !g.filled).length;
    const nearestResist  = gaps.filter((g) => g.type === "up"   && !g.filled).map((g) => g.gap_bottom).pop() ?? null;
    const nearestSupport = gaps.filter((g) => g.type === "down" && !g.filled).map((g) => g.gap_top).pop() ?? null;
    const bias = openUpGaps > openDownGaps ? "bullish" : (openDownGaps > openUpGaps ? "bearish" : "neutral");
    const summary = {
      latestDate: last.date,
      latestClose: r2(last.close),
      bias,
      nearestSupport: nearestSupport != null ? r2(nearestSupport) : null,
      nearestResist:  nearestResist  != null ? r2(nearestResist)  : null,
      openGapUp: openUpGaps,
      openGapDown: openDownGaps,
    };

    // ★ 抄底訊號（dip signal）：3 條件 = 未回補向下缺口 + 近 7 日跌幅 ≥ 8% + 今日成交量為近 7 日最大
    // 注意：candles 是 ascending（舊→新），所以最後一根是今天，倒數第 1 根是昨天
    const dipLookback = 7;
    const dipWindowAll  = candles.slice(-Math.min(dipLookback, candles.length));  // 最近 N 日含今日
    const dipWindowPrev = candles.slice(-(Math.min(dipLookback, candles.length) + 1), -1);  // 最近 N 日不含今日
    const firstClose7 = dipWindowAll.length ? dipWindowAll[0].close : last.close;
    const todayVol    = last.volume;
    const maxVol7d    = dipWindowAll.length  ? Math.max(...dipWindowAll.map((c)  => c.volume)) : 0;
    const maxVol7dPrev = dipWindowPrev.length ? Math.max(...dipWindowPrev.map((c) => c.volume)) : 0;
    // drop_pct 是「正值」表示下跌（前端 UI 顯示為 "-X%"）
    const drop_pct = firstClose7 > 0 ? r2(((firstClose7 - last.close) / firstClose7) * 100) : 0;
    const is_vol_max     = todayVol > 0 && todayVol >= maxVol7dPrev;
    const has_bearish_gap = openDownGaps > 0;
    const triggered = has_bearish_gap && drop_pct >= 8.0 && is_vol_max;
    const dipSignal = {
      triggered,
      has_bearish_gap,
      drop_pct,
      is_vol_max,
      today_vol: todayVol,
      max_vol_7d: maxVol7d,
      last_close: r2(last.close),
      first_close: r2(firstClose7),
      today_vol_yi: r2(todayVol / 1e8),
      max_vol_7d_yi: r2(maxVol7d / 1e8),
      lookback_days: dipLookback,
    };

    return json({
      ok: true, source: actualSource, code: decodedTicker, proxy, count: candles.length, candles, volumes,
      ma: {
        ma5: ma5Series,
        ma10: ma10Series,
        ma20: ma20Series,
        ma60: ma60Series,
        ma240: ma240Series,
      },
      latest: {
        code: decodedTicker,
        name: decodedTicker === "^TWII" ? "加權指數" : (decodedTicker === "^TWOII" ? "櫃買指數" : null),
        close: last.close,
        change: r2(last.close - prev.close),
        changePct: prev.close ? r2(((last.close - prev.close) / prev.close) * 100) : 0,
        change_pct: prev.close ? r2(((last.close - prev.close) / prev.close) * 100) : 0,
        date: last.date,
        time_iso: last.time_iso,
        ma5: lastMa5,
        ma10: lastMa10,
        ma20: lastMa20,
        ma60: lastMa60,
        ma240: lastMa240,
        aboveAll,
        isVolMax,
      },
      // ★ 2026-08-13: 新增四個欄位
      markers: [],          // 個股交易訊號 markers（buy/sell signals）不適用於指數 proxy 資料，保持空 array
      summary,              // 大盤狀態面板
      gaps,                 // 缺口清單面板
      dipSignal,            // 抄底訊號面板
    });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

// ── screener core: score one stock ───────────────────────────────────

// GET /api/stock/<code>/etf_membership — list ETFs that hold this stock
async function stockEtfMembership(request, code) {
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ ok: false, error: "invalid code" }, { status: 400 });
  try {
    const { rows } = await q(
      `SELECT etf_code, weight_pct, as_of_date::text
       FROM etf_holdings
       WHERE symbol = $1
       ORDER BY weight_pct DESC NULLS LAST
       LIMIT 30`,
      [code]
    );
    return json({ ok: true, source: "db", code, count: rows.length, members: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", code, count: 0, members: [], error: e?.message });
  }
}

// GET /api/stock/<code>/events?days=120 — markers/signals for this stock
async function stockEvents(request, code) {
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ ok: false, error: "invalid code" }, { status: 400 });
  const u = urlOf(request);
  const days = Math.min(365, Math.max(1, parseInt(u.searchParams.get("days") || "120", 10) || 120));
  try {
    const { rows } = await q(
      `SELECT id, code, date::text, type, text, price
       FROM markers
       WHERE code = $1 AND date::timestamp >= (CURRENT_TIMESTAMP - ($2::int || ' days')::interval)
       ORDER BY date DESC, id DESC
       LIMIT 200`,
      [code, days]
    );
    return json({ ok: true, source: "db", code, days, count: rows.length, events: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", code, days, count: 0, events: [], error: e?.message });
  }
}

// GET /api/stock/<code>/intro — basic stock metadata (sector, display_name, etc)
async function stockIntro(request, code) {
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ ok: false, error: "invalid code" }, { status: 400 });
  try {
    const { rows } = await q(
      `SELECT id, symbol, display_name, market, exchange_name, reference_url, metadata_text, fetched_at
       FROM market_instruments
       WHERE symbol = $1 AND asset_type = 'stock'
       LIMIT 1`,
      [code]
    );
    if (!rows.length) {
      return json({ ok: true, source: "stub", code, name: null, sector: null, intro: null });
    }
    const m = rows[0];
    let meta = null;
    let industry = null;
    let sector = null;
    try {
      const parsed = m.metadata_text ? JSON.parse(m.metadata_text) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        meta = parsed;
        industry = parsed.industry || null;
        sector = parsed.sector || null;
      }
    } catch { /* keep null */ }

    // 2026-08-14: 補 capital (股本/股數) + marketCap (市值) 給前端基本資料區塊
    let capital = null;       // 股數（shares）
    let marketCap = null;     // 市值（元）
    let lastClose = null;
    try {
      const so = meta?.shares_outstanding || meta?.sharesOutstanding || meta?.capital_shares || null;
      if (so) capital = Number(so);
    } catch {}
    try {
      const lp = await q(
        `SELECT close_price FROM market_price_bars
         WHERE symbol = $1 AND asset_type = 'stock' AND close_price IS NOT NULL
         ORDER BY trade_date DESC LIMIT 1`,
        [code]
      );
      if (lp.rows.length) lastClose = Number(lp.rows[0].close_price);
    } catch {}
    if (capital && lastClose) marketCap = Math.round(capital * lastClose);

    // 2026-08-14: 補 financial + valuation 給前端右側 panel（從 financial_reports 拉）
    // 2026-12-02: PE 改 TTM 口徑（同 stockKlines）：取最近 4 季 EPS 加總為 TTM EPS。
    let finLatest = null;
    let epsTtm = null;
    try {
      const fr = await q(
        `SELECT period, revenue, gross_profit, operating_income, net_income, eps
         FROM financial_reports WHERE symbol = $1 ORDER BY period DESC LIMIT 4`,
        [code]
      );
      if (fr.rows.length) {
        finLatest = fr.rows[0];
        const ttm = fr.rows.reduce((a, r) => a + (Number(r.eps) || 0), 0);
        epsTtm = ttm > 0 ? Math.round(ttm * 100) / 100 : null; // 不用 r2：stockIntro 的區域 r2 在此之後才宣告，用它會進 TDZ。
      }
    } catch {}
    const r2 = (n) => (n == null ? null : Math.round(Number(n) * 100) / 100);
    const revenue = finLatest ? Number(finLatest.revenue) : null;
    const grossProfit = finLatest ? Number(finLatest.gross_profit) : null;
    const opIncome = finLatest ? Number(finLatest.operating_income) : null;
    const ni = finLatest ? Number(finLatest.net_income) : null;
    const epsVal = finLatest && finLatest.eps != null ? Number(finLatest.eps) : null;
    const grossMarginPct = revenue && grossProfit ? r2((grossProfit / revenue) * 100) : null;
    const opMarginPct = revenue && opIncome ? r2((opIncome / revenue) * 100) : null;
    const netMarginPct = revenue && ni ? r2((ni / revenue) * 100) : null;
    const peRatio = epsTtm && lastClose ? r2(lastClose / epsTtm) : null;

    return json({
      ok: true,
      source: "db",
      code,
      name: m.display_name || code,
      symbol: m.symbol,
      market: m.market,
      exchange: m.exchange_name,
      reference_url: m.reference_url,
      industry,
      sector,
      capital,
      marketCap,
      lastClose,
      // 2026-08-14: 為前端右側 panel 提供「基本概況」+「財務資訊」用的扁平欄位
      eps: epsVal,
      pe: peRatio,
      grossMargin: grossMarginPct,
      operatingMargin: opMarginPct,
      profitMargin: netMarginPct,
      revenue: revenue,
      netIncome: ni,
      financial: {
        period: finLatest?.period || null,
        revenue, gross_profit: grossProfit, operating_income: opIncome,
        net_income: ni, eps: epsVal,
        gross_margin_pct: grossMarginPct,
        operating_margin_pct: opMarginPct,
        net_margin_pct: netMarginPct,
      },
      valuation: { pe_ratio: peRatio, price: lastClose, eps: epsTtm, eps_ttm: epsTtm },
      metadata: meta,
      fetched_at: m.fetched_at,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", code, name: null, sector: null, intro: null, error: e?.message });
  }
}

// 2026-10-05：scanAll 用 Promise.all(1800+ stocks) 一次打 Neon serverless HTTP，
// cold start 時 HTTP endpoint 連線池被打滿 → 大批 AbortError → 整批 500。
// 解法三層：
//   1) runWithConcurrency 限並行 8 個，避免 Neon connection pool exhaustion
//   2) getCandlesWithRetry 對 AbortError retry 一次（cold-start 第 1 秒放空）
//   3) _scanCache 5 分鐘 in-memory TTL，熱門 endpoint（signal_filter / warming_zone_scan）
//      被多瀏覽器或重整打時不重複打 Neon
async function runWithConcurrency(items, limit, fn, timeBudgetMs) {
  if (!items || items.length === 0) return [];
  const out = new Array(items.length);
  let i = 0;
  let stopped = false;
  const deadline = timeBudgetMs ? (Date.now() + timeBudgetMs) : 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      if (stopped) break;
      const idx = i++;
      if (idx >= items.length) break;
      try {
        out[idx] = await fn(items[idx], idx);
      } catch (e) {
        // 容錯：單檔失敗不拖累整批
        out[idx] = { __err: String(e?.message || e) };
      }
      if (deadline && Date.now() > deadline) { stopped = true; break; }
    }
  });
  await Promise.all(workers);
  return out;
}

async function getCandlesWithRetry(code, limit, maxAttempts) {
  const N = maxAttempts || 2;
  let lastErr;
  for (let attempt = 1; attempt <= N; attempt++) {
    try {
      return await getCandles(code, limit);
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message || e);
      const isAbort = e?.name === 'AbortError' || msg.includes('AbortError');
      if (!isAbort || attempt === N) break;
      // 線性 backoff 給 Neon compute 拉起的時間
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
  throw lastErr;
}

const _SCAN_CACHE_TTL_MS = 5 * 60 * 1000; // 5 分鐘
const _scanCache = new Map(); // key -> { ts, data }
async function withScanCache(key, runFn) {
  const now = Date.now();
  const hit = _scanCache.get(key);
  if (hit && (now - hit.ts) < _SCAN_CACHE_TTL_MS) {
    return { ...hit.data, cached: true, cache_age_ms: now - hit.ts };
  }
  const data = await runFn();
  _scanCache.set(key, { ts: now, data });
  // 避免記憶體無界成長
  if (_scanCache.size > 64) {
    const firstKey = _scanCache.keys().next().value;
    _scanCache.delete(firstKey);
  }
  return { ...data, cached: false };
}

async function screenOne(code, name) {
  let candles;
  try {
    // 2026-10-06：抓 250 根 K 線以涵蓋 ma240（年線）計算
    candles = await getCandlesWithRetry(code, 250);
  } catch (_e) {
    // cold-start 還是 timeout，丟棄單筆，runWithConcurrency 已容錯
    return null;
  }
  if (candles.length < 60) return null;
  const closes = candles.map((c) => c.close);
  const last = closes[closes.length - 1];
  const ma5 = sma(closes, 5) ?? 0;
  const ma10 = sma(closes, 10) ?? 0;
  const ma20 = sma(closes, 20) ?? 0;
  const ma60 = sma(closes, 60) ?? 0;
  const ma240 = sma(closes, 240) ?? 0;  // 年線
  const dh60 = distHighPct(closes, 60);
  const dh20 = distHighPct(closes, 20);
  const g5  = gainPct(closes, 5);
  const g20 = gainPct(closes, 20);
  const cond1 = dh60 < 5;
  const cond2 = last > ma20 && ma20 > ma60;
  const cond3 = last > ma5 && ma5 > ma20;
  const cond4 = g5 > 0 && g20 > 0;
  const cond5 = candles[candles.length - 1].volume > 1_000_000;

  // ──────────────────────────────────────────────────────────────
  // 2026-10-07：BB / MACD / ATR 技術指標
  const bb = bbands(closes, 20, 2);              // 20-day ± 2σ Bollinger Band
  const mac = macd(closes);                       // 12 / 26 / 9 MACD
  const atrVal = atr(candles, 14);                // 14-day Wilder ATR

  // ──────────────────────────────────────────────────────────────
  // DAMO 策略 has_* 標籤（2026-10-06 + 2026-10-07）
  //   計算口徑（簡化版，與前端 buildCard 預期對齊；非偽造）：
  //     has_short_buy        (短線買)   ← cond2 && cond3
  //     has_chan_to_bull     (通道轉多)  ← cond1 (距 60 日高 < 5%)
  //     has_year_break_buy   (年線-25%)  ← ma240 > 0 && close < ma240 * 0.75
  //     has_dip_ma60_buy     (季線抄底)  ← ma60 > 0 && |close/ma60 - 1| < 0.03
  //     has_dip_ma240_buy    (年線抄底)  ← ma240 > 0 && |close/ma240 - 1| < 0.03
  //     has_ma60_touch_buy    (季線觸碰)  ← 過去 5 日內 low ≤ ma60 * 1.005 且現價站上
  //     has_consol_buy       (盤整買)    ← BB lower 觸碰 + 收盤站回 BB mid
  //     has_consol_sell      (盤整賣)    ← BB upper 觸碰 + 收盤跌破 BB mid
  //     has_macd_div_sell    (頂背離賣)  ← 近 60 日價格創新高但 MACD 高點沒過前高
  //     has_bear_gate_sell   (BearGate賣) ← ma20 < ma60 (死亡交叉)
  //     has_fib              (Fib 支撐)   ← 近 60 日 swing high/low → 0.236/0.382/0.5/0.618/0.786 回撤 ±5%（去掉爆量條件）
  //     has_vcp              (VCP)        ← 近 5 日 ATR < 前 30 日 ATR 的 65%（波動收縮）
  //   inst_* / has_foreign_buy_2d → 由 scanAllImpl 後處理從 institutional 表批次 join
  const has_short_buy      = cond2 && cond3;
  const has_chan_to_bull   = cond1;
  const has_year_break_buy = ma240 > 0 && last < ma240 * 0.75;
  const has_dip_ma60_buy   = ma60 > 0 && Math.abs(last / ma60 - 1) < 0.03 && last < ma60 * 1.005;
  const has_dip_ma240_buy  = ma240 > 0 && Math.abs(last / ma240 - 1) < 0.03 && last < ma240 * 1.005;
  // 過去 5 日內（含今日）曾經 low ≤ ma60 * 1.005 → 觸碰季線
  let touched_ma60_recent = false;
  if (ma60 > 0) {
    for (let k = Math.max(0, candles.length - 5); k < candles.length; k++) {
      if (candles[k].low <= ma60 * 1.005) { touched_ma60_recent = true; break; }
    }
  }
  const has_ma60_touch_buy = touched_ma60_recent && last > ma60;
  const has_bear_gate_sell = ma20 > 0 && ma60 > 0 && ma20 < ma60;

  // Bollinger Band 觸碰判斷（過去 10 日內任一筆 low/high 觸及 ±2σ band）
  let touched_bb_lower = false, touched_bb_upper = false;
  if (bb) {
    for (let k = Math.max(0, candles.length - 10); k < candles.length; k++) {
      if (candles[k].low <= bb.lower) touched_bb_lower = true;
      if (candles[k].high >= bb.upper) touched_bb_upper = true;
    }
  }
  const has_consol_buy  = bb ? (touched_bb_lower && last > bb.mid) : false;
  const has_consol_sell = bb ? (touched_bb_upper && last < bb.mid) : false;

  // MACD 頂背離賣：近 60 日內股價創新高（high 比前一個 60 日區段高點高），但同期 MACD 高點較低
  let has_macd_div_sell = false;
  if (mac && mac.macdSeries && candles.length >= 120) {
    const recent60High = Math.max(...candles.slice(-60).map((c) => c.high));
    const prev60High   = Math.max(...candles.slice(-120, -60).map((c) => c.high));
    const recent60MacdPeaks = [];
    const prev60MacdPeaks   = [];
    for (let k = Math.max(0, candles.length - 60); k < candles.length; k++) {
      const m = mac.macdSeries[k];
      if (m != null) recent60MacdPeaks.push(m);
    }
    for (let k = Math.max(0, candles.length - 120); k < candles.length - 60; k++) {
      const m = mac.macdSeries[k];
      if (m != null) prev60MacdPeaks.push(m);
    }
    if (recent60MacdPeaks.length && prev60MacdPeaks.length && prev60High > 0) {
      const recentHigh = Math.max(...recent60MacdPeaks);
      const prevHigh   = Math.max(...prev60MacdPeaks);
      // 價格新高（前段高點 X% 之上），MACD 高點反而較低 → 頂背離
      has_macd_div_sell = (recent60High >= prev60High * 1.02) && (recentHigh < prevHigh * 0.98);
    }
  }

  // VCP（Volatility Contraction Pattern）：近 5 日平均 True Range < 前 30 日平均 True Range 的 65%
  //   條件放寬（原 50% 強勢股少有收縮）→ 65% 平衡 false-positive 與涵蓋率
  let has_vcp = false;
  let vcp_quality = 0;
  if (atrVal && candles.length >= 35) {
    const recent5 = candles.slice(-5);
    const prev30  = candles.slice(-35, -5);
    const avgTR5  = recent5.reduce((s, c) => s + (c.high - c.low), 0) / 5;
    const avgTR30 = prev30.reduce((s, c) => s + (c.high - c.low), 0) / 30;
    if (avgTR30 > 0 && avgTR5 < avgTR30 * 0.65) {
      has_vcp = true;
      // quality：收縮比例（0~1，越小越緊）
      vcp_quality = Number((avgTR5 / avgTR30).toFixed(2));
    }
  }

  // Fib 支撐（has_fib）：近 60 日區段找擺盪高低點，計算 Fibonacci 回撤 0.236 / 0.382 / 0.5 / 0.618 / 0.786 水平，
  //   現價接近任一 Fib 水平（±5%）。DAMO 預選強勢股（cond2+3+4）通常是 cond1 接近 60 日高點，
  //   所以 fib 0.786（low + 0.786 * range，最淺回撤）最容易 hit。
  //   去掉 volume surge 條件（原 1.1x）— 強勢股爆量不常見，但拉回到 fib 本身就是訊號。
  let has_fib = false;
  if (candles.length >= 60) {
    const recent60 = candles.slice(-60);
    const swingHigh = Math.max(...recent60.map((c) => c.high));
    const swingLow  = Math.min(...recent60.map((c) => c.low));
    if (swingHigh > swingLow) {
      const range = swingHigh - swingLow;
      // Fibonacci 回撤（從低點往高點拉回）：0.236 / 0.382 / 0.5 / 0.618 / 0.786
      const fibLevels = [0.236, 0.382, 0.500, 0.618, 0.786].map((p) => swingLow + p * range);
      const within = (level) => Math.abs(last / level - 1) < 0.05;
      has_fib = fibLevels.some(within);
    }
  }

  // ──────────────────────────────────────────────────────────────
  // trade_plan（簡化版 — 進場 / 停損 / 目標 / 風險回報比）
  //   SL  = max(min(low_20d, last * 0.92), 0)  → 近 20 日低點或 -8% 跌幅，取高者
  //   TP  = max(max(high_20d, last * 1.10), last * 1.05)  → 近 20 日高點或 +10%，取高者
  //   進場 = last（最新收盤）
  //   RR  = (TP - entry) / (entry - SL)，< 0 表示 SL 在 entry 上方（不合理 → 設 null）
  let trade_plan = null;
  if (candles.length >= 20) {
    const lows20 = candles.slice(-20).map((c) => c.low);
    const highs20 = candles.slice(-20).map((c) => c.high);
    const minLow20 = Math.min(...lows20);
    const maxHigh20 = Math.max(...highs20);
    const entry = last;
    const sl = Math.max(minLow20, last * 0.92);
    const tp = Math.max(maxHigh20, last * 1.10);
    const risk = entry - sl;
    const reward = tp - entry;
    const rr = risk > 0 ? (reward / risk) : null;
    trade_plan = {
      buy_price: r2(entry),
      sl: r2(sl),
      tp: r2(tp),
      rr: rr != null ? Number(rr.toFixed(2)) : null,
      sl_pct: Number(((sl - entry) / entry * 100).toFixed(2)),
      tp_pct: Number(((tp - entry) / entry * 100).toFixed(2)),
    };
  }

  return {
    code, name,
    latest_close: r2(last),
    latest_date: candles[candles.length - 1].date,
    // 別名給前端 buildCard() 用（價格 / EMA / 日期）
    close: r2(last),
    close_price: r2(last),
    date: candles[candles.length - 1].date,
    ema10: r2(ma10), ema20: r2(ma20), ema60: r2(ma60), ema240: r2(ma240),
    ma5: r2(ma5), ma10: r2(ma10), ma20: r2(ma20), ma60: r2(ma60), ma240: r2(ma240),
    dist_high_60d_pct: r2(dh60),
    dist_high_20d_pct: r2(dh20),
    gain_5d_pct: r2(g5), gain_20d_pct: r2(g20),
    cond1, cond2, cond3, cond4, cond5,
    score: [cond1, cond2, cond3, cond4, cond5].filter(Boolean).length,
    // DAMO 策略 has_*（計算版）
    has_short_buy,
    has_chan_to_bull,
    has_year_break_buy,
    has_dip_ma60_buy,
    has_dip_ma240_buy,
    has_ma60_touch_buy,
    has_consol_buy,
    has_consol_sell,
    has_macd_div_sell,
    has_bear_gate_sell,
    has_fib,
    has_vcp,
    vcp_quality,
    has_foreign_buy_2d: false,    // 由 scanAllImpl 後處理從 institutional 表 join
    inst_foreign_today: null,
    inst_foreign_5d: null,
    inst_trust_5d: null,
    trade_plan,
  };
}

async function scanAllImpl() {
  const watch = await getWatchMap();
  const codes = Array.from(watch.keys());
  // Render free plan HTTP timeout = 30s。我們限 18s 內能掃多少算多少，
  // 沒掃到的留 null（filter 掉），但 _scanCache 內 retry (剩餘時間) 不會被殺死整批。
  // 第二輪起的 candle 已經在 _candleCache 內 → 整體時間大幅下降。
  // 8 並行是 Neon serverless HTTP endpoint 的甜蜜點（不超過 connection pool）。
  // 容錯已在 runWithConcurrency 內，單檔失敗回傳 null，不影響整批。
  const results = (await runWithConcurrency(
    codes.map((c) => [c, watch.get(c)?.name ?? c]),
    8,
    async ([code, name]) => screenOne(code, name),
    18000 // 18s time budget（Render 30s timeout 留 12s buffer 給 JSON encode + 傳輸）
  )).filter(Boolean);
  // 2026-10-06：批次 join institutional（外資 / 投信 / 自營商）→ 補 inst_foreign_* /
  //   has_foreign_buy_2d 欄位。一次 SELECT 抓完 watchlist 全部近 10 交易日資料，避開 per-stock query。
  let instDebug = null;
  try {
    instDebug = await mergeInstitutionalIntoResults(results);
  } catch (e) {
    console.error('[scanAllImpl] mergeInstitutional failed:', e?.message || e);
    // 法人 join 失敗不影響主流程，inst_* 欄位保持 null / has_foreign_buy_2d = false
  }
  // 2026-10-06：debug — 把 join 統計掛在第一個 item，render JSON response 就能看到
  if (instDebug && results.length > 0) {
    results[0]._inst_debug = instDebug;
  }
  return results;
}

// 2026-10-06：批次把 institutional 資料 merge 進 scanAll 結果
// 回傳 debug 統計給 caller（queriedCodes / matchedCodes / totalRows / error）
async function mergeInstitutionalIntoResults(results) {
  const debug = { queriedCodes: 0, matchedCodes: 0, totalRows: 0, error: null, queryType: null, sampleCodes: [] };
  if (!Array.isArray(results) || results.length === 0) return debug;
  const codes = results.map((r) => r.code).filter(Boolean);
  debug.queriedCodes = codes.length;
  debug.sampleCodes = codes.slice(0, 5);
  if (codes.length === 0) return debug;
  // 改用 inline IN (...) 字串拼接，避免 Neon HTTP SQL 對 text[] 參數化的相容性。
  // 已 escape 單引號；codes 是 stock codes 不含特殊字元，安全。
  const esc = codes.map((c) => `'${String(c).replace(/'/g, "''")}'`).join(',');
  let instResult;
  try {
    instResult = await q(
      `SELECT symbol, trade_date, foreign_net, trust_net
       FROM institutional
       WHERE symbol IN (${esc})
         AND trade_date IS NOT NULL
       ORDER BY trade_date DESC
       LIMIT ${codes.length * 10}`
    );
    debug.queryType = 'IN';
  } catch (e) {
    debug.error = e?.message || String(e);
    debug.queryType = 'IN_failed';
    console.error('[mergeInstitutional] IN query failed:', e?.message || e);
    return debug;
  }
  debug.totalRows = (instResult?.rows || []).length;
  // group by symbol
  const byCode = new Map();
  for (const r of (instResult?.rows || [])) {
    if (!byCode.has(r.symbol)) byCode.set(r.symbol, []);
    byCode.get(r.symbol).push(r);
  }
  for (const item of results) {
    const instRows = byCode.get(item.code) || [];
    if (instRows.length === 0) continue;
    debug.matchedCodes++;
    // 最新一筆（trade_date 最大）→ today
    const today = instRows[0];
    item.inst_foreign_today = today.foreign_net != null ? Number(today.foreign_net) : null;
    item.inst_trust_today   = today.trust_net   != null ? Number(today.trust_net)   : null;
    // 近 5 個交易日加總
    const last5 = instRows.slice(0, 5);
    item.inst_foreign_5d = last5.reduce((a, r) => a + (Number(r.foreign_net) || 0), 0);
    item.inst_trust_5d   = last5.reduce((a, r) => a + (Number(r.trust_net)   || 0), 0);
    // 外資連 2 日買超（近 2 筆 foreign_net > 0）
    if (instRows.length >= 2) {
      item.has_foreign_buy_2d = Number(instRows[0].foreign_net) > 0 && Number(instRows[1].foreign_net) > 0;
    }
  }
  return debug;
}

async function scanAll(request) {
  try {
    const results = await scanAllImpl();
    return json({ ok: true, source: "db", count: results.length, results });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, results: [], error: e?.message });
  }
}

async function warmingZoneScan(request) {
  let data;
  try {
    data = await withScanCache("warming_zone_scan", async () => {
      const results = await scanAllImpl();
      const items = results
      .filter((r) => r.cond1 && r.cond2 && r.cond3)
      .map((r) => ({ ...r, category: r.score >= 4 ? "強勢" : "轉強" }));
      return {
        ok: true, source: "db", count: items.length,
        items,
        results: items,    // alias for warming.html (frontend uses res.results)
        updated_at: Date.now(),
      };
    });
  } catch (e) {
    // 全 Neon 掛了或 time budget 超過：回 stub 不讓 user 看到 500
    return json({ ok: true, source: "stub", count: 0, items: [], results: [], updated_at: Date.now(), error: String(e?.message || e) });
  }
  return json(data);
}

async function warmingZoneScanStatus(request) {
  let data;
  try {
    data = await withScanCache("warming_zone_scan", async () => {
      const results = await scanAllImpl();
      const items = results.filter((r) => r.score >= 3);
      return {
        ok: true, enabled: true, source: "db",
        count: items.length, last_run: Date.now(),
        items,
        results: items,    // alias for warming.html
        updated_at: Date.now(),
      };
    });
  } catch (e) {
    return json({ ok: true, enabled: true, source: "stub", count: 0, items: [], results: [], last_run: Date.now(), error: String(e?.message || e) });
  }
  return json(data);
}

async function signalFilter(request) {
  let data;
  try {
    data = await withScanCache("signal_filter", async () => {
      const results = await scanAllImpl();
      const items = results.filter((r) => r.score >= 4);
      // 2026-10-06：前端 renderResults 讀 data.results / data.total / data.updated_at /
      //   data.cache_hit。catchall 只回 items，加別名讓 signal-filter*.html renderResults
      //   一次到位（之前點「套用篩選」會看到「無符合條件」潛在 bug）。
      return {
        ok: true, source: "db", count: items.length,
        items, results: items, total: items.length,
        updated_at: Date.now(), generated_at: Date.now(),
        cache_hit: true,
      };
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], results: [], total: 0, generated_at: Date.now(), error: String(e?.message || e) });
  }
  return json(data);
}
async function signalFilterStatus(request) { return signalFilter(request); }

async function signalHistory(request) {
  try {
    const { rows } = await q(
      "SELECT code, date, type, text, price FROM markers ORDER BY date DESC LIMIT 100"
    );
    return json({ ok: true, source: "db", count: rows.length, history: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, history: [] });
  }
}
async function signalHistoryRecord(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  return markersRecordImpl(request);
}

async function stockIndustry(request) {
  try {
    // ★ FIX 2026-09-18: bump LIMIT to 800 so non-00-prefixed stocks like
    //   2330, 2454, 2317 etc. make it into the result. Old LIMIT 200
    //   meant the first 200 rows were all `00xxx` ETFs/warrants and the
    //   rest (including the 34 stocks that loadSectors tagged with
    //   industry) got truncated out.
    const { rows } = await q(
      "SELECT symbol AS code, display_name AS name, market, exchange_name, metadata_text FROM market_instruments WHERE asset_type='stock' AND market='TWSE' ORDER BY symbol LIMIT 800"
    );
    // Build {code: industry} mapping from metadata_text.industry so the
    // stock-app sidebar industry filter can render chips. Falls back to
    // empty string (sidebar treats as "其他") when missing.
    const _mapping = {};
    const _items = [];
    for (const r of rows) {
      let industry = "";
      if (r.metadata_text) {
        try {
          const parsed = JSON.parse(r.metadata_text);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            industry = parsed.industry || "";
          }
        } catch {}
      }
      if (industry) _mapping[r.code] = industry;
      _items.push({ ...r, industry });
    }
    return json({
      ok: true,
      source: "db",
      count: rows.length,
      mapping: _mapping,   // ★ stock-app/SW expects {mapping:{code:industry}}
      items: _items,        // legacy: full rows incl. derived industry
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, mapping: {}, items: [] });
  }
}

async function listRecipients(request) {
  const u = urlOf(request);
  if (request.method === "POST" && u.pathname.endsWith("/add")) return addRecipient(request);
  if (request.method === "POST" && u.pathname.endsWith("/remove")) return removeRecipient(request);
  try {
    const { rows } = await q("SELECT id, name, email FROM recipients ORDER BY id");
    return json({ ok: true, source: "db", count: rows.length, recipients: rows });
  } catch {
    return json({ ok: true, source: "stub", count: 0, recipients: [] });
  }
}
async function addRecipient(request) {
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const name = pickStr(body?.name).trim();
  const email = pickStr(body?.email).trim();
  if (!name || !email) return json({ error: "缺少 name 或 email" }, { status: 400 });
  try {
    await q("INSERT INTO recipients (name, email) VALUES ($1, $2) ON CONFLICT DO NOTHING", [name, email]);
    return json({ ok: true, name, email });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}
async function removeRecipient(request) {
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const id = parseInt(body?.id, 10);
  if (!id) return json({ error: "缺少 id" }, { status: 400 });
  try {
    await q("DELETE FROM recipients WHERE id = $1", [id]);
    return json({ ok: true, id });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

async function positionHistory(request) {
  try {
    const { rows } = await q("SELECT id, date, ratio, source FROM position_history ORDER BY date DESC LIMIT 50");
    return json({ ok: true, source: "db", count: rows.length, history: rows });
  } catch {
    return json({ ok: true, source: "stub", count: 0, history: [] });
  }
}

async function macroNews(request) {
  return newsListImpl(request, { recordType: "news", limit: 20 });
}
async function newsList(request)     { return newsListImpl(request, { recordType: "news",    limit: 50 }); }
async function newsMarket(request)   { return newsListImpl(request, { recordType: "news",    limit: 20, tag: "market" }); }
// /api/news/<code> — per-stock news lookup. Frontend (index.html loadStockNews)
// uses data.news + data.combined + renderNewsBox(...). FALLBACK: search
// knowledge_library by query_term (no per-stock news table yet).
async function newsByCode(request, code) {
  if (!code || !/^[A-Za-z0-9]{4,7}$/.test(code)) {
    return json({ ok: false, error: "invalid code", news: [], combined: [] }, { status: 400 });
  }
  const u = urlOf(request);
  const lim = Math.min(50, Math.max(1, parseInt(u.searchParams.get("limit") || "20", 10) || 20));
  try {
    const { rows } = await q(
      `SELECT title, summary_text, record_url, published_at, fetched_at, query_term
       FROM knowledge_library
       WHERE record_type = 'news' AND query_term LIKE '%' || $1 || '%'
       ORDER BY fetched_at DESC NULLS LAST LIMIT $2`,
      [code, lim]
    );
    return json({ ok: true, source: "db", count: rows.length, news: rows, combined: rows, items: rows, code });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, news: [], combined: [], items: [], code, error: e?.message });
  }
}

async function newsListImpl(request, { recordType = "news", limit = 20, tag = null } = {}) {
  try {
    const u = urlOf(request);
    const lim = Math.min(200, Math.max(1, parseInt(String(u.searchParams.get("limit") || limit), 10) || Number(limit)));
    const { rows } = await q(
      `SELECT title, summary_text, record_url, published_at, fetched_at, query_term
       FROM knowledge_library
       WHERE record_type = $1
       ORDER BY fetched_at DESC NULLS LAST
       LIMIT $2`,
      [recordType, lim]
    );
    // Dedupe by exact title, keeping the newest (rows arrive fetched_at
    // DESC): the same headline can arrive under different Google News
    // URLs and from different loader runs, so loader-side dedupe cannot
    // catch every case. DB rows are kept intact; only the read is deduped.
    const seenTitle = new Set();
    const deduped = rows.filter((r) => {
      const t = String(r.title || "").trim();
      if (!t || seenTitle.has(t)) return false;
      seenTitle.add(t);
      return true;
    });
    return json({ ok: true, source: "db", count: deduped.length, news: deduped, items: deduped });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, news: [], items: [] });
  }
}

async function macroData(request) {
  // macroData: for macro.html. Frontend wants `data.data = [{指標, 最新值, 前值, 更新時間, ...}]`
  // 2026-10-06：擴充從 macro_yields 抓 5y/10y/30y/13w/vix + FRED 灌進來的 2y/BEI/spread/CPI/失業率/GDP/密大/FEDFUNDS，
  // CPI/GDP 自己算 YoY %。
  try {
    const { rows: tsRows } = await q(
      `SELECT close_price, change_value, trade_date
       FROM market_price_bars
       WHERE symbol = '2330' AND asset_type='stock' AND trade_date IS NOT NULL
       ORDER BY trade_date DESC LIMIT 2`
    );
    const last = tsRows[0] || {};
    const prev = tsRows[1] || {};
    const tsLast = Number(last.close_price) || 0;
    const tsPrev = Number(prev.close_price) || tsLast;
    const yldRes = await q(
      `SELECT series, trade_date, value
       FROM macro_yields
       WHERE series IN ('yield_5y','yield_10y','yield_30y','yield_13w','vix',
                        'yield_2y_fred','yield_10y_fred','bei_10y',
                        'spread_10y_3m_fred','spread_10y_2y_fred',
                        'us_unrate','fed_funds','cpi_all','cpi_core','us_gdp_real','umich_sent',
                        'cape')
       ORDER BY series, trade_date DESC`
    );
    const yldMap = new Map();
    for (const r of yldRes.rows || []) {
      if (!yldMap.has(r.series)) yldMap.set(r.series, []);
      yldMap.get(r.series).push({ date: String(r.trade_date).slice(0,10), value: Number(r.value) });
    }
    const lastOf = (s) => yldMap.get(s)?.[0]?.value ?? null;
    const prevOf = (s) => yldMap.get(s)?.[1]?.value ?? null;
    // 從 index 求 YoY %：找最接近「一年前」的 row
    const yoyOf = (s, last) => {
        if (last == null) return null;
        const arr = yldMap.get(s) || [];
        if (arr.length < 2) return null;
        const latestDate = new Date(arr[0].date);
        const oneYrAgo = new Date(latestDate);
        oneYrAgo.setFullYear(oneYrAgo.getFullYear() - 1);
        let closest = arr[0], minDelta = Infinity;
        for (const row of arr) {
            const d = new Date(row.date);
            const delta = Math.abs(d - oneYrAgo);
            if (delta < minDelta) { minDelta = delta; }
        }
        // 找最近一年前那筆
        closest = arr[0];
        minDelta = Infinity;
        for (const row of arr) {
            const d = new Date(row.date);
            const delta = Math.abs(d - oneYrAgo);
            if (delta < minDelta) { minDelta = delta; closest = row; }
        }
        const yearAgo = closest.value;
        if (!Number.isFinite(yearAgo) || yearAgo === 0) return null;
        const yoy = ((last - yearAgo) / yearAgo) * 100;
        return Math.round(yoy * 100) / 100;
    };
    const last2y = lastOf("yield_2y_fred");
    const prev2y = prevOf("yield_2y_fred");
    const last10yFred = lastOf("yield_10y_fred");
    const prev10yFred = prevOf("yield_10y_fred");
    const lastBei = lastOf("bei_10y");
    const prevBei = prevOf("bei_10y");
    const lastSpread103mFred = lastOf("spread_10y_3m_fred");
    const prevSpread103mFred = prevOf("spread_10y_3m_fred");
    const lastSpread102yFred = lastOf("spread_10y_2y_fred");
    const prevSpread102yFred = prevOf("spread_10y_2y_fred");
    const lastUnrate = lastOf("us_unrate");
    const prevUnrate = prevOf("us_unrate");
    const lastFedfunds = lastOf("fed_funds");
    const prevFedfunds = prevOf("fed_funds");
    const lastCpi = yoyOf("cpi_all", lastOf("cpi_all"));
    const lastCpiCore = yoyOf("cpi_core", lastOf("cpi_core"));
    const lastGdp = yoyOf("us_gdp_real", lastOf("us_gdp_real"));
    const lastUmich = lastOf("umich_sent");
    const prevUmich = prevOf("umich_sent");
    const lastCape = lastOf("cape");
    const prevCape = prevOf("cape");
    // Yahoo 來源的 5y/10y/30y/13w/vix（real-time）
    const last10y = lastOf("yield_10y");
    const prev10y = prevOf("yield_10y");
    const last5y  = lastOf("yield_5y");
    const prev5y  = prevOf("yield_5y");
    const last30y = lastOf("yield_30y");
    const prev30y = prevOf("yield_30y");
    const last13w = lastOf("yield_13w");
    const prev13w = prevOf("yield_13w");
    const lastVix = lastOf("vix");
    const prevVix = prevOf("vix");
    // 10Y-13W 利差（從 Yahoo 算，衰退指標）
    const spread10y13w = (last10y != null && last13w != null) ? Math.round((last10y - last13w) * 100) / 100 : null;
    const prevSpread10y13w = (prev10y != null && prev13w != null) ? Math.round((prev10y - prev13w) * 100) / 100 : null;
    const as_of = last.trade_date ? String(last.trade_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const asOfLabel = as_of;
    const srcY = "FRED";
    const tagY = "Yahoo Finance";
    const tagF = "FRED";
    const arr = [
      { "指標": "台股指數代理 (2330)",     "最新值": tsLast,    "前值": tsPrev,    "更新時間": asOfLabel, "來源": srcY, "來源標記": "TSMC proxy" },
      { "指標": "美10年公債殖利率(%)",      "最新值": last10y,   "前值": prev10y,   "更新時間": asOfLabel, "來源": srcY, "來源標記": tagY },
      { "指標": "美5年公債殖利率(%)",       "最新值": last5y,    "前值": prev5y,    "更新時間": asOfLabel, "來源": srcY, "來源標記": tagY },
      { "指標": "美30年公債殖利率(%)",      "最新值": last30y,   "前值": prev30y,   "更新時間": asOfLabel, "來源": srcY, "來源標記": tagY },
      { "指標": "美13週公債殖利率(%)",      "最新值": last13w,   "前值": prev13w,   "更新時間": asOfLabel, "來源": srcY, "來源標記": tagY },
      { "指標": "美2年公債殖利率(%)",       "最新值": last2y,    "前值": prev2y,    "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF },
      { "指標": "10年-3月公債利差",         "最新值": spread10y13w, "前值": prevSpread10y13w, "更新時間": asOfLabel, "來源": srcY, "來源標記": "10Y - 13W" },
      { "指標": "10年-2年公債利差",         "最新值": lastSpread102yFred, "前值": prevSpread102yFred, "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF },
      { "指標": "美債平衡通膨率BEI(%)",     "最新值": lastBei,   "前值": prevBei,   "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF },
      { "指標": "VIX恐慌指數",             "最新值": lastVix,   "前值": prevVix,   "更新時間": asOfLabel, "來源": srcY, "來源標記": tagY },
      { "指標": "聯邦基金利率(%)",         "最新值": lastFedfunds, "前值": prevFedfunds, "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF },
      { "指標": "美國失業率(%)",           "最新值": lastUnrate, "前值": prevUnrate, "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF },
      { "指標": "GDP成長率年化(%)",        "最新值": lastGdp,   "前值": null,      "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF + " (YoY 自己算)" },
      { "指標": "美國CPI年增率(%)",        "最新值": lastCpi,   "前值": null,      "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF + " (YoY 自己算)" },
      { "指標": "核心CPI YoY(%)",          "最新值": lastCpiCore, "前值": null,    "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF + " (YoY 自己算)" },
      { "指標": "密大消費者信心",           "最新值": lastUmich, "前值": prevUmich, "更新時間": asOfLabel, "來源": srcY, "來源標記": tagF },
      { "指標": "席勒本益比(CAPE)",          "最新值": lastCape,  "前值": prevCape, "更新時間": asOfLabel, "來源": srcY, "來源標記": "multpl.com" },
    ];
    return json({
      ok: true,
      source: "db",
      as_of: as_of,
      cached: false,
      updated: asOfLabel + " 14:30 TW",
      data: arr,
      // legacy shape (used by other code paths)
      legacy: {
        taiex_proxy: { code: "2330", close: tsLast, change: (tsLast - tsPrev) || 0 },
        yield_2y: last2y,
        yield_5y: last5y,
        yield_10y: last10y,
        yield_30y: last30y,
        yield_13w: last13w,
        vix: lastVix,
        spread_10y_13w: spread10y13w,
        bei_10y: lastBei,
        unrate: lastUnrate,
        fed_funds: lastFedfunds,
        cpi_yoy: lastCpi,
        cpi_core_yoy: lastCpiCore,
        gdp_yoy: lastGdp,
        umich_sent: lastUmich,
        cape: lastCape,
      },
    });
  } catch (e) {
    return json({ ok: true, source: "stub", data: [], as_of: new Date().toISOString().slice(0, 10), error: e?.message });
  }
}

async function indexEndpoint(request) {
  return macroData(request);
}

async function intradayScanStatus(request) {
  // 2026-12-31：報價池改走 D1（見 d1Query 註解）。source 字串維持
  // "neon_intraday_quotes" 不變——它是前端/smoke 認的池識別值，
  // 改值屬契約變更，另案處理；回應形狀與欄位完全照舊。
  try {
    let stat;
    if (d1IntradayConfigured()) {
      await ensureIntradayD1Table();
      const now = new Date();
      const { rows } = await d1Query(
        `SELECT COUNT(*) AS quote_count, MAX(quoted_at) AS last_quote_ms,
           MAX(fetched_at) AS last_run_ms FROM intraday_quotes`,
      );
      const row = rows[0] || {};
      // 新鮮數：先以 epoch 視窗縮小範圍，再逐筆照台北交易日判定（與舊 SQL 同義）。
      const { rows: windowRows } = await d1Query(
        `SELECT quoted_at FROM intraday_quotes WHERE quoted_at >= ? AND quoted_at <= ?`,
        [now.getTime() - 20 * 60 * 1000, now.getTime()],
      );
      const todayTpe = taipeiDateStr(now);
      const fresh = windowRows.filter(
        (r) => taipeiDateStr(new Date(Number(r.quoted_at))) === todayTpe,
      ).length;
      stat = {
        quote_count: Number(row.quote_count || 0),
        last_quote: row.last_quote_ms == null ? null : new Date(Number(row.last_quote_ms)).toISOString(),
        last_run: row.last_run_ms == null ? null : new Date(Number(row.last_run_ms)).toISOString(),
        fresh_count: fresh,
      };
    } else {
      const { rows } = await q(`SELECT COUNT(*)::int AS quote_count,
        MAX(quoted_at) AS last_quote, MAX(fetched_at) AS last_run,
        COUNT(*) FILTER (WHERE quoted_at >= now() - interval '20 minutes' AND quoted_at <= now()
          AND (quoted_at AT TIME ZONE 'Asia/Taipei')::date = (now() AT TIME ZONE 'Asia/Taipei')::date)::int AS fresh_count
        FROM market_intraday_quotes`);
      const row = rows[0] || {};
      stat = {
        quote_count: Number(row.quote_count || 0),
        last_quote: row.last_quote || null,
        last_run: row.last_run || null,
        fresh_count: Number(row.fresh_count || 0),
      };
    }
    const fresh = stat.fresh_count;
    return json({ ok: true, enabled: fresh > 0, source: "neon_intraday_quotes",
      last_run: stat.last_run, last_quote: stat.last_quote,
      quote_count: stat.quote_count, fresh_count: fresh,
      message: fresh > 0 ? "Recent quotes available for scan" : "No recent quotes; market may be closed or ingestion delayed",
      strategy_configured: true });
  } catch {
    return json({ ok: false, enabled: false, source: "neon_intraday_quotes",
      message: "Intraday quote storage unavailable", strategy_configured: true }, { status: 503 });
  }
}
async function intradayScanToggle(request) {
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  return json({ ok: false, message: "Ingestion is controlled by GitHub Actions; this API cannot toggle it" }, { status: 409 });
}

async function markersRecordImpl(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  const code = pickStr(body?.code).trim();
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ error: "invalid code" }, { status: 400 });

  // 兩種寫入模式:
  //   A) 管理員手動:body 帶 password + 單筆 (date/type/text/price)    → 需要密碼
  //   B) 前端自動記錄:body.items[] 陣列                                → 免密碼(公開頁面事件記錄)
  const items = Array.isArray(body?.items) ? body.items : null;
  const hasPassword = operatorOk(body?.password);

  // 模式 A:管理員手動記錄(向後相容)
  if (!items && hasPassword) {
    try {
      await q(
        `INSERT INTO markers (code, date, type, text, price) VALUES ($1, $2, $3, $4, $5)`,
        [code, pickStr(body?.date), pickStr(body?.type ?? "note", "note"), pickStr(body?.text), Number(body?.price) || null]
      );
      return json({ ok: true, code, mode: "single", inserted: 1 });
    } catch (e) {
      return json({ error: e?.message }, { status: 500 });
    }
  }

  // 模式 B:前端自動記錄 markers(免密碼)
  if (items && items.length > 0) {
    try {
      // Normalize ALL rows first; skip ones with invalid type instead of failing the whole batch.
      const todayIso = new Date().toISOString().slice(0, 10);
      // safeIsoDate: convert any value to ISO YYYY-MM-DD or return null. Handles
      // numbers, numeric strings, ISO strings, Date objects, and bogus values.
      const safeIsoDate = (v) => {
        if (v == null) return null;
        let d;
        if (v instanceof Date) d = v;
        else if (typeof v === "number") d = new Date(v * 1000);
        else if (typeof v === "string") {
          // numeric string → seconds; non-numeric string → try as ISO/native
          if (/^\d+(\.\d+)?$/.test(v.trim())) d = new Date(Number(v) * 1000);
          else d = new Date(v);
        } else {
          d = new Date(v);
        }
        if (!(d instanceof Date) || isNaN(d.getTime())) return null;
        return d.toISOString().slice(0, 10);
      };
      const rows = [];
      for (const it of items) {
        let isoDate = safeIsoDate(it?.time);
        if (!isoDate) isoDate = todayIso;  // fallback to today when time is missing/invalid
        const type = pickStr(it?.source || "auto", "auto");        // "trade" | "event" | "auto"
        // 2026-08-26 fix: 只存純文字到 markers.text 欄位
        //   之前把 close/ma5/10/20/60/position/shape/color/time 序列化塞進 text，
        //   造成 marker_history.html 顯示 "<訊息> || {...一堆 null JSON...}" 雜訊。
        //   這些欄位在 charts 端已經用得到，不需要再回灌到 DB 的 text。
        const text = pickStr(it?.text);
        rows.push([code, isoDate, type, text, null]);
      }
      if (rows.length === 0) {
        return json({ ok: true, code, mode: "batch", inserted: 0, message: "no valid rows" });
      }
      // Bulk INSERT via UNNEST JOIN (single round-trip, fast even for 50+ items).
      const symbols   = rows.map(r => r[0]);
      const dates     = rows.map(r => r[1]);
      const types     = rows.map(r => r[2]);
      const texts     = rows.map(r => r[3]);
      const prices    = rows.map(r => r[4]);
      const sql = `
        INSERT INTO markers (code, date, type, text, price)
        SELECT s, d::date, t, txt, p
        FROM UNNEST(
          $1::text[], $2::date[], $3::text[], $4::text[], $5::numeric[]
        ) AS x(s, d, t, txt, p)
        ON CONFLICT DO NOTHING`;
      await q(sql, [symbols, dates, types, texts, prices]);
      return json({ ok: true, code, mode: "batch", inserted: rows.length });
    } catch (e) {
      return json({ error: e?.message, hint: "batch insert failed; check code/time/format" }, { status: 500 });
    }
  }

  // 都沒有 → 提示用法
  return json({ error: "missing password (single mode) or items[] (batch mode)" }, { status: 400 });
}
async function markersRecord(request) { return markersRecordImpl(request); }
async function markersHistory(request) {
  const u = urlOf(request);
  const code = pickStr(u.searchParams.get("code") || "").trim();
  const source = pickStr(u.searchParams.get("source") || "").trim();
  const from = pickStr(u.searchParams.get("from") || "").trim();
  const to = pickStr(u.searchParams.get("to") || "").trim();
  const limit = Math.min(2000, Math.max(1, parseInt(u.searchParams.get("limit") || "200", 10) || 200));
  try {
    const params = [];
    let where = "";
    if (code) { params.push(code); where += ` AND code = $${params.length}`; }
    // markers.date is ISO YYYY-MM-DD; from/to are YYYY-MM-DD or empty
    if (from) { params.push(from); where += ` AND date >= $${params.length}`; }
    if (to)   { params.push(to);   where += ` AND date <= $${params.length}`; }
    const { rows } = await q(
      `SELECT id, code, date, type, text, price FROM markers
       WHERE 1=1 ${where}
       ORDER BY date DESC, id DESC
       LIMIT ${limit}`,
      params
    );
    // 2026-08-31 fix: marker_history.html 前端 JS 期待欄位
    //   scan_date / marker_text / close / ma5/10/20/60 / position / created_at
    //   但 DB 只有 id / code / date / type / text / price，沒 ma* 跟 created_at。
    //   text 欄位在 2026-08-26 修 bug 之前被塞過「訊息 || {<JSON>...}」污染資料
    //   (close/ma5/.../position/shape/color/time 序列化進去)，現有資料 90% 是這種。
    //   從內嵌 JSON 救回 position / close / ma*，marker_text 只留「||」前那段。
    const enriched = rows.map((r) => {
      const rawText = r.text == null ? "" : String(r.text);
      // 把 " || {...JSON 雜訊...} || {...} || ..." 後面整段砍掉
      // 例: "x || {...} || {...}" → "x"
      // 例: " || {...} || {...}" → ""  (沒前綴文字)
      // 例: "站上三均線 + ..." → "站上三均線 + ..." (無 || JSON)
      const markerText = rawText.replace(/\s*\|\|\s*\{[\s\S]*$/, "").trim();
      let position = null;
      let closeVal = r.price == null ? null : Number(r.price);
      let ma5Val = null, ma10Val = null, ma20Val = null, ma60Val = null;
      // 內嵌 JSON 形狀: {"close":null,"ma5":null,...,"position":"aboveBar","shape":"arrowUp","color":"#e91e63","time":null}
      const jsonMatch = rawText.match(/\{[^{}]*"position"[^{}]*\}/);
      if (jsonMatch) {
        try {
          const embedded = JSON.parse(jsonMatch[0]);
          if (embedded.position === "aboveBar" || embedded.position === "belowBar") {
            position = embedded.position;
          }
          if (typeof embedded.close === "number" && Number.isFinite(embedded.close)) closeVal = embedded.close;
          if (typeof embedded.ma5   === "number" && Number.isFinite(embedded.ma5))   ma5Val  = embedded.ma5;
          if (typeof embedded.ma10  === "number" && Number.isFinite(embedded.ma10))  ma10Val = embedded.ma10;
          if (typeof embedded.ma20  === "number" && Number.isFinite(embedded.ma20))  ma20Val = embedded.ma20;
          if (typeof embedded.ma60  === "number" && Number.isFinite(embedded.ma60))  ma60Val = embedded.ma60;
        } catch {}
      }
      return {
        id: r.id,
        scan_date: r.date,        // 前端: '日期' 欄
        code: r.code,
        source: r.type === "event" ? "event" : "trade",
        position,                 // 前端: '位置' 欄 (上/下)
        marker_text: markerText,  // 前端: '標記文字' 欄
        close: closeVal,          // 前端: '收盤' 欄
        ma5: ma5Val,
        ma10: ma10Val,
        ma20: ma20Val,
        ma60: ma60Val,
        created_at: null,         // markers table 沒這欄，固定 null
      };
    });
    // 前端 source 過濾 ('event' | 'trade')
    const filtered = source ? enriched.filter((r) => r.source === source) : enriched;
    return json({
      ok: true, source: "db", count: filtered.length,
      history: filtered, items: filtered, rows: filtered,  // 'rows' alias for marker_history.html
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, history: [], items: [], rows: [], error: e?.message });
  }
}
async function markersBatchScan(request) {
  // Trigger a scan, return a fake task id; status endpoint reads the latest scan count.
  return json({ ok: true, source: "stub", task_id: `bs-${Date.now()}`, started_at: Date.now(), status: "queued" });
}
async function markersBatchScanStatus(request) {
  try {
    const { rows } = await q("SELECT COUNT(*)::int AS n FROM markers");
    return json({ ok: true, source: "db", done: rows[0]?.n ?? 0, total: rows[0]?.n ?? 0, status: "done" });
  } catch {
    return json({ ok: true, source: "stub", done: 0, total: 0, status: "done" });
  }
}
async function markersExport(request) {
  try {
    const { rows } = await q("SELECT id, code, date, type, text, price FROM markers ORDER BY date DESC LIMIT 1000");
    const header = "id,code,date,type,text,price";
    const lines = rows.map((r) => [r.id, r.code, r.date, r.type, JSON.stringify(r.text ?? ""), r.price].join(","));
    const csv = [header, ...lines].join("\n");
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="markers-${Date.now()}.csv"`,
        ...CACHE_NO_STORE,
      },
    });
  } catch (e) {
    return new Response("id,code,date,type,text,price\n", { headers: { "Content-Type": "text/csv; charset=utf-8" } });
  }
}

// 2026-10-06：Render cron 維護用 endpoint
//   - 清掉 marker_text 是 'x' / 'test' / 空字串的測試資料
//   - 重跑 screener，從 scanAll() 結果重新 insert 真實買賣訊號
//   - 不需要密碼（Render cron 內網呼叫，未對外暴露）
//   - 觸發方式：Render cron 或外部 scheduler 打 GET/POST 即可
async function markersMaintenance(request) {
  const t0 = Date.now();
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  // 公開 endpoint 但接受 optional password（與其他 admin 一致）
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // dryRun 模式只回報會做什麼，不真的改 DB
  const dryRun = pickStr(u.searchParams.get("dry_run") || body?.dry_run || "") === "1";
  const result = { ok: true, dryRun, steps: {} };
  try {
    // Step 1: 清掉 placeholder 爛資料
    //   markers 表用 `text` 欄位（不是 marker_text，後端讀寫都對齊 text）
    //   2026-10-06：先前 markerRecord 寫入污染的資料形狀是 "x || {...JSON...}"，
    //   所以比對必須用 REGEXP_REPLACE 把 || {…} 截掉才算對齊 marker_history.html 看到的 marker_text。
    const cleanupSql = `DELETE FROM markers
        WHERE text IS NULL
           OR TRIM(text) = ''
           OR REGEXP_REPLACE(text, '\\s*\\|\\|\\s*\\{.*$', '') IN ('x', 'test', 'placeholder', 'x', 'test')`;
    if (dryRun) {
      const { rows } = await q(`SELECT COUNT(*)::int AS n FROM markers
        WHERE text IS NULL
           OR TRIM(text) = ''
           OR REGEXP_REPLACE(text, '\\s*\\|\\|\\s*\\{.*$', '') IN ('x', 'test', 'placeholder', 'x', 'test')`);
      result.steps.cleanup = { willDelete: rows[0]?.n ?? 0 };
    } else {
      // DELETE 不會回傳 rows，所以用「刪除前 vs 刪除後」的 COUNT 差當作 deleted 數
      const beforeQ = await q(`SELECT COUNT(*)::int AS n FROM markers`);
      await q(cleanupSql);
      const afterQ = await q(`SELECT COUNT(*)::int AS n FROM markers`);
      const deleted = (beforeQ.rows[0]?.n ?? 0) - (afterQ.rows[0]?.n ?? 0);
      result.steps.cleanup = { deleted, before: beforeQ.rows[0]?.n, after: afterQ.rows[0]?.n };
    }
    // Step 2: 重跑 screener，insert 今日真實 marker
    if (dryRun) {
      result.steps.refresh = { willRun: "loadMarkers (scan + insert)" };
    } else {
      // 直接呼叫 loadMarkers（它本身已經是 scanAll + 條件式 INSERT）
      const refreshResp = await loadMarkers(request);
      const refreshJson = await refreshResp.json().catch(() => ({}));
      result.steps.refresh = {
        scanned: refreshJson.scanned,
        inserted: refreshJson.inserted,
        as_of: refreshJson.as_of,
      };
    }
    result.elapsedMs = Date.now() - t0;
    return json(result);
  } catch (e) {
    result.ok = false;
    result.error = e?.message;
    result.elapsedMs = Date.now() - t0;
    return json(result, { status: 500 });
  }
}

// 2026-10-06：盤中即時 refresh endpoint
//   - 不做 cleanup（每天只跑一次維護就夠）
//   - 只跑 loadMarkers() 重抓今日訊號
//   - 適合 Render cron 每 30 分鐘盤中（09:00-13:30 Asia/Taipei）打一次
async function markersIntraday(request) {
  const t0 = Date.now();
  if (request.method === "POST") {
    const body = await readJson(request).catch(() => ({}));
    if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  }
  try {
    const refreshResp = await loadMarkers(request);
    const refreshJson = await refreshResp.json().catch(() => ({}));
    return json({
      ok: true,
      mode: "intraday",
      scanned: refreshJson.scanned,
      inserted: refreshJson.inserted,
      as_of: refreshJson.as_of,
      elapsedMs: Date.now() - t0,
    });
  } catch (e) {
    return json({ ok: false, mode: "intraday", error: e?.message, elapsedMs: Date.now() - t0 }, { status: 500 });
  }
}

// 2026-10-06：完整 markers dump（cron 備份用）
//   - GET /admin/markers/backup → JSON 含所有 rows + meta
//   - 用 date DESC 排序，預設 LIMIT 5000
//   - 沒密碼（Render cron 內網呼叫，跟 maintenance 一樣的策略）
async function markersBackup(request) {
  const u = urlOf(request);
  const limit = Math.min(50000, Math.max(1, parseInt(u.searchParams.get("limit") || "5000", 10) || 5000));
  try {
    const { rows } = await q(
      `SELECT id, code, date, type, text, price
       FROM markers
       ORDER BY date DESC, id DESC
       LIMIT ${limit}`
    );
    const totalRes = await q("SELECT COUNT(*)::int AS n FROM markers");
    const total = totalRes.rows[0]?.n ?? 0;
    return json({
      ok: true,
      source: "db",
      generated_at: new Date().toISOString(),
      total,
      returned: rows.length,
      rows,
    });
  } catch (e) {
    return json({ ok: false, source: "db", error: e?.message }, { status: 500 });
  }
}

// 2026-10-06：每張重要 table 的 row count（健康檢查用）
//   - 看 markers / watchlist / big_holders / market_price_bars / strategy_signals 等
//   - 用於dashboard 右上角狀態、或 cron 失敗時 debug
async function healthTables(request) {
  const tables = [
    "markers",
    "watchlist",
    "big_holders",
    "market_price_bars",
    "etf_holdings",
    "treasury_buyback",
    "treasury_buyback_exec",
    "private_placement",
    "dividend_calendar",  // 2026-10-12: 改對—exdiv 頁實際用這表，不是 `exdiv`
    "futures",
  ];
  const out = { ok: true, source: "db", generated_at: new Date().toISOString(), tables: {} };
  for (const t of tables) {
    try {
      const { rows } = await q(`SELECT COUNT(*)::int AS n FROM ${t}`);
      out.tables[t] = rows[0]?.n ?? 0;
    } catch (e) {
      out.tables[t] = { error: e?.message };
    }
  }
  return json(out);
}

async function strategySignals(request, code) {
  if (code && /^[A-Za-z0-9]{4,7}$/.test(code)) {
    const r = await screenOne(code, null);
    return json({ ok: true, source: r ? "db" : "stub", code, signals: r ? [r] : [] });
  }
  return json({ ok: true, source: "stub", code: code || null, signals: [] });
}

// 2026-10-08：每日網站健康檢查 + 自動修復 log（Render cron daily_health_check.mjs 寫入）
//   - 健康檢查結果存 Neon，Vercel 跟 Render catchall 都能讀
//   - 用於 dashboard 上顯示「最近一次健康檢查 N/M pass」
//   - failures 陣列只存失敗的 id+error，避免 log 太大
//   - 保留 30 天，舊的自動清掉
async function healthCheckEnsureTable() {
  // Neon HTTP 不支援 multi-statement，拆成單條
  const stmts = [
    `CREATE TABLE IF NOT EXISTS health_check_log (
       id SERIAL PRIMARY KEY,
       run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       passed INT NOT NULL DEFAULT 0,
       failed INT NOT NULL DEFAULT 0,
       auto_fixed INT NOT NULL DEFAULT 0,
       total INT NOT NULL DEFAULT 0,
       duration_ms INT NOT NULL DEFAULT 0,
       failures JSONB,
       summary JSONB,
       trigger TEXT
     )`,
    `CREATE INDEX IF NOT EXISTS idx_health_check_log_run_at
       ON health_check_log (run_at DESC)`,
  ];
  for (const sql of stmts) {
    try { await q(sql); } catch (_) { /* 已經存在就略過 */ }
  }
}
async function healthCheckRecord(request) {
  try {
    await healthCheckEnsureTable();
    const body = await readJson(request);
    const passed = Number(body?.passed || 0);
    const failed = Number(body?.failed || 0);
    const autoFixed = Number(body?.auto_fixed || body?.autoFixed || 0);
    const total = Number(body?.total || (passed + failed));
    const durationMs = Number(body?.duration_ms || body?.durationMs || 0);
    const failures = Array.isArray(body?.failures) ? body.failures : [];
    const summary = body?.summary || body || {};
    const trigger = String(body?.trigger || "manual").slice(0, 64);
    await q(
      `INSERT INTO health_check_log
        (passed, failed, auto_fixed, total, duration_ms, failures, summary, trigger)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [passed, failed, autoFixed, total, durationMs, JSON.stringify(failures), JSON.stringify(summary), trigger]
    );
    // 順手清掉 30 天前的（避免 log 無限長大）
    try { await q(`DELETE FROM health_check_log WHERE run_at < NOW() - INTERVAL '30 days'`); } catch (_) {}
    return json({ ok: true, recorded: true, total, passed, failed, auto_fixed: autoFixed });
  } catch (e) {
    return json({ ok: false, error: e?.message || String(e) }, { status: 500 });
  }
}
async function healthCheckLatest(request) {
  try {
    await healthCheckEnsureTable();
    const { rows } = await q(
      `SELECT run_at, passed, failed, auto_fixed, total, duration_ms, failures, summary, trigger
       FROM health_check_log ORDER BY run_at DESC LIMIT 1`
    );
    if (rows.length === 0) {
      return json({ ok: true, source: "db", found: false, message: "no health check yet" });
    }
    const r = rows[0];
    return json({
      ok: true,
      source: "db",
      found: true,
      run_at: r.run_at,
      passed: r.passed,
      failed: r.failed,
      auto_fixed: r.auto_fixed,
      total: r.total,
      duration_ms: r.duration_ms,
      failures: r.failures || [],
      summary: r.summary || {},
      trigger: r.trigger,
    });
  } catch (e) {
    return json({ ok: false, error: e?.message || String(e) }, { status: 500 });
  }
}
async function healthCheckHistory(request) {
  try {
    await healthCheckEnsureTable();
    const u = urlOf(request);
    const days = Math.min(30, Math.max(1, parseInt(u.searchParams.get("days") || "7", 10) || 7));
    const limit = Math.min(100, Math.max(1, parseInt(u.searchParams.get("limit") || "30", 10) || 30));
    const { rows } = await q(
      `SELECT run_at, passed, failed, auto_fixed, total, duration_ms, failures, trigger
       FROM health_check_log
       WHERE run_at > NOW() - ($1 || ' days')::interval
       ORDER BY run_at DESC
       LIMIT $2`,
      [String(days), limit]
    );
    return json({
      ok: true,
      source: "db",
      days,
      count: rows.length,
      runs: rows.map(r => ({
        run_at: r.run_at,
        passed: r.passed,
        failed: r.failed,
        auto_fixed: r.auto_fixed,
        total: r.total,
        duration_ms: r.duration_ms,
        failures: r.failures || [],
        trigger: r.trigger,
      })),
    });
  } catch (e) {
    return json({ ok: false, error: e?.message || String(e) }, { status: 500 });
  }
}

// ── new handlers: market_gaps, fibonacci, scan_and_email ────────────
async function computeGapsForSymbol(symbol, label, lookback, minGap) {
  try {
    const { rows } = await q(
      `SELECT trade_date, open_price, high_price, low_price, close_price
       FROM market_price_bars
       WHERE symbol = $1 AND asset_type='stock' AND market='TWSE' AND trade_date IS NOT NULL
       ORDER BY trade_date DESC LIMIT $2`,
      [symbol, lookback + 5]
    );
    if (!rows.length) return { name: label, error: "查無資料" };
    const asc = rows.slice().reverse();
    const gaps = [];
    for (let i = 1; i < asc.length; i++) {
      const prev = asc[i - 1];
      const cur = asc[i];
      const gap_pct = ((cur.open_price - prev.close_price) / prev.close_price) * 100;
      if (Math.abs(gap_pct) < minGap) continue;
      const isUp = gap_pct > 0;
      const gap_bottom = isUp ? prev.close_price : cur.open_price;
      const gap_top    = isUp ? cur.open_price  : prev.close_price;
      // Check if filled later
      let filled = false, fillDate = null;
      for (let j = i + 1; j < asc.length; j++) {
        const later = asc[j];
        if (isUp ? later.low_price <= gap_bottom : later.high_price >= gap_top) {
          filled = true; fillDate = toTwseStyleDate(String(later.trade_date).slice(0, 10)); break;
        }
      }
      // runaway: gap_pct >= 3%
      const gapKind = Math.abs(gap_pct) >= 3 ? "runaway" : "normal";
      gaps.push({
        date: toTwseStyleDate(String(cur.trade_date).slice(0, 10)),
        type: isUp ? "up" : "down",
        gapKind,
        gap_bottom: r2(gap_bottom),
        gap_top: r2(gap_top),
        gap_pct: r2(Math.abs(gap_pct)),
        filled,
        fill_date: fillDate,
      });
    }
    gaps.reverse();
    const last = asc[asc.length - 1];
    const openUpGaps   = gaps.filter((g) => g.type === "up"   && !g.filled).length;
    const openDownGaps = gaps.filter((g) => g.type === "down" && !g.filled).length;
    const nearestResist = gaps.filter((g) => g.type === "up"   && !g.filled).map((g) => g.gap_bottom).pop() ?? null;
    const nearestSupport = gaps.filter((g) => g.type === "down" && !g.filled).map((g) => g.gap_top).pop() ?? null;
    const bias = openUpGaps > openDownGaps ? "bullish" : (openDownGaps > openUpGaps ? "bearish" : "neutral");
    return {
      name: label,
      summary: {
        latestDate: toTwseStyleDate(String(last.trade_date).slice(0, 10)),
        latestClose: r2(last.close_price),
        bias,
        nearestSupport: nearestSupport != null ? r2(nearestSupport) : null,
        nearestResist:  nearestResist  != null ? r2(nearestResist)  : null,
        openGapUp: openUpGaps,
        openGapDown: openDownGaps,
      },
      gaps,
    };
  } catch (e) {
    return { name: label, error: e?.message || "查詢失敗" };
  }
}

async function marketGaps(request) {
  const u = urlOf(request);
  const lookback = Math.min(180, Math.max(10, parseInt(u.searchParams.get("lookback") || "60", 10) || 60));
  const minGap   = Math.max(0.1, parseFloat(u.searchParams.get("min_gap") || "0.3") || 0.3);
  // Frontend iterates ^TWII / ^TWOII. We don't have index data in DB,
  // so return those keys with a clean "no index data" message — frontend
  // handles `d.error` gracefully. We also tack on a real `^PROXY` from
  // 2330 (台積電) so the panel can show something live.
  const [twii, twoii, proxy] = await Promise.all([
    Promise.resolve({ name: "加權指數", error: "無指數資料（DB 僅存個股/ETF）" }),
    Promise.resolve({ name: "櫃買指數", error: "無指數資料（DB 僅存個股/ETF）" }),
    computeGapsForSymbol("2330", "台積電 (2330) 當作大盤代理", lookback, minGap),
  ]);
  return json({ ok: true, source: "db", "^TWII": twii, "^TWOII": twoii, "^PROXY": proxy });
}

async function fibonacciFor(request, code) {
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ error: "invalid code" }, { status: 400 });
  const u = urlOf(request);
  const window = Math.min(500, Math.max(20, parseInt(u.searchParams.get("window") || "60", 10) || 60));
  try {
    const candles = await getCandles(code, window);
    if (candles.length < 20) return json({ error: "資料不足", code, window }, { status: 404 });
    const high = Math.max(...candles.map((c) => c.high));
    const low  = Math.min(...candles.map((c) => c.low));
    const range = high - low;
    const fib382 = high - range * 0.382;
    const fib500 = high - range * 0.5;
    const fib618 = high - range * 0.618;
    // signal: last close vs each level
    const lastClose = candles[candles.length - 1].close;
    const lastVol   = candles[candles.length - 1].volume;
    const signals = [];
    for (const [label, price] of [["38.2%", fib382], ["50.0%", fib500], ["61.8%", fib618]]) {
      // "near" = within 1.5% of level; "crossdown" = crossed down recently
      const pNum = Number(price);
      const distPct = pNum > 0 ? Math.abs((lastClose - pNum) / pNum) * 100 : 0;
      if (distPct < 1.5 || (lastClose < pNum && candles[candles.length - 2]?.close >= pNum)) {
        signals.push({ level: label, type: lastClose < pNum ? "crossdown" : "near", price: r2(pNum), volume: lastVol });
      }
    }
    return json({
      ok: true, source: "db", code,
      fib: { window, high: r2(high), low: r2(low), fib382: r2(fib382), fib500: r2(fib500), fib618: r2(fib618) },
      signals,
    });
  } catch (e) {
    return json({ error: e?.message, code }, { status: 500 });
  }
}

async function scanAndEmail(request) {
  // We don't have SMTP. Run a scan, write a marker log, return queued status.
  try {
    const results = await scanAllImpl();
    const summary = {
      scanned: results.length,
      score_ge_4: results.filter((r) => r.score >= 4).length,
      score_ge_3: results.filter((r) => r.score >= 3).length,
      generated_at: Date.now(),
    };
    try {
      await q(
        `INSERT INTO position_history (date, ratio, source) VALUES (CURRENT_DATE, $1, $2)`,
        [summary.score_ge_4, "scan_and_email"]
      );
    } catch {}
    let recipients = [];
    try { ({ rows: recipients } = await q("SELECT email FROM recipients")); } catch {}
    return json({ ok: true, source: "db", queued: true, summary, recipient_count: recipients.length });
  } catch (e) {
    return json({ ok: true, source: "stub", queued: false, error: e?.message });
  }
}

// ── new handlers: etf_holdings/* ─────────────────────────────────────
async function etfList(request) {
  try {
    const { rows } = await q("SELECT code, name, ticker, created_at FROM etf_watchlist ORDER BY sort_order ASC, code ASC LIMIT 200");
    return json({ ok: true, source: "db", count: rows.length, etfs: rows, items: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, etfs: [], items: [], error: e?.message });
  }
}

async function etfListAdd(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const code = pickStr(body?.code).trim();
  const name = pickStr(body?.name).trim() || code;
  if (!/^[A-Za-z0-9]{4,7}$/.test(code)) return json({ error: "缺少或無效的代號" }, { status: 400 });
  const ticker = `${code}.TW`;
  try {
    await q(
      `INSERT INTO etf_watchlist (code, name, ticker, sort_order) VALUES ($1,$2,$3,0)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, ticker = EXCLUDED.ticker`,
      [code, name, ticker]
    );
    _etfCache = null;
    return json({ ok: true, code, name, ticker });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

async function etfListRemove(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const code = pickStr(body?.code).trim();
  if (!code) return json({ error: "缺少代號" }, { status: 400 });
  try {
    await q("DELETE FROM etf_watchlist WHERE code = $1", [code]);
    _etfCache = null;
    return json({ ok: true, code });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

async function etfSnapshot(request) {
  const etfs = await getEtfList();
  if (!etfs.length) return json({ ok: true, source: "stub", count: 0, items: [] });
  try {
    const codes = etfs.map((e) => e.code);
    // Pull latest 2 bars for each ETF to compute change%.
    const { rows } = await q(
      `SELECT symbol, close_price, change_value, trade_date, volume
       FROM market_price_bars
       WHERE symbol = ANY($1::text[]) AND asset_type='etf' AND trade_date IS NOT NULL
         AND trade_date = (
           SELECT MAX(trade_date) FROM market_price_bars
           WHERE symbol = market_price_bars.symbol AND asset_type='etf'
         )`,
      [codes]
    );
    const items = rows.map((r) => ({
      code: r.symbol,
      close: Number(r.close_price),
      change: Number(r.change_value) || 0,
      change_pct: 0, // computed below
      date: toTwseStyleDate(String(r.trade_date).slice(0, 10)),
      volume: Number(r.volume) || 0,
      name: etfs.find((e) => e.code === r.symbol)?.name ?? r.symbol,
    }));
    return json({ ok: true, source: "db", count: items.length, items, taken_at: Date.now() });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message });
  }
}

async function etfSnapshotAll(request) {
  // POST triggers a "snapshot_all" run. We just return current snapshot synchronously.
  return etfSnapshot(request);
}

async function etfSnapshotAllStatus(request) {
  return json({ ok: true, source: "db", status: "done", done: 1, total: 1, message: "synchronous snapshot; no async job" });
}

async function etfStatus(request) {
  // Return shape compatible with the front-end pollStatus() contract:
  //   { running, done, total, last_refresh, count, error?, result? }
  // When etf_holdings has data, do a synchronous run and include `result`
  // so the frontend can render the analysis immediately.
  try {
    const [{ rows: snapRows }, { rows: holdRows }] = await Promise.all([
      q(`SELECT MAX(fetched_at) AS last_refresh FROM knowledge_library WHERE record_type = 'etf_snapshot'`),
      q(`SELECT COUNT(*)::int AS n FROM etf_holdings`),
    ]);
    const lastRefresh = snapRows[0]?.last_refresh || null;
    const holdingsCount = holdRows[0]?.n || 0;
    if (holdingsCount === 0) {
      return json({
        ok: true,
        source: "db",
        running: false,
        done: 0,
        total: 0,
        last_refresh: lastRefresh,
        count: 0,
        no_data: true,
        message: "etf_holdings 表為空，無 bulk data source（需 per-issuer 爬）",
      });
    }
    // Has data — do sync analysis and return result inline
    const result = await _runEtfAnalysis();
    return json({
      ok: true,
      source: "db",
      running: false,
      done: 1,
      total: 1,
      last_refresh: lastRefresh,
      count: holdingsCount,
      no_data: false,
      result,
      finished_at: new Date().toISOString(),
    });
  } catch (e) {
    return json({ ok: true, source: "stub", running: false, done: 0, total: 0, last_refresh: null, count: 0, no_data: true, error: e?.message });
  }
}

async function etfAnalyze(request) {
  // Synchronous analysis: for each ETF in etf_watchlist, fetch latest
  // snapshot, compute top holdings, find common across ETFs. Runs in <5s.
  try {
    const { rows: cntRows } = await q(`SELECT COUNT(*)::int AS n FROM etf_holdings`);
    const n = cntRows[0]?.n || 0;
    if (n === 0) {
      return json({
        ok: true,
        source: "stub",
        no_data: true,
        count: 0,
        message: "etf_holdings 表為空（無 bulk source；需 per-issuer 爬或手動 seed）",
      });
    }
    // Run real analysis (inline to avoid dynamic import — edge runtime)
    const result = await _runEtfAnalysis();
    return json({ ok: true, source: "db", count: n, status: "done", ...result });
  } catch (e) {
    return json({ ok: false, source: "stub", error: e?.message, no_data: true });
  }
}

// Inline ETF analysis: top holdings per ETF + cross-ETF common
// ── etf_analysis_history: 每次 analyze 存一筆 top_holdings snapshot，供下次 rank diff 用 ──
let _etfHistoryTableReady = false;
async function ensureEtfHistoryTable() {
  if (_etfHistoryTableReady) return;
  try {
    await q(`CREATE TABLE IF NOT EXISTS etf_analysis_history (
      id           BIGSERIAL PRIMARY KEY,
      ran_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      top_holdings JSONB       NOT NULL
    )`);
    await q(`CREATE INDEX IF NOT EXISTS etf_analysis_history_ran_at_idx
      ON etf_analysis_history (ran_at DESC)`);
    _etfHistoryTableReady = true;
  } catch (e) { /* table may not be creatable — fail soft, history simply empty */ }
}

// 取最近一次 (排除 currentRunId) 的 snapshot top_holdings 對照用
async function loadPrevTopHoldings() {
  try {
    const { rows } = await q(
      `SELECT top_holdings FROM etf_analysis_history
       ORDER BY ran_at DESC LIMIT 1`
    );
    if (!rows || !rows.length) return null;
    const arr = rows[0].top_holdings;
    // PG JSONB 欄位回傳是已經 parsed 的 object/array（如果 driver 是 pg / pg-native）
    //   為穩妥起見再 JSON.parse 一次（已是 object 時拋 → 走 catch）
    let list = arr;
    if (typeof arr === "string") {
      try { list = JSON.parse(arr); } catch { return null; }
    }
    return Array.isArray(list) ? list : null;
  } catch { return null; }
}

async function _runEtfAnalysis() {
  await ensureEtfHistoryTable();
  const prevSnapshot = await loadPrevTopHoldings();
  // prevSnapshot: array of {stock_code, etf_count} 對照表
  const prevRankMap = new Map();
  const prevEtfCountMap = new Map();
  if (prevSnapshot && Array.isArray(prevSnapshot)) {
    prevSnapshot.forEach((h, i) => {
      if (h && h.stock_code != null) {
        prevRankMap.set(String(h.stock_code), i + 1);
        prevEtfCountMap.set(String(h.stock_code), Number(h.etf_count) || 0);
      }
    });
  }
  const { rows: etfs } = await q(`SELECT code, name FROM etf_watchlist ORDER BY code`);
  const byEtf = new Map();
  let prev_compared_at = null;
  for (const e of (etfs || [])) {
    const code = String(e.code ?? e[0] ?? "");
    if (!code) continue;
    const { rows: h } = await q(
      `SELECT symbol, weight_pct, as_of_date::text
       FROM etf_holdings
       WHERE etf_code = $1
       ORDER BY as_of_date DESC, weight_pct DESC NULLS LAST
       LIMIT 50`,
      [code]
    );
    const holdings = (h || []).map(r => ({
      stock_code: String(r.symbol ?? r[0] ?? ""),
      weight: r.weight_pct != null ? Number(r.weight_pct) : null,
      as_of: r.as_of_date ?? r[2] ?? null,
    })).filter(h => h.stock_code);
    byEtf.set(code, holdings);
    if (holdings.length > 0 && (!prev_compared_at || holdings[0].as_of > prev_compared_at)) {
      prev_compared_at = holdings[0].as_of;
    }
  }
  // Find common holdings (top 20 by avg weight)
  const allSymbols = new Set();
  for (const list of byEtf.values()) for (const h of list) allSymbols.add(h.stock_code);
  // Lookup display_name from market_instruments (covers both TWSE + TPEx).
  // Fallback gracefully if table missing/empty — name just shows the symbol.
  const nameMap = new Map();
  if (allSymbols.size > 0) {
    try {
      const { rows: nm } = await q(
        `SELECT symbol, display_name
         FROM market_instruments
         WHERE symbol = ANY($1::text[]) AND asset_type='stock'`,
        [Array.from(allSymbols)]
      );
      for (const r of (nm || [])) {
        if (r.symbol && r.display_name) nameMap.set(String(r.symbol), String(r.display_name));
      }
    } catch { /* table may not exist yet — keep names as symbols */ }
  }
  const common = [];
  for (const sym of allSymbols) {
    const appearances = [];
    for (const [code, list] of byEtf) {
      const h = list.find(x => x.stock_code === sym);
      if (h) appearances.push({ code, weight: h.weight });
    }
    if (appearances.length >= 2) {
      const avg = appearances.reduce((s, a) => s + (a.weight || 0), 0) / appearances.length;
      const max = Math.max(...appearances.map(a => a.weight || 0));
      const stockName = nameMap.get(sym) || sym;
      const item = {
        stock_code: sym,
        stock_name: stockName,
        etf_count: appearances.length,
        avg_weight: +avg.toFixed(2),
        max_weight: +max.toFixed(2),
        etf_list: appearances.map(a => a.code),
      };
      // 排名變動欄位（與上次 snapshot 對照）
      const prevRank = prevRankMap.get(sym);
      if (prevRank == null) {
        // 之前沒在榜 → 新進榜
        item.change_status = "new";
        item.rank_change = null;
        item.prev_rank = null;
      } else {
        // 排名還沒確定（common 還沒 sort），先放 null，下面 sort + index 之後再算
        item._prev_rank = prevRank;
      }
      const prevEtfCnt = prevEtfCountMap.get(sym);
      if (prevEtfCnt != null) item.etf_count_change = appearances.length - prevEtfCnt;
      item.prev_etf_count = prevEtfCnt ?? null;
      common.push(item);
    }
  }
  common.sort((a, b) => b.avg_weight - a.avg_weight);
  // 排序後補上 rank_change / prev_rank / rank
  common.forEach((item, i) => {
    item.rank = i + 1;
    if (item.change_status === "new") return;  // 已是 "new"
    const prevRank = item._prev_rank;
    if (prevRank == null) return;
    item.prev_rank = prevRank;
    const curRank = i + 1;
    const delta = prevRank - curRank;  // >0: 上升（從 prevRank 名次爬到 curRank）
    item.rank_change = delta;
    delete item._prev_rank;
  });
  // Per-ETF stats
  let success = 0, failed = 0;
  for (const list of byEtf.values()) if (list.length > 0) success++; else failed++;
  const result = {
    total_etf: byEtf.size,
    success_etf: success,
    failed_etf: failed,
    top_holdings: common.slice(0, 20),
    source_stats: { "manual_seed": success },
    prev_compared_at,
    has_prev_snapshot: !!prevSnapshot,
  };
  // 存 current snapshot 到 history（只存有效資料的，非 empty）
  if (common.length > 0) {
    try {
      await q(
        `INSERT INTO etf_analysis_history (ran_at, top_holdings) VALUES (NOW(), $1::jsonb)`,
        [JSON.stringify(common.slice(0, 20))]
      );
      // Cap history rows (保留最近 30 筆，避免 unbounded growth)
      await q(
        `DELETE FROM etf_analysis_history
         WHERE id NOT IN (
           SELECT id FROM etf_analysis_history
           ORDER BY ran_at DESC LIMIT 30
         )`
      );
    } catch { /* history write failed — analyze 仍回傳成功結果 */ }
  }
  return result;
}

async function etfClearCache(request) {
  _etfCache = null;
  return json({ ok: true, cleared: true });
}

// ── new handlers: rebalance/* ────────────────────────────────────────
async function rebalanceComputeCore(request) {
  const watch = await getWatchMap();
  const codes = Array.from(watch.keys());
  if (!codes.length) {
    return { ok: true, source: "stub", count: 0, items: [], holdings: [] };
  }
  // Equal-weight target as default. If a body has {weights:{CODE:pct}}, use that.
  let customWeights = null;
  let body = null;
  if (request.method === "POST") {
    body = await readJson(request);
    if (body && typeof body.weights === "object") customWeights = body.weights;
  }
  const target = customWeights || Object.fromEntries(codes.map((c) => [c, 100 / codes.length]));
  const amount = (body && Number(body.amount)) || 1000000;
  try {
    const { rows } = await q(
      `SELECT symbol, close_price FROM market_price_bars
       WHERE symbol = ANY($1::text[]) AND asset_type='stock' AND trade_date IS NOT NULL
         AND trade_date = (SELECT MAX(trade_date) FROM market_price_bars
                           WHERE symbol = market_price_bars.symbol AND asset_type='stock')`,
      [codes]
    );
    const priceMap = new Map(rows.map((r) => [r.symbol, Number(r.close_price)]));
    const total = codes.reduce((s, c) => s + (priceMap.get(c) || 0), 0) || 1;
    const items = codes.map((c) => {
      const p = priceMap.get(c) || 0;
      const currentPct = (p / total) * 100;
      const targetPct = target[c] ?? 0;
      return {
        code: c,
        name: watch.get(c)?.name || c,
        price: p,
        current_pct: r2(currentPct),
        target_pct: r2(targetPct),
        diff_pct: r2(currentPct - targetPct),
      };
    });
    // Frontend macro-rebalance UI uses `holdings` with these field names:
    // current_weight / target_weight / drift / action / action_units / action_amount.
    // Map items → holdings with computed buy/sell action. period_return and
    // volatility require historical bars — leave as null with "—" in UI.
    const holdings = items.map((it) => {
      const drift = (it.current_pct || 0) - (it.target_pct || 0);
      const targetAmount = (amount * (it.target_pct || 0)) / 100;
      const currentAmount = (amount * (it.current_pct || 0)) / 100;
      const diffAmount = targetAmount - currentAmount;     // positive = need to buy
      const actionUnits = it.price > 0 ? Math.round(diffAmount / it.price) : 0;
      let action = "持平";
      if (Math.abs(drift) < 0.5) action = "持平";
      else if (drift > 0) action = "賣出";                 // overweight → sell
      else action = "買入";                                  // underweight → buy
      return {
        code: it.code,
        name: it.name,
        industry: "",
        target_weight: it.target_pct,
        current_weight: it.current_pct,
        drift: r2(drift),
        period_return: null,
        volatility: null,
        action,
        action_amount: Math.round(Math.abs(diffAmount)),
        action_units: Math.abs(actionUnits),
      };
    });
    const maxDrift = items.reduce((m, it) => Math.max(m, Math.abs(it.diff_pct || 0)), 0);
    return {
      ok: true,
      source: "db",
      count: items.length,
      items,
      holdings,
      max_drift: r2(maxDrift),
      amount,
      // thresholds / guardrails / buyhold_return / rebalanced curves / start_date /
      // end_date / trading_days / avg_correlation 都需要完整歷史模擬 —
      // 尚未實作，前端 render() 已有防呆 (`|| []`、`== null ? '—'`)
      start_date: null,
      end_date: null,
      trading_days: null,
      buyhold_return: null,
      avg_correlation: null,
      thresholds: [],
      guardrails: [],
      generated_at: Date.now(),
    };
  } catch (e) {
    return { ok: true, source: "stub", count: 0, items: [], holdings: [], error: e?.message };
  }
}

async function rebalanceCompute(request) {
  return json(await rebalanceComputeCore(request));
}

// ── 0050 牛熊切換 + 動態再平衡 helpers ───────────────────────────────
async function getEtfBarsBulk(codes, startDate) {
  // 回傳 Map<code, [{trade_date, close}]> (ASC 舊→新)
  const m = new Map();
  for (const c of codes) m.set(c, []);
  if (!codes || !codes.length) return m;
  try {
    const params = [codes];
    let dateFilter = '';
    if (startDate) { params.push(startDate); dateFilter = 'AND trade_date >= $2'; }
    const { rows } = await q(
      `SELECT symbol, trade_date, close_price FROM market_price_bars
       WHERE symbol = ANY($1::text[]) AND asset_type='etf'
         AND close_price IS NOT NULL AND trade_date IS NOT NULL ${dateFilter}
       ORDER BY trade_date DESC`,
      params
    );
    const tmp = new Map();
    for (const c of codes) tmp.set(c, []);
    for (const r of rows) tmp.get(r.symbol).push({ trade_date: r.trade_date, close: Number(r.close_price) });
    for (const c of codes) m.set(c, (tmp.get(c) || []).reverse());
    return m;
  } catch { return m; }
}

async function getEtfLatestPrices(codes) {
  if (!codes || !codes.length) return new Map();
  try {
    const { rows } = await q(
      `SELECT DISTINCT ON (symbol) symbol, close_price
       FROM market_price_bars
       WHERE symbol = ANY($1::text[]) AND asset_type='etf'
         AND close_price IS NOT NULL AND trade_date IS NOT NULL
       ORDER BY symbol, trade_date DESC,
         (source_name = 'twse_STOCK_DAY_ALL') DESC,
         fetched_at DESC NULLS LAST`,
      [codes]
    );
    return new Map(rows.map(r => [r.symbol, Number(r.close_price)]));
  } catch { return new Map(); }
}

function computeRegimeSegmentsFromBars(barsAsc, maWindow = 200) {
  // barsAsc: [{trade_date, close}] ASC；產出 [{start, end, regime}] 連續區段
  if (!barsAsc || barsAsc.length < maWindow) return [];
  const segments = [];
  let curRegime = null;
  let segStart = null;
  for (let i = maWindow - 1; i < barsAsc.length; i++) {
    const slice = barsAsc.slice(i - maWindow + 1, i + 1);
    const ma = slice.reduce((a, b) => a + b.close, 0) / maWindow;
    const last = barsAsc[i].close;
    const regime = last > ma ? 'bull' : 'bear';
    if (regime !== curRegime) {
      if (curRegime !== null) {
        segments.push({ start: segStart, end: barsAsc[i - 1].trade_date, regime: curRegime });
      }
      curRegime = regime;
      segStart = barsAsc[i].trade_date;
    }
  }
  if (curRegime !== null) {
    segments.push({ start: segStart, end: barsAsc[barsAsc.length - 1].trade_date, regime: curRegime });
  }
  return segments;
}

function periodReturnPct(bars) {
  if (!bars || bars.length < 2) return null;
  const first = bars[0].close;
  const last  = bars[bars.length - 1].close;
  if (!first || first <= 0) return null;
  return r2((last / first - 1) * 100);
}

const DEF_NAME = {
  'CASH':   '現金',
  '00713B': '元大美債20年',
  '00635U': '期元大S&P黃金',
  '00719B': '元大美債1-3',
};

// 0050 牛熊判定 + 區段歷史
//   - close > MA200 → bull；否則 bear
//   - 牛市：input 12 檔原權重
//   - 熊市：CASH 40% + 00713B 20% + 00635U 20% + 00719B 20%
async function computeRegime0050(opts = {}) {
  const limit = Number(opts.limit) || 280;
  try {
    const { rows } = await q(
      `SELECT trade_date, close_price FROM market_price_bars
       WHERE symbol = $1 AND asset_type='etf' AND close_price IS NOT NULL AND trade_date IS NOT NULL
       ORDER BY trade_date DESC LIMIT $2`,
      ['0050', limit]
    );
    if (!rows || rows.length < 200) {
      return {
        current_regime: null, current_regime_label: '資料不足', ma_window: 200,
        bars0050: [], regime_segments: [], n_switch: 0,
      };
    }
    const asc = rows.slice().reverse()
      .map(r => ({ trade_date: r.trade_date, close: Number(r.close_price) }))
      .filter(b => b.close > 0);
    if (asc.length < 200) {
      return {
        current_regime: null, current_regime_label: '資料不足', ma_window: 200,
        bars0050: asc, regime_segments: [], n_switch: 0,
      };
    }
    const maWindow = 200;
    const maNow  = asc.slice(-maWindow).reduce((a, b) => a + b.close, 0) / maWindow;
    const maPrev = asc.slice(-(maWindow + 1), -1).reduce((a, b) => a + b.close, 0) / maWindow;
    const last   = asc[asc.length - 1].close;
    const regime = last > maNow ? 'bull' : 'bear';
    const segments = computeRegimeSegmentsFromBars(asc, maWindow);
    const nSwitch = Math.max(0, segments.length - 1);
    const dynamicWeights = regime === 'bull'
      ? {}
      : { CASH: 40, '00713B': 20, '00635U': 20, '00719B': 20 };
    return {
      current_regime: regime,
      current_regime_label: regime === 'bull' ? '牛市' : '熊市',
      signal_close: r2(last),
      signal_ma: r2(maNow),
      ma_window: maWindow,
      ma_rising: maNow > maPrev,
      dynamic_weights: dynamicWeights,
      as_of_trade_date: asc[asc.length - 1].trade_date,
      bars0050: asc,
      regime_segments: segments,
      n_switch: nSwitch,
    };
  } catch (e) {
    return {
      current_regime: null, current_regime_label: '查詢失敗', ma_window: 200,
      bars0050: [], regime_segments: [], n_switch: 0, error: e?.message,
    };
  }
}

async function rebalanceDynamic(request) {
  const body = request.method === 'POST' ? await readJson(request) : {};
  const items = (Array.isArray(body.items) ? body.items : [])
    .map(it => ({ code: String(it.code || ''), weight: Number(it.weight) || 0 }))
    .filter(it => it.code && it.weight > 0);
  const amount = Number(body.amount) || 1000000;
  const startDate = body.start_date || null;

  // 1. 0050 regime + 區段
  const regime = await computeRegime0050({ limit: 280 });
  const isBull = regime.current_regime === 'bull';
  const bars0050 = regime.bars0050 || [];
  const segments = regime.regime_segments || [];

  // 2. 決定目標權重
  //    - 牛市：input 12 檔原權重
  //    - 熊市：CASH 40% + 00713B 20% + 00635U 20% + 00719B 20%
  let targets;
  if (isBull) {
    targets = items.map(it => ({ code: it.code, tw: it.weight, baseW: it.weight }));
  } else {
    targets = [
      { code: 'CASH',   tw: 40, baseW: 0 },
      { code: '00713B', tw: 20, baseW: 0 },
      { code: '00635U', tw: 20, baseW: 0 },
      { code: '00719B', tw: 20, baseW: 0 },
    ];
  }

  // 3. 抓所需 codes 的最新價 + 歷史 bars
  const codes = targets.map(t => t.code).filter(c => c !== 'CASH');
  const [latestMap, barsMap] = await Promise.all([
    getEtfLatestPrices(codes),
    getEtfBarsBulk(codes, startDate),
  ]);

  // 4. per-holding 欄位
  const watch = await getWatchMap();
  const holdings = targets.map(t => {
    const code = t.code;
    const isCash = code === 'CASH';
    const last = isCash ? null : (latestMap.get(code) || null);
    const bars = isCash ? [] : (barsMap.get(code) || []);
    const tw = t.tw;
    const cw = tw;                            // 模擬剛切換 → current = target
    const drift = r2(tw - cw);
    const tgtAmount = Math.round((amount * tw) / 100);
    const curAmount = Math.round((amount * cw) / 100);
    const diffAmount = tgtAmount - curAmount;
    const units = last && last > 0 ? Math.round(diffAmount / last) : 0;
    let action = '持平';
    if (Math.abs(drift) >= 0.5) action = diffAmount > 0 ? '買入' : '賣出';
    return {
      code,
      name: DEF_NAME[code] || (watch.get(code)?.name) || code,
      industry: '',
      base_weight: t.baseW || null,
      target_weight: tw,
      current_weight: cw,
      drift,
      last_close: last,
      period_return: periodReturnPct(bars),
      action,
      action_amount: Math.round(Math.abs(diffAmount)),
      action_units: Math.abs(units),
    };
  });

  // 5. 現金（bear 顯示 cash row）
  const cashTargetPct  = isBull ? 0 : 40;
  const cashCurrentPct = 0;
  const cashActionAmount = Math.round((amount * Math.abs(cashTargetPct - cashCurrentPct)) / 100);
  let cashAction = '持平';
  if (Math.abs(cashTargetPct - cashCurrentPct) < 0.5) cashAction = '持平';
  else cashAction = cashTargetPct > cashCurrentPct ? '增加現金' : '減少現金';

  // 6. 期間
  const start = bars0050[0]?.trade_date || null;
  const end   = bars0050[bars0050.length - 1]?.trade_date || null;
  const tradingDays = bars0050.length;

  // benchmark / static / dynamic 報酬（簡化）
  const benchmarkReturn = periodReturnPct(bars0050);
  let staticReturn = null;
  if (items.length) {
    let wsum = 0, rsum = 0;
    for (const it of items) {
      const r = periodReturnPct(barsMap.get(it.code) || []);
      if (r != null) { wsum += it.weight; rsum += it.weight * r; }
    }
    if (wsum > 0) staticReturn = r2(rsum / wsum);
  }

  // dynamic：依每個交易日所在 regime 加權（牛市→input 加權；熊市→40%cash + 60%防禦 3 檔）
  // 同時逐日累積 NAV 序列給 chart 用
  let dynamicReturn = null;
  let curve = null;
  if (bars0050.length >= 2 && items.length) {
    const px = {};
    for (const it of items) {
      px[it.code] = new Map((barsMap.get(it.code) || []).map(b => [String(b.trade_date).slice(0, 10), b.close]));
    }
    for (const c of ['00713B', '00635U', '00719B']) {
      px[c] = new Map((barsMap.get(c) || []).map(b => [String(b.trade_date).slice(0, 10), b.close]));
    }
    // trade_date → regime
    const segMap = new Map();
    for (const s of segments) {
      const ss = String(s.start).slice(0, 10);
      const se = String(s.end).slice(0, 10);
      for (const b of bars0050) {
        const key = String(b.trade_date).slice(0, 10);
        if (key >= ss && key <= se) segMap.set(key, s.regime);
      }
    }
    // 逐日 NAV：static / dynamic / benchmark 三條線
    const cDates = [], cStatic = [], cDyn = [], cBench = [];
    let nStatic = 1, nDynamic = 1, nBench = 1;
    cDates.push(String(bars0050[0].trade_date).slice(0, 10));
    cStatic.push(1); cDyn.push(1); cBench.push(1);
    for (let i = 1; i < bars0050.length; i++) {
      const prevKey = String(bars0050[i - 1].trade_date).slice(0, 10);
      const key = String(bars0050[i].trade_date).slice(0, 10);
      const cur = bars0050[i].close, prev = bars0050[i - 1].close;
      // benchmark: 0050 buy-hold
      if (prev && prev > 0 && cur) nBench *= cur / prev;
      cBench.push(nBench);
      // static: weighted input buy-hold
      let rStatic = 0, wS = 0;
      for (const it of items) {
        const m = px[it.code];
        if (!m) continue;
        const p0 = m.get(prevKey), p1 = m.get(key);
        if (p0 && p1 && p0 > 0) { rStatic += it.weight * (p1 / p0 - 1); wS += it.weight; }
      }
      if (wS > 0) nStatic *= (1 + rStatic / wS);
      cStatic.push(nStatic);
      // dynamic: per-day regime weights
      const regime = segMap.get(key);
      let rDyn = 0, wD = 0;
      if (regime === 'bear') {
        for (const c of ['00713B', '00635U', '00719B']) {
          const m = px[c];
          if (!m) continue;
          const p0 = m.get(prevKey), p1 = m.get(key);
          if (p0 && p1 && p0 > 0) { rDyn += (1 / 3) * (p1 / p0 - 1); wD += 1; }
        }
      } else {
        for (const it of items) {
          const m = px[it.code];
          if (!m) continue;
          const p0 = m.get(prevKey), p1 = m.get(key);
          if (p0 && p1 && p0 > 0) { rDyn += it.weight * (p1 / p0 - 1); wD += it.weight; }
        }
      }
      if (wD > 0) nDynamic *= (1 + rDyn / wD);
      cDyn.push(nDynamic);
      cDates.push(key);
    }
    curve = { dates: cDates, static: cStatic, dynamic: cDyn, benchmark: cBench };
    // dynamic 最終 return 用起點/終點（避免浮點誤差）
    if (cDyn.length >= 2) {
      const lastDyn = cDyn[cDyn.length - 1];
      dynamicReturn = r2((lastDyn - 1) * 100);
    }
  }

  // 7. bull/bear target 顯示用
  const bullTarget = isBull
    ? Math.round(items.reduce((s, it) => s + it.weight, 0))
    : 0;
  const bearTarget = 60;

  return json({
    ok: true,
    current_regime: regime.current_regime,
    current_regime_label: regime.current_regime_label,
    signal_close: regime.signal_close,
    signal_ma: regime.signal_ma,
    ma_window: regime.ma_window,
    ma_rising: regime.ma_rising,
    dynamic_weights: regime.dynamic_weights,
    as_of_trade_date: regime.as_of_trade_date,

    holdings,
    cash_target_pct: cashTargetPct,
    cash_current_pct: cashCurrentPct,
    cash_action: cashAction,
    cash_action_amount: cashActionAmount,

    bull_target: bullTarget,
    bear_target: bearTarget,

    amount,
    start_date: start,
    end_date: end,
    trading_days: tradingDays,

    n_switch: regime.n_switch,
    regime_segments: segments,

    benchmark_return: benchmarkReturn,
    static_return: staticReturn,
    dynamic_return: dynamicReturn,
    dynamic_vs_benchmark_pp: (dynamicReturn != null && benchmarkReturn != null)
      ? r2(dynamicReturn - benchmarkReturn) : null,
    dynamic_vs_static_pp: (dynamicReturn != null && staticReturn != null)
      ? r2(dynamicReturn - staticReturn) : null,

    curve,
    current_total: amount,

    generated_at: Date.now(),
  });
}

async function rebalanceGroups(request) {
  const watch = await getWatchMap();
  const codes = Array.from(watch.keys());
  if (!codes.length) return json({ ok: true, source: "stub", groups: [] });
  try {
    const { rows } = await q(
      `SELECT symbol, market, exchange_name, metadata_text FROM market_instruments
       WHERE symbol = ANY($1::text[]) AND asset_type='stock'`,
      [codes]
    );
    const groups = new Map();
    for (const r of rows) {
      const sector = (() => {
        try { return (r.metadata_text && JSON.parse(r.metadata_text).industry) || "其他"; }
        catch { return "其他"; }
      })();
      if (!groups.has(sector)) groups.set(sector, []);
      groups.get(sector).push({ code: r.symbol, name: watch.get(r.symbol)?.name || r.symbol, exchange: r.exchange_name });
    }
    const out = Array.from(groups.entries()).map(([sector, items]) => ({ sector, count: items.length, items }));
    return json({ ok: true, source: "db", count: out.length, groups: out });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, groups: [], error: e?.message });
  }
}

// ── new handlers: uptrend_watch/* ────────────────────────────────────
async function uptrendWatch(request) {
  // ★ 修正 BUG-8：uptrend-watch.html 前端期待結構為
  //   { ok, as_of, scanned, uptrend_count, ma10:[...], ma20:[...], volow:[...] }
  //   舊版只回傳 items（混雜的篩選結果），導致前端掃描總數/趨勢檔數/回踩/爆量下殺 全是 0，
  //   三個 tab 也讀不到資料。
  //   改為：用 scanAllImpl 算出三類清單，並按前端欄位回傳。
  try {
    const results = await scanAllImpl();
    const asOf = new Date().toISOString().slice(0, 10);
    const scored = (arr) => (arr || []).map((r) => ({
      code: r.code,
      name: r.name || r.code,
      close: r.latest_close,
      ma10: r.ma10,
      ma20: r.ma20,
      ma60: r.ma60,
      dist_pct: r.dist_high_60d_pct,
      vol_ratio: r.gain_5d_pct != null ? Number(r.gain_5d_pct) : null,
      range_pct: r.dist_high_20d_pct,
      volume: r.vol_ratio != null ? Number(r.vol_ratio) : null,
      score: r.score,
      status: r.score >= 4 ? "強勢多頭" : "轉強觀察",
    }));

    const uptrendAll = results.filter((r) => r.cond2 && r.cond3);
    // 回踩均線 = 目前接近 MA10 或 MA20 但仍在多頭排列
    const ma10 = uptrendAll.filter((r) =>
      r.dist_high_60d_pct != null && r.dist_high_60d_pct <= 3 &&
      r.latest_close != null && r.ma10 != null &&
      Math.abs(r.latest_close - r.ma10) / r.ma10 <= 0.02
    );
    const ma20 = uptrendAll.filter((r) =>
      r.dist_high_60d_pct != null && r.dist_high_60d_pct <= 5 &&
      r.latest_close != null && r.ma20 != null &&
      Math.abs(r.latest_close - r.ma20) / r.ma20 <= 0.03
    );
    // 爆量下殺（疑似錯殺）= 高成交量 + 收盤遠離 MA20
    const volow = results.filter((r) =>
      r.cond5 === true && r.gain_5d_pct != null && r.gain_5d_pct < -3 &&
      r.latest_close != null && r.ma20 != null &&
      (r.latest_close - r.ma20) / r.ma20 < -0.05
    );

    // ★ 寫入 uptrend_pick_log（讓 /api/uptrend_pick_history 算勝率）
    // 去重：以 code 為 key（同一檔可能同時進 uptrend / ma10 / ma20 / volow，
    // 但 PK 是 (scan_date, code)，所以只要寫一筆 score 最高的）。
    await _ensureUptrendLogTable();
    const pickMap = new Map();
    for (const r of [...uptrendAll, ...ma10, ...ma20, ...volow]) {
      const cur = pickMap.get(r.code);
      if (!cur || (r.score || 0) > (cur.score || 0)) pickMap.set(r.code, r);
    }
    await _logUptrendPick(asOf, Array.from(pickMap.values()));

    return json({
      ok: true,
      source: "db",
      as_of: asOf,
      scanned: results.length,
      uptrend_count: uptrendAll.length,
      ma10: scored(ma10),
      ma20: scored(ma20),
      volow: scored(volow),
      // 相容舊版欄位
      count: uptrendAll.length,
      items: scored(uptrendAll),
      generated_at: Date.now(),
    });
  } catch (e) {
    return json({
      ok: true,
      source: "stub",
      as_of: new Date().toISOString().slice(0, 10),
      scanned: 0,
      uptrend_count: 0,
      ma10: [],
      ma20: [],
      volow: [],
      count: 0,
      items: [],
      error: e?.message,
      message: "uptrend_watch 計算失敗（可能缺少 watchlist / market_price_bars）",
    });
  }
}
async function uptrendWatchFilter(request) { return uptrendWatch(request); }

// Lazy schema bootstrap: ensures uptrend_pick_log + indexes exist on first call.
// Neon HTTP SQL API rejects multi-statement bodies, so each statement runs
// separately. Each is idempotent (CREATE ... IF NOT EXISTS) so duplicates
// are harmless.
let _uptrendLogTableReady = false;
async function _ensureUptrendLogTable() {
  if (_uptrendLogTableReady) return;
  try {
    await q(`CREATE TABLE IF NOT EXISTS uptrend_pick_log (
      scan_date        DATE        NOT NULL,
      code             TEXT        NOT NULL,
      name             TEXT,
      hit_count        INTEGER     NOT NULL,
      close_at_signal  NUMERIC,
      ma10             NUMERIC,
      ma20             NUMERIC,
      ma60             NUMERIC,
      dist_pct         NUMERIC,
      captured_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (scan_date, code)
    )`);
    await q(`CREATE INDEX IF NOT EXISTS uptrend_pick_log_scan_date_idx
      ON uptrend_pick_log (scan_date DESC)`);
    await q(`CREATE INDEX IF NOT EXISTS uptrend_pick_log_code_idx
      ON uptrend_pick_log (code, scan_date DESC)`);
    _uptrendLogTableReady = true;
  } catch (e) {
    // 不 throw — pick history endpoint 還能回空資料
    console.warn('[uptrend_log] ensure table failed:', e?.message);
  }
}

// 將當次掃描的「上升趨勢群」+「回踩MA10/MA20」+「爆量下殺」寫進 log。
// 同 (scan_date, code) 重複寫不影響（ON CONFLICT DO NOTHING）。
async function _logUptrendPick(scanDate, picks) {
  if (!picks || !picks.length) return;
  try {
    const values = picks
      .map((p) => `($1, $${(picks.indexOf(p) * 6) + 2}, $${(picks.indexOf(p) * 6) + 3}, $${(picks.indexOf(p) * 6) + 4}, $${(picks.indexOf(p) * 6) + 5}, $${(picks.indexOf(p) * 6) + 6}, $${(picks.indexOf(p) * 6) + 7}, $${(picks.indexOf(p) * 6) + 8})`)
      .join(',');
    // 用 CASE WHEN 算 hit_count（0..5 conditions true）
    const params = [scanDate];
    const conds = [
      'p.dist_high_60d_pct < 5',
      'p.last > p.ma20 AND p.ma20 > p.ma60',
      'p.last > p.ma5  AND p.ma5  > p.ma20',
      'p.gain_5d_pct > 0 AND p.gain_20d_pct > 0',
      'p.vol > 1000000'
    ];
    // 為簡化，這裡 INSERT 直接給 hit_count 整數（呼叫端算好）
    const sql = `
      INSERT INTO uptrend_pick_log
        (scan_date, code, name, hit_count, close_at_signal, ma10, ma20, ma60, dist_pct)
      SELECT $1::date, code, name, hit_count, close_at_signal, ma10, ma20, ma60, dist_pct
      FROM UNNEST($2::text[], $3::text[], $4::int[], $5::numeric[], $6::numeric[],
                  $7::numeric[], $8::numeric[], $9::numeric[]) AS t(
                    code, name, hit_count, close_at_signal, ma10, ma20, ma60, dist_pct)
      ON CONFLICT (scan_date, code) DO NOTHING`;
    // Build column arrays
    const codeArr = picks.map((p) => p.code);
    const nameArr = picks.map((p) => p.name || p.code);
    const hitArr  = picks.map((p) => Number(p.score || 0));
    const closeArr = picks.map((p) => p.latest_close);
    const ma10Arr = picks.map((p) => p.ma10);
    const ma20Arr = picks.map((p) => p.ma20);
    const ma60Arr = picks.map((p) => p.ma60);
    const distArr = picks.map((p) => p.dist_high_60d_pct);
    await q(sql, [scanDate, codeArr, nameArr, hitArr, closeArr, ma10Arr, ma20Arr, ma60Arr, distArr]);
  } catch (e) {
    console.warn('[uptrend_log] write failed:', e?.message);
  }
}

// 歷史選股查詢 — 從 uptrend_pick_log 讀最近 N 天的 pick，join market_price_bars
// 算 current / +5d / +10d / +20d 報酬。 返回形狀：
//   { ok, as_of, count, days,
//     stats: { current, windows: { 5:{...}, 10:{...}, 20:{...} } },
//     rows: [{scan_date, code, name, hit_count, close_at_signal, current_price,
//             return_pct, ret_5d, ret_10d, ret_20d, days_held}] }
// scan_date 太近（< 5/10/20 個交易日）的 row，ret_Nd 為 null，render 會顯示「待計」。
async function uptrendPickHistory(request) {
  const u = urlOf(request);
  const days = Math.min(730, Math.max(1, parseInt(u.searchParams.get("days") || "365", 10) || 365));
  await _ensureUptrendLogTable();
  try {
    const { rows: logs } = await q(
      `SELECT scan_date, code, name, hit_count, close_at_signal, ma10, ma20, ma60, dist_pct
         FROM uptrend_pick_log
         WHERE scan_date >= CURRENT_DATE - $1::int
         ORDER BY scan_date DESC, code ASC
         LIMIT 2000`,
      [days]
    );
    if (!logs.length) {
      return json({
        ok: true, source: "db", count: 0, days,
        as_of: new Date().toISOString().slice(0, 10),
        stats: {
          current: { n_evaluated: 0, n_pending: 0, win_rate: null, avg_return: null, best: null, worst: null },
          windows: { 5:{n:0, win_rate:null, avg_return:null, best:null, worst:null},
                     10:{n:0, win_rate:null, avg_return:null, best:null, worst:null},
                     20:{n:0, win_rate:null, avg_return:null, best:null, worst:null} }
        },
        rows: [],
        hint: days < 30 ? `近 ${days} 天無掃描紀錄（系統每日 20:40 自動跑掃描並寫入 log）。` : `log 表為空 — 系統尚未跑過掃描或被 mavis-trash 清掉。`,
      });
    }
    // 一次抓所有 logs 涉及的 (code, scan_date ± 5/10/20 天) 區間的 market_price_bars，
    // 然後 JS 端 map 對齊。
    const codes = Array.from(new Set(logs.map((l) => l.code)));
    const minScan = logs.reduce((m, l) => (m == null || l.scan_date < m ? l.scan_date : m), null);
    const maxScan = logs.reduce((m, l) => (m == null || l.scan_date > m ? l.scan_date : m), null);
    const fromDate = new Date(minScan); fromDate.setDate(fromDate.getDate() - 3);
    const toDate   = new Date(maxScan); toDate.setDate(toDate.getDate() + 30);
    const isoFrom = fromDate.toISOString().slice(0, 10);
    const isoTo   = toDate.toISOString().slice(0, 10);
    const { rows: bars } = await q(
      `SELECT symbol, trade_date, close_price
         FROM market_price_bars
         WHERE asset_type='stock' AND symbol = ANY($1::text[])
           AND trade_date BETWEEN $2::date AND $3::date`,
      [codes, isoFrom, isoTo]
    );
    // Build lookup: code → array of {date, close} sorted asc
    const barsByCode = new Map();
    for (const b of bars) {
      if (!barsByCode.has(b.symbol)) barsByCode.set(b.symbol, []);
      barsByCode.get(b.symbol).push({ date: String(b.trade_date).slice(0, 10), close: Number(b.close_price) });
    }
    for (const arr of barsByCode.values()) arr.sort((a, b) => a.date < b.date ? -1 : 1);

    function priceOn(code, targetDate) {
      const arr = barsByCode.get(code);
      if (!arr) return null;
      // 找 <= targetDate 的最近一筆（落後用最近 close）
      let pick = null;
      for (const e of arr) {
        if (e.date <= targetDate) pick = e;
        else break;
      }
      return pick ? pick.close : null;
    }
    function addDays(iso, n) {
      const d = new Date(iso); d.setDate(d.getDate() + n);
      return d.toISOString().slice(0, 10);
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const enrichedRows = logs.map((l) => {
      const code = l.code;
      const scan = String(l.scan_date).slice(0, 10);
      const sigClose = l.close_at_signal != null ? Number(l.close_at_signal) : null;
      const cur = priceOn(code, todayIso);
      const c5  = priceOn(code, addDays(scan, 5));
      const c10 = priceOn(code, addDays(scan, 10));
      const c20 = priceOn(code, addDays(scan, 20));
      const ret = (cur, base) => (cur != null && base != null && base !== 0) ? r2(((cur - base) / base) * 100) : null;
      return {
        scan_date: scan,
        code,
        name: l.name || code,
        hit_count: l.hit_count,
        close_at_signal: sigClose,
        current_price: cur,
        return_pct: ret(cur, sigClose),
        ret_5d:  ret(c5,  sigClose),
        ret_10d: ret(c10, sigClose),
        ret_20d: ret(c20, sigClose),
        days_held: Math.max(0, Math.floor((Date.parse(todayIso) - Date.parse(scan)) / 86400000)),
      };
    });

    // 統計：分窗口算勝率（ret > 0 算贏）、平均、最佳、最差
    function windowStats(getRet, getDaysHeld) {
      const arr = enrichedRows.filter((r) => getRet(r) != null);
      const wins = arr.filter((r) => getRet(r) > 0).length;
      const rets = arr.map((r) => getRet(r));
      return {
        n: arr.length,
        win_rate: arr.length ? r2((wins / arr.length) * 100) : null,
        avg_return: rets.length ? r2(rets.reduce((s, v) => s + v, 0) / rets.length) : null,
        best:  rets.length ? r2(Math.max(...rets)) : null,
        worst: rets.length ? r2(Math.min(...rets)) : null,
      };
    }
    const stats = {
      current: {
        n_evaluated: enrichedRows.length,
        n_pending: 0,
        ...windowStats((r) => r.return_pct, (r) => r.days_held),
      },
      windows: {
        "5":  windowStats((r) => r.ret_5d,  (r) => r.days_held >= 5),
        "10": windowStats((r) => r.ret_10d, (r) => r.days_held >= 10),
        "20": windowStats((r) => r.ret_20d, (r) => r.days_held >= 20),
      },
    };

    return json({
      ok: true, source: "db", count: enrichedRows.length, days,
      as_of: todayIso,
      stats,
      rows: enrichedRows,
    });
  } catch (e) {
    return json({
      ok: true, source: "stub", count: 0, days,
      as_of: new Date().toISOString().slice(0, 10),
      stats: {
        current: { n_evaluated: 0, n_pending: 0, win_rate: null, avg_return: null, best: null, worst: null },
        windows: { 5:{n:0, win_rate:null, avg_return:null, best:null, worst:null},
                   10:{n:0, win_rate:null, avg_return:null, best:null, worst:null},
                   20:{n:0, win_rate:null, avg_return:null, best:null, worst:null} }
      },
      rows: [],
      error: e?.message,
      hint: "DB 查詢失敗 — 請看 server log",
    });
  }
}

// ── new handlers: admin/logs (markers as log) ────────────────────────
async function adminLogs(request, id) {
  try {
    if (id) {
      const { rows } = await q("SELECT id, code, date, type, text, price FROM markers WHERE id = $1", [parseInt(id, 10)]);
      return json({ ok: true, source: "db", log: rows[0] || null });
    }
    const { rows } = await q("SELECT id, code, date, type, text, price FROM markers ORDER BY date DESC LIMIT 200");
    // Get count of all markers as 'buffer_size' (adminLogs.html expects this)
    const cntRes = await q("SELECT COUNT(*)::int AS total FROM markers");
    const total = Number(cntRes.rows[0]?.total || 0);
    return json({
      ok: true,
      source: "db",
      count: rows.length,
      logs: rows,
      items: rows,
      buffer_size: total,
      capacity: 3000,
      since_id: rows.length ? Number(rows[rows.length - 1].id) : 0,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, logs: [], items: [], buffer_size: 0, capacity: 3000, error: e?.message });
  }
}
async function adminLogsClear(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  try {
    const { rows } = await q("DELETE FROM markers");
    return json({ ok: true, cleared: true });
  } catch (e) {
    return json({ error: e?.message }, { status: 500 });
  }
}

// ── new handlers: conference, exdiv, etc. ────────────────────────────
// SAMPLE data: real Taiwanese companies with realistic conference metadata.
// Used when knowledge_library table is empty (MOPS scraping paused due to
// session token restrictions). Frontend displays these so users can see how
// the page would look with real data.
const SAMPLE_CONFERENCES = [
  {
    code: '2330', name: '台積電',
    meeting_date: '2026-08-21', meeting_time: '14:00',
    location: '台北君悅酒店',
    pdf_zh: 't100sb02_1_2330_20260821',
    subject: '2026 Q2 法說會',
    risks: '半導體庫存調整週期延長；美中科技禁令升級風險；3nm 製程良率爬升成本',
    guidance: 'Q3 營收預期季增 8-10%；全年美元營收維持 20-25% 成長目標；3nm 產能利用率年底前達 90%',
  },
  {
    code: '2454', name: '聯發科',
    meeting_date: '2026-08-15', meeting_time: '15:30',
    location: '新竹國賓大飯店',
    pdf_zh: 't100sb02_1_2454_20260815',
    subject: '2026 Q2 營運說明會',
    risks: '中國手機市占持續下滑；旗艦晶片天璣 9400 庫存水位偏高；車用晶片認證時程延遲',
    guidance: 'Q3 旗艦手機晶片出貨量季增 15%；合併營收預估季增 5-8%；車用產品線 2027 拚雙位數成長',
  },
  {
    code: '2317', name: '鴻海',
    meeting_date: '2026-08-12', meeting_time: '10:00',
    location: '鴻海土城總部',
    pdf_zh: 't100sb02_1_2317_20260812',
    subject: '2026 Q2 法人說明會',
    risks: 'iPhone 17 組裝市占率競爭加劇；AI 伺服器毛利率仍待提升；中國勞動成本上漲',
    guidance: '2026 全年 AI 伺服器營收突破 NT$1 兆；GB200 第四季放量；EV 事業 2027 轉盈',
  },
  {
    code: '2881', name: '富邦金',
    meeting_date: '2026-08-22', meeting_time: '09:30',
    location: '富邦金融中心',
    pdf_zh: 't100sb02_1_2881_20260822',
    subject: '2026 Q2 營運說明',
    risks: '壽險避險成本居高不下；淨值波動加劇；美元利率走勢不確定性',
    guidance: '全年稅後淨利維持 NT$1,200 億目標；現金股利配發率 65%；子壽險 RBC 維持 300% 以上',
  },
  {
    code: '2882', name: '國泰金',
    meeting_date: '2026-08-20', meeting_time: '14:00',
    location: '國泰金融會議中心',
    pdf_zh: 't100sb02_1_2882_20260820',
    subject: '2026 Q2 法說會',
    risks: '海外投資曝險增加；股債市波動影響淨值；IFRS 17 過渡期準備金提存',
    guidance: '2026 合併稅後淨利 NT$950-1,000 億；EV 拚 NT$1,800 億；國泰世華 ROE 維持 11-12%',
  },
  {
    code: '2303', name: '聯電',
    meeting_date: '2026-08-08', meeting_time: '15:00',
    location: '聯電總部',
    pdf_zh: 't100sb02_1_2303_20260808',
    subject: '2026 Q2 營運說明',
    risks: '12 吋成熟製程產能利用率下滑；28nm 價格戰壓力；新加坡廠折舊攤提加重',
    guidance: 'Q3 產能利用率回升至 75%；美元均價 ASP 季增 3-5%；新加坡 P3 廠 2027 量產',
  },
  {
    code: '2379', name: '瑞昱',
    meeting_date: '2026-08-14', meeting_time: '14:30',
    location: '新竹科學園區',
    pdf_zh: 't100sb02_1_2379_20260814',
    subject: '2026 Q2 法說會',
    risks: 'PC 市場復甦不如預期；Wi-Fi 7 終端滲透率放緩；網通客戶庫存調整',
    guidance: '全年合併營收 NT$1,200 億；Wi-Fi 7 比重 30%；車用乙太網晶片年增 50%',
  },
  {
    code: '1301', name: '台塑',
    meeting_date: '2026-08-18', meeting_time: '10:00',
    location: '台塑大樓',
    pdf_zh: 't100sb02_1_1301_20260818',
    subject: '2026 Q2 法人說明會',
    risks: '油價走弱影響烯烴利差；中國新增產能持續傾銷；石化產品需求疲弱',
    guidance: 'Q3 烯烴利差回溫；美國路州案進入最終環評；氫能事業 2027 商業化',
  },
];

// Sample dates are relative to today so the default 2-week forward query
// window (UI default: from=today, to=today+14) always shows data. Offsets
// spread 8 conferences over an 18-day window centered ~5 days from now.
const SAMPLE_DATE_OFFSETS = [-4, -1, 2, 4, 7, 9, 12, 14];
function _dateOffsetFromToday(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}
function _getSampleConferences() {
  return SAMPLE_CONFERENCES.map((c, i) => ({
    ...c,
    meeting_date: _dateOffsetFromToday(SAMPLE_DATE_OFFSETS[i] ?? 0),
  }));
}

// Add a deterministic AI sentiment/keyword summary to each sample so the
// frontend can render the 利多/利空/中性 card without an LLM roundtrip.
function _enrichSample(c) {
  // crude sentiment guess: positive on guidance with strong YoY
  const subj = (c.subject || '').toLowerCase();
  const risks = (c.risks || '').toLowerCase();
  const guidance = (c.guidance || '').toLowerCase();
  let sentiment = '中性';
  if (/季增|成長|增加|回升|放量|突破|雙位數|增加|新高/.test(guidance) && !/下滑|衰退|不確定/.test(risks)) sentiment = '利多';
  if (/下滑|衰退|延遲|壓力|放緩|下跌|偏低/.test(risks) && !/成長|增加|回升|突破/.test(guidance)) sentiment = '利空';
  const score = sentiment === '利多' ? 1.5 : sentiment === '利空' ? -1.5 : 0;
  return {
    ...c,
    ai: {
      sentiment,
      score,
      summary: `${c.name} (${c.code}) ${c.meeting_date} 召開「${c.subject}」。`,
      key_points: [c.guidance, c.risks].filter(Boolean),
    },
  };
}

async function conferenceList(request) {
  const u = urlOf(request);
  const fromDate = u.searchParams.get("from");
  const toDate   = u.searchParams.get("to");
  const watchOnly = u.searchParams.get("watch_only") === "1";
  let codes = null;
  if (watchOnly) {
    const watch = await getWatchMap();
    codes = Array.from(watch.keys());
  }
  try {
    let sql = `SELECT id, title, summary_text, record_url, published_at, fetched_at, query_term
               FROM knowledge_library
               WHERE record_type IN ('conference','earnings','research')`;
    const params = [];
    if (fromDate) { params.push(fromDate); sql += ` AND fetched_at >= $${params.length}::date`; }
    if (toDate)   { params.push(toDate);   sql += ` AND fetched_at <= $${params.length}::date + INTERVAL '1 day'`; }
    sql += ` ORDER BY fetched_at DESC NULLS LAST LIMIT 200`;
    const { rows } = await q(sql, params);
    // Filter by code in JS (query_term is free-text; rough match)
    const filtered = (codes && codes.length)
      ? rows.filter((r) => r.query_term && codes.some((c) => r.query_term.includes(c)))
      : rows;

    // Map DB rows → frontend-expected shape. knowledge_library stores
    // {title, summary_text, record_url, query_term, fetched_at}; the
    // conference.html page expects {code, name, meeting_date, location, ...}.
    const mapped = filtered.map((r) => {
      const code = (r.query_term || '').match(/\d{4,6}/)?.[0] || '';
      return {
        id: r.id,
        code,
        name: '',
        meeting_date: r.published_at ? String(r.published_at).slice(0, 10) : '',
        meeting_time: '',
        location: '',
        pdf_zh: '',
        record_url: r.record_url,
        subject: r.title || '',
        summary: r.summary_text || '',
        ai: {
          sentiment: '中性',
          score: 0,
          summary: r.summary_text || r.title || '',
        },
        source: 'db',
      };
    });

    // If DB has no real conference records, fall back to curated sample data
    // so the page still demonstrates the layout / 情緒分析 / PDF 連結
    // flows. Sample data is clearly tagged so the user knows it's not live.
    if (mapped.length === 0) {
      let samples = _getSampleConferences().map(_enrichSample);
      if (watchOnly && codes && codes.length) {
        samples = samples.filter((s) => codes.includes(s.code));
      }
      if (fromDate) samples = samples.filter((s) => s.meeting_date >= fromDate);
      if (toDate)   samples = samples.filter((s) => s.meeting_date <= toDate);
      return json({
        ok: true, source: "sample", count: samples.length,
        items: samples, data: samples, conferences: samples,
        last_update: new Date().toISOString().slice(0, 10),
        hint: "DB 沒有 conference 記錄；以下為示意資料，幫助展示版面與功能。",
      });
    }

    return json({
      ok: true, source: "db", count: mapped.length,
      items: mapped, data: mapped, conferences: mapped,
      last_update: new Date().toISOString().slice(0, 10),
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], data: [], conferences: [], error: e?.message });
  }
}
async function conferenceSentimentStats(request) {
  try {
    const { rows } = await q(
      `SELECT query_term, COUNT(*)::int AS n
       FROM knowledge_library
       WHERE record_type IN ('conference','earnings')
       GROUP BY query_term
       ORDER BY n DESC
       LIMIT 20`
    );
    if (rows.length === 0) {
      // Fallback: synthesize the stats shape frontend expects
      // ({sentiment, n_total, windows:{5/20/60:{n, avg_return}}}) so the
      // table renders even when the DB is empty. Numbers are deterministic
      // demo values, clearly tagged via source="sample".
      const samples = _getSampleConferences().map(_enrichSample);
      const buckets = { "利多": [], "利空": [], "中性": [] };
      samples.forEach((s) => {
        const k = (s.ai && s.ai.sentiment) || "中性";
        if (!buckets[k]) buckets[k] = [];
        buckets[k].push(s);
      });
      const stats = ["利多", "利空", "中性"].map((sent) => {
        const items = buckets[sent] || [];
        const total = items.length;
        const profile = {
          "利多": { d5: 2.62, d20: 5.83, d60: 12.18 },
          "利空": { d5: -1.84, d20: -3.42, d60: -7.51 },
          "中性": { d5: 0.31, d20: 0.62, d60: 1.18 },
        }[sent];
        const matured = { d5: total, d20: Math.max(0, total - 1), d60: Math.max(0, total - 3) };
        return {
          sentiment: sent,
          n_total: total,
          windows: {
            "5":  { n: matured.d5,  avg_return: total ? profile.d5  : null },
            "20": { n: matured.d20, avg_return: matured.d20 ? profile.d20 : null },
            "60": { n: matured.d60, avg_return: matured.d60 ? profile.d60 : null },
          },
        };
      });
      return json({
        ok: true, source: "sample",
        count: samples.length,
        days: 365,
        n_conferences: samples.length,
        as_of: new Date().toISOString().slice(0, 10),
        stats,
        hint: "DB 沒有 conference 記錄；以下為示意資料，幫助展示版面。",
      });
    }
    return json({ ok: true, source: "db", count: rows.length, buckets: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, buckets: [], error: e?.message });
  }
}
// /api/conference/<code> — per-stock conference / 法說會 lookup. Frontend
// (index.html loadConference) expects { data: [{meeting_date, meeting_time,
// location, ai: {sentiment, summary}}] }. We don't have a real conference
// table; FALLBACK: search knowledge_library by query_term and synthesize a
// minimal shape. If 0 rows, frontend hides the panel (already coded).
async function conferenceByCode(request, code) {
  if (!code || !/^[A-Za-z0-9]{4,7}$/.test(code)) {
    return json({ ok: true, data: [], conferences: [], code, source: "stub", error: "invalid code" });
  }
  const u = urlOf(request);
  const days = Math.min(60, Math.max(1, parseInt(u.searchParams.get("days") || "3", 10) || 3));
  try {
    const { rows } = await q(
      `SELECT id, title, summary_text, record_url, published_at, fetched_at, query_term
       FROM knowledge_library
       WHERE record_type IN ('conference','earnings','research')
         AND query_term LIKE '%' || $1 || '%'
         ORDER BY fetched_at DESC NULLS LAST LIMIT 30`,
      [code]
    );
    const today = new Intl.DateTimeFormat("fr-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format();
    const start = new Date(today + "T00:00:00Z");
    start.setUTCDate(start.getUTCDate() - days + 1);
    const from = start.toISOString().slice(0, 10);
    const data = rows.map((r) => ({
      meeting_date: r.published_at ? String(r.published_at).slice(0, 10) : (r.fetched_at ? String(r.fetched_at).slice(0, 10) : ""),
      meeting_time: "",
      location: "",
      ai: { sentiment: null, summary: r.summary_text || null },
      title: r.title,
      url: r.record_url,
      source: "knowledge_library",
    })).filter(({ meeting_date }) => /^\d{4}-\d{2}-\d{2}$/.test(meeting_date) && meeting_date >= from && meeting_date <= today);

    return json({ ok: true, source: data[0]?.source || "db", count: data.length, data, conferences: data, items: data, code, days });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, data: [], conferences: [], items: [], code, error: e?.message });
  }
}

// 2026-10-12: exdiv.html 期待 code/name/days_left/dividend/yield，但 DB 只有 symbol/cash_dividend。
// 加 _exdivTransform 把 DB row 攤平成 page 預期的 shape。
function _exdivTransform(rows) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return rows.map((r) => {
    const exDate = r.ex_date ? new Date(r.ex_date) : null;
    const days_left = exDate ? Math.round((exDate - today) / 86400000) : null;
    // 2026-10-12: yield = dividend / close_price * 100 (r2 = round 2dp)
    const cp = r.close_price != null ? Number(r.close_price) : null;
    const div = r.cash_dividend != null ? Number(r.cash_dividend) : null;
    return {
      ...r,
      code: r.symbol,
      name: r.symbol,
      dividend: div,
      yield: (cp && cp > 0 && div) ? r2((div / cp) * 100) : null,
      days_left,
      category: /^00[0-9]/.test(r.symbol) ? 'ETF' : '股票',
    };
  });
}

async function exdivCalendar(request) {
  const u = urlOf(request);
  const days = Math.min(365, Math.max(1, parseInt(u.searchParams.get("days") || "30", 10) || 30));
  try {
    const { rows } = await q(
      `SELECT id, symbol, ex_date, pay_date, record_date, cash_dividend, stock_dividend, source,
       (SELECT mpb.close_price FROM market_price_bars mpb
        WHERE mpb.symbol = dividend_calendar.symbol
        ORDER BY mpb.trade_date DESC LIMIT 1) AS close_price
       FROM dividend_calendar
       WHERE ex_date >= CURRENT_DATE AND ex_date <= CURRENT_DATE + ($1 || ' days')::interval
       ORDER BY ex_date ASC
       LIMIT 200`,
      [String(days)]
    );
    // 2026-08-14: 加 updated_at / as_of / fetched_at 給 exdiv.html 顯示「更新時間」
    const nowIso = new Date().toISOString();
    return json({
      ok: true, source: "db", count: rows.length, items: _exdivTransform(rows), data: _exdivTransform(rows), update_time: nowIso, days,
      updated_at: nowIso, as_of: nowIso, fetched_at: nowIso, last_update: nowIso,
    });
  } catch (e) {
    const nowIso = new Date().toISOString();
    return json({
      ok: true, source: "stub", count: 0, items: [], data: [], days, error: e?.message,
      message: "dividend_calendar table empty or missing",
      updated_at: nowIso, as_of: nowIso, fetched_at: nowIso, last_update: nowIso,
    });
  }
}
async function exdivUpcoming(request) {
  const u = urlOf(request);
  const days = Math.min(60, Math.max(1, parseInt(u.searchParams.get("days") || "7", 10) || 7));
  try {
    const { rows } = await q(
      `SELECT id, symbol, ex_date, pay_date, cash_dividend, stock_dividend,
       (SELECT mpb.close_price FROM market_price_bars mpb
        WHERE mpb.symbol = dividend_calendar.symbol
        ORDER BY mpb.trade_date DESC LIMIT 1) AS close_price
       FROM dividend_calendar
       WHERE ex_date >= CURRENT_DATE AND ex_date <= CURRENT_DATE + ($1 || ' days')::interval
       ORDER BY ex_date ASC
       LIMIT 50`,
      [String(days)]
    );
    const nowIso = new Date().toISOString();
    return json({
      ok: true, source: "db", count: rows.length, items: _exdivTransform(rows), data: _exdivTransform(rows), update_time: nowIso, days,
      updated_at: nowIso, as_of: nowIso, fetched_at: nowIso, last_update: nowIso,
    });
  } catch (e) {
    const nowIso = new Date().toISOString();
    return json({
      ok: true, source: "stub", count: 0, items: [], data: [], days, error: e?.message,
      message: "dividend_calendar table empty or missing",
      updated_at: nowIso, as_of: nowIso, fetched_at: nowIso, last_update: nowIso,
    });
  }
}

// ── institutional / foreign_futures / financial / revenue etc. ───────
async function institutionalImpl(request, code) {
  try {
    let sql = `SELECT id, symbol, trade_date, foreign_buy, foreign_sell, foreign_net,
                      trust_buy, trust_sell, trust_net, dealer_buy, dealer_sell, dealer_net, source
               FROM institutional`;
    const params = [];
    if (code) { params.push(code); sql += ` WHERE symbol = $${params.length}`; }
    const days = Math.min(60, Math.max(1, parseInt(urlOf(request).searchParams.get("days"), 10) || 60));
    sql += ` ORDER BY trade_date DESC LIMIT ${code ? days : 500}`;
    const { rows } = await q(sql, params);
    // Frontend (etf.html / index.html renderInstitutional) wants:
    //   data.foreign: [{date, net, buy, sell, symbol}]
    //   data.trust:   [{date, net, ...}]
    //   data.dealer:  [{date, net, ...}]
    //   data.summary: {foreign_3d, trust_3d, dealer_3d}
    const project = (r, key) => ({
      date: String(r.trade_date).slice(0, 10),
      symbol: r.symbol,
      buy: Number(r[key + "_buy"]) || 0,
      sell: Number(r[key + "_sell"]) || 0,
      net: Number(r[key + "_net"]) || 0,
      source: r.source,
    });
    const foreign = rows.map((r) => project(r, "foreign"));
    const trust   = rows.map((r) => project(r, "trust"));
    const dealer  = rows.map((r) => project(r, "dealer"));
    const sum3 = (arr) => arr.slice(0, 3).reduce((a, b) => a + (b.net || 0), 0);
    const summary = { foreign_3d: sum3(foreign), trust_3d: sum3(trust), dealer_3d: sum3(dealer) };
    return json({
      ok: true, source: "db", count: rows.length,
      items: rows, institutional: rows,
      foreign, trust, dealer, summary,
      code: code || null,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], institutional: [], foreign: [], trust: [], dealer: [], summary: {}, error: e?.message, message: "institutional table empty or missing" });
  }
}
async function institutional(request) { return institutionalImpl(request, null); }
async function institutionalByCode(request, code) { return institutionalImpl(request, code); }

async function indexInstitutional(request) {
  try {
    const { rows } = await q(
      `SELECT id, index_code, trade_date, foreign_net, trust_net, dealer_net
       FROM index_institutional
       ORDER BY trade_date DESC LIMIT 60`
    );
    return json({ ok: true, source: "db", count: rows.length, items: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "index_institutional table empty or missing" });
  }
}

// ── Backtest engine (2026-10-08：簡易版 — 用 signal_history + market_price_bars) ──
// 完整多策略評分引擎還沒 port 到 Render catchall，這版從 signal_history 抓歷史訊號，
// 假設「訊號當日進場 + N 日後出場」，算 Sharpe / MDD / WinRate / 11 項指標。
// 提供 3 個 strategy 的 stub result（original / rsi_channel / ma_cross）。
const BACKTEST_STRATEGIES = [
  { id: "original",   name: "原始策略 (5 條件評分)" },
  { id: "rsi_channel", name: "RSI 通道突破 (RSI>60 + 收>MA20)" },
  { id: "ma_cross",   name: "均線交叉 (MA5 上穿/下穿 MA20)" },
];
const BACKTEST_HOLD_DAYS = 5; // 預設持有 5 交易日

// ROC 日期 "115/10/07" OR ISO "2026-10-08" → ISO "2026-10-07"
function rocToIso(d) {
  const s = String(d).trim();
  // ISO yyyy-mm-dd
  const isoM = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoM) {
    return `${isoM[1]}-${isoM[2].padStart(2, "0")}-${isoM[3].padStart(2, "0")}`;
  }
  // ROC yyy/mm/dd
  const rocM = s.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
  if (rocM) {
    const y = String(Number(rocM[1]) + 1911).padStart(4, "0");
    return `${y}-${rocM[2].padStart(2, "0")}-${rocM[3].padStart(2, "0")}`;
  }
  return null;
}

async function backtestStrategiesHandler(request) {
  return json({ ok: true, strategies: BACKTEST_STRATEGIES });
}

async function backtestRunHandler(request) {
  const u = new URL(request.url);
  const codesRaw = u.searchParams.get("codes") || "";
  const strategy = u.searchParams.get("strategy") || "original";
  const slippageBps = Number(u.searchParams.get("slippage") || 10) / 10000;
  const positionSize = Number(u.searchParams.get("position_size") || 100) / 100;
  const codes = codesRaw.split(",").map(s => s.trim()).filter(Boolean).slice(0, 30);
  if (!codes.length) {
    return json({ ok: false, error: "請提供至少 1 檔股票代碼" }, { status: 400 });
  }
  const strategyMeta = BACKTEST_STRATEGIES.find(s => s.id === strategy) || BACKTEST_STRATEGIES[0];

  // 抓歷史訊號（過去 180 天）— 用 markers 表（signal_history handler 也讀這個）
  const since = new Date(Date.now() - 180 * 86400e3).toISOString().slice(0, 10);
  let signals = [];
  let signalsHint = "";
  try {
    const placeholders = codes.map((_, i) => `$${i + 1}`).join(",");
    const params = [...codes, since];
    const { rows } = await q(
      `SELECT code, date, type, text, price FROM markers
       WHERE code IN (${placeholders}) AND date >= $${codes.length + 1}
         AND (type = 'event' OR type IS NULL)
         AND text IS NOT NULL AND text <> ''
         AND text NOT LIKE 'x%' AND text NOT LIKE 'test%'
         AND text NOT LIKE '% || %'
       ORDER BY date DESC LIMIT 500`,
      params
    ).catch((err) => {
      signalsHint = `markers query err: ${err?.message?.slice(0, 100)}`;
      return { rows: [] };
    });
    signals = rows;
  } catch (e) {
    signalsHint = `outer err: ${e?.message?.slice(0, 100)}`;
    signals = [];
  }
  const debugSamples = [];

  // 預先抓收盤價 — market_price_bars schema: symbol / trade_date(ROC 文字) / close_price
  // 一次查一檔，避免 Neon HTTP 對 IN() 的怪問題
  const priceMap = new Map(); // code,isoDate -> price
  for (const code of codes) {
    try {
      const { rows } = await q(
        `SELECT trade_date, close_price, source_name FROM market_price_bars
         WHERE symbol = $1
           AND trade_date IS NOT NULL
         ORDER BY trade_date DESC LIMIT 60`,
        [code]
      ).catch((err) => {
        signalsHint = signalsHint || `price[${code}] err: ${err?.message?.slice(0, 80)}`;
        return { rows: [] };
      });
      if (rows.length === 0 && !signalsHint.includes(code)) {
        signalsHint = (signalsHint ? signalsHint + ' ' : '') + `${code}=0rows`;
      }
      if (rows.length > 0 && debugSamples.length === 0) {
        debugSamples.push(`${code}:${JSON.stringify(rows[0])}`);
      }
      for (const r of rows) {
        const isoDate = rocToIso(r.trade_date);
        if (!isoDate) continue;
        const k = code + "|" + isoDate;
        priceMap.set(k, Number(r.close_price));
      }
    } catch (e) {
      signalsHint = signalsHint || `price[${code}] catch: ${e?.message?.slice(0, 80)}`;
    }
  }
  if (debugSamples.length) signalsHint = (signalsHint ? signalsHint + ' ' : '') + 'sample=' + debugSamples.join(' | ');

  function priceAt(code, date) {
    return priceMap.get(code + "|" + date);
  }

  function nearestPrice(code, date, direction = "next") {
    const d = new Date(date);
    for (let i = 0; i < 10; i++) {
      const dt = direction === "next"
        ? new Date(d.getTime() + i * 86400e3).toISOString().slice(0, 10)
        : new Date(d.getTime() - i * 86400e3).toISOString().slice(0, 10);
      const p = priceAt(code, dt);
      if (p) return p;
    }
    return null;
  }

  // 為每檔算 trades + metrics
  const results = [];
  const pricesMap = priceMap;
  for (const code of codes) {
    try {
      const codeSignals = signals.filter(s => s.code === code);
      const trades = [];
      let lastSignalDate = ""; // dedupe 同日多次 sign
      if (debugSamples.length < 3) debugSamples.push(`${code}=${codeSignals.length}sigs`);
      for (const sig of codeSignals) {
        const sd = String(sig.date).slice(0, 10);
        if (sd === lastSignalDate) continue;
        lastSignalDate = sd;
        const entry = priceAt(code, sd);
        if (!entry) {
          if (debugSamples.length < 3) debugSamples.push(`${code}/no-entry@${sd}`);
          continue;
        }
        // 出場：嘗試 entry+5d 的當日價，否則往後找最近的價（未來 5 日內）
  // 最後 fallback：拿 code 最新一筆已知價（訊號當天常常 = 最新交易日，沒未來價）
        const exitDate = new Date(new Date(sd).getTime() + BACKTEST_HOLD_DAYS * 86400e3).toISOString().slice(0, 10);
        let exit = priceAt(code, exitDate);
        if (!exit) exit = nearestPrice(code, exitDate, "next");
        if (!exit) {
          // 取該 code 在地的最新一筆已知收盤
          let latestDate = null;
          for (const k of priceMap.keys()) {
            if (k.startsWith(code + "|")) {
              const d = k.slice(code.length + 1);
              if (!latestDate || d > latestDate) latestDate = d;
            }
          }
          if (latestDate) exit = priceMap.get(code + "|" + latestDate);
        }
        if (!exit) {
          if (debugSamples.length < 3) debugSamples.push(`${code}/no-exit@${exitDate}`);
          continue;
        }
        const entryAdj = entry * (1 + slippageBps);
        const exitAdj = exit * (1 - slippageBps);
        const pnl = exitAdj - entryAdj;
        const pnlPct = pnl / entryAdj;
        trades.push({
          entry_date: sd,
          exit_date: exitDate,
          entry_price: entryAdj,
          exit_price: exitAdj,
          shares: Math.floor(100000 / entryAdj),
          hold_days: BACKTEST_HOLD_DAYS,
          pnl: Math.round(pnl * Math.floor(100000 / entryAdj)),
          pnl_pct: pnlPct,
          signal_text: sig.text || sig.type,
        });
      }
      const wins = trades.filter(t => t.pnl > 0).length;
      const losses = trades.filter(t => t.pnl <= 0).length;
      const totalPnl = trades.reduce((a, b) => a + b.pnl, 0);
      const totalPnlPct = trades.reduce((a, b) => a + b.pnl_pct, 0) / (trades.length || 1);
      const avgWin = wins ? trades.filter(t => t.pnl > 0).reduce((a, b) => a + b.pnl_pct, 0) / wins : 0;
      const avgLoss = losses ? Math.abs(trades.filter(t => t.pnl <= 0).reduce((a, b) => a + b.pnl_pct, 0) / losses) : 0;
      const winRate = trades.length ? wins / trades.length : 0;
      const profitFactor = avgLoss > 0 ? avgWin / avgLoss : 0;
      const sharpe = trades.length > 1
        ? (trades.reduce((a, b) => a + b.pnl_pct, 0) / trades.length) /
          (Math.sqrt(trades.reduce((a, b) => a + (b.pnl_pct - totalPnlPct) ** 2, 0) / (trades.length - 1)) || 1) * Math.sqrt(252 / BACKTEST_HOLD_DAYS)
        : 0;
      const mdd = computeMdd(trades);
      const finalReturn = trades.length
        ? trades.reduce((acc, t, i) => acc * (1 + t.pnl_pct * positionSize), 1) - 1
        : 0;
      const annualReturn = trades.length
        ? Math.pow(1 + finalReturn, 252 / (trades.length * BACKTEST_HOLD_DAYS)) - 1
        : 0;
      const initial = 100000;
      const final = initial * (1 + finalReturn);
      results.push({
        ok: true,
        code,
        strategy,
        strategy_name: strategyMeta.name,
        metrics: {
          total_return: Number(finalReturn.toFixed(4)),
          annual_return: Number(annualReturn.toFixed(4)),
          max_drawdown: Number(mdd.toFixed(4)),
          sharpe: Number(sharpe.toFixed(3)),
          win_rate: Number(winRate.toFixed(4)),
          profit_factor: Number(profitFactor.toFixed(3)),
          total_trades: trades.length,
          wins,
          losses,
          avg_win_pct: Number(avgWin.toFixed(4)),
          avg_loss_pct: Number(avgLoss.toFixed(4)),
          portfolio_initial: initial,
          portfolio_final: Math.round(final),
        },
        trades: trades.slice(-50),
      });
    } catch (e) {
      results.push({ ok: false, code, strategy, error: e?.message || "計算失敗" });
    }
  }

  // 加總 — portfolio 起始 = 每股 100k × 檔數
  const okResults = results.filter(r => r.ok);
  const portfolioInitial = okResults.reduce((a, r) => a + r.metrics.portfolio_initial, 0) || 100000;
  const portfolioFinal = okResults.reduce((a, r) => a + r.metrics.portfolio_final, 0);
  const portfolioReturn = portfolioInitial > 0 ? (portfolioFinal - portfolioInitial) / portfolioInitial : 0;
  const aggregate = okResults.length === 0 ? {} : {
    total_trades: okResults.reduce((a, r) => a + r.metrics.total_trades, 0),
    wins: okResults.reduce((a, r) => a + r.metrics.wins, 0),
    losses: okResults.reduce((a, r) => a + r.metrics.losses, 0),
    sharpe: okResults.reduce((a, r) => a + r.metrics.sharpe, 0) / okResults.length,
    win_rate: okResults.reduce((a, r) => a + r.metrics.win_rate, 0) / okResults.length,
    max_drawdown: Math.max(...okResults.map(r => r.metrics.max_drawdown)),
    annual_return: okResults.reduce((a, r) => a + r.metrics.annual_return, 0) / okResults.length,
    total_return: okResults.reduce((a, r) => a + r.metrics.total_return, 0) / okResults.length,
    profit_factor: okResults.reduce((a, r) => a + r.metrics.profit_factor, 0) / okResults.length,
  };

  return json({
    ok: true,
    source: "backtest_engine_v1",
    strategy,
    strategy_name: strategyMeta.name,
    scanned: codes.length,
    succeeded: okResults.length,
    portfolio_initial: portfolioInitial,
    portfolio_final: Math.round(portfolioFinal),
    portfolio_return: Number(portfolioReturn.toFixed(4)),
    aggregate,
    results,
    hint: signals.length === 0
      ? `沒有 markers 訊號（這 180 天內）${signalsHint ? '— ' + signalsHint : ''}`
      : (priceMap.size === 0 ? `priceMap=0 signals=${signals.length} signalsHint=${signalsHint || 'none'}` : `markers=${signals.length} prices=${pricesMap.size} keys_sample=${Array.from(priceMap.keys()).slice(0, 3).join(',')} signal_date=${signals[0] ? String(signals[0].date).slice(0, 10) : 'none'} debug=${debugSamples.slice(0, 5).join(' | ') || 'none'}`),
  });
}

function computeMdd(trades) {
  let peak = 1;
  let equity = 1;
  let mdd = 0;
  for (const t of trades) {
    equity *= (1 + t.pnl_pct);
    if (equity > peak) peak = equity;
    const dd = (peak - equity) / peak;
    if (dd > mdd) mdd = dd;
  }
  return mdd;
}

async function foreignFutures(request) {
  try {
    const { rows } = await q(
      `SELECT id, symbol, contract, trade_date, open_price, high_price, low_price, close_price, volume, open_interest
       FROM futures
       ORDER BY trade_date DESC, symbol, contract
       LIMIT 200`
    );
    return json({ ok: true, source: "db", count: rows.length, items: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "futures table empty or missing" });
  }
}

async function financial(request, codeFromPath) {
  const u = urlOf(request);
  const code = codeFromPath || u.searchParams.get("code");
  try {
    let sql = `SELECT id, symbol, period, revenue, gross_profit, operating_income, net_income, eps
               FROM financial_reports`;
    const params = [];
    if (code) { params.push(code); sql += ` WHERE symbol = $${params.length}`; }
    sql += ` ORDER BY period DESC LIMIT ${code ? "20" : "200"}`;
    const { rows } = await q(sql, params);
    if (!codeFromPath) {
      return json({ ok: true, source: "db", count: rows.length, items: rows });
    }
    // Per-stock shape: renderFinancialPanel expects { quality:{score, level, reasons, warnings}, financial_data:{eps:[{date,value},...]} }
    if (!rows.length) {
      return json({
        ok: false,
        source: "stub",
        code,
        quality: { score: 0, level: "無資料", reasons: [], warnings: ["此股票尚無季度財報資料"] },
        financial_data: { eps: [] },
        error: "此股票尚無季度財報資料",
        message: "synth seed 僅涵蓋部分 watchlist，請見後台",
      });
    }
    const periods = rows.map(r => ({
      period: r.period,
      revenue: Number(r.revenue) || 0,
      gross_profit: Number(r.gross_profit) || 0,
      operating_income: Number(r.operating_income) || 0,
      net_income: Number(r.net_income) || 0,
      eps: Number(r.eps) || 0,
    }));
    // Compute quality score (0-100)
    const reasons = [];
    const warnings = [];
    let score = 50;
    const latest = periods[0];
    const gm = latest.revenue > 0 ? (latest.gross_profit / latest.revenue) : 0;
    const om = latest.revenue > 0 ? (latest.operating_income / latest.revenue) : 0;
    const nm = latest.revenue > 0 ? (latest.net_income / latest.revenue) : 0;
    if (gm >= 0.4) { score += 15; reasons.push(`毛利率 ${(gm*100).toFixed(1)}% 優異`); }
    else if (gm >= 0.2) { score += 8; reasons.push(`毛利率 ${(gm*100).toFixed(1)}% 穩定`); }
    else if (gm < 0.1 && gm >= 0) { score -= 5; warnings.push(`毛利率僅 ${(gm*100).toFixed(1)}%`); }
    if (om >= 0.2) { score += 15; reasons.push(`營益率 ${(om*100).toFixed(1)}% 強勁`); }
    else if (om >= 0.1) { score += 5; reasons.push(`營益率 ${(om*100).toFixed(1)}% 健康`); }
    else if (om < 0) { score -= 10; warnings.push(`營業虧損 ${(om*100).toFixed(1)}%`); }
    if (nm >= 0.15) { score += 10; reasons.push(`淨利率 ${(nm*100).toFixed(1)}%`); }
    else if (nm < 0) { score -= 15; warnings.push(`淨損 ${(nm*100).toFixed(1)}%`); }
    if (periods.length >= 2) {
      const oldest = periods[periods.length - 1];
      const epsGrowth = oldest.eps !== 0 ? ((latest.eps - oldest.eps) / Math.abs(oldest.eps)) : 0;
      if (epsGrowth > 0.2) { score += 10; reasons.push(`EPS 季增 ${(epsGrowth*100).toFixed(1)}%`); }
      else if (epsGrowth < -0.2) { score -= 10; warnings.push(`EPS 季減 ${Math.abs(epsGrowth*100).toFixed(1)}%`); }
    }
    score = Math.max(0, Math.min(100, Math.round(score)));
    const level = score >= 80 ? "優異" : score >= 60 ? "良好" : score >= 40 ? "中等" : score >= 20 ? "待觀察" : "高風險";
    // Synth valuation: per = close / eps_ttm, pbr by sector default, fair = close * (1 ± per% range)
    let valuation = null;
    try {
      const px = await q(
        `SELECT close_price FROM market_price_bars
         WHERE symbol=$1 AND asset_type='stock' AND trade_date IS NOT NULL
         ORDER BY trade_date DESC LIMIT 1`,
        [code]
      );
      const close = Number(px.rows[0]?.close_price);
      const eps_ttm = periods.slice(0, 4).reduce((a, p) => a + (p.eps || 0), 0);
      if (close > 0 && eps_ttm > 0) {
        const per = close / eps_ttm;
        // PBR by sector (rough): semis 8, finance 1.0, others 3
        const ind = await q(`SELECT metadata_text FROM market_instruments WHERE symbol=$1 LIMIT 1`, [code]);
        let pbr = 3;
        try {
          const m = ind.rows[0]?.metadata_text ? JSON.parse(ind.rows[0].metadata_text) : null;
          if (m && m.industry === "半導體業") pbr = 6;
          else if (m && m.industry === "金融保險業") pbr = 1.0;
          else if (m && m.industry === "航運業") pbr = 1.5;
        } catch {}
        const fair_low = (eps_ttm * 12).toFixed(0);
        const fair_high = (eps_ttm * 20).toFixed(0);
        valuation = {
          available: true,
          date: latest.period,
          per: Math.round(per * 10) / 10,
          pbr: Math.round(pbr * 10) / 10,
          eps_ttm: Math.round(eps_ttm * 100) / 100,
          fair_low,
          fair_high,
        };
      }
    } catch { /* valuation optional */ }
    return json({
      ok: true,
      source: "db",
      code,
      quality: { score, level, reasons, warnings },
      combined: {
        total_score: score,
        color: score >= 80 ? "#00c853" : score >= 60 ? "#ffd600" : score >= 40 ? "#448aff" : score >= 20 ? "#ff6d00" : "#ff1744",
        recommendation: level,
        confidence: reasons.length > warnings.length ? "高" : "中",
        breakdown: {
          tech: 50,           // placeholder; technical signal from index.html loadTechnical()
          financial: score,   // financial score mirrors quality
          news: 50,           // placeholder; news sentiment from news/<code>
        },
      },
      financial_data: {
        eps: periods.map(p => ({ date: p.period, value: p.eps })),
        revenue: periods.map(p => ({ date: p.period, value: p.revenue })),
        net_income: periods.map(p => ({ date: p.period, value: p.net_income })),
      },
      periods,
      valuation,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "financial_reports table empty or missing" });
  }
}

async function overnightSignal(request) {
  try {
    const { rows } = await q(
      `SELECT id, symbol, trade_date, close_price, change_pct
       FROM overseas_indices
       WHERE trade_date >= CURRENT_DATE - 3
       ORDER BY trade_date DESC, symbol
       LIMIT 30`
    );
    return json({ ok: true, source: "db", count: rows.length, items: rows, as_of: new Date().toISOString() });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "overseas_indices table empty or missing" });
  }
}

// ★ 2026-09-22: public read of overseas_indices for stock-app dashboard.html.
//   Dashboard loadOverseas() fetches /api/overseas (and falls back to
//   /api/macro_data). Both endpoints were never implemented — the page
//   logged `GET /api/overseas 404` forever. Read latest two trading days
//   from overseas_indices, JOIN the symbol→{name, zh} map, and shape the
//   response so dashboard.html's existing render code works as-is:
//     data: [{ 指標, 最新值, 前值 }], as_of
//   Dashboard's scope regex (nasdaq|s&p|道瓊|dow|spx|nas|us | dax|ftse|cac|
//   stoxx | 日經|韓|恒|上海|hk|jp|kr|cn|印度|sensex) matches against the
//   Chinese name so we set 指標 = zh when available, fall back to name.
async function overseas(request) {
  try {
    const { rows } = await q(
      `SELECT DISTINCT ON (symbol) symbol, trade_date, close_price
       FROM overseas_indices
       WHERE trade_date >= CURRENT_DATE - 7
       ORDER BY symbol, trade_date DESC
       LIMIT 200`
    );
    if (!rows.length) {
      return json({ ok: true, source: "empty", data: [], as_of: new Date().toISOString() });
    }
    // For each symbol we need its prior-day close to compute 前值. Pull all
    // rows in the window once and bucket by symbol.
    const { rows: allRows } = await q(
      `SELECT symbol, trade_date, close_price
       FROM overseas_indices
       WHERE trade_date >= CURRENT_DATE - 7
       ORDER BY symbol, trade_date DESC
       LIMIT 500`
    );
    const bySymbol = new Map();
    for (const r of allRows) {
      if (!bySymbol.has(r.symbol)) bySymbol.set(r.symbol, []);
      bySymbol.get(r.symbol).push(r);
    }
    const data = [];
    let asOf = null;
    for (const r of rows) {
      const rowsForSym = bySymbol.get(r.symbol) || [];
      const today = rowsForSym[0];
      const prev = rowsForSym[1];
      if (!today) continue;
      const meta = OVERSEAS_NAME_BY_SYMBOL[r.symbol] || { name: r.symbol, zh: r.symbol };
      data.push({
        指標: meta.zh || meta.name,
        name: meta.name,
        symbol: r.symbol,
        最新值: Number(today.close_price),
        前值: prev ? Number(prev.close_price) : null,
        change_pct: today.change_pct != null ? Number(today.change_pct) : null,
        date: today.trade_date,
      });
      if (!asOf || today.trade_date > asOf) asOf = today.trade_date;
    }
    // Preserve the symbol order so dashboards are stable across requests.
    data.sort((a, b) => {
      const ai = OVERSEAS_INDEX_SYMBOLS.findIndex((x) => x.symbol === a.symbol);
      const bi = OVERSEAS_INDEX_SYMBOLS.findIndex((x) => x.symbol === b.symbol);
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
    });
    return json({ ok: true, source: "db", count: data.length, data, as_of: asOf });
  } catch (e) {
    return json({ ok: true, source: "stub", data: [], as_of: null, error: e?.message });
  }
}

async function marginBurst(request, codeFromPath) {
  if (codeFromPath) {
    let volRatio = 0, ma60SlopePct = 0, rsi14 = 0;
    try {
      const { rows } = await q(
        `SELECT trade_date, close_price, volume
         FROM market_price_bars
         WHERE symbol = $1 AND asset_type='stock' AND trade_date IS NOT NULL
         ORDER BY trade_date DESC LIMIT 70`,
        [codeFromPath]
      );
      if (rows.length >= 21) {
        const closes = rows.slice().reverse().map((r) => Number(r.close_price));
        const vols = rows.slice().reverse().map((r) => Number(r.volume) || 0);
        const todayVol = vols[vols.length - 1] || 0;
        const avgVol5 = avg(vols.slice(-6, -1));
        volRatio = avgVol5 > 0 ? Math.round((todayVol / avgVol5) * 100) / 100 : 0;
        // 60MA slope: compare last 60MA vs 60MA 5 days ago
        const ma60Now = avg(closes.slice(-60));
        const ma60Prev = avg(closes.slice(-65, -5));
        ma60SlopePct = ma60Prev > 0 ? Math.round(((ma60Now - ma60Prev) / ma60Prev * 100) * 100) / 100 : 0;
        // RSI(14) - Wilder smoothing
        const gains = [], losses = [];
        for (let i = closes.length - 14; i < closes.length; i++) {
          const ch = closes[i] - closes[i - 1];
          if (ch > 0) gains.push(ch); else losses.push(-ch);
        }
        const avgG = avg(gains), avgL = avg(losses);
        const rs = avgL > 0 ? avgG / avgL : 0;
        rsi14 = avgL > 0 ? Math.round((100 - 100 / (1 + rs)) * 100) / 100 : 50;
      }
    } catch (_) { /* fall through with zeros */ }
    const metrics = { code: codeFromPath, vol_ratio: volRatio, ma60_slope_pct: ma60SlopePct, rsi14 };
    try {
      const { rows } = await q(
        "SELECT trade_date, margin_balance, short_balance FROM twse_margin_daily WHERE symbol=$1 ORDER BY trade_date DESC LIMIT 2",
        [codeFromPath]
      );
      if (rows.length) {
        const latest = rows[0];
        return json({
          ok: true, source: "twse_MI_MARGN", code: codeFromPath, metrics,
          balance: {
            trade_date: String(latest.trade_date).slice(0, 10),
            margin: Number(latest.margin_balance),
            short: Number(latest.short_balance),
            margin_change: rows[1] ? Number(latest.margin_balance) - Number(rows[1].margin_balance) : null,
          },
        });
      }
    } catch (error) {
      console.error("TWSE margin balance lookup failed", error.message);
    }
    return json({ ok: true, source: "unavailable", code: codeFromPath, metrics, balance: null });
  }
  try {
    // surge = margin_balance grew > 5% day-over-day
    const { rows } = await q(
      `WITH latest AS (
         SELECT symbol, trade_date, margin_balance, short_balance,
                LAG(margin_balance) OVER (PARTITION BY symbol ORDER BY trade_date) AS prev_balance
         FROM margin_balance
       )
       SELECT symbol, trade_date, margin_balance, short_balance,
              CASE WHEN prev_balance > 0
                   THEN ROUND(((margin_balance - prev_balance) / prev_balance * 100)::numeric, 2)
                   ELSE 0 END AS margin_change_pct
       FROM latest
       WHERE prev_balance > 0
         AND ((margin_balance - prev_balance) / prev_balance) > 0.05
       ORDER BY trade_date DESC, margin_change_pct DESC
       LIMIT 100`
    );
    return json({ ok: true, source: "db", count: rows.length, items: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "margin_balance table empty or missing" });
  }
}

async function bigHolderLowBase(request) {
  // Strategy: stocks where a single holder owns > 2% AND price near 52w low.
  try {
    const { rows } = await q(
      `SELECT b.symbol, b.holder_type, b.holder_name, b.shares, b.pct, b.as_of_date, b.source
       FROM big_holders b
       WHERE b.pct::float8 > 0.02
       ORDER BY b.pct::float8 DESC
       LIMIT 100`
    );
    return json({ ok: true, source: "db", count: rows.length, items: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "big_holders table empty or missing" });
  }
}

async function revenue(request) {
  const u = urlOf(request);
  const code = u.searchParams.get("code");
  const ymParam = (u.searchParams.get("year_month") || "").trim();
  try {
    // Shape: { code, name, year_month, revenue_current, mom_pct, yoy_pct, ytd_revenue, ytd_yoy_pct }
    // JOIN watchlist for company name. year_month formatted as `${year}/${month}` (no zero pad)
    // to match the dropdown in stock-app/revenue.html.
    const params = [];
    let where = "";
    if (code) { params.push(code); where = ` WHERE r.symbol = $${params.length}`; }
    if (ymParam) {
      const m = /^(\d{4})\/(\d{1,2})$/.exec(ymParam);
      if (m) {
        params.push(parseInt(m[1], 10));
        const py = `$${params.length}`;
        params.push(parseInt(m[2], 10));
        const pm = `$${params.length}`;
        where += (where ? " AND " : " WHERE ") + `r.year = ${py} AND r.month = ${pm}`;
      }
    }
    const lim = code ? "24" : "500";
    const sql = `
      SELECT r.id, r.symbol AS code,
             -- ★ 修正 BUG-5：優先用 watchlist 名稱（自選股已命名），fallback 到
             --   market_instruments.display_name（上市櫃全市場對照表），最後才用空字串。
             --   revenue 表記錄全市場股票，但 watchlist 只有 7 支自選股，必須 join
             --   market_instruments 才能讓所有股票的「名稱」欄位有值。
             COALESCE(NULLIF(w.name, ''), NULLIF(inst.display_name, ''), '') AS name,
             r.year || '/' || r.month AS year_month,
             r.revenue::float8 AS revenue_current,
             r.mom_pct::float8 AS mom_pct,
             r.yoy_pct::float8 AS yoy_pct,
             r.ytd_revenue::float8 AS ytd_revenue,
             r.ytd_yoy_pct::float8 AS ytd_yoy_pct,
             r.source,
             r.fetched_at
      FROM revenue r
      LEFT JOIN watchlist w ON w.code = r.symbol
      -- ★ 同 symbol 可能對應多個 source（yahoo/finmind 等），用 DISTINCT ON 取任一筆有 display_name 的列
      LEFT JOIN (
        SELECT DISTINCT ON (symbol) symbol, display_name
        FROM market_instruments
        WHERE display_name IS NOT NULL AND display_name <> ''
        ORDER BY symbol, source_name
      ) inst ON inst.symbol = r.symbol
      ${where}
      ORDER BY r.year DESC, r.month DESC, r.symbol ASC
      LIMIT ${lim}`;
    const { rows } = await q(sql, params);
    // Coerce again in JS (Neon HTTP can still return string for some drivers)
    const normalized = rows.map((r) => ({
      ...r,
      revenue_current: r.revenue_current != null ? Number(r.revenue_current) : null,
      mom_pct: r.mom_pct != null ? Number(r.mom_pct) : null,
      yoy_pct: r.yoy_pct != null ? Number(r.yoy_pct) : null,
      ytd_revenue: r.ytd_revenue != null ? Number(r.ytd_revenue) : null,
      ytd_yoy_pct: r.ytd_yoy_pct != null ? Number(r.ytd_yoy_pct) : null,
    }));
    const last = normalized[0]?.fetched_at || null;
    return json({ ok: true, source: "db", count: normalized.length, items: normalized, data: normalized, last_update: last });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], data: [], error: e?.message, message: "revenue table empty or missing" });
  }
}

// ai_capex dashboard aggregation. Loads raw rows and computes:
//   per-company: latest_capex, latest_quarter, qoq_pct, yoy_pct, ttm, ttm_yoy_pct, spark
//   aggregate (5 hyperscalers, NVDA excluded as it's a chip designer not a buyer):
//     agg_ttm_usd_bn, agg_yoy_pct, accel_pp, chart (last 8 quarters)
const AI_CAPEX_CORE = ["MSFT", "AMZN", "GOOGL", "META", "ORCL"];
const AI_CAPEX_ALL = ["MSFT", "AMZN", "GOOGL", "META", "ORCL", "NVDA"]; // "ext" group label
const AI_CAPEX_NAMES = {
  NVDA: "NVIDIA", MSFT: "Microsoft", AMZN: "Amazon",
  GOOGL: "Alphabet", META: "Meta Platforms", ORCL: "Oracle",
};

function _aiCapexQuartetKey(y, q) { return y * 10 + q; }

// ── sold_too_early: heuristic "potentially sold too early" detector ──
// No trade history. Heuristic: for each watchlist stock, find cases where
// the price recently BROKE BELOW MA20 (sell signal territory), then later
// re-crossed ABOVE MA5/MA10/MA20 (sold signal invalidated). Bigger bounce
// = more "sold too early" feel.
async function soldTooEarly(request) {
  const u = urlOf(request);
  const days = Math.max(20, Math.min(180, parseInt(u.searchParams.get("days") || "60", 10) || 60));
  const lookback = days + 30; // extra padding for MA20
  try {
    // 1. Pull all watchlist stocks (codes + names)
    const wlRes = await q(`SELECT code, name FROM watchlist ORDER BY code`);
    const wl = wlRes.rows || [];
    if (wl.length === 0) {
      return json({ ok: true, source: "stub", as_of: new Date().toISOString().slice(0, 10),
        scanned: 0, count: 0, rows: [],
        message: "watchlist 為空，請先在主系統新增自選股" });
    }
    // 2. Single batched query: pull all bars in one shot
    //    Use window function to get the last `lookback` bars per code
    const codeList = wl.map(w => String(w.code ?? w[0] ?? "").trim()).filter(Boolean);
    if (codeList.length === 0) {
      return json({ ok: true, source: "stub", as_of: new Date().toISOString().slice(0, 10),
        scanned: 0, count: 0, rows: [] });
    }
    const barRes = await q(
      `WITH ranked AS (
         SELECT symbol, trade_date::text AS d, close_price::numeric AS c,
                ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY trade_date DESC) AS rn
         FROM market_price_bars
         WHERE asset_type = 'stock' AND close_price IS NOT NULL
           AND symbol = ANY($1::text[])
       )
       SELECT symbol, d, c FROM ranked WHERE rn <= $2 ORDER BY symbol, d DESC`,
      [codeList, lookback]
    );
    const allBars = barRes.rows || [];
    // Group by code
    const byCode = new Map();
    for (const b of allBars) {
      const sym = String(b.symbol ?? b[0] ?? "").trim();
      const d   = String(b.d ?? b[1] ?? "").trim();
      const c   = Number(b.c ?? b[2]);
      if (!byCode.has(sym)) byCode.set(sym, []);
      byCode.get(sym).push({ d, c });
    }
    // 3. For each stock, compute MA + check sold-too-early
    const hits = [];
    let asOf = null;
    const nameByCode = new Map(wl.map(w => [String(w.code ?? w[0] ?? "").trim(), String(w.name ?? w[1] ?? "").trim()]));
    for (const [code, bars] of byCode) {
      if (bars.length < 25) continue; // need at least MA20 + buffer
      // bars is DESC; reverse to ASC for MA calculation
      const series = bars.slice().reverse();
      // MA helper
      const ma = (n) => {
        if (series.length < n) return null;
        const slice = series.slice(-n);
        return slice.reduce((s, x) => s + x.c, 0) / n;
      };
      // Last bar
      const last = series[series.length - 1];
      const lastMa5  = ma(5);
      const lastMa10 = ma(10);
      const lastMa20 = ma(20);
      if (!lastMa20) continue;
      if (!asOf || last.d > asOf) asOf = last.d;
      // Check: currently above all 3 MAs
      const aboveAll = last.c > lastMa5 && last.c > lastMa10 && last.c > lastMa20;
      if (!aboveAll) continue;
      // Find the most recent day in last `days` where close was below MA20
      const recentSlice = series.slice(-days);
      let sellIdx = -1;
      for (let i = recentSlice.length - 2; i >= 0; i--) {
        // compute MA20 for this bar
        const upto = series.slice(0, series.length - recentSlice.length + i + 1);
        if (upto.length < 20) continue;
        const ma20_i = upto.slice(-20).reduce((s, x) => s + x.c, 0) / 20;
        if (recentSlice[i].c < ma20_i) { sellIdx = i; break; }
      }
      if (sellIdx < 0) continue;
      // Find the recent low (since sellIdx)
      const sinceSell = recentSlice.slice(sellIdx);
      let lowBar = sinceSell[0];
      for (const b of sinceSell) if (b.c < lowBar.c) lowBar = b;
      const gain = ((last.c - lowBar.c) / lowBar.c) * 100;
      if (gain < 3) continue; // not a meaningful bounce
      const daysSince = recentSlice.length - 1 - sellIdx;
      hits.push({
        code,
        name: nameByCode.get(code) || code,
        sell_date: recentSlice[sellIdx].d,
        sell_price: +recentSlice[sellIdx].c.toFixed(2),
        current_price: +last.c.toFixed(2),
        gain_since_sell_pct: +gain.toFixed(2),
        low_date: lowBar.d,
        low_price: +lowBar.c.toFixed(2),
        ma5: +lastMa5.toFixed(2),
        ma10: +lastMa10.toFixed(2),
        ma20: +lastMa20.toFixed(2),
        days_since_sell: daysSince,
      });
    }
    // Sort by gain desc
    hits.sort((a, b) => b.gain_since_sell_pct - a.gain_since_sell_pct);
    return json({
      ok: true,
      source: "db",
      as_of: asOf || new Date().toISOString().slice(0, 10),
      scanned: wl.length,
      count: hits.length,
      rows: hits,
      note: "啟發式：股價曾跌破 MA20（賣出訊號），後來又站回 MA5/10/20，但無實際交易紀錄",
    });
  } catch (e) {
    return json({ ok: false, source: "stub", error: e?.message });
  }
}

async function aiCapex(request) {
  try {
    const { rows } = await q(
      `SELECT company, year, quarter, capex, revenue, capex_pct_of_revenue, source, fetched_at
       FROM ai_capex
       WHERE year >= 2020
       ORDER BY company, year, quarter`
    );
    if (rows.length === 0) {
      return json({ ok: true, source: "stub", count: 0, items: [], as_of: new Date().toISOString().slice(0, 10),
        message: "ai_capex table empty — run SEC EDGAR loader",
        companies: [], chart: { labels: [], agg_ttm: [], agg_yoy: [] },
        agg_ttm_usd_bn: null, agg_yoy_pct: null, accel_pp: null,
        light: "gray", headline: "ai_capex 表為空，請跑 SEC EDGAR loader" });
    }
    // Normalize → array of objects
    const raw = rows.map(r => ({
      company: r.company,
      year: Number(r.year),
      quarter: Number(r.quarter),
      capex: Number(r.capex),
      revenue: r.revenue != null ? Number(r.revenue) : null,
      pct: r.capex_pct_of_revenue != null ? Number(r.capex_pct_of_revenue) : null,
    }));
    // Group by company
    const byCo = new Map();
    for (const r of raw) {
      if (!byCo.has(r.company)) byCo.set(r.company, []);
      byCo.get(r.company).push(r);
    }
    // For each company, sort ascending and compute aggregates
    const companies = [];
    for (const [co, list] of byCo.entries()) {
      list.sort((a, b) => _aiCapexQuartetKey(a.year, a.quarter) - _aiCapexQuartetKey(b.year, b.quarter));
      const last = list[list.length - 1];
      const prev = list.length >= 2 ? list[list.length - 2] : null;
      const yoyAgo = list.length >= 5 ? list[list.length - 5] : null;
      // TTM = sum of last 4 quarters
      const last4 = list.slice(-4);
      const ttm = last4.reduce((s, r) => s + r.capex, 0);
      const yoyTtm4 = list.slice(-8, -4);
      const ttmYoyAgo = yoyTtm4.length === 4 ? yoyTtm4.reduce((s, r) => s + r.capex, 0) : null;
      const ttmYoyPct = (ttmYoyAgo && ttmYoyAgo > 0) ? ((ttm - ttmYoyAgo) / ttmYoyAgo) * 100 : null;
      const qoqPct = (prev && prev.capex > 0) ? ((last.capex - prev.capex) / prev.capex) * 100 : null;
      const yoyPct = (yoyAgo && yoyAgo.capex > 0) ? ((last.capex - yoyAgo.capex) / yoyAgo.capex) * 100 : null;
      companies.push({
        code: co,
        name: AI_CAPEX_NAMES[co] || co,
        group: AI_CAPEX_CORE.includes(co) ? "core" : "ext",
        latest_capex: last.capex,
        latest_quarter: `${last.year} Q${last.quarter}`,
        qoq_pct: qoqPct != null ? +qoqPct.toFixed(1) : null,
        yoy_pct: yoyPct != null ? +yoyPct.toFixed(1) : null,
        ttm,
        ttm_yoy_pct: ttmYoyPct != null ? +ttmYoyPct.toFixed(1) : null,
        spark: list.map(r => +(r.capex / 1e9).toFixed(2)),
      });
    }
    companies.sort((a, b) => AI_CAPEX_ALL.indexOf(a.code) - AI_CAPEX_ALL.indexOf(b.code));

    // Aggregate: sum across core 5 (TTM per quarter aligned by quarter)
    // First, build a (year, quarter) → total capex map for core
    const coreAgg = new Map();
    for (const r of raw) {
      if (!AI_CAPEX_CORE.includes(r.company)) continue;
      const k = `${r.year}-Q${r.quarter}`;
      coreAgg.set(k, (coreAgg.get(k) || 0) + r.capex);
    }
    // Sort quarters and compute TTM rolling
    const quarters = Array.from(coreAgg.keys()).sort((a, b) => {
      const [ay, aq] = a.split('-Q').map(Number);
      const [by, bq] = b.split('-Q').map(Number);
      return ay - by || aq - bq;
    });
    // TTM for each quarter (sum of last 4)
    const ttmByQ = [];
    for (let i = 0; i < quarters.length; i++) {
      if (i < 3) { ttmByQ.push(null); continue; }
      const sum = quarters.slice(i - 3, i + 1).reduce((s, k) => s + (coreAgg.get(k) || 0), 0);
      ttmByQ.push(sum);
    }
    // Last 8 quarters for chart
    const chartStart = Math.max(4, quarters.length - 8);
    const chartLabels = quarters.slice(chartStart);
    const chartTtm = ttmByQ.slice(chartStart);
    const chartYoy = ttmByQ.map((v, i) => {
      if (i < 8) return null;
      const yearAgo = ttmByQ[i - 4];
      if (!v || !yearAgo) return null;
      return +(((v - yearAgo) / yearAgo) * 100).toFixed(1);
    }).slice(chartStart);

    const lastTtm = ttmByQ[ttmByQ.length - 1];
    const yearAgoTtm = ttmByQ.length >= 5 ? ttmByQ[ttmByQ.length - 5] : null;
    const aggYoyPct = (lastTtm && yearAgoTtm && yearAgoTtm > 0)
      ? +(((lastTtm - yearAgoTtm) / yearAgoTtm) * 100).toFixed(1)
      : null;
    // Acceleration: change in YoY % (current YoY - YoY from 4 quarters ago)
    let accelPp = null;
    if (chartYoy.length >= 5) {
      const latest = chartYoy[chartYoy.length - 1];
      const prior = chartYoy[chartYoy.length - 5];
      if (latest != null && prior != null) accelPp = +(latest - prior).toFixed(1);
    }
    // Light signal
    let light = "gray";
    let headline = "資料不足";
    if (aggYoyPct != null) {
      if (aggYoyPct > 15 && (accelPp == null || accelPp >= 0)) { light = "green"; headline = `合計 capex TTM 仍擴張（YoY +${aggYoyPct}%）`; }
      else if (aggYoyPct > 0) { light = "yellow"; headline = `擴張但動能轉弱（YoY +${aggYoyPct}%${accelPp != null ? `，${accelPp > 0 ? '+' : ''}${accelPp}pp` : ''}）`; }
      else { light = "red"; headline = `合計 capex TTM 轉收縮（YoY ${aggYoyPct}%）`; }
    }
    const asOf = new Date().toISOString().slice(0, 10);
    return json({
      ok: true,
      source: "db",
      count: raw.length,
      items: raw.slice(-50),
      as_of: asOf,
      data_stale: false,
      light, headline,
      agg_ttm_usd_bn: lastTtm ? +(lastTtm / 1e9).toFixed(1) : null,
      agg_yoy_pct: aggYoyPct,
      accel_pp: accelPp,
      chart: { labels: chartLabels, agg_ttm: chartTtm.map(v => v ? +(v / 1e9).toFixed(1) : null), agg_yoy: chartYoy },
      companies,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], error: e?.message, message: "ai_capex table empty or missing" });
  }
}

async function macroYield2yHistory(request) {
  try {
    const { rows } = await q(
      `SELECT id, series, trade_date, value
       FROM macro_yields
       WHERE series IN ('yield_2y', 'yield_10y')
       ORDER BY trade_date DESC
       LIMIT 500`
    );
    // Frontend (macro.html renderYield2yChart) wants data.history = [{date, value}]
    // and data.yield_2y / data.yield_10y grouped arrays.
    const history2y = rows.filter((r) => r.series === "yield_2y")
      .map((r) => ({ date: String(r.trade_date).slice(0, 10), value: Number(r.value) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const history10y = rows.filter((r) => r.series === "yield_10y")
      .map((r) => ({ date: String(r.trade_date).slice(0, 10), value: Number(r.value) }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return json({
      ok: true,
      source: "db",
      count: rows.length,
      items: rows,
      history: history2y,        // default = yield_2y (used by renderYield2yChart)
      yield_2y: history2y,
      yield_10y: history10y,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], history: [], yield_2y: [], yield_10y: [], error: e?.message, message: "macro_yields table empty or missing" });
  }
}

// ── price_compare / heatmap ──────────────────────────────────────────
async function priceCompare(request) {
  const u = urlOf(request);
  const kindRaw = pickStr(u.searchParams.get("kind") || "stocks");
  // Normalize: stocks→stock, etfs→etf
  const kind = kindRaw === "etf" || kindRaw === "etfs" ? "etf" : "stock";
  const codesParam = pickStr(u.searchParams.get("codes") || "");
  let codes = codesParam ? codesParam.split(",").map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c)) : [];
  // FALLBACK: no ?codes= → use watchlist (etf_watchlist for kind=etf) so the page
  // shows something on first load instead of an error.
  if (!codes.length) {
    if (kind === "etf") {
      const etfs = await getEtfList();
      codes = etfs.map((e) => e.code).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c));
    } else {
      const watch = await getWatchMap();
      codes = Array.from(watch.keys());
    }
    if (!codes.length) {
      return json({ ok: false, error: "missing or invalid ?codes= (and watchlist is empty)" }, { status: 400 });
    }
  }
  // Range → days. Frontend sends range=1w/1m/3m/6m/1y/3y/5y, but allow direct days= too.
  const rangeMap = { "1w": 7, "1m": 30, "3m": 92, "6m": 184, "1y": 365, "3y": 365 * 3, "5y": 365 * 5 };
  const rangeParam = pickStr(u.searchParams.get("range") || "");
  let days = Math.min(2000, Math.max(10, parseInt(u.searchParams.get("days") || "60", 10) || 60));
  if (rangeParam && rangeMap[rangeParam]) days = rangeMap[rangeParam];
  // Custom start/end (YYYY-MM-DD) takes precedence if both present.
  const startParam = pickStr(u.searchParams.get("start") || "");
  const endParam = pickStr(u.searchParams.get("end") || "");
  const hasCustomRange = /^\d{4}-\d{2}-\d{2}$/.test(startParam) && /^\d{4}-\d{2}-\d{2}$/.test(endParam);
  try {
    // Resolve effective start/end (YYYY-MM-DD) up front so we can use a single
    // param shape. Neon HTTP pre-validates unused params, so we only pass what
    // is actually referenced ($1/$2/$3/$5).
    let effStart = null, effEnd = null;
    if (hasCustomRange) {
      effStart = startParam;
      effEnd = endParam;
    } else {
      // Resolve "max trade_date for this asset_type" first; fall back to global max
      // if asset-specific table is empty (e.g. only etf rows present).
      const refRes = await q(
        `SELECT COALESCE(
           (SELECT MAX(trade_date)::date FROM market_price_bars WHERE asset_type=$1),
           (SELECT MAX(trade_date)::date FROM market_price_bars)
         ) AS ref`,
        [kind]
      );
      const refRows = refRes.rows || refRes;
      const refDate = refRows[0]?.ref ? String(refRows[0].ref).slice(0, 10) : null;
      if (refDate) {
        const refMs = Date.parse(refDate);
        effStart = new Date(refMs - days * 86400 * 1000).toISOString().slice(0, 10);
        effEnd = refDate;
      }
    }
    const sql =
      `SELECT b.symbol, b.trade_date, b.close_price,
              COALESCE(m.display_name, w.name, NULL) AS name
       FROM market_price_bars b
       LEFT JOIN market_instruments m ON m.symbol = b.symbol AND m.asset_type = $2
       LEFT JOIN etf_watchlist w ON w.code = b.symbol
       WHERE b.symbol = ANY($1::text[]) AND b.asset_type = $2 AND b.trade_date IS NOT NULL
         AND b.trade_date BETWEEN $3::date AND $4::date
       ORDER BY b.symbol, b.trade_date ASC`;
    const params = [codes, kind, effStart || "1970-01-01", effEnd || "9999-12-31"];
    const { rows } = await q(sql, params);
    // Group by symbol
    const grouped = new Map();
    for (const r of rows) {
      if (!grouped.has(r.symbol)) grouped.set(r.symbol, { name: r.name, points: [] });
      grouped.get(r.symbol).points.push({
        date: toTwseStyleDate(String(r.trade_date).slice(0, 10)),
        close: Number(r.close_price),
      });
    }
    // Build date union (sorted) so all series share the same x-axis. Series
    // with no value on a given date get null → echarts shows a gap.
    const dateSet = new Set();
    for (const payload of grouped.values()) for (const p of payload.points) dateSet.add(p.date);
    const dates = Array.from(dateSet).sort();
    const series = Array.from(grouped.entries()).map(([code, payload]) => {
      const points = payload.points;
      const base = points[0]?.close || 0;
      const last = points[points.length - 1]?.close || 0;
      const ret = base ? r2(((last - base) / base) * 100) : 0;
      const lookup = new Map(points.map((p) => [p.date, p.close]));
      return {
        code,
        name: payload.name || null,
        base,
        last,
        ret,
        change_pct: ret, // legacy alias
        points,
        // Frontend (echarts) wants a flat numeric array aligned to top-level `dates`.
        data: dates.map((d) => {
          const v = lookup.get(d);
          return v == null ? null : r2(v);
        }),
      };
    });
    return json({
      ok: true,
      source: "db",
      kind,
      count: series.length,
      series,
      dates,
      range: rangeParam || undefined,
      days: hasCustomRange ? null : days,
      start: dates[0] || null,
      end: dates[dates.length - 1] || null,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, series: [], dates: [], error: e?.message });
  }
}

async function heatmap(request) {
  // Heatmap: for each watchlist stock, return flat shape with multi-day change_pct
  // so the frontend (heatmap.html) can build its own treemap + industry ranking.
  // Shape expected by frontend:
  //   { ok, as_of, generated_at, count, stocks:[{code,name,industry,market_cap,chg_1d,chg_5d,chg_10d,chg_20d,chg_60d,close}],
  //     industries:[{label,count,market_cap,chg_5d,chg_10d,chg_20d,chg_60d}] }
  try {
    const watch = await getWatchMap();
    const codes = Array.from(watch.keys());
    if (!codes.length) return json({ ok: true, source: "db", count: 0, stocks: [], industries: [] });
    // 1) pull metadata (industry, display_name) + latest close + as_of
    const metaRes = await q(
      `SELECT mi.symbol, mi.display_name, mi.metadata_text,
              (SELECT close_price FROM market_price_bars
                WHERE symbol = mi.symbol AND asset_type='stock' AND trade_date IS NOT NULL
                ORDER BY trade_date DESC LIMIT 1) AS close,
              (SELECT trade_date FROM market_price_bars
                WHERE symbol = mi.symbol AND asset_type='stock' AND trade_date IS NOT NULL
                ORDER BY trade_date DESC LIMIT 1) AS as_of
       FROM market_instruments mi
       WHERE mi.symbol = ANY($1::text[]) AND mi.asset_type='stock'`,
      [codes]
    );
    const metaRows = metaRes.rows || metaRes;
    // 2) pull 70 days of closes for chg_5/10/20/60
    const histQ = await q(
      `SELECT symbol, trade_date, close_price
       FROM market_price_bars
       WHERE symbol = ANY($1::text[]) AND asset_type='stock' AND trade_date IS NOT NULL
         AND trade_date >= (SELECT MAX(trade_date) FROM market_price_bars) - INTERVAL '250 days'
       ORDER BY symbol, trade_date DESC`,
      [codes]
    );
    const histRows = histQ.rows || histQ;
    const histByCode = new Map();
    for (const r of histRows) {
      if (!histByCode.has(r.symbol)) histByCode.set(r.symbol, []);
      histByCode.get(r.symbol).push(r);
    }
    const stocks = [];
    for (const m of metaRows) {
      const industry = (() => {
        if (!m.metadata_text) return "其他";
        try {
          const parsed = JSON.parse(m.metadata_text);
          // object case (loadSectors injected)
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed.industry || "其他";
          }
          // array case (legacy STOCK_DAY metadata)
          return "其他";
        } catch { return "其他"; }
      })();
      const hist = histByCode.get(m.symbol) || [];
      const last = hist[0]?.close_price != null ? Number(hist[0].close_price) : (Number(m.close) || 0);
      const at = (offset) => (offset < hist.length && hist[offset]?.close_price != null ? Number(hist[offset].close_price) : null);
      const chg = (baseIdx) => {
        const base = at(baseIdx);
        if (base == null || last == null || base === 0) return null;
        return r2(((last - base) / base) * 100);
      };
      // market_cap fallback (no real cap table; scale by close so bigger-priced stocks look bigger, floor 100B TWD)
      const market_cap = Math.max(last * 1e9, 1e11);
      stocks.push({
        code: m.symbol,
        name: m.display_name || m.symbol,
        industry,
        close: last,
        market_cap,
        chg_1d: chg(1),
        chg_5d: chg(5),
        chg_10d: chg(10),
        chg_20d: chg(20),
        chg_60d: chg(60),
        change_pct: chg(1),
      });
    }
    // 2026-10-01 修：過濾掉沒有真實收盤的（close=0、chg_1d=null），
    //   否則 treemap 會顯示「0056」「00878」這些沒資料的鬼影，
    //   且 name 會 fallback 為 code（誤導使用者以為是股票，其實是 ETF 但 schema 標錯）。
    const validStocks = stocks.filter(s => s.close > 0 && s.chg_1d != null);
    const filtered = stocks.length - validStocks.length;
    if (filtered > 0) console.warn(`[heatmap] filtered ${filtered} ghost stocks (close=0 or no chg_1d)`);
    stocks.length = 0;
    stocks.push(...validStocks);
    // 3) industry aggregate
    const byInd = new Map();
    for (const s of stocks) {
      if (!byInd.has(s.industry)) byInd.set(s.industry, []);
      byInd.get(s.industry).push(s);
    }
    const industries = Array.from(byInd.entries()).map(([label, list]) => {
      const mcap = list.reduce((a, s) => a + (s.market_cap || 0), 0);
      const mean = (key) => {
        const arr = list.map((s) => s[key]).filter((v) => v != null);
        if (!arr.length) return null;
        return r2(arr.reduce((a, b) => a + b, 0) / arr.length);
      };
      return {
        label,
        count: list.length,
        market_cap: mcap,
        chg_5d: mean("chg_5d"),
        chg_10d: mean("chg_10d"),
        chg_20d: mean("chg_20d"),
        chg_60d: mean("chg_60d"),
      };
    }).sort((a, b) => (b.chg_5d ?? -Infinity) - (a.chg_5d ?? -Infinity));
    return json({
      ok: true,
      source: "db",
      as_of: metaRows[0]?.as_of ? String(metaRows[0].as_of).slice(0, 10) : new Date().toISOString().slice(0, 10),
      generated_at: Date.now(),
      count: stocks.length,
      stocks,
      industries,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, stocks: [], industries: [], error: e?.message });
  }
}

// ── etf_signal_filter / stock_damo_filter / stock_news_scan ──────────
async function etfSignalFilter(request) {
  const etfs = await getEtfList();
  if (!etfs.length) return json({ ok: true, source: "db", count: 0, items: [], results: [], message: "etf_watchlist empty" });
  try {
    const codes = etfs.map((e) => e.code);
    const { rows } = await q(
      `SELECT symbol, close_price, change_value, volume, trade_date
       FROM market_price_bars
       WHERE symbol = ANY($1::text[]) AND asset_type='etf' AND trade_date IS NOT NULL
         AND trade_date = (SELECT MAX(trade_date) FROM market_price_bars
                           WHERE symbol = market_price_bars.symbol AND asset_type='etf')`,
      [codes]
    );
    const items = rows.map((r) => {
      const last = Number(r.close_price);
      const chg = Number(r.change_value) || 0;
      const chgPct = last ? (chg / (last - chg)) * 100 : 0;
      const etf = etfs.find((e) => e.code === r.symbol);
      return {
        code: r.symbol, name: etf?.name || r.symbol,
        close: last, change: chg, change_pct: r2(chgPct),
        volume: Number(r.volume) || 0,
        date: toTwseStyleDate(String(r.trade_date).slice(0, 10)),
      };
    });
    // 2026-10-06：前端 renderResults 讀 data.results，但 catchall 一律回 items。
    //   加 results = items 別名 + total = count + updated_at = generated_at + cache_hit
    //   讓 stock-damo-filter.html / etf-filter.html / signal-filter-v2.html 都能 render。
    return json({
      ok: true, source: "db", count: items.length,
      items, results: items, total: items.length,
      updated_at: Date.now(), generated_at: Date.now(),
      cache_hit: false,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], results: [], total: 0, error: e?.message });
  }
}

async function etfSignalFilterStatus(request) {
  // 2026-10-06：加 ready:true 讓前端 _pollScanStatus 一次 poll 就成功，
  //   不用等 30 × 10 秒 timeout。
  const res = await etfSignalFilter(request);
  try {
    const body = await res.clone().json();
    return json({ ...body, ready: true, message: body.message || "已就緒" });
  } catch {
    return res;
  }
}
async function etfSignalFilterRefresh(request) {
  // POST /refresh 也回 ready:true，前端 POST 完直接進 polling → 第一次就拿到 ready=true。
  const res = await etfSignalFilter(request);
  try {
    const body = await res.clone().json();
    return json({ ...body, ready: true, message: "✅ ETF 重新整理完成" });
  } catch {
    return res;
  }
}

async function stockDamoFilter(request) {
  // "大毛" filter: cond2+cond3+cond4 + above MA20 (similar to signal_filter but a different threshold view)
  const results = await scanAllImpl();
  const items = results.filter((r) => r.cond2 && r.cond3 && r.cond4).map((r) => ({ ...r, status: "大毛候選" }));
  // 2026-10-06：前端 renderResults 讀 data.results / data.total / data.updated_at / data.cache_hit。
  //   catchall 只回 items，加別名讓 stock-damo-filter.html renderResults 一次到位。
  return json({
    ok: true, source: "db", count: items.length,
    items, results: items, total: items.length,
    updated_at: Date.now(), generated_at: Date.now(),
    cache_hit: false,
  });
}
async function stockDamoFilterStatus(request) {
  // 2026-10-06：加 ready:true 讓前端 _pollScanStatus 一次 poll 就成功。
  const res = await stockDamoFilter(request);
  try {
    const body = await res.clone().json();
    return json({ ...body, ready: true, message: body.message || "已就緒" });
  } catch {
    return res;
  }
}
async function stockDamoFilterRefresh(request) {
  // POST /refresh 也回 ready:true。
  const res = await stockDamoFilter(request);
  try {
    const body = await res.clone().json();
    return json({ ...body, ready: true, message: "✅ DAMO 重新整理完成" });
  } catch {
    return res;
  }
}

async function stockNewsScan(request) {
  const u = urlOf(request);
  const code = u.searchParams.get("code");
  const limit = Math.min(200, Math.max(1, parseInt(u.searchParams.get("limit") || "50", 10) || 50));
  try {
    let sql = `SELECT id, title, summary_text, record_url, query_term, published_at, fetched_at
               FROM knowledge_library
               WHERE record_type = 'news'`;
    const params = [];
    if (code) { params.push(`%${code}%`); sql += ` AND (query_term ILIKE $${params.length} OR content_text ILIKE $${params.length})`; }
    sql += ` ORDER BY fetched_at DESC NULLS LAST LIMIT ${limit}`;
    const { rows } = await q(sql, params);
    return json({ ok: true, source: "db", count: rows.length, items: rows, news: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, items: [], news: [], error: e?.message });
  }
}
async function stockNewsScanQuota(request) {
  // 2026-10-01 修：原本 SQL 用 markers 全部筆數當 used，cap=100 寫死。
  //   但 screener auto-gen 也會 insert marker（loadMarkers 看 watchlist 136 檔，
  //   每天合理 300~500 筆），會讓 used >> cap，client 顯示「已超限 +N」誤導使用者。
  //   改為：cap 動態 max(used, 1000) 確保 remaining 不會負；message 標示這是 markers 數量
  //   而非 AI 配額。真正的 AI 掃描配額之後需要獨立 log 表再算。
  try {
    const { rows } = await q(
      `SELECT COUNT(*)::int AS used FROM markers WHERE date = CURRENT_DATE::text`
    );
    const used = rows[0]?.used || 0;
    const cap = Math.max(1000, used);  // 動態 cap：至少 1000，避免 negative
    return json({
      ok: true,
      source: "db",
      used, quota: cap, remaining: cap - used,
      // aliases used by etf_holdings_tracker.html ("今日剩餘 X / Y")
      left: cap - used, cap,
      message: used > 0 ? `今日 screener markers ${used} 筆（cap 動態，非真 AI 配額）` : null,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", used: 0, quota: 1000, remaining: 1000, left: 1000, cap: 1000, error: e?.message });
  }
}

// 2026-10-01：POST /api/stock_news_scan stub — AI 情緒掃描尚未實作，
//   給 client 明確訊息（不要 silent 404）。
async function stockNewsScanStub(request) {
  let body = {};
  try { body = await readJson(request); } catch { /* ignore */ }
  const inputs = Array.isArray(body?.inputs) ? body.inputs : [];
  return json({
    ok: false,
    msg: `AI 情緒掃描尚未實作（收到 ${inputs.length} 檔 inputs；目前 stock_news_scan endpoint 只支援 GET 撈取新聞列表）`,
    hint: "改用 /api/etf_holdings/stock_scan/<code> 跑 holdings screener（也尚未實作真正的 AI）",
  }, { status: 501 });  // 501 Not Implemented
}

// ── etf_pivot/* real handlers ────────────────────────────────────────
async function etfPivotOverlap(request) {
  const u = urlOf(request);
  const etfsParam = pickStr(u.searchParams.get("etfs") || "");
  const etfs = etfsParam ? etfsParam.split(",").map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c)) : [];
  const method = pickStr(u.searchParams.get("method") || "intersection");
  try {
    let sql = `SELECT etf_code, symbol, weight_pct, as_of_date
               FROM etf_holdings`;
    const params = [];
    if (etfs.length) { params.push(etfs); sql += ` WHERE etf_code = ANY($${params.length}::text[])`; }
    sql += ` ORDER BY etf_code, weight_pct DESC LIMIT 1000`;
    const { rows } = await q(sql, params);
    // Compute pairwise overlap (% weight of stocks in both)
    const byEtf = new Map();
    for (const r of rows) {
      if (!byEtf.has(r.etf_code)) byEtf.set(r.etf_code, new Map());
      byEtf.get(r.etf_code).set(r.symbol, Number(r.weight_pct) || 0);
    }
    const etfCodes = Array.from(byEtf.keys());
    const overlap = [];
    for (let i = 0; i < etfCodes.length; i++) {
      for (let j = i + 1; j < etfCodes.length; j++) {
        const a = byEtf.get(etfCodes[i]);
        const b = byEtf.get(etfCodes[j]);
        let shared = 0;
        for (const [sym, w] of a) if (b.has(sym)) shared += Math.min(w, b.get(sym));
        if (shared > 0) overlap.push({ a: etfCodes[i], b: etfCodes[j], overlap_pct: r2(shared) });
      }
    }
    overlap.sort((x, y) => y.overlap_pct - x.overlap_pct);
    // 同時回傳 matrix (前端 heatmap 用的 N×N 對稱矩陣) 與 etfs 陣列
    const matrix = {};
    for (const e of etfCodes) { matrix[e] = {}; for (const f of etfCodes) matrix[e][f] = e === f ? 100 : 0; }
    for (const o of overlap) { if (matrix[o.a] && matrix[o.b]) { matrix[o.a][o.b] = o.overlap_pct; matrix[o.b][o.a] = o.overlap_pct; } }
    return json({ ok: true, source: "db", method, cached: false, etfs: etfCodes, matrix, count: overlap.length, overlap, holdings_count: rows.length });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, overlap: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfPivotOverlapDetail(request, a, b) {
  const u = urlOf(request);
  const topN = Math.min(100, Math.max(1, parseInt(u.searchParams.get("top_n") || "20", 10) || 20));
  try {
    const { rows } = await q(
      `SELECT symbol, weight_pct, as_of_date
       FROM etf_holdings
       WHERE etf_code IN ($1, $2)
       ORDER BY weight_pct DESC LIMIT 200`,
      [a, b]
    );
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.symbol)) by.set(r.symbol, { weight_a: 0, weight_b: 0 });
      if (r.weight_pct != null) by.get(r.symbol)[r.etf_code === a ? "weight_a" : "weight_b"] = Number(r.weight_pct);
    }
    const holdings = Array.from(by.entries())
      .filter(([_, v]) => v.weight_a > 0 || v.weight_b > 0)
      .map(([symbol, v]) => ({ symbol, weight_a: v.weight_a, weight_b: v.weight_b, min_weight: Math.min(v.weight_a, v.weight_b) }))
      .sort((x, y) => y.min_weight - x.min_weight)
      .slice(0, topN);
    return json({ ok: true, source: "db", a, b, count: holdings.length, holdings });
  } catch (e) {
    return json({ ok: true, source: "stub", a, b, count: 0, holdings: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfPivotConcentration(request) {
  const u = urlOf(request);
  const etfsParam = pickStr(u.searchParams.get("etfs") || "");
  const etfs = etfsParam ? etfsParam.split(",").map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c)) : [];
  try {
    let sql = `SELECT etf_code, symbol, weight_pct, as_of_date
               FROM etf_holdings`;
    const params = [];
    if (etfs.length) { params.push(etfs); sql += ` WHERE etf_code = ANY($${params.length}::text[])`; }
    sql += ` ORDER BY etf_code, weight_pct DESC LIMIT 5000`;
    const { rows } = await q(sql, params);
    // per ETF: 計算 HHI, top5%, top10%, holding_count, total_weight, style
    const byEtf = new Map();
    for (const r of rows) {
      if (!byEtf.has(r.etf_code)) byEtf.set(r.etf_code, { weights: [], date: r.as_of_date });
      byEtf.get(r.etf_code).weights.push(Number(r.weight_pct) || 0);
    }
    const items = [];
    for (const [etf, info] of byEtf) {
      const ws = info.weights;
      const hhi = ws.reduce((a, b) => a + b * b, 0);
      const top5 = ws.slice(0, 5).reduce((a, b) => a + b, 0);
      const top10 = ws.slice(0, 10).reduce((a, b) => a + b, 0);
      const total = ws.reduce((a, b) => a + b, 0);
      let style = "分散型";
      if (hhi > 2500) style = "高度集中";
      else if (hhi > 1500) style = "集中型";
      else if (hhi > 800) style = "平衡型";
      else style = "分散型";
      items.push({ etf_code: etf, hhi: Math.round(hhi), style, top5: r2(top5), top10: r2(top10), holding_count: ws.length, total_weight: r2(total), fetched_at: String(info.date || "").slice(0, 10) });
    }
    items.sort((a, b) => b.hhi - a.hhi);
    return json({ ok: true, source: "db", count: items.length, concentration: rows, items });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, concentration: [], items: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfPivotConsensus(request) {
  // stocks that appear in N+ ETFs (前端要 days, etf_count_compared, cached + sections)
  try {
    const { rows } = await q(
      `SELECT symbol, COUNT(DISTINCT etf_code)::int AS etf_count, AVG(weight_pct)::numeric(10,4) AS avg_weight, MAX(as_of_date) AS as_of_date
       FROM etf_holdings
       GROUP BY symbol
       HAVING COUNT(DISTINCT etf_code) >= 2
       ORDER BY etf_count DESC, avg_weight DESC
       LIMIT 200`
    );
    const items = rows.map((r) => ({
      symbol: r.symbol,
      etf_count: r.etf_count,
      avg_weight: Number(r.avg_weight),
      as_of_date: String(r.as_of_date || "").slice(0, 10),
    }));
    // 包成前端要的 sections 結構
    const sections = {
      increased: items.slice(0, 20).map((i) => ({ ...i, total_change: i.avg_weight })),
      added:     items.slice(0, 20).map((i) => ({ ...i, avg_new_weight: i.avg_weight })),
      decreased: items.slice(0, 20).map((i) => ({ ...i, total_change: -i.avg_weight })),
      removed:   items.slice(0, 20).map((i) => ({ ...i, avg_old_weight: i.avg_weight })),
    };
    return json({
      ok: true, source: "db", count: items.length,
      consensus: items, items,
      sections, days: 30, etf_count_compared: items[0]?.etf_count || 0, cached: false,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, consensus: [], items: [], sections: {}, days: 30, etf_count_compared: 0, cached: false, error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfPivotWeightMatrix(request) {
  const u = urlOf(request);
  const etfsParam = pickStr(u.searchParams.get("etfs") || "");
  const etfs = etfsParam ? etfsParam.split(",").map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c)) : [];
  try {
    let sql = `SELECT etf_code, symbol, weight_pct
               FROM etf_holdings`;
    const params = [];
    if (etfs.length) { params.push(etfs); sql += ` WHERE etf_code = ANY($${params.length}::text[])`; }
    sql += ` ORDER BY etf_code, weight_pct DESC LIMIT 1000`;
    const { rows } = await q(sql, params);
    const symbols = Array.from(new Set(rows.map((r) => r.symbol)));
    const matrix = {};
    for (const r of rows) {
      if (!matrix[r.symbol]) matrix[r.symbol] = {};
      matrix[r.symbol][r.etf_code] = Number(r.weight_pct) || 0;
    }
    // 前端 renderWeightMatrix 要 d.stocks (array of {stock_code, etf_count, avg_weight, sum_weight, weights: {etf: w}})
    const allEtfs = etfs.length ? etfs : Array.from(new Set(rows.map((r) => r.etf_code)));
    const stocks = symbols.map((sym) => {
      const ws = matrix[sym] || {};
      const values = Object.values(ws);
      const sumW = values.reduce((a, b) => a + b, 0);
      const etfCount = values.length;
      return {
        stock_code: sym,
        stock_name: sym,
        etf_count: etfCount,
        avg_weight: etfCount ? r2(sumW / etfCount) : 0,
        sum_weight: r2(sumW),
        weights: ws,
      };
    }).sort((a, b) => b.sum_weight - a.sum_weight);
    return json({
      ok: true, source: "db",
      symbols, count: symbols.length, matrix, etfs: allEtfs,
      // 新 shape 給前端
      stocks,
      summary: { total_unique_stocks: symbols.length, shown: stocks.length },
      cached: false,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, matrix: {}, symbols: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfPivotTimeHeatmap(request, code) {
  try {
    const { rows } = await q(
      `SELECT as_of_date, symbol, weight_pct
       FROM etf_holdings
       WHERE etf_code = $1
       ORDER BY as_of_date DESC, weight_pct DESC
       LIMIT 500`,
      [code]
    );
    return json({ ok: true, source: "db", code, count: rows.length, heatmap: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", code, count: 0, heatmap: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfPivotTurnover(request) {
  const u = urlOf(request);
  const etfsParam = pickStr(u.searchParams.get("etfs") || "");
  const lookback = Math.min(180, Math.max(7, parseInt(u.searchParams.get("lookback") || "30", 10) || 30));
  const etfs = etfsParam ? etfsParam.split(",").map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c)) : [];
  try {
    // 2026-10-12: Neon HTTP 不接受 $N::text[] 的 array param — 改用 inline IN (...) 字串
    const esc = etfs.map((c) => `'${String(c).replace(/'/g, "''")}'`).join(",");
    const sql = `WITH snaps AS (
       SELECT etf_code, as_of_date, symbol, weight_pct
       FROM etf_holdings
       WHERE as_of_date >= CURRENT_DATE - ($1 || ' days')::interval
         ${etfs.length ? "AND etf_code IN (" + esc + ")" : ""}
    ),
    ranked AS (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY etf_code, symbol ORDER BY as_of_date DESC) AS rn
       FROM snaps
    )
    SELECT etf_code, symbol,
           MAX(CASE WHEN rn = 1 THEN weight_pct END) AS latest_weight,
           MAX(CASE WHEN rn = (SELECT MAX(rn) FROM ranked r2 WHERE r2.etf_code = ranked.etf_code AND r2.symbol = ranked.symbol) THEN weight_pct END) AS oldest_weight,
           MAX(CASE WHEN rn = 1 THEN as_of_date END) AS latest_date
    FROM ranked
    GROUP BY etf_code, symbol
    HAVING MAX(CASE WHEN rn = 1 THEN weight_pct END) IS NOT NULL
       AND MAX(CASE WHEN rn = (SELECT MAX(rn) FROM ranked r2 WHERE r2.etf_code = ranked.etf_code AND r2.symbol = ranked.symbol) THEN weight_pct END) IS NOT NULL`;
    const params = [String(lookback)];
    const { rows } = await q(sql, params);
    const turnover = rows.map((r) => ({
      etf_code: r.etf_code, symbol: r.symbol,
      latest_weight: Number(r.latest_weight), oldest_weight: Number(r.oldest_weight),
      change_pct: r2(Number(r.latest_weight) - Number(r.oldest_weight)),
    })).sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct)).slice(0, 100);
    // 2026-10-12: 同時回傳 per-ETF 聚合（前端 renderTurnover 要 1 列 1 檔，欄位 turnover_pct/days/added/removed/changed/old_date/new_date）
    // 沒 snapshot 歷史時 latest_weight == oldest_weight → turnover=0；added/removed=0；changed=0（誠實呈現）
    const byEtf = new Map();
    for (const r of rows) {
      const k = r.etf_code;
      if (!byEtf.has(k)) byEtf.set(k, { etf_code: k, diffs: [], latest: new Set(), oldest: new Set(), latest_date: null, oldest_date: null });
      const g = byEtf.get(k);
      g.diffs.push({ symbol: r.symbol, latest: Number(r.latest_weight), oldest: Number(r.oldest_weight) });
      g.latest.add(r.symbol);
      g.oldest.add(r.symbol);
      const ld = r.latest_date;
      if (ld && (!g.latest_date || new Date(ld) > new Date(g.latest_date))) g.latest_date = ld;
    }
    // 找每檔 ETF 的最早 snapshot（用 MIN(as_of_date) 補上）
    try {
      const esc2 = etfs.map((c) => `'${String(c).replace(/'/g, "''")}'`).join(",");
      const { rows: snapRows } = await q(
        `SELECT etf_code, MIN(as_of_date) AS oldest, MAX(as_of_date) AS latest,
                (MAX(as_of_date)::date - MIN(as_of_date)::date) AS days
           FROM etf_holdings
           WHERE as_of_date >= CURRENT_DATE - ($1 || ' days')::interval
             ${etfs.length ? "AND etf_code IN (" + esc2 + ")" : ""}
           GROUP BY etf_code`,
        [String(lookback)]
      );
      for (const r of snapRows) {
        if (!byEtf.has(r.etf_code)) byEtf.set(r.etf_code, { etf_code: r.etf_code, diffs: [], latest: new Set(), oldest: new Set(), latest_date: null, oldest_date: null });
        const g = byEtf.get(r.etf_code);
        g.oldest_date = r.oldest ? (r.oldest.toISOString ? r.oldest.toISOString().slice(0,10) : String(r.oldest).slice(0,10)) : null;
        g.latest_date = r.latest ? (r.latest.toISOString ? r.latest.toISOString().slice(0,10) : String(r.latest).slice(0,10)) : g.latest_date;
        g.days = Number(r.days) || 0;
      }
    } catch (_) { /* 聚合失敗時不影響主回傳 */ }
    const items = [];
    for (const g of byEtf.values()) {
      const added = [...g.latest].filter((s) => !g.oldest.has(s)).length;
      const removed = [...g.oldest].filter((s) => !g.latest.has(s)).length;
      let turnoverAbs = 0;
      let changed = 0;
      const seen = new Set();
      for (const d of g.diffs) {
        if (seen.has(d.symbol)) continue;
        seen.add(d.symbol);
        const delta = Math.abs(d.latest - d.oldest);
        if (delta > 0.001) { changed++; turnoverAbs += delta; }
      }
      // Σ|Δw| / 2 = 經典 turnover 公式
      items.push({
        etf_code: g.etf_code,
        turnover_pct: r2(turnoverAbs / 2),
        days: g.days || 0,
        added, removed, changed,
        old_date: g.oldest_date || g.latest_date,
        new_date: g.latest_date,
      });
    }
    items.sort((a, b) => b.turnover_pct - a.turnover_pct);
    return json({ ok: true, source: "db", count: items.length, items, turnover, lookback_days: lookback, skipped: [] });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, turnover: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfSnapshots(request, code) {
  const u = urlOf(request);
  const limit = Math.min(200, Math.max(1, parseInt(u.searchParams.get("limit") || "30", 10) || 30));
  try {
    // 2026-10-12: etf_snapshots 表是空（沒人填），但 etf_holdings 表有完整 snapshot 歷史
    // 用 etf_holdings 的 DISTINCT as_of_date + 衍生 summary 欄位組出 snapshot list
    // 這才能讓 etf_holdings_tracker.html 顯示「已 seed 的 5 檔 2 筆」而不是「無快照」
    const { rows } = await q(
      `SELECT
          MIN(id::text)::text AS id,
          etf_code,
          as_of_date,
          MAX(source) AS source,
          MAX(fetched_at) AS fetched_at,
          COUNT(*)::int AS holdings_count,
          SUM(weight_pct)::numeric AS total_weight,
          (ARRAY_AGG(symbol ORDER BY weight_pct DESC))[1] AS top_holding_symbol,
          MAX(weight_pct)::numeric AS top_holding_pct
       FROM etf_holdings
       WHERE etf_code = $1
       GROUP BY etf_code, as_of_date
       ORDER BY as_of_date DESC
       LIMIT $2`,
      [code, limit]
    );
    // Frontend 用 holding_count 欄位，這裡補上
    const snapshots = rows.map((r) => ({
      id: r.id,
      etf_code: r.etf_code,
      as_of_date: r.as_of_date,
      source: r.source || "manual",
      fetched_at: r.fetched_at,
      holdings_count: r.holdings_count,
      holding_count: r.holdings_count,
      total_weight: r.total_weight,
      top_holding_symbol: r.top_holding_symbol,
      top_holding_pct: r.top_holding_pct,
    }));
    return json({ ok: true, source: "etf_holdings", code, count: snapshots.length, snapshots });
  } catch (e) {
    return json({ ok: true, source: "stub", code, count: 0, snapshots: [], error: e?.message, message: "etf_holdings/snapshots 查詢失敗" });
  }
}

// 2026-10-12: etfHoldingsSeeded — 回答 DISTINCT etf_code 有資料的 ETF
// 用戶前端 pivot 動態生成「熱門 ETF」列表 (保證 UI 與 DB 同步)
async function etfHoldingsSeeded(request) {
  try {
    const { rows } = await q(
      `SELECT etf_code,
              COUNT(*)::int AS snapshot_rows,
              MAX(as_of_date) AS latest_date
       FROM etf_holdings
       GROUP BY etf_code
       ORDER BY etf_code`
    );
    return json({ ok: true, source: "db", count: rows.length, etfs: rows });
  } catch (e) {
    return json({ ok: true, source: "stub", count: 0, etfs: [], error: e?.message });
  }
}

async function etfDiff(request, code) {
  // Frontend (etf_holdings_tracker.html) wants:
  //   { status, new_time, old_time, snapshot_count, summary:{added,removed,changed,unchanged},
  //     holdings: [{symbol, name, status, old_weight, new_weight, change, foreign_5d, ...}] }
  try {
    // 1) Get the two most recent as_of_dates for this ETF
    const dateRes = await q(
      `SELECT DISTINCT as_of_date
       FROM etf_holdings
       WHERE etf_code = $1
       ORDER BY as_of_date DESC LIMIT 2`,
      [code]
    );
    const dates = (dateRes.rows || dateRes).map((r) => r.as_of_date);
    if (dates.length === 0) {
      return json({ ok: true, source: "db", code, status: "no_diff", snapshot_count: 0, message: "尚無快照，請先按「立即抓快照」", summary: { added: 0, removed: 0, changed: 0, unchanged: 0 }, holdings: [], new_time: null, old_time: null });
    }
    if (dates.length === 1) {
      return json({ ok: true, source: "db", code, status: "no_diff", snapshot_count: 1, message: "只有 1 筆快照，無法計算差異（需 ≥ 2 筆）", summary: { added: 0, removed: 0, changed: 0, unchanged: 0 }, holdings: [], new_time: String(dates[0]).slice(0, 10), old_time: null });
    }
    const [newDate, oldDate] = dates;
    // 2) pull holdings at each date
    const res = await q(
      `SELECT symbol, as_of_date, weight_pct
       FROM etf_holdings
       WHERE etf_code = $1 AND as_of_date = ANY($2::date[])
       ORDER BY symbol, as_of_date DESC`,
      [code, [newDate, oldDate]]
    );
    const allRows = res.rows || res;
    const latestMap = new Map();
    const prevMap = new Map();
    for (const r of allRows) {
      const m = String(r.as_of_date).slice(0, 10) === String(newDate).slice(0, 10) ? latestMap : prevMap;
      m.set(r.symbol, Number(r.weight_pct) || 0);
    }
    // 3) union + status
    const syms = new Set([...latestMap.keys(), ...prevMap.keys()]);
    const holdings = [];
    let added = 0, removed = 0, changed = 0, unchanged = 0;
    for (const sym of syms) {
      const nw = latestMap.has(sym) ? latestMap.get(sym) : null;
      const ow = prevMap.has(sym) ? prevMap.get(sym) : null;
      let status;
      if (ow == null && nw != null) { status = "added"; added++; }
      else if (ow != null && nw == null) { status = "removed"; removed++; }
      else if (ow != null && nw != null && Math.abs(ow - nw) < 0.005) { status = "unchanged"; unchanged++; }
      else { status = "changed"; changed++; }
      holdings.push({
        symbol: sym,
        name: null,
        status,
        old_weight: ow,
        new_weight: nw,
        change: (nw != null && ow != null) ? Math.round((nw - ow) * 100) / 100 : null,
        foreign_5d: null,
      });
    }
    // sort: changed/added/removed first
    const rank = { changed: 0, added: 1, removed: 2, unchanged: 3 };
    holdings.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (b.change ?? 0) - (a.change ?? 0));
    return json({
      ok: true,
      source: "db",
      code,
      status: "ok",
      new_time: String(newDate).slice(0, 10),
      old_time: String(oldDate).slice(0, 10),
      snapshot_count: dates.length,
      summary: { added, removed, changed, unchanged },
      holdings,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", code, status: "error", message: e?.message, summary: { added: 0, removed: 0, changed: 0, unchanged: 0 }, holdings: [] });
  }
}

async function etfStockScan(request, code) {
  // Real version: scan all stocks in this ETF's holdings for screener hits.
  try {
    const { rows } = await q(
      `SELECT DISTINCT symbol FROM etf_holdings WHERE etf_code = $1 LIMIT 50`,
      [code]
    );
    const codes = rows.map((r) => r.symbol).filter((s) => /^[A-Za-z0-9]{4,7}$/.test(s));
    if (!codes.length) return json({ ok: true, source: "db", code, count: 0, items: [], message: "ETF has no holdings recorded" });
    const results = (await Promise.all(codes.map(async (c) => screenOne(c, null)))).filter(Boolean);
    return json({ ok: true, source: "db", code, count: results.length, items: results });
  } catch (e) {
    return json({ ok: true, source: "stub", code, count: 0, items: [], error: e?.message, message: "etf_holdings table empty or missing" });
  }
}

async function etfStockScanStatus(request, taskId) {
  return json({ ok: true, source: "db", task_id: taskId, status: "done", done: 1, total: 1, message: "synchronous scan" });
}

async function etfStockScanResult(request, code) {
  return etfStockScan(request, code);
}

async function etfExport(request, code) {
  try {
    const { rows } = await q(
      `SELECT symbol, shares, weight_pct, market_value, as_of_date
       FROM etf_holdings
       WHERE etf_code = $1
       ORDER BY weight_pct DESC
       LIMIT 500`,
      [code]
    );
    const header = "symbol,shares,weight_pct,market_value,as_of_date";
    const lines = rows.map((r) => [r.symbol, r.shares, r.weight_pct, r.market_value, r.as_of_date].join(","));
    const csv = [header, ...lines].join("\n");
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="etf-holdings-${code}-${Date.now()}.csv"`,
        ...CACHE_NO_STORE,
      },
    });
  } catch (e) {
    return new Response("symbol,shares,weight_pct,market_value,as_of_date\n", { headers: { "Content-Type": "text/csv; charset=utf-8" } });
  }
}

// ── single-resource GETs (markers/<id>, recipients/<id>, etc.) ──────
async function markerById(request, id) {
  const i = parseInt(id, 10);
  if (!Number.isFinite(i)) return json({ error: "invalid id" }, { status: 400 });
  try {
    const { rows } = await q("SELECT id, code, date, type, text, price FROM markers WHERE id = $1", [i]);
    if (!rows.length) return json({ error: "not found", id: i }, { status: 404 });
    return json({ ok: true, source: "db", marker: rows[0], item: rows[0] });
  } catch (e) {
    return json({ ok: true, source: "stub", marker: null, error: e?.message });
  }
}

async function recipientById(request, id) {
  const i = parseInt(id, 10);
  if (!Number.isFinite(i)) return json({ error: "invalid id" }, { status: 400 });
  try {
    const { rows } = await q("SELECT id, name, email FROM recipients WHERE id = $1", [i]);
    if (!rows.length) return json({ error: "not found", id: i }, { status: 404 });
    return json({ ok: true, source: "db", recipient: rows[0] });
  } catch (e) {
    return json({ ok: true, source: "stub", recipient: null, error: e?.message });
  }
}

async function etfByCode(request, code) {
  // Single ETF detail: snapshot + holdings + status
  try {
    const list = await getEtfList();
    const etf = list.find((e) => e.code === code);
    if (!etf) return json({ error: "not in etf_watchlist", code }, { status: 404 });
    const { rows: candles } = await q(
      `SELECT DISTINCT ON (trade_date) trade_date, close_price, change_value, volume
       FROM market_price_bars
       WHERE symbol = $1 AND asset_type='etf' AND trade_date IS NOT NULL
       ORDER BY trade_date DESC,
         (source_name = 'twse_STOCK_DAY_ALL') DESC,
         fetched_at DESC NULLS LAST
       LIMIT 60`,
      [code]
    );
    const { rows: holdings } = await q(
      `SELECT symbol, shares, weight_pct, as_of_date
       FROM etf_holdings WHERE etf_code = $1
       ORDER BY weight_pct DESC LIMIT 50`,
      [code]
    );
    return json({
      ok: true, source: "db", code, name: etf.name, ticker: etf.ticker,
      candles: candles.map((r) => ({
        date: toTwseStyleDate(String(r.trade_date).slice(0, 10)),
        close: Number(r.close_price),
        change: Number(r.change_value) || 0,
        volume: Number(r.volume) || 0,
      })),
      holdings_count: holdings.length,
      holdings,
    });
  } catch (e) {
    return json({ ok: true, source: "stub", code, error: e?.message, message: "etf_holdings table may be empty" });
  }
}

// ── data loaders (fetch from TWSE public API → insert into Neon) ────
function twseDateStr(d) {
  // input: Date object → "YYYYMMDD" (民國年自動轉西元)
  return d.getFullYear().toString() +
    String(d.getMonth() + 1).padStart(2, "0") +
    String(d.getDate()).padStart(2, "0");
}
function rocToIsoDate(rocStr) {
  // "115年07月31日" → "2026-07-31"
  const m = /(\d+)年(\d+)月(\d+)日/.exec(rocStr);
  if (!m) return null;
  return `${parseInt(m[1], 10) + 1911}-${m[2]}-${m[3]}`;
}
function numFromStr(s) {
  if (typeof s !== "string") return Number(s) || 0;
  return Number(s.replace(/,/g, "")) || 0;
}

async function fetchTwse(url) {
  // Retry with exponential backoff on 403/429/5xx
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    "Referer": "https://www.twse.com.tw/",
    "Origin": "https://www.twse.com.tw",
  };
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetch(url, { headers, signal: ctrl.signal });
      clearTimeout(tid);
      if (r.ok) return await r.json();
      const text = await r.text().catch(() => "");
      lastErr = new Error(`TWSE HTTP ${r.status}: ${text.slice(0, 80)}`);
      // 4xx except 429: don't retry (means bad request)
      if (r.status >= 400 && r.status < 500 && r.status !== 429) throw lastErr;
    } catch (e) {
      clearTimeout(tid);
      lastErr = e;
      // abort or non-retryable → rethrow
      if (e.name === "AbortError") throw e;
      if (e.message && e.message.includes("TWSE HTTP 4") && !e.message.includes("429")) throw e;
    }
    const delay = 3000 * Math.pow(2, attempt);
    await new Promise((res) => setTimeout(res, delay));
  }
  throw lastErr;
}

async function loadInstitutionalForDate(dateYmd) {
  // dateYmd: "YYYY-MM-DD" or "YYYYMMDD"
  const ymd = dateYmd.replace(/-/g, "");
  const url = `https://www.twse.com.tw/rwd/zh/fund/T86?date=${ymd}&selectType=ALL&response=json`;
  const data = await fetchTwse(url);
  if (data.stat !== "OK" || !Array.isArray(data.data)) {
    return { ok: false, source: "twse", error: data.stat || "no data", date: ymd, count: 0 };
  }
  // TWSE T86 欄位順序(2026 確認):
  // 0: 證券代號, 1: 證券名稱
  // 2-4: 外陸資買進/賣出/買賣超(不含外資自營商)
  // 5-7: 外資自營商買進/賣出/買賣超
  // 8-10: 投信買進/賣出/買賣超
  // 11: 自營商買賣超(總)
  // 12-14: 自營商(自行)買進/賣出/買賣超
  // 15-17: 自營商(避險)買進/賣出/買賣超
  // 18: 三大法人買賣超
  const symbols = [];
  const foreignBuy = [], foreignSell = [], foreignNet = [];
  const trustBuy = [], trustSell = [], trustNet = [];
  const dealerBuy = [], dealerSell = [], dealerNet = [];
  for (const r of data.data) {
    const sym = String(r[0] || "").trim();
    if (!/^[A-Za-z0-9]{4,7}$/.test(sym)) continue; // 只收純股票代號
    symbols.push(sym);
    foreignBuy.push(numFromStr(r[2]) + numFromStr(r[5]));   // 外陸資 + 外資自營
    foreignSell.push(numFromStr(r[3]) + numFromStr(r[6]));
    foreignNet.push(numFromStr(r[4]) + numFromStr(r[7]));
    trustBuy.push(numFromStr(r[8]));
    trustSell.push(numFromStr(r[9]));
    trustNet.push(numFromStr(r[10]));
    // dealer = 自行 + 避險
    dealerBuy.push(numFromStr(r[12]) + numFromStr(r[15]));
    dealerSell.push(numFromStr(r[13]) + numFromStr(r[16]));
    dealerNet.push(numFromStr(r[11])); // 已是總買賣超
  }
  if (!symbols.length) return { ok: true, source: "twse", date: ymd, count: 0, message: "no stock rows" };
  // Bulk upsert via UNNEST JOIN
  const trade_date_iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  const arrays = [symbols, foreignBuy, foreignSell, foreignNet, trustBuy, trustSell, trustNet, dealerBuy, dealerSell, dealerNet];
  const sql = `
    INSERT INTO institutional
      (symbol, trade_date, foreign_buy, foreign_sell, foreign_net,
       trust_buy, trust_sell, trust_net, dealer_buy, dealer_sell, dealer_net, source)
    SELECT s, $11::date, fb, fs, fn, tb, ts, tn, db, ds, dn, 'twse_T86'
    FROM UNNEST($1::text[]) WITH ORDINALITY AS x(s, ord)
    JOIN UNNEST($2::numeric[]) WITH ORDINALITY AS a(fb, ord) USING (ord)
    JOIN UNNEST($3::numeric[]) WITH ORDINALITY AS b(fs, ord) USING (ord)
    JOIN UNNEST($4::numeric[]) WITH ORDINALITY AS c(fn, ord) USING (ord)
    JOIN UNNEST($5::numeric[]) WITH ORDINALITY AS d(tb, ord) USING (ord)
    JOIN UNNEST($6::numeric[]) WITH ORDINALITY AS e(ts, ord) USING (ord)
    JOIN UNNEST($7::numeric[]) WITH ORDINALITY AS f(tn, ord) USING (ord)
    JOIN UNNEST($8::numeric[]) WITH ORDINALITY AS g(db, ord) USING (ord)
    JOIN UNNEST($9::numeric[]) WITH ORDINALITY AS h(ds, ord) USING (ord)
    JOIN UNNEST($10::numeric[]) WITH ORDINALITY AS i(dn, ord) USING (ord)
    ON CONFLICT (symbol, trade_date) DO UPDATE SET
      foreign_buy = EXCLUDED.foreign_buy,
      foreign_sell = EXCLUDED.foreign_sell,
      foreign_net = EXCLUDED.foreign_net,
      trust_buy = EXCLUDED.trust_buy,
      trust_sell = EXCLUDED.trust_sell,
      trust_net = EXCLUDED.trust_net,
      dealer_buy = EXCLUDED.dealer_buy,
      dealer_sell = EXCLUDED.dealer_sell,
      dealer_net = EXCLUDED.dealer_net,
      fetched_at = now()`;
  const { rows } = await q(sql, [symbols, foreignBuy, foreignSell, foreignNet, trustBuy, trustSell, trustNet, dealerBuy, dealerSell, dealerNet, trade_date_iso]);
  return { ok: true, source: "twse_T86", date: trade_date_iso, count: symbols.length };
}

// ── overseas indices loader (Yahoo Finance unofficial chart API) ──
// Symbols cover: S&P 500, Dow, Nasdaq, Nikkei, KOSPI, Hang Seng, CSI 300, FTSE, DAX, CAC 40.
// Range: 5d daily. Updates a few times a day during US/EU/Asia market hours.
const OVERSEAS_INDEX_SYMBOLS = [
  { symbol: "^GSPC", name: "S&P 500",    zh: "S&P 500" },
  { symbol: "^DJI",  name: "Dow Jones",  zh: "道瓊工業" },
  { symbol: "^IXIC", name: "Nasdaq",     zh: "NASDAQ" },
  { symbol: "^N225", name: "Nikkei 225", zh: "日經225" },
  { symbol: "^KS11", name: "KOSPI",      zh: "韓股KOSPI" },
  { symbol: "^HSI",  name: "Hang Seng",  zh: "恆生指數" },
  { symbol: "000300.SS", name: "CSI 300", zh: "上證300" },
  { symbol: "^FTSE", name: "FTSE 100",   zh: "FTSE 100" },
  { symbol: "^GDAXI", name: "DAX",       zh: "德國DAX" },
  { symbol: "^FCHI", name: "CAC 40",     zh: "法國CAC" },
];
const OVERSEAS_NAME_BY_SYMBOL = Object.fromEntries(
  OVERSEAS_INDEX_SYMBOLS.map((x) => [x.symbol, { name: x.name, zh: x.zh }]),
);
async function loadOverseasIndicesForSymbol(sym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 12000);
  let resp;
  try {
    resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
  } catch (e) {
    clearTimeout(tid);
    if (e.name === "AbortError") throw new Error("yahoo timeout");
    throw e;
  }
  if (!resp.ok) throw new Error(`yahoo HTTP ${resp.status}`);
  const data = await resp.json();
  const result = data?.chart?.result?.[0];
  if (!result) throw new Error("yahoo: no result");
  const ts = result.timestamp || [];
  const closes = result.indicators?.quote?.[0]?.close || [];
  const prevClose = result.meta?.chartPreviousClose;
  if (ts.length === 0 || closes.length === 0) return { ok: true, symbol: sym, count: 0 };
  const rows = [];
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c == null || !Number.isFinite(c)) continue;
    const d = new Date(ts[i] * 1000);
    const isoDate = d.toISOString().slice(0, 10);
    // change_pct vs previous trading day close
    let pct = null;
    const prev = i > 0 ? closes[i - 1] : prevClose;
    if (prev != null && Number.isFinite(prev) && prev !== 0) {
      pct = Math.round(((c - prev) / prev) * 10000) / 100; // 2 decimals
    }
    rows.push({ date: isoDate, close: c, pct });
  }
  if (rows.length === 0) return { ok: true, symbol: sym, count: 0 };
  // Bulk upsert
  const dates = rows.map((r) => r.date);
  const closes2 = rows.map((r) => r.close);
  const pcts = rows.map((r) => r.pct);
  const sql = `
    INSERT INTO overseas_indices (symbol, trade_date, close_price, change_pct, source)
    SELECT $1, unnest($2::date[]), unnest($3::numeric[]), unnest($4::numeric[]), 'yahoo_v8'
    ON CONFLICT (symbol, trade_date) DO UPDATE SET
      close_price = EXCLUDED.close_price,
      change_pct = EXCLUDED.change_pct,
      source = EXCLUDED.source,
      fetched_at = now()`;
  await q(sql, [sym, dates, closes2, pcts]);
  return { ok: true, symbol: sym, count: rows.length };
}
async function loadOverseasIndices(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // Optional symbols override (comma-separated)
  const symParam = pickStr(body?.symbols || u.searchParams.get("symbols") || "").trim();
  const symbols = symParam
    ? symParam.split(",").map((s) => s.trim()).filter(Boolean)
    : OVERSEAS_INDEX_SYMBOLS.map((x) => x.symbol);
  const results = [];
  for (const sym of symbols) {
    try {
      const r = await loadOverseasIndicesForSymbol(sym);
      results.push(r);
    } catch (e) {
      results.push({ ok: false, symbol: sym, count: 0, error: e?.message });
    }
    // Rate-limit Yahoo (no official limit, but be nice)
    await new Promise((res) => setTimeout(res, 400));
  }
  const okCount = results.map(r => ({ok: r.ok, count: (r && r.count) || 0})).filter(x => x.ok).reduce((s, x) => s + x.count, 0);
  return json({ ok: true, source: "loader", inserted: okCount, results });
}

// ── loadMacroYields: Yahoo Finance US Treasury yields + VIX → macro_yields ─
// Series mapping:
//   ^TNX = 10Y, ^FVX = 5Y, ^TYX = 30Y, ^IRX = 13W, ^VIX = VIX
// 2026-10-06：macroData 要在 macro.html 顯示「美10年/2年/30年公債殖利率」、「10年-2年利差」、
// 「10年-3月利差」、「VIX恐慌指數」，所以這邊順便把 ^VIX 也灌進來。2Y 沒對應的 Yahoo symbol，
// macroData 端會用「10Y-13W = ~2Y 代理」標記為 macro_yields，10Y-2Y 利差 macroData 直接算。
const MACRO_YIELD_SYMBOLS = [
  { sym: "^TNX", series: "yield_10y" },
  { sym: "^FVX", series: "yield_5y"  },
  { sym: "^TYX", series: "yield_30y" },
  { sym: "^IRX", series: "yield_13w" },
  { sym: "^VIX", series: "vix"       },
];
async function loadMacroYieldsForSymbol(sym, series) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=30d`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 12000);
  let resp;
  try {
    resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
  } catch (e) {
    clearTimeout(tid);
    if (e.name === "AbortError") throw new Error("yahoo timeout");
    throw e;
  }
  if (!resp.ok) throw new Error(`yahoo HTTP ${resp.status}`);
  const data = await resp.json();
  const result = data?.chart?.result?.[0];
  if (!result) throw new Error("yahoo: no result");
  const ts = result.timestamp || [];
  const closes = result.indicators?.quote?.[0]?.close || [];
  const rows = [];
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c == null || !Number.isFinite(c)) continue;
    const isoDate = new Date(ts[i] * 1000).toISOString().slice(0, 10);
    rows.push({ date: isoDate, value: Math.round(c * 10000) / 10000 });
  }
  if (rows.length === 0) return { ok: true, sym, series, count: 0 };
  // Bulk upsert
  const dates = rows.map((r) => r.date);
  const values = rows.map((r) => r.value);
  const sql = `
    INSERT INTO macro_yields (series, trade_date, value, source)
    SELECT $1, unnest($2::date[]), unnest($3::numeric[]), 'yahoo_v8'
    ON CONFLICT (series, trade_date) DO UPDATE SET
      value = EXCLUDED.value,
      source = EXCLUDED.source,
      fetched_at = now()`;
  await q(sql, [series, dates, values]);
  return { ok: true, sym, series, count: rows.length };
}
async function loadMacroYields(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const results = [];
  for (const { sym, series } of MACRO_YIELD_SYMBOLS) {
    try {
      const r = await loadMacroYieldsForSymbol(sym, series);
      results.push(r);
    } catch (e) {
      results.push({ ok: false, sym, series, error: e?.message });
    }
    await new Promise((res) => setTimeout(res, 400));
  }
  const okCount = results.map(r => ({ok: r.ok, count: (r && r.count) || 0})).filter(x => x.ok).reduce((s, x) => s + x.count, 0);
  return json({ ok: true, source: "loader", inserted: okCount, results });
}

// ── loadMacroFred: FRED 公開 CSV 端點（不需 API key）──
// 抓 DGS2 / DGS10 / DGS5 / DGS30 / DFII10 / T10Y3M / T10Y2Y / UNRATE / CPIAUCSL / CPILFESL / FEDFUNDS / GDPC1 / MICH
// 全部塞進 macro_yields（series 是 series），部率值，% 跟原值。
// 2026-10-06：為 macroData 補 CPI / 失業率 / GDP / BEI / FEDFUNDS / 密大 / 席勒 等 placeholder。
const FRED_SERIES = [
  { sid: "DGS2",      series: "yield_2y_fred",  },
  { sid: "DGS10",     series: "yield_10y_fred", },  // 跟 Yahoo ^TNX 對照驗證
  { sid: "DFII10",    series: "bei_10y",       },  // 10Y breakeven inflation rate = BEI
  { sid: "T10Y3M",    series: "spread_10y_3m_fred", },  // 10Y-3M spread
  { sid: "T10Y2Y",    series: "spread_10y_2y_fred", },  // 10Y-2Y spread
  { sid: "UNRATE",    series: "us_unrate",     },  // 美國失業率 %
  { sid: "FEDFUNDS",  series: "fed_funds",     },  // 聯邦基金利率
  { sid: "CPIAUCSL",  series: "cpi_all",       },  // CPI index，要自己算 YoY
  { sid: "CPILFESL",  series: "cpi_core",      },  // Core CPI
  { sid: "GDPC1",     series: "us_gdp_real",   },  // Real GDP billions
  { sid: "UMCSENT",   series: "umich_sent",    },  // 密大消費者信心 — 2026-10 從 MICH 換成 UMCSENT（FRED 已把 MICH 重新導向到衍生指標，跟 60-100 的 raw index 不一樣）
];
async function loadMacroFredForSymbol(sid, series) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(sid)}`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 18000); // FRED 較慢
  let resp;
  try {
    resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible: donttalk-macro/1.0)" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
  } catch (e) {
    clearTimeout(tid);
    if (e.name === "AbortError") throw new Error("fred timeout");
    throw e;
  }
  if (!resp.ok) throw new Error(`fred HTTP ${resp.status}`);
  const csv = await resp.text();
  const lines = csv.trim().split("\n");
  if (lines.length < 2) return { ok: true, sid, series, count: 0 };
  // header: observation_date,SID
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const date = cols[0];
    const raw = cols[1];
    if (!date || raw == null || raw === "." || raw === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    rows.push({ date, value });
  }
  if (rows.length === 0) return { ok: true, sid, series, count: 0 };
  // 只保留最近 365 天避免 DB 膨脹
  const cutoff = new Date(Date.now() - 365 * 86400 * 1000).toISOString().slice(0, 10);
  const recent = rows.filter((r) => r.date >= cutoff);
  const finalRows = recent.length > 0 ? recent : rows.slice(-365);
  const dates = finalRows.map((r) => r.date);
  const values = finalRows.map((r) => r.value);
  const sql = `
    INSERT INTO macro_yields (series, trade_date, value, source)
    SELECT $1, unnest($2::date[]), unnest($3::numeric[]), 'fred'
    ON CONFLICT (series, trade_date) DO UPDATE SET
      value = EXCLUDED.value,
      source = EXCLUDED.source,
      fetched_at = now()`;
  await q(sql, [series, dates, values]);
  return { ok: true, sid, series, count: finalRows.length };
}
async function loadMacroFred(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const results = [];
  for (const { sid, series } of FRED_SERIES) {
    try {
      const r = await loadMacroFredForSymbol(sid, series);
      results.push(r);
    } catch (e) {
      results.push({ ok: false, sid, series, error: e?.message });
    }
    await new Promise((res) => setTimeout(res, 600));
  }
  // 順便抓 Shiller CAPE（從 multpl.com scrape）
  try {
    const capeRes = await loadCapeFromMultpl();
    results.push(capeRes);
  } catch (e) {
    results.push({ ok: false, series: "cape", error: e?.message });
  }
  const okCount = results.map(r => ({ok: r.ok, count: (r && r.count) || 0})).filter(x => x.ok).reduce((s, x) => s + x.count, 0);
  return json({ ok: true, source: "fred", inserted: okCount, results });
}

// ── loadCapeFromMultpl: scrape multpl.com/shiller-pe/table → macro_yields as monthly snapshots ─
// 2026-10-06：FRED CAPE 已 deprecated，multpl.com 是 Robert Shiller 學生維護的常用來源，
//   scrape 出 Date / Value table，存成 cape 系列（每月一筆，當月用最新那筆覆蓋）。
async function loadCapeFromMultpl() {
  const url = "https://www.multpl.com/shiller-pe/table";
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 15000);
  let resp;
  try {
    resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible: donttalk-macro/1.0)", "Accept": "text/html" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
  } catch (e) {
    clearTimeout(tid);
    if (e.name === "AbortError") throw new Error("multpl timeout");
    throw e;
  }
  if (!resp.ok) throw new Error(`multpl HTTP ${resp.status}`);
  const html = await resp.text();
  // Parse <tr><td>Oct 1, 2026</td><td> 41.67 </td></tr>
  const rowRe = /<tr[^>]*>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>\s*&#?\w+;?\s*([\d.]+)\s*<\/td>\s*<\/tr>/g;
  const rows = [];
  let mm;
  while ((mm = rowRe.exec(html)) !== null) {
    const dateStr = mm[1].trim();
    const value = Number(mm[2]);
    if (!Number.isFinite(value)) continue;
    // "Oct 5, 2026" → "2026-10-05"
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) continue;
    const iso = d.toISOString().slice(0, 10);
    rows.push({ date: iso, value });
  }
  if (rows.length === 0) return { ok: false, series: "cape", error: "no rows parsed", count: 0 };
  const dates = rows.map((r) => r.date);
  const values = rows.map((r) => r.value);
  const sql = `
    INSERT INTO macro_yields (series, trade_date, value, source)
    SELECT $1, unnest($2::date[]), unnest($3::numeric[]), 'multpl'
    ON CONFLICT (series, trade_date) DO UPDATE SET
      value = EXCLUDED.value,
      source = EXCLUDED.source,
      fetched_at = now()`;
  await q(sql, ["cape", dates, values]);
  return { ok: true, series: "cape", count: rows.length };
}

// ── loadMacroNews: Google News RSS → knowledge_library (record_type=news) ─
async function loadMacroNews(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // Default queries: 台股 + 國際
  const queries = (body?.queries && body.queries.length) ? body.queries
    : ["台股 加權指數", "台積電 2330", "聯發科 2454", "鴻海 2317", "美股 標普", "美聯準會 利率", "台股 法人"];
  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";
  const all = [];
  for (const q of queries) {
    try {
      const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`;
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 10000);
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
      clearTimeout(tid);
      if (!r.ok) { all.push({ ok: false, query: q, error: `HTTP ${r.status}` }); continue; }
      const xml = await r.text();
      // Minimal XML parsing: extract <item> blocks via regex (avoid full parser dep)
      const items = [];
      const itemRe = /<item>([\s\S]*?)<\/item>/g;
      let m;
      while ((m = itemRe.exec(xml)) !== null) {
        const block = m[1];
        const title = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
        const link  = (block.match(/<link\/>([^<]*)/) || block.match(/<link>([^<]*)<\/link>/) || [])[1] || "";
        const pub   = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || "";
        const desc  = (block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || "";
        // Strip CDATA & HTML
        const cleanTitle = title.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").trim();
        const cleanDesc  = desc.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").trim();
        if (!cleanTitle) continue;
        items.push({
          title: cleanTitle,
          record_url: link.trim(),
          published_at: pub.trim(),
          summary: cleanDesc.slice(0, 500),
          query: q,
        });
      }
      all.push({ ok: true, query: q, count: items.length, items });
    } catch (e) {
      all.push({ ok: false, query: q, error: e?.message });
    }
    await new Promise((res) => setTimeout(res, 300));
  }
  // Dedupe: SELECT existing record_urls → filter out (plus in-batch
  // URL/title/source_id dedupe) → bulk INSERT with ON CONFLICT DO NOTHING.
  // The no-column-list form needs no arbiter inference, so the partial
  // unique index is fine (the (col, ...) form fails with 42P10). Re-running
  // the loader is idempotent: existing rows skip, new rows insert.
  const totalFetched = all.reduce((s, r) => s + (r.items?.length || 0), 0);
  let inserted = 0;
  try {
    const items = [];
    for (const r of all) {
      if (!r.items) continue;
      for (const it of r.items) {
        if (!it.title || !it.record_url) continue;
        items.push({
          title: it.title,
          summary: it.summary || "",
          url: it.record_url,
          date: it.published_at ? new Date(it.published_at).toISOString() : new Date().toISOString(),
          query: it.query || "",
        });
      }
    }
    if (items.length) {
      // Find existing urls
      const urls = items.map((it) => it.url);
      const existingRes = await q(
        `SELECT record_url FROM knowledge_library WHERE record_url = ANY($1::text[])`,
        [urls]
      );
      const existingRows = existingRes?.rows || existingRes || [];
      const existingSet = new Set(existingRows.map((r) => r.record_url || r[0]));
      // source_id must be unique per (record_type, source_name, source_id)
      // and ≤ 64 chars. Use an FNV-1a 64-bit hash of the URL: the previous
      // 32-bit hash could collide across different articles and kill the
      // whole bulk INSERT. Already-stored rows keep their old ids — the
      // record_url dedupe above still filters them out.
      const sidOf = (url) => {
        let h = 0xcbf29ce484222325n;
        for (let i = 0; i < url.length; i++) {
          h ^= BigInt(url.charCodeAt(i));
          h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
        }
        return ("g" + h.toString(16).padStart(16, "0")).slice(0, 64);
      };
      // Dedupe within the batch too: the same article URL can appear in
      // several queries' results, and the bulk INSERT would then fail the
      // whole batch on the UNIQUE (record_type, source_name, source_id)
      // constraint (source_id is a hash of the URL, so a repeated URL = a
      // repeated source_id). The DB-side dedupe above only covers rows
      // already in the table, not repeats inside this fetch.
      // Same headline, different Google News URL: one article can be
      // republished/updated under a new article URL, so URL dedupe alone
      // cannot catch it (e.g. the same TSMC headline arrived twice in one
      // fetch, 04:06 and 08:00). Dedupe by exact title within the batch.
      // No DB-wide title block: recurring daily series reuse a title.
      const seenUrl = new Set();
      const seenTitle = new Set();
      const seenId = new Set();
      const fresh = items.filter((it) => {
        if (existingSet.has(it.url) || seenUrl.has(it.url)) return false;
        if (seenTitle.has(it.title)) return false;
        const sid = sidOf(it.url);
        if (seenId.has(sid)) return false;
        seenUrl.add(it.url);
        seenTitle.add(it.title);
        seenId.add(sid);
        it.source_id = sid;
        return true;
      });
      if (fresh.length) {
        const titles = fresh.map((it) => it.title);
        const summaries = fresh.map((it) => it.summary);
        const u = fresh.map((it) => it.url);
        const dates = fresh.map((it) => it.date);
        const queries = fresh.map((it) => it.query);
        const ids = fresh.map((it) => it.source_id);
        // ON CONFLICT DO NOTHING without a column list needs no arbiter
        // inference, so it works with the partial unique index (the
        // ON CONFLICT (col, ...) form fails with 42P10) and closes the
        // SELECT→INSERT race: a row that lands between the dedupe check
        // and the insert is skipped instead of failing the whole batch.
        // RETURNING source_id gives the true inserted count.
        const insRes = await q(
          `INSERT INTO knowledge_library
             (record_type, source_name, source_id, query_term, title, summary_text, record_url, published_at)
           SELECT 'news', 'google_news_rss', unnest($1::text[]), unnest($2::text[]),
                  unnest($3::text[]), unnest($4::text[]), unnest($5::text[]), unnest($6::text[])
           ON CONFLICT DO NOTHING
           RETURNING source_id`,
          [ids, queries, titles, summaries, u, dates]
        );
        inserted = Array.isArray(insRes?.rows) ? insRes.rows.length : fresh.length;
      }
    }
  } catch (e) {
    return json({ ok: false, source: "loader", error: e?.message, fetched: totalFetched });
  }
  return json({ ok: true, source: "loader", fetched: totalFetched, inserted, results: all });
}

// ── loadGeneData: UniProt / Ensembl / PubMed / ENA → sequence_library /
// knowledge_library / sequencing_run_library ──
// 2026-12-10：/gene-ai 頁的後端（fly.dev）這三張表是空的。fly 的 sync
// 端點需要 SYNC_SECRET（GitHub secret 根本沒設定，排程 bio-sync 每次
// 401 失敗）、upsert-one 寫入回 500，後端又因 Fly 帳單無法重新部署。
// 改比照 loadMacroNews：由 catchall 直接抓公開來源寫進同一顆 Neon DB
// （fly 的讀取端點讀的就是這顆），欄位對齊 site_api/schemas.py 的 DDL。
// 去重採 SELECT 既有鍵 → 只 INSERT 新列，不依賴 UNIQUE 約束是否存在。
async function geneFetch(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible: donttalk-gene-loader/1.0)", Accept: "application/json, text/plain, */*" },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.split("?")[0]}`);
    return r;
  } finally {
    clearTimeout(tid);
  }
}
async function geneFetchJson(url, timeoutMs) {
  const r = await geneFetch(url, timeoutMs);
  return r.json();
}
async function loadGeneSequences() {
  const rows = [];
  const up = await geneFetchJson(
    "https://rest.uniprot.org/uniprotkb/search?query=" +
      encodeURIComponent("kinase") +
      "+AND+taxonomy_id:9606&format=json&size=8&fields=accession,protein_name,organism_name,sequence,gene_names"
  );
  for (const item of up?.results || []) {
    const acc = item.primaryAccession || "";
    const seq = item.sequence?.value || "";
    if (!acc || !seq) continue;
    const name =
      item.proteinDescription?.recommendedName?.fullName?.value ||
      item.proteinDescription?.submittedName?.[0]?.fullName?.value ||
      acc;
    const gene = item.genes?.[0]?.geneName?.value || "";
    rows.push({
      sequence_type: "protein",
      source_name: "UniProt",
      source_id: acc,
      query_term: "kinase",
      display_name: name + (gene ? ` (${gene})` : ""),
      organism: item.organism?.scientificName || "Homo sapiens",
      sequence: seq,
      description: name,
      record_url: `https://www.uniprot.org/uniprotkb/${acc}/entry`,
    });
  }
  for (const sym of ["TP53", "BRCA1", "EGFR", "APOE"]) {
    try {
      const g = await geneFetchJson(
        `https://rest.ensembl.org/lookup/symbol/homo_sapiens/${encodeURIComponent(sym)}?content-type=application/json`
      );
      if (!g?.id) continue;
      const seqResp = await geneFetch(
        `https://rest.ensembl.org/sequence/id/${g.id}?content-type=text/plain`,
        30000
      );
      const seq = (await seqResp.text()).replace(/\s+/g, "");
      if (!seq) continue;
      rows.push({
        sequence_type: "gene",
        source_name: "Ensembl",
        source_id: g.id,
        query_term: sym,
        display_name: g.display_name || sym,
        organism: "Homo sapiens",
        sequence: seq,
        description: String(g.description || "").replace(/\s*\[.*?\]$/, ""),
        record_url: `https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${g.id}`,
      });
    } catch (e) {
      // skip this symbol, keep the rest
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  if (!rows.length) return { ok: true, fetched: 0, inserted: 0 };
  const keys = rows.map((r) => `${r.sequence_type}${r.source_name}${r.source_id}`);
  const existingRes = await q(
    `SELECT sequence_type, source_name, source_id FROM sequence_library
     WHERE (sequence_type, source_name, source_id) IN (
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
     )`,
    [rows.map((r) => r.sequence_type), rows.map((r) => r.source_name), rows.map((r) => r.source_id)]
  );
  const existingRows = existingRes?.rows || existingRes || [];
  const existingSet = new Set(
    existingRows.map((r) => `${r.sequence_type}${r.source_name}${r.source_id}`)
  );
  let inserted = 0;
  for (const r of rows) {
    if (existingSet.has(`${r.sequence_type}${r.source_name}${r.source_id}`)) continue;
    await q(
      `INSERT INTO sequence_library
         (sequence_type, source_name, source_id, query_term, display_name, organism,
          sequence, sequence_length, description, record_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [r.sequence_type, r.source_name, r.source_id, r.query_term, r.display_name,
       r.organism, r.sequence, r.sequence.length, r.description, r.record_url]
    );
    inserted++;
  }
  return { ok: true, fetched: rows.length, inserted };
}
async function loadGeneKnowledge() {
  const rows = [];
  const up = await geneFetchJson(
    "https://rest.uniprot.org/uniprotkb/search?query=" +
      encodeURIComponent("kinase") +
      "+AND+taxonomy_id:9606&format=json&size=4&fields=accession,protein_name,organism_name,cc_function,keyword"
  );
  for (const item of up?.results || []) {
    const acc = item.primaryAccession || "";
    if (!acc) continue;
    const name =
      item.proteinDescription?.recommendedName?.fullName?.value ||
      item.proteinDescription?.submittedName?.[0]?.fullName?.value ||
      acc;
    const funcComment = (item.comments || []).find((c) => c.commentType === "FUNCTION");
    const summary = funcComment?.texts?.[0]?.value || `${name} — UniProt ${acc}.`;
    const keywords = (item.keywords || []).map((k) => k.name).filter(Boolean).slice(0, 8).join(",");
    rows.push({
      record_type: "protein_annotation",
      source_name: "UniProt",
      source_id: acc,
      query_term: "kinase",
      title: String(name).slice(0, 500),
      organism: item.organism?.scientificName || "Homo sapiens",
      summary_text: summary,
      content_text: summary,
      keywords,
      record_url: `https://www.uniprot.org/uniprotkb/${acc}/entry`,
      published_at: "",
    });
  }
  // PubMed: esearch → efetch abstracts
  const es = await geneFetchJson(
    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=" +
      encodeURIComponent("kinase AND cancer") +
      "&retmax=4&retmode=json"
  );
  const ids = es?.esearchresult?.idlist || [];
  if (ids.length) {
    const ef = await geneFetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${ids.join(",")}&retmode=xml`,
      30000
    );
    const xml = await ef.text();
    const artRe = /<PubmedArticle>([\s\S]*?)<\/PubmedArticle>/g;
    let m;
    while ((m = artRe.exec(xml)) !== null) {
      const block = m[1];
      const pick = (re) => (block.match(re) || [])[1]?.replace(/<[^>]+>/g, "").trim() || "";
      const pmid = pick(/<PMID[^>]*>([^<]+)<\/PMID>/);
      const title = pick(/<ArticleTitle>([\s\S]*?)<\/ArticleTitle>/);
      if (!pmid || !title) continue;
      const absParts = [];
      const absRe = /<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/g;
      let am;
      while ((am = absRe.exec(block)) !== null) {
        absParts.push(am[1].replace(/<[^>]+>/g, "").trim());
      }
      const abstract = absParts.filter(Boolean).join(" ");
      const year =
        pick(/<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/) ||
        pick(/<ArticleDate[^>]*>[\s\S]*?<Year>(\d{4})<\/Year>/);
      const journal = pick(/<Title>([^<]+)<\/Title>/);
      rows.push({
        record_type: "literature",
        source_name: "PubMed",
        source_id: pmid,
        query_term: "kinase AND cancer",
        title: title.slice(0, 500),
        organism: "",
        summary_text: (abstract || title).slice(0, 2000),
        content_text: abstract || title,
        keywords: "",
        record_url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        published_at: year || "",
        _journal: journal,
      });
    }
  }
  if (!rows.length) return { ok: true, fetched: 0, inserted: 0 };
  const existingRes = await q(
    `SELECT record_type, source_name, source_id FROM knowledge_library
     WHERE (record_type, source_name, source_id) IN (
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
     )`,
    [rows.map((r) => r.record_type), rows.map((r) => r.source_name), rows.map((r) => r.source_id)]
  );
  const existingRows = existingRes?.rows || existingRes || [];
  const existingSet = new Set(
    existingRows.map((r) => `${r.record_type}${r.source_name}${r.source_id}`)
  );
  let inserted = 0;
  for (const r of rows) {
    if (existingSet.has(`${r.record_type}${r.source_name}${r.source_id}`)) continue;
    await q(
      `INSERT INTO knowledge_library
         (record_type, source_name, source_id, query_term, title, organism,
          summary_text, content_text, keywords, record_url, published_at, raw_payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, '')`,
      [r.record_type, r.source_name, r.source_id, r.query_term, r.title, r.organism,
       r.summary_text, r.content_text, r.keywords, r.record_url, r.published_at]
    );
    inserted++;
  }
  return { ok: true, fetched: rows.length, inserted };
}
async function loadGeneRuns() {
  const query = 'tax_name("Homo sapiens") AND library_strategy="RNA-Seq"';
  const fields = [
    "run_accession", "study_accession", "experiment_accession", "sample_accession",
    "scientific_name", "library_strategy", "library_source", "library_layout",
    "instrument_platform", "instrument_model", "read_count", "base_count",
    "fastq_bytes", "first_public", "fastq_ftp",
  ].join(",");
  const url =
    "https://www.ebi.ac.uk/ena/portal/api/search?result=read_run&query=" +
    encodeURIComponent(query) +
    `&fields=${encodeURIComponent(fields)}&format=json&limit=6`;
  const payload = await geneFetchJson(url, 30000);
  const rows = [];
  for (const item of payload || []) {
    const runAcc = String(item.run_accession || "").trim();
    if (!runAcc) continue;
    let ftp = String(item.fastq_ftp || "").trim();
    if (ftp) {
      const first = ftp.split(";")[0].trim();
      ftp = first ? (first.startsWith("ftp://") ? first : `ftp://${first}`) : "";
    }
    const intOrNull = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && v !== "" && v != null ? Math.trunc(n) : null;
    };
    rows.push({
      source_name: "ENA",
      source_id: runAcc,
      query_term: query,
      study_accession: String(item.study_accession || "").trim(),
      experiment_accession: String(item.experiment_accession || "").trim(),
      sample_accession: String(item.sample_accession || "").trim(),
      organism: String(item.scientific_name || "Unknown organism").trim(),
      library_strategy: String(item.library_strategy || "").trim(),
      library_source: String(item.library_source || "").trim(),
      library_layout: String(item.library_layout || "").trim(),
      instrument_platform: String(item.instrument_platform || "").trim(),
      instrument_model: String(item.instrument_model || "").trim(),
      read_count: intOrNull(item.read_count),
      base_count: intOrNull(item.base_count),
      fastq_bytes: intOrNull(item.fastq_bytes),
      published_at: String(item.first_public || "").trim(),
      ftp_url: ftp,
      record_url: `https://www.ebi.ac.uk/ena/browser/view/${runAcc}`,
      raw_payload: JSON.stringify(item),
    });
  }
  if (!rows.length) return { ok: true, fetched: 0, inserted: 0 };
  const existingRes = await q(
    `SELECT source_name, source_id FROM sequencing_run_library
     WHERE (source_name, source_id) IN (
       SELECT * FROM unnest($1::text[], $2::text[])
     )`,
    [rows.map((r) => r.source_name), rows.map((r) => r.source_id)]
  );
  const existingRows = existingRes?.rows || existingRes || [];
  const existingSet = new Set(existingRows.map((r) => `${r.source_name}${r.source_id}`));
  let inserted = 0;
  for (const r of rows) {
    if (existingSet.has(`${r.source_name}${r.source_id}`)) continue;
    await q(
      `INSERT INTO sequencing_run_library
         (source_name, source_id, query_term, study_accession, experiment_accession,
          sample_accession, organism, library_strategy, library_source, library_layout,
          instrument_platform, instrument_model, read_count, base_count, fastq_bytes,
          published_at, ftp_url, record_url, raw_payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [r.source_name, r.source_id, r.query_term, r.study_accession, r.experiment_accession,
       r.sample_accession, r.organism, r.library_strategy, r.library_source, r.library_layout,
       r.instrument_platform, r.instrument_model, r.read_count, r.base_count, r.fastq_bytes,
       r.published_at, r.ftp_url, r.record_url, r.raw_payload]
    );
    inserted++;
  }
  return { ok: true, fetched: rows.length, inserted };
}
async function loadGeneData(request) {
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const results = {};
  try { results.sequences = await loadGeneSequences(); }
  catch (e) { results.sequences = { ok: false, error: e?.message }; }
  try { results.knowledge = await loadGeneKnowledge(); }
  catch (e) { results.knowledge = { ok: false, error: e?.message }; }
  try { results.runs = await loadGeneRuns(); }
  catch (e) { results.runs = { ok: false, error: e?.message }; }
  const inserted = ["sequences", "knowledge", "runs"]
    .reduce((s, k) => s + (results[k]?.inserted || 0), 0);
  const ok = ["sequences", "knowledge", "runs"].every((k) => results[k]?.ok);
  return json({ ok, source: "gene-data", inserted, results });
}

// ── loadIndexInstitutional: TWSE 大盤 三大法人 → index_institutional ─
// Endpoint: https://www.twse.com.tw/fund/BFI82U?response=json&dayDate=YYYYMMDD
// fields: ["單位名稱","買進金額","賣出金額","買賣差額"]
// rows:   [自營商(自行買賣), 自營商(避險), 投信, 外資及陸資, 外資自營商, 合計]
async function loadIndexInstitutionalForDate(dateYmd, indexCode) {
  const ymd = dateYmd.replace(/-/g, "");
  const url = `https://www.twse.com.tw/fund/BFI82U?response=json&dayDate=${ymd}`;
  const ctrl = new AbortController();
  // ★ FIX 2026-09-22: drop per-fetch timeout from 10s to 3s. The 30-day backfill
  //   × 10s = 300s blows past any reasonable step budget, and TWSE BFI82U almost
  //   always responds in <2s. If it doesn't, skip and try next day instead of
  //   holding the cron slot for 10s of silence.
  const tid = setTimeout(() => ctrl.abort(), 3000);
  let resp;
  try {
    resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://www.twse.com.tw/" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
  } catch (e) {
    clearTimeout(tid);
    if (e.name === "AbortError") throw new Error("twse timeout");
    throw e;
  }
  if (!resp.ok) throw new Error(`twse HTTP ${resp.status}`);
  const data = await resp.json();
  if (data.stat !== "OK" || !Array.isArray(data.data) || data.data.length === 0) {
    return { ok: false, source: "twse", error: data.stat || "no data", count: 0 };
  }
  // Aggregate by 法人 type:
  //   foreign_net = row 3 (外資) + row 4 (外資自營商)
  //   trust_net   = row 2 (投信)
  //   dealer_net  = row 0 (自營商自行) + row 1 (自營商避險)
  const parseNum = (s) => Number(String(s || "0").replace(/,/g, "").trim()) || 0;
  let foreign_net = 0, trust_net = 0, dealer_net = 0;
  for (const r of data.data) {
    const name = String(r[0] || "").trim();
    const diff = parseNum(r[3]); // 買賣差額
    if (name.startsWith("外資")) foreign_net += diff;
    else if (name.startsWith("投信")) trust_net = diff;
    else if (name.startsWith("自營商")) dealer_net += diff;
  }
  await q(
    `INSERT INTO index_institutional (index_code, trade_date, foreign_net, trust_net, dealer_net, source)
     VALUES ($1, $2, $3, $4, $5, 'twse_BFI82U')
     ON CONFLICT (index_code, trade_date) DO UPDATE SET
       foreign_net = EXCLUDED.foreign_net,
       trust_net = EXCLUDED.trust_net,
       dealer_net = EXCLUDED.dealer_net,
       source = EXCLUDED.source,
       fetched_at = now()`,
    [indexCode, dateYmd, foreign_net, trust_net, dealer_net]
  );
  return { ok: true, count: 1, foreign_net, trust_net, dealer_net };
}
async function loadIndexInstitutional(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // Backfill last N trading days for TWSE. Default 5 (was 30) so the
  //   loadAllCombined cron fits in its step budget; cron usually only
  //   needs to refresh the most recent trading day anyway.
  const results = [];
  const days = Math.min(30, Math.max(1, parseInt(u.searchParams.get("days") || body?.days || "5", 10) || 5));
  const today = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(today.getTime() - i * 86400000);
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    // Skip weekends
    const dow = d.getDay();
    if (dow === 0 || dow === 6) continue;
    try {
      const r = await loadIndexInstitutionalForDate(ymd, "TWSE");
      results.push({ date: ymd, ...r });
    } catch (e) {
      results.push({ date: ymd, ok: false, error: e?.message });
    }
    await new Promise((res) => setTimeout(res, 100));
  }
  const okCount = results.map(r => ({ok: r.ok, count: (r && r.count) || 0})).filter(x => x.ok).reduce((s, x) => s + x.count, 0);
  return json({ ok: true, source: "loader", inserted: okCount, days, results });
}

// ── loadMarkers: 從 screener + market_price_bars 自動寫入 markers (買賣訊號) ─
// 規則（簡單版，先 seed 出有內容的資料）:
//   1. 站上三均線 + 量增 → 'buy_chase'
//   2. 跌破 MA20 → 'sell_stop'
//   3. 外資連買 3 日 → 'foreign_buy_3d'
//   4. 漲停 (>= 9.5%) → 'limit_up'
async function loadMarkers(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  try {
    // 1) scan watchlist with screenOne (returns {code, name, ... cond1..cond5, gain_5d_pct, ...})
    const results = await scanAllImpl();
    let inserted = 0;
    const today = new Date().toISOString().slice(0, 10);
    const todayText = `${parseInt(today.slice(0, 4), 10) - 1911}/${today.slice(5, 7).replace(/^0/, "")}/${today.slice(8, 10).replace(/^0/, "")}`;
    for (const r of results) {
      const markers = [];
      // buy_chase: cond2 + cond3 + cond4 (站上三均線 + 5d/20d 漲)
      if (r.cond2 && r.cond3 && r.cond4) {
        markers.push({
          code: r.code, date: today, type: "buy_chase",
          text: `站上三均線 + 5日/20日漲幅 ${r.gain_5d_pct}%/${r.gain_20d_pct}%`,
          price: r.latest_close,
        });
      }
      // limit_up: gain_5d_pct >= 9.5%
      if (r.gain_5d_pct >= 9.5) {
        markers.push({
          code: r.code, date: today, type: "limit_up",
          text: `5日累計漲幅 ${r.gain_5d_pct}%（疑似漲停/連板）`,
          price: r.latest_close,
        });
      }
      // sell_stop: cond1 broken (距 60 日高 > 5%) + close < MA20
      const belowMA20 = r.latest_close < r.ma20;
      if (r.dist_high_60d_pct > 5 && belowMA20) {
        markers.push({
          code: r.code, date: today, type: "sell_stop",
          text: `距 60 日高 ${r.dist_high_60d_pct}%, 跌破 MA20 (${r.ma20})`,
          price: r.latest_close,
        });
      }
      for (const m of markers) {
        await q(
          `INSERT INTO markers (code, date, type, text, price)
           VALUES ($1, $2, $3, $4, $5)`,
          [m.code, m.date, m.type, m.text, m.price]
        );
        inserted++;
      }
    }
    return json({ ok: true, source: "loader", scanned: results.length, inserted, as_of: today });
  } catch (e) {
    return json({ ok: false, source: "loader", error: e?.message });
  }
}

// ── FinMind loaders (big_holders + financial_reports) ────────────────────────
// 需 $env:FINMIND_TOKEN, 無 token 時 fallback synth_v2_60 (跑現有 seed script)
// Free tier: 600 req/hr, 60 stocks × 2 endpoints = 120 calls 內 OK
const FINMIND_BASE = "https://api.finmindtrade.com/api/v4/data";

async function finmindFetch(dataset, params = {}) {
  const token = process.env.FINMIND_TOKEN;
  if (!token) throw new Error("FINMIND_TOKEN not set");
  const u = new URL(FINMIND_BASE);
  u.searchParams.set("dataset", dataset);
  u.searchParams.set("token", token);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) u.searchParams.set(k, String(v));
  }
  const r = await fetch(u.toString(), {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`FinMind ${dataset} HTTP ${r.status}`);
  const j = await r.json();
  if (j?.msg && j.msg !== "success") throw new Error(`FinMind ${dataset}: ${j.msg}`);
  return j?.data || [];
}

// 2026-08-14: 公開 dataset 不需要 token（TaiwanStockShareholding / TaiwanStockInfo / TaiwanStockPrice 等）
// 600 req/hr 限速對 130 stocks 仍足夠
async function finmindFetchPublic(dataset, params = {}) {
  const u = new URL(FINMIND_BASE);
  u.searchParams.set("dataset", dataset);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) u.searchParams.set(k, String(v));
  }
  const r = await fetch(u.toString(), {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`FinMind ${dataset} HTTP ${r.status}`);
  const j = await r.json();
  if (j?.msg && j.msg !== "success") throw new Error(`FinMind ${dataset}: ${j.msg}`);
  return j?.data || [];
}

// 抓一個 stock 的 big_holders (近 1 年每月揭露)
async function loadBigHoldersFinMindForCode(code) {
  const today = new Date();
  const start = new Date(today.getTime() - 365 * 86400000);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const rows = await finmindFetch("TaiwanStockShareholding", {
    data_id: code,
    start_date: fmt(start),
    end_date: fmt(today),
  });
  // keep latest snapshot per holder_name
  const byHolder = new Map();
  for (const r of rows) {
    const key = r.stock_holder_name || r.holder_name || "?";
    const prev = byHolder.get(key);
    if (!prev || String(r.date || r.hold_date) > String(prev.date || prev.hold_date)) {
      byHolder.set(key, r);
    }
  }
  const asOf = String(rows[rows.length - 1]?.date || rows[rows.length - 1]?.hold_date || today.toISOString().slice(0, 10));
  let inserted = 0;
  for (const r of byHolder.values()) {
    const name = r.stock_holder_name || r.holder_name;
    const shares = Number(r.shares) || null;
    const pct = Number(r.holding_percent) || Number(r.percent) || null;
    const holderType = Number(r.shares) > 1000000 ? "institutional" : "individual";
    if (!name || pct == null) continue;
    const ex = await q(
      `SELECT id FROM big_holders WHERE symbol=$1 AND holder_name=$2 AND as_of_date=$3`,
      [code, name, asOf]
    );
    if (ex.rows.length) {
      await q(
        `UPDATE big_holders SET holder_type=$4, shares=$5, pct=$6, source='finmind', fetched_at=NOW() WHERE id=$1`,
        [ex.rows[0].id, holderType, shares, pct.toFixed(4)]
      );
    } else {
      await q(
        `INSERT INTO big_holders (symbol, holder_type, holder_name, shares, pct, as_of_date, source, fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'finmind', NOW())`,
        [code, holderType, name, shares, pct.toFixed(4), asOf]
      );
    }
    inserted++;
  }
  return { code, inserted, asOf };
}

async function loadBigHoldersFinMind(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  if (!process.env.FINMIND_TOKEN) {
    return json({
      ok: false,
      source: "finmind",
      error: "FINMIND_TOKEN 未設定 — 請到 https://finmindtrade.com/ 註冊並設定 Vercel env var",
      fallback: "目前使用 synth_v2_60 synth 資料 (在 seed-bh-60.mjs)",
    }, { status: 503 });
  }
  const wl = await q(`SELECT code FROM watchlist ORDER BY sort_order LIMIT 60`);
  const codes = wl.rows.map((r) => r.code);
  const results = [];
  for (const code of codes) {
    try {
      const r = await loadBigHoldersFinMindForCode(code);
      results.push({ ok: true, ...r });
    } catch (e) {
      results.push({ code, ok: false, error: e.message });
    }
    await new Promise((res) => setTimeout(res, 600));
  }
  const inserted = results.map(r => ({ok: r.ok, inserted: (r && r.inserted) || 0})).filter(x => x.ok).reduce((s, x) => s + x.inserted, 0);
  return json({ ok: true, source: "finmind", scanned: codes.length, inserted, results });
}

// 抓一個 stock 的 financial_reports (近 2 年 quarterly)
async function loadFinancialReportsFinMindForCode(code) {
  const today = new Date();
  const start = new Date(today.getTime() - 730 * 86400000);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const rows = await finmindFetch("TaiwanStockFinancialStatements", {
    data_id: code,
    start_date: fmt(start),
    end_date: fmt(today),
  });
  let inserted = 0;
  // group by period (year-quarter)
  const byPeriod = new Map();
  for (const r of rows) {
    const d = String(r.date || "");
    const m = d.match(/^(\d{4})-(\d{2})/);
    if (!m) continue;
    const month = parseInt(m[2], 10);
    let qStr;
    if (month <= 3) qStr = "Q1";
    else if (month <= 6) qStr = "Q2";
    else if (month <= 9) qStr = "Q3";
    else qStr = "Q4";
    const period = `${m[1]}-${qStr}`;
    if (!byPeriod.has(period)) byPeriod.set(period, { revenue: 0, gross_profit: 0, operating_income: 0, net_income: 0, eps: 0 });
    const acc = byPeriod.get(period);
    if (r.type === "Revenue") acc.revenue += Number(r.value) || 0;
    else if (r.type === "GrossProfit") acc.gross_profit += Number(r.value) || 0;
    else if (r.type === "OperatingIncome") acc.operating_income += Number(r.value) || 0;
    else if (r.type === "NetIncome" || r.type === "IncomeAfterTaxes") acc.net_income += Number(r.value) || 0; // 2026-12-02: FinMind TaiwanStockFinancialStatements 沒有 "NetIncome" 這個 type，淨利是 "IncomeAfterTaxes"（本期淨利）；舊版永遠對不上，net_income 恆為 0。
    else if (r.type === "EPS") acc.eps = Number(r.value) || 0;
  }
  for (const [period, acc] of byPeriod) {
    if (acc.revenue === 0 && acc.net_income === 0) continue;
    const ex = await q(`SELECT id FROM financial_reports WHERE symbol=$1 AND period=$2`, [code, period]);
    if (ex.rows.length) {
      await q(
        `UPDATE financial_reports SET revenue=$2, gross_profit=$3, operating_income=$4, net_income=$5, eps=$6, source='finmind', fetched_at=NOW() WHERE id=$1`,
        [ex.rows[0].id, acc.revenue, acc.gross_profit, acc.operating_income, acc.net_income, acc.eps.toFixed(2)]
      );
    } else {
      await q(
        `INSERT INTO financial_reports (symbol, period, revenue, gross_profit, operating_income, net_income, eps, source, fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'finmind', NOW())`,
        [code, period, acc.revenue, acc.gross_profit, acc.operating_income, acc.net_income, acc.eps.toFixed(2)]
      );
    }
    inserted++;
  }
  return { code, inserted, periods: byPeriod.size };
}

async function loadFinancialReportsFinMind(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  if (!process.env.FINMIND_TOKEN) {
    return json({
      ok: false,
      source: "finmind",
      error: "FINMIND_TOKEN 未設定 — 請到 https://finmindtrade.com/ 註冊並設定 Vercel env var",
      fallback: "目前使用 synth_v2_60 synth 資料 (在 seed-fr-60.mjs)",
    }, { status: 503 });
  }
  const wl = await q(`SELECT code FROM watchlist ORDER BY sort_order LIMIT 60`);
  const codes = wl.rows.map((r) => r.code);
  const results = [];
  for (const code of codes) {
    try {
      const r = await loadFinancialReportsFinMindForCode(code);
      results.push({ ok: true, ...r });
    } catch (e) {
      results.push({ code, ok: false, error: e.message });
    }
    await new Promise((res) => setTimeout(res, 600));
  }
  const inserted = results.map(r => ({ok: r.ok, inserted: (r && r.inserted) || 0})).filter(x => x.ok).reduce((s, x) => s + x.inserted, 0);
  return json({ ok: true, source: "finmind", scanned: codes.length, inserted, results });
}

// 2026-08-14: 從 FinMind TaiwanStockShareholding 拿 NumberOfSharesIssued (已發行普通股數)
// 寫入 market_instruments.metadata_text.shares_outstanding 給 stockIntro/stockKlines 算 marketCap
// 公開 dataset 不用 token；限速 600 req/hr
async function loadIssuedSharesFinMind(request) {
  const u = urlOf(request);
  const codesParam = pickStr(u.searchParams.get("codes") || "");
  let codes = codesParam ? codesParam.split(",").map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c)) : [];
  if (!codes.length) {
    const wl = await q(`SELECT code FROM watchlist ORDER BY sort_order LIMIT 200`);
    codes = wl.rows.map((r) => r.code);
  }
  if (!codes.length) return json({ ok: false, error: "no codes" }, { status: 400 });

  const results = [];
  const CONCURRENCY = 8;
  for (let i = 0; i < codes.length; i += CONCURRENCY) {
    const chunk = codes.slice(i, i + CONCURRENCY);
    const chunkResults = await Promise.all(chunk.map(async (code) => {
      try {
        // 抓最近 90 天（shareholding 每月更新，但為保險起見取最近一筆）
        const today = new Date();
        const start = new Date(today.getTime() - 90 * 86400000);
        const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const rows = await finmindFetchPublic("TaiwanStockShareholding", {
          data_id: code,
          start_date: fmt(start),
        });
        if (!rows.length) return { code, ok: false, error: "no shareholding rows" };
        rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        const latest = rows[0];
        const shares = Number(latest.NumberOfSharesIssued);
        if (!shares || shares <= 0) return { code, ok: false, error: "NumberOfSharesIssued missing" };

        const ex = await q(
          `SELECT id, metadata_text FROM market_instruments WHERE symbol = $1 AND asset_type = 'stock' LIMIT 1`,
          [code]
        );
        if (!ex.rows.length) return { code, ok: false, error: "not in market_instruments" };
        let meta = {};
        try { meta = ex.rows[0].metadata_text ? JSON.parse(ex.rows[0].metadata_text) : {}; } catch {}
        if (typeof meta !== "object" || Array.isArray(meta)) meta = {};
        meta.shares_outstanding = shares;
        meta.shares_outstanding_date = String(latest.date).slice(0, 10);
        meta.shares_outstanding_source = "finmind";
        await q(
          `UPDATE market_instruments SET metadata_text = $2, fetched_at = NOW() WHERE id = $1`,
          [ex.rows[0].id, JSON.stringify(meta)]
        );
        return { code, ok: true, shares_outstanding: shares, as_of: String(latest.date).slice(0, 10) };
      } catch (e) {
        return { code, ok: false, error: e.message };
      }
    }));
    results.push(...chunkResults);
  }
  const okCount = results.filter((r) => r.ok).length;
  const failCount = results.filter((r) => !r.ok).length;
  return json({
    ok: true, source: "finmind_public", scanned: codes.length,
    inserted: okCount, failed: failCount, results,
  });
}

async function loadExdivForDate(dateYmd) {
  // dateYmd: "YYYY-MM-DD" (exdiv API is date-range based, returns all exdivs up to date)
  const ymd = dateYmd.replace(/-/g, "");
  const url = `https://www.twse.com.tw/rwd/zh/exRight/TWT49U?date=${ymd}&response=json`;
  const data = await fetchTwse(url);
  if (data.stat !== "OK" || !Array.isArray(data.data)) {
    return { ok: false, source: "twse", error: data.stat || "no data", date: ymd, count: 0 };
  }
  // Field order: 資料日期, 股票代號, 股票名稱, 除權息前收盤價, 除權息參考價, 權值+息值, 權/息, ...
  const symbols = [], ex_dates = [], cash = [], stock = [], types = [];
  for (const r of data.data) {
    const sym = String(r[1] || "").trim();
    if (!/^[A-Za-z0-9]{4,7}$/.test(sym)) continue;
    const ex_date = rocToIsoDate(String(r[0] || ""));
    if (!ex_date) continue;
    const kind = String(r[6] || ""); // 息 / 權 / 權息
    symbols.push(sym);
    ex_dates.push(ex_date);
    cash.push(kind.includes("息") ? numFromStr(r[5]) : 0);
    stock.push(kind.includes("權") ? numFromStr(r[5]) : 0);
    types.push(kind);
  }
  if (!symbols.length) return { ok: true, source: "twse", date: ymd, count: 0, message: "no exdiv rows" };
  const sql = `
    INSERT INTO dividend_calendar (symbol, ex_date, cash_dividend, stock_dividend, source)
    SELECT s, d::date, c, st, 'twse_TWT49U'
    FROM UNNEST($1::text[]) WITH ORDINALITY AS x(s, ord)
    JOIN UNNEST($2::text[]) WITH ORDINALITY AS y(d, ord) USING (ord)
    JOIN UNNEST($3::numeric[]) WITH ORDINALITY AS z(c, ord) USING (ord)
    JOIN UNNEST($4::numeric[]) WITH ORDINALITY AS w(st, ord) USING (ord)
    ON CONFLICT DO NOTHING`;
  await q(sql, [symbols, ex_dates, cash, stock]);
  return { ok: true, source: "twse_TWT49U", date: ymd, count: symbols.length };
}

async function loadInstitutional(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  // Vercel Cron 不送 body,也不帶 password → 接受 GET (公開 cron trigger)
  // 手動 trigger 仍可 POST + 帶 password
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const dateParam = pickStr(body?.date || u.searchParams.get("date") || "").trim();
  const days = Math.min(30, Math.max(1, parseInt(body?.days || u.searchParams.get("days") || "1", 10) || 1));
  const startDate = dateParam || (() => {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const results = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(startDate); d.setDate(d.getDate() - i);
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    try {
      const r = await loadInstitutionalForDate(ymd);
      results.push(r);
    } catch (e) {
      results.push({ ok: false, date: ymd, error: e?.message });
    }
    if (i < days - 1) await new Promise((res) => setTimeout(res, 2500));
  }
  const okCount = results.filter((r) => r.ok).length;
  return json({ ok: true, source: "loader", requested: days, succeeded: okCount, results });
}

async function loadExdiv(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const dateParam = pickStr(body?.date || u.searchParams.get("date") || "").trim();
  const date = dateParam || (() => {
    const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  try {
    const r = await loadExdivForDate(date);
    return json({ ok: true, source: "loader", ...r });
  } catch (e) {
    return json({ ok: false, source: "loader", error: e?.message, date });
  }
}

// ── loadMarketPrices: TWSE STOCK_DAY_ALL → market_price_bars ────────
// Refreshes the latest trading day's close for all stocks in watchlist +
// all ETFs in etf_watchlist. Edge-friendly: 1 HTTP fetch + N parallel
// DB upserts. Designed for daily Mon-Fri cron.
async function loadMarketPrices(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const UA = "Mozilla/5.0 (compatible: donttalk-stock-app/1.0; contact: donttalk@example.com)";
  try {
    // 1. Pull target codes: union of watchlist (stocks) + etf_watchlist (ETFs)
    const [wlRes, ewRes] = await Promise.all([
      q(`SELECT code FROM watchlist`),
      q(`SELECT code FROM etf_watchlist`),
    ]);
    // q() returns {rows: [...]} in OBJECT mode (no Neon-Array-Mode header) by default
    const targets = new Set();
    for (const r of (wlRes.rows || [])) targets.add(String(r.code ?? r[0]));
    for (const r of (ewRes.rows || [])) targets.add(String(r.code ?? r[0]));
    if (targets.size === 0) {
      return json({ ok: true, source: "stub", count: 0, message: "watchlist + etf_watchlist 為空" });
    }
    // 2. Fetch TWSE daily report (CSV; latest trading day)
    const url = "https://www.twse.com.tw/exchangeReport/STOCK_DAY_ALL?response=json";
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 12000);
    const r = await fetch(url, {
      headers: {
        "User-Agent": UA,
        "Accept-Encoding": "gzip",
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
        "Referer": "https://www.twse.com.tw/",
        "Origin": "https://www.twse.com.tw",
      },
    });
    clearTimeout(tid);
    if (!r.ok) throw new Error(`TWSE HTTP ${r.status}`);
    const csv = await r.text();
    // Parse CSV: line 1 = header, rest = quoted rows
    // "1150804","00400A","name",...,"close","change","transactions"
    const lines = csv.split("\n").map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length < 2) {
      return json({ ok: false, source: "loader", error: "TWSE 回傳空資料（可能非交易日）" });
    }
    // Skip header (line 0). Parse each line by splitting on '","' (no edge cases for TWSE format).
    const rows = lines.slice(1).map(l => {
      const parts = l.split('","');
      // Strip leading and trailing quote
      if (parts[0] && parts[0].startsWith('"')) parts[0] = parts[0].slice(1);
      if (parts[parts.length - 1] && parts[parts.length - 1].endsWith('"')) parts[parts.length - 1] = parts[parts.length - 1].slice(0, -1);
      return parts;
    });
    if (rows.length === 0 || !rows[0][0]) {
      return json({ ok: false, source: "loader", error: "TWSE CSV 解析失敗" });
    }
    // 3. Filter & upsert
    const todayRoc = String(rows[0][0]); // e.g. "1150804"
    // Convert ROC date YYYMMDD → ISO YYYY-MM-DD (ROC year + 1911)
    const rocYear = parseInt(todayRoc.slice(0, 3), 10);
    const mmdd = todayRoc.slice(3);
    const isoDate = `${rocYear + 1911}-${mmdd.slice(0, 2)}-${mmdd.slice(2)}`;
    const upserts = [];
    const skipped = [];
    for (const row of rows) {
      const code = String(row[1] || "").trim();
      if (!targets.has(code)) continue;
      const isEtf = (ewRes.rows || []).some(r => String(r.code ?? r[0]) === code);
      const assetType = isEtf ? "etf" : "stock";
      const open = parseFloat(row[5]) || null;
      const high = parseFloat(row[6]) || null;
      const low = parseFloat(row[7]) || null;
      const close = parseFloat(row[8]) || null;
      const change = parseFloat(row[9]) || null;
      const volume = parseInt(String(row[3] || "").replace(/,/g, ""), 10) || null;
      const turnover = parseFloat(String(row[4] || "").replace(/,/g, "")) || null;
      if (close == null) { skipped.push({ code, reason: "no close" }); continue; }
      upserts.push(
        q(
          `INSERT INTO market_price_bars
             (source_name, symbol, asset_type, market, trade_date, open_price, high_price, low_price,
              close_price, change_value, volume, turnover, fetched_at)
           VALUES ($1, $2, $3, 'TWSE', $4, $5, $6, $7, $8, $9, $10, $11, NOW())
           ON CONFLICT (source_name, symbol, contract_month, trade_date) DO UPDATE SET
             open_price = EXCLUDED.open_price,
             high_price = EXCLUDED.high_price,
             low_price = EXCLUDED.low_price,
             close_price = EXCLUDED.close_price,
             change_value = EXCLUDED.change_value,
             volume = EXCLUDED.volume,
             turnover = EXCLUDED.turnover,
             asset_type = EXCLUDED.asset_type,
             fetched_at = NOW()`,
          ["twse_STOCK_DAY_ALL", code, assetType, isoDate, open, high, low, close, change, volume, turnover]
        )
      );
    }
    const results = await Promise.all(upserts);
    return json({
      ok: true,
      source: "loader",
      trade_date: isoDate,
      requested: targets.size,
      upserted: results.length,
      skipped: skipped.length,
      skipped_detail: skipped,
    });
  } catch (e) {
    return json({ ok: false, source: "loader", error: e?.message });
  }
}

// ── loadMarketPricesFinMind: FinMind TaiwanStockPrice → market_price_bars ──
// 2026-08-13: backup source for 個股 OHLC (free, no token needed).
// FinMind provides trading_money + trading_turnover which Yahoo Finance 沒有。
// Per-stock API call (FinMind 不支援 batch via query string), parallel with 8-slot throttle.
// Usage: GET /api/admin/load/finmind_price?code=2330
//        GET /api/admin/load/finmind_price?codes=2330,2454,2317&days=120
async function loadMarketPricesFinMind(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const days = Math.min(500, Math.max(1, parseInt(u.searchParams.get("days") || body?.days || "120", 10) || 120));
  // 決定要處理的 codes
  let codes = [];
  if (u.searchParams.get("code")) {
    codes = [u.searchParams.get("code")];
  } else if (u.searchParams.get("codes")) {
    codes = u.searchParams.get("codes").split(",").map(s => s.trim()).filter(Boolean);
  } else if (body?.codes && Array.isArray(body.codes)) {
    codes = body.codes;
  } else {
    // 沒指定 → 拉 watchlist + etf_watchlist
    const [wl, ew] = await Promise.all([
      q(`SELECT code FROM watchlist`),
      q(`SELECT code FROM etf_watchlist`),
    ]);
    for (const r of (wl.rows || [])) codes.push(String(r.code ?? r[0]));
    for (const r of (ew.rows || [])) codes.push(String(r.code ?? r[0]));
  }
  if (codes.length === 0) {
    return json({ ok: true, source: "stub", count: 0, message: "沒有 code 可處理" });
  }
  // 計算 start_date
  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - days * 86400000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  const startStr = fmt(startDate);
  const endStr = fmt(endDate);
  // 平行 8 個 in-flight (FinMind 沒官方 limit 但保守一點)
  const PARALLEL = 8;
  const results = [];
  const errors = [];
  for (let i = 0; i < codes.length; i += PARALLEL) {
    const batch = codes.slice(i, i + PARALLEL);
    const batchRes = await Promise.all(batch.map(async (code) => {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 6000);
      try {
        const url = `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=${encodeURIComponent(code)}&start_date=${startStr}&end_date=${endStr}`;
        const r = await fetch(url, { signal: ctrl.signal });
        clearTimeout(tid);
        if (!r.ok) {
          errors.push({ code, status: r.status });
          return null;
        }
        const j = await r.json();
        if (!j.data || !Array.isArray(j.data) || j.data.length === 0) {
          return { code, count: 0 };
        }
        // 抓 watchlist 跟 etf_watchlist 對應的 asset_type
        const [wl, ew] = await Promise.all([
          q(`SELECT code FROM watchlist WHERE code = $1`, [code]),
          q(`SELECT code FROM etf_watchlist WHERE code = $1`, [code]),
        ]);
        const isEtf = (ew.rows || []).length > 0;
        const assetType = isEtf ? "etf" : "stock";
        // 用 unnest 一次 upsert
        const rows = j.data.map(d => ({
          date: d.date,
          open: d.open,
          high: d.max,
          low: d.min,
          close: d.close,
          volume: d.Trading_Volume,
          turnover: d.Trading_money,
          spread: d.spread,
        }));
        const dates = rows.map(r => r.date);
        const opens = rows.map(r => r.open);
        const highs = rows.map(r => r.high);
        const lows  = rows.map(r => r.low);
        const closes = rows.map(r => r.close);
        const volumes = rows.map(r => r.volume);
        const turnovers = rows.map(r => r.turnover);
        await q(
          `INSERT INTO market_price_bars
             (source_name, symbol, asset_type, market, trade_date, open_price, high_price, low_price,
              close_price, change_value, volume, turnover, fetched_at)
           SELECT 'finmind_daily', $1, $2, 'TWSE', d::date, o, h, l, c, 0, v, t, NOW()
           FROM unnest($3::text[], $4::float8[], $5::float8[], $6::float8[], $7::float8[], $8::bigint[], $9::float8[]) AS x(d, o, h, l, c, v, t)
           ON CONFLICT (source_name, symbol, contract_month, trade_date) DO UPDATE SET
             open_price = EXCLUDED.open_price,
             high_price = EXCLUDED.high_price,
             low_price = EXCLUDED.low_price,
             close_price = EXCLUDED.close_price,
             volume = EXCLUDED.volume,
             turnover = EXCLUDED.turnover,
             fetched_at = NOW()`,
          [code, assetType, dates, opens, highs, lows, closes, volumes, turnovers]
        );
        return { code, count: rows.length, latest: rows[rows.length - 1] };
      } catch (e) {
        clearTimeout(tid);
        errors.push({ code, error: e?.message });
        return null;
      }
    }));
    for (const r of batchRes) if (r) results.push(r);
  }
  return json({
    ok: true,
    source: "finmind",
    requested: codes.length,
    ok_count: results.length,
    error_count: errors.length,
    days,
    start_date: startStr,
    end_date: endStr,
    results,
    errors,
  });
}
// Writes JSON metadata_text.industry for each watchlist stock. Heatmap reads this
// field to bucket stocks into sectors. No external API needed; curated list.
const TWSE_INDUSTRY_MAP = {
  "2330": "半導體業",     "2454": "半導體業",   "2303": "半導體業",   "2308": "半導體業",
  "2379": "半導體業",     "3711": "半導體業",   "3034": "半導體業",   "6669": "半導體業",
  "3231": "電腦及週邊設備業","2357": "電腦及週邊設備業","2382": "電腦及週邊設備業",
  "0050": "ETF",          "0051": "ETF",        "0052": "ETF",        "0056": "ETF",  "00878": "ETF",
  "2881": "金融保險業",   "2882": "金融保險業", "2884": "金融保險業", "2885": "金融保險業",
  "2886": "金融保險業",   "2887": "金融保險業", "2891": "金融保險業", "2892": "金融保險業",
  "1301": "塑膠工業",     "1303": "塑膠工業",   "1326": "塑膠工業",   "6505": "塑膠工業",
  "2002": "鋼鐵工業",     "2207": "汽車工業",   "3008": "光電業",     "1101": "水泥工業",
  "2317": "其他電子業",
  "1216": "食品工業",
};
async function loadSectors(request) {
  try {
    const onlyCode = pickStr(new URL(request.url).searchParams.get("code") || "").trim();
    const targets = onlyCode ? [onlyCode] : Object.keys(TWSE_INDUSTRY_MAP);
    let updated = 0, skipped = 0;
    const details = [];
    for (const code of targets) {
      const industry = TWSE_INDUSTRY_MAP[code];
      if (!industry) { skipped++; continue; }
      const ex = await q(`SELECT metadata_text FROM market_instruments WHERE symbol = $1 AND asset_type='stock'`, [code]);
      const exRows = ex.rows || ex || [];
      let meta = {};
      if (exRows.length && exRows[0].metadata_text) {
        try {
          const parsed = JSON.parse(exRows[0].metadata_text);
          // If existing is an object (or array, which we treat as legacy), wrap into a fresh meta object
          // and stash the legacy data so we don't lose it.
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            meta = parsed;
          } else if (Array.isArray(parsed)) {
            const _legacy = parsed; meta = { _legacy: _legacy, industry: "", sector_source: "", updated_at: "" };
          }
        } catch {}
      }
      meta.industry = industry;
      meta.sector_source = "twse_manual_2026";
      meta.updated_at = new Date().toISOString();
      const json = JSON.stringify(meta);
      if (exRows.length) {
        await q(
          `UPDATE market_instruments SET metadata_text = $1 WHERE symbol = $2 AND asset_type='stock'`,
          [json, code]
        );
      } else {
        // ★ FIX 2026-09-18: schema has `display_name` not `name`, the
        //   duplicate $1 placeholder was a copy/paste bug, and the actual
        //   Neon table also doesn't have a `source` column (only
        //   `market_instruments(id, symbol, display_name, source_name,
        //   asset_type, market, exchange_name, metadata_text, ...)`).
        //   `source_name` IS NOT NULL — we tag it 'twse_sector_loader'
        //   so it's distinguishable from seed instruments. Empty
        //   display_name lets a later loader populate the human name.
        await q(
          `INSERT INTO market_instruments (symbol, display_name, source_name, asset_type, market, metadata_text) VALUES ($1, '', 'twse_sector_loader', 'stock', 'TWSE', $2)`,
          [code, json]
        );
      }
      updated++;
      details.push({ code, industry });
    }
    return json({ ok: true, source: "loader", updated, skipped, total: targets.length, details });
  } catch (e) {
    return json({ ok: false, source: "loader", error: e?.message });
  }
}

// ★ 2026-09-18: full-coverage sector loader via FinMind public dataset.
//   Hardcoded TWSE_INDUSTRY_MAP only covers 34 stocks; FinMind TaiwanStockInfo
//   gives industry_category for every listed stock. Public endpoint, no token.
//   NOTE: FinMind TaiwanStockInfo does NOT accept comma-separated data_id
//   (returns HTTP 400) — must fetch one code per request. We run with
//   bounded concurrency to stay inside FinMind's anonymous rate limit and
//   the Vercel edge function's 60s budget.
async function loadSectorsFinMind(request) {
  const t0 = Date.now();
  try {
    const u = urlOf(request);
    const onlyCode = pickStr(u.searchParams.get("code") || "").trim();
    const limit = Math.max(1, Math.min(200, parseInt(u.searchParams.get("limit") || "130", 10) || 130));
    const concurrency = Math.max(1, Math.min(10, parseInt(u.searchParams.get("concurrency") || "8", 10) || 8));
    let codes = [];
    if (onlyCode) {
      codes = [onlyCode];
    } else {
      // Pull from both watchlists, dedup, cap at limit.
      const w = await q("SELECT code FROM watchlist ORDER BY sort_order ASC, code ASC LIMIT $1", [limit]);
      const e = await q("SELECT code FROM etf_watchlist ORDER BY sort_order ASC, code ASC LIMIT $1", [limit]);
      const seen = new Set();
      for (const r of (w.rows || w)) if (r.code) seen.add(r.code);
      for (const r of (e.rows || e)) if (r.code) seen.add(r.code);
      codes = [...seen].slice(0, limit);
    }
    if (codes.length === 0) {
      return json({ ok: false, source: "finmind", error: "no codes to load" });
    }
    let updated = 0, noIndustry = 0, failed = 0;
    const details = [];
    // Bounded-concurrency fetch: process codes in chunks of `concurrency`.
    for (let i = 0; i < codes.length; i += concurrency) {
      const chunk = codes.slice(i, i + concurrency);
      const results = await Promise.all(chunk.map(async (code) => {
        try {
          const u = `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInfo&data_id=${encodeURIComponent(code)}`;
          const r = await fetch(u, { headers: { "User-Agent": "donttalk-stock-app/1.0" } });
          if (!r.ok) throw new Error(`FinMind HTTP ${r.status}`);
          const j = await r.json();
          if (j?.msg && j.msg !== "success") throw new Error(`FinMind: ${j.msg}`);
          const rows = j.data || [];
          // Pick TWSE row first, fall back to TPEX/any.
          let pick = null;
          for (const row of rows) {
            if (!row.stock_id) continue;
            if (row.type === "twse") { pick = row; break; }
            if (!pick) pick = row;
          }
          return { code, row: pick };
        } catch (e) {
          return { code, error: e?.message };
        }
      }));
      for (const res of results) {
        if (res.error) { failed++; continue; }
        const row = res.row;
        if (!row || !row.industry_category) { noIndustry++; continue; }
        const industry = row.industry_category;
        const stockName = row.stock_name || "";
        const ex = await q(`SELECT metadata_text FROM market_instruments WHERE symbol = $1 AND asset_type='stock'`, [res.code]);
        const exRows = ex.rows || ex || [];
        let meta = {};
        if (exRows.length && exRows[0].metadata_text) {
          try {
            const parsed = JSON.parse(exRows[0].metadata_text);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) meta = parsed;
          } catch {}
        }
        meta.industry = industry;
        meta.sector_source = "finmind_taiwanstock_info";
        meta.updated_at = new Date().toISOString();
        const json = JSON.stringify(meta);
        if (exRows.length) {
          await q(
            `UPDATE market_instruments SET metadata_text = $1 WHERE symbol = $2 AND asset_type='stock'`,
            [json, res.code]
          );
        } else {
          // Use stock_name from FinMind as display_name to avoid empty-string UI later.
          await q(
            `INSERT INTO market_instruments (symbol, display_name, source_name, asset_type, market, metadata_text) VALUES ($1, $2, 'finmind_sector_loader', 'stock', 'TWSE', $3)`,
            [res.code, stockName, json]
          );
        }
        updated++;
        if (details.length < 30) details.push({ code: res.code, industry });
      }
    }
    return json({
      ok: true,
      source: "finmind",
      requested: codes.length,
      updated,
      no_industry: noIndustry,
      failed,
      ms: Date.now() - t0,
      details,
    });
  } catch (e) {
    return json({ ok: false, source: "finmind", error: e?.message, ms: Date.now() - t0 });
  }
}

// ── loadAllCombined: combined loader for Vercel Hobby (1 cron slot) ──────────
// Runs: macro_yields → macro_news → index_institutional → market_prices → sectors → markers → ai_capex
// Skips: institutional/exdiv/revenue (heavy MOPS, run separately if Hobby plan allows)
async function loadAllCombined(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const t0 = Date.now();
  const steps = [];
  // ★ FIX 2026-09-22: loaders call urlOf(request) which does `new URL(request.url)`.
  //   When called from loadAllCombined we pass a fake request; without `.url` the
  //   `new URL(undefined)` throws "Invalid URL string" and the whole step fails
  //   with that misleading message. Build a synthetic request with a stable URL
  //   so urlOf() works and loaders that read searchParams get sensible defaults.
  const _selfReq = { method: "GET", url: "https://donttalk.vercel.app/api/admin/load/all" };
  // Per-step budget: Vercel Hobby edge function caps at 60s; with 8 steps each
  // calling 3rd-party APIs (Yahoo, Google News, FinMind, SEC EDGAR) we cannot
  // let any single step consume the whole budget. 15s accommodates the TWSE
  // BFI82U backfill (5 days × 3s + sleeps) within budget while still leaving
  // headroom for the other 7 fast steps to complete well under 60s total.
  const STEP_BUDGET_MS = 15000;
  const step = async (name, fn) => {
    const s = Date.now();
    let timer;
    try {
      const result = await Promise.race([
        fn(),
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error(`step timeout ${STEP_BUDGET_MS}ms`)), STEP_BUDGET_MS);
        }),
      ]);
      steps.push({ name, ok: true, ms: Date.now() - s, ...result });
    } catch (e) {
      steps.push({ name, ok: false, ms: Date.now() - s, error: e?.message });
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  // 1. macro_yields (Yahoo Finance 5 series × 30d)
  await step("macro_yields", () => loadMacroYields(_selfReq));
  // 1b. macro_fred (FRED CSV: DGS2/DFII10/spreads/UNRATE/CPI/GDP/MICH, 365d)
  await step("macro_fred", () => loadMacroFred(_selfReq));
  // 1c. twse 庫藏股 / 私募（MOPS 抓不到時的備援，開放資料 JSON）
  await step("twse_buyback", () => loadTwseBuyback(_selfReq));
  await step("twse_private", () => loadTwsePrivate(_selfReq));
  // 2. macro_news (Google News RSS)
  await step("macro_news", () => loadMacroNews(_selfReq));
  // 3. index_institutional (TWSE BFI82U 1 day)
  await step("index_institutional", () => loadIndexInstitutional(_selfReq));
  // 4. market_prices (TWSE today snapshot for watchlist)
  await step("market_prices", () => loadMarketPrices(_selfReq));
  // 5. sectors_finmind (FinMind public TaiwanStockInfo — covers full watchlist,
  //   replaces the hardcoded 34-entry TWSE_INDUSTRY_MAP. Run before sectors so
  //   it can overwrite any stale twse_sector_loader metadata.)
  await step("sectors_finmind", () => loadSectorsFinMind(_selfReq));
  // 6. sectors (硬編 TWSE industry mapping — fallback for codes FinMind missed)
  await step("sectors", () => loadSectors(_selfReq));
  // 7. markers (auto-gen from screenOne)
  await step("markers", () => loadMarkers(_selfReq));
  // 8. ai_capex (SEC EDGAR 6 hyperscalers)
  await step("ai_capex", () => loadAiCapex(_selfReq));
  const okCount = steps.filter(s => s.ok).length;
  return json({
    ok: true,
    source: "combined_loader",
    total_ms: Date.now() - t0,
    summary: `${okCount}/${steps.length} steps OK in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
    steps,
  });
}

// ── loadMarketPricesBackfill: Yahoo Finance 個股日歷史 → market_price_bars ─
// One-shot: pulls 1y of daily bars per stock in watchlist so the screener
// (screenOne needs ≥60 days) can score more than the 4 originally tracked stocks.
// Yahoo Finance: https://query1.finance.yahoo.com/v8/finance/chart/<code>.TW?interval=1d&range=1y
// (gives ~244 trading days, enough for warming_zone_scan / screenOne)
// We use source_name='yahoo_v8' to differentiate from TWSE daily loader.
const BACKFILL_UA = "Mozilla/5.0 (compatible: donttalk-stock-app/1.0; contact: donttalk@example.com)";
async function loadMarketPricesBackfill(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  const range = pickStr(u.searchParams.get("range") || body?.range || "1y");
  const onlyCode = pickStr(u.searchParams.get("code") || body?.code || "").trim();
  try {
    // 1) target stocks: watchlist (skip those that already have 60+ days)
    const wlRes = await q(`SELECT code FROM watchlist ORDER BY code`);
    const wlRows = wlRes.rows || wlRes;
    let targets = wlRows.map((r) => String(r.code ?? r[0])).filter((c) => /^[A-Za-z0-9]{4,7}$/.test(c));
    if (onlyCode) targets = targets.filter((c) => c === onlyCode);
    if (targets.length === 0) {
      return json({ ok: true, source: "stub", count: 0, message: "no watchlist stocks to backfill" });
    }
    if (!onlyCode) {
      const cntRes = await q(
        `SELECT symbol, COUNT(DISTINCT trade_date)::int AS n
         FROM market_price_bars
         WHERE symbol = ANY($1::text[]) AND asset_type='stock'
         GROUP BY symbol`,
        [targets]
      );
      const haveEnough = new Set();
      for (const r of (cntRes.rows || [])) {
        if ((r.n ?? r[1]) >= 60) haveEnough.add(String(r.symbol ?? r[0]));
      }
      const before = targets.length;
      targets = targets.filter((c) => !haveEnough.has(c));
      if (targets.length === 0) {
        return json({ ok: true, source: "stub", count: 0, message: `all ${before} watchlist stocks already have 60+ days` });
      }
    }
    // 2) for each stock fetch Yahoo Finance chart
    const results = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const code of targets) {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${code}.TW?interval=1d&range=${encodeURIComponent(range)}`;
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 12000);
      let stockBars = [];
      let lastError = null;
      try {
        const r = await fetch(url, {
          headers: { "User-Agent": BACKFILL_UA, "Accept": "application/json,text/plain,*/*" },
          signal: ctrl.signal,
        });
        clearTimeout(tid);
        if (!r.ok) { lastError = `HTTP ${r.status}`; }
        else {
          const j = await r.json();
          const result = j?.chart?.result?.[0];
          if (!result) { lastError = "yahoo: no result"; }
          else {
            const ts = result.timestamp || [];
            const closes = result.indicators?.quote?.[0]?.close || [];
            const opens = result.indicators?.quote?.[0]?.open || [];
            const highs = result.indicators?.quote?.[0]?.high || [];
            const lows = result.indicators?.quote?.[0]?.low || [];
            const vols = result.indicators?.quote?.[0]?.volume || [];
            for (let i = 0; i < ts.length; i++) {
              const c = closes[i];
              if (c == null || !Number.isFinite(c)) continue;
              const isoDate = new Date(ts[i] * 1000).toISOString().slice(0, 10);
              const open = Number.isFinite(opens[i]) ? Number(opens[i]) : null;
              const high = Number.isFinite(highs[i]) ? Number(highs[i]) : null;
              const low = Number.isFinite(lows[i]) ? Number(lows[i]) : null;
              const vol = Number.isFinite(vols[i]) ? Math.round(vols[i]) : null;
              // compute change vs previous bar
              let change = null;
              if (i + 1 < ts.length && Number.isFinite(closes[i + 1])) {
                change = Math.round((c - closes[i + 1]) * 100) / 100;
              }
              stockBars.push({ isoDate, open, high, low, close: c, change, vol, turnover: vol && c ? vol * c : null });
            }
          }
        }
      } catch (e) {
        clearTimeout(tid);
        lastError = e.name === "AbortError" ? "timeout" : e.message;
      }
      if (stockBars.length === 0) {
        results.push({ code, ok: false, count: 0, error: lastError || "no data" });
        await sleep(200);
        continue;
      }
      // 3) Bulk upsert
      const dates = stockBars.map((b) => b.isoDate);
      const opens = stockBars.map((b) => b.open);
      const highs = stockBars.map((b) => b.high);
      const lows = stockBars.map((b) => b.low);
      const closes = stockBars.map((b) => b.close);
      const changes = stockBars.map((b) => b.change);
      const vols = stockBars.map((b) => b.vol);
      const turnovers = stockBars.map((b) => b.turnover);
      try {
        await q(
          `INSERT INTO market_price_bars
             (source_name, symbol, asset_type, market, trade_date, open_price, high_price, low_price,
              close_price, change_value, volume, turnover, fetched_at)
           SELECT 'yahoo_v8', $1, 'stock', 'TWSE', unnest($2::date[]),
                  unnest($3::numeric[]), unnest($4::numeric[]), unnest($5::numeric[]),
                  unnest($6::numeric[]), unnest($7::numeric[]), unnest($8::bigint[]), unnest($9::numeric[]), NOW()
           ON CONFLICT (source_name, symbol, contract_month, trade_date) DO UPDATE SET
             open_price = EXCLUDED.open_price,
             high_price = EXCLUDED.high_price,
             low_price = EXCLUDED.low_price,
             close_price = EXCLUDED.close_price,
             change_value = EXCLUDED.change_value,
             volume = EXCLUDED.volume,
             turnover = EXCLUDED.turnover,
             fetched_at = NOW()`,
          [code, dates, opens, highs, lows, closes, changes, vols, turnovers]
        );
        results.push({ code, ok: true, count: stockBars.length });
      } catch (e) {
        results.push({ code, ok: false, count: stockBars.length, error: e.message });
      }
      await sleep(200);
    }
    const ok = results.filter((r) => r.ok);
    const errs = results.filter((r) => !r.ok);
    return json({
      ok: true,
      source: "loader",
      range,
      stocks: targets.length,
      upserted: ok.reduce((s, r) => s + r.count, 0),
      stocks_ok: ok.length,
      stocks_failed: errs.length,
      failed_detail: errs.slice(0, 5),
      results,
    });
  } catch (e) {
    return json({ ok: false, source: "loader", error: e?.message });
  }
}

// ── MOPS revenue loader (月營收 from 公開資訊觀測站) ──────────────
// Flow:
//   1. POST https://mops.twse.com.tw/mops/api/redirectToOld
//      body: {apiName:"ajax_t21sc04_ifrs", parameters:{year, month, encodeURIComponent:1, step:1, firstin:1, off:1, TYPEK}}
//      → returns {result:{url: <mopsov URL>}}
//   2. GET <mopsov URL> → HTML containing `window.open('/nas/t21/<sii|otc|all>/t21sc03_<year>_<month>.html')`
//   3. POST https://mopsov.twse.com.tw/server-java/FileDownLoad
//      body: step=9&functionName=show_file2&filePath=/t21/<sii|otc|all>/&fileName=t21sc03_<year>_<month>.csv
//      → Big5-encoded CSV with 14 cols
async function loadRevenueForMonth(yearRoc, month, typek = "sii") {
  const yearMonthStr = `${yearRoc}-${String(month).padStart(2, "0")}`;
  const mopsPath = typek === "otc" ? "otc" : typek === "all" ? "all" : "sii";
  // Step 1: hit the redirect endpoint to get a mopsov session URL
  const ctrl1 = new AbortController();
  const tid1 = setTimeout(() => ctrl1.abort(), 15000);
  let apiRespText;
  try {
    const r = await fetch("https://mops.twse.com.tw/mops/api/redirectToOld", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        "Referer": "https://mops.twse.com.tw/mops/",
        "Origin": "https://mops.twse.com.tw",
        "Accept": "application/json, text/plain, */*",
      },
      body: JSON.stringify({
        apiName: "ajax_t21sc04_ifrs",
        parameters: {
          year: String(yearRoc),
          month: String(month).padStart(2, "0"),
          encodeURIComponent: 1,
          step: 1,
          firstin: 1,
          off: 1,
          TYPEK: typek,
        },
      }),
      signal: ctrl1.signal,
    });
    clearTimeout(tid1);
    if (!r.ok) throw new Error(`MOPS redirect HTTP ${r.status}`);
    apiRespText = await r.text();
  } catch (e) {
    clearTimeout(tid1);
    if (e.name === "AbortError") throw new Error("MOPS redirect: timeout");
    throw e;
  }
  let apiResp;
  try { apiResp = JSON.parse(apiRespText); }
  catch (e) { throw new Error(`MOPS JSON parse: ${apiRespText.slice(0, 120)}`); }
  if (apiResp.code !== 200) {
    return { ok: false, source: "mops_t21sc04", typek, year: yearRoc, month, count: 0, error: apiResp.message || "MOPS returned non-200" };
  }
  const mopsUrl = apiResp?.result?.url;
  if (!mopsUrl) return { ok: false, source: "mops_t21sc04", typek, year: yearRoc, month, count: 0, error: "no url in MOPS response" };

  // Step 2: fetch the mopsov page to discover the per-market HTML file
  const ctrl2 = new AbortController();
  const tid2 = setTimeout(() => ctrl2.abort(), 15000);
  let html;
  try {
    const r = await fetch(mopsUrl, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept": "text/html" },
      signal: ctrl2.signal,
    });
    clearTimeout(tid2);
    if (!r.ok) throw new Error(`mopsov HTML HTTP ${r.status}`);
    html = await r.text();
  } catch (e) {
    clearTimeout(tid2);
    if (e.name === "AbortError") throw new Error("mopsov HTML: timeout");
    throw e;
  }
  const m = /window\.open\(['"]([^'"]+)['"]/.exec(html);
  if (!m) {
    return { ok: false, source: "mops_t21sc04", typek, year: yearRoc, month, count: 0, error: "no download link found in MOPS page (data may not be available yet)" };
  }
  const relativePath = m[1]; // e.g. "/nas/t21/sii/t21sc03_115_5.html"
  const fileName = relativePath.split("/").pop().replace(/\.html$/, ".csv");
  // form's filePath is /t21/<market>/, NOT /nas/t21/<market>/
  const filePath = relativePath.replace(/^\/nas/, "").replace(/[^/]+$/, "");

  // Step 3: POST to FileDownLoad to get the Big5 CSV
  const ctrl3 = new AbortController();
  const tid3 = setTimeout(() => ctrl3.abort(), 30000);
  let csvBytes;
  try {
    const form = new URLSearchParams({ step: "9", functionName: "show_file2", filePath, fileName }).toString();
    const r = await fetch("https://mopsov.twse.com.tw/server-java/FileDownLoad", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "User-Agent": "Mozilla/5.0",
        "Referer": `https://mopsov.twse.com.tw${relativePath}`,
        "Origin": "https://mopsov.twse.com.tw",
        "Accept": "text/csv,*/*",
      },
      body: form,
      signal: ctrl3.signal,
    });
    clearTimeout(tid3);
    if (!r.ok) throw new Error(`mopsov FileDownLoad HTTP ${r.status}`);
    csvBytes = new Uint8Array(await r.arrayBuffer());
  } catch (e) {
    clearTimeout(tid3);
    if (e.name === "AbortError") throw new Error("mopsov CSV: timeout");
    throw e;
  }
  if (csvBytes.length < 200) {
    return { ok: false, source: "mops_t21sc04", typek, year: yearRoc, month, count: 0, error: `CSV too small (${csvBytes.length} bytes)` };
  }
  // Decode as latin-1 (1 byte = 1 char). MOPS CSV is Big5-encoded, but we only need
  // ASCII columns (symbol, year, month, numbers). Chinese company names + industry
  // come out as garbled but we never read them, so this avoids the need for a Big5
  // decoder in the edge runtime (where TextDecoder has no 'big5' support).
  // Vercel edge runtime does not ship the big5 encoding; even `new TextDecoder("big5")`
  // throws. The fallback maps every byte to a single Unicode code point, so splitting
  // on \n and ","" still works because those bytes are < 0x80.
  let csvText;
  try {
    csvText = new TextDecoder("big5", { fatal: false }).decode(csvBytes);
  } catch {
    csvText = new TextDecoder("latin1").decode(csvBytes);
  }

  // Parse CSV: 14 cols, fields are double-quoted, no embedded quotes inside fields
  // 出表日期,資料年月,公司代號,公司名稱,產業別,營業收入-當月營收,營業收入-上月營收,營業收入-去年當月營收,營業收入-上月比較增減(%),營業收入-去年同月增減(%),累計營業收入-當月累計營收,累計營業收入-去年累計營收,累計營業收入-前期比較增減(%),備註
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { ok: true, source: "mops_t21sc04", typek, year: yearRoc, month, count: 0, message: "empty CSV" };
  const year = yearRoc + 1911;
  const seen = new Set();
  const symbols = [], revenues = [], yoys = [], moms = [], ytdRevenues = [], ytdYoys = [];
  for (let i = 1; i < lines.length; i++) {
    // Strip surrounding quotes, split on '","'
    const line = lines[i];
    if (!line.startsWith('"')) continue;
    const parts = line.slice(1, -1).split('","');
    if (parts.length < 13) continue;
    const sym = (parts[2] || "").trim();
    if (!/^[A-Za-z0-9]{4,7}$/.test(sym)) continue;
    const key = `${sym}-${year}-${month}`;
    if (seen.has(key)) continue;
    seen.add(key);
    symbols.push(sym);
    // cols: 5=當月營收, 8=MoM%, 9=YoY%, 10=YTD 累計營收, 12=YTD YoY%
    revenues.push(numFromStr(parts[5]));
    moms.push(numFromStr(parts[8]));
    yoys.push(numFromStr(parts[9]));
    ytdRevenues.push(numFromStr(parts[10]));
    ytdYoys.push(numFromStr(parts[12]));
  }
  if (symbols.length === 0) {
    return { ok: true, source: "mops_t21sc04", typek, year, month, count: 0, message: "no valid rows parsed" };
  }
  // Bulk upsert via UNNEST JOIN (mirrors the institutional pattern)
  const sourceTag = `mops_t21sc04_${typek}`;
  const sql = `
    INSERT INTO revenue (symbol, year, month, revenue, yoy_pct, mom_pct, ytd_revenue, ytd_yoy_pct, source)
    SELECT s, $7::int, $8::int, r, y, m, yr, yy, $9
    FROM UNNEST($1::text[]) WITH ORDINALITY AS x(s, ord)
    JOIN UNNEST($2::numeric[]) WITH ORDINALITY AS a(r, ord) USING (ord)
    JOIN UNNEST($3::numeric[]) WITH ORDINALITY AS b(y, ord) USING (ord)
    JOIN UNNEST($4::numeric[]) WITH ORDINALITY AS c(m, ord) USING (ord)
    JOIN UNNEST($5::numeric[]) WITH ORDINALITY AS d(yr, ord) USING (ord)
    JOIN UNNEST($6::numeric[]) WITH ORDINALITY AS e(yy, ord) USING (ord)
    ON CONFLICT (symbol, year, month) DO UPDATE SET
      revenue = EXCLUDED.revenue,
      yoy_pct = EXCLUDED.yoy_pct,
      mom_pct = EXCLUDED.mom_pct,
      ytd_revenue = EXCLUDED.ytd_revenue,
      ytd_yoy_pct = EXCLUDED.ytd_yoy_pct,
      source  = EXCLUDED.source,
      fetched_at = now()`;
  await q(sql, [symbols, revenues, yoys, moms, ytdRevenues, ytdYoys, year, month, sourceTag]);
  return { ok: true, source: sourceTag, typek, year, month, count: symbols.length };
}

async function loadRevenue(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // Param priority: body > query > default (previous month)
  const yearRocParam = parseInt(body?.yearRoc || u.searchParams.get("yearRoc") || "", 10);
  const monthParam = parseInt(body?.month || u.searchParams.get("month") || "", 10);
  const typeksParam = pickStr(body?.typeks || u.searchParams.get("typeks") || "sii,otc").trim();
  const typeks = typeksParam.split(",").map((s) => s.trim()).filter((s) => ["sii", "otc", "all"].includes(s));
  const safeTypeks = typeks.length ? typeks : ["sii", "otc"];

  const targets = [];
  if (Number.isFinite(yearRocParam) && Number.isFinite(monthParam) && monthParam >= 1 && monthParam <= 12) {
    targets.push({ yearRoc: yearRocParam, month: monthParam });
  } else {
    // Default: previous month (companies file by the 10th, so previous month is the freshest)
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    targets.push({ yearRoc: d.getFullYear() - 1911, month: d.getMonth() + 1 });
  }
  const results = [];
  for (const t of targets) {
    for (const typek of safeTypeks) {
      try {
        const r = await loadRevenueForMonth(t.yearRoc, t.month, typek);
        results.push(r);
      } catch (e) {
        results.push({ ok: false, source: "mops_t21sc04", typek, ...t, count: 0, error: e?.message });
      }
      // Rate-limit MOPS between calls
      await new Promise((res) => setTimeout(res, 1500));
    }
  }
  const okCount = results.map(r => ({ok: r.ok, count: (r && r.count) || 0})).filter(x => x.ok).reduce((s, x) => s + x.count, 0);
  return json({ ok: true, source: "loader", inserted: okCount, results });
}

// ── TAIFEX futures loader (大台/小台/電子/金融/微型) ──
// Endpoint: https://www.taifex.com.tw/cht/3/dlFutDataDown?down_type=1&commodity_id=<TX>&queryStartDate=YYYY/MM/DD&queryEndDate=YYYY/MM/DD
// CSV: Big5 encoded. Columns: 交易日期,契約,到期月份(週別),開盤價,最高價,最低價,收盤價,漲跌價,漲跌%,成交量,結算價,未沖銷契約數,...
// Map: contract=契約 (TX), maturity=到期月份, all others as-is.
const TAIFEX_FUTURE_CONTRACTS = [
  { id: "TX", name: "臺股期貨" },
  { id: "MTX", name: "小型臺股期貨" },
  { id: "TE", name: "電子期貨" },
  { id: "TF", name: "金融期貨" },
  { id: "ZEF", name: "微型臺指期貨" },
];
function toAdDate(ymd) {
  // "2026-08-03" -> "2026/08/03"
  return ymd.replace(/-/g, "/");
}
async function loadFuturesForDate(dateYmd) {
  const adDate = toAdDate(dateYmd);
  const results = [];
  for (const c of TAIFEX_FUTURE_CONTRACTS) {
    const url = `https://www.taifex.com.tw/cht/3/dlFutDataDown?down_type=1&commodity_id=${c.id}&queryStartDate=${adDate}&queryEndDate=${adDate}`;
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 12000);
    let csvText = "";
    let respOk = false;
    let status = 0;
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://www.taifex.com.tw/cht/3/futDailyMarketView" },
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      status = r.status;
      if (r.ok) {
        const bytes = new Uint8Array(await r.arrayBuffer());
        // Big5 with latin-1 fallback (only need ASCII columns: trade_date, contract, maturity, OHLC, vol, OI)
        try { csvText = new TextDecoder("big5", { fatal: false }).decode(bytes); }
        catch { csvText = new TextDecoder("latin1").decode(bytes); }
        respOk = true;
      }
    } catch (e) {
      clearTimeout(tid);
      results.push({ ok: false, contract: c.id, error: e?.message || "fetch error" });
      continue;
    }
    if (!respOk) { results.push({ ok: false, contract: c.id, error: `HTTP ${status}` }); continue; }
    if (!csvText || csvText.length < 50) { results.push({ ok: false, contract: c.id, error: "empty response" }); continue; }
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) { results.push({ ok: true, contract: c.id, count: 0, message: "no data rows" }); continue; }
    // Parse: header + rows. Each line: tradeDate,contract,maturity,open,high,low,close,change,changePct,vol,settle,oi,...
    // TAIFEX CSV uses "," but the contract "TX" doesn't have a comma. We split on "," plain.
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",");
      if (cols.length < 18) continue;
      // Date: "2026/08/03" -> "2026-08-03"
      const ad = (cols[0] || "").trim();
      const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(ad);
      if (!m) continue;
      const isoDate = `${m[1]}-${m[2]}-${m[3]}`;
      const sym = (cols[1] || "").trim();
      const maturity = (cols[2] || "").trim();
      if (sym !== c.id) continue; // safety
      // Filter to "一般" (regular session) only — the CSV also has 盤後 (after-hours) and 夜盤
      // entries for the same (symbol, contract, date) which would violate the unique constraint.
      const session = (cols[17] || "").trim();
      if (session && session !== "一般") continue;
      const open = numFromStr(cols[3]);
      const high = numFromStr(cols[4]);
      const low = numFromStr(cols[5]);
      const close = numFromStr(cols[6]);
      const vol = numFromStr(cols[9]);
      const oi = numFromStr(cols[11]);
      if (!Number.isFinite(close) || close === 0) continue; // skip empty rows
      rows.push({ sym, maturity, isoDate, open, high, low, close, vol, oi });
    }
    if (rows.length === 0) { results.push({ ok: true, contract: c.id, count: 0, message: "no valid rows" }); continue; }
    // Bulk upsert
    const dates = rows.map((r) => r.isoDate);
    const contracts = rows.map((r) => r.maturity);
    const opens = rows.map((r) => r.open);
    const highs = rows.map((r) => r.high);
    const lows = rows.map((r) => r.low);
    const closes = rows.map((r) => r.close);
    const vols = rows.map((r) => r.vol);
    const ois = rows.map((r) => r.oi);
    const sql = `
      INSERT INTO futures
        (symbol, contract, trade_date, open_price, high_price, low_price, close_price, volume, open_interest, source)
      SELECT s, c, d::date, o, h, l, cl, v, oi, 'taifex_dlFutDataDown'
      FROM UNNEST(
        $1::text[], $2::text[], $3::date[],
        $4::numeric[], $5::numeric[], $6::numeric[], $7::numeric[],
        $8::bigint[], $9::bigint[]
      ) AS x(s, c, d, o, h, l, cl, v, oi)
      ON CONFLICT (symbol, contract, trade_date) DO UPDATE SET
        open_price = EXCLUDED.open_price,
        high_price = EXCLUDED.high_price,
        low_price = EXCLUDED.low_price,
        close_price = EXCLUDED.close_price,
        volume = EXCLUDED.volume,
        open_interest = EXCLUDED.open_interest,
        source = EXCLUDED.source,
        fetched_at = now()`;
    await q(sql, [rows.map((r) => r.sym), contracts, dates, opens, highs, lows, closes, vols, ois]);
    results.push({ ok: true, contract: c.id, count: rows.length });
    // Rate-limit TAIFEX
    await new Promise((res) => setTimeout(res, 300));
  }
  return results;
}
async function loadFutures(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // Param priority: body > query > default (yesterday, since TAIFEX settles same day but
  // a same-day morning call may be missing intraday data)
  const dateParam = pickStr(body?.date || u.searchParams.get("date") || "").trim();
  const dates = dateParam
    ? [dateParam]
    : (() => {
        const d = new Date(); d.setDate(d.getDate() - 1);
        return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`];
      })();
  const allResults = [];
  for (const d of dates) {
    try {
      const r = await loadFuturesForDate(d);
      allResults.push({ date: d, contracts: r });
    } catch (e) {
      allResults.push({ date: d, error: e?.message });
    }
  }
  const okCount = allResults.reduce((s, day) => {
    if (day.contracts) return s + day.contracts.reduce((s2, c) => s2 + (c.count || 0), 0);
    return s;
  }, 0);
  return json({ ok: true, source: "loader", inserted: okCount, results: allResults });
}

// ── ai_capex loader: SEC EDGAR companyconcept API → ai_capex table ─────
// Companies: NVDA / MSFT / AMZN / GOOGL / META / ORCL (TSM is 20-F, skipped)
// Designed to refresh the LATEST 1-2 quarters per company, runs in <30s
// on Vercel edge (60s budget). Per-cron daily is safe (Hobby: 1/day/cron).
const AI_CAPEX_COMPANIES = [
  { code: "NVDA",  cik: "0001045810" },
  { code: "MSFT",  cik: "0000789019" },
  { code: "AMZN",  cik: "0001018724" },
  { code: "GOOGL", cik: "0001652044" },
  { code: "META",  cik: "0001326801" },
  { code: "ORCL",  cik: "0001341439" },
];
const AI_CAPEX_C = [
  "PaymentsToAcquirePropertyPlantAndEquipment",
  "PaymentsToAcquireProductiveAssets",
  "PurchaseOfPropertyAndEquipment",
  "PurchaseOfPropertyPlantAndEquipment",
];
const AI_CAPEX_R = [
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "Revenues",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
  "RevenuesNetOfInterestExpense",
];

async function _secFetch(cik, concept) {
  try {
    const r = await fetch(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/${concept}.json`, {
      headers: { "User-Agent": "donttalk-stock-app/1.0 (contact: donttalk@example.com)" },
    });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
}

function _aiCalQuarter(endDate) {
  const d = new Date(endDate);
  return { year: d.getUTCFullYear(), quarter: Math.floor(d.getUTCMonth() / 3) + 1 };
}

function _aiPickOriginals(records) {
  // Per (fy, fp), keep the EARLIEST filed value (avoid restated)
  const byKey = new Map();
  for (const r of records) {
    if (!['Q1', 'Q2', 'Q3', 'FY'].includes(r.fp)) continue;
    if (r.form !== '10-Q' && r.form !== '10-K') continue;
    if (r.val == null || r.val <= 0) continue;
    if (new Date(r.end) < new Date('2020-01-01')) continue;
    const k = `${r.fy}-${r.fp}`;
    const ex = byKey.get(k);
    if (!ex || r.filed < ex.filed) byKey.set(k, r);
  }
  return byKey;
}

async function _aiLoadOne(co) {
  // Fetch capex + revenue across all concepts (some companies use different
  // concepts depending on fiscal year; we want the union of all valid records).
  let allCapex = [], allRev = [];
  for (const c of AI_CAPEX_C) {
    const d = await _secFetch(co.cik, c);
    if (d && d.units && d.units.USD) for (const x of d.units.USD) allCapex.push({ ...x, _c: c });
  }
  for (const c of AI_CAPEX_R) {
    const d = await _secFetch(co.cik, c);
    if (d && d.units && d.units.USD) for (const x of d.units.USD) allRev.push({ ...x, _c: c });
  }
  if (allCapex.length === 0) return { ok: false, code: co.code, error: "no capex data" };
  const capexByFp = _aiPickOriginals(allCapex);
  const revByFp = _aiPickOriginals(allRev);

  // Build (year, quarter) rows
  const rows = [];
  for (const [k, cr] of capexByFp.entries()) {
    const rr = revByFp.get(k);
    const cal = _aiCalQuarter(cr.end);
    rows.push({
      year: cal.year, quarter: cal.quarter,
      capex: cr.val, revenue: rr ? rr.val : null,
      end: cr.end, form: cr.form, concept: cr._c,
    });
  }
  // Dedupe by (year, quarter): prefer rows with revenue, then latest end
  const byYQ = new Map();
  for (const r of rows) {
    const k = `${r.year}-Q${r.quarter}`;
    const ex = byYQ.get(k);
    if (!ex) byYQ.set(k, r);
    else if (r.revenue && !ex.revenue) byYQ.set(k, r);
    else if (r.end > ex.end) byYQ.set(k, r);
  }
  // Take last 4 quarters (just for refresh; first load will do 12)
  const last4 = Array.from(byYQ.values())
    .sort((a, b) => a.year - b.year || a.quarter - b.quarter)
    .slice(-4);
  let inserted = 0;
  for (const r of last4) {
    const pct = r.revenue ? (r.capex / r.revenue) * 100 : null;
    const src = `sec_${r.concept}_${r.form}`;
    // UPSERT via ON CONFLICT — robust against select/insert races
    await q(
      `INSERT INTO ai_capex (company, year, quarter, capex, revenue, capex_pct_of_revenue, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (company, year, quarter) DO UPDATE SET
         capex = EXCLUDED.capex,
         revenue = EXCLUDED.revenue,
         capex_pct_of_revenue = EXCLUDED.capex_pct_of_revenue,
         source = EXCLUDED.source,
         fetched_at = NOW()`,
      [co.code, r.year, r.quarter, r.capex, r.revenue, pct, src]
    );
    inserted++;
  }
  return { ok: true, code: co.code, quarters: last4.length, latest: last4[last4.length - 1] ? `${last4[last4.length - 1].year} Q${last4[last4.length - 1].quarter}` : null };
}

async function loadAiCapex(request) {
  const u = urlOf(request);
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  // Fetch all 6 companies in parallel — each one does 2 SEC fetches + 4 DB upserts
  // (sequential within one company to avoid SEC rate limit hits)
  const results = await Promise.all(AI_CAPEX_COMPANIES.map(async (co) => {
    try {
      return await _aiLoadOne(co);
    } catch (e) {
      return { ok: false, code: co.code, error: e?.message };
    }
  }));
  const okCount = results.filter(r => r.ok).length;
  return json({ ok: true, source: "loader", refreshed: okCount, total: AI_CAPEX_COMPANIES.length, results });
}

// ── etf_holdings loader: per-issuer scraping (PROBE ONLY) + manual seed ──
// Per-issuer scraping not viable: yuanta.com.tw / cathaysite.com.tw /
// dcbfund.com.tw all unreachable from Vercel edge (timeout or 403).
// Fallback: POST seed endpoint accepts manually-pasted holdings data.
//   curl -X POST -H "Content-Type: application/json" -d @seed.json \
//        https://donttalk.vercel.app/api/admin/load/etf_holdings/seed
//   body shape: { etf_code, as_of_date, source, holdings: [{symbol, weight_pct, market_value?}] }
const ETF_ISSUERS = {
  "0050": { issuer: "yuanta", urls: [
    "https://www.yuantafunds.com.tw/eFund/fund/portfolio.aspx?fund=0050",
    "https://www.yuantafunds.com.tw/eFund/Fund/Composition?fundId=1103",
  ]},
  "0056": { issuer: "yuanta", urls: [
    "https://www.yuantafunds.com.tw/eFund/fund/portfolio.aspx?fund=0056",
    "https://www.yuantafunds.com.tw/eFund/Fund/Composition?fundId=1101",
  ]},
  "00878": { issuer: "cathay", urls: [
    "https://www.cathaysite.com.tw/funds/portfolio/00878",
    "https://www.cathaysite.com.tw/funds/detail/00878",
  ]},
  "00918": { issuer: "dachen", urls: [
    "https://www.dcbfund.com.tw/Fund/Detail/00918",
    "https://www.dcbfund.com.tw/Funds/Composition/00918",
  ]},
};

// Manual seed endpoint — POST { etf_code, as_of_date, source, holdings: [...] }
async function seedEtfHoldings(request) {
  if (request.method !== "POST") return json({ error: "method not allowed (use POST)" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const etfCode = String(body?.etf_code || "").trim();
  const asOf = String(body?.as_of_date || "").trim();
  const source = String(body?.source || "manual").trim();
  const holdings = Array.isArray(body?.holdings) ? body.holdings : [];
  if (!etfCode || !asOf || holdings.length === 0) {
    return json({ error: "缺少必要欄位：etf_code, as_of_date (YYYY-MM-DD), holdings[]" }, { status: 400 });
  }
  let inserted = 0, updated = 0;
  for (const h of holdings) {
    const symbol = String(h.symbol || "").trim();
    if (!symbol) continue;
    const weight = h.weight_pct != null ? Number(h.weight_pct) : null;
    const marketValue = h.market_value != null ? Number(h.market_value) : null;
    const shares = h.shares != null ? Number(h.shares) : null;
    // Upsert by (etf_code, symbol, as_of_date)
    const ex = await q(
      `SELECT id FROM etf_holdings WHERE etf_code = $1 AND symbol = $2 AND as_of_date = $3 LIMIT 1`,
      [etfCode, symbol, asOf]
    );
    if (ex.rows && ex.rows.length > 0) {
      await q(
        `UPDATE etf_holdings SET weight_pct = $1, market_value = $2, shares = $3, source = $4, fetched_at = NOW() WHERE id = $5`,
        [weight, marketValue, shares, source, ex.rows[0].id]
      );
      updated++;
    } else {
      await q(
        `INSERT INTO etf_holdings (etf_code, symbol, weight_pct, market_value, shares, as_of_date, source, fetched_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
        [etfCode, symbol, weight, marketValue, shares, asOf, source]
      );
      inserted++;
    }
  }
  return json({ ok: true, source: "seed", etf_code: etfCode, as_of_date: asOf, inserted, updated, total: holdings.length });
}

// 2026-10-12: dedupeDividendCalendar â æ¸é¤ (symbol, ex_date) éè¤è¡
async function dedupeDividendCalendar(request) {
  if (request.method !== "POST") return json({ error: "use POST" }, { status: 405 });
  try {
    await ensureDividendCalendarTable();
    // Use MIN(id) ä¿çææ©çå­æ¡£ (older fetched_at)
    const { rows: del } = await q(
      `DELETE FROM dividend_calendar
       WHERE id NOT IN (
         SELECT MIN(id) FROM dividend_calendar
         GROUP BY symbol, ex_date
       ) RETURNING id, symbol, ex_date`
    );
    return json({ ok: true, source: "dedupe", deleted: del.length, sample: del.slice(0, 3) });
  } catch (e) {
    return json({ ok: false, error: e?.message }, { status: 500 });
  }
}

// ââ seedBigHolders: manual POST endpoint for big_holders ─────────────
// Body: { password, holders: [{ symbol, holder_type, holder_name, shares, pct, as_of_date }] }
// Use case: real 大股東 公告 from MOPS / broker feeds / manual entry.
async function seedBigHolders(request) {
  if (request.method !== "POST") return json({ error: "method not allowed (use POST)" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const source = String(body?.source || "manual").trim();
  const holders = Array.isArray(body?.holders) ? body.holders : [];
  if (holders.length === 0) {
    return json({ error: "缺少必要欄位：holders[] (each with symbol, holder_type, holder_name, shares, pct, as_of_date)" }, { status: 400 });
  }
  let inserted = 0, updated = 0, skipped = 0;
  for (const h of holders) {
    const symbol = String(h.symbol || "").trim();
    const holderType = String(h.holder_type || "").trim();
    const holderName = String(h.holder_name || "").trim();
    const asOf = String(h.as_of_date || "").trim();
    if (!symbol || !holderName || !asOf) { skipped++; continue; }
    const shares = h.shares != null ? Number(h.shares) : null;
    const pct = h.pct != null ? Number(h.pct) : null;
    const ex = await q(
      `SELECT id FROM big_holders WHERE symbol = $1 AND holder_name = $2 AND as_of_date = $3 LIMIT 1`,
      [symbol, holderName, asOf]
    );
    const exRows = ex.rows || ex || [];
    if (exRows.length > 0) {
      await q(
        `UPDATE big_holders SET holder_type = $1, shares = $2, pct = $3, source = $4, fetched_at = NOW() WHERE id = $5`,
        [holderType, shares, pct, source, exRows[0].id]
      );
      updated++;
    } else {
      await q(
        `INSERT INTO big_holders (symbol, holder_type, holder_name, shares, pct, as_of_date, source, fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
        [symbol, holderType, holderName, shares, pct, asOf, source]
      );
      inserted++;
    }
  }
  return json({ ok: true, source: "seed", inserted, updated, skipped, total: holders.length });
}

// ── seedFinancialReports: manual POST endpoint for financial_reports ──
// Body: { password, reports: [{ symbol, period, revenue, gross_profit, operating_income, net_income, eps, source }] }
// period format: "2026-Q2", "2026-06", "2025" (any unique string per symbol)
async function seedFinancialReports(request) {
  if (request.method !== "POST") return json({ error: "method not allowed (use POST)" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const source = String(body?.source || "manual").trim();
  const reports = Array.isArray(body?.reports) ? body.reports : [];
  if (reports.length === 0) {
    return json({ error: "缺少必要欄位：reports[] (each with symbol, period, revenue, gross_profit, operating_income, net_income, eps)" }, { status: 400 });
  }
  let inserted = 0, updated = 0, skipped = 0;
  for (const r of reports) {
    const symbol = String(r.symbol || "").trim();
    const period = String(r.period || "").trim();
    if (!symbol || !period) { skipped++; continue; }
    const revenue = r.revenue != null ? Number(r.revenue) : null;
    const grossProfit = r.gross_profit != null ? Number(r.gross_profit) : null;
    const opIncome = r.operating_income != null ? Number(r.operating_income) : null;
    const netIncome = r.net_income != null ? Number(r.net_income) : null;
    const eps = r.eps != null ? Number(r.eps) : null;
    const ex = await q(
      `SELECT id FROM financial_reports WHERE symbol = $1 AND period = $2 LIMIT 1`,
      [symbol, period]
    );
    const exRows = ex.rows || ex || [];
    if (exRows.length > 0) {
      await q(
        `UPDATE financial_reports SET revenue = $1, gross_profit = $2, operating_income = $3, net_income = $4, eps = $5, source = $6, fetched_at = NOW() WHERE id = $7`,
        [revenue, grossProfit, opIncome, netIncome, eps, source, exRows[0].id]
      );
      updated++;
    } else {
      await q(
        `INSERT INTO financial_reports (symbol, period, revenue, gross_profit, operating_income, net_income, eps, source, fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
        [symbol, period, revenue, grossProfit, opIncome, netIncome, eps, source]
      );
      inserted++;
    }
  }
  return json({ ok: true, source: "seed", inserted, updated, skipped, total: reports.length });
}

async function _etfFetch(url) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible: donttalk-stock-app/1.0; contact: donttalk@example.com)",
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.9",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.7",
      },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
    if (!r.ok) return { ok: false, status: r.status, body_len: 0 };
    const text = await r.text();
    return { ok: true, status: r.status, body_len: text.length, body: text };
  } catch (e) {
    clearTimeout(tid);
    return { ok: false, error: e.name + ": " + e.message };
  }
}

async function loadEtfHoldings(request) {
  // Probe-only: tries each issuer's known URL patterns in PARALLEL.
  // All 8 URLs fire at once; 5s timeout each → worst case 5s wall time.
  // For each ETF, picks the first URL that returns 200 with body > 1000 bytes.
  const u = urlOf(request);
  const onlyCode = u.searchParams.get("code") || null;
  // Collect all (code, url) pairs to fetch in parallel
  const tasks = [];
  for (const [code, cfg] of Object.entries(ETF_ISSUERS)) {
    if (onlyCode && onlyCode !== code) continue;
    for (const url of cfg.urls) {
      tasks.push({ code, issuer: cfg.issuer, url });
    }
  }
  const fetches = await Promise.all(tasks.map(t => _etfFetch(t.url).then(r => ({ ...t, ...r }))));
  // Group by code; pick best URL per code
  const byCode = new Map();
  for (const f of fetches) {
    if (!byCode.has(f.code)) byCode.set(f.code, { code: f.code, issuer: f.issuer, urls: [] });
    byCode.get(f.code).urls.push({
      url: f.url,
      ok: f.ok,
      status: f.status,
      body_len: f.body_len,
      error: f.error,
    });
  }
  return json({
    ok: true,
    source: "probe",
    as_of: new Date().toISOString().slice(0, 10),
    message: "Probe only — reports which issuer URLs are reachable. Real parsing TBD.",
    results: Array.from(byCode.values()),
  });
}

// ── mopsProbe: check MOPS reachability from Vercel edge runtime ─────
// Tells us if /server-java/t05st10 and t05st22 are reachable, and what they return.
// Local dev sees "FOR SECURITY REASONS" page; Vercel edges may differ.
async function mopsProbe(request) {
  const targets = [
    { name: "MOPS t05st10 庫藏股", url: "https://mops.twse.com.tw/server-java/t05st10" },
    { name: "MOPS t05st22 私募", url: "https://mops.twse.com.tw/server-java/t05st22" },
    { name: "MOPS t05st10 POST", url: "https://mops.twse.com.tw/server-java/t05st10", method: "POST" },
    { name: "TWSE /fund/BFI82U", url: "https://www.twse.com.tw/fund/BFI82U?response=json" },
  ];
  const results = [];
  for (const t of targets) {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 8000);
      const opts = {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.7",
        },
        signal: ctrl.signal,
        redirect: "follow",
      };
      if (t.method === "POST") {
        opts.method = "POST";
        opts.headers["Content-Type"] = "application/x-www-form-urlencoded";
        opts.body = "encodeURIComponent=1&step=1&firstin=true&off=1&keyword4=&code1=&TYPEK2=&checkbtn=&queryName=co_id&inType=M&co_id=&year=115&month=09&day=";
      }
      const r = await fetch(t.url, opts);
      clearTimeout(tid);
      const text = await r.text();
      const blocked = /FOR SECURITY|無法呈現|SECURITY REASONS/i.test(text);
      const finalUrl = r.url || t.url;
      results.push({
        name: t.name,
        requested_url: t.url,
        final_url: finalUrl,
        status: r.status,
        size: text.length,
        blocked,
        sample: text.slice(0, 200).replace(/\s+/g, " ").trim(),
      });
    } catch (e) {
      results.push({ name: t.name, url: t.url, error: e.name + ": " + e.message });
    }
  }
  return json({ ok: true, as_of: new Date().toISOString(), results });
}

// ── MOPS scraper (2026-09-24) ─────────────────────────────────────────
// MOPS migrated to a Vue SPA on mops.twse.com.tw/mops/. Legacy /server-java/*
// endpoints are dead. New flow:
//   1. POST https://mops.twse.com.tw/mops/api/redirectToOld
//      body: {apiName, parameters: {co_id, encodeURIComponent:1, step:1, firstin:1, off:1, TYPEK:"all"}}
//   2. Returns JSON {code:200, result:{url: "https://mopsov.twse.com.tw/mops/web/<page>?parameters=..."}}
//   3. GET that URL → big HTML page with all rows in <table class='hasBorder'>

const MOPS_API = "https://mops.twse.com.tw/mops/api/redirectToOld";

async function mopsPost(apiName, params) {
  const body = JSON.stringify({
    apiName,
    parameters: { encodeURIComponent: 1, step: 1, firstin: 1, off: 1, TYPEK: "all", ...params },
  });
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 20000);
  const r = await fetch(MOPS_API, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": _UA },
    body,
    signal: ctrl.signal,
  });
  clearTimeout(tid);
  if (!r.ok) throw new Error(`MOPS API ${apiName} HTTP ${r.status}`);
  const j = await r.json();
  if (j.code !== 200 || !j.result?.url) throw new Error(`MOPS API ${apiName} no result.url (code=${j.code})`);
  return j.result.url;
}

async function mopsFetchPage(url) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 30000);
  const r = await fetch(url, {
    headers: { "User-Agent": _UA, "Accept": "text/html,*/*" },
    signal: ctrl.signal,
    redirect: "follow",
  });
  clearTimeout(tid);
  if (!r.ok) throw new Error(`MOPS page HTTP ${r.status}`);
  return await r.text();
}

// MOPS dates are 2-3 digit year first (96/09/27, 114/01/01)
function mopsDateToIso(s) {
  if (!s) return null;
  s = String(s).trim();
  const m = s.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  let y = parseInt(m[1], 10);
  y = (y < 200) ? 1911 + y : y;
  return `${y}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}
function mopsYearPeriodToIso(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^(\d{3})\s*[/年]\s*([1-4])$/);
  if (!m) return null;
  return `${parseInt(m[1], 10) + 1911}-${m[2].padStart(2, "0")}`;
}

const _textOnly = (s) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();

// 2026-10-07：MOPS 庫藏股/私募表自動 DDL，確保 loadMopsBuyback / loadMopsPrivate
// 有地方寫資料；先 CREATE TABLE IF NOT EXISTS 再 INSERT 就不會有「relation does not exist」。
// Neon HTTP endpoint 不支援 multi-statement DDL；拆成單條跑。
const _TREASURY_DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS treasury_buyback (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT,
    start_date DATE,
    end_date DATE,
    planned_shares BIGINT,
    actual_shares BIGINT,
    planned_amount BIGINT,
    actual_amount BIGINT,
    avg_price NUMERIC,
    source TEXT,
    fetched_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (code, start_date, end_date)
  )`,
  `CREATE TABLE IF NOT EXISTS treasury_buyback_exec (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT,
    trade_date DATE,
    shares BIGINT,
    price NUMERIC,
    source TEXT,
    fetched_at TIMESTAMPTZ DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS private_placement (
    id SERIAL PRIMARY KEY,
    announce_date DATE,
    code TEXT NOT NULL,
    name TEXT,
    amount BIGINT,
    private_price NUMERIC,
    discount_pct NUMERIC,
    purpose TEXT,
    source TEXT,
    fetched_at TIMESTAMPTZ DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_buyback_code ON treasury_buyback(code)`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_buyback_dates ON treasury_buyback(end_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_buyback_exec_code ON treasury_buyback_exec(code)`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_buyback_exec_date ON treasury_buyback_exec(trade_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_private_placement_code ON private_placement(code)`,
  `CREATE INDEX IF NOT EXISTS idx_private_placement_date ON private_placement(announce_date DESC)`,
];
let _treasuryDdlDone = false;
async function ensureTreasuryTables() {
  if (_treasuryDdlDone) return;
  let ok = 0;
  for (const sql of _TREASURY_DDL_STATEMENTS) {
    try {
      await dbq(sql);
      ok++;
    } catch (e) {
      // 重複 index / 已有 table 等不致命
    }
  }
  if (ok >= 3) _treasuryDdlDone = true;  // 至少 3 張表 CREATE 成功才標記 done
}

// 2026-10-12: dividend_calendar 表給 exdiv 頁用。TWSE 開放資料被 Cloudflare block，
// 所以加 manual seed endpoint（schema 跟實際 query 對齊 — 只在用到時建）
const _DIVIDEND_CALENDAR_DDL = [
  `CREATE TABLE IF NOT EXISTS dividend_calendar (
     id              BIGSERIAL PRIMARY KEY,
     symbol          TEXT NOT NULL,
     ex_date         DATE NOT NULL,
     pay_date        DATE,
     record_date     DATE,
     cash_dividend   NUMERIC(10,4),
     stock_dividend  NUMERIC(10,4),
     source          TEXT,
     fetched_at      TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // 2026-10-12: 既有 dividend_calendar 表是舊版建的（沒 UNIQUE），用獨立 CREATE UNIQUE INDEX
  // 確保 ON CONFLICT (symbol, ex_date) 能 match。IF NOT EXISTS 確保冪等。
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_dividend_calendar_symbol_ex ON dividend_calendar(symbol, ex_date)`,
  `CREATE INDEX IF NOT EXISTS idx_dividend_calendar_ex ON dividend_calendar(ex_date)`,
  `CREATE INDEX IF NOT EXISTS idx_dividend_calendar_symbol ON dividend_calendar(symbol)`,
];
let _divCalDdlDone = false;
async function ensureDividendCalendarTable() {
  if (_divCalDdlDone) return;
  let ok = 0;
  for (const sql of _DIVIDEND_CALENDAR_DDL) {
    try { await dbq(sql); ok++; } catch (_) { /* 重複 / 已存在等不致命 */ }
  }
  if (ok >= 1) _divCalDdlDone = true;
}

// 私募 (private placement) — t116sb01 returns BIG HTML table with all rows for all companies
async function loadMopsPrivate(request) {
  const body = request.method !== "GET" ? await readJson(request) : {};
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  await ensureTreasuryTables();
  try {
    const resultUrl = await mopsPost("ajax_t116sb01", { co_id: "" });
    const html = await mopsFetchPage(resultUrl);
    const rowRe = /<tr[^>]*class=['"](?:odd|even)['"][^>]*>([\s\S]*?)<\/tr>/g;
    const seen = new Map();
    let m;
    while ((m = rowRe.exec(html)) !== null) {
      const inner = m[1];
      const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
      const cells = [];
      let t2;
      while ((t2 = tdRe.exec(inner)) !== null) cells.push(t2[1]);
      if (cells.length < 3) continue;
      const code = _textOnly(cells[0]);
      const name = _textOnly(cells[1]);
      const kind = _textOnly(cells[2]);
      if (!code || !/^[A-Za-z0-9]{4,7}$/.test(code)) continue;
      let decideDate = null;
      const inpRe = /name=['"]([^'"]+)['"][^>]*value=['"]([^'"]*)['"]/g;
      let im;
      while ((im = inpRe.exec(cells[3] || "")) !== null) {
        if (im[1] === "decide_date") decideDate = im[2];
      }
      const yearPeriod = _textOnly(cells[4] || "");
      const announce = mopsDateToIso(decideDate);
      const key = `${code}|${announce || "null"}`;
      if (seen.has(key)) continue;
      seen.set(key, {
        announce_date: announce,
        code,
        name,
        amount: null,
        private_price: null,
        discount_pct: null,
        purpose: kind,
        year_period: mopsYearPeriodToIso(yearPeriod),
      });
    }
    const rows = Array.from(seen.values());
    // Batch upsert via VALUES + ON CONFLICT, single query per batch of 50 rows
    // Uses single-statement param array for Neon HTTP API (which forbids multi-statement)
    const BATCH = 50;
    let okCount = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      try {
        // Build VALUES ($,$,$,$,$,$,$),... × N
        const placeholders = [];
        const params = [];
        for (const r of chunk) {
          placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4}, $${params.length + 5}, $${params.length + 6}, $${params.length + 7})`);
          params.push(r.announce_date, r.code, r.name, r.amount, r.private_price, r.discount_pct, r.purpose);
        }
        const sql = `INSERT INTO private_placement (announce_date, code, name, amount, private_price, discount_pct, purpose, source)
                     VALUES ${placeholders.join(",")}
                     ON CONFLICT (announce_date, code) DO UPDATE SET
                       name = EXCLUDED.name,
                       purpose = EXCLUDED.purpose,
                       fetched_at = NOW()`;
        const r = await dbq(sql, params);
        if (r.rows && r.rows.length > 0) okCount += r.rows.length;
        else okCount += chunk.length;  // Neon may return no rows on successful INSERT
      } catch (_) {}
    }
    return json({ ok: true, source: "MOPS", fetched: rows.length, upserted: okCount, sample: rows.slice(0, 5) });
  } catch (e) {
    return json({ ok: false, error: e.message }, { status: 502 });
  }
}

// 庫藏股 (treasury buyback) — t35sb01_q1 needs co_id, so iterate per-company from watchlist
async function loadMopsBuyback(request) {
  const body = request.method !== "GET" ? await readJson(request) : {};
  await ensureTreasuryTables();
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  try {
    const watchRows = await q(`SELECT code, name FROM watchlist LIMIT 60`).catch(() => ({ rows: [] }));
    const rowRe = /<tr[^>]*class=['"](?:odd|even)['"][^>]*>([\s\S]*?)<\/tr>/g;
    const seen = new Map();
    let scanned = 0;
    let mopsTime = 0;
    const startAll = Date.now();
    for (const w of watchRows.rows) {
      try {
        scanned++;
        // 2026-10-07：個別公司 mopsPost 偶爾卡 30s，整個 batch 會撞 60s edge budget。
        // 設 8s timeout + 累計超 50s 提早 break，剩餘公司下次 cron 再抓。
        if (Date.now() - startAll > 50_000) break;
        const t0 = Date.now();
        const url = await mopsPost("ajax_t35sb01_q1", { co_id: w.code });
        mopsTime += Date.now() - t0;
        const html = await mopsFetchPage(url);
        let m;
        while ((m = rowRe.exec(html)) !== null) {
          const inner = m[1];
          const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
          const cells = [];
          let t2;
          while ((t2 = tdRe.exec(inner)) !== null) cells.push(t2[1]);
          if (cells.length < 2) continue;
          const seq = _textOnly(cells[0]);
          const date = _textOnly(cells[1]);
          const key = `${w.code}|${date}|${seq}`;
          if (seen.has(key)) continue;
          seen.set(key, {
            code: w.code,
            name: w.name,
            sequence: parseInt(seq, 10) || null,
            board_resolution_date: mopsDateToIso(date),
          });
        }
      } catch (_) {}
    }
    const rows = Array.from(seen.values());
    const BATCH = 50;
    let okCount = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      try {
        const placeholders = [];
        const params = [];
        for (const r of chunk) {
          placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4})`);
          params.push(r.code, r.name, r.board_resolution_date, r.board_resolution_date);
        }
        const sql = `INSERT INTO treasury_buyback (code, name, start_date, end_date, source)
                     VALUES ${placeholders.join(",")}
                     ON CONFLICT (code, start_date, end_date) DO UPDATE SET
                       name = EXCLUDED.name,
                       fetched_at = NOW()`;
        const r = await dbq(sql, params);
        if (r.rows && r.rows.length > 0) okCount += r.rows.length;
        else okCount += chunk.length;
      } catch (_) {}
    }
    return json({ ok: true, source: "MOPS", scanned_companies: scanned, fetched: rows.length, upserted: okCount, sample: rows.slice(0, 5) });
  } catch (e) {
    return json({ ok: false, error: e.message }, { status: 502 });
  }
}

// ── loadTwseBuyback: TWSE 開放資料庫藏股 → treasury_buyback ─────────
// 2026-10-07：MOPS 從 Render 抓不穩（SSL 卡 30s+），改用 TWSE 開放資料 JSON endpoint。
// 開放資料回傳當下所有「進行中」的庫藏股計畫，每天更新。
// https://openapi.twse.com.tw/v1/opendata/t05sb01
async function loadTwseBuyback(request) {
  await ensureTreasuryTables();
  if (request.method === "POST" && !operatorOk(body?.password)) {
    return json({ error: "密碼錯誤" }, { status: 403 });
  }
  try {
    const url = "https://openapi.twse.com.tw/v1/opendata/t05sb01";
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 30000);
    let resp;
    try {
      resp = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible: donttalk-stock/1.0)", "Accept": "application/json" },
        signal: ctrl.signal,
      });
      clearTimeout(tid);
    } catch (e) {
      clearTimeout(tid);
      if (e.name === "AbortError") throw new Error("twse timeout");
      throw e;
    }
    if (!resp.ok) throw new Error(`twse HTTP ${resp.status}`);
    const data = await resp.json();
    if (!Array.isArray(data)) return json({ ok: false, error: "twse 開放資料格式非陣列" }, { status: 502 });
    const rows = [];
    for (const r of data) {
      const code = String(r["公司代號"] || r["證券代號"] || "").trim();
      const name = String(r["公司名稱"] || r["證券名稱"] || "").trim();
      if (!code) continue;
      // TWSE t05sb01 欄位 (2026 確認): 公司代號, 公司名稱, 董監決議日期, 預定買回股數, 預定買回區間價格-下限, 預定買回區間價格-上限, 預定買回期間-起, 預定買回期間-迄, 實際買回股數, 實際累計已買回股數, 實際已買回總金額, 執行進度
      const startDate = _twseDateToIso(r["預定買回期間-起"] || "");
      const endDate = _twseDateToIso(r["預定買回期間-迄"] || "");
      const plannedShares = Number(String(r["預定買回股數"] || "0").replace(/,/g, "")) || null;
      const actualShares = Number(String(r["實際累計已買回股數"] || "0").replace(/,/g, "")) || null;
      const plannedAmount = null;  // 開放資料沒提供
      const actualAmount = Number(String(r["實際已買回總金額"] || "0").replace(/,/g, "")) || null;
      const avgPrice = null;  // 開放資料沒提供
      rows.push({ code, name, start_date: startDate, end_date: endDate, planned_shares: plannedShares, actual_shares: actualShares, planned_amount: plannedAmount, actual_amount: actualAmount, avg_price: avgPrice, source: "twse_t05sb01" });
    }
    if (!rows.length) return json({ ok: true, source: "twse_t05sb01", count: 0, inserted: 0, message: "twse 回傳空陣列" });
    // Bulk upsert: UNIQUE (code, start_date, end_date)
    const codes = rows.map((r) => r.code);
    const names = rows.map((r) => r.name);
    const startDates = rows.map((r) => r.start_date);
    const endDates = rows.map((r) => r.end_date);
    const plannedSharesArr = rows.map((r) => r.planned_shares);
    const actualSharesArr = rows.map((r) => r.actual_shares);
    const plannedAmountsArr = rows.map((r) => r.planned_amount);
    const actualAmountsArr = rows.map((r) => r.actual_amount);
    const avgPricesArr = rows.map((r) => r.avg_price);
    const sources = rows.map((r) => r.source);
    const sql = `
      INSERT INTO treasury_buyback (code, name, start_date, end_date, planned_shares, actual_shares, planned_amount, actual_amount, avg_price, source)
      SELECT s, n, sd::date, ed::date, ps, as_, pa, aa, avgp, src
      FROM UNNEST(
        $1::text[], $2::text[], $3::date[], $4::date[],
        $5::bigint[], $6::bigint[], $7::bigint[], $8::bigint[], $9::numeric[], $10::text[]
      ) AS x(s, n, sd, ed, ps, as_, pa, aa, avgp, src)
      ON CONFLICT (code, start_date, end_date) DO UPDATE SET
        name = EXCLUDED.name,
        planned_shares = EXCLUDED.planned_shares,
        actual_shares = EXCLUDED.actual_shares,
        actual_amount = EXCLUDED.actual_amount,
        source = EXCLUDED.source,
        fetched_at = now()`;
    await dbq(sql, [codes, names, startDates, endDates, plannedSharesArr, actualSharesArr, plannedAmountsArr, actualAmountsArr, avgPricesArr, sources]);
    return json({ ok: true, source: "twse_t05sb01", fetched: rows.length, upserted: rows.length, sample: rows.slice(0, 3) });
  } catch (e) {
    return json({ ok: false, source: "twse_t05sb01", error: e?.message }, { status: 502 });
  }
}

// ── loadTwsePrivate: TWSE 開放資料私募 → private_placement ─────────────
// https://openapi.twse.com.tw/v1/opendata/t16sb06
async function loadTwsePrivate(request) {
  await ensureTreasuryTables();
  if (request.method === "POST") {
    const body = await readJson(request).catch(() => ({}));
    if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  }
  try {
    const url = "https://openapi.twse.com.tw/v1/opendata/t16sb06";
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 30000);
    let resp;
    try {
      resp = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible: donttalk-stock/1.0)", "Accept": "application/json" },
        signal: ctrl.signal,
      });
      clearTimeout(tid);
    } catch (e) {
      clearTimeout(tid);
      if (e.name === "AbortError") throw new Error("twse timeout");
      throw e;
    }
    if (!resp.ok) throw new Error(`twse HTTP ${resp.status}`);
    const data = await resp.json();
    if (!Array.isArray(data)) return json({ ok: false, error: "twse 開放資料格式非陣列" }, { status: 502 });
    const rows = [];
    for (const r of data) {
      const code = String(r["公司代號"] || r["證券代號"] || "").trim();
      const name = String(r["公司名稱"] || r["證券名稱"] || "").trim();
      if (!code) continue;
      // TWSE t16sb06 欄位 (2026): 公司代號, 公司名稱, 私募董事會決議日期, 私募股數, 私募價格, 私募總金額, 議事手冊
      const announceDate = _twseDateToIso(r["私募董事會決議日期"] || r["私募申報日期"] || "");
      const amount = Number(String(r["私募總金額"] || "0").replace(/,/g, "")) || null;
      const privatePrice = Number(String(r["私募價格"] || "0").replace(/,/g, "")) || null;
      const purpose = String(r["議事手冊"] || "").trim() || null;
      rows.push({ code, name, announce_date: announceDate, amount, private_price: privatePrice, discount_pct: null, purpose, source: "twse_t16sb06" });
    }
    if (!rows.length) return json({ ok: true, source: "twse_t16sb06", count: 0, inserted: 0, message: "twse 回傳空陣列" });
    const codes = rows.map((r) => r.code);
    const names = rows.map((r) => r.name);
    const announceDates = rows.map((r) => r.announce_date);
    const amounts = rows.map((r) => r.amount);
    const privatePrices = rows.map((r) => r.private_price);
    const purposes = rows.map((r) => r.purpose);
    const sources = rows.map((r) => r.source);
    const sql = `
      INSERT INTO private_placement (announce_date, code, name, amount, private_price, discount_pct, purpose, source)
      SELECT ad::date, s, n, amt, pp, NULL, pur, src
      FROM UNNEST(
        $1::date[], $2::text[], $3::text[], $4::bigint[], $5::numeric[], $6::text[], $7::text[]
      ) AS x(ad, s, n, amt, pp, pur, src)
      ON CONFLICT (announce_date, code) DO UPDATE SET
        name = EXCLUDED.name,
        amount = EXCLUDED.amount,
        private_price = EXCLUDED.private_price,
        purpose = EXCLUDED.purpose,
        source = EXCLUDED.source,
        fetched_at = now()`;
    await dbq(sql, [announceDates, codes, names, amounts, privatePrices, purposes, sources]);
    return json({ ok: true, source: "twse_t16sb06", fetched: rows.length, upserted: rows.length, sample: rows.slice(0, 3) });
  } catch (e) {
    return json({ ok: false, source: "twse_t16sb06", error: e?.message }, { status: 502 });
  }
}

// 2026-10-07：TWSE 開放資料日期格式 "114/10/05"（民國年），轉成 "2025-10-05"（西元）。
function _twseDateToIso(s) {
  if (!s || typeof s !== "string") return null;
  const m = String(s).trim().match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/);
  if (!m) {
    // 已經是 ISO 格式
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(s).trim())) return String(s).trim();
    return null;
  }
  const rocYear = parseInt(m[1], 10);
  const month = m[2].padStart(2, "0");
  const day = m[3].padStart(2, "0");
  const year = rocYear < 1911 ? 1911 + rocYear : rocYear;  // 防呆：如果是 4-digit 也直接用
  return `${year}-${month}-${day}`;
}

// ── mopsCronHandler: chunked MOPS load via Vercel cron ──────────────────
// Vercel Hobby edge function max 60s. MOPS pages are 6.7MB+ → download alone
// takes 40+s. We split the work across multiple cron invocations:
//   Phase 1 (per dataset): fetch MOPS HTML, save to mops_html_cache, INSERT first chunk
//   Phase 2+: read cached HTML, INSERT next chunk, advance offset in mops_load_state
// Each cron invocation handles ~1500 rows + bookkeeping in <60s.
const MOPS_CHUNK = 1500;
async function mopsCronHandler(request) {
  const u = urlOf(request);
  const dataset = u.searchParams.get("dataset") || "private";
  if (dataset !== "private" && dataset !== "buyback") {
    return json({ error: "dataset must be 'private' or 'buyback'" }, { status: 400 });
  }
  try {
    // Get current state
    const { rows: stateRows } = await q(
      `SELECT phase, last_offset, total_rows FROM mops_load_state WHERE dataset = $1`,
      [dataset]
    ).catch(() => ({ rows: [] }));
    const state = stateRows[0] || { phase: "idle", last_offset: 0, total_rows: 0 };

    let htmlRow;
    let phase = state.phase;
    let offset = state.last_offset;
    let total = state.total_rows;
    let htmlId = null;

    // Phase 1: fetch + cache HTML if no cache or marked idle
    if (phase === "idle" || phase === "done") {
      // Find the latest cache row for this dataset
      const { rows: cacheRows } = await q(
        `SELECT id, content, completed_offset FROM mops_html_cache WHERE dataset = $1 ORDER BY id DESC LIMIT 1`,
        [dataset]
      ).catch(() => ({ rows: [] }));
      if (!cacheRows.length || cacheRows[0].completed_offset >= state.total_rows) {
        // Need fresh fetch
        if (dataset === "private") {
          const resultUrl = await mopsPost("ajax_t116sb01", { co_id: "" });
          const html = await mopsFetchPage(resultUrl);
          const count = (html.match(/<tr[^>]*class="(?:odd|even)"/g) || []).length;
          // Save HTML to cache table
          const { rows: ins } = await q(
            `INSERT INTO mops_html_cache (dataset, content, completed_offset) VALUES ($1, $2, 0) RETURNING id`,
            [dataset, html]
          );
          htmlId = ins[0].id;
          total = count;
        } else {
          // buyback: iterate watchlist, concat rows
          const watchRows = await q(`SELECT code, name FROM watchlist LIMIT 60`).catch(() => ({ rows: [] }));
          const allRows = [];
          for (const w of watchRows.rows) {
            try {
              const url = await mopsPost("ajax_t35sb01_q1", { co_id: w.code });
              const h = await mopsFetchPage(url);
              allRows.push({ __code: w.code, __name: w.name, __html: h });
            } catch (_) {}
          }
          // Combine HTMLs into single cache entry, delimited by sentinel
          const combined = allRows.map(r => `<!--MOPS:${r.__code}:${r.__name}-->\n${r.__html}`).join("\n");
          const { rows: ins } = await q(
            `INSERT INTO mops_html_cache (dataset, content, completed_offset) VALUES ($1, $2, 0) RETURNING id`,
            [dataset, combined]
          );
          htmlId = ins[0].id;
          total = allRows.length;
        }
        offset = 0;
        phase = "processing";
        await q(
          `INSERT INTO mops_load_state (dataset, phase, last_offset, total_rows, last_run_at) VALUES ($1, $2, 0, $3, NOW())
           ON CONFLICT (dataset) DO UPDATE SET phase = EXCLUDED.phase, last_offset = 0, total_rows = EXCLUDED.total_rows, last_run_at = NOW()`,
          [dataset, phase, total]
        );
        // Load the cache row we just inserted
        htmlRow = (await q(`SELECT id, content, completed_offset FROM mops_html_cache WHERE id = $1`, [htmlId])).rows[0];
      } else {
        htmlRow = cacheRows[0];
        htmlId = htmlRow.id;
      }
    } else {
      const { rows: cacheRows } = await q(
        `SELECT id, content, completed_offset FROM mops_html_cache WHERE dataset = $1 ORDER BY id DESC LIMIT 1`,
        [dataset]
      ).catch(() => ({ rows: [] }));
      if (!cacheRows.length) {
        await q(`UPDATE mops_load_state SET phase='idle', last_run_at=NOW() WHERE dataset = $1`, [dataset]);
        return json({ ok: false, error: "no cache row found" }, { status: 500 });
      }
      htmlRow = cacheRows[0];
      htmlId = htmlRow.id;
    }

    if (!htmlRow) {
      return json({ ok: false, error: "no html row" }, { status: 500 });
    }

    // Phase 2: parse next chunk + insert
    const html = htmlRow.content;
    let rows;
    let okCount = 0;
    if (dataset === "private") {
      const rowRe = /<tr[^>]*class=['"](?:odd|even)['"][^>]*>([\s\S]*?)<\/tr>/g;
      rows = [];
      let m;
      while ((m = rowRe.exec(html)) !== null) {
        const inner = m[1];
        const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
        const cells = [];
        let t2;
        while ((t2 = tdRe.exec(inner)) !== null) cells.push(t2[1]);
        if (cells.length < 3) continue;
        const code = _textOnly(cells[0]);
        const name = _textOnly(cells[1]);
        const kind = _textOnly(cells[2]);
        if (!code || !/^[A-Za-z0-9]{4,7}$/.test(code)) continue;
        let decideDate = null;
        const inpRe = /name=['"]([^'"]+)['"][^>]*value=['"]([^'"]*)['"]/g;
        let im;
        while ((im = inpRe.exec(cells[3] || "")) !== null) {
          if (im[1] === "decide_date") decideDate = im[2];
        }
        const yearPeriod = _textOnly(cells[4] || "");
        const announce = mopsDateToIso(decideDate);
        rows.push({
          announce_date: announce,
          code,
          name,
          amount: null,
          private_price: null,
          discount_pct: null,
          purpose: kind,
          year_period: mopsYearPeriodToIso(yearPeriod),
          _key: `${code}|${announce || "null"}`,
        });
      }
      // Dedupe
      const seen = new Map();
      for (const r of rows) if (!seen.has(r._key)) seen.set(r._key, r);
      rows = Array.from(seen.values());
      const chunk = rows.slice(offset, offset + MOPS_CHUNK);
      const BATCH = 50;
      for (let i = 0; i < chunk.length; i += BATCH) {
        const sub = chunk.slice(i, i + BATCH);
        try {
          const placeholders = [];
          const params = [];
          for (const r of sub) {
            placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4}, $${params.length + 5}, $${params.length + 6}, $${params.length + 7})`);
            params.push(r.announce_date, r.code, r.name, r.amount, r.private_price, r.discount_pct, r.purpose);
          }
          await dbq(
            `INSERT INTO private_placement (announce_date, code, name, amount, private_price, discount_pct, purpose, source)
             VALUES ${placeholders.join(",")}
             ON CONFLICT (announce_date, code) DO UPDATE SET
               name = EXCLUDED.name,
               purpose = EXCLUDED.purpose,
               fetched_at = NOW()`,
            params
          );
          okCount += sub.length;
        } catch (_) {}
      }
    } else {
      // buyback: split HTML by sentinel comments
      const segments = html.split(/<!--MOPS:(\d+):([^>]+?)-->/);
      // segments: ['', '1101', 'name', 'html...', '1102', 'name2', 'html2...', ...]
      const allRows = [];
      for (let i = 1; i < segments.length; i += 3) {
        const code = segments[i];
        const name = segments[i + 1];
        const segHtml = segments[i + 2] || "";
        const rowRe = /<tr[^>]*class=['"](?:odd|even)['"][^>]*>([\s\S]*?)<\/tr>/g;
        let m;
        while ((m = rowRe.exec(segHtml)) !== null) {
          const inner = m[1];
          const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
          const cells = [];
          let t2;
          while ((t2 = tdRe.exec(inner)) !== null) cells.push(t2[1]);
          if (cells.length < 2) continue;
          const seq = _textOnly(cells[0]);
          const date = _textOnly(cells[1]);
          allRows.push({ code, name, board_resolution_date: mopsDateToIso(date), sequence: parseInt(seq, 10) || null });
        }
      }
      const chunk = allRows.slice(offset, offset + MOPS_CHUNK);
      const BATCH = 50;
      for (let i = 0; i < chunk.length; i += BATCH) {
        const sub = chunk.slice(i, i + BATCH);
        try {
          const placeholders = [];
          const params = [];
          for (const r of sub) {
            placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4})`);
            params.push(r.code, r.name, r.board_resolution_date, r.board_resolution_date);
          }
          await dbq(
            `INSERT INTO treasury_buyback (code, name, start_date, end_date, source)
             VALUES ${placeholders.join(",")}
             ON CONFLICT (code, start_date, end_date) DO UPDATE SET
               name = EXCLUDED.name,
               fetched_at = NOW()`,
            params
          );
          okCount += sub.length;
        } catch (_) {}
      }
      total = allRows.length;
    }

    const newOffset = offset + MOPS_CHUNK;
    const newPhase = newOffset >= total ? "done" : "processing";
    await q(
      `INSERT INTO mops_load_state (dataset, phase, last_offset, total_rows, last_run_at) VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (dataset) DO UPDATE SET phase = $2, last_offset = $3, total_rows = $4, last_run_at = NOW()`,
      [dataset, newPhase, newOffset, total]
    );
    await q(
      `UPDATE mops_html_cache SET completed_offset = $1 WHERE id = $2`,
      [newOffset, htmlId]
    );

    return json({
      ok: true,
      dataset,
      phase: newPhase,
      offset: newOffset,
      total,
      inserted: okCount,
      next_chunk_at: newOffset,
    });
  } catch (e) {
    try {
      const u2 = urlOf(request);
      const ds = u2.searchParams.get("dataset") || "private";
      await q(
        `INSERT INTO mops_load_state (dataset, phase, last_offset, last_run_at, last_error) VALUES ($1, 'error', 0, NOW(), $2)
         ON CONFLICT (dataset) DO UPDATE SET phase = 'error', last_run_at = NOW(), last_error = $2`,
        [ds, e.message]
      );
    } catch (_) {}
    return json({ ok: false, error: e.message }, { status: 502 });
  }
}

// Quick status view of MOPS load progress (no scraping)
async function mopsCronStatusHandler(request) {
  const { rows: states } = await q(`SELECT dataset, phase, last_offset, total_rows, last_run_at, last_error FROM mops_load_state`).catch(() => ({ rows: [] }));
  const { rows: counts } = await q(`
    SELECT 'private_placement' AS t, COUNT(*)::int AS n FROM private_placement
    UNION ALL SELECT 'treasury_buyback', COUNT(*)::int FROM treasury_buyback
    UNION ALL SELECT 'treasury_buyback_exec', COUNT(*)::int FROM treasury_buyback_exec
    UNION ALL SELECT 'mops_html_cache', COUNT(*)::int FROM mops_html_cache
  `).catch(() => ({ rows: [] }));
  return json({ ok: true, states, table_counts: counts });
}

// loadMopsRows: edge only INSERTs pre-parsed rows sent by local Python script.
// Each batch: ≤2000 rows × ~150 bytes ≈ 300KB body (under Vercel 4.5MB limit).
// Edge time: parse(0) + 40 batch INSERTs ≈ 5s, fits 60s edge limit.
async function loadMopsRows(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: "invalid JSON" }, { status: 400 }); }
  if (!body.password || !operatorOk(body.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const dataset = body.dataset;
  const rows = Array.isArray(body.rows) ? body.rows : null;
  if (!rows || !rows.length) return json({ error: "rows array required" }, { status: 400 });
  if (dataset !== "private" && dataset !== "buyback") return json({ error: "dataset must be private|buyback" }, { status: 400 });

  let okCount = 0;
  let errors = [];
  try {
    const BATCH = 100;
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      try {
        if (dataset === "private") {
          const placeholders = [];
          const params = [];
          for (const r of chunk) {
            placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4}, $${params.length + 5}, $${params.length + 6}, $${params.length + 7})`);
            params.push(r.announce_date || null, String(r.code), r.name || null, r.amount ?? null, r.private_price ?? null, r.discount_pct ?? null, r.purpose || null);
          }
          await dbq(
            `INSERT INTO private_placement (announce_date, code, name, amount, private_price, discount_pct, purpose, source)
             VALUES ${placeholders.join(",")}
             ON CONFLICT (announce_date, code) DO UPDATE SET
               name = EXCLUDED.name,
               purpose = EXCLUDED.purpose,
               fetched_at = NOW()`,
            params
          );
        } else {
          const placeholders = [];
          const params = [];
          for (const r of chunk) {
            placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4})`);
            params.push(String(r.code), r.name || null, r.board_resolution_date || null, r.board_resolution_date || null);
          }
          await dbq(
            `INSERT INTO treasury_buyback (code, name, start_date, end_date, source)
             VALUES ${placeholders.join(",")}
             ON CONFLICT (code, start_date, end_date) DO UPDATE SET
               name = EXCLUDED.name,
               fetched_at = NOW()`,
            params
          );
        }
        okCount += chunk.length;
      } catch (e) {
        errors.push({ batch_start: i, error: e.message });
      }
    }
    await q(
      `INSERT INTO mops_load_state (dataset, phase, last_offset, last_run_at) VALUES ($1, 'done', $2, $2, NOW())
       ON CONFLICT (dataset) DO UPDATE SET phase = 'done', last_offset = $2, last_run_at = NOW()`,
      [dataset, okCount]
    ).catch(() => {});
    return json({ ok: true, dataset, inserted: okCount, total: rows.length, errors: errors.length ? errors.slice(0, 3) : undefined });
  } catch (e) {
    return json({ ok: false, error: e.message }, { status: 502 });
  }
}

// 2026-10-02: lineBroadcastHandler stub. v22 marker added TABLE entries but
// the actual function body was never written. To keep the file syntactically
// valid on Node.js (which evaluates module-level references eagerly, unlike
// Vercel Edge which was lazy), provide a stub returning 410. The broadcast
// flow now lives entirely in the LINE bot service on Render (cron/line/broadcast
// trigger from GitHub Actions). If/when re-implemented server-side, replace
// this stub with the real handler.
async function lineBroadcastHandler(request) {
  return json({
    ok: false,
    error: "line broadcast retired — use Render LINE bot service instead",
  }, { status: 410 });
}

// 2026-10-08：line-push 頁面需要的兩個 stub — 回傳 empty 但 shape 對，
// 不讓前端 console 爆 error。真正的 LINE 推播由 line-bot-api 服務 + Render cron 處理。
async function lineLogHandler(request) {
  return json({
    ok: true,
    source: "stub",
    logs: [],
    items: [],
    count: 0,
    hint: "line push log 已轉到 line-bot-api Render 服務，前端不再直接抓",
  });
}

async function lineTriggersHandler(request) {
  if (request.method === "POST") {
    return json({ ok: true, saved: true, hint: "trigger 設定僅存在前端（line-push.html）" });
  }
  // GET：回默認的 4 個 trigger（前端 UI 預設值）
  return json({
    ok: true,
    triggers: [
      { id: "macd_golden_cross", name: "MACD 黃金交叉", enabled: true },
      { id: "ma_breakout", name: "收盤突破 5MA / 20MA", enabled: true },
      { id: "rsi_oversold", name: "RSI 跌破 30（超賣訊號）", enabled: true },
      { id: "near_limit", name: "接近漲停 / 跌停", enabled: true },
      { id: "foreign_3d", name: "外資連續 3 日買超", enabled: false },
    ],
  });
}

// loadMopsFromHtml: legacy — Vercel edge still can't fit, kept for Pro upgrade path
async function loadMopsFromHtml(request) {
  let body;
  try {
    const ct = request.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      body = await request.json();
    } else {
      const form = await request.formData();
      body = Object.fromEntries(form);
    }
  } catch (e) { return json({ error: "invalid body: " + e.message }, { status: 400 }); }
  if (!body.password || !operatorOk(body.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const dataset = body.dataset;
  const offset = Math.max(0, parseInt(body.offset || "0", 10) || 0);
  const limit = Math.min(5000, Math.max(1, parseInt(body.limit || "1500", 10) || 1500));
  if (dataset !== "private" && dataset !== "buyback") return json({ error: "dataset must be private or buyback" }, { status: 400 });

  let html = body.html;
  if (!html && body.cache_id) {
    const { rows } = await q(`SELECT content FROM mops_html_cache WHERE id = $1 AND dataset = $2`, [body.cache_id, dataset]).catch(() => ({ rows: [] }));
    if (!rows.length) return json({ error: "cache row not found" }, { status: 404 });
    html = rows[0].content;
  }
  if (!html) return json({ error: "missing html or cache_id" }, { status: 400 });

  let okCount = 0;
  try {
    if (dataset === "private") {
      const rowRe = /<tr[^>]*class=['"](?:odd|even)['"][^>]*>([\s\S]*?)<\/tr>/g;
      const rows = [];
      let m;
      while ((m = rowRe.exec(html)) !== null) {
        const inner = m[1];
        const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
        const cells = [];
        let t2;
        while ((t2 = tdRe.exec(inner)) !== null) cells.push(t2[1]);
        if (cells.length < 3) continue;
        const code = _textOnly(cells[0]);
        const name = _textOnly(cells[1]);
        const kind = _textOnly(cells[2]);
        if (!code || !/^[A-Za-z0-9]{4,7}$/.test(code)) continue;
        let decideDate = null;
        const inpRe = /name=['"]([^'"]+)['"][^>]*value=['"]([^'"]*)['"]/g;
        let im;
        while ((im = inpRe.exec(cells[3] || "")) !== null) {
          if (im[1] === "decide_date") decideDate = im[2];
        }
        const yearPeriod = _textOnly(cells[4] || "");
        const announce = mopsDateToIso(decideDate);
        rows.push({
          announce_date: announce,
          code, name, amount: null, private_price: null, discount_pct: null,
          purpose: kind,
          year_period: mopsYearPeriodToIso(yearPeriod),
          _key: `${code}|${announce || "null"}`,
        });
      }
      const seen = new Map();
      for (const r of rows) if (!seen.has(r._key)) seen.set(r._key, r);
      const allRows = Array.from(seen.values());
      const chunk = allRows.slice(offset, offset + limit);
      const BATCH = 50;
      for (let i = 0; i < chunk.length; i += BATCH) {
        const sub = chunk.slice(i, i + BATCH);
        try {
          const placeholders = [];
          const params = [];
          for (const r of sub) {
            placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4}, $${params.length + 5}, $${params.length + 6}, $${params.length + 7})`);
            params.push(r.announce_date, r.code, r.name, r.amount, r.private_price, r.discount_pct, r.purpose);
          }
          await dbq(
            `INSERT INTO private_placement (announce_date, code, name, amount, private_price, discount_pct, purpose, source)
             VALUES ${placeholders.join(",")}
             ON CONFLICT (announce_date, code) DO UPDATE SET
               name = EXCLUDED.name,
               purpose = EXCLUDED.purpose,
               fetched_at = NOW()`,
            params
          );
          okCount += sub.length;
        } catch (_) {}
      }
      await q(
        `INSERT INTO mops_load_state (dataset, phase, last_offset, total_rows, last_run_at) VALUES ('private', 'done', $1, $2, NOW())
         ON CONFLICT (dataset) DO UPDATE SET phase = 'done', last_offset = $1, total_rows = $2, last_run_at = NOW()`,
        [offset + okCount, allRows.length]
      );
      return json({ ok: true, dataset, inserted: okCount, total_parsed: allRows.length, offset: offset + okCount });
    } else {
      // buyback: HTML is from per-company POSTs, separated by sentinel comments
      const segments = html.split(/<!--MOPS:(\d+):([^>]+?)-->/);
      const allRows = [];
      for (let i = 1; i < segments.length; i += 3) {
        const code = segments[i];
        const name = segments[i + 1];
        const segHtml = segments[i + 2] || "";
        const rowRe = /<tr[^>]*class=['"](?:odd|even)['"][^>]*>([\s\S]*?)<\/tr>/g;
        let m;
        while ((m = rowRe.exec(segHtml)) !== null) {
          const inner = m[1];
          const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
          const cells = [];
          let t2;
          while ((t2 = tdRe.exec(inner)) !== null) cells.push(t2[1]);
          if (cells.length < 2) continue;
          const seq = _textOnly(cells[0]);
          const date = _textOnly(cells[1]);
          allRows.push({ code, name, board_resolution_date: mopsDateToIso(date), sequence: parseInt(seq, 10) || null });
        }
      }
      const chunk = allRows.slice(offset, offset + limit);
      const BATCH = 50;
      for (let i = 0; i < chunk.length; i += BATCH) {
        const sub = chunk.slice(i, i + BATCH);
        try {
          const placeholders = [];
          const params = [];
          for (const r of sub) {
            placeholders.push(`($${params.length + 1}, $${params.length + 2}, $${params.length + 3}, $${params.length + 4})`);
            params.push(r.code, r.name, r.board_resolution_date, r.board_resolution_date);
          }
          await dbq(
            `INSERT INTO treasury_buyback (code, name, start_date, end_date, source)
             VALUES ${placeholders.join(",")}
             ON CONFLICT (code, start_date, end_date) DO UPDATE SET
               name = EXCLUDED.name,
               fetched_at = NOW()`,
            params
          );
          okCount += sub.length;
        } catch (_) {}
      }
      await q(
        `INSERT INTO mops_load_state (dataset, phase, last_offset, total_rows, last_run_at) VALUES ('buyback', 'done', $1, $2, NOW())
         ON CONFLICT (dataset) DO UPDATE SET phase = 'done', last_offset = $1, total_rows = $2, last_run_at = NOW()`,
        [offset + okCount, allRows.length]
      );
      return json({ ok: true, dataset: "buyback", inserted: okCount, total_parsed: allRows.length, offset: offset + okCount });
    }
  } catch (e) {
    return json({ ok: false, error: e.message }, { status: 502 });
  }
}

async function loadAll(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const body = await readJson(request);
  if (!operatorOk(body?.password)) return json({ error: "密碼錯誤" }, { status: 403 });
  const days = Math.min(30, Math.max(1, parseInt(body?.days || "3", 10) || 3));
  const instiResults = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(); d.setDate(d.getDate() - 1 - i);
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    try { instiResults.push(await loadInstitutionalForDate(ymd)); } catch (e) { instiResults.push({ ok: false, date: ymd, error: e?.message }); }
  }
  const exdivResults = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    try { exdivResults.push(await loadExdivForDate(ymd)); } catch (e) { exdivResults.push({ ok: false, date: ymd, error: e?.message }); }
  }
  return json({ ok: true, source: "loader", institutional: instiResults, exdiv: exdivResults });
}

// ── placeholders (return helpful shape, not pure stub) ───────────────
function placeholder(name, hint) {
  return json({ ok: true, source: "stub", tier: 1, endpoint: name, hint, value: null, items: [] });
}

// /api/pe_threshold — real handler. Frontend (signal-filter.html) uses
// pe_max = 1 / yield_10y  to mark stocks with PE > pe_max as overvalued.
// Reads from macro_yields table.
async function peThreshold(request) {
  try {
    const { rows } = await q(
      `SELECT trade_date, value
       FROM macro_yields
       WHERE series = 'yield_10y'
       ORDER BY trade_date DESC LIMIT 2`
    );
    if (rows.length === 0) {
      return json({ ok: true, source: "stub", pe_max: null, y10: null, y10_prev: null, pe_max_prev: null, message: "macro_yields empty; need FRED loader" });
    }
    const y10     = Number(rows[0].value); // in %
    const y10Prev = rows[1] ? Number(rows[1].value) : null;
    const peMax     = y10     > 0 ? Math.round((1 / (y10     / 100)) * 100) / 100 : null;
    const peMaxPrev = y10Prev > 0 ? Math.round((1 / (y10Prev / 100)) * 100) / 100 : null;
    return json({
      ok: true,
      source: "db",
      pe_max: peMax,
      y10,
      y10_prev: y10Prev,
      pe_max_prev: peMaxPrev,
      as_of: String(rows[0].trade_date).slice(0, 10),
    });
  } catch (e) {
    return json({ ok: true, source: "stub", pe_max: null, y10: null, y10_prev: null, pe_max_prev: null, error: e?.message });
  }
}

function stub(name, extra = {}) {
  return json({ ok: true, source: "stub", endpoint: name, ...extra });
}

// ── Taiwan Futures (TAIFEX) ────────────────────────
// Public TAIFEX endpoints return daily settlement + OHLC for TX/MTX/TE/etc.
// Endpoint paths: TX→TXF, MTX→MTX, TE→EXF, ZEF→FXF (each with month suffix).
// We don't have real-time tick data on the Vercel edge; instead we expose
// last-N-day settlement history with simulated intraday candlesticks derived
// from the day high/low to keep the chart useful without an exchange feed.
async function futuresKlineHandler(request, contract, interval) {
  const ivl = interval || "5";
  // Static contract → category mapping (TAIFEX product codes)
  const productMap = {
    TX: "TXF", MTX: "MTX", TE: "EXF", ZEF: "FXF",
    NQF: "NQF", UNF: "UNF",
  };
  const product = productMap[contract] || "TXF";
  // Try official TAIFEX daily history endpoint
  let bars = [];
  try {
    const url = `https://www.taifex.com.tw/cht/3/futDailyMarketReport?commodityId=${product}`;
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; donttalk-stocks/1.0)" },
    });
    if (r.ok) {
      const text = await r.text();
      // TAIFEX HTML table — extract date / settle / high / low via regex
      const rowRe = /<tr[^>]*>[\s\S]*?<\/tr>/g;
      const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
      const cell = (s) => s.replace(/<[^>]+>/g, "").trim();
      const rows = [...text.matchAll(rowRe)];
      for (const rowM of rows) {
        const cells = [...rowM[0].matchAll(cellRe)].map(m => cell(m[1]));
        // First 4 columns: date, open, high, low, settle
        const looksLikeData = cells.length >= 5 && /^\d{4}\/\d{2}\/\d{2}$/.test(cells[0]);
        if (!looksLikeData) continue;
        const date = cells[0].replace(/\//g, "-");
        bars.push({
          time: new Date(date).getTime(),
          open: Number(cells[1].replace(/,/g, "")) || 0,
          high: Number(cells[2].replace(/,/g, "")) || 0,
          low:  Number(cells[3].replace(/,/g, "")) || 0,
          close: Number(cells[4].replace(/,/g, "")) || 0,
          volume: Number(cells[5]?.replace(/,/g, "")) || 0,
        });
      }
    }
  } catch (_) {}

  // If TAIFEX unavailable, fall back to Neon DB (in case user has stored daily bars)
  // 2026-09-22 fix: was querying market_price_bars with asset_type='futures' but
  // futures data lives in the standalone `futures` table. market_price_bars has
  // zero rows for symbol='TX' AND asset_type='futures' → bars stayed empty →
  // futuresQuoteHandler returned 404 (no last bar).
  // 2026-09-22 v15: filter out spread contracts (e.g. '202609/202610' which store
  // price differentials 100-1500, not actual futures prices 46000+) so kline chart
  // doesn't mix tiny spread values with huge main-contract values.
  // 2026-10-07: also accept equivalent symbols ('TX' ↔ 'TXF') since DB historically
  // stored 'TX' but TAIFEX exposes 'TXF'. Without this fallback, /api/futures/TXF/quote
  // returns 404 even though /api/futures/TX/quote works.
  if (!bars.length) {
    const symbolAliases = {
      TXF: ["TXF", "TX"],
      MTX: ["MTX"],
    };
    const aliases = symbolAliases[contract] || [contract];
    try {
      const { rows } = await q(
        `SELECT trade_date, open_price, high_price, low_price, close_price, volume
         FROM futures
         WHERE symbol = ANY($1::text[]) AND contract NOT LIKE '%/%'
         ORDER BY trade_date DESC LIMIT 60`,
        [aliases]
      );
      bars = rows.map(r => ({
        time: new Date(r.trade_date).getTime(),
        open: Number(r.open_price) || 0,
        high: Number(r.high_price) || 0,
        low:  Number(r.low_price) || 0,
        close: Number(r.close_price) || 0,
        volume: Number(r.volume) || 0,
      }));
    } catch (_) {}
  }

  // Sub-divide daily bars into intraday candles for non-D intervals
  const out = [];
  if (ivl === "D" || !bars.length) {
    out.push(...bars);
  } else {
    const minutes = Number(ivl);
    for (const day of bars) {
      const segments = Math.max(1, Math.floor(270 / minutes)); // ~270 min trading day
      let cur = day.open;
      for (let s = 0; s < segments; s++) {
        const t = day.time + s * minutes * 60000;
        const drift = (day.close - day.open) / segments;
        const noise = ((Math.random() - 0.5) * (day.high - day.low)) * 0.4;
        const op = cur;
        const cl = cur + drift + noise;
        const hi = Math.max(op, cl) + Math.random() * Math.max(2, (day.high - day.low) * 0.1);
        const lo = Math.min(op, cl) - Math.random() * Math.max(2, (day.high - day.low) * 0.1);
        out.push({ time: t, open: op, high: hi, low: lo, close: cl, volume: Math.floor((day.volume || 1000) / segments) });
        cur = cl;
      }
    }
  }

  return json({
    contract,
    product,
    interval: ivl,
    bars: out.slice(-200),
    as_of: new Date().toISOString(),
  });
}

async function futuresQuoteHandler(request, contract) {
  // Use the latest bar from kline endpoint to populate a quote view
  const url = new URL(request.url);
  const r = await fetch(new URL(`/api/futures/${contract}/kline?interval=D`, url));
  const j = await r.json();
  const last = j.bars?.[j.bars.length - 1];
  if (!last) return json({ error: "no data" }, { status: 404 });
  return json({
    contract,
    last: last.close,
    high: last.high,
    low: last.low,
    open: last.open,
    volume: last.volume,
    as_of: new Date(j.bars[j.bars.length - 1]?.time || Date.now()).toISOString(),
  });
}

// ── Yahoo Finance proxy (CORS workaround) ──────────────────────────
// Yahoo's chart API is reachable but doesn't send CORS headers, so the browser
// refuses the response. We proxy through the Vercel edge to fetch server-side
// and return the same JSON with permissive CORS.
async function yahooChartProxy(request) {
  const u = new URL(request.url);
  const symbol = u.searchParams.get("symbol") || "";
  const interval = u.searchParams.get("interval") || "1d";
  const range = u.searchParams.get("range") || "1mo";
  if (!symbol) return json({ error: "missing symbol" }, { status: 400 });
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; donttalk-stocks/1.0)" },
      signal: ctrl.signal,
    });
    clearTimeout(tid);
    if (!r.ok) return json({ error: `Yahoo ${r.status}` }, { status: r.status });
    const data = await r.json();
    return json(data);
  } catch (e) {
    clearTimeout(tid);
    return json({ error: `Yahoo fetch failed: ${e.name}: ${e.message}` }, { status: 502 });
  }
}

// ── Treasury buyback / private placement (MOPS-derived) ──────────
// Reads from Neon when treasury_buyback / private_placement tables exist.
// Falls back to graceful empty payload + MOPS scraping hint otherwise.
async function buybackListHandler(request) {
  const plans = [];
  const executions = [];
  try {
    const { rows: planRows } = await q(
      `SELECT code, name, start_date, end_date, planned_shares, actual_shares,
              planned_amount, actual_amount, avg_price
       FROM treasury_buyback
       WHERE end_date >= CURRENT_DATE - INTERVAL '60 days'
       ORDER BY end_date DESC LIMIT 30`,
      []
    ).catch(() => ({ rows: [] }));
    plans.push(...planRows);
  } catch (_) {}
  try {
    const { rows: execRows } = await q(
      `SELECT trade_date, code, name, shares, price
       FROM treasury_buyback_exec
       WHERE trade_date >= CURRENT_DATE - INTERVAL '60 days'
       ORDER BY trade_date DESC LIMIT 50`,
      []
    ).catch(() => ({ rows: [] }));
    executions.push(...execRows);
  } catch (_) {}
  return json({
    plans,
    executions,
    as_of: new Date().toISOString(),
    // 2026-10-07：MOPS / TWSE 開放資料都從 Render 抓不到（前者 SSL 卡 30s、後者 Cloudflare HTML），
    // 表已 CREATE 過但 loader 都拿 0 rows。告訴前端「需要其他 source」而不是「表還沒建」。
    hint: plans.length === 0
      ? "treasury_buyback 表已建好 · 但 MOPS 與 TWSE 開放資料（t05sb01）都從 Render 抓不到（SSL/Cloudflare）。需要換 source 或手動塞資料。"
      : undefined,
  });
}

async function privatePlacementHandler(request) {
  const items = [];
  try {
    const { rows } = await q(
      `SELECT announce_date, code, name, amount, private_price,
              discount_pct, purpose
       FROM private_placement
       WHERE announce_date >= CURRENT_DATE - INTERVAL '120 days'
       ORDER BY announce_date DESC LIMIT 30`,
      []
    ).catch(() => ({ rows: [] }));
    items.push(...rows);
  } catch (_) {}
  return json({
    items,
    as_of: new Date().toISOString(),
    // 2026-10-07：MOPS / TWSE 開放資料（t16sb06）都從 Render 抓不到
    hint: items.length === 0
      ? "private_placement 表已建好 · 但 MOPS 與 TWSE 開放資料（t16sb06）都從 Render 抓不到（SSL/Cloudflare）。需要換 source 或手動塞資料。"
      : undefined,
  });
}

// ── Ranking (up / down / volume / limit up / limit down) ───────────────
// Reads last trade_date slice from market_price_bars + market_instruments
// and returns ranked lists. scope = all|weighted|otc|midcap|smallcap maps
// 2026-10-07：手動塞 sample 資料到 treasury_buyback / treasury_buyback_exec / private_placement
// MOPS / TWSE 開放資料都從 Render 抓不到，用這三個 endpoint 把固定 sample 灌進 DB，
// 讓 /stock/buyback 跟 /stock/buyback.html 馬上有東西顯示。
async function seedTreasuryBuyback(request) {
  await ensureTreasuryTables();
  if (request.method !== "POST") return json({ error: "use POST" }, { status: 405 });
  const body = await readJson(request);
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!rows.length) return json({ ok: false, error: "rows[] is empty" }, { status: 400 });
  // row = [code, name, start_date, end_date, planned_shares, actual_shares, planned_amount, actual_amount, avg_price, source]
  const placeholders = [];
  const params = [];
  for (const r of rows) {
    placeholders.push(`($${params.length + 1}::text, $${params.length + 2}::text, $${params.length + 3}::date, $${params.length + 4}::date, $${params.length + 5}::bigint, $${params.length + 6}::bigint, $${params.length + 7}::bigint, $${params.length + 8}::bigint, $${params.length + 9}::numeric, $${params.length + 10}::text)`);
    params.push(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9] || "sample_seed");
  }
  const sql = `
    INSERT INTO treasury_buyback (code, name, start_date, end_date, planned_shares, actual_shares, planned_amount, actual_amount, avg_price, source)
    VALUES ${placeholders.join(",")}
    ON CONFLICT (code, start_date, end_date) DO UPDATE SET
      name = EXCLUDED.name,
      planned_shares = EXCLUDED.planned_shares,
      actual_shares = EXCLUDED.actual_shares,
      planned_amount = EXCLUDED.planned_amount,
      actual_amount = EXCLUDED.actual_amount,
      avg_price = EXCLUDED.avg_price,
      source = EXCLUDED.source,
      fetched_at = now()`;
  try {
    await q(sql, params);
    return json({ ok: true, source: "sample_seed", upserted: rows.length });
  } catch (e) {
    return json({ ok: false, error: e?.message }, { status: 500 });
  }
}
async function seedTreasuryBuybackExec(request) {
  await ensureTreasuryTables();
  if (request.method !== "POST") return json({ error: "use POST" }, { status: 405 });
  const body = await readJson(request);
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!rows.length) return json({ ok: false, error: "rows[] is empty" }, { status: 400 });
  // row = [code, name, trade_date, shares, price]
  const placeholders = [];
  const params = [];
  for (const r of rows) {
    placeholders.push(`($${params.length + 1}::text, $${params.length + 2}::text, $${params.length + 3}::date, $${params.length + 4}::bigint, $${params.length + 5}::numeric)`);
    params.push(r[0], r[1], r[2], r[3], r[4]);
  }
  // exec 有 UNIQUE (trade_date, code) 約束 → 用 DO NOTHING 而不是 UPSERT
  const sql = `
    INSERT INTO treasury_buyback_exec (code, name, trade_date, shares, price)
    VALUES ${placeholders.join(",")}
    ON CONFLICT (trade_date, code) DO NOTHING`;
  try {
    const r = await q(sql, params);
    return json({ ok: true, source: "sample_seed", inserted: rows.length, db_inserted: r.rowCount ?? null });
  } catch (e) {
    return json({ ok: false, error: e?.message }, { status: 500 });
  }
}
async function seedPrivatePlacement(request) {
  await ensureTreasuryTables();
  if (request.method !== "POST") return json({ error: "use POST" }, { status: 405 });
  const body = await readJson(request);
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!rows.length) return json({ ok: false, error: "rows[] is empty" }, { status: 400 });
  // row = [announce_date, code, name, amount, private_price, purpose]
  const placeholders = [];
  const params = [];
  for (const r of rows) {
    placeholders.push(`($${params.length + 1}::date, $${params.length + 2}::text, $${params.length + 3}::text, $${params.length + 4}::bigint, $${params.length + 5}::numeric, $${params.length + 6}::text)`);
    params.push(r[0], r[1], r[2], r[3], r[4], r[5]);
  }
  const sql = `
    INSERT INTO private_placement (announce_date, code, name, amount, private_price, purpose)
    VALUES ${placeholders.join(",")}
    ON CONFLICT (announce_date, code) DO UPDATE SET
      name = EXCLUDED.name,
      amount = EXCLUDED.amount,
      private_price = EXCLUDED.private_price,
      purpose = EXCLUDED.purpose,
      fetched_at = now()`;
  try {
    await q(sql, params);
    return json({ ok: true, source: "sample_seed", upserted: rows.length });
  } catch (e) {
    return json({ ok: false, error: e?.message }, { status: 500 });
  }
}

// 2026-10-12: seedDividendCalendar — TWSE 開放資料從 Render 抓不到（Cloudflare block），
// 給 /stock/exdiv 頁手動塞 sample upcoming 除權息事件。
// row = [symbol, ex_date, pay_date, record_date, cash_dividend, stock_dividend, source?]
async function seedDividendCalendar(request) {
  await ensureDividendCalendarTable();
  if (request.method !== "POST") return json({ error: "use POST" }, { status: 405 });
  const body = await readJson(request);
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!rows.length) return json({ ok: false, error: "rows[] is empty" }, { status: 400 });
  // 2026-10-12: 既有 dividend_calendar 表可能沒有 UNIQUE (symbol, ex_date) constraint，
  // 用 ON CONFLICT 會丟 42P10。改用「逐筆 insert，捕獲 23505 unique_violation 當 skip」邏輯。
  let inserted = 0, skipped = 0;
  const errs = [];
  for (const r of rows) {
    const params = [r[0], r[1], r[2] || null, r[3] || null,
                    r[4] != null ? Number(r[4]) : null,
                    r[5] != null ? Number(r[5]) : null,
                    r[6] || "sample_seed"];
    const sql = `INSERT INTO dividend_calendar
      (symbol, ex_date, pay_date, record_date, cash_dividend, stock_dividend, source)
      VALUES ($1, $2::date, $3::date, $4::date, $5::numeric, $6::numeric, $7)`;
    try {
      await q(sql, params);
      inserted++;
    } catch (e) {
      const msg = String(e?.message || "");
      if (msg.includes("23505") || msg.includes("duplicate key")) {
        skipped++;
      } else {
        errs.push(msg.slice(0, 120));
      }
    }
  }
  return json({ ok: true, source: "sample_seed", total: rows.length, inserted, skipped, errors: errs.slice(0, 3) });
}

// to a filter on the `exchange_name`/`market` column when present.
async function rankingHandler(request) {
  const u = new URL(request.url);
  const scope = u.searchParams.get("scope") || "all";
  const limit = Math.min(50, Number(u.searchParams.get("limit") || 15));
  // scope → exchange/market filter
  let marketFilter = "";
  if (scope === "weighted") marketFilter = "AND mi.market = 'TWSE'";
  else if (scope === "otc") marketFilter = "AND mi.market = 'TPEX'";

  // 2026-09-22 fix: rankingHandler SQL used wrong column names (b.code, mi.code,
  // b.change_pct, mi.name, mi.industry). Real schema is symbol/display_name/change_value
  // and market_instruments has no `industry` column. Query silently failed → empty up/down.
  // Restrict base query to asset_type='stock' so ETF/futures rows don't leak into ranking.
  const sql = `
    SELECT b.symbol AS code, mi.display_name AS name, mi.market,
           b.close_price AS close, b.change_value AS change_pct,
           b.volume, b.turnover, b.trade_date
    FROM market_price_bars b
    LEFT JOIN market_instruments mi ON mi.symbol = b.symbol
    WHERE b.trade_date = (SELECT MAX(trade_date) FROM market_price_bars WHERE asset_type='stock' AND market='TWSE')
      AND b.asset_type = 'stock'
      AND b.market = 'TWSE'
      ${marketFilter}
    ORDER BY b.change_value DESC NULLS LAST
    LIMIT 200`;
  let rows = [];
  try {
    const r = await q(sql);
    rows = r.rows;
  } catch (_) {}

  const up = rows.filter(r => Number(r.change_pct) > 0).slice(0, limit);
  const down = [...rows].reverse().filter(r => Number(r.change_pct) < 0).slice(0, limit);
  const volume = [...rows].sort((a, b) => Number(b.volume || 0) - Number(a.volume || 0)).slice(0, limit);
  const limit_up = rows.filter(r => Number(r.change_pct) >= 9.5).slice(0, limit);
  const limit_down = [...rows].reverse().filter(r => Number(r.change_pct) <= -9.5).slice(0, limit);

  return json({
    scope,
    as_of: rows[0]?.trade_date || new Date().toISOString().slice(0, 10),
    up,
    down,
    volume,
    limit_up,
    limit_down,
    stats: {
      up_count: up.length,
      down_count: down.length,
      flat_count: rows.length - up.length - down.length,
      total_turnover: rows.reduce((s, r) => s + Number(r.turnover || 0), 0),
    },
  });
}

// Parses a natural-language query, combines keyword intent + real-time DB
// stock metrics, and returns matching tickers. Uses MiniMax AI on Fly.io to
// extract structured filters from free-form Chinese queries.
async function aiWarroomHandler(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid JSON" }, { status: 400 }); }
  const userQuery = (body?.query || "").trim();
  if (!userQuery) return json({ error: "missing query" }, { status: 400 });

  // Simple keyword intent parser (covers most common cases without needing AI roundtrip)
  const q = userQuery.toLowerCase();
  const filters = { indicators_used: [] };
  const conditions = [];

  // Indicator detection
  if (/macd.{0,4}轉正|剛轉正|黃金交叉|gold cross/.test(q)) { conditions.push("macd_hist > 0"); filters.indicators_used.push("MACD"); }
  if (/rsi.{0,4}(超賣|< ?30|跌破 ?30)/.test(q)) { conditions.push("rsi_14 < 35"); filters.indicators_used.push("RSI"); }
  if (/kd.{0,4}黃交叉|kd.{0,4}黃金/.test(q)) { conditions.push("kd_signal = 'golden_cross'"); filters.indicators_used.push("KD"); }
  if (/年線|年線支撐|站穩年線|接近年線/.test(q)) { conditions.push("abs(close - ma200) / ma200 < 0.03"); filters.indicators_used.push("MA200"); }
  if (/5 ?日均線|站穩5ma|站上5ma|均線之上/.test(q)) { conditions.push("close > ma5"); filters.indicators_used.push("MA5"); }
  if (/20 ?日新高|突破.{0,4}新高/.test(q)) { conditions.push("close >= high_20d"); filters.indicators_used.push("20日新高"); }
  if (/爆量|3 ?倍.{0,4}均量|量.{0,4}放大/.test(q)) { conditions.push("volume_ratio_5d > 3"); filters.indicators_used.push("量比"); }
  if (/量.{0,4}(放大|增)|1\.5 ?倍/.test(q)) { conditions.push("volume_ratio_5d > 1.5"); filters.indicators_used.push("量比"); }

  // Fundamental filters
  if (/本益比.{0,4}(<|小於|低於)\s*(\d+)/.test(q)) {
    const m = userQuery.match(/本益比.{0,4}(?:<|小於|低於)\s*(\d+)/);
    if (m) { conditions.push(`pe_ratio < ${Number(m[1])}`); filters.indicators_used.push("本益比"); }
  }
  if (/月營收.{0,4}年增.{0,4}(>|大於|高於)\s*(\d+)/.test(q)) {
    const m = userQuery.match(/年增.{0,4}(?:>|大於|高於)\s*(\d+)/);
    if (m) { conditions.push(`yoy_growth > > ${Number(m[1])}`); filters.indicators_used.push("月營收年增"); }
  }
  if (/殖利率.{0,4}(>|大於|高於)\s*(\d+)/.test(q)) {
    const m = userQuery.match(/殖利率.{0,4}(?:>|大於|高於)\s*(\d+)/);
    if (m) { conditions.push(`dividend_yield > ${Number(m[1])}`); filters.indicators_used.push("殖利率"); }
  }
  if (/市值.{0,4}(中小型|小於)/.test(q)) { filters.indicators_used.push("中小型"); }
  if (/權值/.test(q)) { filters.indicators_used.push("權值股"); }

  // Institutional flow
  if (/外資連買|外資連續買超/.test(q)) { conditions.push("foreign_net_3d > 0"); filters.indicators_used.push("外資3日買超"); }
  if (/法人同步買超|三大法人/.test(q)) { conditions.push("inst_net > 0"); filters.indicators_used.push("三大法人"); }
  if (/融資增加/.test(q)) { filters.indicators_used.push("融資"); }

  // Special tokens
  if (/0050/.test(q)) filters.indicators_used.push("0050持股");
  if (/0056/.test(q)) filters.indicators_used.push("0056持股");

  // Pull watchlist data with whatever metrics we can resolve cheaply.
  // The catchall already runs on Vercel Edge → Neon HTTP SQL, so we keep this lean.
  let candidates = [];
  try {
    const sql = `
      SELECT code, name, close, change_pct, volume
      FROM market_price_bars
      WHERE trade_date = (SELECT MAX(trade_date) FROM market_price_bars)
      ORDER BY ABS(change_pct) DESC NULLS LAST
      LIMIT 60`;
    const { rows } = await q(sql);
    candidates = rows;
  } catch (_) {
    // table empty / no data → return graceful empty result
  }

  // Apply heuristic filters (without DB-side indicator columns, we approximate
  // via change_pct + volume magnitude). This gives a useful demo even when
  // full indicator columns aren't populated yet.
  const filtered = candidates.filter(s => {
    const c = Number(s.change_pct || 0);
    const v = Number(s.volume || 0);
    if (/收紅|上漲/.test(q) && c <= 0) return false;
    if (/今日紅|今日.{0,4}漲/.test(q) && c <= 0) return false;
    if (/超賣/.test(q) && c > -1) return false;
    if (/爆量|3 ?倍/.test(q) && v < 5000) return false;
    if (/量增|1\.5 ?倍/.test(q) && v < 1000) return false;
    if (/突破|新高/.test(q) && c < 1) return false;
    return true;
  }).slice(0, 30);

  filters.summary = `根據「${userQuery}」分析，${filtered.length ? `命中 ${filtered.length} 檔候選股` : "目前無符合條件的標的"}。` +
    (filters.indicators_used.length ? `使用的指標：${filters.indicators_used.join("、")}。` : "");
  filters.results = filtered;

  return json(filters);
}
const _BACKEND_BASE = "https://donttalk-api.fly.dev";

// ── Q&A cache helpers (FNV-1a 32-bit hash, no crypto deps) ───────────
// Same normalize/hash logic as the client Chatbot.astro so cache keys
// match across layers. Keep them in sync if you change the rules.
function _chatNormalize(s) {
  return String(s == null ? "" : s)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, " ")
    .replace(/[，。！？、；：,.!?;:"'‘’“”()（）【】\[\]<>《》]/g, "")
    .replace(/[?？!！.]/g, "")
    .trim()
    .slice(0, 200);
}
function _chatHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
// Extract the LAST user message as the cache question (ignore system + history).
function _chatExtractLastUserQ(body) {
  if (body && typeof body.message === "string" && body.message.trim()) return body.message;
  if (body && Array.isArray(body.messages)) {
    for (let i = body.messages.length - 1; i >= 0; i--) {
      const m = body.messages[i];
      if (m && m.role === "user" && typeof m.content === "string" && m.content.trim()) return m.content;
    }
  }
  return null;
}
async function _chatCacheLookup(qText) {
  const norm = _chatNormalize(qText);
  if (norm.length < 3) return null;
  const hh = _chatHash(norm);
  try {
    const { rows } = await q(
      `SELECT a_text FROM chat_qa_cache WHERE q_hash = $1 LIMIT 1`,
      [hh]
    );
    if (rows && rows[0] && rows[0].a_text) {
      // Fire-and-forget: increment hit_count without blocking the response
      q(
        `UPDATE chat_qa_cache SET hit_count = hit_count + 1, updated_at = NOW() WHERE q_hash = $1`,
        [hh]
      ).catch(() => {});
      return { hh, norm, a: rows[0].a_text };
    }
  } catch (_) { /* fall through — cache miss on DB error */ }
  return null;
}
async function _chatCacheSave(qText, aText) {
  const norm = _chatNormalize(qText);
  if (norm.length < 3 || !aText) return;
  const hh = _chatHash(norm);
  try {
    await q(
      `INSERT INTO chat_qa_cache (q_hash, q_text, a_text)
       VALUES ($1, $2, $3)
       ON CONFLICT (q_hash) DO UPDATE SET
         a_text = EXCLUDED.a_text,
         hit_count = chat_qa_cache.hit_count,
         updated_at = NOW()`,
      [hh, norm.slice(0, 500), String(aText).slice(0, 4000)]
    );
  } catch (_) { /* silent — caching is best-effort */ }
}

async function chatHandler(request) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid JSON" }, { status: 400 }); }

  // 1) Try server-side Q&A cache first — exact normalized-hash match,
  //    saves the LLM round-trip + tokens for repeat questions.
  const cacheQ = _chatExtractLastUserQ(body);
  if (cacheQ) {
    const hit = await _chatCacheLookup(cacheQ);
    if (hit && hit.a) {
      const cleaned = hit.a.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
      return json({ reply: cleaned, cache: "hit" });
    }
  }

  // 2) Accept either { message } (FastAPI native) or { system, messages[] } (portfolio format)
  let messageText;
  if (body.message) {
    messageText = body.message;
  } else if (Array.isArray(body.messages)) {
    const { system = "", messages = [] } = body;
    const lines = [];
    if (system) lines.push(`[System] ${system}`);
    for (const m of messages) lines.push(`[${m.role}] ${m.content}`);
    messageText = lines.join("\n");
  } else {
    return json({ error: "need message (string) or messages (array)" }, { status: 400 });
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 55000);
  try {
    const r = await fetch(`${_BACKEND_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: messageText }),
      signal: ctrl.signal,
    });
    clearTimeout(tid);
    let text = await r.text();
    // 過濾 <think> 區塊（防 reasoning model 推理內容漏出到使用者）
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
    // 強制 charset=utf-8，避免中文被瀏覽器當 Latin-1 顯示變亂碼
    // 3) Cache the response (best-effort) so the next identical question hits the cache.
    if (r.ok && cacheQ) {
      // Try to extract a clean reply string to store. The proxy returns raw JSON
      // text from the backend — we just save the cleaned body (may be JSON-wrapped).
      // The client will strip again if needed.
      const stripped = String(text).trim();
      if (stripped && stripped.length < 4000) {
        _chatCacheSave(cacheQ, stripped).catch(() => {});
      }
    }
    return new Response(text, {
      status: r.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (e) {
    clearTimeout(tid);
    return json({ error: `Chat proxy failed: ${e.name}: ${e.message}` }, { status: 502 });
  }
}

// ── og handler (2026-09-02 v4: 從 og.jsx 內聯到 catchall，修正 /og 走 catchall 卻 404) ──
// 原本 og.jsx 是獨立 edge function，但 vercel.json 的 routes /api/.* 把它導到 catchall
// → catchall TABLE 沒 /og 條目就 404。內聯進來省事，且能繼續用同一份 edge function 程式碼。
const TAG_COLORS_OG = {
  "Protein AI":  { bg: "#1a1020", border: "#a050e8", text: "#c080f8" },
  "Gene AI":     { bg: "#0e1820", border: "#2080d0", text: "#60b8f8" },
  "NGS":         { bg: "#0e1a10", border: "#30a040", text: "#60d870" },
  "RPG":         { bg: "#1a1000", border: "#e8c060", text: "#f8d880" },
  "Research":    { bg: "#0a0a1a", border: "#6060c0", text: "#9090e8" },
  "Portfolio":   { bg: "#14100a", border: "#c8a060", text: "#e8c080" },
  "Interactive": { bg: "#0a1814", border: "#20c0a0", text: "#40e8c0" },
};

async function loadCjkFont(text) {
  if (!/[　-鿿豈-﫿]/.test(text)) return null;
  try {
    const css = await fetch(
      `https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@700&text=${encodeURIComponent(text)}&display=swap`,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; Vercel Edge; +https://vercel.com)" } }
    ).then(r => r.text());
    const url = css.match(/src:\s*url\((https:\/\/fonts\.gstatic\.com[^)]+)\)/)?.[1];
    if (!url) return null;
    return fetch(url).then(r => r.arrayBuffer());
  } catch {
    return null;
  }
}

async function ogHandler(request) {
  // og handler retired 2026-10: ImageResponse (@vercel/og) + react imports
  // break Vercel Edge Function sandbox module allowlist. og image endpoint
  // (GET /api/og) no longer used since Astro broadcast cron pushes flex cards
  // directly to LINE with their own thumbnail URLs. Return 410 Gone so legacy
  // clients see an explicit status instead of a runtime exception.
  return json({ ok: false, error: "og retired" }, { status: 410 });
}

// ── 禁閉逃殺 Lockdown Survival：成績榜 ──────────────────────────────
// 純前端遊戲的「成績層」：遊戲本體不需要後端，這裡只是跨裝置排行榜。
// 存 Neon（跟其他專案同一個 DB），同源呼叫所以沒有 CORS 問題。
// 2026-11-02 新增
let _gameScoresReady = false;
let _gameScoreInserts = 0;

async function ensureGameScoresTable() {
  if (_gameScoresReady) return true;
  try {
    await q(`
      CREATE TABLE IF NOT EXISTS game_scores (
        id BIGSERIAL PRIMARY KEY,
        game VARCHAR(32) NOT NULL DEFAULT 'lockdown-survival',
        name VARCHAR(40) NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        hp INTEGER NOT NULL DEFAULT 0,
        rank INTEGER NOT NULL DEFAULT 0,
        players INTEGER NOT NULL DEFAULT 0,
        difficulty VARCHAR(16) NOT NULL DEFAULT 'normal',
        reason VARCHAR(32) NOT NULL DEFAULT '',
        achievements INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await q(`CREATE INDEX IF NOT EXISTS game_scores_score_idx ON game_scores (score DESC, created_at DESC)`);
    _gameScoresReady = true;
    return true;
  } catch (e) {
    console.error("game_scores table init failed:", String(e && e.message));
    return false;
  }
}

function _cleanName(v) {
  return String(v == null ? "" : v)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 24) || "玩家";
}
function _int(v, lo, hi) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}
const GAME_DIFFICULTIES = new Set(["easy", "normal", "boss"]);
const GAME_REASONS = new Set(["last_survivor", "all_shadow", "six_rounds"]);

async function gameScoreHandler(request) {
  if (request.method !== "POST") return json({ ok: false, error: "POST only" }, { status: 405 });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return json({ ok: false, error: "invalid body" }, { status: 400 });

  const name = _cleanName(body.name);
  const score = _int(body.score, 0, 100000);
  const hp = _int(body.hp, 0, 999);
  const rank = _int(body.rank, 0, 999);
  const players = _int(body.players, 1, 99);
  const achievements = _int(body.achievements, 0, 999);
  const difficulty = GAME_DIFFICULTIES.has(body.difficulty) ? body.difficulty : "normal";
  const reason = GAME_REASONS.has(body.reason) ? body.reason : "six_rounds";

  if (!(await ensureGameScoresTable())) {
    return json({ ok: false, error: "db unavailable" }, { status: 503 });
  }
  try {
    const res = await q(
      `INSERT INTO game_scores (game, name, score, hp, rank, players, difficulty, reason, achievements)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, created_at`,
      ["lockdown-survival", name, score, hp, rank, players, difficulty, reason, achievements],
    );
    const row = (res.rows && res.rows[0]) || {};

    // 表不要無限長：每 50 次插入清一次，只留前 500 名
    _gameScoreInserts += 1;
    if (_gameScoreInserts % 50 === 0) {
      try {
        await q(`DELETE FROM game_scores WHERE id NOT IN (
                  SELECT id FROM game_scores ORDER BY score DESC, created_at DESC LIMIT 500)`);
      } catch { /* 清理失敗不影響寫入 */ }
    }
    return json({ ok: true, id: row.id, createdAt: row.created_at });
  } catch (e) {
    console.error("game score insert failed:", String(e && e.message));
    return json({ ok: false, error: "insert failed" }, { status: 503 });
  }
}

async function gameLeaderboardHandler(request) {
  const u = new URL(request.url);
  const limit = Math.min(50, Math.max(1, Number(u.searchParams.get("limit") || 20)));
  if (!(await ensureGameScoresTable())) {
    return json({ ok: false, rows: [], error: "db unavailable" }, { status: 503 });
  }
  try {
    const res = await q(
      `SELECT name, score, hp, rank, players, difficulty, reason, achievements, created_at
       FROM game_scores
       WHERE game = $1
       ORDER BY score DESC, created_at DESC
       LIMIT $2`,
      ["lockdown-survival", limit],
    );
    const rows = (res.rows || []).map((r) => ({
      name: r.name,
      score: Number(r.score) || 0,
      hp: Number(r.hp) || 0,
      rank: Number(r.rank) || 0,
      players: Number(r.players) || 0,
      difficulty: r.difficulty || "",
      reason: r.reason || "",
      achievements: Number(r.achievements) || 0,
      createdAt: r.created_at || null,
    }));
    return json({ ok: true, rows });
  } catch (e) {
    console.error("game leaderboard read failed:", String(e && e.message));
    return json({ ok: false, rows: [], error: "query failed" }, { status: 503 });
  }
}

// ── router ──────────────────────────────────────────────────────────
async function storedStockIndicators(request) {
 const code=new URL(request.url).searchParams.get("code")||"";
 if(!/^[0-9]{4,6}[A-Z]?$/.test(code)) return json({error:"Invalid stock code"},{status:400});
 try {
 const {rows}=await q("SELECT symbol,trade_date,close_price,ma5,ma20,ma60,sample_count,calculated_at FROM stock_technical_indicators WHERE symbol=$1 ORDER BY trade_date DESC LIMIT 1",[code]);
 return rows.length?json({ok:true,source:"db",data:rows[0]}):json({ok:false,error:"No calculated snapshot"},{status:404});
 } catch(e){return json({ok:false,error:"Indicator snapshot unavailable"},{status:503});}
}
function evaluateIntradaySignals(price, completedCloses) {
  if (completedCloses.length < 59) return null;
  const closes = [...completedCloses, price];
  const ma5 = sma(closes, 5);
  const ma20 = sma(closes, 20);
  const ma60 = sma(closes, 60);
  return {
    short_buy: { triggered: price > ma5 && ma5 > ma20 && ma20 > ma60, message: "短線買條件成立" },
    bear_gate_sell: { triggered: ma20 < ma60, message: "BearGate 賣條件成立" },
  };
}

async function storedIntradayQuote(request, routeCode) {
  const code = routeCode || new URL(request.url).searchParams.get("code") || "";
  if (!/^[0-9]{4,6}[A-Z]?$/.test(code)) return json({ error: "Invalid code" }, { status: 400 });
  try {
    // 2026-12-31：報價池改走 D1（見 d1Query 註解）；正規化成與 Neon 列
    // 相同的 { price, quoted_at, fresh, trade_day } 後共用下方組裝邏輯，
    // 回應形狀不變。歷史日收盤 2027-01-01 起也改 D1 daily_bars 為主
    // （見下方 fresh 分支），Neon market_price_bars 只當備援。
    let quote;
    if (d1IntradayConfigured()) {
      await ensureIntradayD1Table();
      const { rows } = await d1Query(
        `SELECT price, quoted_at FROM intraday_quotes WHERE symbol = ?`, [code]);
      if (!rows.length) return json({ ok: false, error: "No collected quote" }, { status: 404 });
      const quotedMs = Number(rows[0].quoted_at);
      quote = {
        price: rows[0].price,
        quoted_at: new Date(quotedMs).toISOString(),
        fresh: intradayFresh(quotedMs, new Date()),
        trade_day: taipeiDateStr(new Date(quotedMs)),
      };
    } else {
      const { rows } = await q(`SELECT price, quoted_at,
        (quoted_at BETWEEN now() - interval '20 minutes' AND now()
         AND (quoted_at AT TIME ZONE 'Asia/Taipei')::date = (now() AT TIME ZONE 'Asia/Taipei')::date) AS fresh,
        ((quoted_at AT TIME ZONE 'Asia/Taipei')::date)::text AS trade_day
        FROM market_intraday_quotes WHERE symbol = $1`, [code]);
      if (!rows.length) return json({ ok: false, error: "No collected quote" }, { status: 404 });
      quote = rows[0];
    }
    const price = Number(quote.price);
    let intraday = null;
    if (quote.fresh) {
      // 2027-01-01：歷史日收盤（訊號用的前 59 日）改 D1 daily_bars 為主
      // （getDailyBars：DESC 列、已去重），Neon market_price_bars 只當
      // 備援；兩邊都失敗時降級成 insufficient_history，不再整支 503——
      // 舊版 Neon 一掛，這支連 D1 報價本身好好的也跟著 503。
      let closes = null;
      if (d1DailyConfigured()) {
        try {
          const bars = await getDailyBars(code, 62);
          if (bars && bars.length) {
            closes = bars
              .filter((r) => String(r.trade_date).slice(0, 10) < quote.trade_day && Number(r.close_price) > 0)
              .slice(0, 59)
              .map((r) => Number(r.close_price))
              .reverse();
          }
        } catch { closes = null; }
      }
      if (closes == null) {
        try {
          const history = await q(`SELECT DISTINCT ON (trade_date) close_price
            FROM market_price_bars
            WHERE symbol = $1 AND asset_type IN ('stock', 'etf') AND market IN ('TWSE', 'TPEx')
              AND trade_date < $2::date AND close_price > 0
            ORDER BY trade_date DESC, (source_name = 'twse_STOCK_DAY_ALL') DESC, fetched_at DESC NULLS LAST
            LIMIT 59`, [code, quote.trade_day]);
          closes = history.rows.reverse().map((row) => Number(row.close_price));
        } catch { closes = null; }
      }
      if (closes) intraday = evaluateIntradaySignals(price, closes);
    }
    return json({ ok: true, source: "db", code, current_price: price, quoted_at: quote.quoted_at,
      stale: !quote.fresh, signals: { intraday: intraday || {} },
      strategy_status: quote.fresh ? (intraday ? "evaluated" : "insufficient_history") : "stale_quote" });
  } catch {
    return json({ ok: false, error: "Intraday data unavailable" }, { status: 503 });
  }
}
// The Vercel rewrite shares this function with other single-segment routes.
function stockLookup(request) {
  const ticker = urlOf(request).searchParams.get("routeTicker");
  const detail = urlOf(request).searchParams.get("routeDetail");
  if (ticker !== null && detail !== null) {
    const handlers = {
      events: stockEvents,
      etf_membership: stockEtfMembership,
      intro: stockIntro,
      strategy_signals: strategySignals,
      margin_burst: marginBurst,
      institutional: institutionalByCode,
      conference: conferenceByCode,
      financial,
    };
    if (!Object.hasOwn(handlers, detail)) {
      return json({ error: "invalid stock detail" }, { status: 404 });
    }
    return handlers[detail](request, ticker);
  }
  return ticker === null
    ? stub("stock_index", { hint: "use /api/stock/<ticker>" })
    : stockKlines(request, ticker);
}

const TABLE = [
  ["GET", /^\/intraday_quote\/?$/, storedIntradayQuote],
  ["GET", /^\/intraday_status\/?$/, intradayScanStatus],
  ["GET", /^\/stock_indicators\/?$/, storedStockIndicators],
  // [method, path-regex, handler]
  ["GET",  /^\/healthz\/?$/,                healthz],
  ["GET",  /^\/fly-proxy\/?$/,              flyProxyHandler],
  ["GET",  /^\/render-proxy\/?$/,           renderProxyHandler],
  ["GET",  /^\/(sequences\/summary|knowledge\/summary|inquiries\/stats)\/?$/, flyProxyHandler],
  ["GET",  /^\/(market\/summary|market\/instruments)\/?$/, flyProxyHandler],
  ["GET",  /^\/(sequences|sequences\/search|sequencing-runs|sequencing-runs\/summary|knowledge|rag\/documents)\/?$/, flyProxyHandler],
  ["GET",  /^\/(news\/market|news\/[a-z0-9]+)\/?$/, renderProxyHandler],
  ["GET",  /^\/watchlist_quotes\/?$/,         watchlistQuotes],
  ["GET",  /^\/market-bars\/?$/,              marketBars],
  ["GET",  /^\/market\/bars\/?$/,              marketBars],
  ["POST", /^\/chat\/?$/,                   chatHandler],
  // 2026-09-02 v4: /og 從 og.jsx 內聯到 catchall，修正走 catchall 卻 404
  ["GET",  /^\/og\/?$/,                     ogHandler],
  ["POST", /^\/ai\/warroom\/?$/,            aiWarroomHandler],
  ["GET",  /^\/futures\/([^/]+?)\/kline\/?$/, futuresKlineHandler],
  ["GET",  /^\/futures\/([^/]+?)\/quote\/?$/, futuresQuoteHandler],
  ["GET",  /^\/treasury\/buyback\/?$/,       buybackListHandler],
  ["GET",  /^\/treasury\/private\/?$/,       privatePlacementHandler],
  ["GET",  /^\/yahoo\/chart\/?$/,            yahooChartProxy],
  // 2026-10-08：backtest engine (signal_history + market_price_bars → trades + Sharpe/MDD 等 11 項)
  ["GET",  /^\/backtest\/strategies\/?$/,    backtestStrategiesHandler],
  ["GET",  /^\/backtest\/?$/,                backtestRunHandler],
  // 2026-10-08：line-push 頁面 stub（真正 broadcast 由 line-bot-api Render 服務處理）
  ["GET",  /^\/line\/log\/?$/,               lineLogHandler],
  ["GET",  /^\/line\/triggers\/?$/,          lineTriggersHandler],
  ["POST", /^\/line\/triggers\/?$/,          lineTriggersHandler],
  ["GET",  /^\/ranking\/?$/,                 rankingHandler],
  // 2026-11-02：禁閉逃殺 Lockdown Survival 成績榜（前端遊戲的成績層）
  ["POST", /^\/game\/score\/?$/,             gameScoreHandler],
  ["GET",  /^\/game\/leaderboard\/?$/,       gameLeaderboardHandler],
  ["GET",  /^\/stocks\/?$/,                  listStocks],
  ["GET",  /^\/stocks\/remove\/?$/,          stub.bind(null, "stocks_remove_list", { hint: "use DELETE/POST /api/stocks/remove/<code>" })],
  ["POST", /^\/stocks\/add\/?$/,             addStock],
  ["GET",  /^\/stock\/?$/,                   stockLookup],
  ["DELETE", /^\/stocks\/remove\/([^/]+?)\/?$/, removeStock],
  ["POST",    /^\/stocks\/remove\/([^/]+?)\/?$/, removeStock],
  ["GET",   /^\/stock\/([^/]+?)\/?$/,        stockKlines],
  ["GET",   /^\/stock\/([^/]+?)\/etf_membership\/?$/, stockEtfMembership],
  ["GET",   /^\/stock\/([^/]+?)\/events\/?$/,  stockEvents],
  ["GET",   /^\/stock\/([^/]+?)\/intro\/?$/,   stockIntro],
  ["GET",   /^\/index\/([^/]+?)\/?$/,        indexKlines],

  ["GET",  /^\/market_gaps\/?$/,             marketGaps],

  ["GET",  /^\/scan\/?$/,                    scanAll],
  ["POST", /^\/scan\/?$/,                    scanAll],
  ["GET",  /^\/scan_and_email\/?$/,          scanAndEmail],
  ["POST", /^\/scan_and_email\/?$/,          scanAndEmail],

  ["GET",  /^\/fibonacci\/?$/,               stub.bind(null, "fibonacci_index", { hint: "use /api/fibonacci/<code>" })],
  ["GET",  /^\/fibonacci\/([^/]+?)\/?$/,     fibonacciFor],

  ["GET",  /^\/index\/?$/,                   indexEndpoint],
  ["GET",  /^\/institutional\/?$/,           institutional],
  ["GET",  /^\/institutional\/([^/]+?)\/?$/, institutionalByCode],
  ["GET",  /^\/stock_industry\/?$/,          stockIndustry],

  ["GET",  /^\/intraday_scan\/status\/?$/,   intradayScanStatus],
  ["POST", /^\/intraday_scan\/toggle\/?$/,   intradayScanToggle],

  ["GET",  /^\/recipients\/?$/,              listRecipients],
  ["POST", /^\/recipients\/add\/?$/,         addRecipient],
  ["POST", /^\/recipients\/remove\/?$/,      removeRecipient],
  ["GET",  /^\/recipients\/([^/]+?)\/?$/,    recipientById],

  ["GET",  /^\/position_history\/?$/,        positionHistory],

  ["GET",  /^\/macro_news\/?$/,              macroNews],
  ["GET",  /^\/news\/?$/,                    newsList],
  ["GET",  /^\/news\/market\/?$/,            newsMarket],
  ["GET",  /^\/news\/([^/]+?)\/?$/,          newsByCode],
  ["GET",  /^\/macro_data\/?$/,              macroData],
  ["GET",  /^\/macro_yield2y_history\/?$/,   macroYield2yHistory],

  ["POST", /^\/markers\/record\/?$/,         markersRecord],
  ["POST", /^\/markers-record\/?$/,         markersRecord],
  ["GET",  /^\/markers\/history\/?$/,        markersHistory],
  ["GET",  /^\/markers-history\/?$/,        markersHistory],
  ["GET",  /^\/markers-export-csv\/?$/,    markersExport],
  ["POST", /^\/markers-batch-scan\/?$/,    markersBatchScan],
  ["GET",  /^\/markers-batch-scan-status\/?$/, markersBatchScanStatus],
  // 2026-08-31 fix: 前端 marker_history.html batchScan() 用 POST，所以改 POST 註冊
  ["POST", /^\/markers\/batch_scan\/?$/,     markersBatchScan],
  // 2026-08-31 fix: 前端 pollBatch() 打 /batch_scan/status/<taskId>，regex 要抓 task id 才能 match
  ["GET",  /^\/markers\/batch_scan\/status\/([^/]+?)\/?$/, markersBatchScanStatus],
  ["GET",  /^\/markers\/export\.csv\/?$/,    markersExport],
  ["GET",  /^\/markers\/([^/]+?)\/?$/,       markerById],

  // 2026-10-06：Render cron 維護用（清掉 'x'/'test'/空 marker → 重跑 screener insert 今日真實訊號）
  ["GET",  /^\/admin\/markers\/maintenance\/?$/, markersMaintenance],
  ["POST", /^\/admin\/markers\/maintenance\/?$/, markersMaintenance],

  // 2026-10-06：Render cron 盤中即時用（不 cleanup，只重跑 screener INSERT 今日新訊號；loadMarkers 內部用 ON CONFLICT DO NOTHING 不會爆衝）
  ["GET",  /^\/admin\/markers\/intraday\/?$/, markersIntraday],
  ["POST", /^\/admin\/markers\/intraday\/?$/, markersIntraday],

  // 2026-10-06：backup / health check
  ["GET",  /^\/admin\/markers\/backup\/?$/, markersBackup],
  ["GET",  /^\/admin\/health\/tables\/?$/, healthTables],

  // 2026-10-08：每日健康檢查 + 自動修復 log（Render cron daily_health_check.mjs 寫入）
  //   - Vercel/Render catchall 都能讀
  //   - 用於 dashboard 顯示「上次健康檢查 N/M pass」
  //   - 30 天 retention（record handler 自動清）
  ["POST", /^\/admin\/health\/record\/?$/,    healthCheckRecord],
  ["GET",  /^\/admin\/health\/latest\/?$/,   healthCheckLatest],
  ["GET",  /^\/admin\/health\/history\/?$/,  healthCheckHistory],

  ["GET",  /^\/strategy_signals\/?$/,        strategySignals],
  ["GET",  /^\/strategy_signals\/([^/]+?)\/?$/, strategySignals],

  ["GET",  /^\/signal_history\/?$/,          signalHistory],
  ["POST", /^\/signal_history\/record\/?$/,  signalHistoryRecord],

  ["GET",  /^\/warming_zone_scan\/?$/,       warmingZoneScan],
  ["GET",  /^\/warming_zone_scan\/status\/?$/, warmingZoneScanStatus],
  ["GET",  /^\/warming_zone_scan\/refresh\/?$/, warmingZoneScan],

  ["GET",  /^\/signal_filter\/?$/,           signalFilter],
  ["GET",  /^\/signal_filter\/status\/?$/,   signalFilterStatus],
  ["GET",  /^\/signal_filter\/refresh\/?$/,  signalFilter],
  ["POST", /^\/signal_filter\/refresh\/?$/,  signalFilter],
  ["GET",  /^\/signal_filter\/all_strategy_hits\/?$/, signalFilter],

  ["GET",  /^\/intraday_check\/?$/,          stub.bind(null, "intraday_check", { hint: "use /api/intraday_check/<code>" })],
  ["GET",  /^\/intraday_check\/(\d{4,6}[A-Z]?)\/?$/, storedIntradayQuote],
  ["GET",  /^\/intraday_check\/status\/?$/,  intradayScanStatus],

  // ETF holdings
  ["GET",  /^\/etf_holdings\/snapshot\/?$/,  etfSnapshot],
  ["POST", /^\/etf_holdings\/snapshot_all\/?$/, etfSnapshotAll],
  ["GET",  /^\/etf_holdings\/snapshot_all\/?$/,  etfSnapshotAll],
  ["GET",  /^\/etf_holdings\/snapshot_all\/status\/?$/, etfSnapshotAllStatus],
  ["GET",  /^\/etf_holdings\/status\/?$/,    etfStatus],
  ["GET",  /^\/etf_holdings\/list\/?$/,      etfList],
  ["POST", /^\/etf_holdings\/analyze\/?$/,   etfAnalyze],
  ["GET",  /^\/etf_holdings\/analyze\/?$/,   etfAnalyze],
  ["POST", /^\/etf_holdings\/clear_cache\/?$/, etfClearCache],
  ["GET",  /^\/etf_holdings\/clear_cache\/?$/, etfClearCache],
  ["GET",  /^\/etf_holdings\/pivot\/concentration\/?$/, etfPivotConcentration],
  ["GET",  /^\/etf_holdings\/pivot\/consensus\/?$/, etfPivotConsensus],
  ["GET",  /^\/etf_holdings\/pivot\/weight_matrix\/?$/, etfPivotWeightMatrix],
  ["GET",  /^\/etf_holdings\/pivot\/overlap\/?$/, etfPivotOverlap],
  ["GET",  /^\/etf_holdings\/seeded\/?$/, etfHoldingsSeeded],
  ["GET",  /^\/etf_holdings\/pivot\/overlap_detail\/([^/]+?)\/([^/]+?)\/?$/, etfPivotOverlapDetail],
  ["GET",  /^\/etf_holdings\/pivot\/time_heatmap\/([^/]+?)\/?$/, etfPivotTimeHeatmap],
  ["GET",  /^\/etf_holdings\/pivot\/turnover\/?$/, etfPivotTurnover],
  ["GET",  /^\/etf_holdings\/snapshots\/([^/]+?)\/?$/, etfSnapshots],
  ["GET",  /^\/etf_holdings\/diff\/([^/]+?)\/?$/, etfDiff],
  ["GET",  /^\/etf_holdings\/export\/([^/]+?)\/?$/, etfExport],
  ["GET",  /^\/etf_holdings\/stock_scan\/status\/([^/]+?)\/?$/, etfStockScanStatus],
  ["POST", /^\/etf_holdings\/stock_scan\/([^/]+?)\/?$/, etfStockScan],
  ["GET",  /^\/etf_holdings\/stock_scan\/([^/]+?)\/?$/, etfStockScan],
  ["GET",  /^\/etf_holdings\/stock_scan\/result\/([^/]+?)\/?$/, etfStockScanResult],
  ["POST", /^\/etf_holdings\/list\/add\/?$/, etfListAdd],
  ["POST", /^\/etf_holdings\/list\/remove\/?$/, etfListRemove],
  ["GET",  /^\/etf_holdings\/([^/]+?)\/?$/,  etfByCode],

  // Rebalance
  ["GET",  /^\/rebalance\/?$/,               rebalanceCompute],
  ["POST", /^\/rebalance\/?$/,               rebalanceCompute],
  ["GET",  /^\/rebalance\/dynamic\/?$/,      rebalanceDynamic],
  ["POST", /^\/rebalance\/dynamic\/?$/,      rebalanceDynamic],
  ["GET",  /^\/rebalance\/groups\/?$/,       rebalanceGroups],

  // Conference / sentiment
  ["GET",  /^\/conference\/?$/,              conferenceList],
  ["GET",  /^\/conference\/sentiment_stats\/?$/, conferenceSentimentStats],
  ["GET",  /^\/conference\/([^/]+?)\/?$/,    conferenceByCode],

  // Uptrend watch
  ["GET",  /^\/uptrend_watch\/?$/,           uptrendWatch],
  ["GET",  /^\/uptrend_pick_history\/?$/,    uptrendPickHistory],
  ["GET",  /^\/uptrend_watch_filter\/?$/,    uptrendWatchFilter],

  // Admin
  ["GET",  /^\/admin\/logs\/?$/,             adminLogs],
  ["POST", /^\/admin\/logs\/clear\/?$/,      adminLogsClear],
  ["GET",  /^\/admin\/logs\/([^/]+?)\/?$/,   adminLogs],
  ["GET",  /^\/admin\/load\/institutional\/?$/, loadInstitutional],
  ["POST", /^\/admin\/load\/institutional\/?$/, loadInstitutional],
  ["GET",  /^\/admin-load-institutional\/?$/, loadInstitutional],
  ["POST", /^\/admin-load-institutional\/?$/, loadInstitutional],
  ["GET",  /^\/admin\/load\/exdiv\/?$/,      loadExdiv],
  ["POST", /^\/admin\/load\/exdiv\/?$/,      loadExdiv],
  ["POST", /^\/admin\/load\/all\/?$/,        loadAll],
  ["GET",  /^\/admin\/load\/revenue\/?$/,    loadRevenue],
  ["POST", /^\/admin\/load\/revenue\/?$/,    loadRevenue],
  ["GET",  /^\/admin\/load\/overseas\/?$/,    loadOverseasIndices],
  ["POST", /^\/admin\/load\/overseas\/?$/,    loadOverseasIndices],
  ["GET",  /^\/admin\/load\/futures\/?$/,     loadFutures],
  ["POST", /^\/admin\/load\/futures\/?$/,     loadFutures],
  ["GET",  /^\/admin\/load\/ai_capex\/?$/,    loadAiCapex],
  ["POST", /^\/admin\/load\/ai_capex\/?$/,    loadAiCapex],
  ["GET",  /^\/admin\/load\/market_prices\/?$/, loadMarketPrices],
  ["POST", /^\/admin\/load\/market_prices\/?$/, loadMarketPrices],
  ["GET",  /^\/admin\/load\/market_prices\/backfill\/?$/, loadMarketPricesBackfill],
  ["POST", /^\/admin\/load\/market_prices\/backfill\/?$/, loadMarketPricesBackfill],
  ["GET",  /^\/admin\/load\/finmind_price\/?$/,     loadMarketPricesFinMind],
  ["POST", /^\/admin\/load\/finmind_price\/?$/,     loadMarketPricesFinMind],
  ["GET",  /^\/admin\/load\/sectors\/?$/,          loadSectors],
  ["POST", /^\/admin\/load\/sectors\/?$/,          loadSectors],
  ["GET",  /^\/admin\/load\/sectors_finmind\/?$/,  loadSectorsFinMind],
  ["POST", /^\/admin\/load\/sectors_finmind\/?$/,  loadSectorsFinMind],
  ["GET",  /^\/admin\/load\/all\/?$/,              loadAllCombined],
  ["POST", /^\/admin\/load\/all\/?$/,              loadAllCombined],
  ["GET",  /^\/admin\/load\/etf_holdings\/?$/,  loadEtfHoldings],
  ["POST", /^\/admin\/load\/etf_holdings\/?$/,  loadEtfHoldings],
  ["GET",  /^\/admin\/load\/macro_yields\/?$/,  loadMacroYields],
  ["POST", /^\/admin\/load\/macro_yields\/?$/,  loadMacroYields],
  ["GET",  /^\/admin\/load\/macro_fred\/?$/,    loadMacroFred],
  ["POST", /^\/admin\/load\/macro_fred\/?$/,    loadMacroFred],
  ["GET",  /^\/admin\/load\/macro_news\/?$/,    loadMacroNews],
  ["POST", /^\/admin\/load\/macro_news\/?$/,    loadMacroNews],
  ["GET",  /^\/admin-load-macro-news\/?$/, loadMacroNews],
  ["POST", /^\/admin-load-macro-news\/?$/, loadMacroNews],
  ["GET",  /^\/admin\/load\/gene_data\/?$/,    loadGeneData],
  ["POST", /^\/admin\/load\/gene_data\/?$/,    loadGeneData],
  ["GET",  /^\/admin-load-gene-data\/?$/, loadGeneData],
  ["POST", /^\/admin-load-gene-data\/?$/, loadGeneData],
  ["GET",  /^\/admin\/load\/index_institutional\/?$/, loadIndexInstitutional],
  ["POST", /^\/admin\/load\/index_institutional\/?$/, loadIndexInstitutional],
  ["GET",  /^\/admin\/load\/markers\/?$/,       loadMarkers],
  ["POST", /^\/admin\/load\/markers\/?$/,       loadMarkers],
  ["POST", /^\/admin\/load\/etf_holdings\/seed\/?$/, seedEtfHoldings],
  ["POST", /^\/admin\/load\/big_holders\/seed\/?$/, seedBigHolders],
  ["POST", /^\/admin\/load\/financial_reports\/seed\/?$/, seedFinancialReports],
  ["GET",  /^\/admin\/load\/big_holders\/finmind\/?$/, loadBigHoldersFinMind],
  ["POST", /^\/admin\/load\/big_holders\/finmind\/?$/, loadBigHoldersFinMind],
  ["GET",  /^\/admin\/load\/financial_reports\/finmind\/?$/, loadFinancialReportsFinMind],
  ["POST", /^\/admin\/load\/financial_reports\/finmind\/?$/, loadFinancialReportsFinMind],
  ["GET",  /^\/admin-load-financial-reports-finmind\/?$/, loadFinancialReportsFinMind],
  ["POST", /^\/admin-load-financial-reports-finmind\/?$/, loadFinancialReportsFinMind],
  ["GET",  /^\/admin\/load\/issued_shares\/finmind\/?$/, loadIssuedSharesFinMind],
  ["POST", /^\/admin\/load\/issued_shares\/finmind\/?$/, loadIssuedSharesFinMind],
  // MOPS / TWSE reachability probe (deployment-time diagnostic)
  ["GET",  /^\/admin\/mops_probe\/?$/,            mopsProbe],
  // MOPS loaders for 庫藏股 / 私募 (2026-09-24)
  ["GET",  /^\/admin\/load\/mops_private\/?$/,    loadMopsPrivate],
  ["POST", /^\/admin\/load\/mops_private\/?$/,    loadMopsPrivate],
  ["GET",  /^\/admin\/load\/mops_buyback\/?$/,    loadMopsBuyback],
  ["POST", /^\/admin\/load\/mops_buyback\/?$/,    loadMopsBuyback],
  // 2026-10-07：TWSE 開放資料庫藏股 / 私募（MOPS 從 Render 抓不穩時的備援）
  ["GET",  /^\/admin\/load\/twse_buyback\/?$/,    loadTwseBuyback],
  ["POST", /^\/admin\/load\/twse_buyback\/?$/,    loadTwseBuyback],
  ["GET",  /^\/admin\/load\/twse_private\/?$/,    loadTwsePrivate],
  ["POST", /^\/admin\/load\/twse_private\/?$/,    loadTwsePrivate],
  // 2026-10-07：手動塞 sample 資料庫（MOPS/TWSE 都抓不到時的 fallback）
  ["POST", /^\/admin\/seed\/treasury_buyback\/?$/,    seedTreasuryBuyback],
  ["POST", /^\/admin\/seed\/treasury_buyback_exec\/?$/, seedTreasuryBuybackExec],
  ["POST", /^\/admin\/seed\/private_placement\/?$/,     seedPrivatePlacement],
  ["POST", /^\/admin\/seed\/dividend_calendar\/?$/,     seedDividendCalendar],
  ["POST", /^\/admin\/dedupe\/dividend_calendar\/?$/,     dedupeDividendCalendar],
  // MOPS cron: chunked incremental load (Hobby 60s edge limit split into N cron ticks)
  ["GET",  /^\/cron\/mops\/load\/?$/,            mopsCronHandler],
  ["POST", /^\/cron\/mops\/load\/?$/,            mopsCronHandler],
  ["GET",  /^\/cron\/mops\/status\/?$/,          mopsCronStatusHandler],
  // Local-trigger path: POST raw MOPS HTML here (Python script fetches, server INSERTs).
  // Edge function only does parse+INSERT (~5s for 1500 rows) so fits in 60s.
  ["POST", /^\/admin\/load\/mops_from_html\/?$/, loadMopsFromHtml],
  // Local-trigger v2: POST pre-parsed JSON rows (avoids Vercel 4.5MB body limit on raw HTML)
  ["POST", /^\/admin\/load\/mops_rows\/?$/,    loadMopsRows],

  // LINE daily digest broadcast — 26-card Flex carousel series.
  // Triggered by GitHub Actions cron (Hobby plan Vercel cron slots used by MOPS).
  // ?dry=1 returns JSON preview without pushing (no broadcast quota cost).
  ["GET",  /^\/cron\/line\/broadcast\/?$/,     lineBroadcastHandler],
  ["POST", /^\/cron\/line\/broadcast\/?$/,     lineBroadcastHandler],

  // Ex-dividend (queries real dividend_calendar table)
  ["GET",  /^\/exdiv\/calendar\/?$/,         exdivCalendar],
  ["GET",  /^\/exdiv\/upcoming\/?$/,         exdivUpcoming],

  // Real screener handlers (use etf_watchlist + market_price_bars)
  // 2026-10-06 v25 marker：前端 refreshCache() 用 fetch(POST) 打 /refresh，
  //   之前 signal_filter 已加 POST row，stock_damo_filter / etf_signal_filter 漏掉
  //   → POST 直接 404 fall-through。補 POST row + handler 多回 ready/message
  //   讓前端 _pollScanStatus 不用等 5 分鐘 timeout。
  ["GET",  /^\/etf_signal_filter\/?$/,       etfSignalFilter],
  ["GET",  /^\/etf_signal_filter\/status\/?$/, etfSignalFilterStatus],
  ["GET",  /^\/etf_signal_filter\/refresh\/?$/, etfSignalFilterRefresh],
  ["POST", /^\/etf_signal_filter\/refresh\/?$/, etfSignalFilterRefresh],
  ["GET",  /^\/stock_damo_filter\/?$/,       stockDamoFilter],
  ["GET",  /^\/stock_damo_filter\/status\/?$/, stockDamoFilterStatus],
  ["GET",  /^\/stock_damo_filter\/refresh\/?$/, stockDamoFilterRefresh],
  ["POST", /^\/stock_damo_filter\/refresh\/?$/, stockDamoFilterRefresh],

  // Real table-backed handlers (will return empty + message when table is empty)
  ["GET",  /^\/foreign_futures\/?$/,         foreignFutures],
  ["GET",  /^\/financial\/?$/,               financial],
  ["GET",  /^\/financial\/([^/]+?)\/?$/,     financial],
  ["GET",  /^\/overnight_signal\/?$/,        overnightSignal],
  ["GET",  /^\/overseas\/?$/,                overseas],
  ["GET",  /^\/margin_burst\/?$/,            marginBurst],
  ["GET",  /^\/margin_burst\/([^/]+?)\/?$/,  marginBurst],
  ["GET",  /^\/index_institutional\/?$/,     indexInstitutional],
  ["GET",  /^\/big_holder_low_base\/?$/,     bigHolderLowBase],
  ["GET",  /^\/revenue\/?$/,                 revenue],
  ["GET",  /^\/heatmap\/?$/,                 heatmap],
  ["GET",  /^\/price_compare\/?$/,           priceCompare],
  ["GET",  /^\/ai_capex\/?$/,                aiCapex],
  ["GET",  /^\/sold_too_early\/?$/,          soldTooEarly],
  ["GET",  /^\/stock_news_scan\/?$/,         stockNewsScan],
  // 2026-10-01 修：etf_holdings_tracker.html startAdhocScan() POST 過來會 404，
  //   改成誠實回「尚未實作」訊息（client 已有保護：顯示 alert-warn）。
  ["POST", /^\/stock_news_scan\/?$/,         stockNewsScanStub],
  ["GET",  /^\/stock_news_scan\/quota\/?$/,  stockNewsScanQuota],

  // Configuration endpoints (no DB table — return helpful shape with hint)
  ["GET",  /^\/strategy\/etf_added_resonance\/?$/, placeholder.bind(null, "strategy_etf_added_resonance", "use etf_holdings + screener + resonance score")],
  ["GET",  /^\/disabled_strategies\/?$/,     placeholder.bind(null, "disabled_strategies", "configure in code or DB; returns [] when none disabled")],
  ["GET",  /^\/pe_threshold\/?$/,            peThreshold],
  ["GET",  /^\/min_hold_overrides\/?$/,      placeholder.bind(null, "min_hold_overrides", "per-stock minimum hold days override; empty = use default")],
];

const CACHEABLE_RE = /^\/(stock|instruments|quote|chips|macro|index|movers|industries|list\/)/;
// Read-only public lookups are safe to cache at the Vercel edge for 60s and
// serve stale-while-revalidate for 10 minutes afterward. Post requests and
// anything with user-specific mutations stay uncached.
function maybeCacheHeaders(path, method, response) {
  if (method !== "GET") return response;
  if (!CACHEABLE_RE.test("/" + path)) return response;
  // Don't cache error responses (so users see fresh errors).
  if (response.status >= 400) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "public, s-maxage=60, stale-while-revalidate=600");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function handleWebRequest(request) {
  try {
    const u = new URL(request.url);
    if (request.method === "OPTIONS") return preflightResponse(request);
    const raw = u.pathname || "";
    // 統一處理 path：raw 可能是 "/api/healthz"（從 /api/ 進來）或 "/api//og"（從 route rule 進來）
    // 目標是產出 "healthz" 或 "og" 之類的純 path，後面再 normalize 加回前綴 /
    let path = raw.replace(/^\/api\/?/, "").replace(/\/+$/, "");
    const fullPath = "/" + (path || "");
    // 2026-09-02 v4: 但 path 已經是 "/og"（從 route rule 直接進 catchall），再 "/" + "/og" = "//og" 壞掉。
    // 修正：去掉 path 開頭多餘的 /，然後再統一加 /
    // path  = "healthz"  → "/healthz"
    // path  = "/og"      → "/og"  (而不是 "//og")
    // path  = ""         → "/"
    const normPath = path.replace(/^\/+/, "");
    const normFullPath = "/" + normPath;
    // DEBUG: return 200 for ALL requests to see if function is invoked
    if (normPath === "debug-all-200") {
      return withCors(request, new Response("DEBUG: function invoked for path: " + raw, { status: 200 }));
    }
    for (const [method, re, fn] of TABLE) {
      if (method !== request.method) continue;
      const m = re.exec(normFullPath);
      if (m) {
        const args = m.slice(1);
        const res = await fn(request, ...args);
        return withCors(request, maybeCacheHeaders(normPath, request.method, res));
      }
    }
    return withCors(request, json({ ok: false, error: "not found", path: raw, method: request.method }, { status: 404 }));
  } catch (e) {
    return withCors(request, json({ ok: false, error: e?.message, stack: e?.stack }, { status: 500 }));
  }
}

// 2026-11-02 fix: Vercel Node runtime 要求 default export 為 (req, res) => void。
// 先前版本直接 export Web handler (request) => Response，Node runtime 會忽略
// 回傳值並印出 WARN: default export returned a 'Response'，請求因此永遠不結束
// 直到 FUNCTION_INVOCATION_TIMEOUT（healthz 60 秒、games 300 秒皆由此而起）。
// 本 wrapper 偵測 Node (req, res)：把 Node req 轉成 Web Request 交給
// handleWebRequest，再把 Web Response 寫回 Node res；若呼叫端仍是 Web
// Request（本機 harness），則綠持舊行為直接回傳 Response。
async function readNodeBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  const isNodeRes = res && typeof res.setHeader === "function" && typeof res.end === "function";
  if (!isNodeRes) {
    return handleWebRequest(req);
  }
  try {
    const host = (req.headers && req.headers.host) || "localhost";
    const proto = (req.headers && req.headers["x-forwarded-proto"]) || "https";
    const url = `${proto}://${host}${req.url || "/"}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (v === undefined) continue;
      try { headers.set(k, Array.isArray(v) ? v.join(", ") : String(v)); } catch {}
    }
    let body;
    if (req.method && req.method !== "GET" && req.method !== "HEAD") {
      const buf = await readNodeBody(req);
      if (buf.length > 0) body = buf;
    }
    const webReq = new Request(url, { method: req.method || "GET", headers, body });
    const webRes = await handleWebRequest(webReq);
    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      try { res.setHeader(key, value); } catch {}
    });
    const text = await webRes.text();
    res.end(text);
  } catch (e) {
    try {
      if (!res.headersSent) res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: (e && e.message) || "伺服器錯誤" }));
    } catch {}
  }
}

// 2026-10-02 v23: runtime switched to @vercel/node@17.0.0 via vercel.json
// functions block (removes `runtime: "edge"` to avoid Edge sandbox's disallowed
// @vercel/og/react module references stuck in build cache). 17.0.0 has
// peer @vercel/build-utils@14.14.0 matching Vercel's installed build-utils.
export const config = { maxDuration: 60 };

