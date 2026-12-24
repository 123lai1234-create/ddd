// GET /api/song-guess/leaderboard?scope=daily|battle — 《不說猜歌王》排行榜。
//
// 照 /api/lobby/leaderboard 模式：前 10 名＋自己名次；show_score=false 的
// 玩家不進公開榜，自己的名次照算、只回給自己。未登入 401；
// 無 DB 時安靜降級回空榜。day 以 Asia/Taipei 計。

import { getSessionUser } from "../../_lib/session.js";
import { ensureLobbyTables, touchProfile } from "../../_lib/lobby-db.js";
import {
  ensureSongGuessTables,
  neonQuery,
  todayTW,
  cleanScope,
} from "../../_lib/song-guess-db.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const scope = cleanScope(url.searchParams.get("scope")) || "daily";
  const day = todayTW();
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: true, scope, day, top: [], me: null });
  }
  try {
    await ensureLobbyTables(env);
    await ensureSongGuessTables(env);
    await touchProfile(env, user);

    const topRows = await neonQuery(
      env,
      `SELECT s.google_sub, p.display_name, s.score
       FROM song_guess_scores s
       JOIN lobby_profiles p ON p.google_sub = s.google_sub
       WHERE s.scope = $1 AND s.day = $2 AND p.show_score = TRUE
       ORDER BY s.score DESC, s.correct DESC, s.total_ms ASC, s.created_at ASC
       LIMIT 10`,
      [scope, day],
    );
    const top = (topRows || []).map((r) => ({
      name: r.display_name || "",
      score: r.score,
      isMe: r.google_sub === user.sub,
    }));

    let me = null;
    const myRows = await neonQuery(
      env,
      `SELECT score FROM song_guess_scores
       WHERE google_sub = $1 AND scope = $2 AND day = $3`,
      [user.sub, scope, day],
    );
    const myScore = myRows && myRows[0] ? myRows[0].score : null;
    if (myScore != null) {
      const cntRows = await neonQuery(
        env,
        `SELECT COUNT(*)::int AS c
         FROM song_guess_scores s
         JOIN lobby_profiles p ON p.google_sub = s.google_sub
         WHERE s.scope = $1 AND s.day = $2 AND p.show_score = TRUE AND s.score > $3`,
        [scope, day, myScore],
      );
      const ahead = cntRows && cntRows[0] ? cntRows[0].c || 0 : 0;
      me = { rank: ahead + 1, score: myScore };
    }
    return Response.json({ ok: true, scope, day, top, me });
  } catch {
    return Response.json({ ok: true, scope, day, top: [], me: null });
  }
}
