// GET /api/lobby/feed — 大廳主畫面資料：玩家列表＋最新分享碼＋最近動態。
//
// 玩家列表：最近 30 天有出現過的玩家、依 last_seen_at 新到舊、最多 30 位；
// 卡片欄位已在 server 端依各自 show_* 設定遮蔽（publicCard）。
// 分享碼：最新 30 組，附 isMine / isFav（相對目前登入者）與收藏數。
// 動態：最新 30 筆流水。
// 呼叫本端點同 me.js 一樣會 touch 自己的 profile（打開大廳就算出現）。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureLobbyTables,
  neonQuery,
  touchProfile,
  publicCard,
} from "../../_lib/lobby-db.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: true, players: [], codes: [], activity: [] });
  }
  try {
    await ensureLobbyTables(env);
    await touchProfile(env, user);

    const playerRows = await neonQuery(
      env,
      `SELECT google_sub, display_name, show_dex, show_wave, show_score,
              dex_count, wave_best, best_score, last_seen_at, created_at
       FROM lobby_profiles
       WHERE last_seen_at > now() - interval '30 days'
       ORDER BY last_seen_at DESC
       LIMIT 30`,
    );
    const players = (playerRows || []).map((r) => ({
      ...publicCard(r, r.google_sub === user.sub),
      isMe: r.google_sub === user.sub,
    }));

    const codeRows = await neonQuery(
      env,
      `SELECT c.id, c.google_sub, c.display_name, c.code, c.title,
              c.char_id, c.char_name, c.seed, c.wave, c.hp, c.spd,
              c.fav_count, c.created_at,
              EXISTS (SELECT 1 FROM lobby_favorites f
                      WHERE f.code_id = c.id AND f.google_sub = $1) AS is_fav
       FROM lobby_codes c
       ORDER BY c.created_at DESC
       LIMIT 30`,
      [user.sub],
    );
    const codes = (codeRows || []).map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      author: r.display_name || "",
      isMine: r.google_sub === user.sub,
      isFav: !!r.is_fav,
      favCount: r.fav_count,
      charId: r.char_id,
      charName: r.char_name,
      seed: r.seed,
      wave: r.wave,
      hp: r.hp,
      spd: r.spd,
      createdAt: r.created_at,
    }));

    const actRows = await neonQuery(
      env,
      `SELECT display_name, kind, detail, created_at
       FROM lobby_activity
       ORDER BY created_at DESC
       LIMIT 30`,
    );
    const activity = (actRows || []).map((r) => ({
      name: r.display_name || "",
      kind: r.kind,
      detail: r.detail,
      createdAt: r.created_at,
    }));

    return Response.json({ ok: true, players, codes, activity });
  } catch {
    return Response.json({ ok: true, players: [], codes: [], activity: [] });
  }
}
