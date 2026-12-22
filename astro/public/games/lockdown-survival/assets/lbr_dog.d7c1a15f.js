/* LBR 馴獸師雪橇犬（只在馴獸師自己的地圖載入）。由 player.html 注入地圖 iframe。
   座標：內部一律用 SVG 座標（X=x, Y=-y；Y 是路線所在高度，狗腳底在 Y+206）。 */
(function(){
'use strict';
if(window.LBRDog)return;
const NS='http://www.w3.org/2000/svg',ATLAS='/sprite/dog_sled.edb29cbb.webp',M={"W":1024,"H":484,"f":[[[0,0,132,94,0.508],[134,0,132,94,0.508],[268,0,132,94,0.508],[402,0,132,94,0.508],[536,0,132,94,0.508],[670,0,132,94,0.508],[804,0,132,94,0.508],[0,96,132,94,0.508],[134,96,132,94,0.508],[268,96,132,94,0.508],[402,96,132,94,0.508],[536,96,132,94,0.508]],[[670,96,59,140,0.466],[731,96,59,140,0.466],[792,96,59,140,0.466],[853,96,59,140,0.466],[914,96,59,140,0.466],[0,238,59,140,0.534]],[[61,238,54,123,0.486],[117,238,54,123,0.486],[173,238,54,123,0.514],[229,238,54,123,0.486],[285,238,54,123,0.514],[341,238,54,123,0.486]],[[397,238,100,104,0.5],[499,238,100,104,0.5],[601,238,100,104,0.5],[703,238,100,104,0.5],[805,238,100,104,0.5],[907,238,100,104,0.5],[0,380,100,104,0.5]]]};
/* 精靈圖 v4：列 0 橫跑 12 格（面朝右，往左整格翻轉）／列 1 往上 6 格／列 2 往下 6 格（上下爬已含鏡像格，左右腳交替）／列 3 坐下 7 格。
   KPX＝每個圖片像素在地圖上的單位（橫跑比舊版放大 8%，上下爬、坐下與舊版相同）。
   速度：橫跑 600、上下爬 300（地圖單位／秒）；跟隨時落後超過 LAG 就依距離加速追上（CATCH），不會被角色甩開。
   腳步：每走 STRIDE_H／STRIDE_V 單位換一格，換格速度跟著移動速度，不會滑步。 */
const KPX=[2.022,285/138,242.25/124],SIT_H=220.8,FEET=206,LAG=240,V_H=600,V_V=300,CATCH=4,V_MAX=2600,STRIDE_H=35,STRIDE_V=45;
let g=null,sv=null,im=null,ready=false,on=false,hidden=false;
let trail=[],s=0,mode='follow',char=null,charMvT=0,lastT=0,lastMoveT=0,phase=0,row=0,faceLeft=false,dispQ=null,alpha=1,fadeT=0,stayAt=null,walkTo=null,polys=null;
function mk(){
  g=document.createElementNS(NS,'g');g.id='lbrDog';g.setAttribute('pointer-events','none');
  sv=document.createElementNS(NS,'svg');sv.setAttribute('overflow','hidden');sv.setAttribute('preserveAspectRatio','none');
  im=document.createElementNS(NS,'image');im.setAttribute('href',ATLAS);im.setAttribute('width',M.W);im.setAttribute('height',M.H);im.setAttribute('preserveAspectRatio','none');
  sv.appendChild(im);g.appendChild(sv);
  const pre=new Image();pre.onload=()=>{ready=true};pre.src=ATLAS;
}
const segLen=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
function total(){let t=0;for(let i=1;i<trail.length;i++)t+=segLen(trail[i-1],trail[i]);return t}
function at(d){
  if(!trail.length)return null;if(trail.length===1)return {p:trail[0],h:[0,0]};
  for(let i=1;i<trail.length;i++){const a=trail[i-1],b=trail[i],L=segLen(a,b);if(d<=L||i===trail.length-1){const t=L?Math.max(0,Math.min(1,d/L)):1;return {p:[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],h:[b[0]-a[0],b[1]-a[1]]}}d-=L}
}
function trim(){ // 丟掉狗身後的舊軌跡
  while(trail.length>2){const L=segLen(trail[0],trail[1]);if(s>L+5){s-=L;trail.shift()}else break}
}
/* 房間範圍：狗待機時要和角色在同一個房間（不隔著隔牆）、站在地板上（不停在梯子上） */
function getPolys(){
  if(polys&&polys.length)return polys;
  polys=[...document.querySelectorAll('.layer-lbr_room polyline.closed')].map(p=>{const q=(p.getAttribute('points')||'').trim().split(/\s+/).map(v=>v.split(',').map(Number));const xs=q.map(v=>v[0]),ys=q.map(v=>v[1]);return {q,a:(Math.max(...xs)-Math.min(...xs))*(Math.max(...ys)-Math.min(...ys))}}).filter(p=>p.q.length>2&&isFinite(p.a)).sort((a,b)=>a.a-b.a);
  return polys;
}
function inPoly(x,y,q){let c=false;for(let i=0,j=q.length-1;i<q.length;j=i++){const a=q[i],b=q[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])c=!c}return c}
function roomAt(X,Y){for(const p of getPolys())if(inPoly(X,Y,p.q))return p;return null}
function spotNear(side){ // 角色旁邊、同一個房間、同一層地板上的位置；side<0 優先放左邊
  if(!char)return null;const cx=char[0],cy=char[1],R=roomAt(cx,cy);
  const ok=x=>!R||(roomAt(x,cy)===R&&inPoly(x-75,cy,R.q)&&inPoly(x+75,cy,R.q));
  const dirs=side>0?[1,-1]:[-1,1];
  for(const d of [170,130,210,100])for(const k of dirs){const x=cx+k*d;if(ok(x))return [x,cy]}
  return [cx,cy];
}
function spotOK(P){ // 同一層地板（不在梯子上）、同一個房間、不要離太遠
  if(!char||!P)return true;
  if(Math.abs(P[1]-char[1])>3||Math.abs(P[0]-char[0])>420)return false;
  const R=roomAt(char[0],char[1]);return !R||roomAt(P[0],P[1])===R;
}
function besideChar(){if(!char)return null;const p=spotNear(-1)||[char[0]-170,char[1]];return [p,[char[0],char[1]]]}
function resetBeside(fade){const b=besideChar();if(!b)return;trail=b;s=0;mode='follow';stayAt=null;walkTo=null;if(fade){alpha=0;fadeT=performance.now()}}
function feed(x,y,role,mv){
  const P=[x,-y];
  if(role==='shadow'){hidden=true}else hidden=false;
  const last=trail[trail.length-1];
  if(mv)charMvT=performance.now();
  const jump=!last||segLen(last,P)>(mv?400:250);
  char=P;
  if(mode==='walk'&&mv){mode='follow';if(walkTo&&trail.length>1&&trail[trail.length-1]===walkTo)trail.pop();walkTo=null}   // 走向身旁途中角色又出發：改回跟隨
  if(mode!=='follow')return;
  if(jump&&!mv){resetBeside(!!last);return}
  if(jump&&mv){ // 傳送、滑梯以外的大跳躍：狗直接跟到旁邊
    if(segLen(last,P)>900){resetBeside(true);return}
  }
  if(!last||segLen(last,P)>=6)trail.push(P);
}
function onBridge(X,Y){return (Math.abs(Y-250)<2&&X>=3830&&X<=5170)||(Math.abs(Y-1250)<2&&X>=3530&&X<=4870)}
function box(id){return document.getElementById(id)}
function readChar(){const c=document.getElementById('lbrChar');if(!c)return;const m=/translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(c.getAttribute('transform')||'');if(!m)return;const ft=(window.LBRChar&&window.LBRChar.settings&&+window.LBRChar.settings.feet)||225;char=[+m[1],+m[2]-ft]}
function draw(now){
  if(!char)readChar();
  if(!trail.length&&char&&mode==='follow')resetBeside(false);
  const vis=on&&ready&&!hidden&&trail.length;
  if(!g)mk();
  if(!vis){g.style.display='none';return}
  g.style.display='';
  const dt=Math.min(.05,(now-(lastT||now))/1000);lastT=now;
  // 角色停下後，狗預計停的位置不對（隔著隔牆在隔壁房、停在梯子上、離太遠）：沿著軌跡繼續跑到角色身旁坐下
  // （舊版是淡出再淡入，小房間（例如 B304）常常讓狗短暫消失）
  if(mode==='follow'&&char&&now-charMvT>350){const T0=total(),a0=at(Math.max(s,T0-LAG));if(a0&&!spotOK(a0.p)){const to=spotNear(a0.p[0]-char[0]);if(to){const l=trail[trail.length-1];if(!l||segLen(l,char)>1)trail.push([char[0],char[1]]);if(segLen(to,char)>1)trail.push(to);walkTo=trail[trail.length-1];mode='walk'}}}
  const T=total();let goal=mode==='follow'?Math.max(s,T-LAG):T;
  const gap=goal-s;let moved=false;
  if(gap>1){const base=row===0?V_H:V_V,v=mode!=='dispatch'?Math.min(V_MAX,Math.max(base,gap*CATCH)):base;const st=Math.min(gap,v*dt);s+=st;phase+=st/(row===0?STRIDE_H:STRIDE_V);moved=true;lastMoveT=now}
  if(mode==='dispatch'&&s>=T-1){mode='stay'}
  if(mode==='walk'&&s>=T-1){const to=trail[trail.length-1];trail=char&&segLen(to,char)>1?[to,[char[0],char[1]]]:[to];s=0;mode='follow';walkTo=null}
  if(mode==='follow'||mode==='walk')trim();
  const a=at(s);if(!a)return;const [X,Y]=a.p,h=a.h;
  if(moved&&(h[0]||h[1])){const nr=Math.abs(h[1])>Math.abs(h[0])?(h[1]>0?2:1):0;if(nr!==row)phase=0;row=nr;if(nr===0)faceLeft=h[0]<0}
  const br=onBridge(X,Y),chute=Math.abs(X-3750)<=45&&Y>=350&&Y<=2450&&(row>=1);
  const host=box(chute?'lbrCharChute':br?'lbrCharBase':'lbrCharLadder')||box('lbrCharLadder');
  const ch=box('lbrChar');
  if(host&&g.parentNode!==host){host.insertBefore(g,ch&&ch.parentNode===host?ch:host.firstChild)}
  else if(host&&ch&&ch.parentNode===host&&g.nextSibling!==ch)host.insertBefore(g,ch);
  const fy=Y+FEET-(br?56:0);
  let fr,hh,anc,flip=false;
  if(now-lastMoveT>=140){ // 待機：坐下（若在跟隨就面向角色）
    if(mode==='follow'&&char&&Math.abs(char[0]-X)>20)faceLeft=char[0]<X;
    const j=Math.floor((now-lastMoveT-140)/420)%12,k=j<7?j:12-j;fr=M.f[3][k];hh=SIT_H;anc=.5;flip=faceLeft;
  }else{const F=M.f[row];fr=F[Math.floor(phase)%F.length];hh=fr[3]*KPX[row];anc=fr[4];flip=row===0&&faceLeft}
  const w=hh*fr[2]/fr[3];
  sv.setAttribute('viewBox',fr[0]+' '+fr[1]+' '+fr[2]+' '+fr[3]);
  sv.setAttribute('x',(-w*anc).toFixed(1));sv.setAttribute('y',(-hh).toFixed(1));sv.setAttribute('width',w.toFixed(1));sv.setAttribute('height',hh.toFixed(1));
  g.setAttribute('transform','translate('+X.toFixed(1)+' '+fy.toFixed(1)+')'+(flip?' scale(-1 1)':''));
  if(alpha<1){alpha=Math.min(1,(now-fadeT)/450)}
  g.style.opacity=alpha;
}
function loop(now){try{draw(now)}catch(e){}requestAnimationFrame(loop)}
function routePts(rooms){
  const out=[];
  for(let i=1;i<rooms.length;i++){
    let ids=null;try{ids=findDirectRoomRoute(rooms[i-1],rooms[i],null)}catch(e){}
    let pts=ids?ids.map(id=>{const v=GRAPH_VERTICES.get(id);return v?[v.x,-v.y]:null}).filter(Boolean):null;
    if(!pts||!pts.length){const p=roomAnchorPoint(rooms[i]);pts=p?[[p.x,-p.y]]:[]}
    if(!out.length){const p0=roomAnchorPoint(rooms[0]);if(p0)out.push([p0.x,-p0.y])}
    pts.forEach(p=>{const l=out[out.length-1];if(!l||segLen(l,p)>1)out.push(p)});
  }
  // 終點若在梯子上，往房間內的水平走道多走一小段，讓狗坐在地板上
  const L=out[out.length-1],P=out[out.length-2];
  if(L&&P&&Math.abs(P[0]-L[0])<2){
    let best=null;
    document.querySelectorAll('.layer-lbr_route line').forEach(e=>{const a=['x1','y1','x2','y2'].map(k=>+e.getAttribute(k));if(Math.abs(a[1]-a[3])>1||Math.abs(a[1]-L[1])>2)return;const lo=Math.min(a[0],a[2]),hi=Math.max(a[0],a[2]);if(L[0]<lo-2||L[0]>hi+2)return;const room=Math.max(hi-L[0],L[0]-lo);if(!best||room>best.r)best={r:room,dir:(hi-L[0])>=(L[0]-lo)?1:-1}});
    if(best&&best.r>60)out.push([L[0]+best.dir*Math.min(170,best.r-20),L[1]]);
  }
  return out;
}
function doDispatch(rooms,animate){
  const pts=routePts(rooms);if(pts.length<1)return;
  if(!animate||!char){trail=[pts[pts.length-1]];s=0;mode='stay';lastMoveT=0;alpha=0;fadeT=performance.now();return}
  const cur=at(s);
  if(mode==='follow'&&cur){trail=[cur.p,char].concat(pts)}else{trail=[char].concat(pts);alpha=0;fadeT=performance.now()}
  s=0;mode='dispatch';
}
function tick(){ // 等角色停下來才派遣
  if(dispQ&&performance.now()-charMvT>450){const q=dispQ;dispQ=null;doDispatch(q.rooms,q.animate)}
  setTimeout(tick,150);
}
if(window.LBRChar&&!window.LBRChar.__dogWrapped){const o=window.LBRChar.render;window.LBRChar.render=function(x,y,role,mv){o(x,y,role,mv);try{feed(x,y,role,mv)}catch(e){}};window.LBRChar.__dogWrapped=1}
window.LBRDog={
  enable(v){on=!!v;if(!g)mk()},
  dispatch(rooms,animate){if(!Array.isArray(rooms)||rooms.length<2)return;dispQ={rooms,animate:!!animate}},
  follow(fade){dispQ=null;if(mode!=='follow'&&mode!=='walk'){resetBeside(fade!==false)}},
  state(){const a=at(s);return {mode,on,ready,hidden,pos:a&&a.p,trail:trail.length}}
};
mk();requestAnimationFrame(loop);tick();
})();
