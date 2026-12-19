// POST /api/lobby/heartbeat — 遊戲/大廳頁回報我的成績快照。
// body: {dexCount?, waveBest?, bestScore?}（值來自遊戲 localStorage：
// hh51-dex 的已捕獲數、hh51p-wavebest、hh51p-best；前端讀完直接送，
// server 只做範圍 sanity check 後存進 profile）。
//
// 成績只前進不後退：存的值取 max(舊, 新)，避免舊裝置/清過的瀏覽器把
// 紀錄洗低。wave_best 或 dex_count 有進步時各寫一筆大廳動態（同一請求
// 最多兩筆），讓大廳看得到「XX 打到第 N 波」這種動態。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
  touchProfile,
  logActivity,
  cleanStat,
} from "../../_lib/lobby-db.js";

// 圖鑑總數 52（51 隻＋道具已含在 ALL 計數內，上限給寬一點）；
// 波次/分數給合理上限擋明顯亂填。
const LIMITS = { dexCount: 999, waveBest: 9999, bestScore: 999999999 };

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad-json" }, { status: 400 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: false, error: "no-db" }, { status: 503 });
  }
  await ensureLobbyTables(env);
  const before = await touchProfile(env, user);

  const incoming = {
    dex_count: cleanStat(body.dexCount, LIMITS.dexCount),
    wave_best: cleanStat(body.waveBest, LIMITS.waveBest),
    best_score: cleanStat(body.bestScore, LIMITS.bestScore),
  };
  const sets = [];
  const params = [];
  for (const [col, val] of Object.entries(incoming)) {
    if (val === null) continue;
    params.push(val);
    sets.push(`${col} = GREATEST(COALESCE(${col}, 0), $${params.length})`);
  }
  if (!sets.length) {
    return Response.json({ ok: false, error: "nothing-to-update" }, { status: 400 });
  }
  params.push(user.sub);
  const rows = await neonQuery(
    env,
    `UPDATE lobby_profiles SET ${sets.join(", ")}, updated_at = now()
     WHERE google_sub = $${params.length}
     RETURNING dex_count, wave_best, best_score`,
    params,
  );
  const after = rows && rows[0] ? rows[0] : {};
  if (after.wave_best != null && (before?.wave_best ?? 0) < after.wave_best) {
    await logActivity(env, user, "wavebest", `波次守衛打到第 ${after.wave_best} 波`);
  }
  if (after.dex_count != null && (before?.dex_count ?? 0) < after.dex_count) {
    await logActivity(env, user, "dex", `圖鑑收集 ${after.dex_count} / 52`);
  }
  return Response.json({
    ok: true,
    stats: {
      dexCount: after.dex_count,
      waveBest: after.wave_best,
      bestScore: after.best_score,
    },
  });
}
