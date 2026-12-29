"use strict";
/* ================= 八方旅人化第 4 期：主角劇情補完＋支線補完 =================
   內容：8 主角第 2 章（兩兩交會）＋第 3 章（地城前哨）＋終章匯流（王座廳）；
   其餘 37 隻一句話小支線（旅人委託板）；道具夥伴 6 隻收服觸發＋主動技能 UI。
   進度沿用存檔 v2 欄位：chapters[id] 擴充為 0|1|2|3（第 3 期只寫到 1，語意相容）；
   委託/終章旗標寫 flags.side／flags.finaleDone（ensurePathState 已補預設）。
   演出機 storyRun 與第 3 期 chapterRun 並行（暫態不存檔）；勝敗回呼以包裝方式
   串接第 3 期的 chapterBattleEnd，Boss 勝利則包裝 showEnding 接終章尾聲。
   定點戰鬥一律走既有 startBattle＋override 定值，不動玩法數值與戰鬥系統。 */

/* ---------- 第 2 章（兩兩交會：團長×獵人／偵探×老大／女巫×吸血鬼／醫官×廚師） ---------- */
const CHAPTER2 = {
  leader:{ title:'峽谷的腳印', place:'獵人峽谷', scenes:[
    {t:'narr', text:'團長照著那封偽造信的線索，先繞到獵人峽谷——獵人說，他在這裡見過「人類的腳印」，而且是三年前的。'},
    {t:'say', who:'hunter', text:'團長？你也查到這裡來了。看這串腳印——步幅、磨損、落地的方式，是受過訓練的冒險團走法。三年前那支失蹤的團，走的就是這條路。'},
    {t:'say', who:'leader', text:'阿誠的左腳有舊傷，落地會淺一點……就是這個！他們真的往地城去了，而且是自己走的，不是被拖走的。'},
    {t:'narr', text:'兩人沿著腳印追到峽谷深處。腳印在一處獸群巢穴前消失——巢裡的野獸，眼睛全是空的。'},
    {t:'battle', ids:['janitor','fatty'], ov:{hp:62, pow:11, shield:3}, text:'被暗影附身的獸群從巢穴裡衝了出來！獵人搭箭、團長拔劍——背靠背，迎戰！'},
    {t:'say', who:'hunter', text:'打完這一場，我跟你走。獸群往地城跑、團員往地城走——答案只有一個地方。'},
    {t:'say', who:'leader', text:'好。散掉的線，一條一條接回來。獵人，歡迎歸隊——雖然你本來就不在我的團裡。（笑）'},
    {t:'narr', text:'峽谷的風把腳印吹淡了，但方向已經刻在兩個人心裡：地城前哨，就在前方。'}
  ]},
  hunter:{ title:'團員的足跡', place:'獵人峽谷', scenes:[
    {t:'narr', text:'獵人回到峽谷，繼續追那串三年前的人類腳印。追到一半，他發現有人跟他走同一條路——是團長本人。'},
    {t:'say', who:'leader', text:'獵人？這串腳印……你也在追這個？左腳落地淺的那個，是我失蹤的團員阿誠。'},
    {t:'say', who:'hunter', text:'果然。我就說這走法不像獵戶、也不像盜賊。他們是自己走進地城的，隊形沒亂——是被人「請」進去的。'},
    {t:'narr', text:'話音未落，峽谷兩側傳來咆哮。被附身的獸群頭領帶著手下，把兩人堵在峽谷最窄處。'},
    {t:'battle', ids:['fatty','janitor'], ov:{hp:62, pow:11, shield:3}, text:'獸群從兩側夾擊！獵人與團長第一次並肩——箭與劍，封住峽谷！'},
    {t:'say', who:'hunter', text:'……你的劍，比傳聞中還穩。團長，你的團員我幫你追到底。獸群遷徙的謎和團的失蹤，是同一條線。'},
    {t:'narr', text:'獵人在地圖上標下最後一段足跡的方向：穿過前哨，就是王座廳。'}
  ]},
  detective:{ title:'設局', place:'霧橋鎮事務所', scenes:[
    {t:'narr', text:'偵探與老大聯手了。計畫很簡單：放出消息，說真老大要在驛站交一筆「保護費」——冒牌貨絕對忍不住來收自己的錢。'},
    {t:'say', who:'boss', text:'用我當餌，虧你想得出來。偵探，要是那冒牌貨沒來呢？'},
    {t:'say', who:'detective', text:'牠一定會來。冒名者最怕的，就是正主站出來——牠不來，謠言就破了；牠來，就進了我的局。腳步聲……來了。'},
    {t:'narr', text:'驛站的門被推開。一個和老大一模一樣的人走了進來，連走路的節奏都分毫不差——只有腳下，乾乾淨淨，沒有影子。'},
    {t:'battle', ids:['assassin'], ov:{hp:70, pow:12, shield:4}, text:'冒牌貨察覺中計，身邊的滅口刺客搶先動手！偵探吹了聲口哨——老大從暗處走了出來。'},
    {t:'say', who:'detective', text:'跑了一個……但牠逃跑時掉了一樣東西：王座廳的鑰匙拓印。牠的老巢，就在地城最深處，證據齊了。'},
    {t:'say', who:'boss', text:'偵探，你這腦袋值這個價。走吧，去把「我」抓回來。'},
    {t:'narr', text:'設局成功。偵探把拓印收進卷宗——終章的證據鏈，只差最後一環。'}
  ]},
  boss:{ title:'放餌', place:'地下街', scenes:[
    {t:'narr', text:'老大回到地下街，當著所有小弟的面宣布：三天後，他要親自去驛站交一筆保護費。消息像風一樣刮了出去。'},
    {t:'say', who:'boss', text:'你們幾個，臉別繃那麼緊。放餌這種事，要演得像真的——我就是要那個冒牌貨知道：正主，來了。'},
    {t:'narr', text:'驛站。當天，「老大」準時出現——是另一個老大。真老大從樑上翻下來，落在他面前。兩個老大，四目相對。'},
    {t:'say', who:'boss', text:'學得像嗎？我問你——學、得、像、嗎？……派打手？沒種的東西。'},
    {t:'battle', ids:['berserker'], ov:{hp:75, pow:12, shield:4}, text:'冒牌貨轉身就逃，留下的收帳打手狂吼著撲上來——這一場，真老大親自動手！'},
    {t:'say', who:'detective', text:'（從暗處現身）拓印到手，證據齊了。老大，你這餌，下得比我想的還漂亮。'},
    {t:'say', who:'boss', text:'哼。走吧偵探。去王座廳，把欠我的，一次收清。'},
    {t:'narr', text:'地下街那晚多了一句新的規矩：老大的名號，從今以後只有一個人能用。'}
  ]},
  witch:{ title:'長生者的茶會', place:'古堡外圍', scenes:[
    {t:'narr', text:'女巫循著魔力迴路來到古堡外圍，在斷牆邊遇見了吸血鬼。兩個活得比誰都久的人，在月光下開了一場茶會。'},
    {t:'say', who:'vampire', text:'魔女之塔的女巫？我這堡裡一百年前還留著妳的茶杯。……妳的魔力，也是從這座地城「借」的吧。'},
    {t:'say', who:'witch', text:'你也感覺到了？借來的東西要還，我的是記憶，你的是……家。我們兩個，都是被那團影子賒帳的人。'},
    {t:'say', who:'vampire', text:'我睡前把影子都收得好好的。醒來才知道——影子這種東西，放久了，會自己長出心思。'},
    {t:'battle', ids:['shade'], ov:{hp:68, pow:12, shield:4}, text:'茶還沒喝完，斷牆的影子自己立了起來——一團有心思的暗影，聽見了不該聽的話！'},
    {t:'say', who:'witch', text:'牠怕我們把話說完……表示我們說對了。吸血鬼，等我走完前哨，我把「影的來歷」完整拼給你聽。'},
    {t:'narr', text:'茶涼了，月亮還在。兩個長生者約好：在王座廳門前，把帳一次算清。'}
  ]},
  vampire:{ title:'密道裡的客人', place:'古堡密道', scenes:[
    {t:'narr', text:'吸血鬼帶女巫走自家密道——這條路連影子都不知道。密道牆上，還刻著他一百年前留下的酒窖清單。'},
    {t:'say', who:'vampire', text:'這條密道直通王座廳前廳。當年修來避稅的，現在拿來避影子——也算物盡其用。'},
    {t:'say', who:'witch', text:'你的城堡，魔力迴路全被影子接管了。難怪牠學誰像誰——牠就住在大家的影子隔壁，聽了一百年的牆角。'},
    {t:'narr', text:'密道深處傳來拖沓的腳步聲。一個被頂替的老僕人攔在路口，動作——是吸血鬼的動作。'},
    {t:'battle', ids:['vampire'], ov:{hp:72, pow:12, shield:4}, text:'影子操縱的老僕人使出主人的招式！吸血鬼整了整袖口：「那就讓正主，親自糾正你。」'},
    {t:'say', who:'vampire', text:'密道還能用。終章那天，走不走密道，讓大家自己挑——這是地主的待客之道。'},
    {t:'narr', text:'吸血鬼把密道鑰匙收回口袋。王座廳的門，他要親手推開。'}
  ]},
  medic:{ title:'補湯與藥方', place:'疫病村', scenes:[
    {t:'narr', text:'醫官帶著藥箱回到疫病村，正好遇上廚師——他聽說了怪病，扛著一鍋補湯就來了。'},
    {t:'say', who:'chef', text:'醫官！藥我不懂，但病人要吃飯。我的補湯能壓住發冷——你治病，我管飯，分工！'},
    {t:'say', who:'medic', text:'（把脈）……體溫回升了。廚師，你這鍋湯不只是飯——影菇的近親在裡面，剛好能暫時壓住影子汙染。'},
    {t:'narr', text:'話剛說完，村口的水井又冒出黑氣——汙染凝聚體聽見了「壓制」兩個字，先發制人。'},
    {t:'battle', ids:['geneFreak'], ov:{hp:72, pow:12, shield:4}, text:'井底的汙染凝聚體再度膨脹！醫官的藥粉與廚師的火焰，一起迎了上去！'},
    {t:'say', who:'chef', text:'壓得住一時，壓不住一世。醫官，寶物房那味藥材，我陪你去拿——順路，我也找我的影菇。'},
    {t:'say', who:'medic', text:'成交。藥方加食譜——這村子，有救了。'},
    {t:'narr', text:'那晚，疫病村的病人都喝上了熱湯。醫官在藥方背面，寫下了寶物房的位置。'}
  ]},
  chef:{ title:'試菜', place:'香味港餐廳', scenes:[
    {t:'narr', text:'廚師把醫官請到餐廳後廚。他要試一道新菜：用影菇近親的食材，配出能壓住影子汙染的補湯。'},
    {t:'say', who:'chef', text:'醫官，嘗嘗。這湯要是成了，疫病村的人就多一分力氣等我們回來。做菜和配藥，一個道理：火候，就是分寸。'},
    {t:'say', who:'medic', text:'……有效。脈象穩了，影子的躁動也退了。但這只是壓制——真正的藥材，還在地城寶物房。'},
    {t:'narr', text:'後門突然被撞開——上次砸場的「隨行食客」帶著發狂的同夥又來了，這次，他們的影子全都不對勁。'},
    {t:'battle', ids:['janitor'], ov:{hp:60, pow:11, shield:3}, text:'被附身的砸場者掀了後廚！廚師抄起炒鍋，醫官抽出手術刀——後廚保衛戰！'},
    {t:'say', who:'chef', text:'敢掀我的後廚……好。寶物房的藥材和影菇，我全要定了。醫官，前哨見。'},
    {t:'narr', text:'廚師把補湯的食譜抄了一份，塞進醫官的藥箱。香味港的燈，亮到打烊。'}
  ]}
};

/* ---------- 第 3 章（地城前哨：每線一場菁英戰＋專屬對話，回收終章連動伏筆） ---------- */
const CHAPTER3 = {
  leader:{ title:'囚籠的刻字', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨。團長在一間廢棄的牢房裡停下腳步——牆上，有用指甲刻的字。'},
    {t:'say', who:'leader', text:'「團長，對不起，我們先被關起來了。阿誠。」……是他的字，這次是真的。左腳的舊傷讓他站不久，刻痕到一半就斷了——他們還活著，就在寶物房那邊的密室。'},
    {t:'narr', text:'牢房外的鎖鏈自己動了起來。看守牢房的暗影聽見了刻字的聲音，緩緩回頭。'},
    {t:'battle', ids:['shade'], ov:{hp:95, pow:15, shield:5}, text:'前哨的看守者——失控的暗影使者擋住牢房門口！團長拔劍：「讓開，我要去接我的人。」'},
    {t:'say', who:'leader', text:'聽好，影子。你關得住人，關不住團。終章那天，寶物房的密室，我親手開。'},
    {t:'narr', text:'團長把刻字的牆面拓了下來，收進胸口——就在那封偽造信的旁邊。真假，他現在分得清了。'}
  ]},
  detective:{ title:'弱點卷宗', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨，偵探蹲在一具被打碎的影子殘骸前，放大鏡轉了很久。'},
    {t:'say', who:'detective', text:'果然。影子學誰，就帶著誰的弱點：學劍士的怕劍、學法師的……不，牠本體最怕的，是牠偷得最多的三樣——劍、雷、暗。王座上那位，把別人的招式學了個遍，弱點也一併繼承了。'},
    {t:'narr', text:'殘骸突然抽動——一隻滅口者從陰影裡翻出來，刀上還沾著前哨的灰。'},
    {t:'battle', ids:['assassin'], ov:{hp:92, pow:15, shield:5}, text:'滅口者不想讓卷宗完成！偵探把卷宗塞進懷裡，短刀出鞘——證據，比命還要先護住。'},
    {t:'say', who:'detective', text:'卷宗完成。終章開戰時，我會把影的弱點攤在所有人面前——牠無所遁形。（終章連動已備妥）'},
    {t:'narr', text:'偵探在卷宗封面寫下最後一行：「真相只有一個，而它怕光，也怕被看穿。」'}
  ]},
  witch:{ title:'想起來的那一頁', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨的魔力濃得化不開。女巫站在迴路的交會點上，突然按住額頭——一段被法術代價收走的記憶，回來了。'},
    {t:'say', who:'witch', text:'我想起來了……全想起來了。影，不是怪物。牠是歷代旅人遺落在地城的影子——走得太遠、回不了家的影子，一團一團聚成的。牠頂替別人，是因為牠想「成為」一個有主人的人。'},
    {t:'narr', text:'前哨的守塔殘影被這段話驚動——那是女巫自己的影子，多年前遺落在這裡的一小塊。'},
    {t:'battle', ids:['witch'], ov:{hp:92, pow:16, shield:5}, text:'女巫遺落的舊影子撲了上來，三系法術全是她的招式！「回來吧，」女巫說，「你也是我的一部分。」'},
    {t:'say', who:'witch', text:'收回來了……連這一塊都想回家。終章那天，我會把完整的真相說出來——影的來歷，該有人替牠說完。'},
    {t:'narr', text:'女巫在筆記本上寫下新的一頁，字跡很穩。這一次，她沒有忘。'}
  ]},
  medic:{ title:'藥材圃', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨的裂縫裡，透出一點綠光——醫官撥開碎石，看見一小片不該長在地底的藥草。'},
    {t:'say', who:'medic', text:'是藥材的近親種……表示寶物房那邊有一整圃。汙染越重的地方，它長得越好——以毒攻毒，老祖宗的話。村裡的人，有救了。'},
    {t:'narr', text:'藥圃的守護者從汙染裡站起來——井底那團凝聚體的「本體」，比村口那隻大得多。'},
    {t:'battle', ids:['geneFreak'], ov:{hp:95, pow:15, shield:5}, text:'汙染本體守著藥圃寸步不讓！醫官撒出藥粉開路——這一戰，是為了整村的人打的。'},
    {t:'say', who:'medic', text:'採到了……樣本夠了。終章打完，我直奔寶物房。村子的人還在等我回去配藥。'},
    {t:'narr', text:'醫官把藥材樣本用油紙包好，標上日期。這是他這輩子，開過最重要的一張藥方。'}
  ]},
  hunter:{ title:'最後一段足跡', place:'地城前哨', scenes:[
    {t:'narr', text:'獵人在前哨的塵土裡蹲下。獸群的足跡、團員的足跡、影子的拖痕——三條線，在這裡匯成一條。'},
    {t:'say', who:'hunter', text:'找到了。王座廳門前的守衛換班規律、影子巡邏的空檔——全在足跡裡。終章開戰，我能讓大家搶下第一擊。（終章連動已備妥）'},
    {t:'narr', text:'塵土揚起，一個和獵人一樣身手的身影站在高處——那是被影子頂替的「獵人」，連搭箭的姿勢都一樣。'},
    {t:'battle', ids:['hunter'], ov:{hp:92, pow:15, shield:5}, text:'冒牌獵人的箭先到了！真獵人翻身避開——「學我的箭？先問過我的弓。」'},
    {t:'say', who:'hunter', text:'足跡不會說謊。影子，你的路，我全摸清了。王座廳見。'},
    {t:'narr', text:'獵人把最後一段足跡畫進地圖，箭壺裝滿。他的獵物，只剩一隻。'}
  ]},
  chef:{ title:'影菇', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨的陰濕角落，廚師蹲了下來，眼睛發亮——一簇黑得發紫的菇，長在影子最濃的地方。'},
    {t:'say', who:'chef', text:'影菇！真的是影菇！食譜殘頁上寫的：長在影子裡、熟在月光下。……等等，這簇菇的影子，怎麼比菇還大？'},
    {t:'narr', text:'菇叢的影子站了起來——守菇的狂戰士殘影，聞到了「採摘」的意圖。'},
    {t:'battle', ids:['berserker'], ov:{hp:98, pow:15, shield:5}, text:'守菇的殘影狂吼著衝過來！廚師把菜籃護在身後：「想動我的食材——先過我這關！」'},
    {t:'say', who:'chef', text:'採到了！就這一簇。終章打完，慶功宴的主菜就是它——傳說中的香味，我做定了。'},
    {t:'narr', text:'廚師把影菇用乾布包好，像包一件傳家寶。香味港的招牌，今晚又穩了一分。'}
  ]},
  vampire:{ title:'地主的密道', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨，吸血鬼在一面看似普通的牆前停下，手指沿著磚縫滑過——百年前的記號，還在。'},
    {t:'say', who:'vampire', text:'密道口完好，機關沒被動過。影子佔了我的廳，卻不知道我的牆裡有路。終章那天，走密道還是正門，讓大家挑——地主，只負責把路留著。'},
    {t:'narr', text:'牆後傳來指甲刮磚的聲音——被頂替的老管家，居然摸到了密道的另一頭。'},
    {t:'battle', ids:['vampire'], ov:{hp:95, pow:15, shield:5}, text:'老管家的殘影堵住密道口！吸血鬼歎了口氣：「連你也來添亂……睡吧，等城堡回來，我再叫醒你。」'},
    {t:'say', who:'vampire', text:'密道確認可用。王座廳，是我的客廳——客人打架可以，但得先問過地主。（終章連動已備妥）'},
    {t:'narr', text:'吸血鬼把密道口的磚推回原位，拍了拍手上的灰。優雅，一百年都不能丟。'}
  ]},
  boss:{ title:'收帳・副手', place:'地城前哨', scenes:[
    {t:'narr', text:'地城前哨。冒牌貨的副手帶著人馬在收「過路費」，名號喊得震天響——喊的是老大的名號。'},
    {t:'say', who:'boss', text:'收錢收到我面前來了。副手是吧？回去告訴你主子：真貨到了前哨，帳本我都帶齊了——一筆一筆，慢慢算。'},
    {t:'narr', text:'副手一聲令下，人馬圍了上來。老大把外套脫下來，慢慢折好，放在乾淨的石頭上。'},
    {t:'battle', ids:['berserker'], ov:{hp:100, pow:16, shield:5}, text:'冒牌貨的副手親自下場，狂吼著衝鋒！老大捲起袖子：「讓你看看，什麼叫正牌的規矩。」'},
    {t:'say', who:'boss', text:'副手倒了，主子還遠嗎？終章那天，我會站在王座前面，親口問他：學我，學得像嗎。'},
    {t:'narr', text:'老大把折好的外套重新穿上，一顆釦子都不歪。地下街的規矩，在地城也一樣管用。'}
  ]}
};

/* ---------- 終章匯流（王座廳）：演出完整度與連動依主角線進度 ---------- */
function stageOf(id){ return (P && P.chapters && P.chapters[id]) || 0; }
function finaleUnlocked(){ return PROTAGONISTS.some(id=>stageOf(id)>=1); }
function ensureStoryFlags(){
  if(!P) return;
  if(!P.flags) P.flags = {};
  if(!P.flags.side) P.flags.side = { active:{}, done:{}, titles:{}, boost:{} };
  if(typeof P.flags.finaleDone!=='boolean') P.flags.finaleDone = false;
}
function buildFinalePre(){
  const sc = [];
  sc.push({t:'narr', text:'地城深處，王座廳門前。走到這裡的旅人，比出發時多了一整支隊伍的故事。（第 1 章 '+chapterProgress()+'／8・第 3 章 '+PROTAGONISTS.filter(id=>stageOf(id)>=3).length+'／8——破的線越多，影的真面目越完整。）'});
  if(stageOf('boss')>=1) sc.push({t:'say', who:'boss', text:'影子，學我學得像嗎？我的名號、我的規矩，你學了皮毛。今天，我親自來驗貨。'});
  if(stageOf('leader')>=1) sc.push({t:'say', who:'leader', text:'阿誠他們就在裡面。不管等一下看到什麼——先救人，再算帳。'});
  if(stageOf('detective')>=3) sc.push({t:'say', who:'detective', text:'卷宗齊了。影的弱點，就是牠偷得最多的三樣：劍、雷、暗。開戰時我把證據攤開——牠無所遁形。（終章連動：Boss 弱點全揭示）'});
  if(stageOf('hunter')>=3) sc.push({t:'say', who:'hunter', text:'足跡到門前就斷了，牠沒地方跑。我先摸過去——開戰的第一擊，交給我。（終章連動：首回合先制）'});
  if(stageOf('witch')>=3) sc.push({t:'say', who:'witch', text:'我想起來了……影，是被遺落的東西聚成的。等打完這一場，我把完整的故事，說給所有人聽。'});
  if(stageOf('vampire')>=3) sc.push({t:'choice', text:'吸血鬼攤開一張泛黃的城堡平面圖：「王座廳前最後一段長廊，有我的密道。走密道，直達王座；走正門，就得先打穿影的守衛。你們挑。」',
    battle:{ids:['shade'], ov:{hp:85, pow:14, shield:4}, text:'正門長廊的盡頭，被頂替的守衛緩緩轉身——影子操縱的暗影使者，擋住了去路！'}});
  else sc.push({t:'narr', text:'長廊的盡頭，王座廳的大門緩緩開啟。影子在王座上，等著你們。'});
  sc.push({t:'boss', text:'王座上的影子緩緩起身，聲音像許多人同時開口：「敢走到這裡……就拿出真本事吧。」'});
  return sc;
}
function buildFinaleEpi(){
  const sc = [];
  sc.push({t:'narr', text:'影子在王座前碎裂開來，像一面打翻的鏡子。每一片碎片裡，都映著一張旅人的臉——那是這些年來，被牠頂替過的人們。'});
  if(stageOf('leader')>=3){
    sc.push({t:'narr', text:'寶物房深處的密室開了。團長的團員們一個個走出來，瘦了一圈，眼睛卻是亮的。'});
    sc.push({t:'say', who:'leader', text:'阿誠……你們的字跡，我學都學不像。回來就好。團——重新點名！'});
  }
  if(stageOf('witch')>=3) sc.push({t:'say', who:'witch', text:'聽好，這是完整的真相：影，是歷代旅人遺落在地城的影子聚成的。被遺忘、被頂替、被留下——牠只是想「成為」某個人。現在牠散了，影子們回到各自的主人腳邊了。'});
  else sc.push({t:'say', who:'witch', text:'影子的來歷，我大概想通了一半……剩下的，等我把筆記本補完，再說給你們聽。'});
  if(stageOf('medic')>=3) sc.push({t:'say', who:'medic', text:'寶物房的藥材找到了！汙染的源頭一斷，村子的病就好辦了。第一批藥，今晚就送回村裡。'});
  if(stageOf('detective')>=3) sc.push({t:'say', who:'detective', text:'冒名事件，結案。所有「分身犯案」的卷宗，今晚全部歸檔到同一個名字底下：過去。'});
  if(stageOf('boss')>=1) sc.push({t:'say', who:'boss', text:'帳，收完了。回去告訴地下街：名號只有一個主人。以後誰再聽到「我」在地城收錢——那一定是聽錯。'});
  if(stageOf('vampire')>=1) sc.push({t:'say', who:'vampire', text:'我的城堡、我的王座、我的酒窖——物歸原主。諸位今晚留宿古堡，我請客。這是地主的優雅。'});
  if(stageOf('chef')>=1) sc.push({t:'say', who:'chef', text:'都別急著走！影菇我採到了，慶功宴現在開席——傳說中的香味，今晚從這座城堡飄出去！'});
  sc.push({t:'narr', text:'那一夜，小鎮的燈亮到很晚。而旅人們的故事，還會繼續走下去——'});
  return sc;
}

/* ---------- 演出機（第 2/3 章、道具收服、終章共用） ---------- */
let storyRun = null;   // {kind:'ch2'|'ch3'|'prop'|'finale', id, idx, replay, awaitBattle, scenes, place, title, phase}
function startStory(kind, id, replay){
  if(!P || battle.active || chapterRun || storyRun) return false;
  const data = kind==='ch2' ? CHAPTER2[id] : kind==='ch3' ? CHAPTER3[id] : kind==='prop' ? PROP_QUESTS[id] : null;
  if(!data) return false;
  storyRun = { kind, id, idx:0, replay:!!replay, awaitBattle:false, scenes:data.scenes, place:data.place, title:data.title||'', phase:'main' };
  storyNext();
  return true;
}
function startFinale(replay){
  if(!P || battle.active || chapterRun || storyRun) return false;
  if(!finaleUnlocked()) return false;
  const rep = !!replay || !!P.bossDown || !!(P.flags && P.flags.finaleDone);
  storyRun = { kind:'finale', id:'boss', idx:0, replay:rep, awaitBattle:false, scenes:buildFinalePre(), place:'王座廳門前', title:'終章・王座廳匯流', phase:'pre' };
  storyNext();
  return true;
}
function startFinaleBoss(){
  const run = storyRun; if(!run || run.kind!=='finale') return;
  run.phase = 'boss'; run.awaitBattle = true;
  const pf = PF();
  if(stageOf('detective')>=3) BOSS_DEF.weak.forEach(a=>{ if(!pf.reveal.dungeon.includes(a)) pf.reveal.dungeon.push(a); });   // 偵探連動：弱點全揭示（走既有 reveal 管道）
  if(stageOf('hunter')>=3) pf.firstStrike = true;   // 獵人連動：首回合先制（走既有 firstStrike 旗標）
  saveGame();
  startBattle(['boss'], {boss:true});
}
function storyNext(){
  const run = storyRun; if(!run) return;
  if(run.idx >= run.scenes.length){
    if(run.kind==='finale' && run.phase==='pre'){ run.phase='epi'; run.scenes = buildFinaleEpi(); run.idx = 0; storyNext(); return; }
    finishStory(); return;
  }
  const s = run.scenes[run.idx++];
  const title = run.title || '章節';
  if(s.t==='battle'){
    if(run.replay){
      panelMsg('📖 '+title, '（回顧模式：當時的那一場戰鬥，已經打完了。）', [{label:'▶ 下一步', fn:storyNext}], {avatar:run.id});
      return;
    }
    panelMsg('⚔️ '+title, s.text, [{label:'⚔️ 迎戰！', fn:()=>{ if(storyRun) storyRun.awaitBattle = true; startBattle(s.ids, {override:s.ov||null}); }}], {avatar:run.id});
    return;
  }
  if(s.t==='choice'){
    if(run.replay){ storyNext(); return; }
    panelMsg('📖 '+title, s.text, [
      {label:'🕳️ 走密道（跳過守衛戰）', fn:storyNext},
      {label:'⚔️ 走正門（先打守衛）', fn:()=>{ panelMsg('⚔️ '+title, s.battle.text, [{label:'⚔️ 迎戰！', fn:()=>{ if(storyRun) storyRun.awaitBattle = true; startBattle(s.battle.ids, {override:s.battle.ov||null}); }}], {avatar:'vampire'}); }}
    ], {avatar:'vampire'});
    return;
  }
  if(s.t==='boss'){
    if(run.replay){
      panelMsg('📖 '+title, '（回顧模式：影已經被打倒了。）', [{label:'▶ 下一步', fn:storyNext}], {avatar:'boss'});
      return;
    }
    panelMsg('👑 '+title, s.text, [{label:'⚔️ 迎戰！', fn:startFinaleBoss}], {avatar:'boss'});
    return;
  }
  if(s.t==='say') panelMsg(NAME[s.who], s.text, [{label:'▶ 下一步', fn:storyNext}], {avatar:s.who});
  else panelMsg('📖 '+(run.place||title), s.text, [{label:'▶ 下一步', fn:storyNext}], {avatar:run.id});
}
/* 定點戰結束（由包裝後的 chapterBattleEnd 串接）：勝利續演、敗北中止（進度不寫，可重開） */
function storyBattleEnd(won){
  const run = storyRun; if(!run || !run.awaitBattle) return;
  if(run.phase==='boss' && won) return;   // 終章 Boss 勝利走 showEnding 包裝接尾聲
  run.awaitBattle = false;
  if(won){ storyNext(); return; }
  const title = run.title || '章節', av = run.id; storyRun = null;
  panelMsg('📖 '+title, '這一戰沒能過……（全隊已在小鎮休整）\n回酒館選單，可以重新開始。',
    [{label:'📖 回章節選單', fn:openChapters}, {label:'回小鎮', fn:openTown}], {avatar:av});
}
function finishStory(){
  const run = storyRun; if(!run) return;
  storyRun = null;
  if(run.replay){
    panelMsg('📖 回顧', '回顧結束。', [{label:'📖 回章節選單', fn:openChapters}, {label:'回小鎮', fn:openTown}], {avatar:run.id});
    return;
  }
  if(run.kind==='ch2' || run.kind==='ch3'){
    if(!P.chapters) P.chapters = {};
    const target = run.kind==='ch2' ? 2 : 3;
    if(stageOf(run.id) < target) P.chapters[run.id] = target;
    saveGame(); updateHUD();
    panelMsg('🎉 '+(run.kind==='ch2'?'第 2 章':'第 3 章')+'完成', run.title+'——走完了。\n'+NAME[run.id]+' 主角進度：第 '+stageOf(run.id)+' 章／3。',
      [{label:'📖 回章節選單', fn:openChapters}, {label:'回小鎮', fn:openTown}], {avatar:run.id});
    return;
  }
  if(run.kind==='prop'){
    P.partners[run.id] = true;
    saveGame(); updateHUD();
    const pd = PROP_PARTNERS[run.id];
    panelMsg('🎉 道具夥伴', pd.name+' 成為你的道具夥伴了！夥伴技「'+pd.skill+'」：'+pd.desc+'（主動技在道具夥伴選單使用，被動自動生效）',
      [{label:'🧺 道具夥伴', fn:openPartners}, {label:'回小鎮', fn:openTown}], {avatar:run.id});
    return;
  }
  if(run.kind==='finale'){
    ensureStoryFlags();
    P.flags.finaleDone = true;
    saveGame();
    _showEndingP3();
    return;
  }
}

/* ---------- 掛鉤包裝（串接第 3 期／第 2 期既有函式，不改它們本體） ---------- */
const _chapterBattleEndP3 = chapterBattleEnd;
chapterBattleEnd = function(won){ _chapterBattleEndP3(won); storyBattleEnd(won); };
const _showEndingP3 = showEnding;
showEnding = function(){
  if(storyRun && storyRun.kind==='finale' && storyRun.phase==='boss'){
    storyRun.phase = 'epi'; storyRun.scenes = buildFinaleEpi(); storyRun.idx = 0; storyNext(); return;
  }
  _showEndingP3();
};
const _setCdP2 = setCd;
setCd = function(id, n){
  if(P && P.flags && P.flags.side && P.flags.side.boost && P.flags.side.boost[id]) n = Math.max(1, Math.ceil(n/2));   // 委託強化：該角色路徑動作冷卻減半
  return _setCdP2(id, n);
};

/* ---------- 章節選單（第 4 期版：三章＋終章＋委託/夥伴入口；覆蓋第 3 期版） ---------- */
openChapters = function(){
  if(!P) return;
  if(!P.chapters) P.chapters = {};
  ensureStoryFlags();
  const rows = PROTAGONISTS.map(id=>{
    const st = stageOf(id);
    const joined = !!(P.members[id] && P.members[id].joined);
    const btns = [1,2,3].map(n=>{
      if(st>=n) return '<button class="btn small ghost" data-sk="start" data-replay="1" data-kind="ch'+n+'" data-id="'+id+'">第'+n+'章・回顧</button>';
      if(st===n-1) return '<button class="btn small" data-sk="start" data-kind="ch'+n+'" data-id="'+id+'">第'+n+'章</button>';
      return '<button class="btn small ghost" disabled>第'+n+'章🔒</button>';
    }).join('');
    return '<div class="pmrow"><img src="'+AVA+id+'.webp" alt="">'+
      '<div class="inf"><div class="nm">'+NAME[id]+'（'+st+'／3 章'+(joined?'・已入隊':'')+'）</div>'+
      '<div class="st">1.'+CHAPTER1[id].title+'　2.'+CHAPTER2[id].title+'　3.'+CHAPTER3[id].title+'</div></div>'+btns+'</div>';
  }).join('');
  const fin = finaleUnlocked();
  const finBtn = !fin ? '<button class="btn small ghost" disabled>終章🔒</button>'
    : (P.flags.finaleDone || P.bossDown) ? '<button class="btn small ghost" data-sk="finale">終章・回顧</button>'
    : '<button class="btn small" data-sk="finale">終章・開始</button>';
  const finRow = '<div class="pmrow"><img src="'+AVA+'boss.webp" alt="">'+
    '<div class="inf"><div class="nm">終章「王座廳匯流」</div>'+
    '<div class="st">'+(fin ? ('完成的主角線越多，終章演出與連動越完整'+(P.flags.finaleDone?'・✅ 已完成':'')) : '至少完成任意一位主角的第 1 章後解鎖')+'</div></div>'+finBtn+'</div>';
  openPanel('<h3>📖 主角章節（酒館）</h3>'+
    '<div class="msg">八位主角各有三章＋終章匯流：第 1 章故鄉事件（完成入隊）、第 2 章兩兩交會、第 3 章地城前哨。\n可愛男孩是匯流主角：他的序章就是你正在走的這趟旅程。\n第 1 章進度：'+chapterProgress()+'／8</div>'+
    rows + finRow +
    '<div class="rowbtns"><button class="btn small" data-sk="side">📜 旅人委託</button><button class="btn small" data-sk="prop">🧺 道具夥伴</button><button class="btn small" data-sk="back">回小鎮</button></div>');
  $('#panel').querySelectorAll('[data-sk]').forEach(b=>{ b.onclick=()=>{
    const act = b.dataset.sk, id = b.dataset.id;
    if(act==='back'){ closePanel(); openTown(); return; }
    if(act==='side'){ openSideQuests(); return; }
    if(act==='prop'){ openPartners(); return; }
    if(act==='finale'){ startFinale(false); return; }
    const kind = b.dataset.kind, replay = b.dataset.replay==='1';
    if(kind==='ch1'){ startChapter(id, replay); return; }
    startStory(kind, id, replay);
  }; });
};

/* ---------- 旅人委託板：其餘 37 隻一句話小支線（接取→達標→交付，獎勵稱號＋該角色路徑強化） ---------- */
/* obj 型別：kill 打怪數／steps 步數／chest 開寶箱／visit 到訪地點／mat 素材持有／gold 金幣持有（皆為接取後新增量，素材與金幣以持有數判定） */
const SIDE_QUESTS = {
  arsonist:{quest:'把走廊點給影子看', title:'縱火犯・走廊照明員', ask:'走廊黑得看不見路——去打倒 6 隻野怪，把走廊「點」亮給我看看。', done:'亮了亮了！雖然有點過頭……這走廊以後就歸我管了。', obj:{k:'kill', n:6}, reward:{g:150}},
  ashen:{quest:'撿回被風吹散的遺物', title:'阿燼・守墓人', ask:'風把墳前的遺物吹散了……去開 3 個寶箱，看看有沒有人撿到。', done:'找到了……謝謝。活人能替死人做的事，本來就不多。', obj:{k:'chest', n:3}, reward:{item:'potion', n:2}},
  assassin:{quest:'影子清除委託', title:'刺客・清道夫', ask:'影子在小鎮附近越聚越多。打倒 10 隻野怪，名單我列好了。', done:'手腳乾淨。……下次有這種活，記得先找我。', obj:{k:'kill', n:10}, reward:{g:300}},
  bartender:{quest:'調酒素材・雪原之花', title:'酒保・特調師', ask:'新酒缺一味引子。去開 4 個寶箱，說不定哪個角落就藏著。', done:'就是這個味兒！來，這杯「旅人」請你——不收錢。', obj:{k:'chest', n:4}, reward:{g:200}},
  berserker:{quest:'痛快打一場', title:'狂戰士・戰場之花', ask:'手癢！陪我打倒 12 隻野怪，不痛快不回家！', done:'哈哈哈！痛快！你這朋友，我交定了！', obj:{k:'kill', n:12}, reward:{item:'tonic', n:1}},
  bodyguard:{quest:'護送到驛站', title:'保鑣・鐵壁', ask:'我要護送的人臨時改走陸路。陪我走 300 步到驛站，路上不能出事。', done:'平安抵達。你的腳步很穩——有當保鑣的天分。', obj:{k:'steps', n:300}, reward:{g:250}},
  bomb:{quest:'測試新炸藥的安全距離', title:'炸彈客・爆破專家', ask:'新配方要實測。陪我打倒 8 隻野怪，順便量一下安全距離。', done:'完美！爆炸範圍剛剛好——你的眉毛也還在，雙贏！', obj:{k:'kill', n:8}, reward:{g:280}},
  butcher:{quest:'今晚加菜・新鮮肉品', title:'屠夫・庖丁', ask:'店裡缺貨。打倒 8 隻野怪，順手帶 3 份肉回來，我請你吃滷味。', done:'好肉！今晚加菜。你那份滷味，已經包好了。', obj:{k:'kill', n:8}, reward:{item:'meat', n:1}},
  chemist:{quest:'採集反應素材', title:'藥劑師・煉金學者', ask:'實驗差臨門一腳。幫我備齊 6 份藥草，什麼種類都行。', done:'反應成功！……咳咳，煙有點大。成果分你一份。', obj:{k:'mat', id:'herb', n:6}, reward:{item:'potion', n:3}},
  climber:{quest:'測量高塔的風', title:'登山家・測風者', ask:'高塔頂的風向不對。陪我走 400 步，沿路把風的變化記下來。', done:'數據齊了。山不會騙人，風也不會——謝謝你陪我走這一趟。', obj:{k:'steps', n:400}, reward:{g:220}},
  courier:{quest:'送一封送不到的信', title:'郵差・最後一哩', ask:'有一封信，地址只寫著「地城寶物房的門口」。幫我送到那裡，好嗎？', done:'送到了？！那封信在郵局躺了三年……收信的人，一定等很久了。', obj:{k:'visit', zone:'treasure'}, reward:{g:400}},
  diver:{quest:'池塘底的沉物', title:'潛水員・尋寶人', ask:'有人說池塘底沉著東西。你到池塘邊幫我看看，我潛下去撈。', done:'撈到了！是把鏽鑰匙……雖然不知道開哪道門，但這趟值了。', obj:{k:'visit', zone:'pond'}, reward:{g:180}},
  exorcist:{quest:'淨化前哨的穢氣', title:'驅魔師・淨化者', ask:'前哨的穢氣越來越重。打倒 10 隻野怪，幫我把場子清出來。', done:'場清了，符也貼了。今晚，穢氣不敢近這裡。', obj:{k:'kill', n:10}, reward:{item:'talisman', n:2}},
  fatty:{quest:'減肥大作戰・第一週', title:'小胖・決心家', ask:'我決定減肥了！陪我走 500 步——走完請你吃……不，請你喝茶！', done:'五百步！我做到了！……茶裡不加糖，這次是真的。', obj:{k:'steps', n:500}, reward:{g:150}},
  fatty2:{quest:'減肥大作戰・第二週', title:'大胖・堅持家', ask:'聽說小胖已經走完五百步了？我不能輸！陪我走 600 步！', done:'呼……呼……我也做到了！減肥這種事，有人陪著走，真的不一樣。', obj:{k:'steps', n:600}, reward:{g:200}},
  gambler:{quest:'跟影的分身賭一局', title:'賭徒・天命之人', ask:'影子學誰像誰，我就想問一句：牠敢跟我賭運氣嗎？打倒 5 隻野怪，當是暖身局。', done:'暖身局我贏了。正局嘛……嘿嘿，等我把骰子準備好。', obj:{k:'kill', n:5}, reward:{g:333}},
  geneFreak:{quest:'找回實驗室的筆記', title:'基因怪人・求知者', ask:'我的筆記被風吹進野外了……打倒 7 隻野怪的路上，幫我留意一下。', done:'筆記找回來了！第 47 頁還在！你是我見過最好心的人類。', obj:{k:'kill', n:7}, reward:{item:'tonic', n:1}},
  gourmet:{quest:'評鑑路邊攤地圖', title:'饕客・美食評鑑家', ask:'我要做一張小鎮美食地圖。陪我走 350 步，每個攤子都要吃到！', done:'地圖完成了！最後那家滷味，給你打了五顆星的友情分。', obj:{k:'steps', n:350}, reward:{g:260}},
  hacker:{quest:'追蹤異常訊號', title:'駭客・訊號獵人', ask:'有個訊號一直在假冒小鎮的頻道。陪我走 300 步，我來三角定位它。', done:'定位到了——源頭在地城方向。……謝了，搭檔。', obj:{k:'steps', n:300}, reward:{g:300}},
  herbalist:{quest:'找齊地城三味藥', title:'草藥師・百草識者', ask:'我的藥圃缺三味引子。幫我備齊 8 份藥草，我教你認草。', done:'八份齊了，成色都好。這包藥草茶送你——認草的人，不會餓著。', obj:{k:'mat', id:'herb', n:8}, reward:{item:'herb', n:3}},
  janitor:{quest:'打掃王座廳前的長廊', title:'清潔工・長廊守護者', ask:'王座廳前的長廊髒得不像話。打倒 8 隻擋路的野怪，我才能進去掃。', done:'掃完了！地板亮得能照出影子——嗯，這句話在地城好像不太吉利。', obj:{k:'kill', n:8}, reward:{g:240}},
  lucky:{quest:'試試今天的運氣', title:'幸運星・福星', ask:'我今天感覺特別旺！陪我開 3 個寶箱，看看能開出什麼好東西。', done:'看吧！跟著我，運氣不會差。這份好運，分你一半。', obj:{k:'chest', n:3}, reward:{g:350}},
  merc:{quest:'清剿商路', title:'傭兵・護商者', ask:'商路最近不太平。打倒 11 隻野怪，我按行情付你一半。', done:'商路通了。你的身手值這個價——下次有活，我第一個找你。', obj:{k:'kill', n:11}, reward:{g:380}},
  miner:{quest:'礦脈勘查', title:'礦工・探脈者', ask:'新礦脈要有人護著才敢挖。幫我備 5 份礦石樣本，我自己挖也行。', done:'樣本成色不錯，這條脈有搞頭！分紅的時候，少不了你。', obj:{k:'mat', id:'ore', n:5}, reward:{g:320}},
  paramedic:{quest:'巡迴醫療站', title:'急救員・巡迴醫者', ask:'外圍的醫療站缺人手。陪我走 450 步，一站一站巡過去。', done:'全巡完了。你的腳程跟得上急救——謝謝，這很重要。', obj:{k:'steps', n:450}, reward:{item:'potion', n:2}},
  qing:{quest:'放晴的儀式', title:'晴・放晴使者', ask:'烏雲壓著小鎮太久了。陪我走 300 步，把晴天的儀式走完。', done:'雲開了！你看，光回來了。……謝謝你陪我走完這段路。', obj:{k:'steps', n:300}, reward:{item:'talisman', n:1}},
  runner:{quest:'快遞加急件', title:'跑者・疾風', ask:'有件加急的貨要送。陪我走 700 步——跟得上我的速度嗎？', done:'跟上了！你的速度……不錯嘛！這行，以後一起跑。', obj:{k:'steps', n:700}, reward:{g:300}},
  scavenger:{quest:'回收場的寶物', title:'拾荒者・回收達人', ask:'別人不要的東西裡有寶。陪我開 5 個寶箱，我教你怎麼看貨。', done:'滿載而歸！記住：沒有廢物，只有放錯地方的寶物。', obj:{k:'chest', n:5}, reward:{g:280}},
  sentinel:{quest:'城門換防巡查', title:'哨兵・守夜人', ask:'換防前要巡一圈。陪我走 400 步，把每個哨點都走到。', done:'巡查完畢，一切正常。有你在，這班哨站得安心。', obj:{k:'steps', n:400}, reward:{g:230}},
  shade:{quest:'幫我找影子', title:'暗影使者・尋影者', ask:'我的影子……不見了。打倒 9 隻野怪，說不定能在哪隻的腳邊找到。', done:'找到了……原來它只是躲起來了。謝謝你，沒有把我當怪物。', obj:{k:'kill', n:9}, reward:{item:'darkorb', n:1}},
  sniper:{quest:'校準新瞄具', title:'狙擊手・校準師', ask:'新瞄具要實彈校準。打倒 9 隻野怪，遠的近的都要有。', done:'校準完成，誤差歸零。……你的觀察力，不輸瞄具。', obj:{k:'kill', n:9}, reward:{g:340}},
  survivor:{quest:'野外求生教學', title:'求生教官・野外導師', ask:'我要開求生課，先場勘。陪我走 500 步，把路線和水源記下來。', done:'場勘完成。這條路線，夠教三期學員了。謝謝你的陪走。', obj:{k:'steps', n:500}, reward:{item:'campkit', n:1}},
  tamer:{quest:'走失的幼獸', title:'馴獸師・尋獸者', ask:'我養的幼獸跑進野外了。打倒 6 隻野怪開路，幫我把它找回來。', done:'找到了！躲在樹洞裡發抖呢。……牠好像很喜歡你。', obj:{k:'kill', n:6}, reward:{item:'meat', n:2}},
  trucker:{quest:'長途貨運護航', title:'貨車司機・長途手', ask:'這趟貨路途遠。陪我走 600 步，車隊就多一分安心。', done:'平安抵達！長途路上有人說話，真的差很多。謝了，兄弟。', obj:{k:'steps', n:600}, reward:{g:270}},
  tycoon:{quest:'地城投資考察', title:'富豪・投資家', ask:'聽說地城寶物房的「前景」不錯。陪我到寶物房門口看看，我評估一下。', done:'實地看過了：風險高，回報也高。這筆，我投了——投在你們身上。', obj:{k:'visit', zone:'treasure'}, reward:{g:500}},
  veteran:{quest:'老兵的故事', title:'鐵血老兵・述史者', ask:'陪我走 350 步吧。有些故事，只能邊走邊說——說給還願意聽的人。', done:'……謝謝你聽完。年輕人，故事說完，就輕了。', obj:{k:'steps', n:350}, reward:{item:'elixir', n:1}},
  mediocre:{quest:'平凡的一天', title:'路人・平凡的旅人', ask:'我沒什麼大事……就是想找人陪我走 200 步，看看風景。可以嗎？', done:'謝謝你。平凡的一天，有人陪著走，就不平凡了。', obj:{k:'steps', n:200}, reward:{g:120}}
};

function sideNow(id){
  const o = SIDE_QUESTS[id].obj;
  if(o.k==='kill') return P.kills||0;
  if(o.k==='steps') return P.steps||0;
  if(o.k==='chest') return Object.keys(PF().chestOpen||{}).length;
  if(o.k==='mat') return (P.inv && P.inv[o.id])||0;
  if(o.k==='gold') return P.gold||0;
  return 0;
}
function sideState(id){
  ensureStoryFlags();
  const side = P.flags.side, o = SIDE_QUESTS[id].obj;
  if(side.done[id]) return {state:'done'};
  if(side.active[id]==null) return {state:'new'};
  if(o.k==='visit') return PF().visited[o.zone] ? {state:'ready'} : {state:'doing', cur:'未抵達', goal:''};
  const base = side.active[id], cur = sideNow(id) - base;
  return { state: cur>=o.n ? 'ready' : 'doing', cur: Math.max(0,cur), goal:o.n };
}
function sideObjText(id){
  const o = SIDE_QUESTS[id].obj, ZN = {pond:'池塘邊', gate:'地城門口', treasure:'地城寶物房門口'};
  if(o.k==='kill') return '打倒野怪 ×'+o.n;
  if(o.k==='steps') return '陪走 '+o.n+' 步';
  if(o.k==='chest') return '打開寶箱 ×'+o.n;
  if(o.k==='visit') return '前往'+(ZN[o.zone]||o.zone);
  if(o.k==='mat') return '備齊'+ITEMS[o.id].name+' ×'+o.n+'（持有數）';
  if(o.k==='gold') return '持有金幣 '+o.n+' G';
  return '';
}
function sideRewardText(id){
  const r = SIDE_QUESTS[id].reward, parts = [];
  if(r.g) parts.push(r.g+' G');
  if(r.item) parts.push(ITEMS[r.item].name+' ×'+r.n);
  parts.push('稱號「'+SIDE_QUESTS[id].title+'」＋路徑動作強化');
  return parts.join('・');
}
function sideAccept(id){
  if(!P) return false;
  ensureStoryFlags();
  if(P.flags.side.done[id] || P.flags.side.active[id]!=null) return false;
  const o = SIDE_QUESTS[id].obj;
  P.flags.side.active[id] = (o.k==='kill'||o.k==='steps'||o.k==='chest') ? sideNow(id) : 0;
  saveGame();
  return true;
}
function sideClaim(id){
  if(!P) return false;
  ensureStoryFlags();
  if(sideState(id).state!=='ready') return false;
  const side = P.flags.side, q = SIDE_QUESTS[id], r = q.reward;
  if(r.g) P.gold += r.g;
  if(r.item) P.inv[r.item] = (P.inv[r.item]||0) + r.n;
  side.titles[id] = q.title;
  side.boost[id] = true;
  delete side.active[id];
  side.done[id] = true;
  saveGame(); updateHUD();
  return true;
}
function openSideQuests(){
  if(!P) return;
  ensureStoryFlags();
  const ids = Object.keys(SIDE_QUESTS);
  const rows = ids.map(id=>{
    const q = SIDE_QUESTS[id], st = sideState(id);
    let btn, prog;
    if(st.state==='done'){ btn = '<button class="btn small ghost" disabled>✅ 稱號「'+q.title+'」</button>'; prog = '委託完成・路徑動作已強化'; }
    else if(st.state==='ready'){ btn = '<button class="btn small" data-sq="claim" data-id="'+id+'">🎁 交付</button>'; prog = '目標達成，回去交差吧！'; }
    else if(st.state==='doing'){ btn = '<button class="btn small ghost" disabled>進行中</button>'; prog = st.goal==='' ? '目標：'+sideObjText(id) : '進度 '+st.cur+'／'+st.goal; }
    else { btn = '<button class="btn small" data-sq="accept" data-id="'+id+'">📜 接取</button>'; prog = '「'+q.ask+'」'; }
    return '<div class="pmrow"><img src="'+AVA+id+'.webp" alt="">'+
      '<div class="inf"><div class="nm">'+NAME[id]+'：'+q.quest+'</div>'+
      '<div class="st">'+prog+'</div><div class="st">獎勵：'+sideRewardText(id)+'</div></div>'+btn+'</div>';
  }).join('');
  const doneN = ids.filter(id=>P.flags.side.done[id]).length;
  openPanel('<h3>📜 旅人委託板（酒館）</h3>'+
    '<div class="msg">其餘旅人的一句話小支線。交付可得稱號與「路徑動作強化」：該角色的路徑動作冷卻減半。\n完成 '+doneN+'／'+ids.length+'</div>'+
    rows +
    '<div class="rowbtns"><button class="btn small" data-sq="chapters">📖 主角章節</button><button class="btn small" data-sq="back">回小鎮</button></div>');
  $('#panel').querySelectorAll('[data-sq]').forEach(b=>{ b.onclick=()=>{
    const act = b.dataset.sq, id = b.dataset.id;
    if(act==='back'){ closePanel(); openTown(); return; }
    if(act==='chapters'){ openChapters(); return; }
    if(act==='accept' && sideAccept(id)){
      const q = SIDE_QUESTS[id];
      panelMsg(NAME[id], q.ask+'\n（目標：'+sideObjText(id)+'）', [{label:'📜 繼續看委託', fn:openSideQuests}, {label:'回小鎮', fn:openTown}], {avatar:id});
      return;
    }
    if(act==='claim' && sideClaim(id)){
      const q = SIDE_QUESTS[id];
      panelMsg(NAME[id], q.done+'\n獲得稱號「'+q.title+'」！（'+NAME[id]+' 的路徑動作冷卻減半）',
        [{label:'📜 繼續看委託', fn:openSideQuests}, {label:'回小鎮', fn:openTown}], {avatar:id});
    }
  }; });
}

/* ---------- 道具夥伴：收服前置劇情＋定點戰（第 2 期只定義，本期接上觸發） ---------- */
const PROP_QUESTS = {
  chair:{ title:'歇腳點的椅子', place:'高塔休息處', scenes:[
    {t:'narr', text:'高塔的休息處，一張斷了腿的椅子靠在牆邊。它輕輕晃了晃，像在招呼你坐——在這裡倒下的人，它扶過很多個。'},
    {t:'battle', ids:['chair'], ov:{hp:45, pow:10, shield:3}, text:'椅子下盤的影子突然扭動——附在椅腳上的影把椅子推向你！打掉那團影，椅子才坐得安穩。'},
    {t:'narr', text:'影子散了。斷腿椅子用剩下三隻腳站穩，對你輕輕點了點椅背——從今天起，你走累了，它就在路邊等你。'}
  ]},
  locker:{ title:'櫃子裡的回音', place:'地城儲藏室', scenes:[
    {t:'narr', text:'地城儲藏室的鐵櫃自己開了又關，裡面傳出空空的回音。有人把重要的東西寄放在這裡，就再也沒有回來拿。'},
    {t:'battle', ids:['locker'], ov:{hp:60, pow:11, shield:4}, text:'櫃門猛地彈開——裡面的影子裹著一堆雜物砸出來！先制服它，才能好好整理這個櫃子。'},
    {t:'narr', text:'櫃子安靜了。你把門輕輕帶上——從今以後，你的雜物有地方放，櫃子的回音也有人聽了。'}
  ]},
  quilt:{ title:'裹著故事的棉被', place:'廢棄營地', scenes:[
    {t:'narr', text:'廢棄營地的角落，一床發霉的棉被鼓成一團，裡面好像裹著什麼。它在發抖——不是冷，是怕。'},
    {t:'battle', ids:['quilt'], ov:{hp:50, pow:9, shield:3}, text:'棉被裡的影子受驚竄出，裹著被角亂揮！把它趕走，這床被子才能重新給人溫暖。'},
    {t:'narr', text:'影子跑了。發霉棉被抖了抖灰，自動疊成整齊的一小包，塞進你的行囊——它決定跟你走，野外的夜裡，它罩你。'}
  ]},
  sock:{ title:'只有一雙的襪子', place:'驛站洗衣房', scenes:[
    {t:'narr', text:'驛站洗衣房，一雙襪子晾在繩上，另一隻腳的影子卻在地上亂竄——影子把「安靜走路」的本事，藏在這雙襪子裡。'},
    {t:'battle', ids:['sock'], ov:{hp:32, pow:8, shield:2}, text:'地上的影子竄得飛快，專踩人的腳步聲！踩住它，襪子才能成雙。'},
    {t:'narr', text:'影子被踩回襪子裡。一雙襪子整整齊齊落到你手上——穿上它，連影子都聽不見你的腳步。'}
  ]},
  tin:{ title:'過期三年的罐頭', place:'儲藏室深處', scenes:[
    {t:'narr', text:'儲藏室深處，一罐過期三年的罐頭自己滾了出來，標籤上寫著「緊急時再開」。它的影子，比罐頭本身還餓。'},
    {t:'battle', ids:['tin'], ov:{hp:38, pow:9, shield:2}, text:'罐頭的影子膨脹起來，餓得發狂！打散它——至於罐頭能不能吃，開了才知道。'},
    {t:'narr', text:'影子散了，罐頭安安分分回到你手裡。過期三年，聞起來居然還行——吃不吃，賭一把。'}
  ]},
  torch:{ title:'滅不掉的手電筒', place:'地城入口', scenes:[
    {t:'narr', text:'地城入口，一支壞掉的手電筒閃著微光。修不好、關不掉——據說它照過的路，影子都不敢久留。'},
    {t:'battle', ids:['torch'], ov:{hp:35, pow:10, shield:2}, text:'手電筒的光圈裡，一團影子被照得無所遁形，惱羞成怒撲了上來！'},
    {t:'narr', text:'影子被光逼退。手電筒的光穩穩亮著——它選了你。地城再黑，你手裡都有光。'}
  ]}
};
function propStart(id, replay){ return startStory('prop', id, replay); }
function propSkill(id){
  if(!P || !P.partners || !P.partners[id] || battle.active) return false;
  const cdKey = 'prop_'+id;
  if(id==='chair'){
    if(cdLeft(cdKey)>0) return false;
    healPartyPct(10,10);
    setCd(cdKey, 120);
    saveGame();
    return true;
  }
  if(id==='sock'){
    if(cdLeft(cdKey)>0) return false;
    const pf = PF();
    pf.sockUntil = P.steps + 40;
    setCd(cdKey, 80);
    saveGame();
    return true;
  }
  if(id==='tin'){
    if(cdLeft(cdKey)>0) return false;
    setCd(cdKey, 150);
    if(Math.random()<0.7){ healPartyPct(15,15); saveGame(); return 'good'; }
    P.party.forEach(mid=>{
      const m = P.members[mid]; if(!m) return;
      m.hp = Math.max(1, m.hp - Math.ceil(maxHpFor(mid)*0.05));
    });
    P.hp = P.members[P.leader].hp; P.sp = P.members[P.leader].sp;
    syncLeader();
    saveGame();
    return 'bad';
  }
  return false;
}
function openPartners(){
  if(!P) return;
  if(!P.partners) P.partners = {};
  const rows = Object.keys(PROP_PARTNERS).map(id=>{
    const pd = PROP_PARTNERS[id], own = !!P.partners[id];
    let btn, prog;
    if(!own){
      btn = '<button class="btn small" data-pp="start" data-id="'+id+'">🧺 去收服</button>';
      prog = PROP_QUESTS[id].place+'——'+pd.skill+'：'+pd.desc;
    } else if(id==='chair'){
      const left = cdLeft('prop_chair');
      btn = left>0 ? '<button class="btn small ghost" disabled>冷卻 '+left+' 步</button>' : '<button class="btn small" data-pp="skill" data-id="'+id+'">🪑 歇腳</button>';
      prog = '夥伴技「歇腳」：全隊回復 HP/SP 10%（野外限定・'+pd.limit+'）';
    } else if(id==='sock'){
      const left = cdLeft('prop_sock');
      btn = left>0 ? '<button class="btn small ghost" disabled>冷卻 '+left+' 步</button>' : '<button class="btn small" data-pp="skill" data-id="'+id+'">🧦 靜步</button>';
      prog = '夥伴技「靜步」：40 步內雜兵不接觸開戰（'+pd.limit+'）';
    } else if(id==='tin'){
      const left = cdLeft('prop_tin');
      btn = left>0 ? '<button class="btn small ghost" disabled>冷卻 '+left+' 步</button>' : '<button class="btn small" data-pp="skill" data-id="'+id+'">🥫 開罐</button>';
      prog = '夥伴技「開罐」：'+pd.desc+'（'+pd.limit+'）';
    } else {
      btn = '<button class="btn small ghost" disabled>被動生效中</button>';
      prog = '被動「'+pd.skill+'」：'+pd.desc;
    }
    return '<div class="pmrow"><img src="'+AVA+id+'.webp" alt="">'+
      '<div class="inf"><div class="nm">'+pd.name+(own?'（夥伴）':'')+'</div>'+
      '<div class="st">'+prog+'</div></div>'+btn+'</div>';
  }).join('');
  const ownN = Object.keys(PROP_PARTNERS).filter(id=>P.partners[id]).length;
  openPanel('<h3>🧺 道具夥伴</h3>'+
    '<div class="msg">斷腿椅子、空的鐵櫃、發霉棉被、一雙襪子、過期罐頭、壞掉的手電筒——收服後不佔編隊格：三隻被動自動生效，三隻的主動技在這裡使用（野外限定）。\n已收服 '+ownN+'／6</div>'+
    rows +
    '<div class="rowbtns"><button class="btn small" data-pp="chapters">📖 主角章節</button><button class="btn small" data-pp="back">回小鎮</button></div>');
  $('#panel').querySelectorAll('[data-pp]').forEach(b=>{ b.onclick=()=>{
    const act = b.dataset.pp, id = b.dataset.id;
    if(act==='back'){ closePanel(); openTown(); return; }
    if(act==='chapters'){ openChapters(); return; }
    if(act==='start'){ propStart(id, false); return; }
    if(act==='skill'){
      const r = propSkill(id);
      if(r==='good') panelMsg('🥫 開罐', '居然沒壞！全隊回復 HP/SP 15%。', [{label:'🧺 繼續', fn:openPartners}, {label:'回小鎮', fn:openTown}], {avatar:'tin'});
      else if(r==='bad') panelMsg('🥫 開罐', '拉肚子了……全隊 HP −5%。過期罐頭，果然不能賭。', [{label:'🧺 繼續', fn:openPartners}, {label:'回小鎮', fn:openTown}], {avatar:'tin'});
      else if(r && id==='chair') panelMsg('🪑 歇腳', '在斷腿椅子上坐了一會兒，全隊回復 HP/SP 10%。', [{label:'🧺 繼續', fn:openPartners}, {label:'回小鎮', fn:openTown}], {avatar:'chair'});
      else if(r && id==='sock') panelMsg('🧦 靜步', '穿上襪子，腳步聲消失了。40 步內雜兵不會接觸開戰。', [{label:'🧺 繼續', fn:openPartners}, {label:'回小鎮', fn:openTown}], {avatar:'sock'});
      else panelMsg('🧺 道具夥伴', '現在還不能用（戰鬥中、冷卻中，或尚未收服）。', [{label:'🧺 繼續', fn:openPartners}], {avatar:id});
    }
  }; });
}

/* ---------- 走查鉤子（擴充） ---------- */
__TV.storyState = function(){ return storyRun ? { kind:storyRun.kind, id:storyRun.id, idx:storyRun.idx, phase:storyRun.phase, awaitBattle:storyRun.awaitBattle } : null; };
__TV.startStory = startStory;
__TV.storyNext = storyNext;
__TV.startFinale = startFinale;
__TV.sideAccept = sideAccept;
__TV.sideClaim = sideClaim;
__TV.sideState = sideState;
__TV.propStart = propStart;
__TV.propSkill = propSkill;
__TV.stageOf = stageOf;
__TV.finaleUnlocked = finaleUnlocked;
__TV.liveP = function(){ return P; };
__TV.SIDE_QUESTS = SIDE_QUESTS;
__TV.CHAPTER2 = CHAPTER2;
__TV.CHAPTER3 = CHAPTER3;
