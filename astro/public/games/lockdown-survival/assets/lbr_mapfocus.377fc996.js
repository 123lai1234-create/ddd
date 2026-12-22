/* 🎯 地圖聚焦（2026-12-10）—— 玩家端／體驗版（player.html）與導覽頁（tour.html）共用，注入地圖 iframe 執行。
   設定：window.__LBR_FOCUS_CFG__={start:false} 關閉起點相關功能（導覽頁沒有起點）。
   　　　{top:'選擇器',tabs:'選擇器'}：外層頁面的頂部列／底部分頁列（預設 #dmTop／#dmTabs、.tabbar；線上版用 #topBtns／body.lbrMobile #gTabs）。
   比照「選擇起始位置」地圖：放大不到 3 倍時先放大到 3 倍（以目標為錨點，不會先跳到地圖左上角），再平順移到目標中心；之後維持放大，不自動縮回。
   1) 按「↩起點」或點起始房間：放大聚焦到起始位置，起始黃框微亮閃爍三下（減少動態效果：只柔和亮一次）。
   2) 點房間讓人物移動：放大並以人物為中心跟隨。地圖按鈕列「🎯聚焦」可開關，記在本機 lbrMapFollow（預設開）。
   3) window.__LBR_FOCUS_DOG__()：放大並跟隨馴獸師的雪橇犬（派遣獵犬後由外層呼叫）；以狗的邏輯位置為準（不量精靈圖外框，避免爬梯時鏡頭左右晃），滾輪捲地圖就停止跟隨。
   4) 2026-12-11：每次聚焦前先把外層頁面捲到地圖（pageFit），放大後地圖框對齊頂部列下緣、涵蓋整個畫面；{page:false} 可關閉。
   5) 2026-12-18：頁面捲動模式（lbr_mappage.*.js，地圖框＝整張地圖高）下，垂直方向的聚焦／跟隨改捲外層頁面。 */
(function(){
'use strict';
const CFG=window.__LBR_FOCUS_CFG__||{},USE_START=CFG.start!==false;
const svg=document.getElementById('map'),hitsG=document.getElementById('hits'),wrap=document.getElementById('mapWrap');if(!svg||!wrap)return;
// 手指在地圖上時不搶捲動
let on=false;
wrap.addEventListener('touchstart',function(e){on=!!(e.touches&&e.touches.length);},{capture:true,passive:true});
wrap.addEventListener('touchend',function(e){on=!!(e.touches&&e.touches.length);},{capture:true,passive:true});
wrap.addEventListener('touchcancel',function(){on=false;},{capture:true,passive:true});
const RM=window.matchMedia?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
const reduce=function(){return !!(RM&&RM.matches);};
let follow=true;try{follow=localStorage.getItem('lbrMapFollow')!=='0';}catch(e){}
(function(){const st=document.createElement('style');st.textContent='@keyframes lbrStartGlow{0%,100%{opacity:0}50%{opacity:.85}}#lbrStartFlash polygon{fill:rgba(255,214,0,.10);stroke:#fff59d;stroke-width:24;stroke-linejoin:round;filter:drop-shadow(0 0 9px #ffd600);opacity:0;animation:lbrStartGlow .9s ease-in-out 3}@keyframes lbrHeliFlash{0%,100%{filter:drop-shadow(0 0 6px #ffee00)}50%{filter:drop-shadow(0 0 16px #ffee00) brightness(1.2)}}svg#map.lbr-start-flash .layer-lbr_helicopter{animation:lbrHeliFlash .9s ease-in-out 3!important}@media (prefers-reduced-motion:reduce){#lbrStartFlash polygon{animation:lbrStartGlow 1.8s ease-in-out 1}svg#map.lbr-start-flash .layer-lbr_helicopter{animation:lbrHeliFlash 1.8s ease-in-out 1!important}}'+(USE_START?'#bar #dmMapFollow{grid-area:auto!important;grid-column:span 3!important;font-size:14px!important;padding:8px 2px!important}':'#bar #iconPair{grid-template-columns:1fr 1fr!important}')+'#bar #dmMapFollow.on{background:rgba(255,214,0,.16)!important;color:#ffe066!important;border-color:#ffd600!important}';document.head.appendChild(st);})();
const bar=document.getElementById('bar');
if(bar&&!document.getElementById('dmMapFollow')){const b=document.createElement('button');b.id='dmMapFollow';b.type='button';b.title='移動時畫面跟著人物';
  const paint=function(){b.textContent=follow?'🎯聚焦':'🎯聚焦✕';b.classList.toggle('on',follow);};paint();
  b.onclick=function(){follow=!follow;try{localStorage.setItem('lbrMapFollow',follow?'1':'0');}catch(e){}paint();if(follow)zoomIn(charPoint,function(){followRun(false,true);});};
  const ip=document.getElementById('iconPair');if(!USE_START&&ip)ip.appendChild(b);else bar.appendChild(b);}
function startRoom(){try{const P=window.__LBR_PLAYER_STATE__||{};return String(P.start||testStartRoom||'').toUpperCase();}catch(e){return '';}}
function roomPoly(id){return hitsG?hitsG.querySelector('polygon.roomHit[data-room="'+id+'"]'):null;}
function svgPt(x,y){const m=svg.getScreenCTM();if(!m)return null;const p=svg.createSVGPoint();p.x=x;p.y=y;const q=p.matrixTransform(m);return {x:q.x,y:q.y};}
function roomPoint(id){const pl=roomPoly(id);if(pl){const r=pl.getBoundingClientRect();if(r.width||r.height)return {x:r.left+r.width/2,y:r.top+r.height/2};}try{const n=roomNode(id);if(n)return svgPt(n.x,-n.y);}catch(e){}return null;}
// 人物目前位置：攔截 renderToken 記下座標（動畫中每一幀都會呼叫）
let lastXY=null;
try{if(typeof renderToken==='function'){const rt=renderToken;renderToken=function(x,y){lastXY={x:+x,y:+y};return rt.apply(this,arguments);};}}catch(e){}
try{const n0=roomNode(String(currentRoom||'').toUpperCase());if(n0)lastXY={x:+n0.x,y:+n0.y};}catch(e){}
function charPoint(){if(lastXY)return svgPt(lastXY.x,-lastXY.y);try{return roomPoint(String(currentRoom||'').toUpperCase());}catch(e){return null;}}
// 外層頁面「看得到的範圍」：頂部列（sticky）下緣～底部分頁列（fixed）上緣。
// 註：fixed 元素的 offsetParent 永遠是 null，不能用來判斷有沒有顯示（舊版因此沒扣掉底部分頁列，人物會跑到分頁列後面）。
function shown(e){return !!(e&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');}
function outerBand(){try{const fe=window.frameElement,pd=fe&&fe.ownerDocument,pw=pd&&pd.defaultView;if(!fe||!pw)return null;
  const tb=CFG.top?pd.querySelector(CFG.top):pd.getElementById('dmTop'),tt=CFG.tabs?pd.querySelector(CFG.tabs):(pd.getElementById('dmTabs')||pd.querySelector('.tabbar'));   // 線上版用 CFG.top／CFG.tabs 指定外層的頂部列與底部分頁列
  const top=Math.max(0,shown(tb)?tb.getBoundingClientRect().bottom:0),bot=Math.min(pw.innerHeight,shown(tt)?tt.getBoundingClientRect().top:pw.innerHeight);
  return bot-top>=120?{fe,pw,top,bot}:null;}catch(e){return null;}}
// 🎯 把外層頁面捲到地圖：地圖框比可視範圍高（放大後）→ 框頂對齊頂部列下緣，地圖涵蓋整個畫面；
// 地圖框比較矮 → 只在被切到時捲到剛好整個露出。所有聚焦（起點、跟隨、聚焦開關、雪橇犬）開始前都先做這一步。
function inFixed(e){try{const w=e.ownerDocument.defaultView;for(let q=e;q&&q.nodeType===1;q=q.parentElement)if(w.getComputedStyle(q).position==='fixed')return true;}catch(x){}return false;}
function pageFit(){if(CFG.page===false)return;const B=outerBand();if(!B||inFixed(B.fe))return;   // 地圖測試等浮層裡的地圖不捲外層頁面
  const fr=B.fe.getBoundingClientRect(),band=B.bot-B.top;let dy=0;
  if(fr.height>=band-4)dy=fr.top-B.top;else if(fr.top<B.top)dy=fr.top-B.top;else if(fr.bottom>B.bot)dy=fr.bottom-B.bot;
  if(Math.abs(dy)>=2){try{B.pw.scrollBy({top:dy,left:0,behavior:'instant'});}catch(e){B.pw.scrollBy(0,dy);}}}
window.__LBR_PAGE_FIT__=pageFit;
// 2026-12-18 頁面捲動模式（lbr_mappage 設 __LBR_PAGE_SCROLL__）：地圖框＝整張地圖高，地圖本身不上下捲，
// 垂直方向的聚焦／跟隨改捲外層頁面；可捲範圍限制在地圖框涵蓋可視範圍（頂部列～底部分頁列）之內。
function feTop(){try{const f=window.frameElement;return f?f.getBoundingClientRect().top+f.clientTop:0;}catch(e){return 0;}}
function pageV(){if(!window.__LBR_PAGE_SCROLL__||CFG.page===false)return null;const B=outerBand();if(!B||inFixed(B.fe))return null;
  try{if(typeof window.__LBR_FIT_FRAME__==='function')window.__LBR_FIT_FRAME__();}catch(e){}
  const fr=B.fe.getBoundingClientRect(),sy=B.pw.pageYOffset,ftop=sy+fr.top+B.fe.clientTop,band=B.bot-B.top,de=B.fe.ownerDocument.documentElement;
  const dmax=Math.max(0,de.scrollHeight-B.pw.innerHeight);let lo=sy,hi=sy;
  if(fr.height>band+2){lo=sy+fr.top-B.top;hi=sy+fr.bottom-B.bot;}   // 地圖框比可視範圍矮：整張都看得到，不必上下動
  lo=Math.max(0,Math.min(dmax,lo));hi=Math.max(lo,Math.min(dmax,hi));
  return {pw:B.pw,sy:sy,ftop:ftop,mid:(B.top+B.bot)/2,lo:lo,hi:hi,h:band};}
function vClamp(V,t){return Math.max(V.lo,Math.min(V.hi,t));}
function vSet(V,t,smooth){try{V.pw.scrollTo({top:t,left:V.pw.pageXOffset,behavior:smooth?'smooth':'instant'});}catch(e){V.pw.scrollTo(V.pw.pageXOffset,t);}}
// 地圖在手機上可能有一部分被外層頂部列／底部分頁擋住或捲出畫面：以「看得到的那一塊」的中心為準
function viewBand(){const wr=wrap.getBoundingClientRect();let top=wr.top+wrap.clientTop,bot=top+wrap.clientHeight;
  const B=outerBand();if(B){const fr=B.fe.getBoundingClientRect();const t2=Math.max(top,B.top-fr.top),b2=Math.min(bot,B.bot-fr.top);if(b2-t2>=80){top=t2;bot=b2;}}
  return {mid:(top+bot)/2-(wr.top+wrap.clientTop)};}
function targetOf(p){const wr=wrap.getBoundingClientRect();const mx=Math.max(0,wrap.scrollWidth-wrap.clientWidth),my=Math.max(0,wrap.scrollHeight-wrap.clientHeight);
  const l=Math.max(0,Math.min(mx,wrap.scrollLeft+(p.x-wr.left-wrap.clientLeft)-wrap.clientWidth/2)),V=pageV();
  if(V)return {l:l,t:vClamp(V,V.ftop+p.y-V.mid),V:V};
  return {l:l,t:Math.max(0,Math.min(my,wrap.scrollTop+(p.y-wr.top-wrap.clientTop)-viewBand().mid))};}
function centerOn(p,smooth){if(!p||on)return;const t=targetOf(p),sm=smooth&&!reduce();
  if(t.V){wrap.scrollTo({left:t.l,behavior:sm?'smooth':'auto'});vSet(t.V,t.t,sm);return;}
  wrap.scrollTo({left:t.l,top:t.t,behavior:sm?'smooth':'auto'});}
let flashT=0;
function flashStart(id){
  clearTimeout(flashT);const old=document.getElementById('lbrStartFlash');if(old)old.remove();svg.classList.remove('lbr-start-flash');
  if(!id)return;
  if(id==='202'){void svg.getBoundingClientRect();svg.classList.add('lbr-start-flash');}
  else{const pl=roomPoly(id);if(!pl||!hitsG)return;const NS='http://www.w3.org/2000/svg',g=document.createElementNS(NS,'g');g.id='lbrStartFlash';g.setAttribute('pointer-events','none');
    const c=document.createElementNS(NS,'polygon');c.setAttribute('points',pl.getAttribute('points'));g.appendChild(c);hitsG.parentNode.insertBefore(g,hitsG);}
  flashT=setTimeout(function(){const o=document.getElementById('lbrStartFlash');if(o)o.remove();svg.classList.remove('lbr-start-flash');},3000);
}
let lastStartFocus=0;
// 放大到 3 倍（沿用地圖本身的「＋放大」按鈕，外層高度與按鈕狀態都照原本流程更新），並讓目標維持在原本的螢幕位置
const FOCUS_ZOOM=3;
function zoomF(){const w=wrap.clientWidth;return w?svg.getBoundingClientRect().width/w:1;}
function zoomIn(getPt,cb){
  const zb=document.getElementById('zoomInBtn');
  pageFit();
  if(zoomF()>=FOCUS_ZOOM-.1||!zb){cb();return;}
  const wr=wrap.getBoundingClientRect(),p0=getPt(),rx=p0?p0.x-wr.left:wrap.clientWidth/2,ry=p0?p0.y-wr.top:wrap.clientHeight/2,ryO=wr.top+ry+feTop();
  let n=Math.max(0,FOCUS_ZOOM-Math.round(zoomF()));while(n-->0&&!zb.disabled)zb.click();
  const anchor=function(){const p=getPt();if(!p)return;const w2=wrap.getBoundingClientRect();wrap.scrollLeft+=(p.x-w2.left)-rx;
    const V=pageV();if(V)vSet(V,vClamp(V,V.sy+(p.y+feTop())-ryO));else wrap.scrollTop+=(p.y-w2.top)-ry;};
  anchor();
  // 等外層把地圖框高度調好再置中：iframe 一被調整大小（resize）就立刻置中；
  // 高度沒變（已到上限）時，同源外層幾幀內就處理完訊息，不必再等；最多 140ms 當保險。
  let done=false,tm=0,raf=0,fr=0;const h0=window.innerHeight;let same=false;try{same=!!window.frameElement;}catch(e){}
  const fin=function(){if(done)return;done=true;window.removeEventListener('resize',onR);clearTimeout(tm);if(raf)cancelAnimationFrame(raf);pageFit();anchor();cb();};
  const onR=function(){requestAnimationFrame(fin);};
  const tick=function(){raf=0;if(window.innerHeight!==h0){onR();return;}if(same&&++fr>=3){fin();return;}raf=requestAnimationFrame(tick);};
  window.addEventListener('resize',onR);raf=requestAnimationFrame(tick);tm=setTimeout(fin,140);
}
function focusStart(){if(!USE_START)return;const now=Date.now();if(now-lastStartFocus<500)return;lastStartFocus=now;const id=startRoom();if(!id)return;
  zoomIn(function(){return roomPoint(id);},function(){centerOn(roomPoint(id),true);flashStart(id);});}
window.__LBR_FOCUS_START__=focusStart;
const rb=document.getElementById('resetPlayerBtn');if(rb)rb.addEventListener('click',function(){setTimeout(focusStart,60);});
// 跟隨：玩家點房間後，人物移動期間每一幀把畫面往人物中心靠（減少動態效果：到達後才一次跳過去）
let fRaf=0,followDirty=false;
// 手動按「＋放大／－縮小」：地圖本身會把畫面跳回左上角，聚焦開啟時改成以人物為錨點（人物留在原本的螢幕位置），
// 跟隨中則通知跟隨重新量版面；外層調整地圖框大小（resize）時也重新量。
(function(){const zp=document.getElementById('zoomPair');if(!zp)return;let pre=null;
  zp.addEventListener('click',function(e){pre=null;if(!follow||!e.target.closest('#zoomInBtn,#zoomOutBtn'))return;const p=charPoint();if(!p)return;const w=wrap.getBoundingClientRect();pre={x:p.x-w.left,y:p.y-w.top,o:p.y+feTop()};},true);
  zp.addEventListener('click',function(){if(!pre)return;const p=charPoint();if(p){const w=wrap.getBoundingClientRect();wrap.scrollLeft+=(p.x-w.left)-pre.x;
    const V=pageV();if(V)vSet(V,vClamp(V,V.sy+(p.y+feTop())-pre.o));else wrap.scrollTop+=(p.y-w.top)-pre.y;}pre=null;followDirty=true;});
  window.addEventListener('resize',function(){followDirty=true;});
})();
function isMoving(){try{return !!moving;}catch(e){return false;}}
// 跟隨（效能版）：只在開始時量一次版面，之後每幀純計算、不再讀版面；
// 人物在畫面中央區域內時地圖不動，走到邊緣（中央 50% 以外）才平順地把畫面拉回人物，拉到接近中心就停，避免整張地圖每幀重畫。
function followRun(toStart,force){
  if(fRaf)cancelAnimationFrame(fRaf);
  if(!svg.getScreenCTM()){if(toStart)focusStart();return;}
  // 量一次版面；手動放大／縮小或外層調整地圖框大小後（followDirty）重新量
  let m,ox,oy,sl,st,cw,midY,mx,lo,hi,vh,zx,zy,V=null,lastV=0;
  const setV=function(t){if(V){vSet(V,t);lastV=V.pw.pageYOffset;}else wrap.scrollTop=t;};
  const measure=function(){m=svg.getScreenCTM();V=pageV();const wr=wrap.getBoundingClientRect(),bx=wr.left+wrap.clientLeft,by=wr.top+wrap.clientTop;
    sl=wrap.scrollLeft;ox=sl-bx;   // 內容座標＝螢幕座標−容器位置＋量測時的捲動量
    cw=wrap.clientWidth;mx=Math.max(0,wrap.scrollWidth-cw);zx=cw*.15;
    if(V){st=lastV=V.sy;oy=V.ftop;midY=V.mid;lo=V.lo;hi=V.hi;vh=V.h;zy=vh*.15;}   // 頁面捲動模式：垂直用外層頁面座標
    else{st=wrap.scrollTop;oy=st-by;midY=viewBand().mid;lo=0;hi=Math.max(0,wrap.scrollHeight-wrap.clientHeight);vh=wrap.clientHeight;zy=Math.min(midY,vh-midY)*.3;}};
  measure();followDirty=false;
  const t0=performance.now();let seen=false,endAt=0,chasing=!!force,prevT=0;
  const step=function(now){
    fRaf=0;if(on)return;   // 玩家自己拖地圖：停止跟隨
    if(V&&Math.abs(V.pw.pageYOffset-lastV)>3)return;   // 玩家自己捲動了頁面：停止跟隨，不和玩家互相拉扯
    const mv=isMoving();if(mv)seen=true;
    if(followDirty){followDirty=false;measure();if(!m)return;}
    if(!seen&&!chasing&&now-t0>400){if(toStart)focusStart();return;}   // 沒有開始移動（步數不足、行動已鎖定等）
    if(seen&&!mv&&!endAt)endAt=now;
    if(!seen&&!chasing&&now-t0>400)return;
    if(lastXY){
      const x=lastXY.x,y=-lastXY.y,cx=m.a*x+m.c*y+m.e+ox,cy=m.b*x+m.d*y+m.f+oy;
      const tl=Math.max(0,Math.min(mx,cx-cw/2)),tt=Math.max(lo,Math.min(hi,cy-midY));
      const dx=tl-sl,dy=tt-st;
      if(!chasing&&(Math.abs(dx)>zx||Math.abs(dy)>zy))chasing=true;
      if(chasing){
        if(reduce()){sl=tl;st=tt;wrap.scrollLeft=sl;setV(st);chasing=false;}
        else{
          // 2026-12-11：依實際幀間隔換算（手機掉幀時不會越跟越慢）；人物離中心越遠拉得越快（直升機飛行速度快，原本固定 12% 會被甩出畫面）
          const dt=prevT?Math.min(64,now-prevT):16.7,far=Math.max(Math.abs(dx)/cw,Math.abs(dy)/(vh||cw)),base=far>.25?.3:far>.12?.2:.12,k=1-Math.pow(1-base,dt/16.7);
          const nl=Math.round(sl+dx*k),nt=Math.round(st+dy*k);
          if(nl!==Math.round(sl))wrap.scrollLeft=nl;if(nt!==Math.round(st))setV(nt);sl+=dx*k;st+=dy*k;
          if(Math.abs(tl-sl)<cw*.03&&Math.abs(tt-st)<cw*.03)chasing=false;}
      }
    }
    if((endAt||(!seen&&now-t0>400))&&!chasing&&(reduce()||!endAt||now-endAt>150)){if(toStart){lastStartFocus=0;flashStart(startRoom());}return;}
    if(now-t0>20000)return;
    prevT=now;fRaf=requestAnimationFrame(step);
  };
  fRaf=requestAnimationFrame(step);
}
// 🐺 聚焦雪橇犬（馴獸師派遣獵犬後由外層呼叫）：放大到 3 倍並以雪橇犬為中心跟隨，直到牠停下來（最多 15 秒；玩家自己拖地圖就停止）
// 2026-12-11：改用雪橇犬的「邏輯位置」（LBRDog.state().pos，腳底往上約半個身高），不再量精靈圖外框——
// 爬梯／坐下各格的寬度與錨點不同（還有左右鏡像格），外框中心每幾幀就左右跳動上百像素，鏡頭跟著來回甩＝晃動。
function dogPoint(){const g=document.getElementById('lbrDog');if(!g||g.style.display==='none')return null;
  try{const st=window.LBRDog&&window.LBRDog.state(),h=g.parentNode,m=st&&st.pos&&h&&h.getScreenCTM&&h.getScreenCTM();
    if(m){const p=svg.createSVGPoint();p.x=st.pos[0];p.y=st.pos[1]+100;const q=p.matrixTransform(m);return {x:q.x,y:q.y};}}catch(e){}
  const r=(g.querySelector('svg')||g).getBoundingClientRect();if(!r.width&&!r.height)return null;return {x:r.left+r.width/2,y:r.top+r.height/2};}
let dRaf=0;
// 玩家自己用滑鼠滾輪捲地圖：停止跟隨雪橇犬（不要和玩家互相拉扯）
wrap.addEventListener('wheel',function(){if(dRaf){cancelAnimationFrame(dRaf);dRaf=0;}},{passive:true});
window.__LBR_FOCUS_DOG__=function(){
  if(dRaf)cancelAnimationFrame(dRaf);dRaf=0;if(fRaf){cancelAnimationFrame(fRaf);fRaf=0;}
  const getPt=function(){return dogPoint()||charPoint();};
  // 派遣（重播出發動畫）會排隊到下一次檢查（最多約 150ms）才開始，狗這時還在上一次的目的地：
  // 先等牠回到人物身邊出發（mode＝dispatch，最多等 0.9 秒）再放大，避免鏡頭先飛到目的地又甩回人物
  const w0=performance.now();
  const wait=function(){dRaf=0;let md='';try{md=window.LBRDog.state().mode;}catch(e){}
    if(md==='dispatch'||performance.now()-w0>900){go();return;}dRaf=requestAnimationFrame(wait);};
  dRaf=requestAnimationFrame(wait);
  const go=function(){zoomIn(getPt,function(){
    const t0=performance.now();let last=null,stillT=0;
    const step=function(now){
      dRaf=0;if(on)return;
      const p=getPt();if(!p)return;
      const t=targetOf(p),V=t.V,cur=V?V.sy:wrap.scrollTop,dl=t.l-wrap.scrollLeft,dt=t.t-cur;
      const vt=function(y){if(V)vSet(V,y);else wrap.scrollTop=y;};
      if(reduce()){wrap.scrollLeft=t.l;vt(t.t);}
      else{const k=now-t0<300?.25:.14;if(Math.abs(dl)>=1)wrap.scrollLeft+=Math.round(dl*k)||Math.sign(dl);if(Math.abs(dt)>=1)vt(cur+(Math.round(dt*k)||Math.sign(dt)));}
      const mv=!last||Math.abs(p.x-last.x)+Math.abs(p.y-last.y)>.5;last=p;
      if(mv)stillT=now;
      // 狗出發前要等人物停下約半秒：前 1.2 秒不判定「已停止」
      if(now-t0>1200&&now-stillT>700&&Math.abs(dl)<4&&Math.abs(dt)<4)return;
      if(now-t0>15000)return;
      dRaf=requestAnimationFrame(step);
    };
    dRaf=requestAnimationFrame(step);
  });};
};
// 角色圖層保險：角色的「廊橋下」圖層（lbrCharBase）必須緊貼在廊橋（#bridgeBack）前面；
// 角色模組若比廊橋早建立圖層，會退而放到最上層，造成人物蓋過廊橋。地圖圖層有變動時檢查並放回正確位置。
(function(){
  const fix=function(){const b=document.getElementById('lbrCharBase'),br=document.getElementById('bridgeBack');if(b&&br&&br.parentNode===svg&&b.nextSibling!==br)svg.insertBefore(b,br);};
  try{new MutationObserver(fix).observe(svg,{childList:true});}catch(e){}
  fix();setTimeout(fix,500);setTimeout(fix,2000);
})();
wrap.addEventListener('click',function(e){
  if(window.__LBR_DM_INFO_MODE__)return;
  const r=e.target&&e.target.dataset&&e.target.dataset.room;if(!r)return;
  const isStart=USE_START&&String(r).toUpperCase()===startRoom();
  if(follow){if(isStart&&!isMoving()&&String(currentRoom||'').toUpperCase()===startRoom()){setTimeout(focusStart,0);return;}
    zoomIn(charPoint,function(){followRun(isStart,true);});}
  else if(isStart)setTimeout(focusStart,0);
},true);
})();
