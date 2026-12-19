"use strict";
/* ===================== 卡住了／回報問題 ===================== */
function stateDump(){
  const L=[`遊戲：禁閉逃殺 文字獄`,`時間：${new Date().toLocaleString()}`,`裝置：${navigator.userAgent}`,`畫面：${VIEW}`];
  if(RUN)L.push(`遠征：${CHAPTERS[RUN.ch].name}（${diffName(RUN.diff)}） 樓層 ${RUN.fi} 進行中=${RUN.active} 場景=${RUN.scene?RUN.scene.title:"選房間"} 選項數=${RUN.scene?RUN.scene.opts.length:(RUN.choices||[]).length}`);
  else if(SAVE.run)L.push(`有未繼續的遠征：${CHAPTERS[SAVE.run.ch].name} 樓層 ${SAVE.run.fi} 階段=${SAVE.run.stage}`);
  if(CUR_B)L.push(`戰鬥：${CUR_B.title} 第${CUR_B.round}回合 結束=${CUR_B.over||"否"} 等待輸入=${CUR_B.wait?CUR_B.wait.mode:"否"} 行動中=${CUR_B.active?CUR_B.active.name:"無"}`);
  return L.join("\n");
}
function reportText(){return stateDump()+"\n\n--- 最近紀錄 ---\n"+LOGS.slice(-150).join("\n");}
function openStuck(){
  try{$("#gacha").classList.remove("show");}catch(e){}
  const inRun=!!(RUN&&RUN.active&&SAVE.runCk),inBattle=!!(CUR_B&&!CUR_B.done&&!CUR_B.online);
  openModal(`<h3>🐞 卡住了／回報問題</h3>
    <p class="small dim">遇到畫面卡住、按鈕沒反應時，可以先用下面的按鈕自救；也可以把「錯誤紀錄」複製下來傳給開發者。</p>
    <div class="opts">
      ${inRun?`<button class="pri" onclick="resetFloor()">🔄 重置這一層（回到選房間前，這一層重新打）</button>`:""}
      ${inBattle&&!inRun?`<button class="pri" onclick="abortBattle()">⏹ 強制結束這場戰鬥（不會得到獎勵）</button>`:""}
      ${NET?`<button onclick="closeModal();leaveOnline()">📴 離開網路對戰房間</button>`:""}
      <button onclick="forceHome()">🏠 強制回到主頁（遠征進度會保留，可以之後繼續）</button>
      <button onclick="location.reload()">↻ 重新整理網頁（存檔會保留）</button>
    </div>
    <h3>錯誤紀錄</h3>
    <textarea id="logText" readonly style="width:100%;height:160px;font-size:11px">${reportText().replace(/</g,"&lt;")}</textarea>
    <div class="row"><button class="gold" onclick="copyLog()">📋 複製紀錄</button><button onclick="LOGS=[];glog('🧹LOG','紀錄已清除');openStuck()">清除紀錄</button><button style="margin-left:auto" onclick="closeModal()">關閉</button></div>`);
}
function copyLog(){
  const t=$("#logText");t.select();
  const ok=()=>toast("已複製，貼給開發者就可以了");
  try{navigator.clipboard.writeText(t.value).then(ok,()=>{document.execCommand("copy");ok();});}catch(e){document.execCommand("copy");ok();}
}
// 重置這一層：回到這一層「選房間」的畫面，這層發生的事全部取消
function resetFloor(){
  if(!SAVE.runCk){toast("沒有可以重置的樓層");return;}
  if(CUR_B){CUR_B.aborted=true;CUR_B.done=true;}
  CUR_B=null;
  const ck=JSON.parse(JSON.stringify(SAVE.runCk));delete ck.stage;
  RUN={...ck,scene:null,sel:null};VIEW="run";
  glog("🔄RESET",`重置樓層：${CHAPTERS[RUN.ch].name} 樓層 ${RUN.fi}`);
  persistRun("choose");closeModal();render();toast("已重置這一層，請重新選擇房間");
}
// 最後手段：結束戰鬥、關掉所有視窗、離開遠征畫面回主頁（遠征存檔保留，之後可以按「繼續遠征」）
function forceHome(){
  glog("🏠FORCE","強制回到主頁："+VIEW);
  stopEndVoice();stopNpcVoice();
  if(CUR_B){CUR_B.aborted=true;CUR_B.done=true;}
  CUR_B=null;
  if(NET){try{leaveOnline();}catch(e){NET=null;}}
  if(DUEL&&DUEL.phase==="battle")DUEL=null;
  if(RUN&&RUN.active&&!SAVE.run&&SAVE.runCk)SAVE.run=JSON.parse(JSON.stringify(SAVE.runCk));
  RUN=null;
  try{$("#gacha").classList.remove("show");}catch(e){}
  closeModal();VIEW="home";save();render();toast("已回到主頁。遠征可以到「遠征」頁按「繼續遠征」");
}
function abortBattle(){
  const B=CUR_B;if(!B)return closeModal();
  B.aborted=true;B.done=true;glog("⏹ABORT",`強制結束戰鬥：${B.title}`);
  const home=BATTLE_HOME;CUR_B=null;VIEW=home;closeModal();render();
}


/* ===================== 成就 ===================== */
// 每次存檔時檢查；達成就自動發獎（金條／突破石）。舊存檔第一次載入會一次補發已達成的成就
const maxOf=a=>a.length?Math.max(...a):0;
const ownedVals=(s,f)=>Object.keys(s.owned).map(id=>f(s.owned[id],id));
const ACH=[
  {g:"招募",id:"pull1",n:"第一次招募",d:"抽卡 1 次",v:s=>s.pulls,t:1,r:{gold:20}},
  {g:"招募",id:"pull100",n:"百抽",d:"累計抽卡 100 次",v:s=>s.pulls,t:100,r:{stone:3}},
  {g:"招募",id:"pull500",n:"抽卡狂人",d:"累計抽卡 500 次",v:s=>s.pulls,t:500,r:{stone:10}},
  {g:"招募",id:"ssr1",n:"金光閃閃",d:"擁有 1 名 SSR 角色",v:s=>Object.keys(s.owned).filter(id=>CARDS[id].r==="SSR").length,t:1,r:{gold:30}},
  {g:"招募",id:"col20",n:"收藏家",d:"收集 20 名角色",v:s=>Object.keys(s.owned).length,t:20,r:{gold:50}},
  {g:"招募",id:"colall",n:"全員到齊",d:"收集全部角色",v:s=>CARD_IDS.filter(id=>hasCardOrEvo(s.owned,id)).length,t:CARD_IDS.length,r:{stone:15}},
  {g:"養成",id:"star5",n:"滿星",d:"任一角色升到 5★",v:s=>maxOf(ownedVals(s,o=>o.stars)),t:5,r:{stone:2}},
  {g:"養成",id:"br1",n:"突破極限",d:"任一角色突破 1 次",v:s=>maxOf(ownedVals(s,o=>o.br||0)),t:1,r:{stone:3}},
  {g:"養成",id:"br5",n:"超越自我",d:"任一角色突破 5 次",v:s=>maxOf(ownedVals(s,o=>o.br||0)),t:5,r:{stone:10}},
  {g:"養成",id:"lv20",n:"老手",d:"任一角色升到 Lv.20",v:s=>maxOf(ownedVals(s,o=>o.lv||1)),t:20,r:{gold:60}},
  {g:"養成",id:"lv50",n:"巔峰",d:"任一角色升到 Lv.50",v:s=>maxOf(ownedVals(s,o=>o.lv||1)),t:50,r:{stone:10}},
  {g:"遠征",id:"run1",n:"踏出第一步",d:"出發遠征 1 次",v:s=>s.stats.runs,t:1,r:{gold:10}},
  {g:"遠征",id:"esc1",n:"逃出生天",d:"第一次成功逃出",v:s=>s.stats.escapes,t:1,r:{gold:30}},
  {g:"遠征",id:"ch4",n:"黑塔崩塌",d:"通關第 4 章",v:s=>s.prog.cleared,t:4,r:{stone:3}},
  {g:"遠征",id:"ch8",n:"回到原點",d:"通關第 8 章",v:s=>s.prog.cleared,t:8,r:{stone:6}},
  {g:"遠征",id:"ch12",n:"衛冕冠軍",d:"通關第 12 章",v:s=>s.prog.cleared,t:12,r:{stone:15}},
  {g:"遠征",id:"ch13",n:"守夜人",d:"通關第 13 章（遇見阿燼）",v:s=>s.prog.cleared,t:13,r:{stone:8}},
  {g:"遠征",id:"ch14",n:"我記得你",d:"通關第 14 章（遇見晴）",v:s=>s.prog.cleared,t:14,r:{stone:9}},
  {g:"遠征",id:"ch15",n:"第三十七個座位",d:"通關第 15 章（阿燼、晴進入招募池）",v:s=>s.prog.cleared,t:15,r:{stone:12}},
  {g:"遠征",id:"hard1",n:"自找麻煩",d:"以困難難度逃出任一章",v:s=>Object.values(s.prog.dclears||{}).some(d=>d[3])?1:0,t:1,r:{stone:5}},
  {g:"遠征",id:"abyss10",n:"深淵行者",d:"無盡深淵到達 D10",v:s=>s.prog.abyssBest||0,t:10,r:{gold:80}},
  {g:"遠征",id:"lore",n:"傾聽者",d:"聽完老國王在 12 章說的全部 36 段話",v:s=>Object.keys(s.lore||{}).filter(k=>/^[ibe]\d+$/.test(k)).length,t:36,r:{stone:10}},
  {g:"遠征",id:"abyss30",n:"深淵之底",d:"無盡深淵到達 D30",v:s=>s.prog.abyssBest||0,t:30,r:{stone:10}},
  {g:"戰鬥",id:"arena10",n:"競技場常客",d:"競技場到達第 10 層",v:s=>s.arenaTier,t:10,r:{gold:50}},
  {g:"戰鬥",id:"train30",n:"苦練成材",d:"練功房通過第 30 關",v:s=>(s.train&&s.train.best)||0,t:30,r:{stone:5}},
  {g:"戰鬥",id:"boss1",n:"魔王討伐",d:"打倒 1 位支線魔王",v:s=>Object.keys(s.bosses||{}).length,t:1,r:{stone:5}},
  {g:"戰鬥",id:"boss3",n:"不可能的任務",d:"打倒第 3 位支線魔王「命運裁決者」",v:s=>(s.bosses||{}).fatejudge?1:0,t:1,r:{stone:30}},
  {g:"戰鬥",id:"fk5",n:"深淵君王首殺",d:"成為前 3 名擊敗第 5 位支線魔王「深淵君王」的玩家（需登入帳號）",v:s=>(s.fk&&s.fk.rank)?1:0,t:1,r:{note:"🏅首殺稱號＋🌟金色攻擊果實"}},
  {g:"戰鬥",id:"fk6",n:"永夜帝王首殺",d:"成為前 3 名擊敗第 6 位支線魔王「永夜帝王」的玩家（需登入帳號）",v:s=>(s.fkr&&s.fkr.nightemperor)?1:0,t:1,r:{note:"🏅首殺稱號＋🌟金色防禦果實"}},
  {g:"戰鬥",id:"fk7",n:"天命霸主首殺",d:"成為前 3 名擊敗第 7 位支線魔王「天命霸主」的玩家（需登入帳號）",v:s=>(s.fkr&&s.fkr.overlord)?1:0,t:1,r:{note:"🏅首殺稱號＋🌟金色速度果實＋金色攻擊果實"}},
  {g:"裝備",id:"gear10",n:"強化大師",d:"任一裝備強化到 +10",v:s=>maxOf((s.gear||[]).map(g=>g.lv)),t:10,r:{stone:5}},
  {g:"裝備",id:"gearUR",n:"傳說入手",d:"獲得 1 件 UR 傳說裝備",v:s=>(s.gear||[]).some(g=>GEAR[g.base].q==="UR")?1:0,t:1,r:{gold:50}},
  {g:"裝備",id:"gearEX",n:"魔王的遺物",d:"獲得 1 件 EX 魔王專屬裝備",v:s=>(s.gear||[]).some(g=>GEAR[g.base].q==="EX")?1:0,t:1,r:{stone:5}},
  {g:"裝備",id:"set3",n:"全套",d:"任一角色穿滿 3 件同稀有度裝備（套裝）",v:s=>maxOf(Object.keys(s.owned).map(id=>maxOf(Object.values(setCounts(id))))),t:3,r:{gold:40}}
];
function rewardStr(r){return [r.gold?`🪙${r.gold}`:"",r.stone?`💎×${r.stone}`:"",r.note||""].filter(Boolean).join(" ");}
// 檢查並發獎；回傳這次新達成的成就
function checkAch(){
  SAVE.ach=SAVE.ach||{};const got=[];
  for(const a of ACH){
    if(SAVE.ach[a.id])continue;
    let v=0;try{v=a.v(SAVE);}catch(e){continue;}
    if(v>=a.t){SAVE.ach[a.id]=1;if(a.r.gold)SAVE.gold+=a.r.gold;if(a.r.stone)SAVE.charms.stone+=a.r.stone;got.push(a);}
  }
  if(got.length){
    glog("🏆ACH",got.map(a=>a.n).join("、"));
    setTimeout(()=>{toast(got.length===1?`🏆 成就達成：${got[0].n}（${rewardStr(got[0].r)}）`:`🏆 一次達成 ${got.length} 個成就！到「檔案室」的成就頁看看`);SFX.sr();renderHeader();},0);
  }
  return got;
}
/* ===== 首殺榜：第 5、6、7 位魔王（深淵君王、永夜帝王、天命霸主）各取前 3 名擊敗的帳號，拿稱號和金色果實 =====
   MIRROR FEATURE（第二期，staging，未上線）：整段取代 meta.js 原本的首殺榜段
   （原 meta.js 第 115 行的本段開頭註解起到 fkBoardHtml 結束、let ACH_TAB 之前）。
   名額改放站台 Neon 的 wenxueyu_firstkill（透過 /api/wenxueyu/firstkill，
   server 驗 dt_session 後以 Google sub 搶格，語義同原 transaction：先到
   先得、每格只能寫一次）。新榜從零開始：舊榜名額綁的是舊帳號系統的 uid，跟網站
   身分對不上，不搬。果實發進存檔（SAVE.gfruits）；稱號以 server 回的
   mine（自己在各魔王的名次）為準，連不上時才看存檔裡的 SAVE.fkr[魔王]
   （深淵君王舊存檔是 SAVE.fk）。 */
const FK_SLOTS=3,FK_REWARD={1:2,2:1,3:1};
const FK_CFG={
  abyssking:{stat:"atk",statName:"攻擊"},
  nightemperor:{stat:"def",statName:"防禦"},
  overlord:{stat:"spd",statName:"速度",extra:{atk:1}} // extra：每個名次額外多給的金色果實（天命霸主每名多 1 顆金色攻擊果實）
};
const FK_BOSSES=Object.keys(FK_CFG),FK_BOSS="abyssking";
const FK_SUFFIX={1:"首殺者",2:"亞軍",3:"追擊者"}; // 稱號＝魔王名＋依名次的後綴
const FK_STAT={atk:"攻擊",def:"防禦",spd:"速度"};
// 某魔王某名次的金色果實獎勵：{atk:n,…}
function fkFruits(boss,rank){const C=FK_CFG[boss],o={};o[C.stat]=FK_REWARD[rank];for(const k in (C.extra||{}))o[k]=(o[k]||0)+C.extra[k];return o;}
const fkFruitStr=(boss,rank)=>Object.entries(fkFruits(boss,rank)).map(([k,v])=>`金色${FK_STAT[k]}果實 ×${v}`).join("＋");
const fkTitleOf=(boss,rank)=>MONSTERS[boss].name+FK_SUFFIX[rank];
const FK={slots:{},mine:{},tried:false,ok:false,err:false}; // slots[魔王代號]＝{1:{name,t},…}（server 不回別人的 uid）；mine[魔王代號]＝自己在該榜的名次；ok：榜單讀到過；err：最近一次讀取失敗（沒網路等），畫面只顯示載入中、不顯示錯誤字眼
const fkEsc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function fkLoad(){
  try{
    const r=await fetch("/api/wenxueyu/firstkill");
    if(!r.ok)throw {code:"http-"+r.status};
    const j=await r.json();
    if(!j||!j.ok)throw {code:(j&&j.error)||"bad"};
    FK.slots=j.board||{};FK.mine=j.mine||{};FK.ok=true;FK.err=false;
  }catch(e){FK.err=true;glog("❌FK","讀取首殺榜失敗 "+(e&&e.code||e&&e.message||e));}
  if(VIEW==="boss"||VIEW==="ach")render();
}
// 自己在某隻魔王榜上的名次（0＝不在榜上）
function fkRankOf(boss){
  if(FK.mine&&FK.mine[boss])return FK.mine[boss];
  return (SAVE.fkr&&SAVE.fkr[boss])||(boss===FK_BOSS&&SAVE.fk&&SAVE.fk.rank)||0;
}
const fkRank=()=>fkRankOf(FK_BOSS);
// 稱號特效開關（只管稱號，跟角色卡的特效動畫開關各自獨立；存在這台裝置的瀏覽器）
try{if(localStorage.getItem("jbts_nofkfx"))document.body.classList.add("nofkfx");}catch(e){}
function toggleFkFx(){const off=document.body.classList.toggle("nofkfx");try{localStorage.setItem("jbts_nofkfx",off?"1":"");}catch(e){}SFX.click();openAccount();}
const fkTitle=()=>FK_BOSSES.filter(b=>fkRankOf(b)).map(b=>`🏅<span class="fkt fkt${fkRankOf(b)}">${fkTitleOf(b,fkRankOf(b))}</span>`).join(" ");
// 打贏第 5、6、7 位魔王後呼叫：回傳要顯示的訊息（空字串＝不用顯示）
async function fkClaim(boss){
  const C=FK_CFG[boss],nm=MONSTERS[boss].name;
  SAVE.fkr=SAVE.fkr||{};
  if(SAVE.fkr[boss]||(boss===FK_BOSS&&SAVE.fk&&SAVE.fk.rank))return "";
  if(!ACCT)return `🏅 ${nm}首殺榜：登入網站帳號後打贏，才能搶前 3 名的名額。`;
  try{
    const r=await fetch("/api/wenxueyu/firstkill",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({boss})});
    if(r.status===401){onSessionLost();throw {code:"unauthorized"};}
    const j=await r.json().catch(()=>null);
    if(!r.ok||!j||!j.ok)throw {code:(j&&j.error)||("http-"+r.status)};
    if(j.board){FK.slots=j.board;FK.ok=true;FK.err=false;}
    if(j.mine)FK.mine=j.mine;
    const rank=j.rank||0,fresh=!!j.fresh; // fresh＝這次真的搶到新名額才發果實；已在榜上（存檔重來過）只補稱號
    if(!rank)return `🏅 ${nm}首殺榜的 3 個名額已經被搶走了。`;
    SAVE.fkr[boss]=rank;
    if(boss===FK_BOSS)SAVE.fk={rank,at:Date.now()};
    if(fresh)for(const [k,v] of Object.entries(fkFruits(boss,rank)))SAVE.gfruits[k]=(SAVE.gfruits[k]||0)+v;
    save();checkAch();SFX.ssr();
    return `🏅 <b class="rEX">你是第 ${rank} 位擊敗${nm}的玩家！</b>獲得稱號「${fkTitleOf(boss,rank)}」${fresh?`與 🌟${fkFruitStr(boss,rank)}（到角色卡使用）`:""}`;
  }catch(e){glog("❌FK","搶首殺名額失敗 "+(e&&e.code||e&&e.message||e));return `🏅 首殺榜連線失敗，下次打贏${nm}再試。`;}
}
function fkBoardHtml(){
  const medal=["🥇","🥈","🥉"];
  return FK_BOSSES.map(boss=>{
    const C=FK_CFG[boss],me=fkRankOf(boss),name=MONSTERS[boss].name,i=BOSS_LIST.indexOf(boss);
    const rows=!FK.ok?`<div class="small dim" style="margin:6px 0">榜單載入中……</div>`
    :[1,2,3].map(n=>{const s=(FK.slots[boss]||{})[n];
      return `<div class="small" style="margin:3px 0">${medal[n-1]} 第 ${n} 名・${s?`<b>${fkEsc(Array.from(String(s.name)).slice(0,2).join(""))}</b> <span class="dim">${new Date(s.t).toLocaleDateString()}</span>`:`<span class="dim">虛位以待</span>`}　<span class="dim">🌟${fkFruitStr(boss,n)}</span></div>`;}).join("");
    return `<div class="panel" style="margin-top:12px"><b>🏅 全服首殺榜・第 ${i+1} 位 ${name}</b>
    <p class="dim small" style="margin:4px 0">全服前 3 位擊敗${name}的玩家，可以得到稱號（第 1 名「${fkTitleOf(boss,1)}」、第 2 名「${fkTitleOf(boss,2)}」、第 3 名「${fkTitleOf(boss,3)}」）、成就和金色果實。要<b>登入帳號</b>才能搶名額，以名額被搶走的先後排名。</p>
    ${rows}${me?`<div class="small" style="color:var(--green);margin-top:4px">✓ 你是第 ${me} 名</div>`:!ACCT?`<div class="small" style="color:var(--gold);margin-top:4px">登入帳號後打贏才能搶名額</div>`:""}</div>`;
  }).join("");
}

let ACH_TAB="";
function viewAch(){
  const done=ACH.filter(a=>SAVE.ach&&SAVE.ach[a.id]).length,groups=[...new Set(ACH.map(a=>a.g))];
  SAVE.ach=SAVE.ach||{};
  const list=ACH.filter(a=>!ACH_TAB||a.g===ACH_TAB).sort((a,b)=>(SAVE.ach[a.id]?1:0)-(SAVE.ach[b.id]?1:0)); // 未達成的排前面
  const tabs=`<div class="filters"><button class="${ACH_TAB?"":"on"}" onclick="ACH_TAB='';render()">全部</button>${groups.map(g=>`<button class="${ACH_TAB===g?"on":""}" onclick="ACH_TAB='${g}';render()">${g}</button>`).join("")}<button class="${ACH_TAB==="global"?"on":""}" onclick="ACH_TAB='global';render()">🌐 全服成就</button></div>`;
  if(ACH_TAB==="global"){
    if(!FK.tried){FK.tried=true;fkLoad();}
    return `<h2>🏆 成就</h2>${tabs}<h3>🌐 全服成就</h3>${fkBoardHtml()}
      <div class="row" style="margin-top:8px"><button class="mini" onclick="fkLoad()">🔄 重新整理榜單</button></div>`;
  }
  return `<h2>🏆 成就</h2>
  <div class="panel"><b>已達成 ${done}／${ACH.length}</b><div class="ratebar"><i style="width:${done/ACH.length*100}%"></i></div>
    <span class="dim small">達成時自動發獎勵（金條或突破石）。</span></div>
  ${tabs}
  <div class="achgrid">${list.map(a=>{const ok=SAVE.ach[a.id];let v=0;try{v=a.v(SAVE);}catch(e){}
    return `<div class="achcard ${ok?"done":""}"><div class="ai">${ok?"🏆":"🔒"}</div><div style="flex:1;min-width:0">
      <b>${a.n}</b> <span class="small dim">${a.g}</span><div class="small">${a.d}</div>
      ${ok?`<div class="small" style="color:var(--green)">✓ 已達成・已領取 ${rewardStr(a.r)}</div>`:`<div class="ratebar" style="height:6px"><i style="width:${Math.min(1,v/a.t)*100}%"></i></div><div class="small dim">${Math.min(v,a.t)}／${a.t}・獎勵 ${rewardStr(a.r)}</div>`}
    </div></div>`;}).join("")}</div>`;
}

/* ===================== 帳號／雲端存檔（網站會員登入版） =====================
   MIRROR FEATURE（staging，未上線）：整段取代 meta.js 原本的舊帳號段
   （原 meta.js 第 211 行到檔尾）。本份是第二期包的版本，內容與第一期
   相同，只更新了這段說明文字。改動原則：
   - 身分改認站台的 Google 登入（dt_session cookie），遊戲不再有自己的
     帳號／密碼／註冊。開機時問 /api/wenxueyu/me 拿身分，通過才建立 ACCT。
   - 雲端存檔改存站台 Neon（透過 /api/wenxueyu/* Pages Functions，server
     驗 session 後以 Google sub 為鍵），取代舊即時資料庫的 users/{uid}。
   - 流程邏輯（新舊存檔比較、較短存檔防覆蓋、歷史存檔還原）與原版一致，
     只換傳輸層；packSave/unpackSave 簽章包格式不變，舊本機存檔不受影響。
   - 登出＝站台登出（/auth/logout），遊戲內不再有自己的登出/改密碼。
   - 首殺榜（FK）不在本段，在 meta.js 前段；第二期已一併搬到站台 Neon
     （見 meta-fk-section.js），舊榜名額綁的是舊帳號 uid、跟 Google sub
     對不上，已裁決不搬、新榜從零開始。 */
const ACCT_KEY="jbts_acct"; // 只剩顯示用快取（上次的站台顯示名），身分以 server 為準
let ACCT=null,SYNC_T=null,SYNC_MSG="";
const WY_API="/api/wenxueyu";
function siteErr(e){
  const c=e&&e.code||"";
  if(c==="file")return "帳號功能只能在網路版使用（直接打開檔案時沒辦法連站台登入）";
  if(c==="unauthorized")return "站台登入已過期，請重新登入網站";
  if(/network|fetch/i.test(c+(e&&e.message||"")))return "連線失敗，請檢查網路";
  return "發生錯誤："+(c||e&&e.message||e);
}
function onSessionLost(){
  ACCT=null;SYNC_MSG="站台登入已過期";
  try{localStorage.removeItem(ACCT_KEY);}catch(e){}
  renderHeader();
}
// 統一的 API 呼叫：401 先清掉本機身分再往外丟，讓各呼叫端用 siteErr 顯示。
async function siteApi(path,opts){
  let r;
  try{ r=await fetch(WY_API+path,opts||{}); }
  catch(e){ throw {code:"network"}; }
  if(r.status===401){ onSessionLost(); throw {code:"unauthorized"}; }
  let j=null; try{ j=await r.json(); }catch(e){}
  if(!r.ok||!j||!j.ok) throw {code:(j&&j.error)||("http-"+r.status)};
  return j;
}
function setAcct(uid,name,email){
  ACCT={uid,name,email:email||""};
  try{localStorage.setItem(ACCT_KEY,name);}catch(e){}
  renderHeader();
}
function fmtPlay(sec){const m=Math.floor(sec/60);return m>=60?`${Math.floor(m/60)} 小時 ${m%60} 分`:`${m} 分鐘`;}
function saveSummary(s){return `🪙${s.gold}・抽 ${s.pulls} 次・角色 ${Object.keys(s.owned).length} 名・${s.prog.cleared>=ABYSS?"主線全破":`主線第 ${s.prog.cleared+1} 章`}${typeof s.playSec==="number"?`・遊戲時間 ${fmtPlay(s.playSec)}`:""}${s.updatedAt?`<br><span class="dim">最後存檔 ${new Date(s.updatedAt).toLocaleString()}</span>`:""}`;}
function openAccount(){
  if(ACCT)return openModal(`<h3>👤 ${ACCT.name}${fkTitle()?` <span class="small">${fkTitle()}</span>`:""}</h3>
    ${fkTitle()?`<div style="margin:4px 0"><button class="mini" onclick="toggleFkFx()">${document.body.classList.contains("nofkfx")?"開啟":"關閉"}稱號特效</button></div>`:""}<p class="small">已用網站會員登入（${ACCT.email}）。存檔會自動上傳雲端，換手機或電腦登入同一個網站帳號就能接著玩。</p>
    <p class="small dim">${SYNC_MSG||"尚未同步"}</p>
    <div class="opts"><button class="pri" onclick="uploadSave(true)">☁ 立即上傳存檔</button>
      <button onclick="pullCloud(true)">⬇ 從雲端下載存檔</button>
      <button onclick="openCloudHistory()">🕘 雲端歷史存檔</button>
      <button onclick="location.href='/auth/logout'">站台登出</button></div>
    <div class="row" style="margin-top:10px"><button onclick="closeModal()">關閉</button></div>`);
  openModal(`<h3>👤 帳號（雲端存檔）</h3>
    <p class="small dim">這款遊戲現在用<b>網站會員登入</b>（Google），不再有遊戲自己的帳號密碼。登入網站後，存檔會綁定你的網站帳號自動上傳雲端，換裝置登入就能接著玩。還沒登入也可以照常玩，存檔只會在這台裝置上。</p>
    <div class="row"><button class="pri" onclick="location.href='/login'">前往登入網站</button><button style="margin-left:auto" onclick="closeModal()">取消</button></div>`);
}
// 讀雲端存檔；ask=true 時兩邊不同會讓玩家選，false（開遊戲自動同步）時用比較新的那份
async function pullCloud(ask){
  if(!ACCT)return;
  try{
    const j=await siteApi("/save");
    CLOUD_PLAY=typeof j.playSec==="number"?j.playSec:null;
    if(!j.pack){await uploadSave();if(ask){closeModal();toast("雲端還沒有存檔，已上傳這台裝置的存檔");}return;}
    const {s,bad}=unpackSave(j.pack);
    if(!bad&&isNewerSave(s)){toast("雲端存檔來自較新的版本，請先重新整理頁面更新遊戲");glog("❌CLOUD","雲端存檔版本較新");return;}
    if(bad||!s||s.v!==1){toast("雲端存檔異常，沒有載入");glog("❌CLOUD","雲端存檔簽章不符");return;}
    const why=validSave(migrate(s));if(why){toast("雲端存檔數值異常（"+why+"），沒有載入");glog("❌CLOUD",why);return;}
    CLOUD_PENDING=s;CLOUD_PLAY=typeof s.playSec==="number"?s.playSec:null;
    const ct=s.updatedAt||0,lt=SAVE.updatedAt||0;
    if(ct===lt){SYNC_MSG="已同步";if(ask){closeModal();toast("登入成功，存檔已是最新");}return;}
    if(!ask){if(RUN&&RUN.active||CUR_B)return;ct>lt?useCloud():uploadSave();return;}
    openModal(`<h3>☁ 選擇要用哪一份存檔</h3>
      <div class="sk"><b>☁ 雲端存檔</b>${ct>lt?' <span style="color:var(--green)">（比較新）</span>':""}${isShorter(s.playSec,SAVE.playSec)?' <span style="color:var(--red)">⚠ 遊戲時間比較短</span>':""}<br>${saveSummary(s)}</div>
      <div class="sk"><b>📱 這台裝置的存檔</b>${lt>ct?' <span style="color:var(--green)">（比較新）</span>':""}${isShorter(SAVE.playSec,s.playSec)?' <span style="color:var(--red)">⚠ 遊戲時間比較短</span>':""}<br>${saveSummary(SAVE)}</div>
      <p class="small dim">選了之後，另一份會被覆蓋。</p>
      <div class="opts"><button class="pri" onclick="useCloud()">☁ 使用雲端存檔</button><button onclick="closeModal();uploadSave(true)">📱 使用這台裝置的存檔（上傳覆蓋雲端）</button></div>`);
  }catch(e){glog("❌CLOUD",e&&e.code||e);toast(siteErr(e));}
}
let CLOUD_PENDING=null;
function useCloud(){
  if(!CLOUD_PENDING)return;
  if(CUR_B){CUR_B.aborted=true;CUR_B.done=true;CUR_B=null;}
  SAVE=migrate(CLOUD_PENDING);RUN=null;CLOUD_PENDING=null;VIEW="home";
  try{localStorage.setItem(SAVE_KEY,JSON.stringify(packSave(SAVE)));}catch(e){}
  SYNC_MSG="已載入雲端存檔 "+new Date().toLocaleTimeString();closeModal();render();toast("已載入雲端存檔");glog("☁CLOUD","載入雲端存檔");
}
function scheduleUpload(){if(!ACCT)return;clearTimeout(SYNC_T);SYNC_T=setTimeout(()=>uploadSave(),3000);}
/* ----- 雲端歷史存檔：清單改讀 /api/wenxueyu/history；「覆蓋前先留一份」改由
   server 在 POST /save 時處理（間隔 30 分鐘、最多 5 份，與原 cloudHistory 相同）。
   還原歷史/備份後把 FORCE_HIST 打開，下一次上傳請 server 無條件先留一份。 ----- */
const HIST_MAX=5;
let FORCE_HIST=false;
async function openCloudHistory(){
  toast("讀取中……");
  try{
    const j=await siteApi("/history");
    const h={};(j.items||[]).forEach(it=>{h[it.id]={t:Date.parse(it.createdAt)||Date.now(),pack:it.pack};});
    CLOUD_HIST=h;
    const ks=Object.keys(h).sort((a,b)=>h[b].t-h[a].t);
    openModal(`<h3>🕘 雲端歷史存檔</h3><p class="dim small">每次開遊戲、或超過 30 分鐘後第一次上傳前，會把當時雲端的舊存檔留一份，最多 ${HIST_MAX} 份。還原會覆蓋目前這台裝置和雲端的存檔，而且會重新做一次數值檢查。</p>
      ${ks.length?ks.map(k=>`<div class="sk"><b>${new Date(h[k].t).toLocaleString()}</b>・遊戲時間 <b style="color:var(--gold)">${playTxt(playOf(h[k].pack))}</b>${isShorter(playOf(h[k].pack),SAVE.playSec)?' <span style="color:var(--red)">⚠ 比目前短</span>':""}<br>${bkSummary(h[k].pack)}
        <div class="row" style="margin-top:6px"><button class="mini pri" onclick="restoreCloudHist('${k}')">還原這份</button></div></div>`).join(""):'<p class="dim">雲端還沒有歷史存檔。</p>'}
      <div class="row"><button onclick="openAccount()">返回</button></div>`);
  }catch(e){toast(siteErr(e));}
}
let CLOUD_HIST={};
function restoreCloudHist(k,ok){
  const e=CLOUD_HIST[k];if(!e)return;
  const hp=playOf(e.pack);
  if(!ok&&isShorter(hp,SAVE.playSec))return openModal(`<h3 style="color:var(--red)">⚠ 這份存檔的遊戲時間比較短</h3>
    <div class="sk">要還原的歷史存檔：遊戲時間 <b style="color:var(--red)">${playTxt(hp)}</b></div>
    <div class="sk">目前這台裝置的存檔：遊戲時間 <b>${playTxt(SAVE.playSec)}</b></div>
    <p class="small">還原後，目前這台和雲端的存檔都會被換成這份比較短的，確定嗎？</p>
    <div class="opts"><button onclick="openCloudHistory()">取消</button><button class="gold" onclick="restoreCloudHist('${k}',true)">仍然還原</button></div>`);
  FORCE_HIST=true;const old=SAVE;restorePack(e.pack);if(SAVE!==old)FORCE_UP=true; // FORCE_HIST：上傳前請 server 先把現在的雲端存檔留進歷史；FORCE_UP：這是玩家自己選的，不擋
}
let FORCE_UP=false;
/* ----- 防止用遊戲時間比較短的存檔覆蓋雲端：CLOUD_PLAY＝已知的雲端遊戲秒數（null＝不知道／舊存檔沒記錄） ----- */
const SHORT_TOL=60; // 秒；短超過這個數字才算「比較短」
let CLOUD_PLAY=null,SHORT_WARNED=false;
const playOf=pack=>{try{const {s}=unpackSave(pack);return s&&typeof s.playSec==="number"?s.playSec:null;}catch(e){return null;}};
const playTxt=sec=>typeof sec==="number"?fmtPlay(sec):"未記錄";
const isShorter=(a,b)=>typeof b==="number"&&(typeof a==="number"?a:0)<b-SHORT_TOL; // a 比 b 短很多
function warnShort(cp){
  if(SHORT_WARNED)return;SHORT_WARNED=true;SYNC_MSG="⚠ 已暫停上傳：這台裝置的存檔遊戲時間比雲端短";
  openModal(`<h3 style="color:var(--red)">⚠ 小心：會覆蓋掉遊戲時間比較長的雲端存檔</h3>
    <div class="sk"><b>☁ 雲端存檔</b>：遊戲時間 <b>${playTxt(cp)}</b></div>
    <div class="sk"><b>📱 這台裝置的存檔</b>：遊戲時間 <b style="color:var(--red)">${playTxt(SAVE.playSec)}</b></div>
    <p class="small">這台的存檔玩得比雲端少，很可能是舊的存檔。為了安全，<b>已先暫停自動上傳</b>。覆蓋後，雲端那份只會留在「🕘 雲端歷史存檔」裡。</p>
    <div class="opts"><button class="pri" onclick="SHORT_WARNED=false;pullCloud(true)">☁ 看看雲端存檔，選要用哪一份</button>
      <button onclick="SHORT_WARNED=false;FORCE_HIST=true;closeModal();uploadSave(true,true)">仍然用這台的存檔覆蓋雲端</button>
      <button onclick="closeModal()">先不上傳</button></div>`);
}
async function uploadSave(manual,force){
  if(!ACCT||STALE)return;
  if(FORCE_UP){force=true;FORCE_UP=false;}
  try{
    if(!force&&CLOUD_PLAY===null){ // 還不知道雲端遊戲時間：先問一次 server（對應原 cloudHistory 的查雲端）
      try{const j=await siteApi("/save");CLOUD_PLAY=typeof j.playSec==="number"?j.playSec:null;}catch(e){}
    }
    if(!force&&isShorter(SAVE.playSec,CLOUD_PLAY)){glog("⚠CLOUD","擋下上傳：本機遊戲時間 "+playTxt(SAVE.playSec)+" < 雲端 "+playTxt(CLOUD_PLAY));warnShort(CLOUD_PLAY);return;}
    if(PENDING_CLOUD_BK){const b=PENDING_CLOUD_BK;PENDING_CLOUD_BK=null;await cloudBackup(b.pack,b.why);} // 清空後第一次上傳前，先把清空前的存檔備份到雲端
    const body={pack:packSave(SAVE),playSec:typeof SAVE.playSec==="number"?Math.floor(SAVE.playSec):null};
    if(FORCE_HIST){body.forceHistory=true;FORCE_HIST=false;}
    await siteApi("/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    CLOUD_PLAY=typeof SAVE.playSec==="number"?SAVE.playSec:null;SHORT_WARNED=false;
    SYNC_MSG="已同步 "+new Date().toLocaleTimeString();if(manual){toast("☁ 存檔已上傳");closeModal();}}
  catch(e){SYNC_MSG="上傳失敗："+siteErr(e);glog("❌CLOUD",e&&e.code||e);if(manual)toast(siteErr(e));}
}
// 開遊戲時：向站台確認登入狀態，有登入就建立身分並自動同步（不再恢復舊帳號登入）
async function bootAcct(){
  if(location.protocol==="file:")return;
  try{
    const j=await siteApi("/me");
    const name=j.user.name||(j.user.email||"").split("@")[0]||"玩家";
    setAcct(j.uid,name,j.user.email);
    if(j.cloud&&typeof j.cloud.playSec==="number")CLOUD_PLAY=j.cloud.playSec;
    glog("👤ACCT","站台登入 "+name);
    pullCloud(false);
  }catch(e){
    // 401（未登入/過期）站台 middleware 本來就會處理；這裡安靜降級成本機遊玩
    ACCT=null;renderHeader();
    if(e&&e.code&&e.code!=="unauthorized")glog("❌ACCT",e.code);
  }
}
