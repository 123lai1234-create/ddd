import os, subprocess, urllib.parse, json, datetime, time
from decimal import Decimal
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
def lit(v): return "'" + str(v).replace("'","''") + "'"
psql("CREATE TABLE IF NOT EXISTS market_intraday_quotes (symbol text PRIMARY KEY, price numeric NOT NULL, quoted_at timestamptz NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now());")
codes=psql("SELECT DISTINCT code FROM watchlist ORDER BY code").splitlines()
values = []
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
            values.append("("+lit(q["c"])+","+str(price)+","+lit(stamp.isoformat())+")")
        except (KeyError,ValueError,ArithmeticError): continue
    time.sleep(1)
if not values:
    if failed_batches == 0:
        # 所有 TWSE 批次都請求成功、只是沒有當日行情可寫：開盤前、假日，
        # 或排程遲到抓到的已是非當日資料被日期過濾丟光。這是正常 no-op、
        # 不是故障，不要 raise——舊行為會把每一班遲到的 run 都變成硬失敗
        # （2026-12-10 後三班 run 全死在這裡，TWSE 其實全數請求成功）。
        print("No-op: all TWSE batches succeeded but no current-day quotes to write (pre-open, non-trading day, or stale quotes filtered out); nothing to upsert.")
        raise SystemExit(0)
    raise RuntimeError(f"No valid current-day quotes; {failed_batches} request batches failed")
# Deduplicate symbols before upsert.
psql("INSERT INTO market_intraday_quotes(symbol,price,quoted_at) SELECT DISTINCT ON(symbol) symbol,price::numeric,quoted_at::timestamptz FROM (VALUES "+",".join(values)+") AS v(symbol,price,quoted_at) ORDER BY symbol,quoted_at::timestamptz DESC ON CONFLICT(symbol) DO UPDATE SET price=excluded.price,quoted_at=excluded.quoted_at,fetched_at=now() WHERE excluded.quoted_at>=market_intraday_quotes.quoted_at")
print("Validated quotes:", len(values))
if failed_batches:
    print("TWSE request batches failed:", failed_batches)
