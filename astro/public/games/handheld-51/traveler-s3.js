"use strict";
/* ================= 戰鬥（第 1 期：4 人編隊＋個人 BP＋八方式破防） ================= */
let battle = { active:false, enemies:[], units:[], round:0, isBoss:false, raf:0, lunge:0, lungeUnit:-1, turnUnit:-1, zone:'field' };
const ES = [{x:348,y:268},{x:414,y:212},{x:282,y:186}];
/* 我方站位（Canvas 座標：左側 2×2） */
const PS = [{x:64,y:240},{x:122,y:240},{x:64,y:326},{x:122,y:326}];
/* 敵人 HP 編隊倍率（差異清單 #10＋裁決⑦）：Boss 4 人 ×18（430→7740；原 ×3.2 實測 3 回合就倒，
   使用者裁決「加血撐到約 6 回合」後以 Node vm 模擬定版：×17 中位 5 回合、×18 中位 6 回合（16 種子 6–7）、×19 中位 8 回合過長，見 BOSS-HP-REPORT）；菁英（地城池）4 人 ×3.25；
   雜兵（原野池）4 人 ×2.8——草案演示證實現行公式下雜兵會被編隊輾壓，故雜兵也照編隊尺度調整。單人皆 ×1 不變 */
function partyHpMul(id){
  const n = (P && P.party) ? P.party.length : 1;
  if(id==='boss') return 1 + 17*(n-1)/3;
  if(DUNGEON_POOL.includes(id)) return 1 + 0.75*(n-1);
  return 1 + 0.6*(n-1);
}
function makeEnemy(id, idx, ov){
  let e;
  const mul = partyHpMul(id);
  if(id==='boss'){ const d=BOSS_DEF; const hp0=Math.round(d.hp*mul); e = { id, name:d.name, hp:hp0, maxhp:hp0, pow:d.pow, shield:d.shield, maxShield:d.shield,
    weak:d.weak.slice(), exp:d.exp, gold:d.gold, scale:d.scale, revealed:new Set(), broken:false, brokeRound:0, recoverLast:false, dead:false, flash:0, slot:0 }; }
  else { const d = ENEMIES[id]; const hp0=Math.round(d.hp*mul);
    e = { id, name:(d.pre||'')+NAME[id], hp:hp0, maxhp:hp0, pow:d.pow, shield:d.shield, maxShield:d.shield,
    weak:d.weak.slice(), exp:d.exp, gold:d.gold, scale:d.scale, revealed:new Set(), broken:false, brokeRound:0, recoverLast:false, dead:false, flash:0, slot:idx||0 }; }
  if(ov){ if(ov.hp){ e.hp=ov.hp; e.maxhp=ov.hp; } if(ov.shield){ e.shield=ov.shield; e.maxShield=ov.shield; } if(ov.pow) e.pow=ov.pow; }
  return e;
}
/* 戰鬥單位（unit）↔ 存檔狀態同步：領隊走 P 鏡像、其餘走 members；戰鬥中每次 HP/SP 變動即寫回 */
function syncUnit(u){
  if(!u) return;
  if(u.id===P.leader){ P.hp=u.hp; P.sp=u.sp; }
  else if(P.members[u.id]){ P.members[u.id].hp=u.hp; P.members[u.id].sp=u.sp; }
}
function syncAllUnits(){ battle.units.forEach(syncUnit); }
function unitPct(u){ const i=battle.units.indexOf(u); const s=PS[i]||PS[0]; return {x:s.x/480*100, y:(s.y-88)/432*100}; }
/* 領隊在戰鬥中倒下 → 自動換下一位存活編隊成員接手領隊（第 0 期未竟事項，本期接上） */
function onUnitDown(u){
  if(u.id!==P.leader) return;
  const next = battle.units.find(x=>!x.dead);
  if(next && next.id!==P.leader && setLeader(next.id)){
    elog('🔄 領隊倒下——<b>'+NAME[next.id]+'</b> 接手領隊！');
  }
}
function startBossIntro(){
  panelMsg('👑 黑社會老大・影','王座上的影子緩緩起身。\n「敢走到這裡……就拿出真本事吧。」\n弱點似乎是 '+BOSS_DEF.weak.map(a=>ATTRS[a]).join('、')+'——但盾厚達 '+BOSS_DEF.shield+' 層，只能慢慢敲。',
    [{label:'⚔️ 迎戰！', fn:()=>startBattle(['boss'],{boss:true})}], {avatar:'boss'});
}
function startBattle(ids, opts){
  opts = opts||{};
  battle.active = true; battle.isBoss = !!opts.boss; battle.round = 0;
  battle.startTs = performance.now();
  battle.zone = P.map;
  battle.lunge = 0; battle.lungeUnit = -1; battle.turnUnit = -1;
  /* 編隊單位：照 P.party 順序上場，各自持有 HP/SP/BP（個人 BP：起始 1、上限 5） */
  battle.units = P.party.map(id=>{
    const isL = id===P.leader, m = P.members[id];
    const lv = isL ? P.lv : m.lv, hp = isL ? P.hp : m.hp, sp = isL ? P.sp : m.sp;
    return { id, lv, hp, sp, bp:1, defending:false, dead:hp<=0 };
  });
  battle.enemies = ids.map((id,i)=>makeEnemy(id,i,opts.override));
  applyPathPreBattle(opts);   // 路徑動作戰鬥前置（第 2 期）：弱點預揭示/暗殺削盾/狙擊・夜襲削血/一次性增益轉入 battle.pathFx
  $('#stage').classList.add('flash'); $('#stage').classList.add('encshake');
  setTimeout(()=>{ $('#stage').classList.remove('flash'); $('#stage').classList.remove('encshake'); }, 1000);
  sfx('enc');
  $('#battleUI').classList.add('on');
  $('#worldBar').style.display='none'; $('#objLine').style.display='none';
  const loop=(ts)=>{ if(!battle.active) return; drawBattle(ts); battle.raf=requestAnimationFrame(loop); };
  battle.raf=requestAnimationFrame(loop);
  updateBattleUI();
  battleMain();
}
function endBattleUI(){
  battle.active=false; cancelAnimationFrame(battle.raf);
  /* 路徑動作戰後重置（第 2 期）：急救員現場急救、狙擊手遠距狙擊——每場戰鬥後各回復一次 */
  if(P && P.flags && P.flags.path){ P.flags.path.medkit = true; P.flags.path.snipe = true; }
  graceUntil = performance.now()+2000; // 回到地圖後 2 秒無敵，避免貼身連續觸發
  $('#battleUI').classList.remove('on');
  $('#worldBar').style.display=''; $('#objLine').style.display='';
  updateHUD(); updateObj();
}
function elog(t){ $('#elog').innerHTML = t; battle.lastLog = t; }
function updateBattleUI(){
  const es = $('#estatus'); es.innerHTML='';
  battle.enemies.forEach((e,i)=>{
    if(e.dead) return;
    const wk = e.weak.map(a=> e.revealed.has(a) ? '<span class="wk">'+ATTR_ICON[a]+ATTRS[a]+'</span>' : '？').join(' ');
    const d = document.createElement('div'); d.className='ecard'+(e.broken?' broken':'');
    d.innerHTML = '<b>'+e.name+'</b> '+(e.broken?'💥BREAK':'🛡️'+'●'.repeat(e.shield)+'○'.repeat(e.maxShield-e.shield))+
      '<br>弱點：'+wk+'<br><span style="color:#ff9d8a">HP</span> <span style="display:inline-block;width:64px;height:5px;background:#3a1620;vertical-align:middle"><i style="display:block;height:100%;width:'+(100*e.hp/e.maxhp)+'%;background:#ff7d6b"></i></span>';
    es.appendChild(d);
  });
  $('#pstatus').innerHTML = battle.units.map((u,i)=>
    '<div style="'+(u.dead?'opacity:.5':'')+'">'+(battle.turnUnit===i?'▶ ':'')+'<b>'+NAME[u.id]+'</b> Lv'+u.lv+
    ' <span style="color:#ff9d8a">HP</span> '+(u.dead?'💀倒下':u.hp+'/'+effMaxHp(u.id,u.lv))+
    ' <span style="color:#8ae2ff">SP</span> '+u.sp+'/'+maxSpFor(u.id,u.lv)+
    ' BP <span class="bp">'+'●'.repeat(u.bp)+'○'.repeat(5-u.bp)+'</span></div>'
  ).join('');
  updateHUD();
}
/* ---------- 戰鬥畫面 ---------- */
const tintCache = {};
function tintedFrame(id){
  if(tintCache[id]) return tintCache[id];
  const im = sprImg[id]; if(!im||!im.complete||!im.naturalWidth) return null;
  const c=document.createElement('canvas'); c.width=256; c.height=192;
  const g=c.getContext('2d'); g.drawImage(im,0,0);
  g.globalCompositeOperation='source-in'; g.fillStyle='#fff'; g.fillRect(0,0,256,192);
  tintCache[id]=c; return c;
}
function drawBattle(ts){
  const W=480,H=432, zone=battle.zone;
  /* 開場推鏡（第 5 期）：前 380ms 由 1.07× 緩出到 1×，強化遇怪轉場 */
  const intro = battle.startTs ? Math.min(1,(ts-battle.startTs)/380) : 1;
  if(intro<1){ const e = 1-Math.pow(1-intro,3);
    ctx.save(); ctx.translate(240,216); ctx.scale(1.07-0.07*e, 1.07-0.07*e); ctx.translate(-240,-216); }
  if(zone==='field'){
    const sky=ctx.createLinearGradient(0,0,0,H);
    sky.addColorStop(0,'#7fb2e0'); sky.addColorStop(.44,'#cfe4f7'); sky.addColorStop(.441,'#6d9c4f'); sky.addColorStop(1,'#4d7a38');
    ctx.fillStyle=sky; ctx.fillRect(0,0,W,H);
    ctx.fillStyle='#fff3b0'; ctx.beginPath(); ctx.arc(408,52,26,0,7); ctx.fill();
    // 遠山（慢視差）
    const off1=(ts*0.004)%60;
    ctx.fillStyle='#5b7299';
    ctx.beginPath(); ctx.moveTo(0,190);
    for(let x=0;x<=W;x+=60) ctx.lineTo(x+((x/60)%2? -18:18)-off1%30, 190-((x*37)%50)-30);
    ctx.lineTo(W,190); ctx.closePath(); ctx.fill();
    // 中景樹叢（快視差）
    const off2=(ts*0.011)%46;
    ctx.fillStyle='#3f6b2f';
    for(let x=-46;x<W+46;x+=46){ const bx=x-off2; ctx.beginPath(); ctx.arc(bx+20,184,20,0,7); ctx.arc(bx+34,192,14,0,7); ctx.fill(); }
    ctx.fillStyle='#59863f'; ctx.fillRect(0,190,W,H-190);
    ctx.fillStyle='rgba(255,255,255,.10)';
    for(let i=0;i<26;i++){ const gx=(i*67)%W, gy=200+((i*41)%180); ctx.fillRect(gx,gy,3,3); }
  } else {
    const bg=ctx.createLinearGradient(0,0,0,H);
    bg.addColorStop(0,'#0c0a16'); bg.addColorStop(.6,'#1b1526'); bg.addColorStop(1,'#241a30');
    ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);
    ctx.fillStyle='#2e2442';
    for(let i=0;i<7;i++){ const x=i*74+12; ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x+15,86+((i*29)%40)); ctx.lineTo(x+30,0); ctx.fill(); }
    // 水晶
    [[52,244],[428,230],[238,266]].forEach(([x,y],i)=>{
      const fl=.6+Math.sin(ts*.004+i*2)*.4;
      ctx.fillStyle='rgba(120,90,255,'+(.5*fl)+')';
      ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+9,y-26*fl-8); ctx.lineTo(x+18,y); ctx.fill();
    });
    ctx.fillStyle='#171221'; ctx.fillRect(0,262,W,H-262);
    if(battle.isBoss){ const rg=ctx.createRadialGradient(360,220,20,360,220,240);
      rg.addColorStop(0,'rgba(255,60,40,.20)'); rg.addColorStop(1,'rgba(255,60,40,0)');
      ctx.fillStyle=rg; ctx.fillRect(0,0,W,H); }
  }
  // 我方編隊（左側 2×2 站位；行動中的單位前撲、倒下者半透明）
  battle.units.forEach((u,i)=>{
    const s = PS[i]; if(!s) return;
    const lunge = (battle.lunge>0 && battle.lungeUnit===i) ? Math.sin(Math.min(1,(performance.now()-battle.lunge)/260)*Math.PI)*36 : 0;
    ctx.save(); if(u.dead) ctx.globalAlpha=.35;
    drawCharSprite(u.id, s.x+lunge, s.y, 84, 1, false, ts);
    ctx.restore();
    if(u.dead){ ctx.save(); ctx.font='15px sans-serif'; ctx.fillText('💀', s.x-8, s.y-84); ctx.restore(); }
  });
  if(battle.lunge>0 && performance.now()-battle.lunge>280) battle.lunge=0;
  // 敵人
  battle.enemies.forEach((e,i)=>{
    if(e.dead) return;
    const s=ES[e.slot], bobY=Math.sin(ts*0.003+i*1.7)*3;
    const size=96*e.scale;
    ctx.save(); ctx.imageSmoothingEnabled=false;
    ctx.fillStyle='rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(s.x, s.y+4, size*0.34, size*0.11, 0, 0, 7); ctx.fill();
    const im = sprImg[e.id];
    if(im&&im.complete&&im.naturalWidth){
      ctx.translate(s.x, s.y+bobY); ctx.scale(-1,1);
      ctx.drawImage(im, 0, 128, 64, 64, -size/2, -size, size, size);
      if(e.flash>performance.now()-140){ const tc=tintedFrame(e.id);
        if(tc){ ctx.globalAlpha=.75; ctx.drawImage(tc, 0, 128, 64, 64, -size/2, -size, size, size); ctx.globalAlpha=1; } }
    }
    ctx.restore();
    if(e.broken){ ctx.save(); ctx.fillStyle='#ffe14d'; ctx.font='bold 15px sans-serif';
      ctx.fillText('💥', s.x-8, s.y-96*e.scale-8+bobY); ctx.restore(); }
  });
  const vg=ctx.createRadialGradient(240,216,200,240,216,340);
  vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1,'rgba(0,0,0,.32)');
  ctx.fillStyle=vg; ctx.fillRect(0,0,W,H);
  if(fxTier()>0) fxBattleParts(ts);
  if(intro<1) ctx.restore();
  fxFps(ts);
}
function dmgNum(xPct, yPct, text, cls){
  const d=document.createElement('div'); d.className='dmgnum '+(cls||''); d.textContent=text;
  d.style.left='calc('+xPct+'% - 14px)'; d.style.top=yPct+'%';
  $('#stage').appendChild(d); setTimeout(()=>d.remove(), 1050);
}
function enemyPct(e){ const s=ES[e.slot]; return {x:s.x/480*100, y:(s.y-100*e.scale-4)/432*100}; }
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));
/* ---------- 行動選擇 UI ---------- */
let actionResolve = null;
function waitAction(){ return new Promise(r=>{ actionResolve=r; }); }
function resolveAction(a){ const r=actionResolve; actionResolve=null; $('#cmds').innerHTML=''; bnavClear(); if(r) r(a); }
function cmdsHTML(hd, inner){ $('#cmds').innerHTML = (hd?'<div class="hd">'+hd+'</div>':'')+inner; bnavRefresh(); }
/* ---------- 戰鬥選單導航（掌機方向鍵/A/B 與鍵盤共用，只管輸入不碰戰鬥邏輯） ---------- */
const bnav = { items:[], idx:0 };
function bnavClear(){ bnav.items=[]; bnav.idx=0; }
function bnavRefresh(){
  bnav.items = [...document.querySelectorAll('#cmds button')].filter(b=>!b.disabled);
  const t = bnav.items.findIndex(b=>b.dataset.t!==undefined || b.dataset.u!==undefined);   // 確認畫面游標先停在目標鈕
  bnav.idx = t>=0 ? t : 0;
  bnavPaint();
}
function bnavPaint(){ bnav.items.forEach((b,i)=>b.classList.toggle('sel', i===bnav.idx)); }
function bnavMove(dir){
  if(!battle.active || !bnav.items.length) return;
  const n=bnav.items.length;
  bnav.idx = (bnav.idx + ((dir==='right'||dir==='down') ? 1 : -1) + n) % n;
  bnavPaint();
}
function bnavOK(){ if(battle.active && bnav.items.length) bnav.items[bnav.idx].click(); }
function bnavBack(){
  if(!battle.active) return;
  const back = bnav.items.find(b=>b.dataset.back!==undefined);
  if(back) back.click();
}
function boostCtlHTML(boost, maxB){
  return '<div class="boostctl"><span>增幅</span><button data-b="-1">−</button><b>×'+(boost+1)+'</b><button data-b="1">＋</button><span style="color:#a99e83;font-size:11px">（可用 BP '+maxB+'）</span></div>';
}
async function chooseAction(u){
  const j = JOBS[u.id];
  let mode='main', boost=0, selSkill=null, selItem=null;
  const unitBtns = ()=>battle.units.map((t,i)=> t.dead ? '' :
    '<button class="btn small" data-u="'+i+'">'+NAME[t.id]+'（HP '+t.hp+'）</button>').join('');
  while(true){
    const maxB=Math.min(3, u.bp);
    if(mode==='main'){
      cmdsHTML('第 '+battle.round+' 回合 — '+NAME[u.id]+' 的指令 <span>BP '+u.bp+'</span>',
        '<div class="grid2">'+
        '<button class="btn" data-c="attack">⚔️ 攻擊</button>'+
        '<button class="btn" data-c="skill">✨ 技能</button>'+
        '<button class="btn" data-c="item">🧪 道具</button>'+
        '<button class="btn" data-c="defend">🛡️ 防禦</button>'+
        '<button class="btn" data-c="flee">🏃 逃跑</button>'+
        '<button class="btn ghost" data-c="info">📖 弱點</button></div>');
      const c = await new Promise(r=>{ $('#cmds').querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>r(b.dataset.c)); });
      if(c==='attack'){ selSkill=null; mode='confirm'; }
      else if(c==='skill') mode='skills';
      else if(c==='item') mode='items';
      else if(c==='defend') return {type:'defend'};
      else if(c==='flee') return {type:'flee'};
      else if(c==='info'){
        elog(battle.enemies.filter(e=>!e.dead).map(e=>e.name+'：弱點 '+(e.weak.map(a=>e.revealed.has(a)?ATTRS[a]:'？').join('・'))+'（盾 '+e.shield+'）').join('<br>'));
        await wait(400);
      }
    }
    else if(mode==='skills'){
      const btns = j.skills.map((s,i)=>'<button class="btn small" data-s="'+i+'" '+(u.sp<s[4]?'disabled':'')+'>'+s[0]+'（'+ATTR_ICON[s[1]]+ATTRS[s[1]]+' SP'+s[4]+'）</button>').join('');
      cmdsHTML(NAME[u.id]+' 選擇技能', '<div class="grid2">'+btns+'</div><div class="rowbtns" style="display:flex;margin-top:7px"><button class="btn small ghost" data-back="1">← 返回</button></div>');
      const pick = await new Promise(r=>{
        $('#cmds').querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>r(+b.dataset.s));
        $('#cmds [data-back]').onclick=()=>r(-1);
      });
      if(pick<0){ mode='main'; } else { selSkill=j.skills[pick]; mode='confirm'; }
    }
    else if(mode==='items'){
      /* 只列戰鬥能用的（回復系）；營具/素材類不進戰鬥道具欄 */
      const btns = Object.entries(ITEMS).filter(([k,it])=>it.heal||it.healSP).map(([k,it])=>'<button class="btn small" data-i="'+k+'" '+(P.inv[k]<=0?'disabled':'')+'>'+it.name+' ×'+P.inv[k]+'</button>').join('');
      cmdsHTML(NAME[u.id]+' 選擇道具', '<div class="grid2">'+btns+'</div><div class="rowbtns" style="display:flex;margin-top:7px"><button class="btn small ghost" data-back="1">← 返回</button></div>');
      const pick = await new Promise(r=>{
        $('#cmds').querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>r(b.dataset.i));
        $('#cmds [data-back]').onclick=()=>r('x');
      });
      if(pick==='x'){ mode='main'; } else { selItem=pick; mode='itemTarget'; }
    }
    else if(mode==='itemTarget'){
      cmdsHTML('對誰使用 '+ITEMS[selItem].name+'？',
        '<div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center">'+unitBtns()+
        '<button class="btn small ghost" data-back="1">← 返回</button></div>');
      const res = await new Promise(r=>{
        $('#cmds').querySelectorAll('[data-u]').forEach(b=>b.onclick=()=>r({u:+b.dataset.u}));
        $('#cmds [data-back]').onclick=()=>r({back:1});
      });
      if(res.back){ mode='items'; } else return {type:'item', item:selItem, utarget:res.u};
    }
    else if(mode==='confirm'){
      const alive = battle.enemies.filter(e=>!e.dead);
      const isHeal = selSkill && selSkill[5]==='heal';
      const actName = selSkill? selSkill[0] : '攻擊（'+ATTR_ICON[j.weapon]+ATTRS[j.weapon]+'）';
      let inner = '<div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap"><b style="color:#ffd98a">'+actName+'</b>'+boostCtlHTML(boost, maxB)+'</div>';
      inner += '<div style="display:flex;gap:7px;margin-top:8px;flex-wrap:wrap;align-items:center"><span style="font-size:13px;color:#cfc4e8">選擇目標：</span>';
      if(!isHeal){
        inner += alive.map(e=>'<button class="btn small" data-t="'+battle.enemies.indexOf(e)+'">'+e.name+'</button>').join('');
      } else {
        inner += unitBtns();
      }
      inner += '<button class="btn small ghost" data-back="1">← 返回</button></div>';
      cmdsHTML('', inner);
      const res = await new Promise(r=>{
        $('#cmds').querySelectorAll('[data-b]').forEach(b=>b.onclick=()=>r({boost:+b.dataset.b}));
        $('#cmds').querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>r({target:+b.dataset.t}));
        $('#cmds').querySelectorAll('[data-u]').forEach(b=>b.onclick=()=>r({u:+b.dataset.u}));
        $('#cmds [data-back]').onclick=()=>r({back:1});
      });
      if(res.back){ mode = selSkill? 'skills':'main'; boost=0; }
      else if(res.boost!==undefined){ boost=clamp(boost+res.boost, 0, maxB); }
      else if(res.u!==undefined){ return {type:'skill', skill:selSkill, boost, utarget:res.u}; }
      else {
        return selSkill ? {type:'skill', skill:selSkill, boost, target:res.target}
                        : {type:'attack', boost, target:res.target};
      }
    }
  }
}
/* ---------- 傷害與破防 ---------- */
function hitEnemy(u, e, attr, mult){
  if(e.dead) return 0;
  let broke = false;
  if(e.weak.includes(attr)){
    e.revealed.add(attr);
    if(!e.broken){ e.shield--; if(e.shield<=0){ e.shield=0; e.broken=true; e.brokeRound=battle.round; broke=true; } }
  }
  let dmg = Math.max(1, Math.round(effPow(u.id,u.lv)*mult*1.6*rnd(0.92,1.08)));
  /* 路徑增益（第 2 期）：團長號召全場 +15%、老兵佈陣首回合 +20% */
  if(battle.pathFx){
    if(battle.pathFx.rally) dmg = Math.round(dmg*1.15);
    if(battle.pathFx.formation && battle.round<=1) dmg = Math.round(dmg*1.2);
  }
  if(e.broken) dmg*=2;
  e.hp -= dmg; e.flash = performance.now();
  const p = enemyPct(e);
  dmgNum(p.x+rnd(-4,4), p.y, dmg+(e.weak.includes(attr)?' 💥':''), '');
  sfx('hit');
  if(broke){
    const bb=$('#breakBanner'); bb.style.display='block';
    bb.style.animation='none'; void bb.offsetWidth; bb.style.animation='';
    sfx('brk');
    setTimeout(()=>bb.style.display='none', 950);
    elog('💥 <b>'+e.name+'</b> 的盾被敲碎了 — <b>BREAK!!</b>（本回合結束前是全隊集火窗）');
  }
  if(e.hp<=0){ e.hp=0; e.dead=true; elog('🎉 打倒了 '+e.name+'！'); }
  updateBattleUI();
  return dmg;
}
/* 一名編隊成員的攻擊/技能執行（第 1 期：個人 BP、技能 Boost 段數+倍率並行——差異清單 #2/#3/#4） */
async function execMemberAttack(u, act){
  const j = JOBS[u.id];
  u.bp -= act.boost;
  battle.lunge = performance.now(); battle.lungeUnit = battle.units.indexOf(u);
  if(act.type==='attack'){
    const e = battle.enemies[act.target];
    const hits = 1+act.boost;   // 普攻 Boost：每 +1 多 1 段（上限 4 連擊），沿用
    elog(NAME[u.id]+' 的攻擊！（'+ATTRS[j.weapon]+(act.boost?' ×'+hits+' 連擊':'')+'）');
    for(let h=0;h<hits;h++){ if(e.dead) break; hitEnemy(u, e, j.weapon, 1.0); await wait(210); }
  } else if(act.type==='skill'){
    const s = act.skill; u.sp -= s[4]; syncUnit(u);
    if(s[5]==='heal'){
      const t = battle.units[act.utarget] || u;
      const mult = s[2]*(1+0.5*act.boost);   // 治療 Boost 只加倍率（不加段）
      const amt = Math.round(powFor(u.id,u.lv)*mult*1.5);
      t.hp = Math.min(effMaxHp(t.id,t.lv), t.hp+amt); syncUnit(t);
      const tp = unitPct(t);
      dmgNum(tp.x, tp.y, '+'+amt, 'heal');
      elog('✨ '+s[0]+'！'+NAME[t.id]+' 回復了 '+amt+' HP。');
      updateBattleUI(); await wait(650);
    } else {
      const e = battle.enemies[act.target];
      /* 傷害技能 Boost：段數 = 原段數＋boost（上限原段數＋3）；每段倍率 = 原倍率×(1＋0.5×boost)÷原段數
         （boost 0 時與舊版總倍率完全相同；八方式多段打盾） */
      const segs = Math.min(s[3]+act.boost, s[3]+3);
      const perMult = s[2]*(1+0.5*act.boost)/s[3];
      elog('✨ '+NAME[u.id]+' 的 '+s[0]+'！'+(act.boost?'（增幅 Lv'+act.boost+'・'+segs+' 段）':''));
      let total=0;
      for(let h=0;h<segs;h++){ if(e.dead) break; total+=hitEnemy(u, e, s[1], perMult); await wait(210); }
      if(s[5]==='drain' && total>0){ const rec=Math.round(total*0.5); u.hp=Math.min(effMaxHp(u.id,u.lv), u.hp+rec); syncUnit(u);
        const up = unitPct(u); dmgNum(up.x, up.y, '+'+rec, 'heal'); elog('🩸 '+NAME[u.id]+' 吸取了 '+rec+' HP。'); updateBattleUI(); }
    }
  }
  updateBattleUI();
  await wait(420);
}
async function enemyPhase(){
  /* 還魂師「安魂」祝福（第 2 期）：我方先制——敵方第一個階段直接跳過 */
  if(battle.pathFx && battle.pathFx.firstStrike){
    battle.pathFx.firstStrike = false;
    elog('🌟 安魂祝福先制！敵方慢了一拍，錯失這一回合。');
    updateBattleUI(); await wait(560);
    return;
  }
  /* 行動順序：一般敵人先、剛從破防恢復的排最後（差異清單 #5） */
  const order = battle.enemies.filter(e=>!e.dead)
    .sort((a,b)=>(a.recoverLast?1:0)-(b.recoverLast?1:0));
  for(const e of order){
    if(!battle.active) return;
    if(battle.units.every(u=>u.dead)) return;
    e.recoverLast = false;
    if(e.broken){
      /* 破防窗在本回合敵方階段仍有效：不行動；盾不在此回滿（回合結束才恢復，見 battleMain） */
      elog('💥 '+e.name+' 破防中，無法行動！');
      updateBattleUI(); await wait(560); continue;
    }
    const targets = battle.units.filter(u=>!u.dead);
    if(!targets.length) return;
    const t = targets[irnd(0, targets.length-1)];   // 隨機打 4 人中一人（差異清單 #7）
    const r = Math.random();
    let dmg = Math.max(1, Math.round(e.pow*1.55*rnd(0.9,1.1) - effDef(t.id,t.lv)*0.55));
    let label = e.name+' 的攻擊！';
    if(battle.isBoss && r<0.30){ dmg=Math.round(dmg*1.5); label='👑 '+e.name+' 的衝刺連擊！'; }
    else if(battle.isBoss && r<0.5){ dmg=Math.round(dmg*0.7); label='👑 '+e.name+' 擲出暗器！'; }
    if(t.defending) dmg=Math.max(1, Math.round(dmg/2));
    t.hp = Math.max(0, t.hp-dmg); syncUnit(t);
    const tp = unitPct(t);
    dmgNum(tp.x, tp.y, '-'+dmg, '');
    elog(label+' '+NAME[t.id]+' 受到 '+dmg+' 傷害。'+(t.defending?'（防禦減半）':''));
    if(t.hp<=0 && !t.dead){ t.dead=true; elog('💀 '+NAME[t.id]+' 倒下了！'); onUnitDown(t); }
    updateBattleUI(); await wait(680);
  }
}
async function battleMain(){
  const names = battle.enemies.map(e=>e.name).join('、');
  elog(battle.isBoss ? '👑 <b>黑社會老大・影</b> 現身了！' : '⚠️ '+names+' 出現了！');
  await wait(750);
  /* 路徑前置一擊（第 2 期）：保鑣雇傭護衛（Boss 戰不可）／馴獸師馴服的野獸助陣——只打第一隻敵人 */
  if(battle.pathFx && (battle.pathFx.guard || battle.pathFx.ally)){
    const e0 = battle.enemies.find(e=>!e.dead);
    if(e0){
      if(battle.pathFx.guard && !battle.isBoss){
        const d = Math.max(1, Math.round(effPow(P.leader, P.lv)*2.0));
        e0.hp = Math.max(0, e0.hp-d); e0.flash = performance.now();
        const p0 = enemyPct(e0); dmgNum(p0.x, p0.y, d, '');
        elog('🛡️ 雇來的護衛開場一擊！'+e0.name+' 受到 '+d+' 傷害。');
        if(e0.hp<=0){ e0.hp=0; e0.dead=true; elog('🎉 打倒了 '+e0.name+'！'); }
        updateBattleUI(); await wait(620);
      }
      if(battle.pathFx.ally && battle.active && !battle.enemies.every(e=>e.dead)){
        const e1 = battle.enemies.find(e=>!e.dead);
        if(e1){
          const d = Math.max(1, Math.round(effPow(P.leader, P.lv)*1.2));
          e1.hp = Math.max(0, e1.hp-d); e1.flash = performance.now();
          const p1 = enemyPct(e1); dmgNum(p1.x, p1.y, d, '');
          elog('🐾 馴服的野獸撲上來助陣！'+e1.name+' 受到 '+d+' 傷害。');
          if(e1.hp<=0){ e1.hp=0; e1.dead=true; elog('🎉 打倒了 '+e1.name+'！'); }
          updateBattleUI(); await wait(620);
        }
      }
    }
    battle.pathFx.guard = false; battle.pathFx.ally = false;
    if(battle.enemies.every(e=>e.dead)) return victory();
  }
  while(battle.active){
    if(battle.enemies.every(e=>e.dead)) return victory();
    if(battle.units.every(u=>u.dead)) return defeat();
    battle.round++;
    /* 個人 BP：每位存活成員回合開始 +1（上限 5） */
    if(battle.round>1) battle.units.forEach(u=>{ if(!u.dead) u.bp=Math.min(5, u.bp+1); });
    battle.units.forEach(u=>u.defending=false);
    updateBattleUI();
    /* 我方階段：編隊成員依序各自選指令、立即行動 */
    for(let ui=0; ui<battle.units.length; ui++){
      const u = battle.units[ui];
      if(!battle.active) return;
      if(u.dead) continue;
      if(battle.enemies.every(e=>e.dead)) break;
      battle.turnUnit = ui; updateBattleUI();
      const act = await chooseAction(u);
      if(!battle.active) return;
      if(act.type==='flee'){
        if(battle.isBoss){ elog('👑 無法從魔王面前逃走！'); await wait(600); }
        else if(Math.random()<0.65){ elog('🏃 成功逃走了……'); await wait(650); syncAllUnits(); return endBattleUI(); }
        else { elog('🏃 逃不掉！'); await wait(600); }
      }
      else if(act.type==='defend'){ u.defending=true; u.bp=Math.min(5,u.bp+1); elog('🛡️ '+NAME[u.id]+' 擺出防禦架式（傷害減半、BP+1）。'); await wait(550); }
      else if(act.type==='item'){
        const it=ITEMS[act.item]; const t=battle.units[act.utarget]||u;
        P.inv[act.item]--;
        if(it.heal){ const a=Math.min(it.heal, effMaxHp(t.id,t.lv)-t.hp); t.hp+=a; const tp=unitPct(t); dmgNum(tp.x,tp.y,'+'+a,'heal'); elog('🧪 '+NAME[u.id]+' 對 '+NAME[t.id]+' 用了 '+it.name+'，回復 '+a+' HP。'); }
        if(it.healSP){ const a=Math.min(it.healSP, maxSpFor(t.id,t.lv)-t.sp); t.sp+=a; elog('🧪 '+NAME[u.id]+' 對 '+NAME[t.id]+' 用了 '+it.name+'，回復 '+a+' SP。'); }
        syncUnit(t); updateBattleUI(); await wait(600);
      }
      else { await execMemberAttack(u, act); }
      if(battle.enemies.every(e=>e.dead)) return victory();
    }
    battle.turnUnit = -1; updateBattleUI();
    await enemyPhase();
    if(!battle.active) return;
    if(battle.units.every(u=>u.dead)) return defeat();
    /* 回合結束：本回合被打破的敵人恢復——盾回滿、下一回合敵方階段排最後行動（差異清單 #5／裁決④） */
    battle.enemies.forEach(e=>{ if(e.broken && !e.dead){ e.broken=false; e.shield=e.maxShield; e.recoverLast=true; } });
    updateBattleUI();
  }
}
function victory(){
  syncAllUnits();   // 先把戰鬥終局 HP/SP 寫回存檔狀態，經驗結算（倒下不給）才讀得到
  const exp = battle.enemies.reduce((s,e)=>s+e.exp,0), gold = battle.enemies.reduce((s,e)=>s+e.gold,0);
  P.kills += battle.enemies.length;
  P.gold += gold;
  const drops = rollGearDrops();
  drops.forEach(g=>P.gear.push(g));
  const dropMsg = drops.length ? '<br>🎁 掉落裝備：'+drops.map(g=>'<b style="color:'+GEAR_RAR[g.rar].color+'">'+g.name+'（'+gearStatText(g)+'）</b>').join('、')+'（已放入 🎒 裝備背包）' : '';
  const lvBefore = P.lv;
  const ups = awardExpToParty(exp);   // 裁決⑤：編隊成員全額同得（結算接口 grantExp/awardExpToParty）
  let lvMsg='';
  for(let i=1;i<=(ups[P.leader]||0);i++) lvMsg += '\n⭐ 等級提升！現在是 Lv'+(lvBefore+i)+'（HP／SP 成長並回復）。';
  Object.keys(ups).forEach(id=>{ if(id!==P.leader) lvMsg += '\n⭐ '+NAME[id]+' 也升到了 Lv'+P.members[id].lv+'！'; });
  const wasBoss = battle.isBoss;
  if(wasBoss) P.bossDown = true;
  const pathNote = pathOnVictory();   // 路徑被動/委託結算（第 2 期）：屠夫解體、討伐委託、施壓稅消散
  saveGame();
  sfx(lvMsg ? 'lvup' : 'win');
  elog('🎉 勝利！獲得 '+exp+' 經驗、'+gold+' G。'+lvMsg.replace(/\n/g,'<br>')+(pathNote||'')+dropMsg);
  cmdsHTML('', '<button class="btn" id="btnBtlOk">繼續 →</button>');
  $('#btnBtlOk').onclick = ()=>{
    endBattleUI();
    if(wasBoss) showEnding();
    else if(typeof chapterBattleEnd==='function') chapterBattleEnd(true);   // 章節定點戰（第 3 期）勝利回呼
  };
}
function defeat(){
  sfx('lose');
  elog('💀 全隊倒下了……');
  cmdsHTML('', '<button class="btn" id="btnBtlOk">在小鎮醒來 →</button>');
  $('#btnBtlOk').onclick = ()=>{
    P.gold = Math.floor(P.gold*0.9);
    healPartyFull(); P.map='field';
    endBattleUI(); leaveTown(); updateHUD();
    panelMsg('🏘️ 旅人小鎮','你在鎮上醒來，金幣少了 10%（醫療費）。下次小心一點。',[{label:'繼續冒險',fn:()=>{}}]);
    if(typeof chapterBattleEnd==='function') chapterBattleEnd(false);   // 章節定點戰（第 3 期）敗北回呼：覆蓋為章節重開提示
  };
}
/* ---------- 結尾 ---------- */
function showEnding(){
  showScreen('ending');
  $('#endImg').src = AVA+P.charId+'.webp';
  $('#endText').innerHTML =
    NAME[P.charId]+'（'+jobOf().job+'）打倒了盤據地城深處的黑社會老大・影。<br>'+
    '原野的風重新吹起，小鎮的燈一盞盞亮了起來。<br><br>'+
    '最終等級 Lv'+P.lv+' ・ 擊破敵人 '+P.kills+' 隻 ・ 持有金幣 '+P.gold+' G<br>'+
    '—— 這是屬於你的，51 隻旅人的第一章。';
}
$('#btnEndFree').onclick = ()=>{ enterWorld(); };
$('#btnEndTitle').onclick = ()=>{ world.active=false; showScreen('title'); location.reload(); };
/* ---------- 輸入 ---------- */
document.querySelectorAll('.dpad button').forEach(b=>{
  const d=b.dataset.dir;
  const on=(e)=>{ e.preventDefault(); held[d]=true; if(battle.active) bnavMove(d); };
  const off=(e)=>{ e.preventDefault(); held[d]=false; };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off);
  b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
});
const KEYMAP = { ArrowUp:'up', KeyW:'up', ArrowDown:'down', KeyS:'down', ArrowLeft:'left', KeyA:'left', ArrowRight:'right', KeyD:'right' };
document.addEventListener('keydown', (e)=>{
  if(KEYMAP[e.code]){ held[KEYMAP[e.code]]=true; e.preventDefault(); if(battle.active) bnavMove(KEYMAP[e.code]); }
  if(e.code==='KeyZ'||e.code==='Enter') pressA();
  if(e.code==='KeyX'||e.code==='Escape') pressB();
});
document.addEventListener('keyup', (e)=>{ if(KEYMAP[e.code]) held[KEYMAP[e.code]]=false; });
function pressA(){
  if(battle.active){ bnavOK(); return; }
  if(typeTimer){ stopType(); const el=$('#panel .msg'); if(el) el.textContent = el.dataset.full||''; return; }
  if($('#panel').classList.contains('on')){ const b=$('#panel .rowbtns .btn'); if(b) b.click(); return; }
  /* 路徑動作互動（第 2 期）：面板未開時按 A → 寶箱 > 貼近的怪 > 標記點 */
  if(world.active && P){ pathInteract(); }
}
function pressB(){
  if(battle.active){ bnavBack(); return; }
  if($('#panel').classList.contains('on')){ closePanel(); return; }
  if(!world.active || !P) return;
  panelMsg('⏸️ 旅人選單', NAME[P.charId]+'（'+jobOf().job+'）Lv'+P.lv+'\nHP '+P.hp+'/'+maxHp()+'　SP '+P.sp+'/'+maxSp()+'　💰 '+P.gold+'G\n道具：小藥草×'+P.inv.potionS+'、大藥草×'+P.inv.potionM+'、以太×'+P.inv.ether, [
    {label:'🧪 用小藥草', fn:()=>{ if(P.inv.potionS>0 && P.hp<maxHp()){ P.inv.potionS--; P.hp=Math.min(maxHp(),P.hp+ITEMS.potionS.heal); saveGame(); updateHUD(); } }},
    {label:'🧭 路徑動作', fn:()=>openPathMenu('anywhere')},
    {label:'🎞️ 畫質：'+({auto:'自動',high:'高',low:'低',off:'關'})[FX.mode]+'（第 5 期特效）', fn:()=>{ const order=['auto','high','low','off']; FX.mode=order[(order.indexOf(FX.mode)+1)%4]; try{ localStorage.setItem('tv51-fx', FX.mode); }catch(e){} pressB(); }},
    {label:'▶️ 繼續冒險', fn:()=>{}},
    {label:'🏠 回標題畫面', fn:()=>{ saveGame(); world.active=false; showScreen('title'); }},
    {label:'🗑️ 刪除存檔', fn:()=>{ wipeSave(); P=null; world.active=false; showScreen('title'); location.reload(); }}
  ]);
}
$('#btnA').onclick = pressA;
$('#btnB').onclick = pressB;
/* ---------- 測試鉤子 ---------- */
window.__TV = {
  state(){ return { P:P?JSON.parse(JSON.stringify(P)):null, battle:{ active:battle.active, round:battle.round,
    bp:battle.units.length?battle.units[0].bp:0,
    units:battle.units.map(u=>({id:u.id,lv:u.lv,hp:u.hp,sp:u.sp,bp:u.bp,dead:u.dead,defending:u.defending})),
    enemies:battle.enemies.map(e=>({name:e.name,hp:e.hp,maxhp:e.maxhp,shield:e.shield,broken:e.broken,dead:e.dead,weak:e.weak.slice(),revealed:[...e.revealed]})) },
    screen:document.querySelector('.screen.on')?.id }; },
  newGame(id){ P=newPlayer(id||'boy'); saveGame(); enterWorld(); },
  join(id){ if(!P) return false; const ok=joinMember(id); if(ok) saveGame(); return ok; },
  setLeader(id){ return P ? setLeader(id) : false; },
  setParty(ids){ if(!P || !Array.isArray(ids)) return false;
    const ok = ids.filter(id=>P.members[id] && P.members[id].joined);
    if(!ok.length || ok.length>4 || !ok.includes(P.leader)) return false;
    P.party = [P.leader].concat(ok.filter(c=>c!==P.leader)); saveGame(); return true; },
  spawnBattle(ids, ov){ startBattle(ids, {override:ov}); },
  spawnBoss(){ startBattle(['boss'],{boss:true}); },
  giveBP(n){ battle.units.forEach(u=>u.bp=clamp(n,0,5)); updateBattleUI(); },
  setLv(n){ if(!P) return; P.lv=n; P.hp=maxHp(); P.sp=maxSp(); saveGame(); updateHUD(); },
  heal(){ if(!P) return; P.hp=maxHp(); P.sp=maxSp(); updateHUD(); },
  gotoDungeon(){ P.map='dungeon'; P.x=20; P.y=6; world.tx=20; world.ty=6; world.px=20*TILE; world.py=6*TILE; updateHUD(); },
  place(x, y, map){ if(map) P.map=map; P.x=x; P.y=y; world.tx=x; world.ty=y; world.px=x*TILE; world.py=y*TILE; world.moving=false; updateHUD(); },
  lastLog(){ return battle.lastLog||''; },
  monsters(){ return monsters.map(o=>({id:o.id, tx:o.tx, ty:o.ty})); },
  graceLeft(){ return Math.max(0, Math.round(graceUntil-performance.now())); },
  freezeMonsters(){ monsters.forEach(o=>{ o.nextAct=Infinity; }); },
  debugSpawnNear(n){
    let placed=0;
    for(let r=3;r<=6&&placed<n;r++){
      for(let dy=-r;dy<=r&&placed<n;dy++) for(let dx=-r;dx<=r&&placed<n;dx++){
        if(Math.abs(dx)+Math.abs(dy)!==r) continue;
        const x=world.tx+dx, y=world.ty+dy;
        if(!monPassable(x,y) || monsters.some(o=>o.tx===x&&o.ty===y)) continue;
        const pool=monPool();
        monsters.push({ id:pool[irnd(0,pool.length-1)], tx:x, ty:y, px:x*TILE, py:y*TILE, face:1, moving:false, nextAct:Infinity });
        placed++;
      }
    }
    return placed;
  },
  maxHp, maxSp, powOf
};
