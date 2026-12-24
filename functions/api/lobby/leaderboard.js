// GET /api/lobby/leaderboard — 《51隻大冒險》分數排行榜：前 10 名＋自己名次。
//
// 資料來源：lobby_profiles.best_score（heartbeat 從遊戲 localStorage 同步，
// 只前進不後退）。隱私比照大廳卡片：show_score=false 的玩家不進公開榜；
// 自己的名次照算、只回給自己（名次以「公開榜中分數比我高的人數 + 1」計）。
// 未登入回 401（前端顯示登入提示）；無 DB 時安靜降級回空榜。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
  touchProfile,
} from "../../_lib/lobby-db.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: true, top: [], me: null });
  }
  try {
    await ensureLobbyTables(env);
    const meRow = await touchProfile(env, user);

    const topRows = await neonQuery(
      env,
      `SELECT google_sub, display_name, best_score
       FROM lobby_profiles
       WHERE best_score IS NOT NULL AND best_score > 0 AND show_score = TRUE
       ORDER BY best_score DESC, created_at ASC
       LIMIT 10`,
    );
    const top = (topRows || []).map((r) => ({
      name: r.display_name || "",
      score: r.best_score,
      isMe: r.google_sub === user.sub,
    }));

    let me = null;
    const myScore =
      meRow && meRow.best_score != null ? meRow.best_score : null;
    if (myScore != null && myScore > 0) {
      const cntRows = await neonQuery(
        env,
        `SELECT COUNT(*)::int AS c
         FROM lobby_profiles
         WHERE best_score > $1 AND show_score = TRUE`,
        [myScore],
      );
      const ahead = cntRows && cntRows[0] ? cntRows[0].c || 0 : 0;
      me = { rank: ahead + 1, score: myScore };
    }
    return Response.json({ ok: true, top, me });
  } catch {
    return Response.json({ ok: true, top: [], me: null });
  }
}
