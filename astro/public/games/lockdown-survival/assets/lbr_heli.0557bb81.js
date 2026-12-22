/* 🚁 直升機精靈圖（2026-12-11）—— 取代地圖核心 202 停機坪的 SVG 直升機
   玩家端地圖（player.html 的 HELI_TAG，體驗版同）、體驗版「🗺️ 地圖測試」、導覽頁（tour.html 的 HELI_TAG）注入地圖 iframe 載入；GM 地圖沒有載入。
   - 停機坪：畫一塊帶透視的地面，腳架踩在上面；202 房號與「停機坪」移到尾桁下方的空位
   - 起點＝202：直升機周圍黃色光暈閃爍（同腎上腺素人物的光暈做法），精靈圖本身不閃；回到 202＝藍色光暈（不閃）
   - 202 搭直升機（地圖核心的 flyToken）：人物跑到艙門上機 → 啟動旋翼、起飛 → 沿弧線飛到目的地上空（弧線會抬高到機身不碰任何屋頂）
     （艙門在落點正上方；腳架離下方最高的屋頂 CLEAR 以上）→ 開艙門放纜繩 → 人物垂降落地（這時才算抵達）
     → 收纜繩、關艙門、調頭返回停機坪降落、旋翼停止
   - 退回 202（反向）：直升機飛去接人，人物沿纜繩爬上艙門，飛回停機坪降落後下機
   - 起降期間地圖上方／左方暫時延伸（天空），直升機停好後恢復原本大小
   素材在 /sprite/heli/（機身 8 格、旋翼、尾槳、塵土；檔名帶雜湊，改內容要改檔名並更新下面的網址）
   ⚠️ 本檔檔名帶雜湊：改內容後要改檔名，並更新引用它的地方（player.html 的 HELI_JS、tour.html 的 HELI_TAG），再重新產生 demo.html */
(function(){
'use strict';
if(window.LBRHeli)return;
const NS='http://www.w3.org/2000/svg';
const DIR='/sprite/heli/';
const URL_BODY=DIR+'heli_body.046fb66b.webp',URL_ROTOR=DIR+'heli_rotor.8edfc529.webp',URL_FAN=DIR+'heli_fan.b8c322a5.webp',URL_DUST=DIR+'heli_dust.560d2bba.webp';
// body: 名稱 → [欄, 列, 重心x, 重心y, 最低點y, 旋翼軸x, 旋翼軸y, 原圖機頭方向, 原圖前傾度數]（格子 256×256）
const META={body:{lvl:[0,0,144.7,139.7,204,109.8,83.4,-1,0],t1:[1,0,147.3,134.2,201,119.3,75.9,-1,0],t2:[2,0,127.8,131.8,207,127.7,74.4,0,0],t3:[3,0,109.5,133.4,197,133.7,75.4,1,0],
  up7:[0,1,113.2,140.1,197,138.5,77.6,1,-7],up12:[1,1,115.3,127.0,186,137.1,62.5,1,-12],door1:[2,1,111.7,128.6,188,136.2,64.6,1,-14],door2:[3,1,109.0,127.2,187,136.4,62.7,1,-15]},
  rotor:{cw:256,ch:116,hx:128.5,hy:45.8},dust:{cw:256,ch:104,bx:128,by:100},
  fan:{c:128,d:102.5,n:5,cells:{lvl:[229,128.5,22,1],t1:[212,118.5,19,0.6],up7:[34.3,141,22,1],up12:[33.6,135.8,22,1],door1:[34.5,138.5,22,1],door2:[35,139.5,22,1]}}};
const S=5.6,RS=1,FLAT=0.55,OMEGA=1100,FANW=900,DUSTK=0.9;   // 大小：2026-12-12 使用者要求比範本（7）縮小約兩成；旋翼扁平度等是範本確認過的數值
const HF=225;          // 直升機弧線的「腳底」換算（與地圖角色預設相同）
const HOVER_UP=160;    // 起飛先垂直上升
const CLEAR=260;       // 懸停時腳架離下方最高屋頂（2026-12-11 使用者要求飛高一些，纜繩變長沒關係）
const VB=[-180,-1419.0487476300532,7055.689244516416,5099.048747630053];
const HB=META.body,HRm=META.rotor,HDm=META.dust,FM=META.fan;
const SK=HB.lvl[4]-HB.lvl[3];
const ABORT={};
const mk=(t,a,p)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e;};

let svg=null,wrap=null,L=null,ready=false,PAD_X=0,PAD_Y=0,X0=0,X1=0,Y1=0,roofs=[];
const H={x:0,y:0,face:-1,mode:'level',turnF:'lvl',flyF:'up12',doorF:'door1',rotor:0,tilt:0,ang:45,fan:0,hubX:0,bob:0};
let carrying=false,stillT=0,busy=false,rope=null,follow=null,clock=0,tweens=[],chain=Promise.resolve();
const ext={l:0,t:0},extT={l:0,t:0};
function personMoving(){let m=false;try{m=!!moving;}catch(e){}const now=performance.now();if(m)stillT=now;return m||now-stillT<700;}

/* ---------- 時鐘與補間 ---------- */
function tween(sec,fn){return new Promise(res=>tweens.push({t0:clock,sec:Math.max(0.001,sec),fn,res}));}
const wait=sec=>tween(sec,()=>{});
const ease=p=>p<.5?2*p*p:1-Math.pow(-2*p+2,2)/2,easeOut=p=>1-(1-p)*(1-p),easeIn=p=>p*p;

/* ---------- 地圖幾何 ---------- */
const parsePts=s=>String(s||'').trim().split(/\s+/).map(q=>q.split(',').map(Number));
function roofTop(xa,xb){let t=0;for(const r of roofs)if(r[2]>xa&&r[0]<xb)t=Math.min(t,r[1]);return t;}   // SVG y（越小越高）；沒有房間＝地面 0
const feetOff=()=>{try{const v=+window.LBRChar.settings.feet;return isFinite(v)?v:225;}catch(e){return 225;}};
function heliArcC(a,b){try{return heliArc(a.x,a.y,b.x,b.y);}catch(e){const top=Math.max(a.y,b.y)+400;return {x:(a.x+b.x)/2,y:2*top-(a.y+b.y)/2};}}
// 飛行高度（2026-12-11 使用者回饋：飛去 B101 時穿過 201 基因庫）：
// 巡航高度＝航線範圍內最高的屋頂再往上 FLY_CLEAR；落點懸停比巡航低時，先在落點上方垂直升降，再走弧線
// 弧線若仍會碰到屋頂（機頭兩個方向都算），就把弧頂往上抬
const FLY_CLEAR=150;
function cruiseY(xa,xb){return roofTop(Math.min(xa,xb)-900,Math.max(xa,xb)+900)-FLY_CLEAR;}
function flightArc(a,b){
  const c=heliArcC(a,b),e=bodyExt(1),w=Math.max(e.r,-e.l);
  for(let k=0;k<60;k++){
    let ok=true;
    for(let i=1;i<100;i++){const q=bez(a,c,b,i/100),sy=-q.y+HF;if(sy>roofTop(q.x-w,q.x+w)-FLY_CLEAR){ok=false;break;}}
    if(ok)break;c.y+=60;
  }
  return c;
}
function bez(a,c,b,s){const u=1-s;return {x:u*u*a.x+2*u*s*c.x+s*s*b.x,y:u*u*a.y+2*u*s*c.y+s*s*b.y};}
function arcLen(a,c,b,s0,s1){let n=0,p=bez(a,c,b,s0);for(let i=1;i<=40;i++){const q=bez(a,c,b,s0+(s1-s0)*i/40);n+=Math.hypot(q.x-p.x,q.y-p.y);p=q;}return n;}
function cellToWorld(name,px,py,face,x,y,tilt,bob){
  const m=HB[name],nat=m[7],ft=m[8],natDir=nat||1,mir=nat!==0&&nat!==face;
  const ax=x,ay=y-SK*S+(bob||0),extra=(tilt||0)+(name.startsWith('door')?-ft:0);
  const dx=(px-m[2])*S,dy=(py-m[3])*S,th=natDir*extra*Math.PI/180;
  let X=ax+dx*Math.cos(th)-dy*Math.sin(th);const Y=ay+dx*Math.sin(th)+dy*Math.cos(th);
  if(mir)X=2*ax-X;return {x:X,y:Y};
}
const DOOR_PT={door1:[147,151],door2:[150,151]},DOOR_TOP=124;
const doorOff=face=>cellToWorld('door2',DOOR_PT.door2[0],DOOR_PT.door2[1],face,0,0,0,0);
const doorNow=()=>cellToWorld(H.doorF,DOOR_PT[H.doorF][0],DOOR_PT[H.doorF][1],H.face,H.x,H.y,0,H.bob);
const doorTopNow=()=>{const t=cellToWorld(H.doorF,DOOR_PT[H.doorF][0],DOOR_TOP,H.face,H.x,H.y,0,H.bob);return {x:doorNow().x,y:t.y};};
function heliExt(face){const m=HB.lvl,nose=(22-m[2])*S,tail=(245-m[2])*S,hub=(m[5]-m[2])*S,rr=117*RS*S;const l=Math.min(nose,hub-rr),r=Math.max(tail,hub+rr);return face<0?{l,r}:{l:-r,r:-l};}
function bodyExt(face){const m=HB.lvl,nose=(22-m[2])*S,tail=(245-m[2])*S;return face<0?{l:nose,r:tail}:{l:-tail,r:-nose};}
const heliTopPx=()=>HB.lvl[4]-(HB.lvl[6]-51*RS*FLAT);
const padNode=()=>({x:PAD_X,y:-(PAD_Y-HOVER_UP)+HF});
const onPad=()=>Math.abs(H.x-PAD_X)<1&&Math.abs(H.y-PAD_Y)<1;
function floorUnder(x){const e=bodyExt(H.face);return x>=X0-200&&x<=X1+200?PAD_Y:roofTop(x+e.l*0.6,x+e.r*0.6);}
const airborne=()=>H.y<floorUnder(H.x)-22;
// 一趟的規劃：艙門在落點正上方；腳架離機身下方最高的屋頂 CLEAR
function planDrop(bx,by){
  const face=Math.sign(bx-PAD_X)||-1,off=doorOff(face),skidX=bx-off.x,e=bodyExt(face);
  const skidY=roofTop(skidX+e.l,skidX+e.r)-CLEAR;
  return {face,off,skidX,skidY,landFeet:-by+feetOff(),a:padNode(),h:{x:skidX,y:-skidY+HF}};
}

/* ---------- 起降時延伸地圖（上方天空、左邊空間），平時恢復 ---------- */
function needExt(x,y,face){const e=heliExt(face);return {t:Math.max(0,VB[1]-(y-heliTopPx()*S-60)),l:Math.max(0,VB[0]-(x+e.l-60))};}
function growExt(n){extT.t=Math.max(extT.t,n.t);extT.l=Math.max(extT.l,n.l);}
function preExt(a,b){const c=flightArc(a,b);for(let i=0;i<=24;i++){const q=bez(a,c,b,i/24);growExt(needExt(q.x,-q.y+HF,1));growExt(needExt(q.x,-q.y+HF,-1));}}
let vbSet='';
let myPct=0,myBase=0,myUnit='%';   // 延伸期間地圖寬度與原本地圖的寬度（沿用地圖原本的單位：放大按鈕用百分比、有些頁面用 px）
function applyExt(dt){
  if(busy||airborne())growExt(needExt(H.x,H.y,H.face));
  else{extT.t=0;extT.l=0;}
  // 人物已經下機、自己在走路時（🎯聚焦正在跟隨），延伸量先不變：每幀改大小會和跟隨鏡頭互相拉扯（2026-12-12 回報晃動），等人物停下再收回
  if(carrying||!personMoving()){
    const k=1-Math.pow(0.03,dt);ext.t+=(extT.t-ext.t)*k;ext.l+=(extT.l-ext.l)*k;
    if(Math.abs(ext.t-extT.t)<0.5)ext.t=extT.t;if(Math.abs(ext.l-extT.l)<0.5)ext.l=extT.l;
  }
  if(!wrap)return;
  const on=!!(ext.t||ext.l);
  if(!on&&!vbSet)return;
  const cv=(svg.getAttribute('viewBox')||'').trim().split(/[\s,]+/).map(Number);if(cv.length!==4||!cv[2])return;
  const ws=svg.style.width||'',unit=/px$/.test(ws)?'px':'%',pct=parseFloat(ws)||100;
  // 原本地圖的倍率：寬度還是我們上次設的＝沿用；否則是地圖的放大／縮小按鈕剛改過（換算回原本 viewBox 的倍率）
  const mine=myPct&&unit===myUnit&&Math.abs(pct-myPct)<1e-3&&(svg.getAttribute('viewBox')||'')===vbSet;
  const basePct=mine?myBase:pct*VB[2]/cv[2];
  const nv=on?[VB[0]-ext.l,VB[1]-ext.t,VB[2]+ext.l,VB[3]+ext.t].map(v=>+v.toFixed(2)):VB.slice();
  const wantPct=basePct*nv[2]/VB[2];
  if(nv.every((v,i)=>Math.abs(v-cv[i])<0.01)&&Math.abs(pct-wantPct)<1e-3){if(!on){vbSet='';myPct=0;}return;}
  // 以畫面中央那一點為錨：改大小前後這一點留在螢幕同一個位置
  const wr=wrap.getBoundingClientRect(),px=wr.left+wrap.clientLeft+wrap.clientWidth/2,py=wr.top+wrap.clientTop+wrap.clientHeight/2;
  let P=null;try{const q=svg.createSVGPoint();q.x=px;q.y=py;P=q.matrixTransform(svg.getScreenCTM().inverse());}catch(e){}
  const want=on?nv.join(' '):'-180 -1419.0487476300532 7055.689244516416 5099.048747630053';
  svg.setAttribute('viewBox',want);
  svg.style.width=+wantPct.toFixed(4)+unit;svg.style.height='auto';
  myPct=parseFloat(svg.style.width);myUnit=unit;myBase=basePct;vbSet=on?want:'';
  if(P){try{const q=P.matrixTransform(svg.getScreenCTM());wrap.scrollLeft+=q.x-px;const t0=wrap.scrollTop;wrap.scrollTop+=q.y-py;
    const rest=(q.y-py)-(wrap.scrollTop-t0);if(Math.abs(rest)>.5&&typeof window.__LBR_PAGE_VBY__==='function')window.__LBR_PAGE_VBY__(rest);}catch(e){}}   // 2026-12-18 頁面捲動模式：地圖本身不上下捲，改捲外層頁面
  try{window.dispatchEvent(new Event('resize'));}catch(e){}   // 讓 🎯聚焦 的跟隨重新量版面
}

/* ---------- 圖層 ---------- */
let gHeli,gBody,gRot,gFan,L_BODY,L_ROT,L_ROTC,L_FAN,L_DUST,ropeEls=[];
function imgSvg(url,w,h,p){const s=mk('svg',{overflow:'hidden',preserveAspectRatio:'none'},p);mk('image',{href:url,width:w,height:h},s);return s;}
function css(){
  const st=document.createElement('style');st.id='lbrHeliCss';
  st.textContent='#lbrHeli .hh{display:none}'+
    '#lbrHeli.halo-y .hh{display:inline;animation:lbrHeliHaloY .8s ease-in-out infinite}'+
    '#lbrHeli.halo-b .hh{display:inline;opacity:.9;filter:drop-shadow(0 0 28px #448aff) drop-shadow(0 0 64px #448aff)}'+
    '@keyframes lbrHeliHaloY{0%,100%{opacity:.28;filter:drop-shadow(0 0 28px #ffee00) drop-shadow(0 0 56px #ffee00)}50%{opacity:1;filter:drop-shadow(0 0 70px #ffee00) drop-shadow(0 0 135px #ffee00)}}'+
    '@media (prefers-reduced-motion:reduce){#lbrHeli.halo-y .hh{animation-duration:1.8s}}';
  document.head.appendChild(st);
}
function buildDeck(g){
  // 停機坪地面：直升機原圖帶一點俯視，兩根腳架一前一後；畫一塊有深度的平台讓腳架踩在上面（前緣＝原本的樓板）
  const yF=Y1-12,yB=Y1-185,xl=X0+6,xr=X1-6,ins=70;
  const d=mk('defs',{},g),gr=mk('linearGradient',{id:'lbrDeckG',x1:0,y1:0,x2:0,y2:1},d);
  [[0,'#2a3038'],[.55,'#3e4650'],[1,'#56606b']].forEach(s=>mk('stop',{offset:s[0],'stop-color':s[1]},gr));
  mk('polygon',{points:`${xl},${yF} ${xr},${yF} ${xr-ins},${yB} ${xl+ins},${yB}`,fill:'url(#lbrDeckG)',stroke:'#7d8894','stroke-width':4,'stroke-linejoin':'round'},g);
  mk('rect',{x:xl,y:yF,width:xr-xl,height:Y1-yF+6,fill:'#1d2228'},g);
  // 黃色安全邊線（透視內縮）
  const i1=34,yb2=yB+22,yf2=yF-18;
  mk('polygon',{points:`${xl+i1},${yf2} ${xr-i1},${yf2} ${xr-ins-i1*0.75},${yb2} ${xl+ins+i1*0.75},${yb2}`,fill:'none',stroke:'#f2c200','stroke-width':9,'stroke-dasharray':'70 45',opacity:.85},g);
  // H 圓圈（透視橢圓）
  const cx=PAD_X-17*S,cy=(yF+yB)/2+4;
  mk('ellipse',{cx,cy,rx:67*S,ry:62,fill:'none',stroke:'#e9edf2','stroke-width':11,opacity:.75},g);
  mk('path',{d:`M${cx-120} ${cy-34}L${cx-150} ${cy+34}M${cx+150} ${cy-34}L${cx+120} ${cy+34}M${cx-135} ${cy}H${cx+135}`,stroke:'#e9edf2','stroke-width':16,fill:'none',opacity:.75},g);
  // 前緣燈
  for(let x=xl+60;x<xr-30;x+=200){mk('circle',{cx:x,cy:yF+3,r:9,fill:'#b6ff7a'},g);mk('circle',{cx:x,cy:yF+3,r:22,fill:'#b6ff7a',opacity:.22},g);}
}
function build(){
  L=mk('g',{id:'lbrHeli','pointer-events':'none'});
  const old=document.querySelector('.layer-lbr_helicopter');
  old.after(L);old.style.display='none';   // 原本的 SVG 直升機整層藏起來（隱形障礙線仍保留給功能房名稱避讓）
  buildDeck(mk('g',{id:'lbrHeliDeck'},L));
  gHeli=mk('g',{},L);
  mk('use',{href:'#lbrHeliBody',class:'hh'},gHeli);   // 光暈：複製機身（不含旋翼）放在後面，加上外發光
  gBody=mk('g',{id:'lbrHeliBody'},gHeli);
  gFan=mk('g',{},gBody);L_FAN=imgSvg(URL_FAN,FM.c*FM.n,FM.c,gFan);L_FAN.setAttribute('width',FM.c);L_FAN.setAttribute('height',FM.c);L_FAN.setAttribute('x',-FM.c/2);L_FAN.setAttribute('y',-FM.c/2);
  L_BODY=imgSvg(URL_BODY,1024,512,gBody);
  gRot=mk('g',{},gHeli);
  const rl=()=>{const e=imgSvg(URL_ROTOR,1024,HRm.ch*5,gRot);e.setAttribute('width',HRm.cw);e.setAttribute('height',HRm.ch);e.setAttribute('x',-HRm.hx);e.setAttribute('y',-HRm.hy);return e;};
  L_ROTC=rl();L_ROT=rl();   // C＝靜止（無殘影）；另一層＝轉動（有殘影）
  L_DUST=imgSvg(URL_DUST,1024,HDm.ch*4,L);L_DUST.style.display='none';
  ropeEls=[mk('line',{stroke:'#1f2a12','stroke-width':18,'stroke-linecap':'round',opacity:0},L),mk('line',{stroke:'#556b2f','stroke-width':12,'stroke-linecap':'round',opacity:0},L)];
}

/* ---------- 202 房號與「停機坪」：移到尾桁下方的空位 ---------- */
function labelSpot(){const m=HB.lvl;return {l:PAD_X+(172-m[2])*S,r:PAD_X+(232-m[2])*S,cy:Y1-225};}
function moveRoomLabel(){
  try{
    const layer=document.querySelector('.layer-lbr_room_text');if(!layer)return;
    const t=[...layer.querySelectorAll('text')].find(e=>e.textContent.trim()==='202');if(!t)return;
    const tb=t.getBBox(),tcx=tb.x+tb.width/2,tcy=tb.y+tb.height/2;
    // 2026-12-20：地圖 iframe 被隱藏時（例如分頁切到別處）量到的大小是 0，算出的位移會把「202」「停機坪」推到畫面外 → 等看得到再搬
    if(!tb.width){clearTimeout(moveRoomLabel.tm);moveRoomLabel.tm=setTimeout(()=>{moveRoomLabel();moveFuncLabel();},400);return;}
    const pl=[...layer.querySelectorAll('polyline')].find(p=>{const b=p.getBBox();return tcx>=b.x&&tcx<=b.x+b.width&&tcy>=b.y&&tcy<=b.y+b.height;});
    const bb=pl?pl.getBBox():tb,sp=labelSpot();
    const dx=sp.l+bb.width/2-(bb.x+bb.width/2),dy=sp.cy-(bb.y+bb.height/2),tr=`translate(${dx.toFixed(1)} ${dy.toFixed(1)})`;
    t.setAttribute('transform',tr);if(pl)pl.setAttribute('transform',tr);
    const boxes=document.getElementById('labelBoxes');
    if(boxes&&pl)[...boxes.querySelectorAll('rect')].forEach(r=>{if(Math.abs(+r.getAttribute('x')-bb.x)<2&&Math.abs(+r.getAttribute('y')-bb.y)<2)r.setAttribute('transform',tr);});
    moveRoomLabel.w=bb.width;
  }catch(e){}
}
function moveFuncLabel(){
  try{
    const g=document.querySelector('#funcRoomLayer [data-func-room="202"]');if(!g)return;
    g.removeAttribute('transform');const b=g.getBBox(),sp=labelSpot();
    if(!b.width){clearTimeout(moveFuncLabel.tm);moveFuncLabel.tm=setTimeout(moveFuncLabel,400);return;}   // 隱藏中量不到：稍後再搬
    const left=sp.l+(moveRoomLabel.w||130)+40,cx=Math.max(left+b.width/2,(left+sp.r)/2);
    const dx=cx-(b.x+b.width/2),dy=sp.cy-(b.y+b.height/2);
    g.setAttribute('transform',`translate(${dx.toFixed(1)} ${dy.toFixed(1)})`);
    const fb=window.__LBR_FUNC_BLOCKS__;if(fb&&fb['202'])fb['202']={x:b.x+dx,y:b.y+dy,w:b.width,h:b.height};
  }catch(e){}
}

/* ---------- 繪製 ---------- */
function frameName(){return H.mode==='turn'?H.turnF:H.mode==='fly'?H.flyF:H.mode==='door'?H.doorF:'lvl';}
const dust={ph:'off',f:0};
function renderHeli(dt){
  const fl=floorUnder(H.x),alt=fl-H.y;
  const bob=(alt>22&&H.rotor>0.9)?Math.sin(clock*2.6)*9:0;
  H.bob=bob;const ax=H.x,ay=H.y-SK*S+bob;
  const name=frameName(),m=HB[name],nat=m[7],ft=m[8];
  const mir=nat!==0&&nat!==H.face&&!(H.mode==='turn'&&name!=='lvl');
  L_BODY.setAttribute('viewBox',(m[0]*256)+' '+(m[1]*256)+' 256 256');
  L_BODY.setAttribute('width',256*S);L_BODY.setAttribute('height',256*S);
  L_BODY.setAttribute('x',ax-m[2]*S);L_BODY.setAttribute('y',ay-m[3]*S);
  const extra=H.tilt+(H.mode==='door'?-ft:0),natDir=nat||1;
  gHeli.setAttribute('transform',(mir?`matrix(-1 0 0 1 ${2*ax} 0) `:'')+(extra?`rotate(${natDir*extra} ${ax} ${ay})`:''));
  const hx=ax+(m[5]-m[2])*S,hy=ay+(m[6]-m[3]-1)*S;
  gRot.setAttribute('transform',`translate(${hx} ${hy}) rotate(${natDir*ft}) scale(${RS*S} ${RS*S*FLAT})`);
  const ph=(H.ang%90+90)%90,k=Math.round(ph/11.25)%8,ks=Math.round(ph/7.5)%12;
  L_ROT.setAttribute('viewBox',((k%4)*HRm.cw)+' '+((k>>2)*HRm.ch)+' '+HRm.cw+' '+HRm.ch);
  L_ROTC.setAttribute('viewBox',((ks%4)*HRm.cw)+' '+((2+(ks>>2))*HRm.ch)+' '+HRm.cw+' '+HRm.ch);
  const trail=Math.min(1,Math.max(0,(H.rotor-0.25)/0.4)),blur=Math.max(0,(H.rotor-0.45)/0.55);
  L_ROTC.style.opacity=String(1-trail);L_ROT.style.opacity=String(trail*(1-0.45*blur));
  L_ROTC.style.display=trail>=1?'none':'';L_ROT.style.display=trail<=0?'none':'';
  const fc=FM.cells[name];
  if(fc){gFan.style.display='';const fx=ax+(fc[0]-m[2])*S,fy=ay+(fc[1]-m[3])*S,k2=fc[2]/FM.d*S;
    gFan.setAttribute('transform',`translate(${fx} ${fy}) scale(${k2*fc[3]} ${k2}) rotate(${H.fan})`);
    const fi=H.rotor>0.6?1+Math.floor(clock*20)%4:0;L_FAN.setAttribute('viewBox',(fi*FM.c)+' 0 '+FM.c+' '+FM.c);}
  else gFan.style.display='none';
  {const th=natDir*extra*Math.PI/180,dx=hx-ax,dy=hy-ay;let X=ax+dx*Math.cos(th)-dy*Math.sin(th);if(mir)X=2*ax-X;H.hubX=X;}
  // 起降氣流塵土：旋翼夠快、離地 200 以內
  const want=H.rotor>0.55&&alt<200&&alt>-40;   // 懸停（離屋頂 CLEAR）時不出現
  if(want&&(dust.ph==='off'||dust.ph==='out')){dust.f=dust.ph==='out'?4:0;dust.ph='in';}
  if(!want&&(dust.ph==='in'||dust.ph==='loop')){dust.ph='out';dust.f=12;}
  dust.f+=dt*12;
  if(dust.ph==='in'&&dust.f>=8)dust.ph='loop';
  if(dust.ph==='loop'&&dust.f>=12)dust.f=6+(dust.f-12);
  if(dust.ph==='out'&&dust.f>=16)dust.ph='off';
  if(dust.ph==='off')L_DUST.style.display='none';
  else{const fi=Math.min(15,Math.floor(dust.f)),ds=S*DUSTK*(0.75+0.25*H.rotor);
    L_DUST.style.display='';
    L_DUST.setAttribute('viewBox',((fi%4)*HDm.cw)+' '+((fi>>2)*HDm.ch)+' '+HDm.cw+' '+HDm.ch);
    L_DUST.setAttribute('width',HDm.cw*ds);L_DUST.setAttribute('height',HDm.ch*ds);
    L_DUST.setAttribute('x',H.hubX-HDm.bx*ds);L_DUST.setAttribute('y',fl+4-HDm.by*ds);
    L_DUST.style.opacity=String(Math.max(0.15,Math.min(1,1.2-Math.max(0,alt)/320)));}
  ropeEls.forEach(r=>{if(!rope){r.setAttribute('opacity',0);return;}r.setAttribute('opacity',1);r.setAttribute('x1',rope.x1);r.setAttribute('y1',rope.y1);r.setAttribute('x2',rope.x2);r.setAttribute('y2',rope.y2);});
  // 光暈：起點＝202 → 黃色閃爍；回到 202 → 藍色；飛行中不顯示
  const cl=svg.classList,parked=!busy&&onPad();
  L.classList.toggle('halo-y',parked&&(cl.contains('heli-blink')||cl.contains('lbr-start-flash')));
  L.classList.toggle('halo-b',parked&&!L.classList.contains('halo-y')&&cl.contains('heli-blue'));
}

/* ---------- 人物（地圖角色系統） ---------- */
function charEl(){return document.getElementById('lbrChar');}
function charAlpha(a){const c=charEl();if(!c)return;c.style.opacity=a>=1?'':String(Math.max(0,a));c.style.visibility=a<=0?'hidden':'';}
function person(x,feet,mv){renderToken(x,feetOff()-feet,mv);}   // 角色腳底（SVG y）＝ −y ＋ feet
function followHeli(){if(!follow)return;if(follow.live())renderToken(H.x,70*S-H.y);else{follow=null;charAlpha(1);dogReset();}}   // 中途被重設（回到起點等）：立刻讓人物重新出現   // 人物在機上（看不到）：讓 🎯聚焦 的鏡頭跟著直升機

/* ---------- 雪橇犬（馴獸師）：跟人物一起上下直升機 ---------- */
// 狗跟著角色的移動軌跡走（lbr_dog），人物在機上或纜繩上時狗會跟著跑到半空中：這段期間把狗藏起來，
// 人物落地後等狗回到人物身旁的地板上再淡入（狗自己用 style.opacity 做淡入淡出，這裡改用 filter 才不會互相蓋掉）
let dogWait=null;
function dogEl(){return window.LBRDog?document.getElementById('lbrDog'):null;}
function dogAlpha(a){const g=dogEl();if(g)g.style.filter=a>=1?'':'opacity('+Math.max(0,a).toFixed(3)+')';}
async function dogBoard(sec){if(!dogEl())return;dogWait=null;await tween(sec,p=>dogAlpha(1-p));dogAlpha(0);}
function dogLand(x,y){if(!dogEl())return;dogWait={x,y,t:clock};}   // (x,y)＝人物落地的節點
function dogTick(){
  if(!dogWait)return;const w=dogWait;
  if(w.f!=null){const a=(clock-w.f)/0.45;dogAlpha(a);if(a>=1)dogWait=null;return;}
  let ok=clock-w.t>4;
  try{const st=window.LBRDog.state(),pp=st&&st.pos;if(pp&&Math.abs(pp[1]+w.y)<6&&Math.abs(pp[0]-w.x)<450)ok=true;}catch(e){ok=true;}
  if(ok)w.f=clock;
}
function dogReset(){dogWait=null;dogAlpha(1);}
/* ---------- 鏡頭：搭直升機時拉遠（🎯聚焦開著且放大 3 倍以上時，用地圖的「－縮小」按鈕退一級；下一次點房間聚焦會再放大回來） ---------- */
function zoomOutForRide(){
  try{
    const fb=document.getElementById('dmMapFollow'),zo=document.getElementById('zoomOutBtn');
    if(!fb||!fb.classList.contains('on')||!zo||zo.disabled||!wrap||!wrap.clientWidth)return;
    if(svg.getBoundingClientRect().width/wrap.clientWidth*(VB[2]/((svg.getAttribute('viewBox')||'').split(/[\s,]+/).map(Number)[2]||VB[2]))<2.5)return;
    zo.click();
  }catch(e){}
}

/* ---------- 動作積木 ---------- */
async function spinTo(v,sec){const v0=H.rotor;await tween(sec,p=>H.rotor=v0+(v-v0)*(v>v0?easeIn(p):easeOut(p)));}
async function turnTo(face){
  if(H.face===face&&H.mode!=='turn')return;
  const seq=face>0?['t1','t2','t3']:['t3','t2','t1'];H.tilt=0;H.mode='turn';
  for(const f of seq){H.turnF=f;await wait(f==='t2'?0.26:0.2);}
  H.face=face;H.mode='level';
}
async function openDoor(open){
  if(open){H.mode='door';H.tilt=0;H.doorF='door1';await wait(0.18);H.doorF='door2';await wait(0.25);}
  else if(H.mode==='door'){H.doorF='door1';await wait(0.18);H.mode='level';await wait(0.12);}
}
async function moveH(x,y,sec,fn){const x0=H.x,y0=H.y;await tween(sec,p=>{const e=(fn||ease)(p);H.x=x0+(x-x0)*e;H.y=y0+(y-y0)*e;});}
async function flyArc(a,c,b){
  const len=arcLen(a,c,b,0,1),sec=Math.max(1.8,Math.min(4.8,len/1000));
  const face=Math.sign(b.x-a.x)||H.face;if(face!==H.face)await turnTo(face);
  await tween(sec,p=>{const q=bez(a,c,b,ease(p));H.x=q.x;H.y=-q.y+HF;
    if(p<0.12){H.mode='level';H.tilt=12*ease(p/0.12);}
    else if(p<0.80){H.mode='level';H.tilt=12;}
    else if(p<0.88){H.mode='level';H.tilt=12*(1-(p-0.80)/0.08);}
    else{H.mode='fly';H.flyF=p<0.95?'up7':'up12';H.tilt=0;}});
  H.flyF='up7';await wait(0.15);H.mode='level';H.tilt=0;
}
async function flyTo(pl){   // 停機坪上空 → 落點上方巡航高度（弧線）→ 垂直下降到懸停點
  const cy=Math.min(pl.skidY,cruiseY(PAD_X,pl.skidX)),top={x:pl.skidX,y:-cy+HF};
  await flyArc(pl.a,flightArc(pl.a,top),top);
  if(pl.skidY>H.y+1)await moveH(H.x,pl.skidY,Math.max(0.6,(pl.skidY-H.y)/450),ease);
}
async function takeOff(){if(H.rotor<1)await spinTo(1,1.6);await moveH(H.x,H.y-HOVER_UP,1.1,easeOut);}
async function landPad(){await moveH(PAD_X,PAD_Y-8,1.2,easeOut);await moveH(PAD_X,PAD_Y,0.25,easeIn);}
async function ropeDown(toY){await tween(0.5,p=>{const q=doorTopNow();rope={x1:q.x,y1:q.y,x2:q.x,y2:q.y+(toY-q.y)*easeIn(p)};});}
async function ropeUp(){if(!rope)return;const r0=rope;await tween(0.5,p=>{const q=doorTopNow();rope={x1:q.x,y1:q.y,x2:q.x,y2:r0.y2+(q.y-r0.y2)*easeOut(p)};});rope=null;}
function ropeFollow(){if(!rope)return;const q=doorTopNow();rope.x1=rope.x2=q.x;rope.y1=q.y;}
// 回到停機坪（任何狀態都可以：收纜繩、關艙門、飛回、調頭、降落、旋翼停止）
async function goHome(rest){   // rest：降落後旋翼轉速（null＝不變；沒給＝人物在 202 就怠速，否則停止）
  if(rope)await ropeUp();
  await openDoor(false);
  if(!onPad()){
    if(!airborne())await moveH(H.x,H.y-HOVER_UP,1.0,easeOut);
    const cy=cruiseY(H.x,PAD_X);if(H.y>cy+1)await moveH(H.x,cy,Math.max(0.6,(H.y-cy)/450),ease);   // 先垂直爬升到巡航高度
    const a={x:H.x,y:-H.y+HF},b=padNode();
    if(Math.hypot(b.x-a.x,b.y-a.y)>30){preExt(a,b);await flyArc(a,flightArc(a,b),b);}
    if(H.face!==-1)await turnTo(-1);
    await landPad();
  }
  if(rest===undefined)rest=personOnPad()?IDLE_ROTOR:0;
  if(rest!==null&&Math.abs(H.rotor-rest)>0.004)await spinTo(rest,2.2);
}

/* ---------- 送人／接回（接手地圖核心的 flyToken） ---------- */
function liveFn(run){return ()=>{try{return run===animationRun;}catch(e){return true;}};}
async function personRun(live,x0,feet,x1,sp){
  const d=Math.abs(x1-x0),dir=x1<x0?-1:1;
  await tween(d/(sp||900),p=>{if(!live())return;person(x0+(x1-x0)*p,feet,{dx:dir,dy:0});});
  if(!live())throw ABORT;person(x1,feet);
}
async function personVert(live,f0,f1,x){
  const d=Math.abs(f1-f0);
  await tween(Math.max(1.0,Math.min(2.6,d/560)),p=>{if(!live())return;const f=f0+(f1-f0)*(f1>f0?easeOut(p):easeIn(p));person(x,f,{dx:0,dy:f1>f0?-1:1});ropeFollow();});
  if(!live())throw ABORT;
}
async function fade(live,a0,a1,sec){await tween(sec,p=>{if(live())charAlpha(a0+(a1-a0)*p);});if(!live())throw ABORT;}
function chk(live){if(!live())throw ABORT;}
async function mission(ax,ay,bx,by,run,done){
  const live=liveFn(run);let fin=false;
  const finish=()=>{if(fin)return;fin=true;follow=null;carrying=false;charAlpha(1);if(live()){renderToken(bx,by);done();}};
  await goHome(null);   // 出發前：直升機已在停機坪就不要停旋翼（人物上機時維持怠速，起飛才加速）
  busy=true;carrying=true;
  try{
    chk(live);
    const pl=planDrop(bx,by);
    const feet0=-ay+feetOff(),doorX=PAD_X+doorOff(-1).x;
    await personRun(live,ax,feet0,doorX,900);
    dogBoard(0.3);await fade(live,1,0,0.3);
    follow={live};zoomOutForRide();await wait(0.2);
    preExt(pl.a,{x:pl.skidX,y:-Math.min(pl.skidY,cruiseY(PAD_X,pl.skidX))+HF});
    await takeOff();chk(live);
    await flyTo(pl);chk(live);
    if(pl.face!==H.face)await turnTo(pl.face);
    await openDoor(true);chk(live);
    await ropeDown(pl.landFeet-40);chk(live);
    follow=null;charAlpha(1);
    const d0=doorNow();await personVert(live,d0.y,pl.landFeet,d0.x);
    finish();dogLand(bx,by);
  }catch(e){if(e!==ABORT)console.error('直升機',e);}
  follow=null;carrying=false;if(!fin){fin=true;charAlpha(1);dogReset();}
  await wait(0.25);
  await goHome();
  busy=false;
}
async function pickup(ax,ay,bx,by,run,done){
  const live=liveFn(run);let fin=false;
  const finish=()=>{if(fin)return;fin=true;follow=null;carrying=false;charAlpha(1);if(live()){renderToken(bx,by);done();}};
  await goHome(null);
  busy=true;carrying=true;
  try{
    chk(live);
    const pl=planDrop(ax,ay);preExt(pl.a,{x:pl.skidX,y:-Math.min(pl.skidY,cruiseY(PAD_X,pl.skidX))+HF});
    await takeOff();chk(live);zoomOutForRide();
    await flyTo(pl);chk(live);
    if(pl.face!==H.face)await turnTo(pl.face);
    await openDoor(true);chk(live);
    await ropeDown(pl.landFeet-40);chk(live);
    dogBoard(0.3);   // 狗先吊上去
    const d0=doorNow();await personVert(live,pl.landFeet,d0.y,d0.x);
    await fade(live,1,0,0.25);
    follow={live};
    await ropeUp();await openDoor(false);chk(live);
    await wait(0.2);
    await goHome(IDLE_ROTOR);chk(live);
    follow=null;
    const feet1=-by+feetOff(),doorX=PAD_X+doorOff(-1).x;
    person(doorX,feet1);await fade(live,0,1,0.3);
    await personRun(live,doorX,feet1,bx,900);
    finish();dogLand(bx,by);
  }catch(e){if(e!==ABORT)console.error('直升機',e);}
  follow=null;carrying=false;if(!fin){fin=true;charAlpha(1);dogReset();}
  await goHome();
  busy=false;
}
function queue(f){chain=chain.then(f).catch(e=>console.error('直升機',e));}

/* ---------- 停機坪待機（2026-12-12 使用者要求）：靜止時螺旋槳停成 X 形；人物站在 202 時緩緩轉動，起飛才加速 ---------- */
const IDLE_ROTOR=0.36;   // 怠速（約每秒 140 度；2026-12-12 使用者要求轉快一些，開始帶一點殘影）
function personOnPad(){try{return String(currentRoom||'').toUpperCase()==='202'&&!moving;}catch(e){return false;}}
function idleRotor(dt){
  if(busy||!onPad()||tweens.length)return;
  const want=personOnPad()?IDLE_ROTOR:0,k=1-Math.pow(0.35,dt);
  H.rotor+=(want-H.rotor)*k;if(Math.abs(want-H.rotor)<0.004)H.rotor=want;
  if(!want&&H.rotor<0.03){   // 快停下來時，慢慢轉到最近的 X 形（45°＋90° 的倍數）再停
    const tgt=Math.round((H.ang-45)/90)*90+45,d=tgt-H.ang;
    if(Math.abs(d)>0.3){H.rotor=Math.max(H.rotor,0.004);H.ang+=Math.sign(d)*Math.min(Math.abs(d),dt*40);}else{H.ang=tgt;H.rotor=0;}
  }
}

/* ---------- 主迴圈 ---------- */
let last=0,idleFrames=0;
function loop(now){
  const real=last?Math.min(0.05,(now-last)/1000):0;last=now;
  clock+=real;
  for(const tw of tweens.slice()){const p=Math.min(1,(clock-tw.t0)/tw.sec);tw.fn(p);if(p>=1){tweens.splice(tweens.indexOf(tw),1);tw.res();}}
  idleRotor(real);
  if(!(H.rotor>0&&H.rotor<0.03&&!busy))H.ang+=real*OMEGA*H.rotor*H.rotor;H.fan=(H.fan+real*FANW*H.rotor*H.rotor)%360;
  followHeli();dogTick();
  const active=busy||tweens.length||H.rotor>0||dust.ph!=='off'||ext.t||ext.l||extT.t||extT.l||vbSet;
  if(active||++idleFrames%15===0){if(active)idleFrames=0;applyExt(real);renderHeli(real);}
  requestAnimationFrame(loop);
}

function init(){
  if(ready)return true;
  svg=document.getElementById('map');wrap=document.getElementById('mapWrap');
  if(!svg||!document.querySelector('.layer-lbr_helicopter')||typeof roomNode!=='function'||typeof flyToken!=='function')return false;
  const nd=roomNode('202');if(!nd)return false;
  const polys=[...document.querySelectorAll('.layer-lbr_room polyline.closed')].map(p=>parsePts(p.getAttribute('points')));
  const pad=polys.find(q=>{try{return pointInPolygon(nd.x,-nd.y,q);}catch(e){return false;}});if(!pad)return false;
  X0=Math.min(...pad.map(q=>q[0]));X1=Math.max(...pad.map(q=>q[0]));Y1=Math.max(...pad.map(q=>q[1]));
  roofs=polys.filter(q=>q!==pad).map(q=>{const xs=q.map(v=>v[0]),ys=q.map(v=>v[1]);return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];});
  PAD_X=X0+(X1-X0)*0.45;PAD_Y=Y1-30;H.x=PAD_X;H.y=PAD_Y;H.hubX=PAD_X;
  css();build();moveRoomLabel();
  if(typeof buildFuncLayer==='function'){const ob=buildFuncLayer;window.buildFuncLayer=function(){const r=ob.apply(this,arguments);moveFuncLabel();return r;};}
  moveFuncLabel();
  const of=flyToken;
  window.flyToken=function(ax,ay,bx,by,run,done){
    const n=roomNode('202');
    if(n&&Math.hypot(bx-n.x,by-n.y)<120)queue(()=>pickup(ax,ay,bx,by,run,done));
    else if(n&&Math.hypot(ax-n.x,ay-n.y)<120)queue(()=>mission(ax,ay,bx,by,run,done));
    else return of.apply(this,arguments);
  };
  ready=true;renderHeli(0);requestAnimationFrame(loop);
  return true;
}
window.LBRHeli={state:()=>({x:H.x,y:H.y,face:H.face,mode:H.mode,rotor:H.rotor,busy,ext:{l:ext.l,t:ext.t},pad:[PAD_X,PAD_Y]})};
(function tryInit(n){if(init()||n>60)return;setTimeout(()=>tryInit(n+1),100);})(0);
})();
