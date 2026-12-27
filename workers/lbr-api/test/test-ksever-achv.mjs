/* ksever 成就註冊表单元測試（不需啟 Worker）：
 * - 註冊表可載入、12 個公開名字齊全且不重複
 * - 每一項 condition 為 null、evaluable 為 false（條件未公開就不頒發）
 * - 與原版 46 項目錄 id 不重疊，原版目錄維持 46 項
 * - recordGame 跑完整局後不會頒出任何 ks_ 成就
 * node test/test-ksever-achv.mjs */
import { KS_ACHV_DEFS, KS_ACHV_META } from "../src/achv-defs-ksever.js";
import { ACHV_DEFS, recordGame } from "../src/acct-store.js";

let failures = 0;
const check = (n, c, x = "") => { if (c) console.log(`  ✓ ${n}`); else { failures++; console.log(`  ✗ ${n} ${x}`); } };

check("註冊表 12 項", KS_ACHV_DEFS.length === 12, `got ${KS_ACHV_DEFS.length}`);
check("名字不重複", new Set(KS_ACHV_DEFS.map((d) => d.name)).size === 12);
check("id 不重複", new Set(KS_ACHV_DEFS.map((d) => d.id)).size === 12);
const expectNames = ["火力壓制", "無雙亂舞", "八卦掌回天", "狙擊王", "吸到打嗝", "過街老鼠",
  "軍火之王", "拔刀齋", "一拳超人", "砲王之王", "吸血鬼之王", "全民公敵"];
check("12 個名字與官方更新紀錄一致",
  expectNames.every((n) => KS_ACHV_DEFS.some((d) => d.name === n)));
check("全部 condition 未公開（null）", KS_ACHV_DEFS.every((d) => d.condition === null));
check("全部 evaluable=false", KS_ACHV_DEFS.every((d) => d.evaluable === false));
check("改名對照成對", KS_ACHV_DEFS.filter((d) => d.kind === "renamed_to").length === 6
  && KS_ACHV_DEFS.filter((d) => d.kind === "former_name").length === 6);
check("meta 標明新增 54 項且條件未公開",
  KS_ACHV_META.announcedAdditions === 54 && KS_ACHV_META.conditionsDisclosed === false);

check("原版目錄維持 46 項", ACHV_DEFS.length === 46, `got ${ACHV_DEFS.length}`);
check("ks id 與原版 id 零重疊",
  !KS_ACHV_DEFS.some((d) => ACHV_DEFS.some((a) => a.id === d.id)));

/* recordGame 整合：完整一局後，新解鎖只會是原版目錄內的 id */
const mem = new Map();
const storage = {
  get: async (k) => (mem.has(k) ? mem.get(k) : null),
  put: async (k, v) => { mem.set(k, v); },
  delete: async (k) => { mem.delete(k); },
};
const game = {
  id: "T-1", code: "T001", endedAt: Date.now(), kind: "rounds", rounds: 6,
  trades: { subA: 3 },
  flags: { subA: { flawless: true, lastBreath: false, revive: false, selfSufficient: true, goldHeist: true, airdrop: true, undying: false, flyer: false, vsAi: true } },
  players: [
    { sub: "subA", name: "甲", bot: false, prof: "hacker", rank: 1, alive: true, hp: 10 },
    { sub: null, name: "AI", bot: true, prof: null, rank: 2, alive: true, hp: 5 },
  ],
};
const unlocked = await recordGame(storage, game);
const ids = (unlocked.subA || []).map((u) => u.id);
check("recordGame 有頒出原版成就", ids.length > 0, JSON.stringify(ids));
check("recordGame 不頒任何 ks_ 成就", ids.every((id) => !id.startsWith("ks_")), JSON.stringify(ids));

console.log(failures ? `\n✗ ${failures} 項失敗` : "\n✓ 全部通過");
process.exit(failures ? 1 : 0);
