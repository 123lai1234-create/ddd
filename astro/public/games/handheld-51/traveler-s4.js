"use strict";
/* ================= 路徑動作系統（第 2 期） =================
   每位可操作角色一個專屬路徑動作（照設計草案第 2 項對照表，八型分工、不做換皮交談）。
   入口四路：城鎮面板（town）、B 選單隨身（anywhere）、場景標記點（point，按 A）、貼近野外怪（monster，按 A）。
   紀錄全寫進 flags.path（第 0 期存檔結構）；弱點揭示與戰鬥共用同一份資料：
   路徑動作寫 flags.path.reveal[zone]，startBattle 的 applyPathPreBattle 讀進 e.revealed。 */

/* type 八型：info 情報 / acquire 取得 / open 開路 / heal 場景回復 / economy 經濟 /
   control 野外控制 / prebattle 戰鬥前置 / passive 被動結算 */
const PATH_ACTIONS = {
  arsonist:{name:'點火', icon:'🔥', type:'open', ctx:['point'], kinds:['torch','camp','vine'], desc:'點燃火把/營地擴大照明；燒開藤蔓路障', limit:'城鎮禁用；水邊無效'},
  ashen:{name:'餘燼感知', icon:'🌫️', type:'info', ctx:['point'], kinds:['ruins'], desc:'感應戰鬥過的地點與遺跡，標出本區一個隱藏寶箱', limit:'每區一次'},
  assassin:{name:'暗殺', icon:'🗡️', type:'prebattle', ctx:['monster'], desc:'從背後接觸野外怪：開戰即敵全體盾 −1（弱怪直接擊倒）', limit:'Boss/菁英減盾照常；正面不觸發'},
  bartender:{name:'請喝一杯', icon:'🍸', type:'info', ctx:['town'], npc:true, desc:'請城鎮 NPC 喝一杯，換弱點情報或支線提示', limit:'每次 15G；每 NPC 一次'},
  berserker:{name:'威嚇', icon:'💢', type:'control', ctx:['monster'], desc:'喝退等級低於自己的野外怪（怪逃跑消失、不給經驗）', limit:'菁英/Boss 無效'},
  bodyguard:{name:'付費護衛', icon:'🛡️', type:'prebattle', ctx:['town'], desc:'雇一位城鎮 NPC 在下一場戰鬥助陣（開場一擊）', limit:'需 60G；Boss 戰不可'},
  bomb:{name:'伸長手臂', icon:'🖐️', type:'acquire', ctx:['point'], kinds:['water'], desc:'隔著水面取得遠處的沉底寶物', limit:'僅水邊標記點'},
  boss:{name:'施壓問話', icon:'😎', type:'info', ctx:['town'], npc:true, desc:'向 NPC 問話必得情報（含隱藏項）', limit:'該鎮商店物價 +20%，幫小鎮打一場勝仗後恢復'},
  butcher:{name:'解體', icon:'🔪', type:'passive', ctx:[], desc:'擊敗野獸系敵人後額外取得肉素材（被動）', limit:'僅野獸系敵人'},
  chef:{name:'野炊', icon:'🍳', type:'heal', ctx:['point'], kinds:['camp'], desc:'在營地用素材開伙，全隊回復 HP/SP（生火營地 30%、未生火 20%）', limit:'需肉/藥草素材；每營地每次造訪一次'},
  chemist:{name:'調合', icon:'⚗️', type:'acquire', ctx:['anywhere'], desc:'兩瓶小藥草合成大藥草；大藥草＋以太調出強效藥', limit:'需消耗材料'},
  climber:{name:'攀登', icon:'🧗', type:'acquire', ctx:['point'], kinds:['cliff'], desc:'爬上崖壁高台，拿高處的補給寶箱', limit:'僅崖壁標記點；一次'},
  courier:{name:'驛站網絡', icon:'📮', type:'economy', ctx:['town'], desc:'在驛站接送信委託可同時接 3 件，報酬較高', limit:'一般旅人同時 1 件、報酬 40G'},
  detective:{name:'調查', icon:'🔍', type:'info', ctx:['town','point'], npc:true, desc:'調查 NPC/物件：得隱藏線索，並揭示本區敵人一種弱點', limit:'每對象一次'},
  diver:{name:'潛水', icon:'🤿', type:'acquire', ctx:['point'], kinds:['water'], desc:'水邊下潛：撈水底寶物，或潛水穿過池塘到對岸', limit:'僅水邊標記點'},
  exorcist:{name:'安魂', icon:'🕯️', type:'control', ctx:['point'], kinds:['ghost'], desc:'超渡亡靈點：移除附近一群怪，或得祝福（下場戰鬥我方先制）', limit:'每區一次'},
  fatty:{name:'收藏鑑定', icon:'🔎', type:'economy', ctx:['town'], desc:'鑑定收藏品：以 200G／件出手（一般變賣僅 100G）；在隊時商店上架稀有貨', limit:'需持有收藏品'},
  fatty2:{name:'投石問路', icon:'🪨', type:'info', ctx:['anywhere'], desc:'丟石子探路：60 步內地圖標出附近標記點與寶箱', limit:'冷卻 60 步'},
  gambler:{name:'賭一把', icon:'🎲', type:'economy', ctx:['town'], npc:true, desc:'與 NPC 骰子比大小：贏得情報，輸扣賭金 30G', limit:'每 NPC 一次'},
  geneFreak:{name:'同化氣息', icon:'🧬', type:'control', ctx:['monster'], desc:'對一隻野外怪使用：該怪變中立、不主動靠近 30 秒', limit:'菁英效果減半（15 秒）；Boss 無效'},
  gourmet:{name:'品鑑', icon:'👅', type:'heal', ctx:['town'], desc:'在旅店吃出隱藏菜單（強力回復料理，需購買 70G）', limit:'每次回鎮一次'},
  hacker:{name:'入侵', icon:'💻', type:'open', ctx:['point'], kinds:['terminal'], desc:'駭入地城機關終端：開機關門捷徑、接通照明與監控', limit:'僅機關點；10% 失敗觸發警報'},
  herbalist:{name:'採集', icon:'🌿', type:'acquire', ctx:['point'], kinds:['flower'], desc:'在花圃採藥得藥草素材', limit:'每叢每次造訪一次，離區重生'},
  hunter:{name:'追蹤', icon:'🏹', type:'control', ctx:['anywhere'], desc:'標出往菁英/Boss 的方向；開啟時野外怪靠近率減半', limit:'切換式，不耗資源'},
  janitor:{name:'打掃', icon:'🧹', type:'open', ctx:['point'], kinds:['rubble'], desc:'清理地城瓦礫堆，翻出被埋的道具', limit:'僅瓦礫點；每點一次'},
  leader:{name:'號召', icon:'📣', type:'prebattle', ctx:['town'], desc:'在城鎮招募鎮民助威：下一場戰鬥全隊傷害 +15%', limit:'每鎮一位；用掉後回鎮再招'},
  lucky:{name:'好運開箱', icon:'🍀', type:'passive', ctx:[], desc:'開寶箱時 50% 獎勵升級一階（被動）', limit:'每箱一次（開了就定）'},
  medic:{name:'診療', icon:'🩺', type:'heal', ctx:['town'], npc:true, desc:'診療城鎮 NPC 換報酬/情報；生病的旅人是專屬病例', limit:'每 NPC 一次'},
  merc:{name:'討伐委託', icon:'⚔️', type:'economy', ctx:['town'], desc:'接專屬討伐委託（擊破 3 隻怪），報酬金幣 +50%', limit:'同時一件'},
  miner:{name:'挖掘', icon:'⛏️', type:'acquire', ctx:['point'], kinds:['mine'], desc:'在礦點挖掘得礦石素材，小機率挖出暗道捷徑', limit:'僅礦點標記'},
  paramedic:{name:'現場急救', icon:'🚑', type:'heal', ctx:['anywhere'], desc:'場外使用：隊伍中傷勢最重者回復 50%', limit:'每場戰鬥後重置一次'},
  qing:{name:'晴空照耀', icon:'☀️', type:'info', ctx:['anywhere'], desc:'照亮地城一個房間（光暈全開）並揭示該區一種弱點', limit:'每房一次；僅地城'},
  runner:{name:'疾跑', icon:'🏃', type:'control', ctx:['anywhere'], desc:'切換疾跑：原野世界移動 ×1.5', limit:'地城內無效（地面濕滑）；不耗資源'},
  scavenger:{name:'翻找', icon:'🗑️', type:'acquire', ctx:['point'], kinds:['rubble','trash'], desc:'翻殘骸/瓦礫堆得隨機素材或金幣', limit:'每點每次造訪一次'},
  sentinel:{name:'瞭望', icon:'🔭', type:'info', ctx:['point'], kinds:['lookout'], desc:'在高處瞭望：本區寶箱位置全標出', limit:'僅瞭望點；每區一次'},
  shade:{name:'影遁', icon:'🌑', type:'control', ctx:['anywhere'], desc:'40 步內不被野外雜兵接觸開戰（穿過怪群）', limit:'冷卻 80 步；菁英仍會觸發'},
  sniper:{name:'遠距狙擊', icon:'🎯', type:'prebattle', ctx:['monster'], desc:'對 3 格內可見怪先手一擊：開戰時該怪 HP −25%', limit:'每場戰鬥後重置一次；菁英/Boss 只 −10%'},
  survivor:{name:'紮營', icon:'⛺', type:'heal', ctx:['anywhere'], desc:'野外紮營：存檔＋全隊小回復 15%', limit:'需營具（商店買）；地城不可；冷卻 150 步'},
  tamer:{name:'馴服', icon:'🐾', type:'control', ctx:['monster'], desc:'對野獸系野外怪：機率使其助戰下一場，或直接離場', limit:'僅野獸系；失敗照常開戰'},
  trucker:{name:'長途載運', icon:'🚚', type:'economy', ctx:['town'], desc:'在驛站付費直達「已造訪過的地點」', limit:'需驛站（小鎮）；按距離計費'},
  tycoon:{name:'收購', icon:'💰', type:'economy', ctx:['town'], desc:'直接向 NPC 買下其持有物（市價 1.5 倍）；在隊時商店全品項 9 折', limit:'每次回鎮一次'},
  vampire:{name:'夜襲', icon:'🦇', type:'prebattle', ctx:['monster'], desc:'在地城/暗處對野外怪吸取：開戰時該怪 HP −20% 且領隊小回復', limit:'僅暗處（地城全域、原野北側林蔭）'},
  veteran:{name:'戰術指導', icon:'🎖️', type:'info', ctx:['town'], desc:'指導 NPC 換情報；或佈陣：下場戰鬥首回合全隊傷害 +20%', limit:'佈陣每場外一次'},
  witch:{name:'占卜', icon:'🔮', type:'info', ctx:['anywhere'], desc:'占卜下一隻菁英/Boss 的全部弱點，或先看寶箱內容再決定開不開', limit:'冷卻 100 步'},
  mediocre:{name:'打工', icon:'🧑‍🍳', type:'economy', ctx:['town'], desc:'在城鎮店鋪打工賺固定金幣（最樸實的路徑動作）', limit:'每次回鎮一次；金額小'},
  boy:{name:'好奇心', icon:'🧒', type:'info', ctx:['anywhere'], desc:'與任何角色初見時觸發專屬對話並登錄圖鑑；圖鑑完成度影響終章演出', limit:'匯流主角專屬'}
};
/* 城鎮虛擬 NPC（城鎮是面板式、無站位 NPC；路徑動作的 NPC 對象由此清單提供） */
const TOWN_NPCS = [
  {id:'inn', name:'旅店老闆', avatar:'bartender', line:'「情報？先坐下喝一杯再說。」'},
  {id:'shop', name:'商店店員', avatar:'mediocre', line:'「小道消息，我這裡最多了。」'},
  {id:'elder', name:'鎮長老者', avatar:'veteran', line:'「年輕人，老夫見過的影子比你吃過的鹽多。」'},
  {id:'sick', name:'生病的旅人', avatar:'paramedic', line:'「咳咳……我的影子，好像先病倒了。」'},
  {id:'kid', name:'鎮上的孩子', avatar:'boy', line:'「我昨天看到兩個一模一樣的大人走過去！」'}
];
const BEAST_SET = new Set(['janitor','fatty','berserker','hunter']);   // 野獸系（屠夫解體/馴獸師馴服的對象口徑）
const ELV = {sock:1, tin:1, torch:2, chair:2, quilt:3, locker:4, janitor:4, fatty:5};   // 野外怪等級口徑（威嚇判定用）
const DELIVER_SPOTS = {
  pond:{map:'field', x:6, y:4, label:'池塘邊'},
  gate:{map:'field', x:23, y:2, label:'地城口'},
  treasure:{map:'dungeon', x:19, y:13, label:'地城寶物房'}
};

/* ---------- 小工具 ---------- */
function PF(){ return P.flags.path; }
function cdLeft(id){ return Math.max(0, (PF().cd[id]||0) - (P.steps||0)); }
function setCd(id, n){ PF().cd[id] = (P.steps||0) + n; }
function findTileNear(mapName, ax, ay, pred){
  const m = MAPS[mapName];
  for(let r=0;r<=4;r++) for(let dy=-r;dy<=r;dy++) for(let dx=-r;dx<=r;dx++){
    if(Math.max(Math.abs(dx),Math.abs(dy))!==r) continue;
    const x=ax+dx, y=ay+dy;
    if(x<0||y<0||x>=m.w||y>=m.h) continue;
    if(pred(m.t[y][x], x, y)) return {x, y};
  }
  return {x:ax, y:ay};
}
const isFloorT = t=> t==='.'||t===','||t==='f';
function roomKeyAt(x, y){
  if(!P || P.map!=='dungeon') return null;
  const rooms = [['entry',2,14,8,18],['corr',5,9,7,14],['mid',3,5,12,9],['hall',12,6,18,7],['throne',17,2,24,8],['side',18,8,19,12],['treasure',14,11,20,15]];
  for(const r of rooms) if(x>=r[1]&&y>=r[2]&&x<=r[3]&&y<=r[4]) return r[0];
  return null;
}
/* 弱點揭示（與戰鬥共用同一份資料）：把本區敵人池尚未揭示的弱點屬性寫進 flags.path.reveal[zone]，
   之後在本區開戰時 applyPathPreBattle 會讀進每隻敵人的 revealed 集合 */
function revealZoneWeak(n){
  const zone = P.map, pf = PF();
  const pools = zone==='field' ? FIELD_POOL : DUNGEON_POOL.concat(['boss']);
  const cur = pf.reveal[zone] || (pf.reveal[zone]=[]);
  const got = [];
  for(const eid of pools){
    const d = eid==='boss' ? BOSS_DEF : ENEMIES[eid]; if(!d) continue;
    for(const a of d.weak){ if(!cur.includes(a) && !got.includes(a)){ got.push(a); if(got.length>=n){ got.forEach(x=>cur.push(x)); return got; } } }
  }
  got.forEach(x=>cur.push(x));
  return got;
}
function healPartyPct(hpPct, spPct){
  let n = 0;
  P.party.forEach(id=>{
    const isL = id===P.leader, m = P.members[id]; if(!m) return;
    const hp = isL? P.hp : m.hp, sp = isL? P.sp : m.sp;
    if(hp<=0) return;   // 倒下者不復活（與戰鬥規則一致）
    const mx = maxHpFor(id, m.lv), ms = maxSpFor(id, m.lv);
    const nh = Math.min(mx, hp + Math.round(mx*hpPct/100)), ns = Math.min(ms, sp + Math.round(ms*spPct/100));
    if(isL){ P.hp = nh; P.sp = ns; } else { m.hp = nh; m.sp = ns; }
    n++;
  });
  syncLeader();
  return n;
}
function removeMonster(mon){ const i = monsters.indexOf(mon); if(i>=0) monsters.splice(i,1); }
function pathStartBattle(ids, opts){ closePanel(); startBattle(ids, opts||{}); }

/* ---------- 標記點與寶箱 ---------- */
function pathPointsFor(mapName){
  const F = (key, kind, ax, ay, label)=>{ const s = findTileNear(mapName, ax, ay, isFloorT); return {key, kind, x:s.x, y:s.y, label}; };
  if(mapName==='field') return [
    F('camp1','camp',10,15,'營地'), F('camp2','camp',17,6,'營地'),
    F('look1','lookout',13,3,'瞭望高處'), F('cliff1','cliff',24,4,'東側崖壁'),
    F('ruins1','ruins',7,4,'池塘遺跡'), F('trash1','trash',6,13,'殘骸堆'), F('trash2','trash',21,10,'殘骸堆')
  ];
  const pts = [
    F('rub1','rubble',6,16,'瓦礫堆'), F('rub2','rubble',10,7,'瓦礫堆'), F('rub3','rubble',19,13,'瓦礫堆'),
    F('mine1','mine',4,6,'礦點'), F('mine2','mine',7,15,'礦點'),
    F('term1','terminal',8,5,'遺跡終端'), F('term2','terminal',21,8,'機關終端'),
    F('ghost1','ghost',7,7,'亡靈徘徊處'), F('ghost2','ghost',16,13,'亡靈徘徊處'),
    F('ruinsd','ruins',5,17,'入口房遺跡')
  ];
  for(let y=0;y<MAPS.dungeon.h;y++) for(let x=0;x<MAPS.dungeon.w;x++)
    if(MAPS.dungeon.t[y][x]==='t') pts.push({key:'torch@'+x+','+y, kind:'torch', x, y, label:'地城火把'});
  return pts;
}
function currentPoint(){
  const tx = world.tx, ty = world.ty;
  const around = [[0,0],[1,0],[-1,0],[0,1],[0,-1]];
  for(const d of around){
    const x = tx+d[0], y = ty+d[1], t = tileAt(x, y);
    if(t==='f') return {key:'fl@'+x+','+y, kind:'flower', x, y, label:'花圃'};
    if(t==='V') return {key:'vine@'+x+','+y, kind:'vine', x, y, label:'藤蔓牆'};
    if(t==='W') return {key:'water', kind:'water', x, y, label:'池塘邊'};
  }
  for(const p of pathPointsFor(P.map)) if(Math.abs(p.x-tx)+Math.abs(p.y-ty)<=1) return p;
  return null;
}
function chestList(){
  const hid = findTileNear('field', 9, 4, t=>t==='.'||t==='f');
  return [
    {id:'f_grove', map:'field', x:3, y:1, tier:2, hidden:false},
    {id:'f_se', map:'field', x:24, y:18, tier:1, hidden:false},
    {id:'f_sw', map:'field', x:1, y:18, tier:1, hidden:false},
    {id:'f_hidden', map:'field', x:hid.x, y:hid.y, tier:2, hidden:true},
    {id:'d_mid', map:'dungeon', x:4, y:8, tier:1, hidden:false},
    {id:'d_tr1', map:'dungeon', x:15, y:14, tier:2, hidden:false},
    {id:'d_tr2', map:'dungeon', x:19, y:14, tier:2, hidden:false},
    {id:'d_hidden', map:'dungeon', x:7, y:17, tier:2, hidden:true}
  ];
}
function adjacentChest(){
  const pf = PF(); if(!pf) return null;
  for(const c of chestList()){
    if(c.map!==P.map || pf.chestOpen[c.id]) continue;
    if(c.hidden && !pf.chestSeen[c.id]) continue;
    if(Math.abs(c.x-world.tx)+Math.abs(c.y-world.ty)<=1) return c;
  }
  return null;
}
function openChest(c){
  const pf = PF();
  pf.chestOpen[c.id] = true;
  if(!c.hidden){ MAPS[c.map].t[c.y][c.x] = 'c'; delete mapCvCache[c.map]; }
  let tier = c.tier, luckyUp = false;
  if(P.party.includes('lucky') && Math.random()<0.5){ tier++; luckyUp = true; }   // 幸運兒「好運開箱」被動
  let gain; const roll = Math.random();
  if(tier>=3){ if(roll<0.45){ P.gold+=300; gain='300 G'; } else if(roll<0.75){ P.inv.potionL++; gain='強效藥×1'; } else { P.inv.relic++; gain='收藏品×1'; } }
  else if(tier===2){ if(roll<0.4){ const g=irnd(120,200); P.gold+=g; gain=g+' G'; } else if(roll<0.7){ P.inv.potionM++; gain='大藥草×1'; } else { P.inv.relic++; gain='收藏品×1'; } }
  else { if(roll<0.55){ const g=irnd(40,80); P.gold+=g; gain=g+' G'; } else { P.inv.potionS+=2; gain='小藥草×2'; } }
  saveGame(); updateHUD(); sfx('win');
  panelMsg('🎁 寶箱', (luckyUp ? '🍀 幸運兒的好運開箱！獎勵升級一階——' : '打開寶箱——') + '獲得 ' + gain + '。',
    [{label:'好', fn:()=>{}}], {avatar: P.party.includes('lucky') ? 'lucky' : P.charId});
}
/* 地城照明半徑（縱火犯點火/晴・照耀/手電筒夥伴連動） */
function pathLightRadius(){
  if(!P || P.map!=='dungeon' || !P.flags.path) return 190;
  const pf = P.flags.path;
  const rk = roomKeyAt(world.tx, world.ty);
  if(rk && pf.roomLit[rk]) return 430;
  if((pf.lightUntil||0) > (P.steps||0)) return 300;
  if(P.partners && P.partners.torch) return 250;
  return 190;
}
/* 世界覆蓋層：標記點 ✦、已揭示隱藏寶箱、投石問路/追蹤的標示 */
function drawPathOverlay(ts, camX, camY){
  const pf = P.flags.path; if(!pf) return;
  const scouting = (pf.scoutUntil||0) > (P.steps||0);
  ctx.save(); ctx.font='bold 12px sans-serif'; ctx.textAlign='center';
  const spark = (x, y, ch, col)=>{
    const sx = x*TILE-camX+16, sy = y*TILE-camY-4 + Math.sin(ts/300+x*1.3+y)*2;
    if(sx<-20||sy<-20||sx>500||sy>452) return;
    ctx.fillStyle='rgba(0,0,0,.55)'; ctx.fillText(ch, sx+1, sy+1);
    ctx.fillStyle=col; ctx.fillText(ch, sx, sy);
  };
  for(const p of pathPointsFor(P.map)){
    const d = Math.abs(p.x-world.tx)+Math.abs(p.y-world.ty);
    if(d<=6 || scouting) spark(p.x, p.y, '✦', '#ffd75e');
  }
  for(const c of chestList()){
    if(c.map!==P.map || pf.chestOpen[c.id]) continue;
    if(c.hidden){
      if(pf.chestSeen[c.id]){ const sx=c.x*TILE-camX, sy=c.y*TILE-camY; if(sx>-32&&sy>-32&&sx<480&&sy<432) drawChestG(ctx, sx, sy, false); }
      else if(scouting) spark(c.x, c.y, '▼', '#ffd75e');
    } else if(scouting) spark(c.x, c.y, '▼', '#ffd75e');
  }
  if(pf.track){ if(P.map==='field') spark(23, 1, '▼', '#ff9d8a'); else spark(23, 3, '▼', '#ff9d8a'); }
  ctx.restore();
}

/* ---------- 互動入口（pressA） ---------- */
function nearestMonster(range){
  if(monstersMap!==P.map) return null;
  let best = null, bd = 1e9;
  for(const o of monsters){ const d = Math.abs(o.tx-world.tx)+Math.abs(o.ty-world.ty); if(d<=range && d<bd){ bd = d; best = o; } }
  return best;
}
function pathInteract(){
  if(battle.active || !P) return false;
  const ch = adjacentChest(); if(ch){ openChest(ch); return true; }
  const range = (P.party.includes('sniper') && PF().snipe) ? 3 : 1;
  const mon = nearestMonster(range);
  if(mon){ openPathMenu('monster', {mon}); return true; }
  const pt = currentPoint();
  if(pt){ openPathMenu('point', {point:pt}); return true; }
  return false;
}

/* ---------- 可用性判定 ---------- */
function pathAvail(id, kind, ctx){
  const pf = PF(), A = PATH_ACTIONS[id];
  const ok = {ok:true}, no = r=>({ok:false, reason:r});
  if(!A) return no('無路徑動作');
  if(A.type==='passive') return no('被動：自動生效');
  if(kind==='point' && A.kinds && !(ctx.point && A.kinds.includes(ctx.point.kind))) return no('此地點用不上');
  if(kind==='monster' && ctx.mon){
    const d = Math.abs(ctx.mon.tx-world.tx)+Math.abs(ctx.mon.ty-world.ty);
    if(id!=='sniper' && d>1) return no('要貼近目標');
    if(id==='sniper' && d>3) return no('距離太遠');
  }
  const npcAllUsed = ()=> TOWN_NPCS.every(n=>pf.used['npc:'+id+':'+n.id]);
  switch(id){
    case 'arsonist': if(ctx.point && ctx.point.kind==='camp' && pf.litCamp[ctx.point.key]) return no('這座營地已生火'); return ok;
    case 'ashen': return pf.zoneChest[P.map] ? no('本區已感應過') : ok;
    case 'bartender': if(P.gold<15) return no('金幣不夠（15G）'); return npcAllUsed() ? no('全鎮都請過了') : ok;
    case 'berserker': if(ctx.mon && DUNGEON_POOL.includes(ctx.mon.id)) return no('菁英不吃威嚇'); if(ctx.mon && (ELV[ctx.mon.id]||9) >= P.lv) return no('牠等級不比你低'); return ok;
    case 'bodyguard': if(pf.guard) return no('已雇了護衛（下場戰鬥生效）'); return P.gold<60 ? no('金幣不夠（60G）') : ok;
    case 'bomb': return pf.used.pondReach ? no('池裡的寶物已取走') : ok;
    case 'boss': return npcAllUsed() ? no('全鎮都問過了') : ok;
    case 'chef': if(!ctx.point) return ok; if(pf.visitUsed['chef@'+ctx.point.key]) return no('這座營地剛煮過'); return (P.inv.meat>0 || P.inv.herb>0) ? ok : no('缺素材（肉/藥草）');
    case 'chemist': return (P.inv.potionS>=2 || (P.inv.potionM>=1 && P.inv.ether>=1)) ? ok : no('缺藥水材料');
    case 'climber': return pf.used.cliff1 ? no('高處寶箱已取走') : ok;
    case 'courier': return pf.quests.filter(q=>q.type==='deliver').length>=3 ? no('委託已滿（3 件）') : ok;
    case 'detective': if(kind==='town') return npcAllUsed() ? no('全鎮都調查過了') : ok;
      return (ctx.point && pf.used['det@'+ctx.point.key]) ? no('這裡已調查過') : ok;
    case 'exorcist': return pf.used['exo:'+P.map] ? no('本區已安魂過') : ok;
    case 'fatty': return P.inv.relic>0 ? ok : no('沒有收藏品可鑑定');
    case 'fatty2': return cdLeft('fatty2')>0 ? no('冷卻中（'+cdLeft('fatty2')+' 步）') : ok;
    case 'gambler': if(P.gold<30) return no('賭金不夠（30G）'); return npcAllUsed() ? no('全鎮都賭過了') : ok;
    case 'gourmet': if(pf.visitUsed.dish) return no('這次回鎮已品鑑過'); return P.gold<70 ? no('金幣不夠（70G）') : ok;
    case 'hacker': return (ctx.point && pf.used['term:'+ctx.point.key]) ? no('這台終端已處理過') : ok;
    case 'herbalist': return (ctx.point && pf.visitUsed[ctx.point.key]) ? no('這叢剛採過') : ok;
    case 'janitor': return (ctx.point && pf.used['rub:'+ctx.point.key]) ? no('這堆已清理過') : ok;
    case 'leader': return pf.rally ? no('已號召鎮民（下場戰鬥生效）') : ok;
    case 'medic': return npcAllUsed() ? no('全鎮都診療過了') : ok;
    case 'merc': return pf.quests.some(q=>q.type==='hunt') ? no('已有討伐委託進行中') : ok;
    case 'miner': return (ctx.point && pf.visitUsed['mine:'+ctx.point.key]) ? no('這處剛挖過') : ok;
    case 'paramedic': return pf.medkit ? ok : no('急救包已用（打一場仗後重置）');
    case 'qing': if(P.map!=='dungeon') return no('只在地城有效'); { const rk = roomKeyAt(world.tx, world.ty); return (rk && pf.roomLit[rk]) ? no('這間房已照亮') : ok; }
    case 'scavenger': return (ctx.point && pf.visitUsed['scav:'+ctx.point.key]) ? no('這堆剛翻過') : ok;
    case 'sentinel': return pf.used['sent:'+P.map] ? no('本區已瞭望過') : ok;
    case 'shade': return cdLeft('shade')>0 ? no('冷卻中（'+cdLeft('shade')+' 步）') : ok;
    case 'sniper': return pf.snipe ? ok : no('剛狙擊過（打一場仗後重置）');
    case 'survivor': if(P.map!=='field') return no('地城不能紮營'); if(P.inv.tent<=0) return no('需要營具（商店有賣）'); return cdLeft('survivor')>0 ? no('冷卻中（'+cdLeft('survivor')+' 步）') : ok;
    case 'tamer': return (ctx.mon && !BEAST_SET.has(ctx.mon.id)) ? no('只能馴服野獸系') : ok;
    case 'tycoon': if(pf.visitUsed.tycoonBuy) return no('這次回鎮已收購過'); return P.gold<120 ? no('金幣不夠（收購價最少 120G）') : ok;
    case 'vampire': return (P.map==='dungeon' || world.ty<=2) ? ok : no('需要在暗處（地城/北側林蔭）');
    case 'witch': return cdLeft('witch')>0 ? no('冷卻中（'+cdLeft('witch')+' 步）') : ok;
    case 'mediocre': return pf.visitUsed.work ? no('這次回鎮已打工過') : ok;
    default: return ok;
  }
}

/* ---------- 選單 UI（沿用編隊面板 pmrow：按鈕熱區 44px、.btn 按壓反饋、金框深色基調） ---------- */
let pathCtx = null;
function questSummary(){
  const pf = PF(); if(!pf.quests || !pf.quests.length) return '';
  return pf.quests.map(q=> q.type==='deliver'
    ? '📮 委託：送信到「'+DELIVER_SPOTS[q.to].label+'」（'+q.gold+' G）'
    : '📜 討伐委託：擊破怪 '+Math.min(P.kills||0, q.target)+'/'+q.target+'（'+q.gold+' G）').join('\n');
}
function openPathMenu(kind, ctx){
  ctx = ctx || {}; ctx.kind = kind; pathCtx = ctx;
  const titles = {town:'🧭 小鎮・路徑動作', anywhere:'🧭 路徑動作',
    point:'🧭 '+(ctx.point ? ctx.point.label : '標記點')+'・路徑動作',
    monster:'🧭 野外怪・路徑動作'};
  let sub = '';
  if(kind==='town') sub = questSummary();
  if(kind==='monster' && ctx.mon) sub = '目標：' + (ENEMIES[ctx.mon.id].pre||'') + NAME[ctx.mon.id] + '（距離 ' + (Math.abs(ctx.mon.tx-world.tx)+Math.abs(ctx.mon.ty-world.ty)) + ' 格）';
  if(kind==='point' && ctx.point) sub = '地點：' + ctx.point.label + '——選一位在隊成員出手。';
  if(kind==='anywhere') sub = '選一位在隊成員的隨身路徑動作。';
  const rows = [];
  P.party.forEach(id=>{
    const a = PATH_ACTIONS[id]; if(!a) return;
    if(a.type==='passive'){
      if(kind==='anywhere') rows.push('<div class="pmrow"><img src="'+AVA+id+'.webp" alt=""><div class="inf"><div class="nm">'+NAME[id]+'・'+a.icon+' '+a.name+'（被動）</div><div class="st">'+a.desc+'</div></div></div>');
      return;
    }
    if(!a.ctx.includes(kind)) return;
    if(kind==='point' && a.kinds && !(ctx.point && a.kinds.includes(ctx.point.kind))) return;
    const av = pathAvail(id, kind, ctx);
    let st = a.desc + '｜' + a.limit;
    if(!av.ok) st += '<br>⚠️ ' + av.reason;
    if((id==='runner' && PF().dash) || (id==='hunter' && PF().track)) st += '<br>▶ 目前開啟中';
    rows.push('<div class="pmrow"><img src="'+AVA+id+'.webp" alt="">'+
      '<div class="inf"><div class="nm">'+NAME[id]+'・'+a.icon+' '+a.name+'</div><div class="st">'+st+'</div></div>'+
      '<button class="btn small" data-path="'+id+'"'+(av.ok?'':' disabled')+'>使用</button></div>');
  });
  let extra = '';
  if(kind==='town' && !P.party.includes('courier')){
    const actD = PF().quests.filter(q=>q.type==='deliver').length;
    extra = '<div class="pmrow"><div class="inf"><div class="nm">📮 驛站普通委託</div><div class="st">接一封送信委託（同時最多 1 件，報酬 40 G；郵差在隊可接 3 件）</div></div>'+
      '<button class="btn small" data-svc="deliver"'+(actD>=1?' disabled':'')+'>接單</button></div>';
  }
  openPanel('<h3>'+titles[kind]+'</h3>' + (sub ? '<div class="msg">'+sub+'</div>' : '') +
    (rows.join('') || '<div class="msg">目前沒有可用的路徑動作。</div>') + extra +
    '<div class="rowbtns"><button class="btn small ghost" data-pback="1">'+(kind==='town' ? '回小鎮' : '關閉')+'</button></div>');
  $('#panel').querySelectorAll('[data-path]').forEach(b=>{ b.onclick = ()=>doPathMenu(b.dataset.path, kind, ctx); });
  const svc = $('#panel [data-svc="deliver"]');
  if(svc) svc.onclick = ()=>{
    const dests = ['pond','gate','treasure'].filter(t=>!PF().quests.some(q=>q.type==='deliver' && q.to===t));
    const to = dests[0] || 'pond';
    PF().quests.push({type:'deliver', to, gold:40}); saveGame();
    pathShow('📮 驛站委託', '接下送信委託：把信送到「'+DELIVER_SPOTS[to].label+'」附近，報酬 40 G。');
  };
  const back = $('#panel [data-pback]');
  if(back) back.onclick = ()=>{ closePanel(); if(kind==='town') openTown(); };
}
function pathShow(title, msg){
  const ctx = pathCtx;
  const canBack = ctx && (ctx.kind!=='monster' || (ctx.mon && monsters.includes(ctx.mon)));
  const btns = [];
  if(canBack) btns.push({label:'↩ 再選一次', fn:()=>openPathMenu(ctx.kind, ctx)});
  btns.push({label:'好', fn:()=>{}});
  panelMsg(title, msg, btns);
}
function pathChoice(id, options){
  const a = PATH_ACTIONS[id];
  panelMsg(a.icon+' '+NAME[id]+'・'+a.name, a.desc + '\n（' + a.limit + '）',
    options.map(o=>({label:o.label, fn:()=>{ const r = doPathAction(id, o.sub); if(r) pathShow(r.title, r.msg); }})),
    {avatar:id});
}
function openNpcPicker(id){
  const a = PATH_ACTIONS[id], pf = PF();
  const rows = TOWN_NPCS.map(n=>{
    const used = !!pf.used['npc:'+id+':'+n.id];
    return '<div class="pmrow"><img src="'+AVA+n.avatar+'.webp" alt=""><div class="inf"><div class="nm">'+n.name+'</div><div class="st">'+n.line+(used?'（已互動過）':'')+'</div></div>'+
      '<button class="btn small" data-npc="'+n.id+'"'+(used?' disabled':'')+'>'+a.name+'</button></div>';
  }).join('');
  openPanel('<h3>'+a.icon+' '+NAME[id]+'・'+a.name+'</h3><div class="msg">'+a.desc+'（'+a.limit+'）——選一位對象：</div>'+rows+
    '<div class="rowbtns"><button class="btn small ghost" data-pback="1">↩ 回路徑選單</button></div>');
  $('#panel').querySelectorAll('[data-npc]').forEach(b=>{ b.onclick = ()=>{
    pathCtx.npc = TOWN_NPCS.find(n=>n.id===b.dataset.npc);
    const r = doPathAction(id, null); if(r) pathShow(r.title, r.msg);
  }; });
  $('#panel [data-pback]').onclick = ()=>openPathMenu('town');
}
function openTruckerMenu(){
  const pf = PF();
  const dests = [
    {to:'pond', label:'🌊 池塘邊', cost:20}, {to:'gate', label:'🕳️ 地城口', cost:40}, {to:'treasure', label:'💰 地城寶物房', cost:80}
  ];
  const rows = dests.map(d=>{
    const okv = !!pf.visited[d.to];
    return '<div class="pmrow"><div class="inf"><div class="nm">'+d.label+'</div><div class="st">車資 '+d.cost+' G'+(okv?'':'（尚未造訪過，不能直達）')+'</div></div>'+
      '<button class="btn small" data-dest="'+d.to+'" data-cost="'+d.cost+'"'+((!okv || P.gold<d.cost)?' disabled':'')+'>出發</button></div>';
  }).join('');
  openPanel('<h3>🚚 貨車司機・長途載運</h3><div class="msg">付費直達「已造訪過的地點」。金幣：'+P.gold+' G</div>'+rows+
    '<div class="rowbtns"><button class="btn small ghost" data-pback="1">↩ 回路徑選單</button></div>');
  $('#panel').querySelectorAll('[data-dest]').forEach(b=>{ b.onclick = ()=>pathTravel(b.dataset.dest, +b.dataset.cost); });
  $('#panel [data-pback]').onclick = ()=>openPathMenu('town');
}
function pathTravel(to, cost){
  P.gold -= cost;
  if(to==='pond'){ P.map='field'; world.tx=6; world.ty=4; }
  else if(to==='gate'){ P.map='field'; world.tx=23; world.ty=3; }
  else { P.map='dungeon'; world.tx=19; world.ty=13; }
  P.x = world.tx; P.y = world.ty; world.px = world.tx*TILE; world.py = world.ty*TILE;
  world.moving = false; world.camX = null; monstersMap = '';
  saveGame(); updateHUD();
  panelMsg('🚚 長途載運', '貨車司機一腳油門——抵達目的地！（車資 '+cost+' G）', [{label:'好', fn:()=>{}}], {avatar:'trucker'});
}
function doPathMenu(id, kind, ctx){
  if(kind==='town' && PATH_ACTIONS[id].npc){ openNpcPicker(id); return; }
  if(id==='diver'){ pathChoice(id, [{label:'💧 撈水底寶物', sub:'treasure'}, {label:'🏊 潛水過池塘', sub:'swim'}]); return; }
  if(id==='exorcist'){ pathChoice(id, [{label:'🕯️ 超渡亡靈（清附近怪）', sub:'calm'}, {label:'🌟 祝福：下場戰鬥先制', sub:'bless'}]); return; }
  if(id==='veteran'){ pathChoice(id, [{label:'🗣️ 指導問情報', sub:'info'}, {label:'🎖️ 佈陣：下場首回合 +20%', sub:'form'}]); return; }
  if(id==='witch'){ pathChoice(id, [{label:'🔮 占卜弱點（下場全揭示）', sub:'divine'}, {label:'🎁 先看一處寶箱的內容', sub:'peek'}]); return; }
  if(id==='trucker'){ openTruckerMenu(); return; }
  const r = doPathAction(id, null);
  if(r) pathShow(r.title, r.msg);
}

/* ---------- 效果實作（回傳 {title,msg} 顯示；回傳 null 表示已自行開戰/開面板） ---------- */
function isBehind(mon){
  const f = {down:[0,1], up:[0,-1], left:[-1,0], right:[1,0]}[mon.dir] || [0,1];
  return (world.tx-mon.tx)*f[0] + (world.ty-mon.ty)*f[1] < 0;
}
function doPathAction(id, sub){
  const pf = PF(), ctx = pathCtx || {}, nm = NAME[id];
  const M = (title, msg)=>({title, msg});
  switch(id){
  case 'arsonist': {
    const p = ctx.point;
    if(p.kind==='vine'){ MAPS.field.t[p.y][p.x]='.'; delete mapCvCache.field; saveGame();
      return M('🔥 點火', nm+' 把藤蔓燒出一道缺口——通往林中寶箱的路開了！'); }
    if(p.kind==='torch'){ pf.lightUntil = (P.steps||0)+120; saveGame();
      return M('🔥 點火', nm+' 點亮火把，地城的光暈擴大了（120 步）。'); }
    pf.litCamp[p.key] = true; saveGame();
    return M('🔥 點火', nm+' 在營地生起火堆。廚師在生火的營地野炊，回復效果更好。');
  }
  case 'ashen': {
    pf.zoneChest[P.map] = true;
    const hid = chestList().find(c=>c.map===P.map && c.hidden);
    if(hid && !pf.chestOpen[hid.id]){ pf.chestSeen[hid.id] = true; saveGame();
      return M('🌫️ 餘燼感知', nm+' 閉眼感應餘燼的流向——本區一處隱藏寶箱的位置標出來了（走近按 A 開啟）。'); }
    saveGame();
    return M('🌫️ 餘燼感知', nm+' 感應了一圈——本區的隱藏寶箱已經不在了。');
  }
  case 'assassin': {
    const mon = ctx.mon, d = ENEMIES[mon.id];
    if(!isBehind(mon)){ graceUntil = performance.now()+1500;
      return M('🗡️ 暗殺', '角度不對——要繞到牠面朝的反方向（背後）再下手。先退開一點，別驚動牠。'); }
    removeMonster(mon);
    if(d.hp<=36){ P.gold += d.gold; awardExpToParty(d.exp); saveGame(); updateHUD();
      return M('🗡️ 暗殺', nm+' 從背後一擊斃命！'+(d.pre||'')+NAME[mon.id]+' 倒下了。（全隊經驗 '+d.exp+'、金幣 '+d.gold+' G）'); }
    pathStartBattle([mon.id], {shieldCut:1});
    return null;
  }
  case 'bartender': {
    const npc = ctx.npc; P.gold -= 15; pf.used['npc:bartender:'+npc.id] = true;
    const got = revealZoneWeak(1); saveGame(); updateHUD();
    return M('🍸 請喝一杯', npc.name+' 喝下'+nm+' 的特調，壓低聲音：\n'+(got.length
      ? '「原野的怪怕這個——弱點『'+got.map(a=>ATTRS[a]).join('、')+'』，之後在原野開戰會直接顯示。」'
      : '「最近的怪都被你們摸透啦，沒新情報。」'));
  }
  case 'berserker': {
    const mon = ctx.mon;
    if((ELV[mon.id]||9) < P.lv){ removeMonster(mon); saveGame();
      return M('💢 威嚇', nm+' 一聲怒吼——'+NAME[mon.id]+' 嚇得逃跑消失了。（不給經驗）'); }
    graceUntil = performance.now()+1500;
    return M('💢 威嚇', NAME[mon.id]+' 瞪了回來，沒被嚇跑。（沒有開戰）');
  }
  case 'bodyguard': {
    P.gold -= 60; pf.guard = true; saveGame(); updateHUD();
    return M('🛡️ 付費護衛', nm+' 雇了一位鎮民護衛：下一場戰鬥（Boss 戰除外）開場會替你們打出一擊。');
  }
  case 'bomb': {
    pf.used.pondReach = true; P.inv.potionM++; P.gold += 30; saveGame(); updateHUD();
    return M('🖐️ 伸長手臂', nm+' 的手臂伸長——從池塘中央撈起沉底的寶物：大藥草×1＋30 G！');
  }
  case 'boss': {
    const npc = ctx.npc; pf.used['npc:boss:'+npc.id] = true; pf.shopTax = true;
    const got = revealZoneWeak(1);
    let tail;
    if(got.length) tail = '還套出情報：原野敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」已揭示。';
    else { const hid = chestList().find(c=>c.map==='field' && c.hidden);
      if(hid && !pf.chestOpen[hid.id]){ pf.chestSeen[hid.id] = true; tail = '還逼問出一個藏寶地點：原野的隱藏寶箱已標出。'; }
      else tail = '情報都問完了，只剩場面話。'; }
    saveGame();
    return M('😎 施壓問話', nm+' 往 '+npc.name+' 面前一坐，對方什麼都招了。\n'+tail+'\n⚠️ 但小鎮被嚇到：商店物價 +20%——幫小鎮打一場勝仗後才會消氣。');
  }
  case 'chef': {
    const p = ctx.point; pf.visitUsed['chef@'+p.key] = true;
    const mat = P.inv.meat>0 ? 'meat' : 'herb'; P.inv[mat]--;
    const lit = !!pf.litCamp[p.key], pct = lit ? 30 : 20;
    const n = healPartyPct(pct, pct); saveGame(); updateHUD();
    return M('🍳 野炊', nm+' 在營地開伙（用了 1 份'+(mat==='meat'?'肉':'藥草')+(lit?'，火候正好':'')+'）——全隊 '+n+' 人回復 HP/SP '+pct+'%。');
  }
  case 'chemist': {
    if(P.inv.potionS>=2){ P.inv.potionS -= 2; P.inv.potionM++; saveGame(); updateHUD();
      return M('⚗️ 調合', '兩瓶小藥草在瓶裡冒泡——合成大藥草×1！'); }
    P.inv.potionM--; P.inv.ether--; P.inv.potionL++; saveGame(); updateHUD();
    return M('⚗️ 調合', '大藥草＋以太藥水劇烈反應——調出強效藥×1！');
  }
  case 'climber': {
    pf.used.cliff1 = true; P.gold += 100; P.inv.potionM++; saveGame(); updateHUD();
    return M('🧗 攀登', nm+' 爬上崖壁高台——上面藏著前人留下的補給：100 G＋大藥草×1！');
  }
  case 'courier': {
    const act = pf.quests.filter(q=>q.type==='deliver');
    const dests = ['pond','gate','treasure'].filter(t=>!act.some(q=>q.to===t));
    if(!dests.length) return M('📮 驛站網絡', '三個方向的信都接滿了，先送掉再來。');
    const to = dests[0];
    pf.quests.push({type:'deliver', to, gold:60}); saveGame();
    return M('📮 驛站網絡', nm+' 在驛站接下送信委託：把信送到「'+DELIVER_SPOTS[to].label+'」附近（報酬 60 G，郵差網絡價）。目前委託 '+(act.length+1)+'/3 件。');
  }
  case 'detective': {
    let key, who;
    if(ctx.kind==='town'){ key = 'npc:detective:'+ctx.npc.id; who = ctx.npc.name; }
    else { key = 'det@'+ctx.point.key; who = ctx.point.label; }
    pf.used[key] = true;
    const got = revealZoneWeak(1); saveGame();
    return M('🔍 調查', nm+' 仔細調查了 '+who+'。\n'+(got.length
      ? '找到關鍵線索——本區敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」已揭示（之後在本區開戰會直接顯示）。'
      : '線索都串完了，這裡沒有新發現。'));
  }
  case 'diver': {
    if(sub==='treasure'){
      if(pf.used.pondDive) return M('🤿 潛水', '池底剛撈過，沒剩什麼了。');
      pf.used.pondDive = true; P.inv.ether++; P.gold += 20; saveGame(); updateHUD();
      return M('🤿 潛水', nm+' 潛到池底——摸到以太藥水×1 和沉底的 20 G！');
    }
    let tx = world.tx, ty = world.ty;
    if(world.tx<=1){ tx = 6; ty = clamp(world.ty, 3, 6); }
    else if(world.tx>=6){ tx = 1; ty = clamp(world.ty, 3, 6); }
    else if(world.ty<=2){ ty = 7; tx = clamp(world.tx, 2, 5); }
    else if(world.ty>=7){ ty = 2; tx = clamp(world.tx, 2, 5); }
    else return M('🤿 潛水', '這個位置游不過去。（要站在池塘四邊的岸邊）');
    world.tx = tx; world.ty = ty; P.x = tx; P.y = ty;
    world.px = tx*TILE; world.py = ty*TILE; world.moving = false; world.camX = null; monstersMap = '';
    saveGame();
    return M('🤿 潛水', nm+' 深吸一口氣，潛水穿過池塘到了對岸！');
  }
  case 'exorcist': {
    pf.used['exo:'+P.map] = true;
    if(sub==='bless'){ pf.firstStrike = true; saveGame();
      return M('🌟 安魂・祝福', nm+' 為全隊祈福：下一場戰鬥我方先制（敵方第一個回合無法行動）。'); }
    let n = 0;
    for(let i=monsters.length-1;i>=0;i--){ const o = monsters[i];
      if(Math.abs(o.tx-world.tx)+Math.abs(o.ty-world.ty)<=5){ monsters.splice(i,1); if(++n>=3) break; } }
    saveGame();
    return M('🕯️ 安魂', nm+' 搖鈴誦念——附近 '+n+' 隻徘徊的怪被超渡，安靜地散去了。');
  }
  case 'fatty': {
    const n = P.inv.relic; P.inv.relic = 0; P.gold += 200*n; saveGame(); updateHUD();
    return M('🔎 收藏鑑定', nm+' 拿起放大鏡端詳——收藏品 '+n+' 件全是真貨，以鑑定價 200 G／件出手，共 '+(200*n)+' G！');
  }
  case 'fatty2': {
    setCd('fatty2', 60); pf.scoutUntil = (P.steps||0)+60; saveGame();
    return M('🪨 投石問路', nm+' 丟出石子探路——60 步內，地圖上會標出附近的標記點與寶箱。');
  }
  case 'gambler': {
    const npc = ctx.npc; P.gold -= 30; pf.used['npc:gambler:'+npc.id] = true;
    const mine = irnd(1,6), his = irnd(1,6);
    if(mine>his){ const got = revealZoneWeak(1); P.gold += 30; saveGame(); updateHUD();
      return M('🎲 賭一把', '骰子：你 '+mine+'、'+npc.name+' '+his+'——贏了！賭金退還'+(got.length?'，還贏到情報：原野敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」已揭示。':'，對方苦笑著分享了近況（情報已問完）。')); }
    if(mine===his){ P.gold += 15; saveGame(); updateHUD();
      return M('🎲 賭一把', '骰子：你 '+mine+'、'+npc.name+' '+his+'——平手，退一半賭金。'); }
    saveGame(); updateHUD();
    return M('🎲 賭一把', '骰子：你 '+mine+'、'+npc.name+' '+his+'——輸了，30 G 歸對方。'+nm+' 摸摸鼻子：下一把一定贏。');
  }
  case 'geneFreak': {
    const mon = ctx.mon, elite = DUNGEON_POOL.includes(mon.id);
    mon.calmUntil = performance.now() + (elite ? 15000 : 30000);
    graceUntil = performance.now()+800;
    return M('🧬 同化氣息', nm+' 散出同類的氣息——'+NAME[mon.id]+' 把你們當成同伴，暫時不會靠近、也不會開戰（'+(elite?'15':'30')+' 秒）。');
  }
  case 'gourmet': {
    P.gold -= 70; pf.visitUsed.dish = true; healPartyPct(60, 30); saveGame(); updateHUD();
    return M('👅 品鑑', nm+' 在旅店吃出隱藏菜單——「影菇燉湯」！全隊回復 HP 60%、SP 30%。（70 G）');
  }
  case 'hacker': {
    const p = ctx.point; pf.used['term:'+p.key] = true;
    if(Math.random()<0.10){ spawnMonster(2); spawnMonster(2); saveGame();
      return M('💻 入侵', '⚠️ 警報被觸發了！附近刷出一群怪——快離開或迎戰！'); }
    if(MAPS.dungeon.t[9][21]==='G'){
      MAPS.dungeon.t[9][21]='.'; MAPS.dungeon.t[10][21]='.'; delete mapCvCache.dungeon; saveGame();
      return M('💻 入侵', nm+' 駭入機關系統——魔王廳南側的機關門開了！從王座廳可以直通寶物房。'); }
    pf.lightUntil = (P.steps||0)+150;
    const got = revealZoneWeak(1); saveGame();
    return M('💻 入侵', nm+' 接上遺跡終端，調出地城的電力與監控——照明擴大 150 步'+(got.length?'，並解析出敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」。':'。'));
  }
  case 'herbalist': {
    const p = ctx.point; pf.visitUsed[p.key] = true; const n = irnd(1,2); P.inv.herb += n; saveGame(); updateHUD();
    return M('🌿 採集', nm+' 在花圃採到藥草×'+n+'。（廚師野炊用得上）');
  }
  case 'hunter': {
    pf.track = !pf.track; saveGame();
    return M('🏹 追蹤', pf.track ? nm+' 開始追蹤：地圖上標出目標方向，野外怪的靠近率減半。' : nm+' 停止追蹤。');
  }
  case 'janitor': {
    const p = ctx.point; pf.used['rub:'+p.key] = true; let gain;
    if(p.key==='rub3'){ P.inv.potionL++; gain = '強效藥×1'; }
    else if(p.key==='rub2'){ P.gold += 50; gain = '50 G'; }
    else { P.inv.potionS++; gain = '小藥草×1'; }
    saveGame(); updateHUD();
    return M('🧹 打掃', nm+' 把瓦礫堆清乾淨——底下埋著 '+gain+'！');
  }
  case 'leader': {
    pf.rally = true; saveGame();
    return M('📣 號召', nm+' 在小鎮廣場喊話——鎮民自願助威：下一場戰鬥全隊傷害 +15%。');
  }
  case 'medic': {
    const npc = ctx.npc; pf.used['npc:medic:'+npc.id] = true;
    if(npc.id==='sick'){ P.gold += 80; const got = revealZoneWeak(1); saveGame(); updateHUD();
      return M('🩺 診療', nm+' 替生病的旅人診療——他的影子慢慢回正了。謝禮 80 G'+(got.length?'，還問出情報：原野敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」已揭示。':'。')); }
    const g = irnd(20,45); P.gold += g; saveGame(); updateHUD();
    return M('🩺 診療', nm+' 替 '+npc.name+' 看了診，收了診金 '+g+' G。');
  }
  case 'merc': {
    pf.quests.push({type:'hunt', target:(P.kills||0)+3, gold:90}); saveGame();
    return M('⚔️ 討伐委託', nm+' 接下專屬討伐委託：再擊破 3 隻怪，報酬 90 G（傭兵價 +50%）。');
  }
  case 'miner': {
    const p = ctx.point; pf.visitUsed['mine:'+p.key] = true; const n = irnd(1,2); P.inv.ore += n;
    if(P.map==='dungeon' && Math.random()<0.12 && roomKeyAt(world.tx, world.ty)!=='treasure'){
      world.tx = 19; world.ty = 13; P.x = 19; P.y = 13;
      world.px = 19*TILE; world.py = 13*TILE; world.moving = false; world.camX = null; monstersMap = '';
      saveGame(); updateHUD();
      return M('⛏️ 挖掘', nm+' 敲著敲著——礦壁後面是空的！暗道直通寶物房（還挖到礦石×'+n+'）。'); }
    saveGame(); updateHUD();
    return M('⛏️ 挖掘', nm+' 在礦點挖到礦石×'+n+'。');
  }
  case 'paramedic': {
    let target = null, ratio = 1;
    P.party.forEach(cid=>{ const m = P.members[cid]; if(!m) return;
      const hp = cid===P.leader ? P.hp : m.hp, mx = maxHpFor(cid, m.lv);
      if(hp>0 && hp<mx && hp/mx<ratio){ ratio = hp/mx; target = cid; } });
    if(!target) return M('🚑 現場急救', '全隊都好好的，急救包先收著。');
    const mx = maxHpFor(target, P.members[target].lv), amt = Math.round(mx*0.5);
    if(target===P.leader) P.hp = Math.min(mx, P.hp+amt); else P.members[target].hp = Math.min(mx, P.members[target].hp+amt);
    pf.medkit = false; saveGame(); updateHUD();
    return M('🚑 現場急救', nm+' 衝上前替 '+NAME[target]+' 急救，回復 '+amt+' HP。（下一場戰鬥結束後可再用）');
  }
  case 'qing': {
    const rk = roomKeyAt(world.tx, world.ty); pf.roomLit[rk] = true;
    const got = revealZoneWeak(1); saveGame();
    return M('☀️ 晴空照耀', nm+' 張開雙手——光瀑灌滿整個房間，黑暗退散！'+(got.length ? '光裡現形：本區敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」已揭示。' : ''));
  }
  case 'runner': {
    pf.dash = !pf.dash; saveGame();
    return M('🏃 疾跑', pf.dash ? nm+' 熱身完畢——原野移動速度 ×1.5（地城地面濕滑，無效）。' : nm+' 放慢腳步了。');
  }
  case 'scavenger': {
    const p = ctx.point; pf.visitUsed['scav:'+p.key] = true; const r = Math.random(); let gain;
    if(r<0.4){ const g = irnd(10,40); P.gold += g; gain = g+' G'; }
    else if(r<0.65){ P.inv.herb++; gain = '藥草×1'; }
    else if(r<0.9){ P.inv.ore++; gain = '礦石×1'; }
    else { P.inv.potionS++; gain = '小藥草×1'; }
    saveGame(); updateHUD();
    return M('🗑️ 翻找', nm+' 在殘骸堆裡翻了翻——找到 '+gain+'！');
  }
  case 'sentinel': {
    pf.used['sent:'+P.map] = true; let n = 0;
    chestList().filter(c=>c.map===P.map).forEach(c=>{ if(c.hidden) pf.chestSeen[c.id] = true; if(!pf.chestOpen[c.id]) n++; });
    saveGame();
    return M('🔭 瞭望', nm+' 登高瞭望——本區還沒開的寶箱有 '+n+' 處，隱藏寶箱也標出來了。');
  }
  case 'shade': {
    setCd('shade', 80); pf.shadowUntil = (P.steps||0)+40; saveGame();
    return M('🌑 影遁', nm+' 融進影子裡——40 步內，野外雜兵不會主動開戰（菁英仍會觸發）。');
  }
  case 'sniper': {
    const mon = ctx.mon; pf.snipe = false; removeMonster(mon);
    const elite = DUNGEON_POOL.includes(mon.id);
    pathStartBattle([mon.id], {hpCut: elite ? 0.10 : 0.25});
    return null;
  }
  case 'survivor': {
    setCd('survivor', 150); healPartyPct(15, 15); saveGame(); updateHUD();
    return M('⛺ 紮營', nm+' 搭起營地——全隊小回復 15%，進度已存檔。（冷卻 150 步）');
  }
  case 'tamer': {
    const mon = ctx.mon, elite = DUNGEON_POOL.includes(mon.id);
    if(Math.random() < (elite ? 0.35 : 0.6)){
      removeMonster(mon);
      if(Math.random()<0.5){ pf.ally = true; saveGame();
        return M('🐾 馴服', nm+' 吹了聲口哨——'+NAME[mon.id]+' 乖乖跟上了！下一場戰鬥會撲上來助陣。'); }
      P.gold += 15; saveGame(); updateHUD();
      return M('🐾 馴服', nm+' 安撫了 '+NAME[mon.id]+'，牠搖搖尾巴離開了（還叼來 15 G 當謝禮）。');
    }
    removeMonster(mon);
    pathStartBattle([mon.id], {});
    return null;
  }
  case 'tycoon': {
    const stock = ['potionM','ether','potionL'].filter(k=>P.gold >= Math.round(ITEMS[k].price*1.5));
    if(!stock.length) return M('💰 收購', '金幣連最便宜的收購價都付不起（要 '+Math.round(ITEMS.potionM.price*1.5)+' G）。');
    pf.visitUsed.tycoonBuy = true;
    const k = stock[irnd(0, stock.length-1)], cost = Math.round(ITEMS[k].price*1.5);
    P.gold -= cost; P.inv[k]++; saveGame(); updateHUD();
    return M('💰 收購', nm+' 直接向鎮民買下他手裡的 '+ITEMS[k].name+'×1（收購價 '+cost+' G，貴在方便）。');
  }
  case 'vampire': {
    const mon = ctx.mon; removeMonster(mon);
    pathStartBattle([mon.id], {hpCut:0.20, leaderHeal:20});
    return null;
  }
  case 'veteran': {
    if(sub==='form'){
      if(pf.formation) return M('🎖️ 戰術指導', '佈陣已經就緒，下一場戰鬥首回合就會生效。');
      pf.formation = true; saveGame();
      return M('🎖️ 戰術指導', nm+' 佈下陣型：下一場戰鬥首回合全隊傷害 +20%。'); }
    if(pf.visitUsed.vetInfo) return M('🎖️ 戰術指導', '老兵剛講完一輪，等下次回鎮再聽。');
    pf.visitUsed.vetInfo = true;
    const got = revealZoneWeak(1); saveGame();
    return M('🎖️ 戰術指導', nm+' 把戰場經驗傾囊相授——'+(got.length ? '原野敵人弱點「'+got.map(a=>ATTRS[a]).join('、')+'」已揭示。' : '情報都講完了。'));
  }
  case 'witch': {
    setCd('witch', 100);
    if(sub==='peek'){
      const c = chestList().find(c=>!pf.chestOpen[c.id] && (!c.hidden || pf.chestSeen[c.id]));
      if(!c) return M('🔮 占卜', '水晶球一片混濁——附近沒有未開的寶箱。');
      return M('🔮 占卜', '水晶球裡浮現寶箱的影子：'+(c.map==='field'?'原野':'地城')+' 有一處寶箱（'+(c.tier>=2?'看起來是好貨':'普通補給')+'），在地圖的'+(c.x<9?'西':(c.x>17?'東':'中'))+(c.y<8?'北側':(c.y>12?'南側':'側'))+'。');
    }
    pf.divine = true; saveGame();
    return M('🔮 占卜', nm+' 占卜了下一場硬仗——下一場戰鬥開始時，敵人的全部弱點會直接揭示！（冷卻 100 步）');
  }
  case 'mediocre': {
    pf.visitUsed.work = true; P.gold += 25; saveGame(); updateHUD();
    return M('🧑‍🍳 打工', nm+' 在鎮上店鋪打了一班工——工資 25 G。平平無奇，但很踏實。');
  }
  case 'boy': {
    const n = Object.keys(pf.codex).length;
    let extra = '';
    if(!pf.used.boyGift){ pf.used.boyGift = true; P.inv.potionS++; extra = '（好奇心讓他在路邊撿到小藥草×1！）'; }
    saveGame(); updateHUD();
    return M('🧒 好奇心', '圖鑑登錄：已與 '+(n+1)+'/46 位旅人相遇。'+extra+'\n（與新成員初見時自動登錄；完成度將影響終章演出——第 3/4 期）');
  }
  }
  return M('🧭 路徑動作', nm+' 出手了，但什麼事也沒發生。（未實作的情境）');
}

/* ---------- 戰鬥連動（第 1 期遺留 #8：路徑連動揭示弱點） ---------- */
function applyPathPreBattle(opts){
  opts = opts || {};
  const pf = P.flags.path;
  battle.pathFx = {rally:false, formation:false, firstStrike:false, guard:false, ally:false};
  if(!pf) return;
  const zone = battle.zone;
  battle.enemies.forEach(e=>{
    (pf.reveal[zone]||[]).forEach(a=>{ if(e.weak.includes(a)) e.revealed.add(a); });   // 區域情報：開戰即揭示
    if(pf.divine) e.weak.forEach(a=>e.revealed.add(a));                                 // 女巫占卜：全揭示
  });
  if(opts.shieldCut) battle.enemies.forEach(e=>{   // 刺客暗殺：全體盾 −1（扣到 0 直接破防）
    e.shield = Math.max(0, e.shield - opts.shieldCut);
    if(e.shield===0 && !e.dead){ e.broken = true; e.brokeRound = 0; }
  });
  if(opts.hpCut){ const e0 = battle.enemies[0];   // 狙擊/夜襲：第一隻（被接觸的那隻）削血
    if(e0) e0.hp = Math.max(1, Math.round(e0.maxhp * (1 - opts.hpCut))); }
  if(opts.leaderHeal){ const u = battle.units.find(x=>x.id===P.leader);
    if(u){ u.hp = Math.min(maxHpFor(u.id, u.lv), u.hp + opts.leaderHeal); syncUnit(u); } }
  battle.pathFx = { rally:!!pf.rally, formation:!!pf.formation, firstStrike:!!pf.firstStrike, guard:!!pf.guard, ally:!!pf.ally };
  pf.rally = pf.formation = pf.firstStrike = pf.divine = pf.guard = pf.ally = false;
  saveGame();
}
function pathOnVictory(){
  const pf = PF(); if(!pf) return '';
  let note = '';
  if(pf.shopTax){ pf.shopTax = false; note += '<br>🤝 幫小鎮打了勝仗，施壓的陰影散了——商店物價恢復正常。'; }
  if(P.party.includes('butcher')){   // 屠夫「解體」被動
    const n = battle.enemies.filter(e=>BEAST_SET.has(e.id)).length;
    if(n>0){ P.inv.meat = (P.inv.meat||0) + n; note += '<br>🍖 屠夫解體：取得肉×'+n+'。'; }
  }
  if(pf.quests && pf.quests.length){   // 雇傭兵討伐委託結算
    pf.quests.filter(q=>q.type==='hunt' && (P.kills||0) >= q.target).forEach(q=>{
      P.gold += q.gold; note += '<br>📜 討伐委託完成！報酬 '+q.gold+' G。';
    });
    pf.quests = pf.quests.filter(q=>!(q.type==='hunt' && (P.kills||0) >= q.target));
  }
  return note;
}
/* 區域事件（stepWorld 每步呼叫）：造訪紀錄（長途載運解鎖）＋送信委託送達判定 */
function pathCheckArea(){
  const pf = PF(); if(!pf) return;
  if(P.map==='field'){
    if(Math.abs(world.tx-4)+Math.abs(world.ty-4)<=3) pf.visited.pond = true;
    if(Math.abs(world.tx-23)+Math.abs(world.ty-2)<=1) pf.visited.gate = true;
  } else if(roomKeyAt(world.tx, world.ty)==='treasure') pf.visited.treasure = true;
  (pf.quests||[]).slice().forEach(q=>{
    if(q.type!=='deliver') return;
    const s = DELIVER_SPOTS[q.to]; if(!s || s.map!==P.map) return;
    if(Math.abs(world.tx-s.x)+Math.abs(world.ty-s.y)<=1){
      pf.quests = pf.quests.filter(x=>x!==q);
      P.gold += q.gold; saveGame(); updateHUD();
      setTimeout(()=>panelMsg('📮 驛站委託', '信送到了「'+s.label+'」！委託報酬 '+q.gold+' G 入袋。', [{label:'好', fn:()=>{}}]), 120);
    }
  });
}

/* ---------- 測試鉤子（路徑動作） ---------- */
if(window.__TV){
  window.__TV.pathState = ()=> JSON.parse(JSON.stringify(P.flags.path));
  window.__TV.pathDo = (id, sub, ctx)=>{ pathCtx = ctx || {kind:'anywhere'}; pathCtx.kind = pathCtx.kind || 'anywhere'; return doPathAction(id, sub||null); };
  window.__TV.pathAvail = (id, kind, ctx)=> pathAvail(id, kind||'anywhere', ctx||{});
  window.__TV.pathPoints = ()=> pathPointsFor(P.map);
  window.__TV.chests = ()=> chestList().map(c=>({...c, open:!!PF().chestOpen[c.id], seen:!!PF().chestSeen[c.id]}));
  window.__TV.pathInteract = ()=> pathInteract();
}
