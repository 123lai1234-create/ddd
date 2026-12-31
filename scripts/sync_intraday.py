import os, subprocess, urllib.parse, urllib.request, json, datetime, time
from decimal import Decimal

# ── 儲存層：Cloudflare D1（2026-12-31 根治）────────────────────────
# 盤中報價池原存 Neon market_intraday_quotes，讀寫都走 Neon HTTP、
# 燒免費版傳輸額度（5GB/月），2026-12-31 爆額度 402、stock-app 停擺。
# 改存 D1（donttalk-rail，不按流量計費），經 D1 HTTP API 存取。
# 需要 env：CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN（repo secrets
# 已有，cloudflare-pages.yml 在用；token 需含 Account/D1/Edit 權限）。
# D1_DATABASE_ID 可覆寫（預設 donttalk-rail）；D1_API_BASE 供本機測試。
# 時間存 epoch ms（INTEGER），與讀取端（catchall d1Query）約定一致。
D1_DATABASE_ID = os.environ.get("D1_DATABASE_ID", "b5625871-87ef-47fe-85db-6aa746bea1a3")
D1_API_BASE = os.environ.get("D1_API_BASE", "https://api.cloudflare.com")

def d1_query(sql, params=()):
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not account_id or not token:
        raise RuntimeError("CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN secrets are required")
    req = urllib.request.Request(
        f"{D1_API_BASE}/client/v4/accounts/{account_id}/d1/database/{D1_DATABASE_ID}/query",
        data=json.dumps({"sql": sql, "params": list(params)}).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            body = json.loads(res.read())
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:500]
        raise RuntimeError(f"D1 HTTP {e.code}: {detail}") from e
    if not body.get("success"):
        raise RuntimeError(f"D1 error: {json.dumps(body.get('errors'))[:200]}")
    result = body.get("result") or [{}]
    return result[0].get("results") or []

def ensure_table():
    d1_query(
        "CREATE TABLE IF NOT EXISTS intraday_quotes ("
        "symbol TEXT PRIMARY KEY, price REAL NOT NULL, "
        "quoted_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL)"
    )
    d1_query("CREATE INDEX IF NOT EXISTS idx_intraday_quotes_quoted_at ON intraday_quotes (quoted_at)")

def psql(query):
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RuntimeError("DATABASE_URL secret is required")
    result = subprocess.run(
        ["psql", "--dbname", database_url, "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
        input=query, text=True, capture_output=True
    )
    if result.returncode:
        raise RuntimeError(f"PostgreSQL command failed with exit code {result.returncode}")
    return result.stdout

def load_codes():
    # 代號清單主來源仍是 Neon watchlist（小查詢、一輪一次，流量可忽略）；
    # Neon 不可用（例如額度爆掉期間）時退回 D1 池裡既有代號續跑，
    # 不要讓報價池跟著 Neon 一起停擺。兩邊都空才 no-op。
    try:
        codes = [c.strip() for c in psql("SELECT DISTINCT code FROM watchlist ORDER BY code").splitlines() if c.strip()]
        if codes:
            return codes
    except Exception as e:
        print(f"watchlist read from Neon failed ({type(e).__name__}); falling back to D1 symbols", flush=True)
    rows = d1_query("SELECT symbol FROM intraday_quotes ORDER BY symbol")
    codes = [r["symbol"] for r in rows]
    if codes:
        return codes
    # 兩邊都空（例如 Neon 額度爆掉＋D1 新池尚未灌資料）：用 stock-app
    # 內建的預設自選清單墊底，讓報價池第一天就能啟動，不要整天空轉。
    print("Neon and D1 both empty; bootstrapping with stock-app default watchlist", flush=True)
    return ["2330", "2454", "2317", "0050"]

ensure_table()
codes = load_codes()
if not codes:
    print("No-op: no watchlist codes available from Neon or D1; nothing to fetch.")
    raise SystemExit(0)
latest = {}  # symbol -> (price, stamp)；同輪多筆只留最新 quoted_at（原 SQL 的 DISTINCT ON 語意）
valid_count = 0
failed_batches = 0
for i in range(0, len(codes), 10):
    channels = "|".join(m + "_" + code + ".tw" for code in codes[i:i + 10] for m in ("tse", "otc"))
    url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?" + urllib.parse.urlencode(
        {"ex_ch": channels, "json": 1, "delay": 0}
    )
    try:
        body = subprocess.check_output([
            "curl", "--fail", "--silent", "--show-error", "--http1.1",
            "--connect-timeout", "5", "--max-time", "12", "--retry", "1",
            "--retry-all-errors", "--retry-delay", "1",
            "--user-agent", "Mozilla/5.0",
            "--referer", "https://mis.twse.com.tw/stock/index.jsp",
            url,
        ], text=True)
        data = json.loads(body)
        if data.get("rtcode") != "0000" or not isinstance(data.get("msgArray"), list):
            raise ValueError("unexpected TWSE response")
    except (subprocess.CalledProcessError, ValueError) as error:
        failed_batches += 1
        print(f"TWSE batch {i // 10 + 1} failed: {type(error).__name__}", flush=True)
        continue
    for q in data.get("msgArray",[]):
        try:
            price_text, trade_time = q.get("z"), q["t"]
            if price_text in (None, "", "-"):
                trade = q.get("trade") or {}
                price_text, trade_time = trade.get("z"), trade.get("t")
            if not price_text or not trade_time:
                continue
            price = Decimal(price_text)
            stamp = datetime.datetime.strptime(q["d"] + trade_time, "%Y%m%d%H:%M:%S").replace(
                tzinfo=datetime.timezone(datetime.timedelta(hours=8))
            )
            if not price.is_finite() or price<=0 or stamp.date()!=datetime.datetime.now(stamp.tzinfo).date() or q["c"] not in codes: continue
            valid_count += 1
            prev = latest.get(q["c"])
            if prev is None or stamp >= prev[1]:
                latest[q["c"]] = (price, stamp)
        except (KeyError,ValueError,ArithmeticError): continue
    time.sleep(1)
if not latest:
    if failed_batches == 0:
        # 所有 TWSE 批次都請求成功、只是沒有當日行情可寫：開盤前、假日，
        # 或排程遲到抓到的已是非當日資料被日期過濾丟光。這是正常 no-op、
        # 不是故障，不要 raise——舊行為會把每一班遲到的 run 都變成硬失敗
        # （2026-12-10 後三班 run 全死在這裡，TWSE 其實全數請求成功）。
        print("No-op: all TWSE batches succeeded but no current-day quotes to write (pre-open, non-trading day, or stale quotes filtered out); nothing to upsert.")
        raise SystemExit(0)
    raise RuntimeError(f"No valid current-day quotes; {failed_batches} request batches failed")
now_ms = int(time.time() * 1000)
rows = [
    (code, float(price), int(stamp.timestamp() * 1000), now_ms)
    for code, (price, stamp) in sorted(latest.items())
]
# 分批 upsert：D1 每條 statement 上限 100 個綁定參數，一列 4 個 → 每批 20 列。
# ON CONFLICT 的 WHERE 沿用舊規則：只有較新的 quoted_at 才覆蓋。
for i in range(0, len(rows), 20):
    chunk = rows[i:i + 20]
    placeholders = ",".join("(?,?,?,?)" for _ in chunk)
    params = [v for row in chunk for v in row]
    d1_query(
        f"INSERT INTO intraday_quotes (symbol, price, quoted_at, fetched_at) VALUES {placeholders} "
        "ON CONFLICT(symbol) DO UPDATE SET price=excluded.price, quoted_at=excluded.quoted_at, "
        "fetched_at=excluded.fetched_at WHERE excluded.quoted_at >= intraday_quotes.quoted_at",
        params,
    )
# 清理：池是一代號一列（主鍵 symbol），列數上限就是代號數、不會膨脹；
# 只清掉超過 7 天沒再被寫入的殭屍代號（已下市或移出 watchlist 的）。
d1_query("DELETE FROM intraday_quotes WHERE fetched_at < ?", [now_ms - 7 * 86400 * 1000])
print("Validated quotes:", valid_count)
print("Upserted symbols:", len(rows))
if failed_batches:
    print("TWSE request batches failed:", failed_batches)
