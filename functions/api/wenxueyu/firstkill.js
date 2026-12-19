// GET  /api/wenxueyu/firstkill — 讀全服首殺榜（第二期，取代 Firebase RTDB firstKill）
// POST /api/wenxueyu/firstkill — 搶首殺名額 {boss}（取代原 RTDB transaction）
//
// 資料在 Neon 的 wenxueyu_firstkill：每隻魔王（abyssking／nightemperor／
// overlord）3 個名額，先到先得、每格只能寫一次、同一人同一魔王只能上榜
// 一次。新榜從零開始（舊 Firebase 榜的身分鍵是 Firebase uid，跟 Google
// sub 對不上，使用者已裁決不搬、自然淘汰）。
//
// 身分：POST 必須驗 dt_session（_lib/session.js 的 getSessionUser，
// 與第一期各端點同一機制），未登入 401，名額記在 session 的 Google sub
// 上，不信任 client 傳來的任何 uid。GET 不強制登入（榜單本來就是公開
// 顯示的名稱＋日期），有 session 時多回 mine（自己在各魔王的名次），
// 讓遊戲端 fkRankOf 不必再比對 uid。
//
// DB 未設定（DATABASE_URL 缺）時：GET 回空榜（遊戲顯示全新榜單的
// 虛位以待）、POST 回 503；DB 暫時錯誤時 GET 同樣降級空榜、POST 讓
// 遊戲端下次打贏再試，不擋主遊戲。

import { getSessionUser } from "../../_lib/session.js";
import { ensureWenxueyuTables, neonQuery } from "../../_lib/wenxueyu-db.js";

const FK_BOSSES = ["abyssking", "nightemperor", "overlord"];
const FK_SLOTS = 3;

function emptyBoard() {
  const b = {};
  for (const boss of FK_BOSSES) b[boss] = {};
  return b;
}

async function readBoard(env) {
  const rows = await neonQuery(
    env,
    "SELECT boss, rank, display_name, claimed_at FROM wenxueyu_firstkill ORDER BY boss, rank",
  );
  const board = emptyBoard();
  for (const r of rows || []) {
    if (!board[r.boss]) continue;
    board[r.boss][r.rank] = {
      name: r.display_name || "",
      t: Date.parse(r.claimed_at) || 0,
    };
  }
  return board;
}

async function readMine(env, sub) {
  const rows = await neonQuery(
    env,
    "SELECT boss, rank FROM wenxueyu_firstkill WHERE google_sub = $1",
    [sub],
  );
  const mine = {};
  for (const r of rows || []) mine[r.boss] = r.rank;
  return mine;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env); // 可有可無，只用來算 mine
  try {
    await ensureWenxueyuTables(env);
    const board = await readBoard(env);
    const mine = user ? await readMine(env, user.sub) : {};
    return Response.json({ ok: true, board, mine });
  } catch {
    return Response.json({ ok: true, board: emptyBoard(), mine: {} });
  }
}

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
  const boss = body && body.boss;
  if (!FK_BOSSES.includes(boss)) {
    return Response.json({ ok: false, error: "bad-boss" }, { status: 400 });
  }
  if (!env || !env.DATABASE_URL) {
    return Response.json({ ok: false, error: "no-db" }, { status: 503 });
  }
  await ensureWenxueyuTables(env);

  const name = String(user.name || "").slice(0, 64);
  // 搶名額：先看自己是否已上榜（冪等，補稱號不重發獎勵由遊戲端以
  // fresh 判斷）；再找最小空位 INSERT，主鍵／唯一索引衝突（有人同時
  // 搶同一格、或同帳號併發）就重讀重試，語義等同原 RTDB transaction。
  for (let attempt = 0; attempt < 5; attempt++) {
    const mine = await readMine(env, user.sub);
    if (mine[boss]) {
      return Response.json({
        ok: true,
        rank: mine[boss],
        fresh: false,
        board: await readBoard(env),
        mine,
      });
    }
    const rows = await neonQuery(
      env,
      "SELECT rank FROM wenxueyu_firstkill WHERE boss = $1",
      [boss],
    );
    const taken = new Set((rows || []).map((r) => r.rank));
    let rank = 0;
    for (let n = 1; n <= FK_SLOTS; n++) {
      if (!taken.has(n)) { rank = n; break; }
    }
    if (!rank) {
      return Response.json({
        ok: true,
        rank: 0,
        fresh: false,
        board: await readBoard(env),
        mine,
      });
    }
    try {
      await neonQuery(
        env,
        "INSERT INTO wenxueyu_firstkill (boss, rank, google_sub, display_name) VALUES ($1, $2, $3, $4)",
        [boss, rank, user.sub, name],
      );
    } catch {
      continue; // 衝突：重讀榜單再判斷（可能自己已在榜上、或換下一格）
    }
    const mine2 = await readMine(env, user.sub);
    return Response.json({
      ok: true,
      rank: mine2[boss] || rank,
      fresh: mine2[boss] === rank,
      board: await readBoard(env),
      mine: mine2,
    });
  }
  // 連續衝突（極端併發）：回最終狀態，遊戲端下次打贏會再試。
  const mine = await readMine(env, user.sub);
  return Response.json({
    ok: true,
    rank: mine[boss] || 0,
    fresh: false,
    board: await readBoard(env),
    mine,
  });
}
