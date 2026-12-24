// POST /api/song-guess/score — 《不說猜歌王》送成績。
// body: { scope: "daily"|"battle", score, correct, totalMs }
// daily：當日第一次成績為準（ON CONFLICT DO NOTHING，重玩不覆蓋）。
// battle：當日最佳（分數更高才覆蓋）。未登入 401；無 DB 安靜回 ok。

import { getSessionUser } from "../../_lib/session.js";
import { ensureLobbyTables, touchProfile } from "../../_lib/lobby-db.js";
import {
  ensureSongGuessTables,
  neonQuery,
  todayTW,
  cleanScope,
  cleanInt,
} from "../../_lib/song-guess-db.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let body = null;
  try { body = await request.json(); } catch { /* fallthrough */ }
  const scope = cleanScope(body && body.scope);
  const score = cleanInt(body && body.score, 30000);
  const correct = cleanInt(body && body.correct, 100);
  const totalMs = cleanInt(body && body.totalMs, 3600000);
  if (!scope || score == null || correct == null || totalMs == null) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: true, recorded: false });
  }
  const day = todayTW();
  try {
    await ensureLobbyTables(env);
    await ensureSongGuessTables(env);
    await touchProfile(env, user);
    let rows;
    if (scope === "daily") {
      rows = await neonQuery(
        env,
        `INSERT INTO song_guess_scores (google_sub, scope, day, score, correct, total_ms)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (google_sub, scope, day) DO NOTHING
         RETURNING google_sub`,
        [user.sub, scope, day, score, correct, totalMs],
      );
    } else {
      rows = await neonQuery(
        env,
        `INSERT INTO song_guess_scores (google_sub, scope, day, score, correct, total_ms)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (google_sub, scope, day) DO UPDATE
           SET score = EXCLUDED.score, correct = EXCLUDED.correct,
               total_ms = EXCLUDED.total_ms, updated_at = now()
           WHERE EXCLUDED.score > song_guess_scores.score
         RETURNING google_sub`,
        [user.sub, scope, day, score, correct, totalMs],
      );
    }
    return Response.json({ ok: true, recorded: !!(rows && rows.length) });
  } catch {
    return Response.json({ ok: true, recorded: false });
  }
}
