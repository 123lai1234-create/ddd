/* 📜 地圖「頁面捲動」手勢（2026-12-18）—— 玩家端新版介面（player.html）與線上版行動地圖（online.html）共用，注入地圖 iframe 執行。
   設計（使用者 12/18）：地圖框的高度永遠＝整張地圖（放大後也一樣，最上到最下都在框內），所以地圖不需要上下平移：
   ・單指上下滑＝捲動整個頁面：地圖設 touch-action:pan-y，交給瀏覽器原生捲動（不用 JS 攔截 touchmove，避免 iOS 卡頓）。
   ・單指左右滑＝左右移動地圖（放大後）。
   ・雙指＝縮放地圖（pan-y 會關掉瀏覽器內建縮放，這裡自己處理；放開後對齊最接近的 1～4 倍，與「＋放大／－縮小」按鈕同一套狀態）。
   ・點一下選房間、長按看說明：照常。
   對外：window.__LBR_PAGE_SCROLL__＝true（🎯聚焦模組據此改捲外層頁面）、__LBR_FIT_FRAME__()（立刻把地圖框高度調成整張地圖）、
   __LBR_PAGE_VBY__(dy)（垂直方向改捲外層頁面，直升機延伸地圖時保持畫面不跳）。 */
(function(){
'use strict';
const wrap=document.getElementById('mapWrap'),svg=document.getElementById('map');if(!wrap||!svg)return;
let FE=null,PW=null;try{FE=window.frameElement;PW=FE&&FE.ownerDocument.defaultView;void PW.document;}catch(e){FE=null;PW=null;}
(function(){const st=document.createElement('style');st.id='lbrMapPageCss';
  st.textContent='html body #layout,html body #mapWrap,html body #map{touch-action:pan-y!important}'
    +'html body #mapWrap{height:auto!important;max-height:none!important;overflow-x:auto!important;overflow-y:hidden!important;overscroll-behavior-x:contain!important;overscroll-behavior-y:auto!important}';
  document.head.appendChild(st);})();
window.__LBR_PAGE_SCROLL__=true;
window.__LBR_TOUCH_AXIS_OWNER__=true;window.__LBR_TOUCH_AXIS__='';
// ---- 地圖框高度＝整張地圖（含按鈕列與水平捲軸）----
function need(){const r=wrap.getBoundingClientRect();return Math.ceil(r.bottom+(window.pageYOffset||0));}
function fit(){if(!FE)return;const h=need();if(h<60)return;const cur=parseFloat(FE.style.height)||0;
  if(Math.abs(cur-h)>1){FE.style.maxHeight='none';FE.style.height=h+'px';}}
window.__LBR_FIT_FRAME__=fit;
fit();
try{const ro=new ResizeObserver(function(){fit();});ro.observe(wrap);const bar=document.getElementById('bar');if(bar)ro.observe(bar);}catch(e){}
window.addEventListener('resize',fit);
window.addEventListener('load',fit);
// 垂直位移改由外層頁面處理（先把框高度調好，外層才捲得到）
function vby(dy){if(!PW||!dy)return;fit();try{PW.scrollBy({top:dy,left:0,behavior:'instant'});}catch(e){PW.scrollBy(0,dy);}}
window.__LBR_PAGE_VBY__=vby;
function feTop(){try{return FE?FE.getBoundingClientRect().top:0;}catch(e){return 0;}}
// ---- 單指：左右＝移動地圖；上下＝瀏覽器原生捲動頁面 ----
let mode='',sx=0,sy=0,l0=0,lx=0,lt=0,vx=0,glideRaf=0,tapRoom='';
function stopGlide(){if(glideRaf){cancelAnimationFrame(glideRaf);glideRaf=0;}}
function glide(){let x=vx,prev=performance.now();if(Math.abs(x)<=.8)return;
  const step=function(now){const dt=Math.min(32,now-prev);prev=now;x*=Math.pow(.94,dt/16);if(Math.abs(x)<.2){glideRaf=0;return;}wrap.scrollLeft+=x*dt/16;glideRaf=requestAnimationFrame(step);};
  glideRaf=requestAnimationFrame(step);}
// ---- 雙指縮放 ----
let pz=null;   // {d0,f0,fx,fy}
function curF(){const w=wrap.clientWidth;return w?svg.getBoundingClientRect().width/w:1;}
function mid(ts){const a=ts[0],b=ts[1];return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2+feTop()};}   // y 用外層座標（外層捲動時 iframe 內的座標會變）
function dist(ts){return Math.hypot(ts[0].clientX-ts[1].clientX,ts[0].clientY-ts[1].clientY)||1;}
// 讓地圖上比例位置 (fx,fy) 的點落在 (mx＝iframe 內水平座標, my＝外層垂直座標)
function anchor(fx,fy,mx,my){
  fit();const r=svg.getBoundingClientRect();
  wrap.scrollLeft+=(r.left+fx*r.width)-mx;
  vby((feTop()+r.top+fy*r.height)-my);
}
function setWidth(f){const ws=svg.style.width||'',unit=/px$/.test(ws)?'px':'%';
  if(unit==='px')svg.style.width=(f*wrap.clientWidth)+'px';else svg.style.width=(f*100)+'%';svg.style.height='auto';}
function pinchStart(ts){const m=mid(ts),r=svg.getBoundingClientRect();
  pz={d0:dist(ts),f0:curF(),fx:(m.x-r.left)/(r.width||1),fy:(m.y-feTop()-r.top)/(r.height||1),m};}
function pinchMove(ts){if(!pz)return;const m=mid(ts),d=dist(ts);let f=pz.f0*d/pz.d0;
  if(f<1||f>4){f=Math.max(1,Math.min(4,f));pz.f0=f;pz.d0=d;}   // 到達極限後重設基準，反向操作時不會有死區
  setWidth(f);anchor(pz.fx,pz.fy,m.x,m.y);pz.m=m;}
// 放開：對齊最接近的整數倍率，用地圖本身的按鈕切換（按鈕狀態、外層、🎯聚焦都照原本流程更新）
function pinchEnd(){if(!pz)return;const p=pz;pz=null;
  const n=Math.max(1,Math.min(4,Math.round(curF()))),rb=document.getElementById('resetBtn'),zb=document.getElementById('zoomInBtn');
  try{if(rb&&rb.onclick)rb.onclick();for(let i=1;i<n;i++){if(zb&&!zb.disabled&&zb.onclick)zb.onclick();}}catch(e){}
  anchor(p.fx,p.fy,p.m.x,p.m.y);
  suppress(500);}
function suppress(ms){try{suppressMapClickUntil=Math.max(suppressMapClickUntil||0,Date.now()+ms);}catch(e){}}
wrap.addEventListener('touchstart',function(e){
  stopGlide();
  const n=e.touches?e.touches.length:0;
  if(n>=2){
    // 第二指落下：取消瀏覽器自己的手勢，改由這裡縮放
    if(e.cancelable)e.preventDefault();
    mode='pinch';window.__LBR_TOUCH_AXIS__='v';pinchStart(e.touches);return;
  }
  if(n!==1){mode='';return;}
  window.__LBR_TOUCH_AXIS__='';
  const t=e.touches[0];mode='pending';sx=lx=t.clientX;sy=t.clientY;l0=wrap.scrollLeft;lt=performance.now();vx=0;
  const el=document.elementFromPoint(t.clientX,t.clientY);tapRoom=(el&&el.dataset&&el.dataset.room)||'';
},{capture:true,passive:false});
wrap.addEventListener('touchmove',function(e){
  const n=e.touches?e.touches.length:0;
  if(mode==='pinch'){
    if(n>=2){if(e.cancelable)e.preventDefault();e.stopPropagation();pinchMove(e.touches);}   // 不讓地圖本體舊的雙指縮放（改 viewBox）接手
    return;
  }
  if(n!==1||!mode)return;
  const t=e.touches[0];
  if(mode==='pending'){
    if(!e.cancelable){mode='v';window.__LBR_TOUCH_AXIS__='v';return;}   // 瀏覽器已經在捲動頁面
    const dx=t.clientX-sx,dy=t.clientY-sy;
    if(Math.hypot(dx,dy)<8)return;   // 不 preventDefault：第一個 touchmove 被擋掉，整個手勢就不能捲頁面了
    mode=Math.abs(dx)>Math.abs(dy)*1.15?'h':'v';window.__LBR_TOUCH_AXIS__='v';   // 'v'：地圖本體不要自己再左右拖（這裡處理）
    if(mode==='h'){sx=lx=t.clientX;l0=wrap.scrollLeft;lt=performance.now();}
  }
  if(mode!=='h')return;
  if(e.cancelable)e.preventDefault();   // 已判定左右：不讓瀏覽器中途改成上下捲動（不擋事件傳遞：長按計時器要收到移動才會取消）
  const dx=t.clientX-sx;wrap.scrollLeft=l0-dx;
  const now=performance.now(),dt=Math.max(1,now-lt);vx=vx*.5+((lx-t.clientX)/dt*16)*.5;lx=t.clientX;lt=now;
},{capture:true,passive:false});
wrap.addEventListener('touchend',function(e){
  const n=e.touches?e.touches.length:0;
  if(mode==='pinch'){if(n<2){pinchEnd();mode=n?'done':'';}return;}
  if(mode==='done'){if(!n)mode='';return;}
  const m=mode;mode='';
  if(m==='h'){glide();return;}
  if(m==='v')return;
  if(window.__LBR_DM_INFO_MODE__&&tapRoom){   // ⓘ解說模式：點房間看說明，不移動人物
    if(e.cancelable)e.preventDefault();
    suppress(900);
    try{if(window.__LBR_START_PICK_SUPPRESS__)window.__LBR_START_PICK_SUPPRESS__(900);}catch(_){}
    window.parent.postMessage({type:'LBR_DM_ROOM_TAP',room:tapRoom},'*');
  }
},{capture:true,passive:false});
wrap.addEventListener('touchcancel',function(){if(mode==='pinch')pinchEnd();mode='';},{capture:true,passive:true});
// 電腦：滾輪＝捲動頁面（原生，不讓地圖本體／舊的滾輪縮放攔下）；Ctrl＋滾輪（觸控板捏合）＝縮放地圖，停下後對齊整數倍率
let wz=null,wzT=0;
wrap.addEventListener('wheel',function(e){
  if(window.__LBR_START_PICK__)return;
  e.stopImmediatePropagation();
  if(!e.ctrlKey)return;
  e.preventDefault();
  const r=svg.getBoundingClientRect(),my=e.clientY+feTop();
  if(!wz)wz={fx:(e.clientX-r.left)/(r.width||1),fy:(e.clientY-r.top)/(r.height||1),m:{x:e.clientX,y:my}};
  else wz.m={x:e.clientX,y:my};
  const u=e.deltaMode===1?16:e.deltaMode===2?100:1,f=Math.max(1,Math.min(4,curF()*Math.exp(-e.deltaY*u*.01)));
  setWidth(f);anchor(wz.fx,wz.fy,wz.m.x,wz.m.y);
  clearTimeout(wzT);wzT=setTimeout(function(){pz=wz;wz=null;pinchEnd();},220);
},{capture:true,passive:false});
// iOS：pan-y 之外再保險擋掉頁面層級的捏合縮放（只在地圖上）
['gesturestart','gesturechange'].forEach(function(n){wrap.addEventListener(n,function(e){if(e.cancelable)e.preventDefault();},{passive:false});});
})();
