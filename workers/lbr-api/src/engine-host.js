/* ── 引擎宿主：載入本站自己的遊戲邏輯（vendor/）並提供序列化 ──────
 * 載入順序即原站 <script> 順序：data → engine → bots → online-game。
 * 四支都是 IIFE、把東西掛在 globalThis.LS 上（window 不存在時走
 * globalThis，見各檔尾）；online-game.js 的瀏覽器半段在沒有 document
 * 時自動 return，只留下純邏輯的 LS.onlineCore。
 * ──────────────────────────────────────────────────────────────── */
import "./vendor/data.js";
import "./vendor/engine.js";
import "./vendor/bots.js";
import "./vendor/online-game.js";

export const LS = globalThis.LS;
export const E = LS.engine;
export const C = LS.onlineCore;
export const B = LS.bots;
export const D = LS;

/* 引擎 state 裡有兩個函式欄位不能 JSON 序列化：
 *   state.rng        — mulberry32（vendor 修補後狀態掛在 rng.a）
 *   state.tradeJudge — buildOnlineGame 設的閉包
 * 存檔時抽出 rng.a，另外兩者還原時重建。 */
export function serializeEngineState(state) {
  if (!state) return null;
  const rngA = state.rng && typeof state.rng.a === "number" ? state.rng.a : null;
  const json = JSON.stringify(state, (k, v) => (typeof v === "function" ? undefined : v));
  return { json, rngA, seed: state.seed };
}

export function rehydrateEngineState(saved) {
  if (!saved || !saved.json) return null;
  const state = JSON.parse(saved.json);
  const rng = E.mulberry32(state.seed || 0);
  if (saved.rngA != null) rng.a = saved.rngA >>> 0;
  state.rng = rng;
  /* 與 onlineCore.buildOnlineGame 相同的 tradeJudge 語意 */
  state.tradeJudge = (target, from, trade) => {
    if (target.isBot) return B.wantsTrade(state, target, from, trade);
    return null; /* 真人目標：掛起，等本人回覆 */
  };
  return state;
}

/* DO 用的房間種子：餵引擎 createGame 的 seed（uint32）與
 * assignCareers 的 seedStr（抽籤雜湊輸入，報告內含 hash 可驗證）。 */
export function roomSeed(code, createdAt) {
  let h = 2166136261 >>> 0;
  const s = `${code}|${createdAt}|lbr-ws-v1`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
