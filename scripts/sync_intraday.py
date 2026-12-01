import os, subprocess, urllib.request, urllib.parse, json, datetime, time
from decimal import Decimal
def psql(query):
    return subprocess.check_output(["psql",os.environ["DATABASE_URL"],"-X","-A","-t","-v","ON_ERROR_STOP=1"],input=query,text=True)
def lit(v): return "'" + str(v).replace("'","''") + "'"
psql("CREATE TABLE IF NOT EXISTS market_intraday_quotes (symbol text PRIMARY KEY, price numeric NOT NULL, quoted_at timestamptz NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now());")
codes=psql("SELECT DISTINCT code FROM watchlist ORDER BY code").splitlines()
values=[]
for i in range(0,len(codes),20):
    channels="|".join(m+"_"+c+".tw" for c in codes[i:i+20] for m in ("tse","otc"))
    url="https://mis.twse.com.tw/stock/api/getStockInfo.jsp?"+urllib.parse.urlencode({"ex_ch":channels,"json":1,"delay":0})
    req=urllib.request.Request(url,headers={"User-Agent":"Mozilla/5.0","Referer":"https://mis.twse.com.tw/stock/index.jsp"})
    with urllib.request.urlopen(req,timeout=25) as r: data=json.load(r)
    for q in data.get("msgArray",[]):
        try:
            price=Decimal(q["z"])
            stamp=datetime.datetime.strptime(q["d"]+q["t"],"%Y%m%d%H:%M:%S").replace(tzinfo=datetime.timezone(datetime.timedelta(hours=8)))
            if not price.is_finite() or price<=0 or stamp.date()!=datetime.datetime.now(stamp.tzinfo).date() or q["c"] not in codes: continue
            values.append("("+lit(q["c"])+","+str(price)+","+lit(stamp.isoformat())+")")
        except (KeyError,ValueError,ArithmeticError): continue
    time.sleep(1)
if not values: raise RuntimeError("No valid current-day quotes")
# Deduplicate symbols before upsert.
psql("INSERT INTO market_intraday_quotes(symbol,price,quoted_at) SELECT DISTINCT ON(symbol) symbol,price::numeric,quoted_at::timestamptz FROM (VALUES "+",".join(values)+") AS v(symbol,price,quoted_at) ORDER BY symbol,quoted_at::timestamptz DESC ON CONFLICT(symbol) DO UPDATE SET price=excluded.price,quoted_at=excluded.quoted_at,fetched_at=now() WHERE excluded.quoted_at>=market_intraday_quotes.quoted_at")
print("Validated quotes:",len(values))
