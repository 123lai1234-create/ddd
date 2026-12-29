"use strict";
/* ================= 基礎 ================= */
const $ = (s)=>document.querySelector(s);
const SPR = '/games/handheld-51/sprites/', AVA = '/games/handheld-51/avatars/';
/* 懶載入：sprite 第一次被畫到才下載（Proxy 包裝，讀取端寫法不變）；
   頭像本來就由各畫面的 <img> 按需載入，不再預載整批。 */
const sprImg = new Proxy({}, { get(t, id){
  if(typeof id === 'string' && !(id in t)){ const im = new Image(); im.src = SPR+id+'.webp'; t[id] = im; }
  return t[id];
}});
function preloadParty(){ if(!window.P || !P) return; (P.party||[]).forEach(id=>{ void sprImg[id]; }); if(P.charId) void sprImg[P.charId]; }
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const rnd=(a,b)=>a+Math.random()*(b-a);
const irnd=(a,b)=>Math.floor(rnd(a,b+1));
/* ---------- WebAudio 合成音效（無外部音檔；第一次互動時才建立 context） ---------- */
let AC = null;
function tone(f0, f1, dur, type, vol, delay){
  try{
    if(!AC) AC = new (window.AudioContext||window.webkitAudioContext)();
    if(AC.state==='suspended') AC.resume();
    const t0 = AC.currentTime + (delay||0);
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type||'square';
    o.frequency.setValueAtTime(f0, t0);
    if(f1 && f1!==f0) o.frequency.exponentialRampToValueAtTime(Math.max(30,f1), t0+dur);
    g.gain.setValueAtTime(vol||0.06, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0+dur);
    o.connect(g); g.connect(AC.destination);
    o.start(t0); o.stop(t0+dur+0.02);
  }catch(e){}
}
function sfx(name){
  if(name==='enc'){ tone(660,110,0.28,'sawtooth',0.05); tone(440,73,0.28,'square',0.04,0.02); }
  else if(name==='hit'){ tone(190,90,0.09,'square',0.07); }
  else if(name==='brk'){ tone(300,60,0.3,'sawtooth',0.09); tone(1200,200,0.18,'square',0.05,0.03); }
  else if(name==='win'){ [523,659,784,1046].forEach((f,i)=>tone(f,f,0.16,'triangle',0.08,i*0.09)); }
  else if(name==='lvup'){ [392,523,659,784,1046,1318].forEach((f,i)=>tone(f,f,0.14,'triangle',0.07,i*0.07)); }
  else if(name==='lose'){ [330,262,196,131].forEach((f,i)=>tone(f,f,0.22,'triangle',0.07,i*0.13)); }
  else if(name==='heal'){ tone(520,880,0.18,'sine',0.07); }
  else if(name==='sel'){ tone(880,880,0.05,'square',0.03); }
}
function showScreen(id){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('on'));
  $('#scr-'+id).classList.add('on');
}
/* 確定性亂數（地圖佈置用） */
function mulberry(seed){ return function(){ seed|=0; seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }

/* ================= 玩家狀態（存檔 v2：八方旅人化第 0 期地基） =================
   v2 = 共用層（gold/inv/map/x/y/bossDown/kills）＋領隊鏡像（charId/lv/exp/hp/sp，
   值即領隊現值，讓既有單人程式原樣沿用）＋ members/party/chapters/flags/steps。
   領隊的另一份副本在 members[leader]，saveGame() 寫檔前由 syncLeader() 同步。 */
const SAVE_KEY = 'traveler51-save-v2';
const SAVE_KEY_V1 = 'traveler51-save-v1';
const SAVE_TIME_KEY = 'traveler51-save-time'; // 本機存檔時間（雲端存檔面板比對用，不進存檔本體）
let P = null; // player
function memberRec(lv, exp, hp, sp){ return { lv:lv, exp:exp, hp:hp, sp:sp, joined:true }; }
function newPlayer(charId){
  const j = JOBS[charId];
  const p = { ver:2, charId, lv:1, exp:0, gold:60, hp:j.hp, sp:j.sp,
    inv:{potionS:2, potionM:0, ether:1, potionL:0, tent:0, meat:0, herb:0, ore:0, relic:0}, map:'field', x:6, y:11, bossDown:false, kills:0,
    leader:charId, members:{}, party:[charId], chapters:{}, flags:{}, steps:0 };
  p.members[charId] = memberRec(1, 0, j.hp, j.sp);
  ensurePathState(p);
  return p;
}
function jobOf(id){ return JOBS[id||P.charId]; }
function maxHpFor(id, lv){ const j=JOBS[id]; return j.hp + (lv-1)*j.ghp; }
function maxSpFor(id, lv){ const j=JOBS[id]; return j.sp + (lv-1)*2; }
function maxHp(){ return maxHpFor(P.charId, P.lv); }
function maxSp(){ return maxSpFor(P.charId, P.lv); }
function powOf(){ const j=jobOf(); return j.pow + (P.lv-1)*j.gpow; }
function defOf(){ return 4 + P.lv*1.2; }
/* 第 1 期：指定成員版（戰鬥 4 人化用；powOf/defOf 是領隊鏡像版、行為不變） */
function powFor(id, lv){ const j=JOBS[id]; return j.pow + (lv-1)*j.gpow; }
function defFor(lv){ return 4 + lv*1.2; }
function expNeed(lv){ return Math.round(18*Math.pow(lv,1.55)); }
/* 領隊鏡像 → members[leader] 同步（存檔、換領隊前呼叫） */
function syncLeader(){
  if(!P || !P.members || !P.leader) return;
  P.members[P.leader] = memberRec(P.lv, P.exp, P.hp, P.sp);
}
/* v1 → v2 遷移：單角進度直搬成領隊＋唯一成員、共用欄位同名直抄；v1 原檔保留不刪，可回退 */
function migrateV1(v1){
  const p = { ver:2, charId:v1.charId, lv:v1.lv, exp:v1.exp, gold:v1.gold, hp:v1.hp, sp:v1.sp,
    inv:v1.inv, map:v1.map, x:v1.x, y:v1.y, bossDown:!!v1.bossDown, kills:v1.kills||0,
    leader:v1.charId, members:{}, party:[v1.charId], chapters:{}, flags:{}, steps:0 };
  p.members[v1.charId] = memberRec(v1.lv, v1.exp, v1.hp, v1.sp);
  ensurePathState(p);
  return p;
}
function saveGame(){ try{ syncLeader(); localStorage.setItem(SAVE_KEY, JSON.stringify(P)); try{ localStorage.setItem(SAVE_TIME_KEY, String(Date.now())); }catch(e){} try{ preloadParty(); }catch(e){} }catch(e){} }
function loadGame(){
  try{
    const s = localStorage.getItem(SAVE_KEY);
    if(s){ const p = JSON.parse(s); if(p && p.ver===2 && p.members && p.party){ ensurePathState(p); return p; } }
    const s1 = localStorage.getItem(SAVE_KEY_V1);
    if(s1){ const p = migrateV1(JSON.parse(s1)); try{ localStorage.setItem(SAVE_KEY, JSON.stringify(p)); }catch(e){} return p; }
    return null;
  }catch(e){ return null; }
}
function wipeSave(){ try{ localStorage.removeItem(SAVE_KEY); localStorage.removeItem(SAVE_KEY_V1); }catch(e){} }

/* ---------- 編隊（第 0 期地基；戰鬥 4 人化已於第 1 期接上） ---------- */
function joinedIds(){ return Object.keys(P.members).filter(id=>P.members[id] && P.members[id].joined); }
/* 新成員入隊：等級 = 領隊等級 −1（下限 1，照草案第 5 項）；章節系統（第 3 期）會呼叫這支 */
function joinMember(id){
  if(!P || !JOBS[id] || (P.members[id] && P.members[id].joined)) return false;
  const lv = Math.max(1, P.lv-1);
  P.members[id] = memberRec(lv, 0, maxHpFor(id, lv), maxSpFor(id, lv));
  /* boy 路徑動作「好奇心」連動：與新成員初見即登錄圖鑑 */
  if(P.flags && P.flags.path && P.party.includes('boy') && id!=='boy') P.flags.path.codex[id]=true;
  return true;
}
/* 換領隊：現領隊狀態先寫回 members，再把新領隊狀態載入鏡像；編隊順序領隊恆第一 */
function setLeader(id){
  if(!P || id===P.leader || !P.members[id] || !P.members[id].joined) return false;
  syncLeader();
  const m = P.members[id];
  P.leader = id; P.charId = id; P.lv = m.lv; P.exp = m.exp; P.hp = m.hp; P.sp = m.sp;
  P.party = [id].concat(P.party.filter(c=>c!==id));
  saveGame(); updateHUD();
  return true;
}
function addToParty(id){
  if(!P || P.party.length>=4 || P.party.includes(id) || !P.members[id] || !P.members[id].joined) return false;
  P.party.push(id); saveGame(); return true;
}
function removeFromParty(id){
  if(!P || id===P.leader || P.party.length<=1) return false;
  P.party = P.party.filter(c=>c!==id); saveGame(); return true;
}
/* 經驗結算接口（裁決⑤：上場＝編隊成員全額同得、未上場不給）。
   victory() 走 awardExpToParty；第 1 期起加「戰鬥中倒下者不給」（八方式：上場存活才同得）。 */
function grantExp(id, amount){
  const j = JOBS[id]; if(!j) return 0;
  const isLeader = (id===P.leader);
  let lv, exp, hp, sp;
  if(isLeader){ lv=P.lv; exp=P.exp; hp=P.hp; sp=P.sp; }
  else { const m=P.members[id]; if(!m || !m.joined) return 0; lv=m.lv; exp=m.exp; hp=m.hp; sp=m.sp; }
  exp += amount;
  let ups = 0;
  while(exp >= expNeed(lv)){ exp -= expNeed(lv); lv++; ups++; hp = Math.min(maxHpFor(id, lv), hp + j.ghp + 10); sp = maxSpFor(id, lv); }
  if(isLeader){ P.lv=lv; P.exp=exp; P.hp=hp; P.sp=sp; }
  if(P.members[id]) P.members[id] = memberRec(lv, exp, hp, sp);
  return ups;
}
function awardExpToParty(amount){
  const ups = {};
  P.party.forEach(id=>{
    const hp = (id===P.leader) ? P.hp : (P.members[id] ? P.members[id].hp : 0);
    if(hp<=0) return;   // 倒下者不給經驗（第 1 期接上：上場存活全額同得）
    const n = grantExp(id, amount); if(n>0) ups[id]=n;
  });
  return ups;
}
/* 全隊回復（旅店/敗北送回小鎮用）：領隊走鏡像、其餘成員走 members，最後同步 */
function healPartyFull(){
  joinedIds().forEach(id=>{
    if(id===P.leader){ P.hp=maxHp()+gearHpOf(P.leader); P.sp=maxSp(); }
    else { const m=P.members[id]; m.hp=effMaxHp(id, m.lv); m.sp=maxSpFor(id, m.lv); }
  });
  syncLeader();
}

/* ================= 路徑動作：存檔狀態（第 2 期地基） =================
   路徑動作的紀錄全寫進存檔 v2 的 flags.path（沿用第 0 期結構、不改 key）；
   第 0/1 期的舊 v2 存檔沒有這些欄位，loadGame/newPlayer/migrateV1 都過 ensurePathState 補預設。 */
/* 道具夥伴 6 隻定義（照草案第 2 項夥伴技表）：本期只建定義＋持有旗標（P.partners），
   收服/入隊觸發留第 4 期支線；owned=false 時夥伴技不生效。 */
const PROP_PARTNERS = {
  chair:{name:'斷腿椅子', skill:'歇腳', type:'heal',    desc:'任意處坐下休息：全隊回復 10%＋就地存檔', limit:'野外限定；冷卻 120 步'},
  locker:{name:'空的鐵櫃', skill:'儲物', type:'passive', desc:'隨身倉庫：背包道具上限解除（超量存櫃）', limit:'戰鬥中不可取用'},
  quilt:{name:'發霉棉被', skill:'裹身', type:'control', desc:'一段步數內野外怪主動靠近率大降', limit:'冷卻 100 步'},
  sock:{name:'一雙襪子', skill:'靜步', type:'control', desc:'一段步數內移動不驚動怪（怪不轉向、不靠近）', limit:'與影遁可疊加但不延長'},
  tin:{name:'過期罐頭', skill:'開罐', type:'heal',    desc:'隨機食物：70% 全隊回復 15%、30% 拉肚子（全隊 HP −5%）', limit:'冷卻 150 步'},
  torch:{name:'壞掉的手電筒', skill:'照明', type:'open', desc:'地城光暈半徑擴大、照出隱藏磚（暗門）', limit:'僅地城；與晴的照耀疊加'}
};
function newPathFlags(){
  return { used:{}, visitUsed:{}, cd:{}, reveal:{field:[], dungeon:[]}, chestOpen:{}, chestSeen:{}, zoneChest:{},
    roomLit:{}, lightUntil:0, shadowUntil:0, sockUntil:0, scoutUntil:0, dash:false, track:false,
    rally:false, formation:false, firstStrike:false, divine:false, guard:false, ally:false,
    shopTax:false, medkit:true, snipe:true, quests:[], visited:{}, codex:{}, litCamp:{} };
}
function ensurePathState(p){
  if(!p) return p;
  if(!p.chapters) p.chapters = {};   // 主角章節進度（第 3 期）：舊 v2 存檔補齊，key 不變
  p.inv = Object.assign({potionS:0, potionM:0, ether:0, potionL:0, tent:0, meat:0, herb:0, ore:0, relic:0}, p.inv||{});
  if(!p.flags) p.flags = {};
  if(!p.flags.side) p.flags.side = { active:{}, done:{}, titles:{}, boost:{} };   // 旅人委託（第 4 期）：舊 v2 存檔補齊
  if(typeof p.flags.finaleDone!=='boolean') p.flags.finaleDone = false;          // 終章匯流完成旗標（第 4 期）
  p.flags.path = Object.assign(newPathFlags(), p.flags.path||{});
  p.flags.path.reveal = Object.assign({field:[], dungeon:[]}, p.flags.path.reveal||{});
  if(!p.partners) p.partners = {};
  Object.keys(PROP_PARTNERS).forEach(k=>{ if(typeof p.partners[k]!=='boolean') p.partners[k]=false; });
  ensureGear(p);   // 裝備系統（遊戲加強第 3 項）：舊存檔補 gear/gearEq/gearSeq 預設
  return p;
}

/* ================= 裝備系統（遊戲加強第 3 項） =================
   掉落：野外怪 8%／地城菁英 40%／Boss 100%；稀有度 普通/優秀/稀有/史詩/傳說（色階 白→綠→藍→紫→金）。
   裝備實體存 P.gear（陣列）、穿戴關係存 P.gearEq[成員id]={w:uid,a:uid}；舊存檔由 ensureGear 補預設、不動既有欄位。 */
const GEAR_RAR = [
  {name:'普通', color:'#e8e4da', mult:1},
  {name:'優秀', color:'#7dd87d', mult:1.5},
  {name:'稀有', color:'#6bb8ff', mult:2},
  {name:'史詩', color:'#c07dff', mult:2.6},
  {name:'傳說', color:'#ffc93c', mult:3.4}
];
const GEAR_WNAMES = ['木劍','鐵劍','獵刀','戰斧','騎士長劍','影刃','龍骨大劍','破曉聖劍'];
const GEAR_ANAMES = ['布衣','皮甲','鐵環甲','騎士鎧','影織衣','龍鱗寶鎧'];
function ensureGear(p){
  if(!p) return p;
  if(!Array.isArray(p.gear)) p.gear = [];
  if(!p.gearEq || typeof p.gearEq!=='object') p.gearEq = {};
  if(typeof p.gearSeq!=='number') p.gearSeq = 1;
  const alive = new Set(p.gear.map(g=>g.uid));
  Object.keys(p.gearEq).forEach(id=>{
    const eq = p.gearEq[id] || {};
    p.gearEq[id] = { w: alive.has(eq.w) ? eq.w : null, a: alive.has(eq.a) ? eq.a : null };
  });
  return p;
}
function gearItem(uid){ if(!uid || !P || !Array.isArray(P.gear)) return null; return P.gear.find(g=>g.uid===uid) || null; }
function gearEqOf(id){ return (P && P.gearEq && P.gearEq[id]) || {w:null, a:null}; }
function gearPowOf(id){ const it = gearItem(gearEqOf(id).w); return it ? it.pow : 0; }
function gearHpOf(id){ const it = gearItem(gearEqOf(id).a); return it ? it.hp : 0; }
function gearDefOf(id){ const it = gearItem(gearEqOf(id).a); return it ? it.def : 0; }
function effPow(id, lv){ return powFor(id, lv) + gearPowOf(id); }
function effMaxHp(id, lv){ return maxHpFor(id, lv) + gearHpOf(id); }
function effDef(id, lv){ return defFor(lv) + gearDefOf(id); }
/* 戰力公式：攻擊×5 ＋ 體力×0.6 ＋ 防禦×3 ＋ SP×0.4（攻擊/體力/防禦皆為含裝備的有效值） */
function powerFor(id){
  const m = P && P.members ? P.members[id] : null; if(!m) return 0;
  const lv = (id===P.leader) ? P.lv : m.lv;
  return Math.round(effPow(id, lv)*5 + effMaxHp(id, lv)*0.6 + effDef(id, lv)*3 + maxSpFor(id, lv)*0.4);
}
function powerBaseFor(id, lv){ return Math.round(powFor(id, lv)*5 + maxHpFor(id, lv)*0.6 + defFor(lv)*3 + maxSpFor(id, lv)*0.4); }
function partyPower(){ if(!P || !P.party) return 0; return P.party.reduce((s,id)=>s+powerFor(id), 0); }
function gearWearer(uid){ if(!P || !P.gearEq) return null; for(const id of Object.keys(P.gearEq)){ const eq = P.gearEq[id]; if(eq && (eq.w===uid || eq.a===uid)) return id; } return null; }
function gearScore(g){ return g.kind==='w' ? g.pow*5 : g.hp*0.6 + g.def*3; }
function gearStatText(g){ return g.kind==='w' ? ('攻擊 +'+g.pow) : ('體力 +'+g.hp+'・防禦 +'+g.def); }
function makeGear(tier, weights, srcName){
  let roll = Math.random()*100, rar = weights.length-1, acc = 0;
  for(let i=0;i<weights.length;i++){ acc += weights[i]; if(roll < acc){ rar = i; break; } }
  const kind = Math.random()<0.5 ? 'w' : 'a';
  const mult = GEAR_RAR[rar].mult;
  const pool = kind==='w' ? GEAR_WNAMES : GEAR_ANAMES;
  const ni = Math.max(0, Math.min(pool.length-1, Math.round(rar/(GEAR_RAR.length-1)*(pool.length-1)) + irnd(-1,1)));
  const g = { uid:'g'+(P.gearSeq++), kind:kind, rar:rar, tier:tier, name:pool[ni], src:srcName||'' };
  if(kind==='w'){ g.pow = Math.max(1, Math.round((2 + tier*1.5)*mult)); g.hp = 0; g.def = 0; }
  else { g.pow = 0; g.hp = Math.round((6 + tier*5)*mult); g.def = Math.max(1, Math.round((1 + tier)*mult)); }
  return g;
}
function rollGearDrops(){
  const out = [];
  battle.enemies.forEach(e=>{
    let tier, chance, weights;
    if(e.id==='boss'){ tier=2; chance=1; weights=[0,25,40,27,8]; }
    else if(DUNGEON_POOL.indexOf(e.id)>=0){ tier=1; chance=0.40; weights=[38,34,20,6,2]; }
    else { tier=0; chance=0.08; weights=[70,25,5,0,0]; }
    if(Math.random()<chance) out.push(makeGear(tier, weights, e.name));
  });
  return out;
}

/* 商店計價（路徑連動）：黑社會老大施壓後該鎮物價 +20%（flags.path.shopTax，打一場勝仗後消散）；
   富豪在編隊中全品項 9 折 */
function priceOf(k){
  let pr = ITEMS[k].price;
  if(P && P.flags && P.flags.path && P.flags.path.shopTax) pr = Math.round(pr*1.2);
  if(P && P.party && P.party.includes('tycoon')) pr = Math.round(pr*0.9);
  return pr;
}
/* 寶箱磚繪製（靜態預渲染與隱藏寶箱覆蓋層共用） */
function drawChestG(g, sx, sy, opened){
  g.fillStyle = opened ? '#5a4632' : '#7a4a21'; g.fillRect(sx+5, sy+11, 22, 15);
  g.fillStyle = opened ? '#6b563e' : '#96622c'; g.fillRect(sx+5, sy+7, 22, 7);
  g.fillStyle = '#ffd75e'; g.fillRect(sx+14, sy+12, 4, 5);
  if(opened){ g.fillStyle='rgba(0,0,0,.35)'; g.fillRect(sx+5, sy+7, 22, 4); }
}

/* ================= 標題 / 選角 ================= */
(function initTitle(){
  const party = $('#titleParty');
  ['boy','witch','hunter','medic','boss','vampire','chef'].forEach(id=>{
    const s=document.createElement('span'); s.title=NAME[id];
    s.style.cssText='display:inline-block;width:64px;height:64px;transform:scale(0.78);background:url('+SPR+id+'.webp) -128px -128px/256px 192px no-repeat;image-rendering:pixelated;filter:drop-shadow(0 3px 3px rgba(0,0,0,.5))';
    party.appendChild(s);
  });
  const saved = loadGame();
  $('#btnContinue').disabled = !saved;
  if (saved) $('#btnContinue').textContent = '繼續旅程（'+NAME[saved.charId]+' Lv'+saved.lv+'）';
})();
let selChar = 'boy';
function renderSelect(){
  const g = $('#charGrid'); g.innerHTML='';
  ROSTER.forEach(id=>{
    const j = JOBS[id];
    const d = document.createElement('div'); d.className='card'+(id===selChar?' sel':''); d.dataset.char=id;
    d.innerHTML = '<img src="'+AVA+id+'.webp" alt=""><div class="nm">'+NAME[id]+'</div><div class="jb">'+j.job+'</div>';
    d.onclick = ()=>{ selChar=id; renderSelect(); };
    g.appendChild(d);
  });
  const j = JOBS[selChar];
  $('#selDetail').innerHTML =
    '<div class="row"><img src="'+AVA+selChar+'.webp" alt="">' +
    '<div><div class="nm">'+NAME[selChar]+'</div><div class="jb">'+j.job+'</div>' +
    '<div class="intro">'+j.intro+'</div>' +
    '<div class="wk">武器：'+ATTR_ICON[j.weapon]+' '+ATTRS[j.weapon]+'　技能：'+j.skills.map(s=>s[0]).join('、')+'</div></div></div>';
}
$('#btnNew').onclick = ()=>{ selChar='boy'; renderSelect(); showScreen('select'); };
$('#btnSelBack').onclick = ()=>showScreen('title');
$('#btnContinue').onclick = ()=>{ const s=loadGame(); if(!s) return; P=s; enterWorld(); };
$('#btnStart').onclick = ()=>{ P = newPlayer(selChar); saveGame(); enterWorld(); };

/* ================= 世界地圖 ================= */
const TILE = 32, VW = 15, VH = 13.5;
function buildField(){
  const W=26, H=20, R = mulberry(20261219);
  const m = Array.from({length:H},()=>Array(W).fill('.'));
  // 池塘（西側）
  for(let y=3;y<=6;y++) for(let x=2;x<=5;x++) if(R()>0.25) m[y][x]='W';
  // 城鎮（左中）3x2
  for(let y=9;y<=10;y++) for(let x=2;x<=4;x++) m[y][x]='H';
  // 路：城鎮 → 東 → 北 → 地城口
  for(let x=4;x<=20;x++) m[11][x]=',';
  for(let y=2;y<=11;y++) m[y][20]=',';
  for(let x=20;x<=23;x++) m[2][x]=',';
  m[1][23]='D'; m[1][22]='.'; m[2][23]=',';
  // 樹木散佈（避開路/鎮/出生點）
  for(let i=0;i<150;i++){
    const x=irndFrom(R,0,W-1), y=irndFrom(R,0,H-1);
    if(m[y][x]==='.' && !(x>=4&&x<=8&&y>=9&&y<=13)) m[y][x] = R()>0.3?'T':'f';
  }
  // 出生點周圍淨空
  [[6,11],[5,11],[7,11],[6,10],[6,12],[5,12],[4,12]].forEach(([x,y])=>{ if(m[y]&&m[y][x]) m[y][x]=','; });
  m[11][6]=',';
  // 路徑動作（第 2 期）：池塘北樹林藤蔓牆＋林中寶箱、原野角落寶箱（'C' 寶箱磚、'V' 藤蔓磚，相鄰按 A 互動）
  m[1][3]='C'; m[2][2]='V'; m[2][3]='V'; m[2][4]='V';
  m[18][24]='C'; m[18][1]='C';
  return {w:W,h:H,t:m};
}
function irndFrom(R,a,b){ return a+Math.floor(R()*(b-a+1)); }
function buildDungeon(){
  const W=26, H=20;
  const m = Array.from({length:H},()=>Array(W).fill('#'));
  const room=(x0,y0,x1,y1)=>{ for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) m[y][x]='.'; };
  room(2,14,8,18);          // 入口房
  room(5,9,7,14);           // 走廊上行
  room(3,5,12,9);           // 中廳
  room(12,6,18,7);          // 橫走廊
  room(17,2,24,8);          // 魔王廳
  room(18,8,19,12);         // 支房
  room(14,11,20,15);        // 寶物房（純裝飾＋強敵區）
  m[18][3]='X';             // 出口
  m[3][23]='B';             // 魔王
  m[3][21]='t'; m[6][4]='t'; m[12][18]='t'; m[15][5]='t';
  // 路徑動作（第 2 期）：寶箱磚（中廳/寶物房）＋機關門（魔王廳南側→寶物房，黑客終端開啟）
  m[8][4]='C'; m[14][15]='C'; m[14][19]='C';
  m[9][21]='G'; m[10][21]='G';
  return {w:W,h:H,t:m};
}
const MAPS = { field:buildField(), dungeon:buildDungeon() };
const BLOCKED = { field:new Set(['T','W','V','C']), dungeon:new Set(['#','G','C']) };
let world = { active:false, px:0, py:0, tx:6, ty:11, face:1, dir:'down', moving:false, stepAcc:0, lastTile:'', camX:null, camY:null };

function enterWorld(){
  showScreen('game');
  world.active = true;
  world.tx = P.x; world.ty = P.y;
  world.px = P.x*TILE; world.py = P.y*TILE;
  world.camX = null; world.camY = null; // 進場第一幀鏡頭直接吸附，不滑行
  updateHUD(); updateObj();
  resetMonsters();
  requestAnimationFrame(worldLoop);
}
function curMap(){ return MAPS[P.map]; }
function tileAt(x,y){ const m=curMap(); if(x<0||y<0||x>=m.w||y>=m.h) return '#'; return m.t[y][x]; }
function updateHUD(){
  $('#hud').innerHTML =
    '<span class="chip">'+NAME[P.charId]+'（'+jobOf().job+'）Lv'+P.lv+'</span>' +
    '<span class="chip">💰 '+P.gold+'</span>' +
    '<span class="chip">🧪 '+P.inv.potionS+'/'+P.inv.potionM+'/'+P.inv.ether+'</span>' +
    '<span class="chip">👥 '+(P.party?P.party.length:1)+'/4</span>' +
    '<span class="chip">⚔️ 戰力 '+partyPower()+'</span>' +
    '<span class="chip zone">'+(P.map==='field'?'🌿 原野':'🕳️ 地城')+'</span>';
  $('#worldBar').innerHTML =
    'HP '+P.hp+'/'+(maxHp()+gearHpOf(P.leader))+'<div class="bar"><i style="width:'+(100*P.hp/(maxHp()+gearHpOf(P.leader)))+'%"></i></div>' +
    'SP '+P.sp+'/'+maxSp()+'<div class="bar sp"><i style="width:'+(100*P.sp/maxSp())+'%"></i></div>';
}
function updateObj(){
  $('#objLine').textContent = P.bossDown ? '🏆 魔王已打倒！旅程完成，可以自由漫遊。'
    : '目標：穿過原野、深入東北地城，打倒「黑社會老大・影」';
}
/* ---------- 面板 ---------- */
function openPanel(html){ const p=$('#panel'); p.innerHTML=html; p.classList.add('on'); }
let typeTimer = null;
function stopType(){ if(typeTimer){ clearInterval(typeTimer); typeTimer=null; } }
function closePanel(){ stopType(); $('#panel').classList.remove('on'); }
function panelMsg(title, msg, btns, opts){
  opts = opts||{};
  openPanel('<h3>'+title+'</h3>'+
    (opts.avatar?'<img class="pava" src="'+AVA+opts.avatar+'.webp" alt="">':'')+
    '<div class="msg"></div><div class="rowbtns">'+
    btns.map((b,i)=>'<button class="btn small" data-pi="'+i+'">'+b.label+'</button>').join('')+'</div>');
  // 打字機效果（地球冒險/JRPG 慣例）：逐字顯示，點訊息或按 A 立刻顯示全文
  const el = $('#panel .msg');
  el.dataset.full = msg; el.textContent = '';
  let i = 0; stopType();
  typeTimer = setInterval(()=>{ i += 2; el.textContent = msg.slice(0, i); if(i>=msg.length) stopType(); }, 16);
  el.onclick = ()=>{ if(typeTimer){ stopType(); el.textContent = msg; } };
  btns.forEach((b,i)=>{ $('#panel [data-pi="'+i+'"]').onclick=()=>{ closePanel(); b.fn&&b.fn(); }; });
}
/* ---------- 城鎮 ---------- */
function openTown(){
  const j=jobOf();
  panelMsg('🏘️ 旅人小鎮', NAME[P.charId]+' 回到鎮上。\n旅店休息 50G 全隊回復；酒館可以調整編隊。', [
    {label:'🛏️ 旅店（50G・全隊）', fn:()=>{
      if(P.gold<50){ panelMsg('🏘️ 旅人小鎮','金幣不夠，老闆搖搖頭。',[{label:'離開',fn:leaveTown}]); return; }
      P.gold-=50; healPartyFull(); saveGame(); updateHUD(); sfx('heal');
      panelMsg('🛏️ 旅店','睡了個好覺，全隊 HP／SP 全部回復！',[{label:'離開',fn:leaveTown}]); }},
    {label:'👥 編隊', fn:openParty},
    {label:'📖 主角章節', fn:openChapters},
    {label:'👹 Boss 圖鑑', fn:openBossDex},
    {label:'🏆 戰力排行榜', fn:openPowerBoard},
    {label:'☁️ 雲端存檔', fn:openCloudSave},
    {label:'🎒 裝備背包', fn:openGear},
    {label:'🧭 路徑動作', fn:()=>openPathMenu('town')},
    {label:'🛒 商店', fn:openShop},
    {label:'🚪 離開小鎮', fn:leaveTown}
  ], {avatar:'bartender'});
}
/* 編隊面板（酒館換編，照草案第 5 項）：領隊恆第一位、編隊上限 4 人、戰鬥中不可換 */
function openParty(){
  const inParty = id=>P.party.includes(id);
  const row = id=>{
    const m = P.members[id], j = JOBS[id], isL = id===P.leader;
    const btns = [];
    if(!isL && m.hp>0) btns.push('<button class="btn small" data-act="leader" data-id="'+id+'">領隊</button>');
    if(inParty(id) && !isL) btns.push('<button class="btn small ghost" data-act="out" data-id="'+id+'">離隊</button>');
    if(!inParty(id)) btns.push('<button class="btn small" data-act="in" data-id="'+id+'"'+(P.party.length>=4?' disabled':'')+'>入隊</button>');
    return '<div class="pmrow'+(isL?' leader':'')+(m.hp<=0?' fainted':'')+'"><img src="'+AVA+id+'.webp" alt="">'+
      '<div class="inf"><div class="nm">'+NAME[id]+(isL?' 👑 領隊':'')+'</div>'+
      '<div class="st">'+j.job+' Lv'+m.lv+'　HP '+m.hp+'/'+effMaxHp(id, m.lv)+'　SP '+m.sp+'/'+maxSpFor(id, m.lv)+'　⚔️ 戰力 '+powerFor(id)+'</div></div>'+
      btns.join('')+'</div>';
  };
  const bench = joinedIds().filter(id=>!inParty(id));
  openPanel('<h3>👥 編隊（'+P.party.length+'/4）・全隊戰力 '+partyPower()+'</h3>'+
    '<div class="msg">領隊是地圖上操控的角色（隊友不跟隨顯示）。\n換編隊只能在小鎮，戰鬥中不能換人。</div>'+
    P.party.map(row).join('')+
    (bench.length ? '<div class="msg" style="margin-top:10px">已入隊・未編入：</div>'+bench.map(row).join('') : '')+
    '<div class="rowbtns"><button class="btn small" data-act="gear">🎒 裝備背包</button><button class="btn small" data-act="back">回小鎮</button></div>');
  $('#panel').querySelectorAll('[data-act]').forEach(b=>{ b.onclick=()=>{
    const act=b.dataset.act, id=b.dataset.id;
    if(act==='back'){ closePanel(); openTown(); return; }
    if(act==='gear'){ closePanel(); openGear(); return; }
    if(act==='leader') setLeader(id);
    if(act==='in') addToParty(id);
    if(act==='out') removeFromParty(id);
    saveGame(); updateHUD(); openParty();
  }; });
}
function leaveTown(){ P.x=5; P.y=12; world.tx=5; world.ty=12; world.px=5*TILE; world.py=12*TILE; saveGame(); resetMonsters(); }
function openShop(){
  /* 強效藥是稀有貨：肥宅在編隊中才上架（收藏鑑定連動）；價格走 priceOf（施壓稅/富豪折扣） */
  const keys = Object.keys(ITEMS).filter(k=> k!=='potionL' || P.party.includes('fatty'));
  const rows = keys.map(k=>
    '<button class="btn small" data-buy="'+k+'">'+ITEMS[k].name+' '+priceOf(k)+'G（有 '+P.inv[k]+'）</button>').join('') +
    (P.inv.relic>0 ? '<button class="btn small" data-buy="relic">變賣收藏品（100G／件）</button>' : '');
  const note = (P.flags.path.shopTax ? '⚠️ 有人施壓過，物價上漲中（打一場勝仗後恢復）\n' : '') +
    (P.party.includes('tycoon') ? '💰 富豪在隊：全品項 9 折\n' : '');
  openPanel('<h3>🛒 補給商店</h3><div class="msg">金幣：'+P.gold+'G\n'+note+
    keys.map(k=>ITEMS[k].name+'：'+ITEMS[k].desc).join('\n')+'</div><div class="rowbtns">'+rows+
    '<button class="btn small ghost" data-buy="x">回小鎮</button></div>');
  keys.forEach(k=>{ $('#panel [data-buy="'+k+'"]').onclick=()=>{
    const pr = priceOf(k);
    if(P.gold<pr){ panelMsg('🛒 補給商店','金幣不夠！',[{label:'回小鎮',fn:openTown}]); return; }
    P.gold-=pr; P.inv[k]++; saveGame(); updateHUD(); openShop(); }; });
  const rb = $('#panel [data-buy="relic"]');
  if(rb) rb.onclick=()=>{ const n=P.inv.relic; P.inv.relic=0; P.gold+=100*n; saveGame(); updateHUD();
    panelMsg('🛒 補給商店','收藏品變賣了 '+n+' 件，得 '+100*n+' G。（肥宅的鑑定能賣到 200G／件）',[{label:'回小鎮',fn:openTown}]); };
  $('#panel [data-buy="x"]').onclick=()=>{ closePanel(); openTown(); };
}

/* ---------- 裝備背包（遊戲加強第 3 項） ---------- */
function gearRowHTML(g, btnHTML){
  return '<div class="grow2"><div class="inf"><div class="nm gr'+g.rar+'">'+(g.kind==='w'?'🗡️':'🛡️')+' '+g.name+' <span style="font-size:11px">【'+GEAR_RAR[g.rar].name+'】</span></div>'+
    '<div class="st">'+gearStatText(g)+(g.src?'・來自 '+g.src:'')+'</div></div>'+(btnHTML||'')+'</div>';
}
function openGear(note){
  const eqRow = (id, slot)=>{
    const it = gearItem(gearEqOf(id)[slot]);
    if(!it) return '<div class="grow2"><div class="inf"><div class="nm" style="color:#a99e83">'+(slot==='w'?'🗡️ 武器':'🛡️ 防具')+'：（未裝備）</div></div><button class="btn small" data-slot="'+id+':'+slot+'">裝備</button></div>';
    return gearRowHTML(it, '<button class="btn small" data-slot="'+id+':'+slot+'">更換</button>');
  };
  const memberBlock = id=>{
    const m = P.members[id], isL = id===P.leader, lv = isL ? P.lv : m.lv;
    return '<div class="msg" style="margin-top:10px"><b>'+NAME[id]+(isL?' 👑':'')+'</b>（'+JOBS[id].job+' Lv'+lv+'）　⚔️ 戰力 <b style="color:#ffc93c">'+powerFor(id)+'</b></div>'+
      eqRow(id,'w') + eqRow(id,'a');
  };
  const bag = P.gear.filter(g=>!gearWearer(g.uid));
  openPanel('<h3>🎒 裝備背包</h3>'+
    '<div class="msg">全隊戰力 <b style="color:#ffc93c">'+partyPower()+'</b>（編隊 '+P.party.length+' 人）\n戰力＝攻擊×5＋體力×0.6＋防禦×3＋SP×0.4（含裝備加成）。'+(note?'\n'+note:'')+'</div>'+
    '<div class="rowbtns"><button class="btn" data-auto="1" style="min-height:44px">✨ 一鍵最佳裝備</button></div>'+
    P.party.map(memberBlock).join('')+
    '<div class="msg" style="margin-top:10px">未裝備（'+bag.length+' 件）：</div>'+
    (bag.length ? bag.slice().sort((a,b)=>gearScore(b)-gearScore(a)).map(g=>gearRowHTML(g,'')).join('') : '<div class="msg">背包是空的——去打地城菁英或 Boss 掉裝備吧。</div>')+
    '<div class="rowbtns"><button class="btn small" data-back="1">回小鎮</button></div>');
  $('#panel [data-auto]').onclick = ()=>{ const d = autoEquipBest(); saveGame(); updateHUD(); openGear(d); };
  $('#panel [data-back]').onclick = ()=>{ closePanel(); openTown(); };
  $('#panel').querySelectorAll('[data-slot]').forEach(b=>{ b.onclick = ()=>{ const parts = b.dataset.slot.split(':'); openGearPick(parts[0], parts[1]); }; });
}
function openGearPick(id, slot){
  const cur = gearItem(gearEqOf(id)[slot]);
  const cands = P.gear.filter(g=>g.kind===slot && !gearWearer(g.uid));
  openPanel('<h3>'+(slot==='w'?'🗡️ 武器':'🛡️ 防具')+' — '+NAME[id]+'</h3>'+
    '<div class="msg">目前：'+(cur ? '<b class="gr'+cur.rar+'">'+cur.name+'</b>（'+gearStatText(cur)+'）' : '（未裝備）')+'\n點一件換上，原本穿的會自動回背包。</div>'+
    (cur ? '<div class="rowbtns"><button class="btn small" data-unequip="1">卸下目前裝備</button></div>' : '')+
    (cands.length ? cands.slice().sort((a,b)=>gearScore(b)-gearScore(a)).map(g=>gearRowHTML(g, '<button class="btn small" data-pick="'+g.uid+'">穿上</button>')).join('') : '<div class="msg">背包裡沒有可換的'+(slot==='w'?'武器':'防具')+'。</div>')+
    '<div class="rowbtns"><button class="btn small" data-back="1">回裝備背包</button></div>');
  const ub = $('#panel [data-unequip]'); if(ub) ub.onclick = ()=>{ P.gearEq[id][slot]=null; saveGame(); updateHUD(); openGear(); };
  $('#panel [data-back]').onclick = ()=>openGear();
  $('#panel').querySelectorAll('[data-pick]').forEach(b=>{ b.onclick = ()=>{ if(!P.gearEq[id]) P.gearEq[id]={w:null,a:null}; P.gearEq[id][slot]=b.dataset.pick; saveGame(); updateHUD(); openGear(); }; });
}
function autoEquipBest(){
  const before = partyPower();
  const pool = P.gear.filter(g=>{ const w = gearWearer(g.uid); return !w || P.party.includes(w); });
  P.party.forEach(id=>{ P.gearEq[id] = {w:null, a:null}; });
  const lvOf = id => id===P.leader ? P.lv : P.members[id].lv;
  const order = P.party.slice().sort((a,b)=>powerBaseFor(b, lvOf(b)) - powerBaseFor(a, lvOf(a)));
  ['w','a'].forEach(kind=>{
    const items = pool.filter(g=>g.kind===kind).sort((x,y)=>gearScore(y)-gearScore(x));
    order.forEach((id,i)=>{ if(items[i]) P.gearEq[id][kind] = items[i].uid; });
  });
  const after = partyPower();
  return '✨ 一鍵最佳完成：全隊戰力 '+before+' → '+after+'（'+(after>=before?'+':'')+(after-before)+'）';
}

/* ---------- 移動 ---------- */
const held = {up:false,down:false,left:false,right:false};
let lastTs = 0;
function worldLoop(ts){
  if(!world.active) return;
  const dt = Math.min(50, ts-(lastTs||ts)); lastTs = ts;
  fxFps(ts);
  stepWorld(dt);
  if(!battle.active){
    // 鏡頭平滑跟隨（lerp）：目標夾在地圖範圍內；傳送/換圖距離過大時直接吸附
    const m = curMap();
    const camTX = clamp(world.px+16-240, 0, m.w*TILE-480), camTY = clamp(world.py+16-216, 0, m.h*TILE-432);
    if(world.camX===null || Math.abs(camTX-world.camX)>TILE*3 || Math.abs(camTY-world.camY)>TILE*3){
      world.camX = camTX; world.camY = camTY;
    } else {
      const k = 1-Math.pow(0.0025, dt/1000);
      world.camX += (camTX-world.camX)*k; world.camY += (camTY-world.camY)*k;
    }
    drawWorld(ts);
  }
  requestAnimationFrame(worldLoop);
}
function stepWorld(dt){
  if(battle.active || $('#panel').classList.contains('on')) return;
  /* 馬拉松跑者「疾跑」：原野移動 ×1.5（地城無效，人設梗）；pathDash 由路徑選單切換 */
  const spd = 0.16*dt * ((P.flags.path && P.flags.path.dash && P.map==='field') ? 1.5 : 1);
  if(!world.moving){
    let dx=0, dy=0;
    if(held.up) dy=-1; else if(held.down) dy=1; else if(held.left) dx=-1; else if(held.right) dx=1;
    if(dx||dy){
      world.face = dx<0?-1:(dx>0?1:world.face);
      world.dir = dx<0?'left':(dx>0?'right':(dy<0?'up':'down'));
      const nx=world.tx+dx, ny=world.ty+dy, t=tileAt(nx,ny);
      if(!BLOCKED[P.map].has(t)){
        world.tx=nx; world.ty=ny; world.moving=true;
        P.steps = (P.steps||0)+1;   // 步數：路徑動作冷卻/時段推算用（存檔 v2）
        onEnterTile(t);
        pathCheckArea();            // 路徑動作：驛站委託送達判定＋造訪紀錄（第 2 期）
      }
    }
  }
  if(world.moving){
    const gx=world.tx*TILE, gy=world.ty*TILE;
    const dx=gx-world.px, dy=gy-world.py, dist=Math.hypot(dx,dy);
    // 逐格緩動：起步與煞車放慢、中段加速，取代原本的等速滑行（經典 JRPG 手感）
    const prog = clamp(1-dist/TILE, 0, 1), step = spd*(0.70+0.55*Math.sin(Math.PI*prog));
    if(dist<=step){ world.px=gx; world.py=gy; world.moving=false; P.x=world.tx; P.y=world.ty; }
    else { world.px+=dx/dist*step; world.py+=dy/dist*step; }
  }
  updateMonsters(dt);
}
function onEnterTile(t){
  if(P.map==='field'){
    if(t==='H'){ setTimeout(openTown, 260); return; }
    if(t==='D'){ P.map='dungeon'; P.x=3; P.y=17; world.tx=3; world.ty=17; world.px=3*TILE; world.py=17*TILE;
      saveGame(); updateHUD(); panelMsg('🕳️ 地城','陰冷的風從深處吹來……強敵環伺，魔王就在東北的王座廳。',[{label:'深入地城',fn:()=>{}}]); return; }
  } else {
    if(t==='X'){ P.map='field'; P.x=23; P.y=3; world.tx=23; world.ty=3; world.px=23*TILE; world.py=3*TILE; saveGame(); updateHUD(); return; }
    if(t==='B' && !P.bossDown){ setTimeout(startBossIntro, 240); return; }
  }
}
function rollEncounter(pool){
  const n = Math.random()<0.55?1:(Math.random()<0.7?2:3);
  const out=[]; for(let i=0;i<n;i++) out.push(pool[irnd(0,pool.length-1)]);
  return out;
}
/* ---------- 可見怪物（取代隨機遇敵：怪先在地圖上看得到，接觸才開戰） ---------- */
const MON_COUNT = { field:10, dungeon:9 };   // 每張地圖維持的怪物總數（同屏約 3~5 隻）
let monsters = [], monstersMap = '', nextSpawnAt = 0;
let graceUntil = 0;                            // 戰鬥結束後的無敵截止時間（performance.now）
function monPool(){ return P.map==='field' ? FIELD_POOL : DUNGEON_POOL; }
function monPassable(x,y){
  const t = tileAt(x,y);
  if(BLOCKED[P.map].has(t)) return false;
  if(P.map==='field') return t==='.' || t===',' || t==='f';  // 不站城鎮/地城口/池塘/樹
  return t==='.';                                            // 地城：不站牆/出口/王座/火把
}
function findSpawnTile(minDist){
  const m = curMap();
  for(let i=0;i<80;i++){
    const x=irnd(0,m.w-1), y=irnd(0,m.h-1);
    if(!monPassable(x,y)) continue;
    if(Math.abs(x-world.tx)+Math.abs(y-world.ty) < minDist) continue;
    if(monsters.some(o=>o.tx===x&&o.ty===y)) continue;
    return {x,y};
  }
  return null;
}
function spawnMonster(minDist){
  const s = findSpawnTile(minDist||8);
  if(!s) return;
  const pool = monPool();
  monsters.push({ id:pool[irnd(0,pool.length-1)], tx:s.x, ty:s.y, px:s.x*TILE, py:s.y*TILE,
    face:1, dir:'down', moving:false, nextAct:performance.now()+rnd(300,1600) });
}
function resetMonsters(){
  monsters = []; monstersMap = P.map; nextSpawnAt = 0;
  /* 路徑動作「每區/每次造訪一次」型（採集、野炊、翻找等）在換區/回鎮時重置 */
  if(P && P.flags && P.flags.path) P.flags.path.visitUsed = {};
  const n = MON_COUNT[P.map]||4;
  for(let i=0;i<n;i++) spawnMonster(8);
}
function updateMonsters(dt){
  if(monstersMap !== P.map){ resetMonsters(); return; }
  const now = performance.now();
  // 數量不足時在遠處逐隻重生補滿
  if(monsters.length < (MON_COUNT[P.map]||4) && now >= nextSpawnAt){
    spawnMonster(8); nextSpawnAt = now + 3500;
  }
  const mSpd = 0.055*dt; // 怪的移速約主角的 1/3，追得上也躲得開
  for(const o of monsters){
    if(o.moving){
      const gx=o.tx*TILE, gy=o.ty*TILE;
      const dx=gx-o.px, dy=gy-o.py, dist=Math.hypot(dx,dy);
      if(dist<=mSpd){ o.px=gx; o.py=gy; o.moving=false; o.nextAct=now+rnd(400,1500); }
      else { o.px+=dx/dist*mSpd; o.py+=dy/dist*mSpd; }
    } else {
      // 待機時若主角在 2 格內，轉身面對主角（寶可夢/薩爾達式：角色會「看著」玩家）
      const fdx = world.tx-o.tx, fdy = world.ty-o.ty, fpd = Math.abs(fdx)+Math.abs(fdy);
      if(fpd>0 && fpd<=2){
        if(Math.abs(fdx)>=Math.abs(fdy)){ o.dir = fdx>0?'right':'left'; o.face = fdx>0?1:-1; }
        else o.dir = fdy>0?'down':'up';
      }
      /* 基因怪人「同化氣息」：中立期間不靠近、不索敵 */
      if(o.calmUntil && now<o.calmUntil){ o.nextAct = now+600; }
      else if(now>=o.nextAct){
      let dir=null;
      const pd = Math.abs(world.tx-o.tx)+Math.abs(world.ty-o.ty);
      /* 獵人「追蹤」開啟時怪的靠近率減半；發霉棉被夥伴「裹身」（持有後）再疊一層 */
      const approachP = (P.flags.path && P.flags.path.track) ? 0.25 : ((P.partners && P.partners.quilt) ? 0.3 : 0.5);
      if(pd<=6 && Math.random()<approachP){ // 主角在附近時，緩慢靠近
        const opts=[];
        if(world.tx>o.tx) opts.push([1,0]); if(world.tx<o.tx) opts.push([-1,0]);
        if(world.ty>o.ty) opts.push([0,1]); if(world.ty<o.ty) opts.push([0,-1]);
        if(opts.length) dir=opts[irnd(0,opts.length-1)];
      }
      if(!dir) dir=[[0,-1],[0,1],[-1,0],[1,0]][irnd(0,3)];
      const nx=o.tx+dir[0], ny=o.ty+dir[1];
      const onPlayer = (nx===world.tx && ny===world.ty);
      if(monPassable(nx,ny) && !(onPlayer && now<graceUntil) &&
         !monsters.some(q=>q!==o && q.tx===nx && q.ty===ny)){
        if(dir[0]) o.face=dir[0];
        o.dir = dir[0]<0?'left':(dir[0]>0?'right':(dir[1]<0?'up':'down'));
        o.tx=nx; o.ty=ny; o.moving=true;
      } else {
        o.nextAct = now + rnd(300,900);
      }
      }
    }
  }
  checkContact(now);
}
function checkContact(now){
  if(now<graceUntil || battle.active) return;
  for(let i=0;i<monsters.length;i++){
    const o = monsters[i];
    if(o.calmUntil && now<o.calmUntil) continue;   // 同化中：不開戰
    /* 暗影使者「影遁」：步數內雜兵不接觸開戰（菁英仍會觸發）；襪子夥伴「靜步」同理（持有後） */
    if(!DUNGEON_POOL.includes(o.id) && P.flags.path &&
       ((P.flags.path.shadowUntil||0) > (P.steps||0) || (P.flags.path.sockUntil||0) > (P.steps||0))) continue;
    const dx=o.px-world.px, dy=o.py-world.py;
    if(dx*dx+dy*dy < 22*22){
      const ids=[o.id];                       // 碰到的那隻就是主敵
      const pool = monPool(), r = Math.random();
      if(r<0.45) ids.push(pool[irnd(0,pool.length-1)]);
      else if(r<0.60){ ids.push(pool[irnd(0,pool.length-1)]); ids.push(pool[irnd(0,pool.length-1)]); }
      monsters.splice(i,1);                   // 這隻進戰鬥，從地圖上移除
      setTimeout(()=>startBattle(ids), 240);
      return;
    }
  }
}
/* ---------- 靜態地圖預渲染（離屏 canvas） ----------
   靜態磚與程序裝飾只畫一次、每幀 blit 可見區，避免每幀逐格重繪；
   只有水花與火把火焰這類動畫磚留在每幀覆蓋層。裝飾以座標為種子，同格永遠同樣。 */
const mapCvCache = {};
function hash2(x,y,s){ let h=(x*374761393 + y*668265263 + (s||0)*974711)|0; h=Math.imul(h^(h>>>13),1274126177); return ((h^(h>>>16))>>>0)/4294967296; }
function getMapCanvas(name){
  if(mapCvCache[name]) return mapCvCache[name];
  const m = MAPS[name];
  const c = document.createElement('canvas'); c.width = m.w*TILE; c.height = m.h*TILE;
  const g = c.getContext('2d');
  if(name==='field'){
    const gr = g.createLinearGradient(0,0,0,c.height); gr.addColorStop(0,'#79a85b'); gr.addColorStop(1,'#4d7a38');
    g.fillStyle = gr; g.fillRect(0,0,c.width,c.height);
  } else { g.fillStyle = '#17141f'; g.fillRect(0,0,c.width,c.height); }
  for(let y=0;y<m.h;y++) for(let x=0;x<m.w;x++) drawTileStatic(g, name, m.t[y][x], x*TILE, y*TILE, x, y);
  mapCvCache[name] = c;
  return c;
}
function drawTileStatic(g, mapName, t, sx, sy, tx, ty){
  if(mapName==='field'){
    if(t==='W'){ g.fillStyle='#3d6f9e'; g.fillRect(sx,sy,32,32); return; }
    if(t===','){ g.fillStyle='#c9b083'; g.fillRect(sx,sy,32,32); g.fillStyle='#b89a6c'; g.fillRect(sx+3,sy+14,5,3); g.fillRect(sx+20,sy+24,6,3);
      g.fillStyle='rgba(120,90,50,.35)'; g.fillRect(sx+6+Math.floor(hash2(tx,ty,7)*18), sy+6+Math.floor(hash2(tx,ty,8)*20), 3, 2); return; }
    if(t==='H'){ g.fillStyle='#8a6a42'; g.fillRect(sx+2,sy+12,28,19);
      g.fillStyle='#b5432f'; g.beginPath(); g.moveTo(sx, sy+14); g.lineTo(sx+16, sy+1); g.lineTo(sx+32, sy+14); g.fill();
      g.fillStyle='#ffd98a'; g.fillRect(sx+12,sy+19,8,12); return; }
    if(t==='D'){ g.fillStyle='#241d2e'; g.fillRect(sx,sy,32,32);
      g.fillStyle='#0a0810'; g.fillRect(sx+5,sy+3,22,29);
      g.fillStyle='rgba(150,90,255,.5)'; g.fillRect(sx+8,sy+6,16,3); return; }
    if(t==='T'){ g.fillStyle='#3c6428'; g.beginPath(); g.arc(sx+16,sy+15,14,0,7); g.fill();
      g.fillStyle='#2c4d1d'; g.beginPath(); g.arc(sx+10,sy+20,9,0,7); g.fill();
      g.fillStyle='#5d4020'; g.fillRect(sx+14,sy+24,4,8); return; }
    if(t==='f'){ g.fillStyle='#e88bb0'; [[8,10],[22,16],[14,24]].forEach(([a,b])=>{ g.fillRect(sx+a,sy+b,3,3); }); return; }
    if(t==='V'){ g.fillStyle='#2c4d1d'; g.fillRect(sx,sy,32,32); g.strokeStyle='#8fc45e'; g.lineWidth=2; g.beginPath();
      g.moveTo(sx+4,sy+29); g.quadraticCurveTo(sx+16,sy+3,sx+28,sy+26);
      g.moveTo(sx+28,sy+5); g.quadraticCurveTo(sx+9,sy+18,sx+4,sy+7); g.stroke(); return; }
    if(t==='C'||t==='c'){ drawChestG(g, sx, sy, t==='c'); return; }
    // 草地程序裝飾：草葉叢＋偶爾的小石/野花
    const r1=hash2(tx,ty,1), r2=hash2(tx,ty,2), r3=hash2(tx,ty,3);
    g.fillStyle='rgba(0,0,0,0.05)'; if((tx*7+ty*13)%5===0) g.fillRect(sx+6,sy+8,10,2);
    g.strokeStyle='rgba(34,70,24,0.55)'; g.lineWidth=1; g.beginPath();
    const bx=sx+4+Math.floor(r1*20), by=sy+9+Math.floor(r2*16);
    g.moveTo(bx,by+5); g.lineTo(bx+1,by); g.moveTo(bx+4,by+6); g.lineTo(bx+6,by+1); g.stroke();
    if(r3<0.13){ g.fillStyle='rgba(215,210,195,0.5)'; g.fillRect(sx+7+Math.floor(r1*17), sy+19+Math.floor(r2*7), 3, 2); }
    else if(r3<0.21){ g.fillStyle='rgba(255,244,170,0.9)'; g.fillRect(sx+9+Math.floor(r1*14), sy+7+Math.floor(r2*15), 2, 2); }
  } else {
    if(t==='#'){ g.fillStyle='#2c2739'; g.fillRect(sx,sy,32,32); g.fillStyle='#38324c'; g.fillRect(sx,sy,28,4); return; }
    g.fillStyle='#241f31'; g.fillRect(sx,sy,32,32);
    g.fillStyle='rgba(255,255,255,0.04)'; g.fillRect(sx, sy+15, 32, 1);
    // 地磚裝飾：汙漬斑點（座標種子）
    if(hash2(tx,ty,5)<0.30){ g.fillStyle='rgba(0,0,0,0.16)'; g.fillRect(sx+5+Math.floor(hash2(tx,ty,6)*20), sy+6+Math.floor(hash2(tx,ty,9)*20), 3, 2); }
    if(t==='X'){ g.fillStyle='#0d2b18'; g.fillRect(sx+3,sy+3,26,26); g.fillStyle='#7dff9a'; g.font='bold 15px sans-serif'; g.fillText('↩', sx+9, sy+22); }
    if(t==='B'){ g.fillStyle='#4a1020'; g.fillRect(sx,sy,32,32); g.fillStyle='#ff5e5e'; g.font='bold 16px sans-serif'; g.fillText('👑', sx+6, sy+23); }
    if(t==='G'){ g.fillStyle='#3d4356'; g.fillRect(sx,sy,32,32); g.fillStyle='#5b657d'; g.fillRect(sx+4,sy+3,24,26);
      g.fillStyle='#2c3242'; g.fillRect(sx+9,sy+3,2,26); g.fillRect(sx+21,sy+3,2,26);
      g.fillStyle='#ffd75e'; g.fillRect(sx+14,sy+13,4,6); return; }
    if(t==='C'||t==='c'){ drawChestG(g, sx, sy, t==='c'); return; }
    if(t==='t'){ g.fillStyle='#6b4a20'; g.fillRect(sx+14,sy+14,4,9); } // 火把座；火焰由每幀覆蓋層畫
  }
}
/* ---------- 第 5 期：HD-2D 近似（純畫面層；不動玩法、數值、存檔） ----------
   內容：遠景視差帶（低解析預渲染放大＝景深近似）／前景遮擋層（1.28× 視差）／
   時段色調＋暖色光暈／粒子（落葉・螢火・地城火花・腳步揚塵）／水面倒影／角色描邊＋時段影子。
   畫質模式存 localStorage 'tv51-fx'（auto|high|low|off，獨立於遊戲存檔）：
   tier 2=全開（粒子 56）／1=精簡（粒子 24、無前景層）／0=全關（退回第 4 期畫面）。
   auto 模式每 2 秒量一次實測 FPS：<42 降一級、>57 升一級（上限 2），低階裝置自動退到精簡。 */
const FX = { mode:'auto', tier:2, frames:0, lastEval:0, lastTs:0, parts:[], dust:[], bparts:[], tod:1, lastTile:'' };
try{ const m = localStorage.getItem('tv51-fx'); if(m && ['auto','high','low','off'].includes(m)) FX.mode = m; }catch(e){}
function fxTier(){ return FX.mode==='high'?2 : FX.mode==='low'?1 : FX.mode==='off'?0 : FX.tier; }
function fxDt(ts){ const d = FX.lastTs ? Math.min(50, ts-FX.lastTs) : 16; FX.lastTs = ts; return d; }
function fxFps(ts){
  if(FX.mode!=='auto') return;
  FX.frames++;
  if(!FX.lastEval){ FX.lastEval = ts; return; }
  const el = ts - FX.lastEval;
  if(el >= 2000){
    const fps = FX.frames*1000/el;
    if(fps < 42 && FX.tier>0) FX.tier--;
    else if(fps > 57 && FX.tier<2) FX.tier++;
    FX.frames = 0; FX.lastEval = ts;
  }
}
/* 時段：步數推算（720 步一輪 晨→晝→昏→夜），只影響色調、影子方向與粒子種類 */
const TOD_TINT = ['rgba(255,176,92,0.10)','rgba(255,246,214,0.04)','rgba(255,116,52,0.13)','rgba(14,22,60,0.26)'];
function fxTodUpdate(){ const s = ((P&&P.steps)||0)%720; FX.tod = s<150?0 : s<420?1 : s<570?2 : 3; }
/* 遠景帶：以 1/2 解析預渲染、繪製時放大 → 天然微糊（只套靜態預渲染層，不逐幀模糊） */
let farCv = null;
function getFarStrip(){
  if(farCv) return farCv;
  const c = document.createElement('canvas'); c.width = 240; c.height = 28;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(107,133,96,0.85)';
  g.beginPath(); g.moveTo(0,28);
  for(let x=0;x<=240;x+=20) g.lineTo(x, 15-((x*29)%9));
  g.lineTo(240,28); g.closePath(); g.fill();
  g.fillStyle = 'rgba(84,110,74,0.9)';
  g.beginPath(); g.moveTo(0,28);
  for(let x=0;x<=240;x+=17) g.lineTo(x, 21-((x*41)%6));
  g.lineTo(240,28); g.closePath(); g.fill();
  g.globalCompositeOperation = 'destination-out';   // 底部羽化，避免硬邊
  const gr = g.createLinearGradient(0,13,0,28); gr.addColorStop(0,'rgba(0,0,0,0)'); gr.addColorStop(1,'rgba(0,0,0,1)');
  g.fillStyle = gr; g.fillRect(0,13,240,15);
  farCv = c; return c;
}
/* 前景遮擋層：樹冠（原野）/岩簷（地城）剪影，離屏預渲染、半透明 */
const fgCvCache = {};
function getFgStrip(kind){
  if(fgCvCache[kind]) return fgCvCache[kind];
  const c = document.createElement('canvas'); c.width = 512; c.height = 36;
  const g = c.getContext('2d');
  g.fillStyle = kind==='field' ? 'rgba(18,38,16,0.85)' : 'rgba(8,6,14,0.9)';
  for(let x=0;x<512;x+=26){
    const r = 15+hash2(x,3,kind==='field'?21:22)*15, cy = 1+hash2(x,5,23)*6;
    g.beginPath(); g.arc(x+13, cy, r, 0, 7); g.fill();
  }
  fgCvCache[kind] = c; return c;
}
/* 粒子（世界座標，跟著鏡頭回收重生；上限 tier2=56 / tier1=24） */
function fxPartsUpdate(ts){
  const tier = fxTier(), cap = tier===2?56 : tier===1?24 : 0;
  const dts = fxDt(ts)/1000;
  const inD = P.map!=='field';
  const kind = inD ? 'ember' : (FX.tod===3 ? 'fire' : 'leaf');
  const camX = world.camX||0, camY = world.camY||0;
  while(FX.parts.length<cap) FX.parts.push({ x:camX-40+Math.random()*560, y:camY-40+Math.random()*512, ph:Math.random()*6.28, sp:0.6+Math.random()*0.9, kind });
  if(FX.parts.length>cap) FX.parts.length = cap;
  for(const p of FX.parts){
    p.kind = kind;
    if(kind==='leaf'){ p.y += 15*p.sp*dts; p.x += Math.sin(ts/700+p.ph)*10*dts; }
    else if(kind==='fire'){ p.x += Math.sin(ts/900+p.ph)*9*dts; p.y += Math.cos(ts/1100+p.ph)*7*dts; }
    else { p.y -= 17*p.sp*dts; p.x += Math.sin(ts/500+p.ph)*6*dts; }
    if(p.x<camX-48) p.x += 576; if(p.x>camX+528) p.x -= 576;
    if(p.y<camY-48) p.y += 528; if(p.y>camY+480) p.y -= 528;
  }
  // 腳步揚塵：短命粒子，獨立陣列
  for(let i=FX.dust.length-1;i>=0;i--){ const d = FX.dust[i]; d.y -= 6*dts; d.x += d.vx*dts; if(ts-d.born>550) FX.dust.splice(i,1); }
}
function fxPartsDraw(ts, camX, camY){
  for(const p of FX.parts){
    const sx = p.x-camX, sy = p.y-camY;
    if(p.kind==='leaf'){
      ctx.fillStyle = (Math.floor(p.ph*10)%2) ? 'rgba(214,178,84,0.75)' : 'rgba(140,180,90,0.75)';
      ctx.save(); ctx.translate(sx,sy); ctx.rotate(Math.sin(ts/600+p.ph)*0.9); ctx.fillRect(-2,-1,4,2); ctx.restore();
    } else if(p.kind==='fire'){
      const a = 0.35+0.65*Math.abs(Math.sin(ts/480+p.ph));
      ctx.fillStyle = 'rgba(255,240,150,'+(0.85*a)+')';
      ctx.beginPath(); ctx.arc(sx,sy,1.8,0,7); ctx.fill();
      ctx.fillStyle = 'rgba(255,220,110,'+(0.16*a)+')';
      ctx.beginPath(); ctx.arc(sx,sy,5.5,0,7); ctx.fill();
    } else {
      const a = 0.4+0.6*Math.abs(Math.sin(ts/300+p.ph));
      ctx.fillStyle = 'rgba(255,150,60,'+(0.8*a)+')';
      ctx.fillRect(sx-1,sy-1,2,2);
    }
  }
  for(const d of FX.dust){
    const a = 0.35*(1-(ts-d.born)/550);
    if(a<=0) continue;
    ctx.fillStyle = 'rgba(216,200,160,'+a+')';
    ctx.beginPath(); ctx.arc(d.x-camX, d.y-camY, d.r, 0, 7); ctx.fill();
  }
}
/* 戰鬥粒子（螢幕座標：原野浮塵 / 地城火花） */
function fxBattleParts(ts){
  const tier = fxTier(), cap = tier===2?26 : tier===1?12 : 0;
  const dts = fxDt(ts)/1000;
  const ember = battle.zone!=='field';
  while(FX.bparts.length<cap) FX.bparts.push({ x:Math.random()*480, y:Math.random()*432, ph:Math.random()*6.28, sp:0.5+Math.random()*0.9 });
  if(FX.bparts.length>cap) FX.bparts.length = cap;
  for(const p of FX.bparts){
    if(ember){ p.y -= 16*p.sp*dts; p.x += Math.sin(ts/500+p.ph)*6*dts; }
    else { p.y -= 4*p.sp*dts; p.x += Math.sin(ts/1300+p.ph)*5*dts; }
    if(p.y<-6) { p.y = 438; p.x = Math.random()*480; }
    if(p.x<-6) p.x += 492; if(p.x>486) p.x -= 492;
    if(ember){
      const a = 0.35+0.65*Math.abs(Math.sin(ts/300+p.ph));
      ctx.fillStyle = 'rgba(255,150,60,'+(0.75*a)+')'; ctx.fillRect(p.x-1,p.y-1,2,2);
    } else {
      const a = 0.25+0.45*Math.abs(Math.sin(ts/800+p.ph));
      ctx.fillStyle = 'rgba(255,250,220,'+a+')'; ctx.fillRect(p.x-1,p.y-1,2,2);
    }
  }
}
/* ---------- 世界繪圖 ---------- */
const cv = $('#cv'), ctx = cv.getContext('2d');
function drawWorld(ts){
  const m = curMap();
  const camX = world.camX||0, camY = world.camY||0;
  ctx.clearRect(0,0,480,432);
  fxTodUpdate();
  // 靜態層：整張地圖預渲染後只 blit 可見區
  ctx.drawImage(getMapCanvas(P.map), camX, camY, 480, 432, 0, 0, 480, 432);
  // 遠景視差帶（第 5 期）：0.45× 鏡頭速度、靠地圖北緣越明顯；低解析放大自帶微糊＝景深近似
  if(P.map==='field' && fxTier()>=1){
    const strip = getFarStrip(), off = -Math.floor((camX*0.45)%480);
    const span = Math.max(1, m.h*TILE-432);
    ctx.save(); ctx.globalAlpha = 0.62 - 0.34*Math.min(1, Math.max(0, camY)/span);
    ctx.drawImage(strip, off, 0, 480, 56); ctx.drawImage(strip, off+480, 0, 480, 56);
    ctx.restore();
  }
  // 覆蓋層：動畫磚（水花/火把）＋互動地點浮標（城鎮/地城口/出口上方金色 ▼）
  const x0=Math.floor(camX/TILE), y0=Math.floor(camY/TILE);
  ctx.save(); ctx.font='bold 13px sans-serif'; ctx.textAlign='center';
  for(let y=y0;y<=y0+VH+1;y++) for(let x=x0;x<=x0+VW+1;x++){
    if(x<0||y<0||x>=m.w||y>=m.h) continue;
    const t=m.t[y][x], sx=x*TILE-camX, sy=y*TILE-camY;
    if(t==='W'||t==='t') drawTile(t, sx, sy, ts, x, y);
    if(t==='H'||t==='D'||t==='X'){
      const mx=sx+16, my=sy-5+Math.sin(ts/280+x*1.7+y)*2.5;
      ctx.fillStyle='rgba(0,0,0,.55)'; ctx.fillText('▼', mx, my+1);
      ctx.fillStyle='#ffd75e'; ctx.fillText('▼', mx, my);
    }
  }
  ctx.restore();
  /* 路徑標記點浮標（第 2 期）：附近未用完的標記點冒金色 ✦；投石問路/追蹤開啟時擴大顯示範圍，
     並標出寶箱與（追蹤）Boss/地城口方向；已揭示的隱藏寶箱直接畫出 */
  drawPathOverlay(ts, camX, camY);
  // 可見怪物（在地圖上遊走）；貼近時頭上冒警戒「！」（經典 JRPG 的索敵提示）
  if(monstersMap===P.map) for(const o of monsters){
    drawCharSprite(o.id, o.px-camX+16, o.py-camY+32, 36, o.face, o.moving, ts, o.dir);
    const adx=o.px-world.px, ady=o.py-world.py;
    if(adx*adx+ady*ady < 52*52){
      const ax=o.px-camX+16, ay=o.py-camY-8+Math.sin(ts/150)*2;
      ctx.save(); ctx.font='900 16px sans-serif'; ctx.textAlign='center';
      ctx.fillStyle='rgba(0,0,0,.6)'; ctx.fillText('!', ax+1, ay+1);
      ctx.fillStyle='#ffd75e'; ctx.fillText('!', ax, ay);
      ctx.restore();
    }
  }
  // 玩家（移動時加一點上下微浮，腳步感更明顯）
  const bob = world.moving ? Math.round(Math.abs(Math.sin(ts/68))*2) : 0;
  drawCharSprite(P.charId, world.px-camX+16, world.py-camY+32-bob, 40, world.face, world.moving, ts, world.dir);
  // 水面倒影（第 5 期）：玩家腳下隔一格是水面時，把 sprite 沿水線鏡像、淡 alpha＋微擺
  if(P.map==='field' && tileAt(world.tx, world.ty+1)==='W'){
    const pim = sprImg[P.charId];
    if(pim && pim.complete && pim.naturalWidth){
      const f = spriteFrame(pim, world.face, world.moving, ts, world.dir);
      const surfY = (world.ty+1)*TILE-camY, pcx = world.px-camX+16;
      ctx.save(); ctx.globalAlpha = .20; ctx.imageSmoothingEnabled = false;
      ctx.beginPath(); ctx.rect(0, surfY, 480, 432-surfY); ctx.clip();
      ctx.translate(Math.sin(ts/280)*1.2, 2*surfY); ctx.scale(1,-1);
      ctx.drawImage(pim, f.fr*64, f.row*64, 64, 64, pcx-20, world.py-camY+32-bob-40, 40, 40);
      ctx.restore();
    }
  }
  // 腳步揚塵（第 5 期）：換格時在腳邊冒兩粒短命塵
  const pTile = world.tx+','+world.ty;
  if(FX.lastTile && FX.lastTile!==pTile && P.map==='field' && fxTier()>0 && FX.dust.length<12){
    for(let i=0;i<2;i++) FX.dust.push({ x:world.px+9+Math.random()*14, y:world.py+31, vx:(Math.random()-0.5)*7, r:1.6+Math.random()*1.6, born:ts });
  }
  FX.lastTile = pTile;
  // 氛圍：原野雲影 / 地城光暈 + 暗角
  if(P.map==='field'){
    ctx.fillStyle='rgba(255,255,240,0.05)';
    const cx1=((ts*0.008)%700)-120, cx2=((ts*0.005+300)%700)-120;
    blob(cx1, 60, 130); blob(cx2, 300, 170);
  } else {
    const px=world.px-camX+16, py=world.py-camY+16;
    /* 照明半徑：路徑連動（縱火犯點火/晴的照耀房間/手電筒夥伴）由 pathLightRadius 決定 */
    const litR = pathLightRadius();
    const rg=ctx.createRadialGradient(px,py,30,px,py,litR);
    rg.addColorStop(0,'rgba(0,0,0,0)'); rg.addColorStop(1,'rgba(0,0,0,0.78)');
    ctx.fillStyle=rg; ctx.fillRect(0,0,480,432);
    const fl = 0.75+Math.sin(ts*0.01+world.px)*0.25;
    const fg=ctx.createRadialGradient(px,py,4,px,py,64*fl);
    fg.addColorStop(0,'rgba(255,190,90,0.20)'); fg.addColorStop(1,'rgba(255,190,90,0)');
    ctx.fillStyle=fg; ctx.fillRect(0,0,480,432);
  }
  // 粒子（第 5 期）：落葉/螢火/地城火花＋腳步揚塵
  if(fxTier()>0){ fxPartsUpdate(ts); fxPartsDraw(ts, camX, camY); }
  // 前景遮擋層（第 5 期，僅 tier 2）：1.28× 視差的樹冠/岩簷剪影從畫面上下緣掠過
  if(fxTier()===2){
    const fg = getFgStrip(P.map), off = -Math.floor((camX*1.28)%512);
    ctx.save();
    for(const ox of [off, off+512]) ctx.drawImage(fg, ox, -10+Math.round((camY*0.2)%6), 512, 40);
    ctx.translate(0,432); ctx.scale(1,-1);
    const off2 = -Math.floor(((camX*1.28)+256)%512);
    for(const ox of [off2, off2+512]) ctx.drawImage(fg, ox, -12+Math.round((camX*0.13)%6), 512, 40);
    ctx.restore();
  }
  // 時段色調（第 5 期）：原野整場色溫覆蓋（強度設上限，不洗掉既有基調）＋晨/昏低角度暖光暈
  if(P.map==='field'){
    ctx.fillStyle = TOD_TINT[FX.tod]; ctx.fillRect(0,0,480,432);
    if(FX.tod===0 || FX.tod===2){
      const gx = FX.tod===0 ? 70 : 410;
      const sg = ctx.createRadialGradient(gx,42,10,gx,42,250);
      sg.addColorStop(0,'rgba(255,150,60,0.12)'); sg.addColorStop(1,'rgba(255,150,60,0)');
      ctx.fillStyle = sg; ctx.fillRect(0,0,480,432);
    }
  }
  const vg=ctx.createRadialGradient(240,216,190,240,216,330);
  vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1,'rgba(0,0,0,0.30)');
  ctx.fillStyle=vg; ctx.fillRect(0,0,480,432);
}
function blob(x,y,r){ ctx.beginPath(); ctx.ellipse(x,y,r,r*0.36,0,0,7); ctx.fill(); }
function drawTile(t, sx, sy, ts, tx, ty){
  if(P.map==='field'){
    if(t==='W'){ ctx.fillStyle='#3d6f9e'; ctx.fillRect(sx,sy,32,32);
      ctx.fillStyle='rgba(255,255,255,.25)'; const o=((ts*0.02)+tx*17)%14; ctx.fillRect(sx+4+o,sy+10,9,2); ctx.fillRect(sx+16-o,sy+22,9,2); return; }
    if(t===','){ ctx.fillStyle='#c9b083'; ctx.fillRect(sx,sy,32,32); ctx.fillStyle='#b89a6c'; ctx.fillRect(sx+3,sy+14,5,3); ctx.fillRect(sx+20,sy+24,6,3); return; }
    if(t==='H'){ ctx.fillStyle='#8a6a42'; ctx.fillRect(sx+2,sy+12,28,19);
      ctx.fillStyle='#b5432f'; ctx.beginPath(); ctx.moveTo(sx, sy+14); ctx.lineTo(sx+16, sy+1); ctx.lineTo(sx+32, sy+14); ctx.fill();
      ctx.fillStyle='#ffd98a'; ctx.fillRect(sx+12,sy+19,8,12); return; }
    if(t==='D'){ ctx.fillStyle='#241d2e'; ctx.fillRect(sx,sy,32,32);
      ctx.fillStyle='#0a0810'; ctx.fillRect(sx+5,sy+3,22,29);
      ctx.fillStyle='rgba(150,90,255,.5)'; ctx.fillRect(sx+8,sy+6,16,3); return; }
    if(t==='T'){ ctx.fillStyle='#3c6428'; ctx.beginPath(); ctx.arc(sx+16,sy+15,14,0,7); ctx.fill();
      ctx.fillStyle='#2c4d1d'; ctx.beginPath(); ctx.arc(sx+10,sy+20,9,0,7); ctx.fill();
      ctx.fillStyle='#5d4020'; ctx.fillRect(sx+14,sy+24,4,8); return; }
    if(t==='f'){ ctx.fillStyle='#e88bb0'; [[8,10],[22,16],[14,24]].forEach(([a,b])=>{ ctx.fillRect(sx+a,sy+b,3,3); }); return; }
    ctx.fillStyle='rgba(0,0,0,0.05)'; if((tx*7+ty*13)%5===0) ctx.fillRect(sx+6,sy+8,10,2);
  } else {
    if(t==='#'){ ctx.fillStyle='#2c2739'; ctx.fillRect(sx,sy,32,32); ctx.fillStyle='#38324c'; ctx.fillRect(sx,sy,28,4); return; }
    ctx.fillStyle='#241f31'; ctx.fillRect(sx,sy,32,32);
    ctx.fillStyle='rgba(255,255,255,0.04)'; ctx.fillRect(sx, sy+15, 32, 1);
    if(t==='X'){ ctx.fillStyle='#0d2b18'; ctx.fillRect(sx+3,sy+3,26,26); ctx.fillStyle='#7dff9a'; ctx.font='bold 15px sans-serif'; ctx.fillText('↩', sx+9, sy+22); }
    if(t==='B'){ ctx.fillStyle='#4a1020'; ctx.fillRect(sx,sy,32,32); ctx.fillStyle='#ff5e5e'; ctx.font='bold 16px sans-serif'; ctx.fillText('👑', sx+6, sy+23); }
    if(t==='t'){ const fl=0.7+Math.sin(ts*0.012+tx*9)*0.3; ctx.fillStyle='rgba(255,170,60,'+(0.85*fl)+')';
      ctx.beginPath(); ctx.arc(sx+16,sy+12,5*fl+2,0,7); ctx.fill(); ctx.fillStyle='#6b4a20'; ctx.fillRect(sx+14,sy+14,4,9); }
  }
}
function spriteFrame(im, face, moving, ts, dir){
  // 6-row sheets (256x384) add front/back rows; 3-row sheets fall back to side-only behaviour.
  const tall = im.naturalHeight>=384;
  let row, fr=0;
  if(moving){
    fr = Math.floor(ts/115)%4;
    if(tall && dir==='up') row = 3;        // back walk
    else if(tall && dir==='down') row = 4; // front walk
    else row = face>0?0:1;
  }
  else if(tall && dir==='up'){ row = 5; fr = 0; }   // back idle
  else if(tall && dir==='down'){ row = 5; fr = 1; } // front idle
  else row = 2;
  return { row, fr };
}
/* 描邊用深色剪影圖（整張 sheet 染深色，快取；同 tintedFrame 路子） */
const outlineCache = {};
function outlineSheet(id){
  if(outlineCache[id]) return outlineCache[id];
  const im = sprImg[id]; if(!im||!im.complete||!im.naturalWidth) return null;
  const c=document.createElement('canvas'); c.width=im.naturalWidth; c.height=im.naturalHeight;
  const g=c.getContext('2d'); g.drawImage(im,0,0);
  g.globalCompositeOperation='source-in'; g.fillStyle='#0c0e14'; g.fillRect(0,0,c.width,c.height);
  outlineCache[id]=c; return c;
}
function drawCharSprite(id, cx, bottomY, S, face, moving, ts, dir){
  const im = sprImg[id];
  ctx.save(); ctx.imageSmoothingEnabled=false;
  /* 影子（第 5 期）：原野依時段改方向/長度/濃淡（晨左長、晝短、昏右長、夜淡）；地城與戰鬥用固定短影 */
  const shCfg = (P && P.map==='field' && !battle.active)
    ? [[-0.20,1.30,.30],[0,1.0,.28],[0.20,1.30,.30],[0.08,1.08,.16]][FX.tod]
    : [0,1.0,.28];
  ctx.fillStyle='rgba(0,0,0,'+shCfg[2]+')';
  ctx.beginPath(); ctx.ellipse(cx+shCfg[0]*S, bottomY-2, S*0.32*shCfg[1], S*0.11, 0, 0, 7); ctx.fill();
  if(im && im.complete && im.naturalWidth){
    const f = spriteFrame(im, face, moving, ts, dir);
    /* 描邊（第 5 期）：深色剪影四方偏移 1px，讓角色從背景跳出來；FX 關閉時跳過 */
    if(fxTier()>0){
      const oc = outlineSheet(id);
      if(oc){ const o = Math.max(1, S/40);
        ctx.globalAlpha = .55;
        for(const [ox,oy] of [[-o,0],[o,0],[0,-o],[0,o]])
          ctx.drawImage(oc, f.fr*64, f.row*64, 64, 64, cx-S/2+ox, bottomY-S+oy, S, S);
        ctx.globalAlpha = 1;
      }
    }
    ctx.drawImage(im, f.fr*64, f.row*64, 64, 64, cx-S/2, bottomY-S, S, S);
  } else { ctx.fillStyle='#ffd98a'; ctx.fillRect(cx-8, bottomY-26, 16, 26); }
  ctx.restore();
}
