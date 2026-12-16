"use strict";
/* ===================== LEVEL ===================== */
// 角色等級：戰鬥勝利得經驗，每級全能力 +2%（用 cardStats 的 scale 疊上去），Lv.50 之後經驗 ×5、每級只 +0.8%，上限 Lv.120
const LV_MAX=120,LV_SOFT=50; // 50 級後：所需經驗 ×5、每級加成降為 0.8%（Lv.120 比 Lv.50 多約 28%）
function lvOf(id){const o=SAVE.owned[id];return o&&o.lv||1;}
function lvMul(lv){return 1+.02*(Math.min(lv,LV_SOFT)-1)+(lv>LV_SOFT?.008*(lv-LV_SOFT):0);}
function lvScale(id){return lvMul(lvOf(id));}
function lvNeed(lv){return (8+lv*6)*(lv>=LV_SOFT?5:1)*(lv>=100?3:1);} // 50 級起 ×5；100 級起再 ×3
// 給經驗：ids 是參戰的自己角色，dead 裡的只拿一半；回傳升級訊息
function gainExp(ids,n,dead=[]){
  const ups=[];
  ids.forEach(id=>{
    const o=SAVE.owned[id];if(!o)return;
    o.lv=o.lv||1;o.exp=o.exp||0;if(o.lv>=LV_MAX)return;
    o.exp+=dead.includes(id)?Math.ceil(n/2):n;
    const from=o.lv;
    while(o.lv<LV_MAX&&o.exp>=lvNeed(o.lv)){o.exp-=lvNeed(o.lv);o.lv++;}
    if(o.lv>=LV_MAX)o.exp=0;
    if(o.lv>from)ups.push(`⬆ ${CARDS[id].name} 升到 <b style="color:var(--gold)">Lv.${o.lv}</b>！`);
  });
  return ups;
}
function expLine(n,ups){return [`📈 參戰角色獲得經驗 +${n}`,...ups].join("<br>");}
function lvBar(id){
  const o=SAVE.owned[id],lv=lvOf(id);if(!o)return "";
  if(lv>=LV_MAX)return `<div class="small"><b>Lv.${LV_MAX}</b> <span class="dim">（已滿級）</span></div>`;
  const e=o.exp||0,need=lvNeed(lv);
  return `<div class="small"><b>Lv.${lv}</b> <span class="dim">經驗 ${e}/${need}・每級全能力+${lv>=LV_SOFT?"0.8":"2"}%</span></div><div class="ratebar" style="height:6px"><i style="width:${e/need*100}%"></i></div>`;
}

/* ===================== TRAINING ===================== */
// 練功房：可以無限重打的怪物關，難度自選（打贏才解鎖下一關），主要給經驗
const TRAIN_MAX=45;
// 第 1～30 關用前 6 種；第 31～45 關陸續加入第 7～12 章的小怪（時間殘響、另一個你、攝影無人機、狂熱粉絲、第二季參賽者、冠軍親衛隊）
const TRAIN_MOBS=["ghost","mutant","guard","drone","deepone","mirror","echo","doppel","cameraman","fanatic","rookie","guardian"];
let TRAIN_SEL=1;
function trainBest(){return SAVE.train.best||0;}
function trainFoes(s){
  const pool=TRAIN_MOBS.slice(0,s<=30?Math.min(6,2+Math.floor(s/5)):Math.min(TRAIN_MOBS.length,6+Math.ceil((s-30)/2.5))),n=(s<3?2:3)+extraFoes();
  return Array.from({length:n},()=>({id:pick(pool),stars:1,scale:.55+s*.07}));
}
// 經驗：6+3×關卡（第 45 關 141），沿用原本的公式
// 金條：第 1～30 關 1+關卡/4；第 30、35、40、45 關分別是 8、9、12、14，中間的關卡依比例推算（四捨五入）
const TRAIN_GOLD_PTS=[[30,8],[35,9],[40,12],[45,14]];
function trainGold(s){
  if(s<=30)return 1+Math.floor(s/4);
  for(let i=1;i<TRAIN_GOLD_PTS.length;i++){const [a,ga]=TRAIN_GOLD_PTS[i-1],[b,gb]=TRAIN_GOLD_PTS[i];if(s<=b)return Math.round(ga+(gb-ga)*(s-a)/(b-a));}
  return TRAIN_GOLD_PTS[TRAIN_GOLD_PTS.length-1][1];
}
function trainReward(s){return {exp:6+s*3,gold:trainGold(s)};}
function viewTrain(){
  const best=trainBest(),top=Math.min(TRAIN_MAX,best+1);TRAIN_SEL=clamp(TRAIN_SEL,1,top);
  const r=trainReward(TRAIN_SEL),sample=trainFoes(TRAIN_SEL)[0],ss=cardStats(sample.id,1,sample.scale);
  return `<h2>🏋 練功房</h2>
  <p class="dim">地下室的鐵籠裡關著抓來的怪物，可以一直重打。打贏一關會解鎖下一關；打低等關卡穩穩練等也可以。</p>
  <div class="panel">
    <div class="row"><b>選擇關卡</b><span class="dim small">（已解鎖到第 ${top} 關／共 ${TRAIN_MAX} 關）</span></div>
    <div class="filters">${Array.from({length:top},(_,i)=>i+1).map(i=>`<button class="${i===TRAIN_SEL?"on":""}" onclick="TRAIN_SEL=${i};render()">${i}${i<=best?"✓":""}</button>`).join("")}</div>
    <div class="small">第 ${TRAIN_SEL} 關：${TRAIN_SEL<3?2:3} 隻怪物（每隻約 ❤${ss.maxHp} ⚔${ss.atk}）</div>
    <div class="small" style="color:var(--gold)">勝利：每名參戰角色經驗 +${r.exp}・🪙${r.gold}・10% 機率掉裝備</div>
    <div class="small dim">戰敗沒有懲罰；倒下的角色經驗減半。</div>
  </div>
  <h3>你的隊伍</h3><div class="cardgrid">${SAVE.team.map(id=>cardTile(id,`showCard('${id}')`)).join("")||"<span class='dim'>尚未編隊</span>"}</div>
  <div class="row" style="margin-top:14px"><button class="pri" onclick="startTrain()" ${SAVE.team.length?"":"disabled"}>⚔ 開始修練</button>
  ${top>1?`<button onclick="TRAIN_SEL=${top};render()">跳到最新關卡</button>`:""}</div>`;
}
function startTrain(){
  if(!SAVE.team.length)return;
  const s=TRAIN_SEL,r=trainReward(s),ids=SAVE.team.slice();
  startBattle({title:`練功房 第${s}關`,home:"train",A:ids.map(teamUnit),B:trainFoes(s),
    intro:"鐵籠的門拉開了。",
    resultNote:B=>B.over==="A"?`經驗 +${r.exp}、🪙${r.gold}`:"打不贏就先回去打低一點的關卡吧。",
    onEnd(win,B){
      const notes=[];
      if(win){
        const dead=B.units.filter(u=>u.side==="A"&&!u.alive).map(u=>u.id);
        notes.push(expLine(r.exp,gainExp(ids,r.exp,dead)));
        SAVE.gold+=r.gold;notes.push(`🪙+${r.gold}`);
        if(rnd()<.08){SAVE.charms.stone++;notes.push("💎 撿到突破石 ×1");}
        if(rnd()<.1)notes.push(`🎁 怪物掉下了 <b>${dropGear(s<5?"N":s>=15&&rnd()<.3?"SR":"R")}</b>（已放進裝備）`);
        if(s>trainBest()){SAVE.train.best=s;if(s<TRAIN_MAX)notes.push(`🔓 解鎖第 ${s+1} 關`);}
      }
      save();CUR_B=null;VIEW="train";render();
      if(win)openModal(`<h3>🏋 修練完成</h3><p>${notes.join("<br>")}</p><div class="row"><button class="pri" onclick="closeModal();startTrain()">再打一次</button><button onclick="closeModal()">關閉</button></div>`);
    }});
}

/* ===================== 恐龍蛋專區 ===================== */
// 遠征頁的獨立專區：連續 10 關，每關 5 顆恐龍蛋；打完一關立刻接下一關（同一場戰鬥，血量不回復）。
// 獎勵：10 關全過才有金幣（各區的 gold）；第一區另外擲一次鞋子掉落（DINO_DROP），沒有其他掉落物；每人每天最多領的次數見 DINO_ZONES（用這台裝置的日期計算，跟合作討伐一樣）。
// 強度：血厚、傷害低。要調整就改下面幾個數字（hp／atk 是第 1 關的基礎值，每關再乘 dinoScale）
const DINO_WAVES=10,DINO_EGGS=5,DINO_MAXROUND=1000,DINO_PICS=40; // 各區的獎勵／次數／被動等設定在下面的 DINO_ZONES
// 次數紀錄：第一區存在 SAVE.dino，第二區存在 SAVE.dino2（d＝日期，n＝今天領過獎勵幾次，a＝今天挑戰過幾次）
const dinoKey=z=>z===1?"dino":"dino"+z;
function dinoLeft(z){const Z=DINO_ZONES[z-1],c=SAVE[dinoKey(z)];return c&&c.d===coopToday()?Math.max(0,Z.daily-c.n):Z.daily;}
function dinoTriesLeft(z){const Z=DINO_ZONES[z-1],c=SAVE[dinoKey(z)];return c&&c.d===coopToday()?Math.max(0,Z.tries-(c.a||0)):Z.tries;}
// 通關（領得到獎勵的那一次）擲一次，最多掉一雙鞋子：髒拖鞋 15%、沙灘拖鞋 15%、人化破拖鞋 7%、沒掉 63%
const DINO_DROP=[["slippers",.15],["beachslip",.15],["sadslip",.07]];
function dinoRoll(list){let r=rnd();for(const [k,p] of list){if(r<p)return k;r-=p;}return null;}
MONSTERS.dinoegg={name:"恐龍蛋",emoji:"🥚",r:"R",hp:800,atk:3,def:3,spd:3, // 生命 800（原本 80 的 10 倍）；防禦 3（每點讓每次受到的傷害少 0.7；和生命、攻擊一樣每關乘 dinoScale，再加被動「厚實蛋殼」）
  skill:{name:"孵化震動",cd:3,t:"enemy",kind:"dmg",desc:"造成1.2倍攻擊傷害。",use(B,u,t){hit(B,u,t,1.2);}},
  passive:{name:"厚實蛋殼",desc:"防禦加成依區域與關卡而定（第一區 lv1 +3；第二區 lv2 +4）。"}}; // 戰鬥中實際顯示的名稱與數值見 dinoPassive()
// 第五區最後一關的魔王「寶貝龍」（爆氣前的圖：images/monsters/babydragon.webp；變身後的圖：babydragon_2.webp，pic2:true 時變身後會換圖）
// 強度：原本參考八大魔王的第二支「虛空主宰」（生命 667、攻擊 63、防禦 8、速度 21）再硬一點；後來調整為生命 1800、攻擊 110、防禦 25（速度不變）
MONSTERS.babydragon={name:"寶貝龍",emoji:"🐉",emoji2:"🐲",pic:true,pic2:true,transform:true,r:"SSR",hp:1800,atk:110,def:25,spd:24, // transform：有變身形態（戰鬥卡片會套魔王樣式）；emoji2：變身後的暫用圖
  skill:{name:"龍息灼燒",cd:3,t:"none",kind:"dmg",desc:"對全體敵人各造成0.7倍攻擊傷害，並使其中毒（每回合約4點、持續3回合）。變身成巨龍後改為1倍傷害、毒每回合約9點，冷卻縮短1回合。",
    use(B,u){const p=u.flags.p2;blog(B,p?"🔥 巨龍仰天長嘯，噴出滾燙的龍息！":"🔥 寶貝龍張開嘴，吐出一大口火焰！","bad");const d=Math.max(3,Math.round(stat(u,"atk")*(p?.09:.06)));foes(B,u).forEach(t=>{hit(B,u,t,p?1:.7,{noSpread:true});if(t.alive)poison(B,t,d,3);});}},
  passive:{name:"護蛋本能／巨龍覺醒",desc:"護蛋本能：場上每有 1 顆活著的恐龍蛋，寶貝龍受到的傷害減少 5%（最多減少 20%）。｜巨龍覺醒：生命降到 50% 以下，牠的下一個回合開始時變身成巨龍：回復 30% 最大生命、攻擊 +40%、防禦 +4、速度 +4，清除負面狀態、技能冷卻歸零；變身後不再有護蛋本能。"}};
// 40 張不同的蛋圖（images/monsters/dinoegg1～40.webp），每顆蛋隨機挑一張；素質都和 dinoegg 一樣
for(let i=1;i<=DINO_PICS;i++)MONSTERS["dinoegg"+i]={...MONSTERS.dinoegg,pic:true};
// 第 w 關恐龍蛋被動的顯示內容（戰鬥畫面的提示文字用）
const dinoPassive=(Z,w)=>{const p=Z.pas(w);return {name:"厚實蛋殼"+(p.lv?" lv"+p.lv:""),desc:`防禦+${p.v}。`};};
const dinoScale=w=>1+(w-1)*.35;
// 基礎防禦也隨關卡成長：第 w 關基礎防禦 ＝ round(5 × dinoScale(w))；戰鬥時再加被動
const dinoBaseDef=w=>Math.round(MONSTERS.dinoegg.def*dinoScale(w));
const dinoWave=(w,boss,eggHp,hpMul)=>[...(boss?[{id:boss,stars:1}]:[]),...Array.from({length:boss?DINO_EGGS-1:DINO_EGGS},()=>({id:"dinoegg"+ri(1,DINO_PICS),stars:1,scale:dinoScale(w),def:dinoBaseDef(w)-MONSTERS.dinoegg.def,...(eggHp?{maxHp:eggHp}:hpMul?{maxHp:Math.round(MONSTERS.dinoegg.hp*dinoScale(w)*hpMul)}:{})}))]; // boss：這一關要放的魔王（取代 1 顆蛋，排在最前面）；eggHp：魔王那一關的蛋血量固定為這個數字；hpMul：一般關卡的蛋血量乘這個倍率（攻擊、防禦仍照關卡倍率）
// 區域：都是 10 關、每關 5 顆恐龍蛋；第三到第五區先佔位，還沒有怪物，之後要開放就補上設定並把 open 改成 true
// tries＝每天最多挑戰幾次；gold＝通關金幣；daily＝每天最多領幾次獎勵；pas(w)＝第 w 關恐龍蛋被動「厚實蛋殼」的等級 lv 與防禦加成 v；drop＝通關擲一次鞋子的掉落表（[裝備, 機率]，最多掉一雙）
const DINO_ZONES=[
  {n:"第一區",open:true,tries:10,gold:500,daily:10,drop:DINO_DROP,pasTxt:"lv1 +3",pas:()=>({lv:1,v:3})},
  {n:"第二區",open:true,tries:20,gold:450,daily:20,drop:[["oldslip",.20]],pasTxt:"lv2 +4",pas:()=>({lv:2,v:4})},
  {n:"第三區",open:true,need:{z:2,n:3},tries:20,gold:450,daily:20,drop:[["energyslip",.23]],pasTxt:"lv3 +5",pas:()=>({lv:3,v:5})}, // need＝解鎖條件：第 z 區累計通關 n 次
  {n:"第四區",open:true,need:{z:3,n:3},tries:20,gold:450,daily:20,drop:[["emperorslip",.22]],pasTxt:"lv4 +6",pas:()=>({lv:4,v:6})},  // 第五區暫時不開放：被動、解鎖條件先設好，其他（次數、金幣、掉落）開放時再補
  {n:"第五區",open:true,waves:5,from:6,boss:"babydragon",bossEggHp:960,eggHpMul:.32,tries:40,gold:400,daily:40,need:{z:4,n:3},drop:[["holyboots",.23]],pasTxt:"lv5 +7",pas:()=>({lv:5,v:7})}];
// 各區累計通關次數存在 SAVE.dinoWins（{區號:次數}）；解鎖條件沒達成時回傳目前進度，達成了回傳 null
function dinoLock(z){const Z=DINO_ZONES[z-1];if(!Z.need)return null;const have=(SAVE.dinoWins||{})[Z.need.z]||0;return have>=Z.need.n?null:{have,need:Z.need.n,from:DINO_ZONES[Z.need.z-1].n};}
// 各區的關數與起始關：waves＝這區打幾關（沒寫就是 DINO_WAVES）、from＝第 1 關用原本第幾關的強度（沒寫就是 1）；第五區只打 5 關，強度用原本的第 6～10 關
const dinoN=Z=>Z.waves||DINO_WAVES,dinoOff=Z=>(Z.from||1)-1;
let DINO_ZONE=1;
function viewDino(){
  const z=DINO_ZONES[DINO_ZONE-1],zi=DINO_ZONE,N=dinoN(z),o=dinoOff(z),s=cardStats("dinoegg",1,dinoScale(1+o)),e=cardStats("dinoegg",1,dinoScale(N+o));
  if(z.eggHpMul){s.maxHp=Math.round(s.maxHp*z.eggHpMul);e.maxHp=z.boss&&z.bossEggHp?z.bossEggHp:Math.round(e.maxHp*z.eggHpMul);} // 有調整蛋血量的區域：顯示實際的血量
  const tabs=`<div class="filters">${DINO_ZONES.map((o,i)=>`<button class="${i+1===DINO_ZONE?"on":""}" onclick="DINO_ZONE=${i+1};render()">${o.open&&!dinoLock(i+1)?"":"🔒 "}${o.n}</button>`).join("")}</div>`;
  const lk=dinoLock(zi);
  if(lk)return `<h2>逃殺遠征</h2>${runTabs()}${tabs}
  <div class="panel"><h3 style="margin-top:0">🥚 ${z.n}</h3><p class="dim">🔒 尚未解鎖。需要先通關「${lk.from}」<b>${lk.need}</b> 次（10 關全部通過才算一次，戰敗不算），目前 <b>${lk.have}</b>／${lk.need}。</p>${z.soon?`<p>📅 ${z.soon}。</p>`:""}</div>`;
  if(!z.open)return `<h2>逃殺遠征</h2>${runTabs()}${tabs}
  <div class="panel"><h3 style="margin-top:0">🥚 ${z.n}</h3><p class="dim">🔒 尚未開放。這一區目前還沒有怪物，敬請期待。</p>${z.soon?`<p>📅 ${z.soon}。</p>`:""}</div>`;
  return `<h2>逃殺遠征</h2>${runTabs()}${tabs}
  <div class="panel"><h3 style="margin-top:0">🥚 ${z.n}</h3>
    <p>連續 <b>${N}</b> 關，每關 <b>${DINO_EGGS}</b> 顆恐龍蛋。打完一關<b>馬上接著下一關</b>，中間不會回血，也不能換人。</p>
    <ul class="dim small" style="padding-left:18px;margin:0">
      <li>恐龍蛋血很厚、傷害很低，考驗隊伍的持久力。</li>
      <li>每顆約 ❤${s.maxHp} ⚔${s.atk} 🛡${dinoBaseDef(1+o)+z.pas(1).v}（第 1 關）→ ❤${e.maxHp} ⚔${e.atk} 🛡${dinoBaseDef(N+o)+z.pas(N).v}（第 ${N} 關）。防禦含被動「厚實蛋殼」（${z.pasTxt}）。</li>
      ${z.boss?`<li>最後一關（第 ${N} 關）有魔王「${MONSTERS[z.boss].name}」：${MONSTERS[z.boss].emoji} ❤${MONSTERS[z.boss].hp} ⚔${MONSTERS[z.boss].atk} 🛡${MONSTERS[z.boss].def} ⚡${MONSTERS[z.boss].spd}，帶 ${DINO_EGGS-1} 顆恐龍蛋一起出現。技能「${MONSTERS[z.boss].skill.name}」：${MONSTERS[z.boss].skill.desc}被動「${MONSTERS[z.boss].passive.name}」：${MONSTERS[z.boss].passive.desc}</li>`:""}
      ${z.soon?`<li>📅 ${z.soon}。</li>`:""}
      <li>全隊倒下就結束；戰敗沒有懲罰，也沒有獎勵。</li>
      <li>每天最多挑戰 <b>${z.tries}</b> 次（今天還剩 <b>${dinoTriesLeft(zi)}</b> 次；一開打就算一次，戰敗也算，用完就不能再挑戰）。</li>
      <li>獎勵：<b>${N} 關全部通過</b>可得 🪙${z.gold}，每天最多領 ${z.daily} 次（今天還剩 <b>${dinoLeft(zi)}</b> 次，用這台裝置的日期計算）。</li>
      ${z.drop?`<li>掉落：領到獎勵的那一次還會擲一次鞋子（最多掉一雙）：${z.drop.map(([k,p])=>`${GEAR[k].name} ${Math.round(p*100)}%`).join("、")}。</li>`:"<li>掉落：只有金幣，沒有其他掉落物。</li>"}
    </ul></div>
  <div class="row" style="margin-top:14px"><button class="pri" onclick="startDino(${zi})" ${SAVE.team.length&&dinoTriesLeft(zi)>0?"":"disabled"}>⚔ 開始挑戰</button></div>
  <h3>出戰隊伍</h3><div class="cardgrid">${SAVE.team.map(id=>cardTile(id,`showCard('${id}')`)).join("")||"<span class='dim'>尚未編隊</span>"}</div>`;
}
function startDino(zi){
  zi=zi||DINO_ZONE;const Z=DINO_ZONES[zi-1],K=dinoKey(zi);
  if(!Z.open||dinoLock(zi)||!SAVE.team.length||dinoTriesLeft(zi)<=0)return;
  {const t=coopToday(),c=SAVE[K],same=c&&c.d===t;SAVE[K]={d:t,n:same?c.n:0,a:(same?c.a||0:0)+1};save();} // 開打就記一次挑戰
  const ids=SAVE.team.slice(),N=dinoN(Z),o=dinoOff(Z),waveFor=k=>dinoWave(k+o,k===N&&Z.boss?Z.boss:null,k===N&&Z.boss?Z.bossEggHp:0,Z.eggHpMul),waveTitle=w=>`恐龍蛋專區 ${Z.n} 第 ${w}／${N} 關`;
  startBattle({title:waveTitle(1),home:"run",maxRound:DINO_MAXROUND,bgm:"dino",eggDef:w=>Z.pas(w).v,eggPas:w=>dinoPassive(Z,w),A:ids.map(teamUnit),B:waveFor(1),
    waves:Array.from({length:N-1},(_,i)=>waveFor(i+2)),waveTitle, // 後面的關卡：前一關的蛋全倒，立刻補上下一批
    intro:"一整片恐龍蛋在地上微微晃動……",
    resultNote:B=>B.over==="A"?`${N} 關全部通過！`:`撐到第 ${B.wave} 關倒下了。`,
    onEnd(win,B){
      const n=win?N:B.wave-1;
      let note="";
      if(win){
        SAVE.dinoWins=SAVE.dinoWins||{};SAVE.dinoWins[zi]=(SAVE.dinoWins[zi]||0)+1; // 累計通關次數（解鎖下一區用，不受每日獎勵上限影響）
        if(dinoLeft(zi)>0){
          const t=coopToday(),c=SAVE[K];
          SAVE[K]={d:t,n:(c&&c.d===t?c.n:0)+1,a:c&&c.d===t?c.a||0:0};SAVE.gold+=Z.gold;
          const dk=Z.drop?dinoRoll(Z.drop):null,dg=dk?addGear(dk):null;save();
          note=`<br>🪙+${Z.gold}（今天還可以領 ${dinoLeft(zi)} 次）`+(dg?`<br>🎁 掉落了 <b class="r${GEAR[dk].q}">${qTag(GEAR[dk].q)}${gearName(dg)}</b>（${statStr(gearStats(dg))}，已放進裝備）`:"");
        }else note=`<br><span class="dim">今天的獎勵已經領滿 ${Z.daily} 次了，明天再來。</span>`;
      }
      CUR_B=null;RUN_TAB="dino";VIEW="run";render();
      openModal(`<h3>🥚 恐龍蛋專區 ${Z.n}${win?"・全數通過":""}</h3><p>${win?`${N} 關全部打完了！${note}`:`通過了 ${n}／${N} 關，第 ${B.wave} 關倒下了。`}</p>
        <div class="row"><button class="pri" onclick="closeModal();startDino(${zi})" ${dinoTriesLeft(zi)>0?"":"disabled"}>再挑戰一次${dinoTriesLeft(zi)>0?`（剩 ${dinoTriesLeft(zi)} 次）`:"（今天次數已用完）"}</button><button onclick="closeModal()">關閉</button></div>`);
    }});
}

