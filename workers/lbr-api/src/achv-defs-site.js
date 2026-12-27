/* ── 本站自建成就目錄（80 項，catalog: "site"）──────────────────
 * 來源：本站自寫單機版《禁閉逃殺》成就目錄——
 *   ddd repo frontend/games/lockdown-survival/js/data.js 的
 *   LS.ACHIEVEMENTS（名稱／分類／稀有度）＋同目錄 engine.js 的
 *   achievementsFor()（條件）。LBR 後端 vendor/engine.js 與單機版
 *   同源、achievementsFor 逐字相同，本移植直接呼叫該函式取得
 *   「來源語義」的達成清單，再套用下列修正，通過後由 room.js
 *   局終遙測送進 acct-store.js 頒發（{t:'achv'} 推播比照原版）。
 *
 * 與其他目錄的關係（三者並存、零覆蓋）：
 *   - 原版 46 項（achv-defs.js）：id 無前綴，完全未動。
 *   - ksever 註冊表（achv-defs-ksever.js）：ks_ 前綴、不可評估，未動。
 *   - 本目錄：st_ 前綴（來源 id 加 st_），catalog 欄位標 "site"，
 *     掛本站名義上線，不冒名 ksever。
 *
 * 顯示欄位對齊原版 defs 形狀（id/icon/name/desc/cat/tier）：
 *   - cat 一律「單局」（80 項皆為單局判定；客戶端成就面板只渲染
 *     單局／累計／職業三類）。
 *   - tier 為客戶端數字 1銅／2銀／3金；來源稀有度字串保留在 rtier：
 *     common→1、rare→2、epic→3、legendary→3（客戶端只有三階，
 *     legendary 與 epic 同列金階，原始分級以 rtier 為準）。
 *   - group 保留來源分類（survival/resource/combat/gas/medical/
 *     life/movement/luck），desc 為條件白話（照來源條件撰寫）。
 *
 * ── 移植修正（對來源條件的查實與處置，詳見 lbr-achv/PORT-REPORT.md）──
 * 1. rocketPerfect「彈無虛發」【真缺陷・已修】：來源條件是
 *    rocketShots≥1 且 rocketHitCount=0——發射過且「一人都沒命中」
 *    才頒，與名稱（每發必中）完全相反，判定寫反。引擎的命中計數
 *    是受害人次總和、無逐發紀錄，改以近似口徑：發射 ≥2 發且
 *    命中人次 ≥ 發射次數（平均每發至少命中一人）。
 * 2. lyingWin「躺贏玩家」【真缺陷・已修】：來源條件與 perfect
 *    「完美生存」完全相同（零傷害＋存活滿 6 回合），會重複頒發。
 *    照「躺贏＝沒出力就贏」的語義補上 fights=0（全程零戰鬥），
 *    與 perfect（可戰鬥但不受傷）區隔。
 * 3. needle 針系列【真缺陷・已修】：來源與 pill 藥系列共用
 *    pillsUsed 計數，門檻 3/4/5 完全重疊成同一條梯。遊戲內唯一
 *    的注射劑是腎上腺素（adrenalsUsed 有獨立計數），「針」在引擎
 *    裡沒有其他對應物——針系列改以 adrenalsUsed 判定（門檻不變
 *    3/4/5），藥系列維持 pillsUsed。
 * 4. enemyOfAll「全民公敵」【改定義・近似】：來源分母
 *    player.teamSize 在兩個 codebase 都從未被賦值（只有讀取），
 *    照原碼直譯等於「交手過 ≥1 人」即頒。改以本局其他玩家總數
 *    為分母（交手對象數 ≥ 本局人數−1）。
 * 其餘 76 項條件照來源 achievementsFor 原語義，不增不減。
 * ──────────────────────────────────────────────────────────────── */

export const SITE_ACHV_GROUPS = {
  survival: "生存", resource: "資源", combat: "戰鬥", gas: "毒氣",
  medical: "醫療", life: "生死", movement: "移動", luck: "運氣",
};

const TIER_NUM = { common: 1, rare: 2, epic: 3, legendary: 3 };
const def = (src, name, group, rtier, icon, desc) => ({
  id: `st_${src}`, src, catalog: "site",
  tier: TIER_NUM[rtier], rtier, group, cat: "單局",
  icon, name, desc,
});

export const SITE_ACHV_DEFS = [
  /* ── survival 生存 ── */
  def("perfect", "完美生存", "survival", "epic", "🌟", "全程沒有受到任何傷害，存活滿 6 回合"),
  def("onlyHunger", "毫髮無傷", "survival", "common", "🕊️", "戰鬥、毒氣、其他來源的傷害皆為 0"),
  def("fullHp", "ㄅ級分", "survival", "legendary", "💯", "終局時仍是滿血（非暗影）"),
  def("goldFullHp", "老子有錢", "survival", "epic", "💰", "終局滿血且持有金條 ≥1"),
  def("supply5Both", "豐衣足食", "survival", "legendary", "🍱", "終局持有水 ≥5 且糧食 ≥5"),
  def("supply4Both", "衣食無憂", "survival", "epic", "🧺", "終局持有水 ≥4 且糧食 ≥4"),
  def("supply5Water", "行走的水庫", "survival", "rare", "💧", "終局持有水 ≥5"),
  def("supply5Food", "家中有糧", "survival", "epic", "🍞", "終局持有糧食 ≥5"),
  def("loner", "獨行俠", "survival", "common", "🚶", "全程沒有遇見任何其他玩家"),
  def("fasting", "辟穀仙人", "survival", "common", "🧘", "全程沒有受到飢餓傷害"),
  /* ── resource 資源 ── */
  def("junkieFan", "拾荒狂熱者", "resource", "common", "🗑️", "終局持有垃圾 ≥3"),
  def("junkKing", "垃圾王", "resource", "rare", "👑", "終局持有垃圾 ≥6"),
  def("treasure", "寶物獵人", "resource", "common", "💎", "在垃圾場翻到寶物 ≥3 次"),
  def("gold5", "全球首富", "resource", "legendary", "🌍", "終局持有金條 ≥5"),
  def("gold4", "我爸郭X銘", "resource", "epic", "🏦", "終局持有金條 ≥4"),
  def("gold3", "土豪", "resource", "rare", "💵", "終局持有金條 ≥3"),
  def("goldGot4", "我家有礦", "resource", "rare", "⛏️", "累計取得金條 ≥4"),
  def("goldGot3", "掏金客", "resource", "rare", "🪙", "累計取得金條 ≥3"),
  def("freeGot4", "我全都要", "resource", "rare", "🎁", "免費取得道具 ≥4 次"),
  def("freeGot3", "Sugar Baby", "resource", "rare", "🍬", "免費取得道具 ≥3 次"),
  def("freeGave4", "大慈善家", "resource", "epic", "🎅", "送出道具 ≥4 次"),
  def("freeGave3", "糖果爸爸", "resource", "rare", "🍭", "送出道具 ≥3 次"),
  /* ── combat 戰鬥 ── */
  def("onePunch", "一拳超人", "combat", "rare", "👊", "單次承受傷害 ≥4（引擎口徑為承傷，照來源口徑）"),
  def("blade", "拔刀齋", "combat", "epic", "🗡️", "贏過戰鬥，且終局持有軍刀"),
  def("warlord", "軍火之王", "combat", "common", "🔫", "贏過戰鬥，且終局持有手槍或霰彈槍"),
  def("stalker", "跟蹤狂", "combat", "legendary", "👁️", "與同一位玩家相遇 ≥3 次"),
  def("warmonger", "好戰分子", "combat", "rare", "⚔️", "參與戰鬥 ≥3 場"),
  def("prey", "專屬獵物", "combat", "epic", "🎯", "與同一位對手交手 ≥2 次"),
  def("enemyOfAll", "全民公敵", "combat", "rare", "😤", "交手對象涵蓋本局所有其他玩家（移植改定義）"),
  def("peacemaker", "和平大使", "combat", "rare", "☮️", "零戰鬥且存活 ≥2 回合"),
  def("rocketPerfect", "彈無虛發", "combat", "epic", "🚀", "發射火箭 ≥2 發，命中人次不低於發射次數（移植修正）"),
  def("rocketKing", "砲王之王", "combat", "rare", "💥", "火箭命中玩家 ≥3 人次"),
  def("rocketAce", "神射手", "combat", "rare", "🏹", "火箭命中玩家 ≥2 人次"),
  def("masochist", "自虐狂", "combat", "common", "🩹", "總承傷 ≥10"),
  def("tough9", "金剛不壞", "combat", "rare", "🛡️", "總承傷 ≥9（非暗影）"),
  def("tough8", "銅皮鐵骨", "combat", "rare", "🧱", "總承傷 ≥8（非暗影）"),
  def("bigHit10", "血肉模糊", "combat", "common", "🩸", "總承傷 ≥10"),
  def("onehit", "皮開肉綻", "combat", "common", "🔪", "單次承受傷害 ≥4"),
  def("bombed3", "炸彈磁鐵", "combat", "legendary", "🧲", "被火箭波及受傷 ≥3 回合"),
  def("bombed2", "人形標靶", "combat", "rare", "📍", "被火箭波及受傷 ≥2 回合"),
  /* ── gas 毒氣 ── */
  def("purifier", "淨化大師", "gas", "legendary", "🧪", "成功解毒 ≥2 次"),
  def("gasCommander", "毒氣指揮官", "gas", "epic", "☠️", "投票投毒命中 ≥3 次"),
  def("oracle6", "毒氣預言家", "gas", "common", "🔮", "投票投毒命中 ≥6 次"),
  def("oracle5", "毒氣算命師", "gas", "rare", "🃏", "投票投毒命中 ≥5 次"),
  /* ── medical 醫療 ── */
  def("blackJack", "怪醫黑傑克", "medical", "legendary", "🩺", "總治療量 ≥ 自身最大生命"),
  def("resident", "住院醫師", "medical", "rare", "🏥", "總治療量 ≥10"),
  def("needle5", "重度針癮", "medical", "epic", "💉", "使用腎上腺素 ≥5 次（移植修正：針系列改計注射劑）"),
  def("needle4", "針不能停", "medical", "rare", "💉", "使用腎上腺素 ≥4 次（移植修正：針系列改計注射劑）"),
  def("needle3", "針不離手", "medical", "rare", "💉", "使用腎上腺素 ≥3 次（移植修正：針系列改計注射劑）"),
  def("save5", "閻王不收", "medical", "epic", "😇", "腎上腺素保命 ≥5 次"),
  def("save4", "不死之身", "medical", "rare", "❤️‍🩹", "腎上腺素保命 ≥4 次"),
  def("save3", "打不死的蟑螂", "medical", "rare", "❤️‍🩹", "腎上腺素保命 ≥3 次"),
  def("save2", "命還挺硬", "medical", "rare", "❤️‍🩹", "腎上腺素保命 ≥2 次"),
  def("pill6", "藥神", "medical", "legendary", "💊", "使用藥片 ≥6 片"),
  def("pill5", "藥罐子", "medical", "legendary", "💊", "使用藥片 ≥5 片"),
  def("pill4", "久病成醫", "medical", "epic", "💊", "使用藥片 ≥4 片"),
  def("pill3", "小病自理", "medical", "rare", "💊", "使用藥片 ≥3 片"),
  /* ── life 生死 ── */
  def("drainedDead", "精盡人亡", "life", "rare", "🪦", "化為暗影且總承傷 ≥5"),
  def("drainedAlive", "血牛", "life", "legendary", "🐂", "化為暗影且總承傷 ≥10"),
  def("haunt", "X地縛靈", "life", "common", "👻", "化為暗影且終局位於 B701"),
  def("vampireKing", "吸血鬼之王", "life", "epic", "🧛", "暗影吸血累計 ≥8"),
  def("vampire", "狂吸猛吸", "life", "rare", "🦇", "暗影吸血累計 ≥4"),
  def("phoenix", "不死鳳凰", "life", "legendary", "🔥", "復活 ≥1 次"),
  def("ninelives", "九命怪貓", "life", "epic", "🐱", "藥片＋腎上腺素使用合計 ≥9 次"),
  def("comeback", "逆轉人生", "life", "rare", "📈", "曾陷入低血量，終局生命 ≥8"),
  def("deadRevenge", "亡者逆襲", "life", "legendary", "⚰️", "復活過且贏得至少一場戰鬥"),
  def("lyingWin", "躺贏玩家", "life", "epic", "🛋️", "全程零傷害、零戰鬥，存活滿 6 回合（移植修正）"),
  def("thriceDead", "三生三逝", "life", "legendary", "♻️", "死亡 ≥3 次"),
  /* ── movement 移動 ── */
  def("jumper", "跳躍者", "movement", "common", "🌀", "傳送 ≥3 次"),
  def("slider", "滑梯愛好者", "movement", "rare", "🛝", "攀爬 ≥2 次"),
  def("airportVip", "機場 VIP", "movement", "legendary", "✈️", "飛行 ≥3 次"),
  def("frequentFlyer", "機場常客", "movement", "epic", "🛫", "飛行 ≥2 次"),
  def("miles", "累積里程", "movement", "rare", "👣", "總步數 ≥20"),
  def("runner35", "馬拉松跑者", "movement", "rare", "🏃", "單回合步數 ≥5"),
  def("runner30", "跑步愛好者", "movement", "common", "👟", "單回合步數 ≥4"),
  /* ── luck 運氣 ── */
  def("plainWater", "這是水吧", "luck", "legendary", "🚰", "終局持有水 ≥10"),
  def("unlucky4", "地獄倒楣鬼", "luck", "legendary", "🌧️", "最後 4 次飲酒骰都 ≤2"),
  def("unlucky3", "倒楣鬼", "luck", "legendary", "☔", "最後 3 次飲酒骰都 ≤2"),
  def("drunk5", "千杯不醉", "luck", "epic", "🍶", "飲酒 ≥5 次"),
  def("drunk4", "嗜酒如命", "luck", "epic", "🍺", "飲酒 ≥4 次"),
];

export const SITE_DEF_BY_ID = new Map(SITE_ACHV_DEFS.map((d) => [d.id, d]));
export const siteDefId = (src) => `st_${src}`;

/* 評估一位玩家本局達成的本站成就（回來源 id 陣列）。
 * E = vendor 引擎（engine-host 的 E）；player = 局終的引擎玩家
 * 物件；match = { playerCount }（本局玩家總數，enemyOfAll 分母用）。
 * 先取來源 achievementsFor 的原語義結果，再套用檔頭四項修正。 */
export function evaluateSiteAchv(E, player, match) {
  const s = (player && player.stats) || {};
  const out = new Set(E.achievementsFor(player, null));

  /* 修正 1：彈無虛發——來源條件寫反（命中 0 人才頒）。
   * 改近似口徑：發射 ≥2 發且命中人次 ≥ 發射次數。 */
  out.delete("rocketPerfect");
  if ((s.rocketShots || 0) >= 2 && (s.rocketHitCount || 0) >= (s.rocketShots || 0)) {
    out.add("rocketPerfect");
  }

  /* 修正 2：躺贏玩家——來源與完美生存同條件；補 fights=0 區隔。 */
  if (out.has("lyingWin") && (s.fights || 0) > 0) out.delete("lyingWin");

  /* 修正 3：針系列——來源與藥系列共用 pillsUsed；改計腎上腺素
   * 使用次數（遊戲內唯一的注射劑），門檻 3/4/5 不變。 */
  out.delete("needle3"); out.delete("needle4"); out.delete("needle5");
  if ((s.adrenalsUsed || 0) >= 3) out.add("needle3");
  if ((s.adrenalsUsed || 0) >= 4) out.add("needle4");
  if ((s.adrenalsUsed || 0) >= 5) out.add("needle5");

  /* 修正 4：全民公敵——來源分母 teamSize 從未被賦值；改以本局
   * 其他玩家總數為分母。 */
  out.delete("enemyOfAll");
  const others = Math.max(0, ((match && match.playerCount) || 0) - 1);
  if (others >= 1 && Object.keys(s.opponents || {}).length >= others) {
    out.add("enemyOfAll");
  }

  return [...out];
}
