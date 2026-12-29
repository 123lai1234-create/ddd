"use strict";
/* ================= Boss 設計圖鑑（遊戲加強第 2 項） =================
   呈現層：數值即時讀 ENEMIES／BOSS_DEF／JOBS（與實戰同一份資料，不另存副本）；
   速度／範圍／屬性定位／設計概念是設計卡欄位，不影響戰鬥平衡。 */
const BOSS_CARDS = [
  { id:'boss', tier:'魔王', cat:'人物', attr:'🌑 暗影／屏障・雙段連擊', speed:'快', range:'全場（暗器遠程＋衝刺近戰）',
    appear:'終章・王座廳／主線地城深處王座',
    concept:'頂著黑社會老大的臉、坐在王座上的「影」。盾厚達 9 層，只能用弱點屬性一下一下敲；本尊的招式牠全學了去，還學得更狠。' },
  { id:'shade', tier:'菁英', cat:'怪物', attr:'🌑 暗／高速襲殺', speed:'極快', range:'近戰',
    appear:'第 1 章・團長線／第 2 章・女巫線／第 3 章・團長線／地城菁英',
    concept:'沒有臉、只有別人聲音的影子。學誰像誰，出手永遠比本尊快一步——因為牠不需要猶豫。' },
  { id:'assassin', tier:'菁英', cat:'人物', attr:'🔪 匕首・毒／爆發', speed:'極快', range:'近戰',
    appear:'第 1・2・3 章・偵探線／地城菁英',
    concept:'冒牌貨身邊的滅口者。刀上餵毒，第一刀不致命——致命的是你發現中毒時，已經太遲了。' },
  { id:'witch', tier:'菁英', cat:'人物', attr:'❄️🔥⚡ 冰・火・雷／三系輪替', speed:'中', range:'遠程（法術・全場）',
    appear:'第 1 章・女巫線／第 3 章・女巫線／地城菁英',
    concept:'被影子偷學去的三系法術。冰、火、雷輪流敲門，只用單一屬性防禦的人，第二系就會倒下。' },
  { id:'geneFreak', tier:'菁英', cat:'怪物', attr:'🌑 暗／爆發・變形', speed:'中', range:'中距離（觸手）',
    appear:'第 1・2・3 章・醫官線／地城菁英',
    concept:'汙染凝聚成的變形體，沒有固定形狀。打散了還會重聚——唯有火與光，能把汙染燒乾淨。' },
  { id:'vampire', tier:'菁英', cat:'怪物', attr:'🌑 暗／吸血續戰', speed:'快', range:'近戰',
    appear:'第 1・2・3 章・吸血鬼線／地城菁英',
    concept:'被影子操縱的老管家，連主人的招式都學了去。牠咬你一口，就補回一口——拖得越久越難纏。' },
  { id:'berserker', tier:'菁英', cat:'人物', attr:'🔱 槍／狂怒連擊', speed:'中', range:'中距離（長槍橫掃）',
    appear:'第 1 章・老大線／第 2 章・老大線／第 3 章・廚師線、老大線／地城菁英',
    concept:'冒牌貨的收帳打手與副手。怒氣就是燃料，槍尖所指之處沒有退路——包括他自己的。' },
  { id:'hunter', tier:'菁英', cat:'人物', attr:'🏹 弓／遠程狙擊', speed:'中', range:'遠程（弓・全場）',
    appear:'第 3 章・獵人線／地城菁英',
    concept:'冒牌獵人的箭總是先到一步。學了他的箭路與足跡，唯獨學不到他放走獵物的那份手下留情。' }
];
function bdDef(id){ return id==='boss' ? BOSS_DEF : ENEMIES[id]; }
/* 顯示名與 makeEnemy 相同組法：BOSS_DEF 自帶 name；菁英＝前綴（失控的）＋NAME */
function bdName(id){ const d = bdDef(id); return id==='boss' ? d.name : (d.pre||'')+NAME[id]; }
/* 4 人編隊實戰 HP：與 partyHpMul 相同公式（Boss ×18、菁英 ×3.25），僅供卡片顯示 */
function bdPartyHp(id, hp){ return Math.round(hp * (id==='boss' ? (1 + 17*3/3) : (1 + 0.75*3))); }
function bdSkillFx(s){
  const mul=s[2], hits=s[3], sp=s[4], type=s[5];
  let fx;
  if(type==='heal') fx='回復 ×'+mul;
  else if(type==='drain') fx='傷害 ×'+mul+'，並吸取生命回復';
  else fx='傷害 ×'+mul;
  if(hits>1) fx+='・'+hits+' 段';
  fx+='・耗 SP '+sp;
  return '<div class="bd-skill">'+ATTR_ICON[s[1]]+' <b>'+s[0]+'</b> <span class="fx">'+fx+'</span></div>';
}
function bdBossSkills(){
  return '<div class="bd-skill">🗡️ <b>衝刺連擊</b> <span class="fx">Boss 戰 30% 機率發動・傷害 ×1.5</span></div>'+
         '<div class="bd-skill">🔪 <b>暗器連擲</b> <span class="fx">Boss 戰 20% 機率發動・傷害 ×0.7 的遠程暗器</span></div>'+
         '<div class="bd-skill">🌑 <b>九層影盾</b> <span class="fx">盾 9 層：以弱點屬性命中扣盾，破防後才能打出全額傷害</span></div>';
}
function openBossDex(){
  const body = document.getElementById('bdBody');
  body.innerHTML = '<p class="bd-sub">盤據地城的強敵設計檔案：數值與實戰相同（HP 顯示基礎值／4 人編隊實戰值），速度與範圍是設計卡欄位。點一隻看完整設計卡。</p>' +
    BOSS_CARDS.map(c=>{
      const d = bdDef(c.id);
      return '<button class="bd-row'+(c.id==='boss'?' boss':'')+'" data-bd="'+c.id+'" type="button">'+
        '<img src="'+AVA+c.id+'.webp" alt="">'+
        '<span class="inf"><span class="nm">'+bdName(c.id)+'</span>'+
        '<span class="at" style="display:block">'+c.attr+'｜分類：'+c.cat+'</span></span>'+
        '<span class="bd-tag'+(c.id==='boss'?'':' elite')+'">'+c.tier+'</span></button>';
    }).join('');
  document.getElementById('bossDex').classList.add('on');
  body.querySelectorAll('[data-bd]').forEach(b=>{ b.onclick=()=>showBossCard(b.dataset.bd); });
}
function showBossCard(id){
  const c = BOSS_CARDS.find(x=>x.id===id); if(!c) return;
  const d = bdDef(id);
  const weak = d.weak.map(a=>ATTR_ICON[a]+ATTRS[a]).join('、');
  const skills = id==='boss' ? bdBossSkills() : JOBS[id].skills.map(bdSkillFx).join('');
  const body = document.getElementById('bdBody');
  body.innerHTML =
    '<div class="bd-card'+(id==='boss'?' boss':'')+'">'+
      '<div class="bd-top"><img src="'+AVA+id+'.webp" alt="">'+
        '<div><div class="nm">'+bdName(id)+'</div>'+
        '<div class="attr">'+c.attr+'</div>'+
        '<div class="meta">分類：'+c.cat+'｜階級：'+c.tier+'<br>出現：'+c.appear+'</div></div></div>'+
      '<div class="bd-stats">'+
        '<div><span>體力 HP</span><b>'+d.hp+'（編隊 '+bdPartyHp(id, d.hp).toLocaleString()+'）</b></div>'+
        '<div><span>攻擊</span><b>'+d.pow+'</b></div>'+
        '<div><span>盾</span><b>'+d.shield+' 層</b></div>'+
        '<div><span>速度</span><b>'+c.speed+'</b></div>'+
        '<div class="wide"><span>範圍</span><b>'+c.range+'</b></div>'+
        '<div class="wide"><span>弱點</span><b>'+weak+'</b></div>'+
        '<div><span>經驗</span><b>'+d.exp+'</b></div>'+
        '<div><span>金幣</span><b>'+d.gold+' G</b></div>'+
      '</div>'+
      '<div class="bd-sec"><h4>技能組</h4>'+skills+'</div>'+
      '<div class="bd-sec"><h4>設計概念</h4><div class="bd-note">'+c.concept+'</div></div>'+
    '</div>'+
    '<button class="btn bd-back" id="bdBack" type="button">← 回 Boss 列表</button>';
  document.getElementById('bossDex').classList.add('on');
  document.getElementById('bdBack').onclick = openBossDex;
  const sheet = document.querySelector('#bossDex .bd-sheet'); if(sheet) sheet.scrollTop = 0;
}
function closeBossDex(){ document.getElementById('bossDex').classList.remove('on'); }
document.getElementById('bdClose').addEventListener('click', closeBossDex);
document.getElementById('bossDex').addEventListener('click', e=>{ if(e.target.id==='bossDex') closeBossDex(); });
const bdTitleBtn = document.getElementById('btnBossDex');
if(bdTitleBtn) bdTitleBtn.addEventListener('click', openBossDex);
