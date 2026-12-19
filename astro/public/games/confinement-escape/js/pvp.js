"use strict";
/* ===================== ARENA ===================== */
let ARENA_FOES=null;
function genArenaFoes(){
  const t=SAVE.arenaTier,stars=clamp(1+Math.floor(t/3),1,5);
  const pool=t<4?POOL.R:t<8?POOL.R.concat(POOL.SR):CARD_IDS;
  ARENA_FOES=shuffle(pool).slice(0,Math.max(3,SAVE.team.length)).map(id=>({id,stars,scale:.82+.06*t}));
}
function arenaReward(){return 8+SAVE.arenaTier*2;}
function viewArena(){
  if(!ARENA_FOES||ARENA_FOES.length!==Math.max(3,SAVE.team.length))genArenaFoes();
  return `<h2>競技場・第 ${SAVE.arenaTier} 層</h2>
  <p class="dim">地下格鬥場。觀眾席上的看守們正在下注。贏了晉級，獎勵 🪙${arenaReward()}。</p>
  <h3>對手</h3><div class="cardgrid">${ARENA_FOES.map(f=>{const c=CARDS[f.id],s=cardStats(f.id,f.stars,f.scale);
    return `<div class="ccard ${c.r}" onclick="showFoe('${f.id}')"><div class="av">${avatar(f.id)}</div><div class="nm">${c.name}</div><div class="stars">${starStr(f.stars)}</div><div class="small dim">❤${s.maxHp} ⚔${s.atk}</div></div>`;}).join("")}</div>
  <h3>你的隊伍</h3><div class="cardgrid">${SAVE.team.map(id=>cardTile(id,`showCard('${id}')`)).join("")||"<span class='dim'>尚未編隊</span>"}</div>
  <div class="row" style="margin-top:14px"><button class="pri" onclick="startArena()" ${SAVE.team.length?"":"disabled"}>⚔ 開戰</button>
  <button onclick="genArenaFoes();render()">換一批對手</button></div>`;
}
function showFoe(id){openModal(`<div class="detail"><div class="av">${avatar(id)}</div><div><h2>${DEF(id).name}</h2></div></div>${skillHtml(DEF(id))}<div class="row" style="margin-top:12px"><button onclick="closeModal()">關閉</button></div>`);}
function startArena(){
  if(!SAVE.team.length)return;
  const reward=arenaReward();
  startBattle({title:`競技場 第${SAVE.arenaTier}層`,home:"arena",
    A:SAVE.team.map(teamUnit),B:ARENA_FOES,
    intro:"鐵籠落下，觀眾開始鼓譟——",
    resultNote:B=>B.over==="A"?`獲得 🪙${reward}，晉級第 ${SAVE.arenaTier+1} 層`:"再接再厲。抽更多卡或升星後再來。",
    onEnd(win,B){
      let ups=[];
      if(win){const xp=8+SAVE.arenaTier*3;SAVE.gold+=reward;SAVE.arenaTier++;SAVE.stats.arenaWins++;dailyQuestProgress("arena"); /* MIRROR FEATURE: DAILY QUESTS */
        ups=gainExp(SAVE.team.slice(),xp,B.units.filter(u=>u.side==="A"&&!u.alive).map(u=>u.id));toast(`📈 參戰角色經驗 +${xp}`);
        if(rnd()<.3)toast("🎁 觀眾丟下了 "+dropGear(SAVE.arenaTier>=8&&rnd()<.35?"SR":"R")+"（已放進裝備）");}
      save();genArenaFoes();CUR_B=null;VIEW="arena";render();
      if(ups.length)openModal(`<h3>升級！</h3><p>${ups.join("<br>")}</p><div class="row"><button onclick="closeModal()">關閉</button></div>`);
    }});
}

/* ===================== DUEL (hotseat) ===================== */
let DUEL=null;
const DRAFT_ORDER=["A","B","B","A","A","B"];
function viewDuel(){
  return `<h2>雙人對決</h2>`+viewDuelLocal();
}
function viewDuelLocal(){
  if(!DUEL||DUEL.phase==="done")DUEL={phase:"draft",step:0,picks:{A:[],B:[]}};
  const d=DUEL,cur=DRAFT_ORDER[d.step],taken=d.picks.A.concat(d.picks.B);
  const side=s=>`<div class="panel" style="flex:1;min-width:220px;border-color:${s===cur&&d.step<6?"var(--gold)":"var(--line)"}">
    <b style="color:var(--side${s})">${s==="A"?"玩家一":"玩家二"}</b>
    <div class="draftside">${d.picks[s].map(id=>`<div class="av">${avatar(id)}</div>`).join("")}</div></div>`;
  return `<p class="dim">兩人輪流選角（蛇形順序 1-2-2-1-1-2），所有職業都以 3★ 參戰。選好後輪流操作互毆。</p>
  <div class="row">${side("A")}${side("B")}</div>
  ${d.step<6?`<h3>輪到 <span style="color:var(--side${cur})">${cur==="A"?"玩家一":"玩家二"}</span> 選角</h3>
  <div class="cardgrid">${sortedIds().map(id=>{const c=CARDS[id],tk=taken.includes(id);
    return `<div class="ccard ${c.r} ${tk?"locked":""}" onclick="${tk?"":`duelPick('${id}')`}" oncontextmenu="showFoe('${id}');return false"><div class="av">${avatar(id)}</div><div class="nm">${c.name}</div><div class="small r${c.r}">${c.r}</div></div>`;}).join("")}</div>
  <p class="dim small">右鍵（或長按）查看技能。</p>`
  :`<div class="row" style="margin-top:12px"><button class="pri" onclick="startDuel()">⚔ 開打！</button><button onclick="DUEL=null;render()">重新選角</button></div>`}`;
}
function duelPick(id){
  const d=DUEL;if(d.step>=6)return;
  d.picks[DRAFT_ORDER[d.step]].push(id);d.step++;SFX.flip();render();
}
function startDuel(){
  DUEL.phase="battle";
  startBattle({title:"雙人對決",home:"duel",ctrl:{A:"human",B:"human"},labels:{A:"玩家一",B:"玩家二"},
    A:DUEL.picks.A.map(id=>({id,stars:3})),B:DUEL.picks.B.map(id=>({id,stars:3})),
    intro:"兩支隊伍在禁閉室中央對峙。只有一方能走出去。",
    onEnd(){DUEL.phase="done";CUR_B=null;VIEW="duel";render();}});
}

/* ===================== 網路對戰（已移除） =====================
   MIRROR FEATURE（第二期）：網路對戰（標準選角／養成賽／合作討伐／團隊賽
   2v2）原本全部跑在上游的即時資料庫 RTDB——房間 rooms/{房號}、transaction
   搶位、onDisconnect 清房、房主推快照 snap、挑戰者送 act，整套即時同步
   都綁在 RTDB 上，站台沒有自有即時後端可接。舊雲端服務整包拔除後網路
   對戰一併降級移除：雙人對決只剩同機對戰（上方 DUEL 段），競技場、主線、
   深淵等其他模式完全不受影響。
   這段只保留其他檔案還會參照的全域，讓既有參照不報錯：
   - NET：meta.js（卡住了／強制回主頁）與 ui-core.js 的 locked() 會讀，
     永遠是 null ＝ 不在網路對戰中。
   - DUEL_MODE／JOIN_CODE：只剩歷史意義（boot.js 的邀請連結處理已移除）。
   - IS_TEST：boot.js 測試版橫幅用。
   - leaveOnline()：meta.js 在 NET 存在時才會呼叫（現在不會發生），
     留空函式保險。
   本檔不再載入任何舊雲端 SDK，也沒有舊雲端設定、連線入口與動態載入器。 */
let NET=null,DUEL_MODE="local",JOIN_CODE="";
const IS_TEST=/-test(\/|$)/.test(location.pathname);
function leaveOnline(){NET=null;}
