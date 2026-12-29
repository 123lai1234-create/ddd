"use strict";
/* ================= 主角章節系統（八方旅人化第 3 期） =================
   8 位主角（團長/偵探/女巫/醫官/獵人/廚師/吸血鬼/黑社會老大）各有第 1 章：
   照裁決③以「故鄉面板場景＋對話演出＋一場定點戰鬥」呈現，不新建地圖。
   入口：旅人小鎮酒館「📖 主角章節」。玩完一章 → chapters[id]=1 並呼叫第 0 期
   joinMember(id) 入隊（編隊未滿自動編入，滿了留在酒館編隊面板待換）。
   第 2/3 章與終章匯流不在本期（第 4 期）。
   進度只寫存檔 v2 既有欄位 chapters（第 0 期已建），不改 key、不改結構。
   章節進行狀態 chapterRun 是暫態（不存檔）：中途重整/離開視同放棄，回選單重開即可。
   定點戰鬥走既有 startBattle＋override 定值（不吃編隊倍率、不動玩法數值）；
   勝敗由 victory()/defeat() 的按鈕回呼 chapterBattleEnd(won) 接回劇情。 */

/* 主角名單（照草案第 1 項挑選順序） */
const PROTAGONISTS = ['leader','detective','witch','medic','hunter','chef','vampire','boss'];

/* 第 1 章腳本：scenes 依序演出。
   {t:'narr', text}＝場景旁白（故鄉面板場景）；{t:'say', who, text}＝角色台詞（頭像＋打字機，沿用 panelMsg）；
   {t:'battle', ids, ov, text}＝定點戰鬥（ov 為 override：hp/pow/shield 定值）。 */
const CHAPTER1 = {
  leader:{ title:'散掉的團', place:'舊營地', scenes:[
    {t:'narr', text:'原野北邊的舊營地，篝火早已冷透。三年前，團長的冒險團就是從這裡走進地城——然後，只剩他一個人走出來。'},
    {t:'say', who:'leader', text:'帳篷還在，旗子也還在……就是人不在了。三年了，我連他們是死是活都不知道。'},
    {t:'narr', text:'營地門口的信箱裡，躺著一封沒有署名的信。郵差說，這封信在驛站壓了三年，今天才有人來問。信上的字跡，是失蹤團員的筆跡——'},
    {t:'say', who:'leader', text:'「我們在地城最深處。來接我們。」……這字跡……是阿誠的。可是阿誠寫字從來不把「深」寫成這樣。有人在學他寫字。'},
    {t:'say', who:'leader', text:'不管你是誰，敢拿我團員的筆跡釣我——那我就上鉤給你看。團，散了可以再聚；人，我一個一個接回來。'},
    {t:'battle', ids:['shade'], ov:{hp:52, pow:10, shield:3}, text:'營地外的樹影裡，一個和「阿誠」一模一樣的人影站了起來——它沒有臉，只有團員的聲音：「團長，你終於來了。」影子先動了手！'},
    {t:'say', who:'leader', text:'影子……連聲音都學得像。地城深處那個東西，這三年就是這樣頂著我團員的臉過活的嗎？'},
    {t:'narr', text:'團長把那封信收進胸口。他決定了：重訪地城，把團找齊——或者，至少把真相帶回來。'}
  ]},
  detective:{ title:'冒名的影', place:'霧橋鎮事務所', scenes:[
    {t:'narr', text:'霧橋鎮，偵探的事務所。最近鎮上怪事連連：好幾位旅人被「自己」目擊在別處犯案，委託雪片般飛進這扇門。'},
    {t:'say', who:'detective', text:'同一個人，同一時間，出現在兩個地方。不是分身術——是有人在借別人的臉做事。借臉的人，通常最怕被借的那個人親自找上門。'},
    {t:'narr', text:'門被推開。今天最大的一位委託人走了進來——黑社會老大本人。（這一幕，老大那邊的故事也會講到。）'},
    {t:'say', who:'boss', text:'偵探，我長話短說。昨天「我」去地城收了保護費，可我整天都在打牌。有人頂著我的名號壞我的規矩——幫我把那個冒牌貨揪出來，價錢你開。'},
    {t:'say', who:'detective', text:'有意思。連老大都被冒名……這案子我接了。所有冒名事件的源頭，都指向同一個地方：地城深處。'},
    {t:'battle', ids:['assassin'], ov:{hp:50, pow:10, shield:3}, text:'話還沒說完，事務所的窗被撞破——一個蒙面刺客翻窗而入，刀直指委託的卷宗！有人不想讓這件案子被接下。'},
    {t:'say', who:'detective', text:'滅口的人來得這麼快，說明我們踩到痛處了。真相只有一個——而它就躲在地城裡，頂著別人的臉。'},
    {t:'narr', text:'偵探把卷宗鎖進抽屜，放大鏡和短刀一起帶上。他要親自去會一會那個「影」。'}
  ]},
  witch:{ title:'三系的代價', place:'北境魔女之塔', scenes:[
    {t:'narr', text:'北境，魔女之塔。女巫的法術有個代價：每施放一次，就忘掉一段記憶。她把重要的事都寫在塔裡的筆記本上——包括自己的名字寫法。'},
    {t:'say', who:'witch', text:'冰、火、雷，三系我都使得出來。代價是……昨天晚餐吃了什麼，我已經想不起來了。筆記本說，魔力是從地城深處借來的。借東西，總要還的。'},
    {t:'narr', text:'塔裡的空氣變冷了。守塔的舊友站在樓梯口，眼睛是空的——暗影順著塔的魔力迴路爬了上來，附在她身上。'},
    {t:'say', who:'witch', text:'小霙？……不對，你不是她。她不會連影子都沒有。從她的身體裡——滾出來！'},
    {t:'battle', ids:['witch'], ov:{hp:55, pow:11, shield:3}, text:'被附身的守塔人抬起手，三系法術在塔裡亂竄——那是女巫自己的招式，被影子偷學去的！'},
    {t:'say', who:'witch', text:'小霙沒事，只是睡著了……呼。影子是從地城那邊順著魔力爬過來的。源頭不斷，我忘掉的只會越來越多。'},
    {t:'say', who:'witch', text:'在我忘光之前，我要去地城問個明白：這份魔力，到底是誰的。筆記本帶著，記憶丟了就翻——走吧。'},
    {t:'narr', text:'女巫鎖上塔門下山。她不知道的是：關於「影」的真正來歷，全世界只有她的筆記本，記得一半。'}
  ]},
  medic:{ title:'疫病的村子', place:'疫病村', scenes:[
    {t:'narr', text:'小鎮旁的村子爆發了怪病：病人都是影子先病倒——影子發黑、扭曲，本體才跟著倒下。醫官是唯一敢進村的人。'},
    {t:'say', who:'medic', text:'脈象很穩，體溫也正常……可是他的影子在發抖。行醫這麼多年，我第一次遇到「影子生的病」。這不是傳染病，是汙染。'},
    {t:'narr', text:'醫官沿著病人的發病順序查到村口的水井。井水清澈見底，井底卻有一團不屬於任何人的影子，慢慢蠕動。'},
    {t:'say', who:'medic', text:'病源在井裡。村裡的水全是從這口井打的——影子先喝了「病」，人才跟著倒下。要治本，得找到汙染的源頭，還有只長在地城寶物房的藥材。'},
    {t:'battle', ids:['geneFreak'], ov:{hp:55, pow:10, shield:3}, text:'井底的黑影猛然膨脹，扭曲成一團不斷變形的怪物——汙染凝聚成的東西，朝醫官撲了過來！'},
    {t:'say', who:'medic', text:'打散它只能治標。井先封起來，病人我先用藥穩住……剩下的，要去地城把源頭和藥材一起帶回來。'},
    {t:'narr', text:'醫官把最後一包藥分給病人，背起藥箱。村子的病，繫在地城最深處——他得出發了。'}
  ]},
  hunter:{ title:'最後的獵物', place:'獵人峽谷', scenes:[
    {t:'narr', text:'獵人峽谷。這幾天，峽谷的野獸像被什麼追趕一樣，集體往地城方向遷徙。獵人循著足跡追了三天，追到獸群的頭領。'},
    {t:'say', who:'hunter', text:'足跡很亂，隊形卻沒散——牠們不是在覓食，是在逃。逃的方向偏偏是地城。能把整谷野獸嚇成這樣的東西，我只聽過一個傳聞。'},
    {t:'narr', text:'前方傳來咆哮。獸群的頭領轉過身來——那是獵人多年前放走的一頭舊獵物。它的影子，正從本體身上緩緩剝離，像一件不合身的衣服。'},
    {t:'say', who:'hunter', text:'影子……自己脫下來了？老夥計，你不是發狂，你是被那團影子騎著跑。別動，我幫你把它打下來——用箭。'},
    {t:'battle', ids:['janitor','fatty'], ov:{hp:40, pow:9, shield:2}, text:'被暗影附身的獸群頭領帶著兩隻發狂的野獸回頭衝鋒！獵人搭箭——這一戰，要打的是影子，不是野獸。'},
    {t:'say', who:'hunter', text:'好了，老夥計，影子散了，你自由了……嗯？那邊的草叢裡，有人類的腳印——三年前失蹤的那支冒險團，走的也是這條路。團長要是知道，一定會想看看這個。'},
    {t:'narr', text:'獵人記下了腳印的位置，往地城方向走去。獸群遷徙的謎，答案在最深處。'}
  ]},
  chef:{ title:'傳說中的香味', place:'香味港餐廳', scenes:[
    {t:'narr', text:'香味港，廚師的餐廳。今天店裡來了一位自稱美食評論家的客人，點了滿桌菜，只吃一口就掀了桌子。'},
    {t:'say', who:'chef', text:'嫌我的菜沒靈魂？好大的口气。你倒是說說，什麼叫有靈魂的菜——我這輩子最聽不得別人糟蹋「吃」這件事。'},
    {t:'narr', text:'評論家冷笑著留下一張食譜殘頁：「傳說中的影菇，只長在地城。做不出那道菜，你的店，就不配叫餐廳。」說完揚長而去——走路沒有影子。'},
    {t:'say', who:'chef', text:'沒有影子的人來砸我的場……殘頁上的字跡是真的老饕筆法。這道菜，我還真想做做看。影菇是吧？我親自去產地問清楚！'},
    {t:'battle', ids:['fatty'], ov:{hp:48, pow:9, shield:2}, text:'廚師追出店門，評論家留下的「隨行食客」堵住了巷口——原來砸場只是前菜，對方早備好了打手！'},
    {t:'say', who:'chef', text:'打手都請了，看來有人很怕我去地城。怕我去，我就偏要去。圍裙不解了——這趟，穿著它出發。'},
    {t:'narr', text:'廚師把食譜殘頁貼在廚房牆上，捲起袖子。傳說中的香味，要從地城最深處飄出來了。'}
  ]},
  vampire:{ title:'被偷走的城堡', place:'古堡外圍', scenes:[
    {t:'narr', text:'地城深處的古堡，原本是吸血鬼的家。他沉睡了一百年醒來，發現門口掛了新招牌，還有人在收過路費。'},
    {t:'say', who:'vampire', text:'一百年。我不過睡了一百年。我的城堡、我的王座、我的酒窖——現在坐在上面的那個東西，連請柬都不發，就住了進來。貴族的優雅，快碎完了。'},
    {t:'narr', text:'吸血鬼從自家密道潛回外圍。巡邏的僕人走過——臉還是那張臉，腳下卻没有影子。全堡的僕人，都被影子頂替了。'},
    {t:'say', who:'vampire', text:'頂替我的僕人，坐我的王座，收我的過路費……很好。這位「新主人」，我要親自去拜訪他——走正門。'},
    {t:'battle', ids:['vampire'], ov:{hp:55, pow:11, shield:3}, text:'一位被頂替的老管家攔住去路，動作和吸血鬼一模一樣——影子連主人的招式都偷了去！'},
    {t:'say', who:'vampire', text:'學得再像，也只是影子。管家，委屈你先睡一覺。等我把城堡拿回來，再慢慢叫醒你們。'},
    {t:'narr', text:'吸血鬼整了整領結，走向王座廳的方向。這座城堡的地主，回來了。'}
  ]},
  boss:{ title:'冒牌貨', place:'地下街', scenes:[
    {t:'narr', text:'地下街，黑社會老大的地盤。小弟連滾帶爬地衝進來，臉色比見鬼還難看。（這一幕，偵探那邊的故事也會講到。）'},
    {t:'say', who:'boss', text:'慌什麼？天塌下來有我頂著。……你說什麼？昨天「我」去地城收保護費？我昨天整天在打牌，你們幾個都在場。'},
    {t:'narr', text:'小弟掏出一張收據，簽名、印章、用詞，全是老大的規格——只有一處不對：收據上沒有影子沾過的痕跡，乾淨得不像話。'},
    {t:'say', who:'boss', text:'頂著我的名號、壞我的規矩，還學得這麼像。這件事，不能讓小弟去送死。我先去委託那個偵探，然後——親自去收帳。'},
    {t:'battle', ids:['berserker'], ov:{hp:58, pow:11, shield:3}, text:'老大剛走出地下街，冒牌貨派來的收帳打手就堵住了路口——對方想在真老大出門前，先把「真貨」處理掉！'},
    {t:'say', who:'boss', text:'派打手來堵我？表示那個冒牌貨心虛了。影子，學我學得很像嘛——等我走到你面前，你最好還笑得出來。'},
    {t:'narr', text:'黑社會老大把收據折好放進口袋。欠他交代的那個東西，在地城最深處等著他去收帳。'}
  ]}
};

/* ---------- 章節狀態 ---------- */
let chapterRun = null;   // {id, idx, replay, awaitBattle} 暫態，不存檔
function chapterDone(id){ return !!(P && P.chapters && P.chapters[id]>=1); }
function chapterProgress(){ return PROTAGONISTS.filter(id=>chapterDone(id)).length; }

/* ---------- 章節選單（酒館） ---------- */
function openChapters(){
  if(!P) return;
  if(!P.chapters) P.chapters = {};
  const rows = PROTAGONISTS.map(id=>{
    const ch = CHAPTER1[id], done = chapterDone(id);
    const joined = !!(P.members[id] && P.members[id].joined);
    const st = done ? '✅ 第 1 章完成'+(joined?'・已入隊':'') : ('未開始・舞台：'+ch.place+(joined?'・已入隊（可先玩本章）':''));
    const btn = done
      ? '<button class="btn small ghost" data-ch="replay" data-id="'+id+'">回顧</button>'
      : '<button class="btn small" data-ch="start" data-id="'+id+'">開始</button>';
    return '<div class="pmrow"><img src="'+AVA+id+'.webp" alt="">'+
      '<div class="inf"><div class="nm">'+NAME[id]+'「'+ch.title+'」</div>'+
      '<div class="st">'+st+'</div></div>'+btn+'</div>';
  }).join('');
  openPanel('<h3>📖 主角章節（酒館）</h3>'+
    '<div class="msg">八位主角各有自己的第 1 章（故鄉事件）。\n玩完一章，該主角就會入隊；編隊未滿時自動編入，滿了可在編隊面板換人。\n可愛男孩是匯流主角：他的序章就是你正在走的這趟旅程。\n進度：'+chapterProgress()+'／8 章完成</div>'+
    rows+
    '<div class="rowbtns"><button class="btn small" data-ch="back">回小鎮</button></div>');
  $('#panel').querySelectorAll('[data-ch]').forEach(b=>{ b.onclick=()=>{
    const act=b.dataset.ch, id=b.dataset.id;
    if(act==='back'){ closePanel(); openTown(); return; }
    startChapter(id, act==='replay');
  }; });
}

/* ---------- 章節演出 ---------- */
function startChapter(id, replay){
  if(!P || !CHAPTER1[id] || battle.active) return false;
  chapterRun = { id:id, idx:0, replay:!!replay, awaitBattle:false };
  chapterNext();
  return true;
}
function chapterNext(){
  const run = chapterRun; if(!run) return;
  const ch = CHAPTER1[run.id];
  if(run.idx >= ch.scenes.length){ finishChapter(); return; }
  const s = ch.scenes[run.idx++];
  if(s.t==='battle'){
    if(run.replay){
      panelMsg('📖 '+ch.title, '（回顧模式：當時的那一場戰鬥，已經打完了。）',
        [{label:'▶ 下一步', fn:chapterNext}], {avatar:run.id});
      return;
    }
    panelMsg('⚔️ '+ch.title, s.text,
      [{label:'⚔️ 迎戰！', fn:()=>{ if(chapterRun) chapterRun.awaitBattle = true; startBattle(s.ids, {override:s.ov||null}); }}],
      {avatar:run.id});
    return;
  }
  if(s.t==='say'){
    panelMsg(NAME[s.who], s.text, [{label:'▶ 下一步', fn:chapterNext}], {avatar:s.who});
  } else {
    panelMsg('📖 '+ch.place, s.text, [{label:'▶ 下一步', fn:chapterNext}], {avatar:run.id});
  }
}
/* 定點戰鬥結束回呼（victory/defeat 的按鈕處理器呼叫）：勝利續演、敗北中止本章（進度不寫，可重開） */
function chapterBattleEnd(won){
  if(!chapterRun || !chapterRun.awaitBattle) return;
  chapterRun.awaitBattle = false;
  if(won){ chapterNext(); return; }
  const id = chapterRun.id; chapterRun = null;
  panelMsg('📖 '+CHAPTER1[id].title, '這一章沒能走完……（全隊已在小鎮休整）\n回酒館的章節選單，可以重新開始這一章。',
    [{label:'📖 回章節選單', fn:openChapters}, {label:'回小鎮', fn:openTown}], {avatar:id});
}
/* 章節完成：第 1 章標記＋入隊觸發（本期核心） */
function finishChapter(){
  const run = chapterRun; if(!run) return;
  const id = run.id; chapterRun = null;
  if(run.replay){
    panelMsg('📖 '+CHAPTER1[id].title, '回顧結束。',
      [{label:'📖 回章節選單', fn:openChapters}, {label:'回小鎮', fn:openTown}], {avatar:id});
    return;
  }
  const wasJoined = !!(P.members[id] && P.members[id].joined);
  P.chapters[id] = 1;
  let joinMsg;
  if(!wasJoined){
    joinMember(id);                       // 第 0 期 API：入隊等級＝領隊 Lv−1（下限 1）
    const inParty = addToParty(id);       // 編隊未滿自動編入；滿了回 false，留在編隊面板待換
    joinMsg = '🎉 '+NAME[id]+' 加入了旅團！（入隊 Lv'+P.members[id].lv+(inParty?'，已編入隊伍':'，編隊已滿——在酒館「👥 編隊」面板可以換他入隊')+'）';
  } else if(!P.party.includes(id) && addToParty(id)){
    joinMsg = NAME[id]+' 已編入隊伍。';
  } else {
    joinMsg = NAME[id]+' 的第 1 章完成了。';
  }
  saveGame(); updateHUD();
  panelMsg('🎉 第 1 章完成', CHAPTER1[id].title+'——這一章走完了。\n'+joinMsg+'\n主角第 1 章進度：'+chapterProgress()+'／8。',
    [{label:'📖 回章節選單', fn:openChapters}, {label:'回小鎮', fn:openTown}], {avatar:id});
}

/* ---------- 測試鉤子（章節） ---------- */
if(window.__TV){
  window.__TV.chapterState = ()=>({ chapters: JSON.parse(JSON.stringify(P ? (P.chapters||{}) : {})),
    progress: P ? chapterProgress() : 0,
    run: chapterRun ? {id:chapterRun.id, idx:chapterRun.idx, replay:chapterRun.replay, awaitBattle:chapterRun.awaitBattle} : null });
  window.__TV.startChapter = (id)=> startChapter(id, false);
  window.__TV.chapterNext = ()=> chapterNext();
}
