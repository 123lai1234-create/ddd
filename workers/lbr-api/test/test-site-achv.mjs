/* 本站自建成就目錄（80 項）移植測試（不需啟 Worker）：
 * - 目錄完整性：80 項、id 唯一、全 catalog="site"、與來源
 *   LS.ACHIEVEMENTS 逐項對照（名稱／分類／稀有度）
 * - 與原版 46 項、ksever 12 名 id 零重疊；ALL_ACHV_DEFS=126
 * - 評估器：來源語義、四項移植修正（彈無虛發／躺贏／針系列／全民公敵）
 * - recordGame 整合：game.site 入帳、推播清單、不重複頒發
 * node test/test-site-achv.mjs */
import { SITE_ACHV_DEFS, SITE_DEF_BY_ID, evaluateSiteAchv, siteDefId } from "../src/achv-defs-site.js";
import { ACHV_DEFS, ALL_ACHV_DEFS, recordGame } from "../src/acct-store.js";
import { KS_ACHV_DEFS } from "../src/achv-defs-ksever.js";
import { E, D } from "../src/engine-host.js";

let failures = 0;
const check = (n, c, x = "") => { if (c) console.log(`  ✓ ${n}`); else { failures++; console.log(`  ✗ ${n} ${x}`); } };

/* ── 目錄完整性 ─────────────────────────────────────────── */
check("本站目錄 80 項", SITE_ACHV_DEFS.length === 80, `got ${SITE_ACHV_DEFS.length}`);
check("id 不重複", new Set(SITE_ACHV_DEFS.map((d) => d.id)).size === 80);
check("全數 st_ 前綴且 catalog=site",
  SITE_ACHV_DEFS.every((d) => d.id.startsWith("st_") && d.catalog === "site"));
check("顯示欄位齊全（icon/name/desc/cat=單局/tier∈1..3）",
  SITE_ACHV_DEFS.every((d) => d.icon && d.name && d.desc && d.cat === "單局" && [1, 2, 3].includes(d.tier)));

/* 與來源目錄逐項對照（vendor data.js 的 LS.ACHIEVEMENTS 與單機版同源） */
const srcDefs = D.ACHIEVEMENTS || [];
check("來源目錄也是 80 項", srcDefs.length === 80, `got ${srcDefs.length}`);
check("80 項逐項對照來源（id/名稱/分類/稀有度）",
  srcDefs.every((s) => {
    const d = SITE_DEF_BY_ID.get(siteDefId(s.id));
    return d && d.name === s.name && d.group === s.group && d.rtier === s.tier;
  }));

/* 三目錄並存、零重疊 */
check("原版目錄維持 46 項", ACHV_DEFS.length === 46);
check("st_ 與原版 id 零重疊", !SITE_ACHV_DEFS.some((d) => ACHV_DEFS.some((a) => a.id === d.id)));
check("st_ 與 ks_ id 零重疊", !SITE_ACHV_DEFS.some((d) => KS_ACHV_DEFS.some((a) => a.id === d.id)));
check("ALL_ACHV_DEFS = 46+80=126，前 46 為原版",
  ALL_ACHV_DEFS.length === 126 && ALL_ACHV_DEFS.slice(0, 46).every((d, i) => d.id === ACHV_DEFS[i].id));

/* ── 評估器 ─────────────────────────────────────────────── */
const baseStats = () => ({
  damageTotal: 0, damageCombat: 0, damageGas: 0, damageSupply: 0, damageOther: 0,
  damageFromHunger: 0, damageFromThirst: 0,
  fights: 0, wins: 0, losses: 0, maxSingleHit: 0, timesHit: 0,
  deaths: 0, revives: 0,
  pillsUsed: 0, adrenalsUsed: 0, saves: 0, healedTotal: 0,
  wineCount: 0, wineRolls: [], wineWins: 0, shadowDrain: 0,
  goldGot: 0, goldHeld: 0, goldSpent: 0,
  itemsGiven: 0, freeGot: 0,
  junkTaken: 0, junkMax: 0, treasureFromDump: 0,
  detoxed: 0, gasVoteHits: 0,
  rocketShots: 0, rocketHitPlayers: 0, rocketHitCount: 0, rocketHitRounds: 0,
  steps: 0, maxSteps: 0, teleports: 0, climbs: 0, flights: 0,
  metCount: {}, opponents: {}, metSameRound: 0, sameRoomRounds: 0,
  supplyGave: 0, lowHp: false, lowHpThenHigh: 0, aliveRounds: 0, moneySpent: 0,
  lastSupplyDamage: 0, lastSupplyExempt: false, resupplyRuns: 0, exemptRuns: 0,
});
const mkPlayer = (stats = {}, extra = {}) => ({
  items: [], isShadow: false, hp: 10, maxHp: 10, roomId: "101",
  stats: { ...baseStats(), ...stats }, ...extra,
});
const ev = (p, playerCount = 4) => evaluateSiteAchv(E, p, { playerCount });

/* 來源語義：零傷害零戰鬥存活滿 6 回合 */
{
  const got = ev(mkPlayer({ aliveRounds: 6 }));
  check("來源語義：perfect/onlyHunger/fasting/loner/fullHp 到手",
    ["perfect", "onlyHunger", "fasting", "loner", "fullHp"].every((id) => got.includes(id)), JSON.stringify(got));
  check("躺贏（零戰鬥版）同時到手", got.includes("lyingWin"));
}
/* 修正 2：有戰鬥就不是躺贏，但仍是完美生存 */
{
  const got = ev(mkPlayer({ aliveRounds: 6, fights: 2, wins: 1 }));
  check("修正2：fights>0 時 lyingWin 不頒、perfect 照頒",
    got.includes("perfect") && !got.includes("lyingWin"), JSON.stringify(got));
}
/* 修正 1：彈無虛發——來源的「發射 1 發命中 0 人」不得頒；每發必中才頒 */
{
  const whiff = ev(mkPlayer({ rocketShots: 1, rocketHitCount: 0, rocketHitPlayers: 0 }));
  check("修正1：發射命中 0 人不頒 rocketPerfect", !whiff.includes("rocketPerfect"));
  const sharp = ev(mkPlayer({ rocketShots: 3, rocketHitCount: 3, rocketHitPlayers: 3 }));
  check("修正1：3 發命中 3 人次頒 rocketPerfect（＋rocketAce/rocketKing）",
    ["rocketPerfect", "rocketAce", "rocketKing"].every((id) => sharp.includes(id)), JSON.stringify(sharp));
  const sloppy = ev(mkPlayer({ rocketShots: 3, rocketHitCount: 2, rocketHitPlayers: 2 }));
  check("修正1：3 發只命中 2 人次不頒 rocketPerfect", !sloppy.includes("rocketPerfect"));
}
/* 修正 3：針系列改計腎上腺素；藥系列維持藥片 */
{
  const pills = ev(mkPlayer({ pillsUsed: 5 }));
  check("修正3：藥片 5 片頒 pill3/4/5、不頒 needle*",
    ["pill3", "pill4", "pill5"].every((id) => pills.includes(id))
    && !["needle3", "needle4", "needle5"].some((id) => pills.includes(id)), JSON.stringify(pills));
  const shots = ev(mkPlayer({ adrenalsUsed: 4 }));
  check("修正3：腎上腺素 4 次頒 needle3/4、不頒 pill*",
    ["needle3", "needle4"].every((id) => shots.includes(id))
    && !["pill3", "pill4", "pill5", "pill6"].some((id) => shots.includes(id)), JSON.stringify(shots));
}
/* 修正 4：全民公敵分母＝本局其他玩家數 */
{
  const partial = ev(mkPlayer({ opponents: { a: 1, b: 1 }, fights: 2 }), 4);
  check("修正4：4 人局只交手 2 人不頒 enemyOfAll", !partial.includes("enemyOfAll"));
  const all = ev(mkPlayer({ opponents: { a: 1, b: 1, c: 1 }, fights: 3 }), 4);
  check("修正4：4 人局交手全部 3 人頒 enemyOfAll", all.includes("enemyOfAll"));
}
/* 來源語義：終局持有數與暗影系 */
{
  const rich = ev(mkPlayer({}, {
    items: [
      { itemId: "gold_bar", quantity: 5 }, { itemId: "water", quantity: 5 },
      { itemId: "food", quantity: 5 }, { itemId: "junk", quantity: 6 },
    ],
  }));
  check("來源語義：持有型成就（gold5/supply5Both/junkKing/goldFullHp）",
    ["gold5", "gold4", "gold3", "supply5Both", "supply5Water", "supply5Food", "junkieFan", "junkKing", "goldFullHp"]
      .every((id) => rich.includes(id)), JSON.stringify(rich));
  const shadow = ev(mkPlayer(
    { damageTotal: 10, shadowDrain: 8 },
    { isShadow: true, roomId: "B701", hp: 0 }));
  check("來源語義：暗影系（haunt/vampireKing/drainedAlive/drainedDead）",
    ["haunt", "vampireKing", "vampire", "drainedAlive", "drainedDead"]
      .every((id) => shadow.includes(id)), JSON.stringify(shadow));
}

/* ── recordGame 整合 ────────────────────────────────────── */
const mem = new Map();
const storage = {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { mem.set(k, v); },
  delete: async (k) => { mem.delete(k); },
};
const game = {
  id: "T-9", code: "T009", endedAt: Date.now(), kind: "rounds", rounds: 6,
  trades: {}, flags: {},
  site: { subA: ["st_perfect", "st_lyingWin", "st_notreal"] },
  players: [
    { sub: "subA", name: "甲", bot: false, prof: "hacker", rank: 1, alive: true, hp: 10 },
    { sub: null, name: "AI", bot: true, prof: null, rank: 2, alive: true, hp: 5 },
  ],
};
const unlocked = await recordGame(storage, game);
const ids = (unlocked.subA || []).map((u) => u.id);
check("recordGame 頒出本站成就 st_perfect/st_lyingWin",
  ids.includes("st_perfect") && ids.includes("st_lyingWin"), JSON.stringify(ids));
check("recordGame 不頒目錄外 id（st_notreal 被擋）", !ids.includes("st_notreal"));
const unlocked2 = await recordGame(storage, { ...game, id: "T-10" });
check("recordGame 第二局不重複頒發已持有成就",
  !((unlocked2.subA || []).some((u) => u.id === "st_perfect")));
const have = mem.get("lbr:achv:subA") || {};
check("成就紀錄已寫入 storage（lbr:achv:subA）",
  !!have["st_perfect"] && !!have["st_lyingWin"] && !have["st_notreal"]);

console.log(failures ? `\n✗ ${failures} 項失敗` : "\n✓ 全部通過");
process.exit(failures ? 1 : 0);
