"""Store daily TWSE listed-company margin and short balances in trading units."""

import csv
import datetime as dt
import io
import json
import os
import re
import subprocess
import time
import urllib.request
from zoneinfo import ZoneInfo


def read_report(day):
    key = day.strftime("%Y%m%d")
    url = f"https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={key}&selectType=ALL&response=json"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=16) as response:
        report = json.load(response)
    if report.get("stat") != "OK":
        return []
    if report.get("date") != key:
        raise ValueError("TWSE returned a different trade date")
    for table in report.get("tables", []):
        fields = table.get("fields", [])
        if not fields or fields[0] != "代號":
            continue
        margin, short = [i for i, name in enumerate(fields) if name == "今日餘額"]
        return [
            (row[0], day.isoformat(), int(row[margin].replace(",", "")), int(row[short].replace(",", "")))
            for row in table.get("data", [])
            if re.fullmatch(r"[0-9A-Z]{4,7}", row[0])
        ]
    raise ValueError("TWSE margin detail table missing")


def main():
    today = dt.datetime.now(ZoneInfo("Asia/Taipei")).date()
    lookback = int(os.environ.get("TWSE_MARGIN_LOOKBACK", "7"))
    rows = []
    for offset in range(lookback):
        day = today - dt.timedelta(days=offset)
        if day.weekday() >= 5:
            continue
        try:
            rows.extend(read_report(day))
        except (OSError, ValueError) as error:
            print(f"{day}: {error}")
        time.sleep(1)
    if not rows:
        raise SystemExit("No valid TWSE margin rows")
    data = io.StringIO()
    csv.writer(data, lineterminator="\n").writerows(rows)
    sql = """BEGIN;
CREATE TABLE IF NOT EXISTS twse_margin_daily (
    symbol text NOT NULL,
    trade_date date NOT NULL,
    margin_balance bigint NOT NULL,
    short_balance bigint NOT NULL,
    PRIMARY KEY (symbol, trade_date)
);
CREATE TEMP TABLE incoming_twse_margin (LIKE twse_margin_daily);
COPY incoming_twse_margin FROM STDIN WITH (FORMAT csv);
""" + data.getvalue() + """\\.
INSERT INTO twse_margin_daily
SELECT * FROM incoming_twse_margin
ON CONFLICT (symbol, trade_date) DO UPDATE
SET margin_balance = EXCLUDED.margin_balance, short_balance = EXCLUDED.short_balance;
COMMIT;
"""
    subprocess.run(["psql", os.environ["DATABASE_URL"], "-v", "ON_ERROR_STOP=1"], input=sql, text=True, check=True)
    print(f"Synced {len(rows)} balances through {max(row[1] for row in rows)}")


if __name__ == "__main__":
    main()
