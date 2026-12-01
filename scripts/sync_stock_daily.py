import os, csv, io, json, urllib.request, datetime, subprocess
from decimal import Decimal
def sql(v):
    return "'" + str(v).replace("'", "''") + "'"
def number(v):
    try:
        n=Decimal(str(v).replace(",","").strip())
        return str(n) if n.is_finite() else "NULL"
    except Exception:
        return "NULL"
req=urllib.request.Request("https://www.twse.com.tw/exchangeReport/STOCK_DAY_ALL?response=open_data",headers={"User-Agent":"Mozilla/5.0"})
with urllib.request.urlopen(req,timeout=45) as r:
    raw=r.read().decode("utf-8-sig")
rows=list(csv.reader(io.StringIO(raw)))
values=[]
for row in rows:
    if len(row)<11 or not row[0].isdigit() or len(row[0])!=7: continue
    d=datetime.date(int(row[0][:3])+1911,int(row[0][3:5]),int(row[0][5:]))
    if number(row[8])=="NULL": continue
    values.append("("+",".join([sql(row[1].strip()),sql(d),number(row[5]),number(row[6]),number(row[7]),number(row[8]),number(row[9]),number(row[3]),number(row[4])])+")")
if not values: raise RuntimeError("TWSE returned no valid daily prices")
query="""BEGIN;
CREATE TEMP TABLE incoming_daily(symbol text, day date, o numeric,h numeric,l numeric,c numeric,chg numeric,v numeric,t numeric);
INSERT INTO incoming_daily VALUES """+",\n".join(values)+""";
INSERT INTO market_price_bars(source_name,symbol,asset_type,market,trade_date,open_price,high_price,low_price,close_price,change_value,volume,turnover,fetched_at)
SELECT 'twse_STOCK_DAY_ALL',i.symbol,CASE WHEN EXISTS(SELECT 1 FROM etf_watchlist e WHERE e.code=i.symbol) THEN 'etf' ELSE 'stock' END,'TWSE',i.day,i.o,i.h,i.l,i.c,i.chg,i.v,i.t,now()
FROM incoming_daily i WHERE EXISTS(SELECT 1 FROM watchlist w WHERE w.code=i.symbol) OR EXISTS(SELECT 1 FROM etf_watchlist e WHERE e.code=i.symbol)
ON CONFLICT(source_name,symbol,contract_month,trade_date) DO UPDATE SET open_price=excluded.open_price,high_price=excluded.high_price,low_price=excluded.low_price,close_price=excluded.close_price,change_value=excluded.change_value,volume=excluded.volume,turnover=excluded.turnover,fetched_at=now();
COMMIT;"""
subprocess.run(["psql",os.environ["DATABASE_URL"],"-v","ON_ERROR_STOP=1"],input=query,text=True,check=True)
print("Validated source rows:",len(values))
