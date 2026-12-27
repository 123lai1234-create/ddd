/* ── ksever 版成就註冊表（未啟用評估）────────────────────────────
 * 來源：ksever 官方更新紀錄（https://lockdown-survival.ksever.com/
 * release-notes，2026-12-27 查證）：
 *   - 2026-10-14 成就機制上線；10-21「新增多項成就」；11-11「新增
 *     54 項成就。條件不公開，自己玩出來。」——54 是該日「新增」的
 *     數量，不是成就總數；全部成就的達成條件官方明言不公開。
 *   - 11-11 六項改名（舊名同時成為另一批新成就），是公開來源中
 *     唯一找得到的名字，共 12 個，收錄於下。
 *   - 11-11 稀有度重新分級（分級內容未公開）；11-13 部分徽章換
 *     專屬插圖。成就為徽章蒐藏，公開來源無遊戲內獎勵。
 *
 * 因此本表所有項目 condition 一律 null（未公開）、evaluable
 * 一律 false：條件不存在就不自動頒發，絕不以名稱語意猜條件。
 * 本表「不」被 acct-store.js 引用、不進 /api/me 的 defs，原版
 * 46 項（achv-defs.js）的評估與客戶端顯示完全不受影響。
 * 日後取得逐項定義（名稱＋條件）後，補上 condition 並在
 * acct-store 加對應評估，才把 evaluable 改為 true。
 * ──────────────────────────────────────────────────────────────── */

export const KS_ACHV_META = {
  announcedAdditions: 54,          // 2026-11-11 公告「新增」的數量
  announcedAt: "2026-11-11",
  conditionsDisclosed: false,      // 官方明言「條件不公開」
  documentedNames: 12,             // 公開來源可查證的名字數
  undocumentedMin: 42,             // 54 − 12，其餘名稱亦未公開
  source: "ksever release-notes (checked 2026-12-27)",
};

/* kind:
 *   renamed_to  —— 11-11 改名後的新名（舊徽章沿用、換名）
 *   former_name —— 改名前的舊名，11-11 起是另一項新成就 */
export const KS_ACHV_DEFS = [
  { id: "ks_firepower",     name: "火力壓制",   kind: "renamed_to",  renamedFrom: "軍火之王",   condition: null, tier: null, evaluable: false },
  { id: "ks_musou",         name: "無雙亂舞",   kind: "renamed_to",  renamedFrom: "拔刀齋",     condition: null, tier: null, evaluable: false },
  { id: "ks_bagua",         name: "八卦掌回天", kind: "renamed_to",  renamedFrom: "一拳超人",   condition: null, tier: null, evaluable: false },
  { id: "ks_sniper_king",   name: "狙擊王",     kind: "renamed_to",  renamedFrom: "砲王之王",   condition: null, tier: null, evaluable: false },
  { id: "ks_drain_hiccup",  name: "吸到打嗝",   kind: "renamed_to",  renamedFrom: "吸血鬼之王", condition: null, tier: null, evaluable: false },
  { id: "ks_street_rat",    name: "過街老鼠",   kind: "renamed_to",  renamedFrom: "全民公敵",   condition: null, tier: null, evaluable: false },
  { id: "ks_warlord",       name: "軍火之王",   kind: "former_name", renamedTo: "火力壓制",     condition: null, tier: null, evaluable: false },
  { id: "ks_blade",         name: "拔刀齋",     kind: "former_name", renamedTo: "無雙亂舞",     condition: null, tier: null, evaluable: false },
  { id: "ks_one_punch",     name: "一拳超人",   kind: "former_name", renamedTo: "八卦掌回天",   condition: null, tier: null, evaluable: false },
  { id: "ks_rocket_king",   name: "砲王之王",   kind: "former_name", renamedTo: "狙擊王",       condition: null, tier: null, evaluable: false },
  { id: "ks_vampire_king",  name: "吸血鬼之王", kind: "former_name", renamedTo: "吸到打嗝",     condition: null, tier: null, evaluable: false },
  { id: "ks_public_enemy",  name: "全民公敵",   kind: "former_name", renamedTo: "過街老鼠",     condition: null, tier: null, evaluable: false },
];
