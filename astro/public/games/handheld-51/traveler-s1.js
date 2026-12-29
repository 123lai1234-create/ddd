"use strict";
/* ================= 資料：51 隻角色與職業 ================= */
const CHARS = [
 ["arsonist","縱火犯"],["ashen","阿燼"],["assassin","刺客"],["bartender","飲品師"],
 ["berserker","狂戰士"],["bodyguard","保鑣"],["bomb","橡膠人"],["boss","黑社會老大"],
 ["butcher","屠夫"],["chef","廚師"],["chemist","化學家"],["climber","攀岩者"],
 ["courier","郵差"],["detective","私家偵探"],["diver","潛水員"],["exorcist","還魂師"],
 ["fatty","肥宅"],["fatty2","肥宅二號"],["gambler","賭徒"],["geneFreak","基因怪人"],
 ["gourmet","老饕"],["hacker","黑客"],["herbalist","草藥師"],["hunter","獵人"],
 ["janitor","清潔工"],["leader","團長"],["lucky","幸運兒"],["medic","醫官"],
 ["merc","雇傭兵"],["miner","礦工"],["paramedic","急救員"],["qing","晴"],
 ["runner","馬拉松跑者"],["scavenger","拾荒者"],["sentinel","哨兵"],["shade","暗影使者"],
 ["sniper","狙擊手"],["survivor","求生教官"],["tamer","馴獸師"],["trucker","貨車司機"],
 ["tycoon","富豪"],["vampire","吸血鬼"],["veteran","鐵血老兵"],["witch","女巫"],
 ["mediocre","庸才"]
];
const PROPS = [
 ["chair","斷腿椅子"],["locker","空的鐵櫃"],["quilt","發霉棉被"],
 ["sock","一雙襪子"],["tin","過期罐頭"],["torch","壞掉的手電筒"]
];
const NAME = {}; CHARS.concat(PROPS).forEach(([id,n])=>NAME[id]=n); NAME['boy']='可愛男孩';
const ROSTER = ['boy'].concat(CHARS.map(c=>c[0]));

/* 屬性：劍 槍 匕 弓 火 冰 雷 光 暗 */
const ATTRS = { sword:'劍', spear:'槍', dagger:'匕首', bow:'弓', fire:'火', ice:'冰', thunder:'雷', light:'光', dark:'暗' };
const ATTR_ICON = { sword:'🗡️', spear:'🔱', dagger:'🔪', bow:'🏹', fire:'🔥', ice:'❄️', thunder:'⚡', light:'✨', dark:'🌑' };

/* 職業：hp/sp/pow=Lv1 基礎，ghp/gpow=每級成長；skills=[名稱,屬性,倍率,段數,耗SP,種類(dmg/heal/drain)] */
const JOBS = {
 boy:      {job:'見習旅人', weapon:'sword', hp:66, sp:22, pow:14, ghp:8, gpow:2, intro:'背起行囊的小男孩，劍法還生澀，眼睛卻閃著對世界的好奇。', skills:[['連斬','sword',0.75,2,4,'dmg'],['星光斬','light',1.7,1,8,'dmg']]},
 arsonist: {job:'縱火術士', weapon:'fire', hp:56, sp:28, pow:15, ghp:6, gpow:3, intro:'玩火的人不怕燙。他指尖的火苗，是這趟旅程最危險的照明。', skills:[['火球術','fire',1.5,1,5,'dmg'],['爆裂焰','fire',2.3,1,11,'dmg']]},
 ashen:    {job:'灰燼劍士', weapon:'sword', hp:64, sp:22, pow:15, ghp:7, gpow:2, intro:'從餘燼裡走出來的人，劍刃上還沾著沒燒完的故事。', skills:[['灰燼斬','sword',1.6,1,5,'dmg'],['暗影襲','dark',1.9,1,9,'dmg']]},
 assassin: {job:'暗殺者', weapon:'dagger', hp:58, sp:24, pow:16, ghp:6, gpow:3, intro:'沒人看過他出手——看過的人，都沒辦法說出口了。', skills:[['毒刃','dagger',1.5,1,5,'dmg'],['背刺','dagger',2.4,1,11,'dmg']]},
 bartender:{job:'調酒師', weapon:'ice', hp:60, sp:26, pow:13, ghp:7, gpow:2, intro:'一杯冰鎮的安慰，是他給旅人最好的饋贈——敵人就沒這麼好運了。', skills:[['冰鎮重擊','ice',1.5,1,5,'dmg'],['特調回復','light',1.9,1,8,'heal']]},
 berserker:{job:'狂戰士', weapon:'spear', hp:76, sp:16, pow:17, ghp:9, gpow:3, intro:'怒氣就是他的燃料，槍尖所指之處，沒有退路。', skills:[['狂暴突刺','spear',1.6,1,5,'dmg'],['旋風槍','spear',0.8,2,9,'dmg']]},
 bodyguard:{job:'保鑣', weapon:'spear', hp:78, sp:18, pow:14, ghp:9, gpow:2, intro:'站在別人身前是他的職業病——哪怕這次只有他自己要保護。', skills:[['守護突擊','spear',1.5,1,5,'dmg'],['鐵壁反擊','sword',2.0,1,9,'dmg']]},
 bomb:     {job:'橡膠人', weapon:'spear', hp:70, sp:20, pow:15, ghp:8, gpow:2, intro:'全身都能伸縮自如，拳頭能打到三公尺外的壞人鼻子上。', skills:[['橡膠槍','spear',0.62,3,7,'dmg'],['彈跳重擊','spear',2.0,1,9,'dmg']]},
 boss:     {job:'黑道老大', weapon:'dagger', hp:74, sp:20, pow:16, ghp:8, gpow:3, intro:'他決定親自出馬走一趟——地城深處那個冒牌貨，欠他一個交代。', skills:[['暗器連擲','dagger',0.8,2,6,'dmg'],['衝刺連擊','sword',2.1,1,10,'dmg']]},
 butcher:  {job:'屠夫', weapon:'sword', hp:72, sp:16, pow:16, ghp:8, gpow:3, intro:'菜刀磨得雪亮。在他眼裡，魔物和待宰的豬只有尺寸差別。', skills:[['剁擊','sword',1.6,1,5,'dmg'],['分屍斬','sword',0.85,2,9,'dmg']]},
 chef:     {job:'大廚', weapon:'fire', hp:62, sp:24, pow:14, ghp:7, gpow:2, intro:'火候是他的信仰。敵人若不識相，就會被端上桌。', skills:[['炒鍋火焰','fire',1.5,1,5,'dmg'],['上菜連打','sword',0.8,2,8,'dmg'],['大廚補湯','light',1.8,1,9,'heal']]},
 chemist:  {job:'化學家', weapon:'thunder', hp:56, sp:28, pow:15, ghp:6, gpow:3, intro:'瓶瓶罐罐都是武器，爆炸只是實驗的副產品。', skills:[['電擊瓶','thunder',1.5,1,5,'dmg'],['爆裂藥劑','fire',2.2,1,11,'dmg']]},
 climber:  {job:'攀岩者', weapon:'spear', hp:64, sp:20, pow:15, ghp:7, gpow:2, intro:'再高的牆也攔不住他——地城的深淵，只是另一面岩壁。', skills:[['冰鎬擊','spear',1.5,1,5,'dmg'],['墜壁冰錐','ice',2.0,1,9,'dmg']]},
 courier:  {job:'郵差', weapon:'bow', hp:60, sp:22, pow:14, ghp:7, gpow:2, intro:'使命必達。這次要投遞的，是給魔王的一封戰書。', skills:[['急件投擲','bow',1.5,1,5,'dmg'],['連環投遞','bow',0.8,2,8,'dmg']]},
 detective:{job:'私家偵探', weapon:'dagger', hp:60, sp:24, pow:14, ghp:7, gpow:2, intro:'真相只有一個。他帶著放大鏡，也帶著防身的短刀。', skills:[['推理刺擊','dagger',1.6,1,5,'dmg'],['閃光彈','light',1.9,1,9,'dmg']]},
 diver:    {job:'潛水員', weapon:'spear', hp:66, sp:20, pow:15, ghp:8, gpow:2, intro:'深海教會他屏息與等待——獵物上鉤只需要一瞬間。', skills:[['魚叉突刺','spear',1.6,1,5,'dmg'],['深海冰流','ice',2.0,1,9,'dmg']]},
 exorcist: {job:'還魂師', weapon:'light', hp:60, sp:28, pow:14, ghp:6, gpow:3, intro:'遊走生死邊界的人。聖光所到之處，亡者安息，生者振作。', skills:[['聖光擊','light',1.6,1,5,'dmg'],['還魂秘術','light',2.6,1,12,'heal']]},
 fatty:    {job:'肥宅', weapon:'sword', hp:80, sp:16, pow:13, ghp:10, gpow:2, intro:'別小看他的模型劍——為了限量周邊，他什麼都做得出來。', skills:[['宅心斬','sword',1.5,1,5,'dmg'],['零食補給','light',1.7,1,7,'heal']]},
 fatty2:   {job:'肥宅二號', weapon:'bow', hp:78, sp:18, pow:14, ghp:9, gpow:2, intro:'彈弓百發百中，口袋裡永遠有下一顆石子，和下一包餅乾。', skills:[['彈弓連射','bow',0.8,2,6,'dmg'],['重擊彈','bow',2.0,1,9,'dmg']]},
 gambler:  {job:'賭徒', weapon:'dagger', hp:58, sp:24, pow:15, ghp:6, gpow:3, intro:'把命運押上桌的人從不回頭——下一把，骰子會說話。', skills:[['賭命刺','dagger',1.9,1,6,'dmg'],['命運輪盤','dark',2.2,1,10,'dmg']]},
 geneFreak:{job:'基因怪人', weapon:'dark', hp:68, sp:24, pow:16, ghp:8, gpow:3, intro:'實驗室的意外造就了他，也讓他比誰都想走到地城最深處找答案。', skills:[['觸手擊','dark',1.6,1,5,'dmg'],['基因爆裂','dark',2.3,1,11,'dmg']]},
 gourmet:  {job:'老饕', weapon:'fire', hp:64, sp:24, pow:13, ghp:7, gpow:2, intro:'為了一口傳說中的美味，他願意走進任何危險的廚房。', skills:[['品嚐火焰','fire',1.5,1,5,'dmg'],['美食療癒','light',2.0,1,9,'heal']]},
 hacker:   {job:'黑客', weapon:'thunder', hp:56, sp:28, pow:15, ghp:6, gpow:3, intro:'現實世界也有防火牆——他負責把它燒穿。', skills:[['電磁脈衝','thunder',1.6,1,5,'dmg'],['系統過載','thunder',2.3,1,11,'dmg']]},
 herbalist:{job:'草藥師', weapon:'dagger', hp:60, sp:26, pow:13, ghp:7, gpow:2, intro:'山野的每一株草都是他的藥箱，也是他的武器庫。', skills:[['毒粉','dark',1.5,1,5,'dmg'],['回復草','light',2.2,1,9,'heal']]},
 hunter:   {job:'獵人', weapon:'bow', hp:62, sp:22, pow:16, ghp:7, gpow:3, intro:'箭無虛發。魔物聽見弓弦聲的時候，通常已經太遲了。', skills:[['狙擊射擊','bow',1.7,1,5,'dmg'],['連珠箭','bow',0.8,2,8,'dmg']]},
 janitor:  {job:'清潔工', weapon:'spear', hp:68, sp:18, pow:14, ghp:8, gpow:2, intro:'拖把橫掃千軍。地城再髒，也髒不過他打掃過的廁所。', skills:[['拖把橫掃','spear',1.5,1,5,'dmg'],['強力清潔劑','ice',1.9,1,9,'dmg']]},
 leader:   {job:'團長', weapon:'sword', hp:68, sp:22, pow:15, ghp:8, gpow:2, intro:'一個人出發的團長，號令只能喊給自己聽——但氣勢不減。', skills:[['號令斬','sword',1.6,1,5,'dmg'],['激勵','light',0,1,6,'heal'],['團長連斬','sword',0.85,2,10,'dmg']]},
 lucky:    {job:'幸運兒', weapon:'dagger', hp:60, sp:24, pow:14, ghp:7, gpow:2, intro:'運氣也是實力的一種——他的運氣，好到連魔王都忌妒。', skills:[['幸運刺','dagger',1.7,1,5,'dmg'],['奇蹟一擊','light',2.3,1,10,'dmg']]},
 medic:    {job:'醫官', weapon:'dagger', hp:62, sp:26, pow:13, ghp:7, gpow:2, intro:'手術刀能救人，也能止血——敵人的血。', skills:[['聖光治療','light',2.4,1,9,'heal'],['精準切開','dagger',1.8,1,8,'dmg']]},
 merc:     {job:'雇傭兵', weapon:'sword', hp:70, sp:18, pow:16, ghp:8, gpow:3, intro:'拿錢辦事，這次的委託人是他自己，報酬是魔王的首級。', skills:[['傭兵斬','sword',1.6,1,5,'dmg'],['連續斬擊','sword',0.8,2,9,'dmg']]},
 miner:    {job:'礦工', weapon:'spear', hp:72, sp:16, pow:16, ghp:9, gpow:3, intro:'地底是他的主場。十字鎬敲得開岩層，也敲得開魔物的頭盔。', skills:[['鎬頭重擊','spear',1.7,1,5,'dmg'],['爆破作業','fire',2.1,1,10,'dmg']]},
 paramedic:{job:'急救員', weapon:'dagger', hp:64, sp:24, pow:13, ghp:7, gpow:2, intro:'黃金救援時間他最懂——包括把自己從鬼門關拉回來。', skills:[['急救刀','dagger',1.5,1,5,'dmg'],['腎上腺素','light',2.1,1,9,'heal']]},
 qing:     {job:'晴使者', weapon:'light', hp:60, sp:27, pow:14, ghp:6, gpow:3, intro:'她走過的地方烏雲就散。地城的黑暗，正等著被她照亮。', skills:[['晴光','light',1.6,1,5,'dmg'],['烈日灼燒','fire',2.1,1,10,'dmg']]},
 runner:   {job:'馬拉松跑者', weapon:'spear', hp:62, sp:20, pow:15, ghp:7, gpow:3, intro:'四十二公里都跑完了，地城這點路，算熱身。', skills:[['疾風突刺','spear',1.6,1,5,'dmg'],['風速連擊','spear',0.8,2,8,'dmg']]},
 scavenger:{job:'拾荒者', weapon:'dagger', hp:62, sp:20, pow:14, ghp:7, gpow:2, intro:'垃圾堆裡淘出的武器，照樣能打贏——他淘到的可不只武器。', skills:[['廢鐵刺','dagger',1.5,1,5,'dmg'],['撿到的炸藥','fire',2.1,1,10,'dmg']]},
 sentinel: {job:'哨兵', weapon:'bow', hp:64, sp:20, pow:15, ghp:8, gpow:2, intro:'站了十年崗，眼力練得比鷹還利。風吹草動都逃不過他的箭。', skills:[['警戒射擊','bow',1.6,1,5,'dmg'],['穿透箭','bow',2.1,1,10,'dmg']]},
 shade:    {job:'暗影使者', weapon:'dark', hp:60, sp:26, pow:16, ghp:6, gpow:3, intro:'影子是他的披風，黑暗是他的故鄉。', skills:[['影襲','dark',1.7,1,5,'dmg'],['虛空裂斬','dark',2.4,1,11,'dmg']]},
 sniper:   {job:'狙擊手', weapon:'bow', hp:60, sp:22, pow:17, ghp:6, gpow:3, intro:'一千公尺外，他能打中一枚硬幣——或魔王的眉心。', skills:[['精準狙擊','bow',1.9,1,6,'dmg'],['爆頭','bow',2.5,1,12,'dmg']]},
 survivor: {job:'求生教官', weapon:'spear', hp:70, sp:20, pow:14, ghp:8, gpow:2, intro:'野外求生第一課：活下去。他已經上了幾百課。', skills:[['求生矛','spear',1.5,1,5,'dmg'],['營火爆裂','fire',2.0,1,9,'dmg']]},
 tamer:    {job:'馴獸師', weapon:'bow', hp:62, sp:22, pow:14, ghp:7, gpow:2, intro:'長鞭一甩，猛獸俯首。地城的魔物，也得學會聽話。', skills:[['長鞭抽擊','bow',1.6,1,5,'dmg'],['馴獸衝鋒','spear',2.0,1,9,'dmg']]},
 trucker:  {job:'貨車司機', weapon:'sword', hp:74, sp:16, pow:15, ghp:9, gpow:2, intro:'扳手比方向盤還熟。長途開久了，什麼路況都不怕。', skills:[['扳手重擊','sword',1.8,1,5,'dmg'],['引擎過載','thunder',2.0,1,9,'dmg']]},
 tycoon:   {job:'富豪', weapon:'light', hp:62, sp:24, pow:14, ghp:7, gpow:2, intro:'錢能解決大部分問題；解決不了的，他就買更貴的武器。', skills:[['金幣投擲','bow',1.6,1,5,'dmg'],['鈔能力','light',2.3,1,11,'dmg']]},
 vampire:  {job:'吸血鬼', weapon:'dark', hp:64, sp:24, pow:16, ghp:7, gpow:3, intro:'活了幾百年的貴族，地城的黑暗對他來說像回家。', skills:[['血爪','dark',1.6,1,5,'dmg'],['鮮血盛宴','dark',1.8,1,10,'drain']]},
 veteran:  {job:'鐵血老兵', weapon:'sword', hp:74, sp:18, pow:16, ghp:9, gpow:3, intro:'身上的疤是他的勳章。最後一戰，他要自己挑地方。', skills:[['軍刀斬','sword',1.6,1,5,'dmg'],['老兵連擊','sword',0.62,3,10,'dmg']]},
 witch:    {job:'女巫', weapon:'ice', hp:56, sp:30, pow:15, ghp:6, gpow:3, intro:'三系法術信手拈來。魔王的盾再厚，也怕元素輪流敲門。', skills:[['冰霜咒','ice',1.5,1,5,'dmg'],['烈焰咒','fire',1.8,1,8,'dmg'],['落雷咒','thunder',2.1,1,10,'dmg']]},
 mediocre: {job:'庸才', weapon:'sword', hp:66, sp:20, pow:13, ghp:8, gpow:2, intro:'平平無奇的普通人。但誰說普通人不能打倒魔王？', skills:[['平庸斬','sword',1.5,1,5,'dmg'],['意外一擊','light',2.2,1,10,'dmg']]}
};

/* ================= 敵人 ================= */
/* def: hp, pow, shield, weak[], exp, gold, scale(顯示大小) */
const ENEMIES = {
  sock:   {hp:30, pow:8,  shield:2, weak:['fire','sword'],        exp:14, gold:10, scale:0.9},
  tin:    {hp:36, pow:9,  shield:2, weak:['spear','thunder'],     exp:16, gold:12, scale:0.9},
  chair:  {hp:42, pow:10, shield:3, weak:['fire','bow'],          exp:19, gold:14, scale:1.0},
  torch:  {hp:32, pow:10, shield:2, weak:['ice','thunder'],       exp:17, gold:15, scale:0.9},
  quilt:  {hp:48, pow:9,  shield:3, weak:['fire','dagger'],       exp:21, gold:13, scale:1.05},
  locker: {hp:56, pow:11, shield:4, weak:['thunder','spear'],     exp:26, gold:20, scale:1.05},
  janitor:{hp:52, pow:11, shield:3, weak:['dark','bow'],          exp:24, gold:18, scale:1.0, pre:'野生的'},
  fatty:  {hp:60, pow:10, shield:3, weak:['thunder','dagger'],    exp:25, gold:22, scale:1.05, pre:'野生的'},
  assassin:{hp:78, pow:15, shield:4, weak:['light','spear'],      exp:46, gold:34, scale:1.0, pre:'失控的'},
  berserker:{hp:96, pow:16, shield:5, weak:['ice','dagger'],      exp:54, gold:38, scale:1.05, pre:'失控的'},
  vampire:{hp:88, pow:15, shield:5, weak:['light','fire'],        exp:56, gold:44, scale:1.0, pre:'失控的'},
  geneFreak:{hp:92, pow:15, shield:5, weak:['fire','light'],      exp:55, gold:40, scale:1.05, pre:'失控的'},
  shade:  {hp:80, pow:16, shield:4, weak:['light','sword'],       exp:52, gold:42, scale:1.0, pre:'失控的'},
  witch:  {hp:76, pow:17, shield:4, weak:['dark','bow'],          exp:53, gold:46, scale:1.0, pre:'失控的'},
  hunter: {hp:84, pow:15, shield:5, weak:['dark','ice'],          exp:50, gold:36, scale:1.0, pre:'失控的'}
};
const FIELD_POOL = ['sock','tin','chair','torch','quilt','locker','janitor','fatty'];
const DUNGEON_POOL = ['assassin','berserker','vampire','geneFreak','shade','witch','hunter'];
const BOSS_DEF = { id:'boss', name:'黑社會老大・影', hp:430, pow:17, shield:9,
  weak:['sword','thunder','dark'], exp:320, gold:500, scale:1.5 };
const ITEMS = {
  potionS:{name:'小藥草', price:30, heal:45, desc:'回復 45 HP'},
  potionM:{name:'大藥草', price:80, heal:120, desc:'回復 120 HP'},
  ether:  {name:'以太藥水', price:60, healSP:12, desc:'回復 12 SP'},
  potionL:{name:'強效藥', price:150, heal:200, desc:'回復 200 HP（稀有貨，化學家可調合）'},
  tent:   {name:'營具', price:150, desc:'求生教官紮營用（可重複使用）'}
};
