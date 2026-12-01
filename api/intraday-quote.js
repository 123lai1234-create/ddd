// Rebuilt read-only TWSE/TPEx quote endpoint. No fabricated signals.
module.exports = async function(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method !== 'GET') return res.status(405).json({error:'Method not allowed'});
  const code=String(req.query.code||'').toUpperCase();
  if(!/^[0-9]{4,6}[A-Z]?$/.test(code)) return res.status(400).json({error:'Invalid stock code'});
  try {
    const url=new URL('https://mis.twse.com.tw/stock/api/getStockInfo.jsp');
    url.searchParams.set('ex_ch','tse_'+code+'.tw|otc_'+code+'.tw');
    url.searchParams.set('json','1');
    url.searchParams.set('delay','0');
    const r=await fetch(url,{signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Mozilla/5.0','Referer':'https://mis.twse.com.tw/stock/index.jsp'}});
    if(!r.ok) throw Error('TWSE HTTP '+r.status);
    const j=await r.json();
    const q=(j.msgArray||[]).find(x=>x.c===code && x.z && x.z!=='-' && Number(x.z)>0);
    if(!q) return res.status(503).json({error:'No actual traded quote available',code});
    return res.status(200).json({code,current_price:Number(q.z),quote_date:q.d,quote_time:q.t,source:'TWSE MIS',signals:{intraday:{}},strategy_status:'not_configured',warning:'Quote only; original strategy and scheduled scanning not restored'});
  }catch(e){return res.status(502).json({error:'Market data unavailable',detail:String(e.message)});}
};
