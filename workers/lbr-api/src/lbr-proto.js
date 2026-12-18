/* ── LBR 原版協定對接層（純函式，可在 Node 單測）──────────────────
 * 把本站 vendor 引擎（LS.onlineCore / LS.engine，欄位 might/speed/
 * weight、道具 id gold_bar/junk/rocket_launcher、樓層 2F/1F）的資料
 * 轉成原版 online.html 客戶端協定（欄位 str/spd/wgt、道具 key
 * gold/trash/rocket、樓層 2/1/B1..B7）的形狀。
 * 契約全文見 ~/workspace/lbr-mirror-full/SNAPSHOT-CONTRACT.md。
 * 這裡不碰引擎邏輯，只做命名/形狀轉換與原版專屬的編排資料
 * （多輪志願分配戰報、旁白腳本、技能面板 stub）。
 * ──────────────────────────────────────────────────────────────── */
import { LS, E, C, D } from "./engine-host.js";

/* ── 命名轉換 ─────────────────────────────────────────────────── */
export const FLOOR_TO_CLIENT = { "2F": "2", "1F": "1", B1: "B1", B2: "B2", B3: "B3", B4: "B4", B5: "B5", B6: "B6", B7: "B7" };
export const FLOOR_TO_VENDOR = { "2": "2F", "1": "1F", B1: "B1", B2: "B2", B3: "B3", B4: "B4", B5: "B5", B6: "B6", B7: "B7" };
export const floorToClient = (f) => FLOOR_TO_CLIENT[f] || f;
export const floorToVendor = (f) => FLOOR_TO_VENDOR[String(f)] || null;

export const ITEM_TO_CLIENT = { gold_bar: "gold", junk: "trash", rocket_launcher: "rocket" };
export const ITEM_TO_VENDOR = { gold: "gold_bar", trash: "junk", rocket: "rocket_launcher" };
export const itemToClient = (id) => ITEM_TO_CLIENT[id] || id;
export const itemToVendor = (key) => ITEM_TO_VENDOR[key] || (D.ITEMS[key] ? key : null);

/* 引擎 genes {might,speed,weight} ↔ 客戶端 {str,spd,wgt} */
export const genesToClient = (g) => (g ? { str: g.might | 0, spd: g.speed | 0, wgt: g.weight | 0 } : null);
export const genesToVendor = (g) => {
  if (!g || typeof g !== "object") return null;
  const out = { might: Math.round(Number(g.str)), speed: Math.round(Number(g.spd)), weight: Math.round(Number(g.wgt)) };
  for (const k of Object.keys(out)) if (!Number.isFinite(out[k]) || out[k] < 0 || out[k] > 10) return null;
  return out;
};
/* 基因草稿（setup gene 步）：允許未配滿；只做範圍清理 */
export function cleanGeneDraft(g) {
  if (!g || typeof g !== "object") return null;
  const out = {};
  for (const k of ["str", "spd", "wgt"]) {
    const n = Math.round(Number(g[k]));
    if (!Number.isFinite(n)) return null;
    out[k] = Math.min(10, Math.max(0, n));
  }
  return out;
}
/* gene 步 step_ok 的完成條件：合計 10；速度 ≥1（gene_freak 例外：出生 +1） */
export function geneDraftComplete(draft, career) {
  if (!draft) return false;
  if (draft.str + draft.spd + draft.wgt !== 10) return false;
  return draft.spd >= 1 || career === "gene_freak";
}

/* ── 職業 id 對照（vendor 引擎 ↔ 原版客戶端）─────────────────────
 * 21 職業中 16 個同名，5 個不同名（順序即兩邊清單的對應位置）：
 *   mortician→undertaker、influencer→opinion_leader、
 *   warlock→cursemaster、poisoner→toxicologist、lucky→lucky_one
 * 伺服器內部一律存 vendor id，只在原版協定邊界轉換。 */
export const CAREER_TO_CLIENT = {
  mortician: "undertaker",
  influencer: "opinion_leader",
  warlock: "cursemaster",
  poisoner: "toxicologist",
  lucky: "lucky_one",
};
export const CAREER_TO_VENDOR = Object.fromEntries(
  Object.entries(CAREER_TO_CLIENT).map(([v, c]) => [c, v]),
);
export const careerToClient = (id) => (id ? CAREER_TO_CLIENT[id] || id : id);
export function careerToVendor(id) {
  if (typeof id !== "string") return null;
  if (CAREER_TO_VENDOR[id]) return CAREER_TO_VENDOR[id];
  return D.CAREER_MAP.has(id) ? id : null;
}
/* 分配戰報：prof/choices 轉客戶端 id（draw.key 含 vendor id 但客戶端
 * 只驗 sha256(key)==hash 與 index，key 內容不透明，不用轉） */
export function reportToClient(rep) {
  if (!rep) return rep;
  return {
    ...rep,
    picks: (rep.picks || []).map((pk) => ({ ...pk, choices: (pk.choices || []).map(careerToClient) })),
    stages: (rep.stages || []).map((st) => ({
      ...st,
      lines: (st.lines || []).map((ln) => (ln.prof ? { ...ln, prof: careerToClient(ln.prof) } : ln)),
    })),
  };
}

/* 引擎玩家 items [{itemId, quantity}] → 客戶端 hand [key,...]（攤平） */
export function handToClient(p) {
  const out = [];
  for (const it of (p && p.items) || []) {
    const n = Math.max(0, it.quantity | 0);
    for (let i = 0; i < n; i++) out.push(itemToClient(it.itemId));
  }
  return out;
}

/* 職業固定加成（顯示用；引擎在 buildOnlineGame 已把馴獸師 +1 併進
 * genes，轉換時要拆回來，客戶端自己會再加顯示。貨車司機 +5 負重
 * 引擎算在 capacityOf 裡、genes 不含，顯示時標 bonus。） */
export function bonusOf(p) {
  if (!p) return { str: 0, wgt: 0 };
  if (p.career === "beast_tamer") return { str: 1, wgt: 1 };
  if (p.career === "truck_driver") return { str: 0, wgt: 5 };
  return { str: 0, wgt: 0 };
}
export function genesDisplay(p) {
  const g = genesToClient(p.genes) || { str: 0, spd: 0, wgt: 0 };
  const b = bonusOf(p);
  if (p.career === "beast_tamer") { g.str -= b.str; g.wgt -= b.wgt; }
  return g;
}

/* ── 多輪志願分配（原版流程；公式照客戶端戰報公開的算法）─────────
 * 每輪：未綁定者送 1–3 志願（限剩餘職業）並 confirm；全員 confirm 後
 * 依志願序 S=1..3 分組綁定，多人搶同職業抽籤：
 *   key = `${seed}|R${round}|S${stage}|${career}|${候選人座位號,由小到大,逗號分隔}`
 *   hash = sha256(key)，index = parseInt(hash 前 8 碼, 16) % 候選人數
 * commit = sha256(seed)，開輪前先公開（setup.commit），分配後 公布 seed。
 * seed 由房間密種子衍生（roomSeedStr + round），伺服器無法事後改。
 * ──────────────────────────────────────────────────────────────── */
export function roundSeed(roomSeedStr, code, round) {
  return C.sha256Hex(`${roomSeedStr}|${code}|pick-round-${round}`);
}
export function roundCommit(seed) {
  return C.sha256Hex(seed);
}
const CAREER_IDS = () => D.CAREERS.map((c) => c.id);

/* choices 驗證（原版：1–3 個、不重複、限剩餘職業） */
export function validChoices(choices, taken) {
  if (!Array.isArray(choices) || choices.length < 1 || choices.length > 3) return null;
  const seen = new Set();
  const out = [];
  for (const id of choices) {
    if (typeof id !== "string" || !D.CAREER_MAP.has(id) || seen.has(id)) return null;
    if (taken && taken.has(id)) return null;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/* 跑一輪分配。players: [{pid, no, name, choices}]（只含未綁定者）。
 * 回 { bound: {pid: career}, report }（report 直接進 setup.reports）。 */
export function runPickRound({ seed, round, players }) {
  const commit = roundCommit(seed);
  const takenBefore = new Set();
  const stages = [];
  const bound = {};
  const remaining = new Set(players.map((p) => p.pid));
  for (let s = 1; s <= 3; s++) {
    const label = `第${["一", "二", "三"][s - 1]}志願`;
    const lines = [];
    const byCareer = new Map();
    for (const p of players) {
      if (!remaining.has(p.pid)) continue;
      const want = p.choices[s - 1];
      if (!want) continue;
      if (takenBefore.has(want) || boundTaken(bound, want)) {
        lines.push({ type: "skip", pid: p.pid, no: p.no, name: p.name, prof: want });
        continue;
      }
      if (!byCareer.has(want)) byCareer.set(want, []);
      byCareer.get(want).push(p);
    }
    for (const career of CAREER_IDS()) {
      const cands = byCareer.get(career);
      if (!cands || !cands.length) continue;
      if (cands.length === 1) {
        const w = cands[0];
        bound[w.pid] = career;
        remaining.delete(w.pid);
        lines.push({ type: "bind", pid: w.pid, no: w.no, name: w.name, prof: career });
      } else {
        const nos = cands.map((c) => c.no).sort((a, b) => a - b);
        const key = `${seed}|R${round}|S${s}|${career}|${nos.join(",")}`;
        const hash = C.sha256Hex(key);
        const index = parseInt(hash.slice(0, 8), 16) % nos.length;
        const winnerNo = nos[index];
        const winner = cands.find((c) => c.no === winnerNo);
        bound[winner.pid] = career;
        remaining.delete(winner.pid);
        lines.push({
          type: "bind", pid: winner.pid, no: winner.no, name: winner.name, prof: career,
          draw: { key, hash, nos, index },
          competitors: cands.map((c) => ({ name: c.name, no: c.no })),
        });
        for (const c of cands) {
          if (c.pid === winner.pid) continue;
          lines.push({ type: "lost", pid: c.pid, no: c.no, name: c.name, prof: career, winnerName: winner.name, winnerNo: winner.no });
        }
      }
    }
    stages.push({ label, lines });
  }
  const unbound = players.filter((p) => remaining.has(p.pid)).map((p) => ({ pid: p.pid, no: p.no, name: p.name }));
  const report = {
    round,
    picks: players.map((p) => ({ pid: p.pid, no: p.no, name: p.name, choices: p.choices.slice() })),
    stages,
    unbound,
    seed,
    commit,
  };
  return { bound, report };
}
function boundTaken(bound, career) {
  return Object.values(bound).includes(career);
}

/* ── 旁白腳本（lbr-narr 外掛契約）────────────────────────────────
 * narr = { kind:'land'|'judge'|'settle'|'review', round, title, sub,
 *          at: 伺服器 ms, end: 總時長 ms, lines: [{t: offset ms, k, v,
 *          on?, row?, who?: [no], pop?: 'shadow'|'food'|'bomb'|'revive'}] }
 * lines 的時間軸攤在 durMs 內；end = 最後一行 t + 尾巴。
 * ──────────────────────────────────────────────────────────────── */
export function buildNarr({ kind, round, title, sub, rows, durMs }) {
  const lines = (rows || []).map((r) => ({ k: r.k || "", v: r.v || "", ...(r.on ? { on: true } : {}), ...(r.who ? { who: r.who } : {}), ...(r.pop ? { pop: r.pop } : {}) }));
  const span = Math.max(1200, Math.min(durMs || 8000, lines.length * 1100 || 1200));
  lines.forEach((l, i) => { l.t = lines.length <= 1 ? 0 : Math.round((span * i) / lines.length); });
  return { kind, round, title: title || "", sub: sub || "", at: Date.now(), end: span + 1600, lines };
}

/* describe* 的純文字 block 群 → ann 的 {k,v} 行（judge/settle 分流：
 * title 含「結算」或「生命」的 block 歸 settle，其餘歸 judge）。 */
export function annRowsFromBlocks(blocks) {
  const judge = [];
  const settle = [];
  for (const b of blocks || []) {
    const target = /結算|生命/.test(b.title || "") ? settle : judge;
    for (const ln of b.lines || []) target.push({ k: b.title || "", v: ln });
  }
  return { judge, settle };
}

/* ── 技能面板 stub（you.skill）────────────────────────────────────
 * 原版每職業有專屬技能面板；vendor 引擎的技能模型不同（見契約文件
 * 「已知落差」）。這裡給每個職業面板讀取欄位的安全預設，讓面板能
 * 渲染「未設定」狀態、不會因 undefined 讓 renderPlay 拋錯。
 * S.rooms 是多個面板共用的候選房間陣列，一律給 []。
 * ──────────────────────────────────────────────────────────────── */
export function skillStub(p, ctx) {
  const base = {
    can: !!ctx.can,
    shadow: !!p.isShadow,
    players: ctx.players || [],
    notes: [],
    rooms: [],
    start: ctx.start || "",
  };
  switch (p.career) {
    case "chemist": base.chem = null; break;
    case "poisoner": base.bio = ""; base.residue = ctx.start || ""; break;   /* 客戶端 toxicologist */
    case "monk":
      base.monk = { used: 0, max: 0, on: false };
      base.bell = { used: 0, max: 0, room: "", ok: false, rooms: [] };
      break;
    case "warlock":                                                          /* 客戶端 cursemaster */
      base.curse = { used: 0, max: 0, target: 0, cursed: [], blocked: [] };
      base.cret = { used: 0, max: 0, target: 0 };
      break;
    case "cheerleader":
      base.cheer = { cur: null, used: { boost: 0, lend: 0 }, max: { boost: 0, lend: 0 } };
      break;
    case "influencer":                                                       /* 客戶端 opinion_leader */
      base.boost = { n: 0, avail: 0, quota: 0 };
      base.ordering = false; base.orderBy = "system"; base.orderSet = false; base.all = [];
      break;
    case "gene_freak": {
      const g = genesDisplay(p);
      base.gene = { cur: { str: g.str, spd: g.spd, wgt: g.wgt }, bonus: 1, used: 0, max: 0, done: false };
      break;
    }
    case "mortician": base.under = { wgt: genesDisplay(p).wgt, legacy: [] }; break;  /* 客戶端 undertaker */
    case "virus_carrier": base.virus = []; break;
    case "vampire": base.vamp = { track: [] }; break;
    case "hacker":
      base.hack = { room: "", rooms: [], usedThis: false, remote: {}, remoteFrom: 2, round: ctx.round || 1 };
      break;
    case "mercenary": base.merc = true; break;
    case "truck_driver": base.truck = true; break;
    default: break;
  }
  return base;
}
