BEGIN;
CREATE TABLE IF NOT EXISTS stock_technical_indicators (
 symbol text NOT NULL, trade_date date NOT NULL, close_price numeric NOT NULL,
 ma5 numeric, ma20 numeric, ma60 numeric, sample_count integer NOT NULL,
 calculated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(symbol,trade_date)
);
WITH daily AS (
 SELECT DISTINCT ON (symbol,trade_date::date) symbol,trade_date::date AS day,close_price::numeric AS price
 FROM market_price_bars
 WHERE asset_type IN ('stock','etf') AND close_price > 0 AND trade_date IS NOT NULL
 ORDER BY symbol,trade_date::date,fetched_at DESC NULLS LAST,id DESC
), calc AS (
 SELECT symbol,day,price,
 CASE WHEN count(*) OVER w5=5 THEN avg(price) OVER w5 END AS ma5,
 CASE WHEN count(*) OVER w20=20 THEN avg(price) OVER w20 END AS ma20,
 CASE WHEN count(*) OVER w60=60 THEN avg(price) OVER w60 END AS ma60,
 count(*) OVER w60 AS n
 FROM daily
 WINDOW w5 AS (PARTITION BY symbol ORDER BY day ROWS BETWEEN 4 PRECEDING AND CURRENT ROW),
 w20 AS (PARTITION BY symbol ORDER BY day ROWS BETWEEN 19 PRECEDING AND CURRENT ROW),
 w60 AS (PARTITION BY symbol ORDER BY day ROWS BETWEEN 59 PRECEDING AND CURRENT ROW)
), latest AS (SELECT DISTINCT ON(symbol) * FROM calc ORDER BY symbol,day DESC)
INSERT INTO stock_technical_indicators(symbol,trade_date,close_price,ma5,ma20,ma60,sample_count)
SELECT symbol,day,price,ma5,ma20,ma60,n FROM latest
ON CONFLICT(symbol,trade_date) DO UPDATE SET close_price=excluded.close_price,ma5=excluded.ma5,ma20=excluded.ma20,ma60=excluded.ma60,sample_count=excluded.sample_count,calculated_at=now();
COMMIT;
