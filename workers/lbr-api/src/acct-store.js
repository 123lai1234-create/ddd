/* ── 帳號／成就儲存（LobbyDO 的 storage）────────────────────────
 * 原版用 D1（src/acct.js、src/achv.js）；本站改存 LobbyDO 的
 * key-value storage，資料形狀與原版 /api/me 回應對齊：
 *   lbr:acct:<sub>   { sub, name, provider, createdAt }
 *   lbr:achv:<sub>   { [achvId]: { at, room } }
 *   lbr:stats:<sub>  { games, wins, top3, trades, proWin: {prof: wins} }
 *   lbr:games        對局紀錄陣列（新→舊，cap 500）：
 *                    { id, code, endedAt, kind, rounds, trades, flags,
 *                      players: [{ sub, name, bot, prof, rank, alive, hp }] }
 * sub = 站台登入身分（dt_session 的 sub，經 ws-token 橋接進房間座位）。
 * ──────────────────────────────────────────────────────────────── */
import { ACHV_DEFS } from "./achv-defs.js";

const GAMES_KEY = "lbr:games";
const GAMES_CAP = 500;
const acctKey = (sub) => `lbr:acct:${sub}`;
const achvKey = (sub) => `lbr:achv:${sub}`;
const statsKey = (sub) => `lbr:stats:${sub}`;

const emptyStats = () => ({ games: 0, wins: 0, top3: 0, trades: 0, proWin: {} });

async function loadGames(storage) {
  return (await storage.get(GAMES_KEY)) || [];
}

/* 累計門檻型：目錄欄位 goal=[統計鍵, 門檻]；proWinKinds 是特殊鍵
 * （拿過第 1 名的職業種數）。 */
function earnedGoal(def, stats) {
  const pair = def["goal"];
  if (!Array.isArray(pair)) return false;
  const key = pair[0];
  const need = pair[1];
  const value = key === "proWinKinds"
    ? Object.keys(stats.proWin || {}).length
    : stats[key] || 0;
  return value >= need;
}

/* 單局／職業型。flags 是 room.js 依引擎 stats 與逐回合快照算好的旗標：
 * flawless 回6末滿血／lastBreath 曾剩 1 血且活到最後／revive 暗影復活
 * 並活到最後／selfSufficient 全程沒被扣水糧且存活／goldHeist 結束持
 * 金條 ≥3／airdrop 在 202 停機坪拿到物資／undying 每輪都打腎上腺素／
 * flyer 搭直升機 ≥2／vsAi 名次贏過所有 AI。 */
function earnedSingle(def, p, flags) {
  if (def.pro) return p.prof === def.pro;
  switch (def.id) {
    case "first_landing": return true; /* 完成本局即達成，呼叫端已計入 games */
    case "survivor": return p.rank === 1;
    case "podium": return p.rank <= 3;
    case "shadow_king": return p.kind === "all_shadow" && p.rank === 1;
    case "sole_survivor": return p.kind === "sole_survivor" && p.rank === 1;
    case "gene_podium": return p.prof === "gene_freak" && p.rank <= 3;
    case "tamer_survive": return p.prof === "beast_tamer" && !!p.alive;
    case "flawless": return !!flags.flawless;
    case "last_breath": return !!flags.lastBreath;
    case "revive": return !!flags.revive;
    case "self_sufficient": return !!flags.selfSufficient;
    case "gold_heist": return !!flags.goldHeist;
    case "airdrop": return !!flags.airdrop;
    case "undying": return !!flags.undying;
    case "flyer": return !!flags.flyer;
    case "vs_ai": return !!flags.vsAi;
    default: return false;
  }
}

/* 記錄一局並評估成就。game.trades／game.flags 以 sub 為鍵。
 * 回 { [sub]: [{ id, at, room }] }（本局新解鎖）。 */
export async function recordGame(storage, game) {
  const games = await loadGames(storage);
  games.unshift(game);
  while (games.length > GAMES_CAP) games.pop();
  await storage.put(GAMES_KEY, games);

  const unlocked = {};
  for (const p of game.players) {
    if (!p.sub || p.bot) continue;
    const sub = p.sub;
    const acct = (await storage.get(acctKey(sub))) || {
      sub, name: p.name || "玩家", provider: "google", createdAt: Date.now(),
    };
    if (p.name) acct.name = acct.name || p.name;
    await storage.put(acctKey(sub), acct);

    const stats = (await storage.get(statsKey(sub))) || emptyStats();
    stats.games += 1;
    if (p.rank === 1) {
      stats.wins += 1;
      if (p.prof) stats.proWin[p.prof] = (stats.proWin[p.prof] || 0) + 1;
    }
    if (p.rank <= 3) stats.top3 += 1;
    stats.trades += (game.trades && game.trades[sub]) || 0;
    await storage.put(statsKey(sub), stats);

    const have = (await storage.get(achvKey(sub))) || {};
    const flags = (game.flags && game.flags[sub]) || {};
    const fresh = [];
    for (const def of ACHV_DEFS) {
      if (have[def.id]) continue;
      const ok = Array.isArray(def["goal"])
        ? earnedGoal(def, stats)
        : earnedSingle(def, { ...p, kind: game.kind }, flags);
      if (ok) {
        const rec = { at: game.endedAt, room: game.code };
        have[def.id] = rec;
        fresh.push({ id: def.id, at: rec.at, room: rec.room });
      }
    }
    if (fresh.length) await storage.put(achvKey(sub), have);
    if (fresh.length) unlocked[sub] = fresh;
  }
  return unlocked;
}

export async function acctMe(storage, sub, nameHint) {
  let acct = await storage.get(acctKey(sub));
  if (!acct) {
    acct = { sub, name: nameHint || "玩家", provider: "google", createdAt: Date.now() };
    await storage.put(acctKey(sub), acct);
  }
  const have = (await storage.get(achvKey(sub))) || {};
  const stats = (await storage.get(statsKey(sub))) || emptyStats();
  const games = await loadGames(storage);
  const mine = [];
  for (const g of games) {
    const me = g.players.find((p) => p.sub === sub);
    if (me) {
      mine.push({ id: g.id, ended_at: g.endedAt, room: g.code, prof: me.prof, rank: me.rank });
      if (mine.length >= 20) break;
    }
  }
  return {
    user: { sub: acct.sub, name: acct.name, provider: acct.provider },
    achv: Object.entries(have).map(([id, v]) => ({ id, at: v.at, room: v.room })),
    stats,
    games: mine,
  };
}

export async function acctGame(storage, sub, id) {
  const games = await loadGames(storage);
  const g = games.find((x) => x.id === id);
  if (!g) return { ok: false, message: "找不到這局紀錄" };
  if (!g.players.some((p) => p.sub === sub)) return { ok: false, message: "這不是你的對局" };
  return {
    ok: true,
    summary: {
      code: g.code,
      endedAt: g.endedAt,
      kind: g.kind,
      rounds: g.rounds,
      players: g.players.map((p) => ({
        name: p.name, bot: !!p.bot, prof: p.prof, rank: p.rank, alive: !!p.alive, hp: p.hp,
      })),
    },
  };
}

export async function acctRename(storage, sub, name) {
  const acct = (await storage.get(acctKey(sub))) || {
    sub, name: "玩家", provider: "google", createdAt: Date.now(),
  };
  acct.name = name;
  await storage.put(acctKey(sub), acct);
  return { ok: true };
}

export async function acctDelete(storage, sub) {
  await storage.delete(acctKey(sub));
  await storage.delete(achvKey(sub));
  await storage.delete(statsKey(sub));
  const games = await loadGames(storage);
  let touched = false;
  for (const g of games) {
    for (const p of g.players) {
      if (p.sub === sub) { p.sub = null; touched = true; }
    }
  }
  if (touched) await storage.put(GAMES_KEY, games);
  return { ok: true };
}

export { ACHV_DEFS };
