// GET  /api/wenxueyu/save — 下載雲端存檔（取代 Firebase users/{uid}/save 讀取）
// POST /api/wenxueyu/save — 上傳雲端存檔（取代 Firebase users/{uid} update）
//
// 兩支都先驗 dt_session；未登入 401。
// 存檔本體是遊戲 packSave() 的 {d, h} 簽章包，server 原樣存 JSONB、
// 不解讀內容；play_sec 是 SAVE.playSec 的快照，給「本機比雲端短」的
// 防覆蓋判斷（遊戲端 pullCloud/uploadSave 沿用原本邏輯）與摘要顯示用。
//
// 歷史存檔（原 Firebase cloudHistory() 的行為，改在 server 端做）：
// POST 覆蓋前，若目前雲端那份存在、且距離上一份歷史存檔 >= 30 分鐘
// （或還沒有任何歷史存檔），先把目前雲端那份抄進 wenxueyu_save_history，
// 再修剪到最新 5 份。HIST_GAP/HIST_MAX 與遊戲原常數一致（30 分鐘／5 份）。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureWenxueyuTables,
  neonQuery,
  isValidPack,
  cleanPlaySec,
} from "../../_lib/wenxueyu-db.js";

const HIST_MAX = 5;
const HIST_GAP_MS = 30 * 60 * 1000;

function unauthorized() {
  return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) return unauthorized();
  await ensureWenxueyuTables(env);
  const rows = await neonQuery(
    env,
    "SELECT save_pack, play_sec, updated_at FROM wenxueyu_saves WHERE google_sub = $1",
    [user.sub],
  );
  if (!rows || !rows.length) {
    return Response.json({ ok: true, pack: null, playSec: null, updatedAt: null });
  }
  return Response.json({
    ok: true,
    pack: rows[0].save_pack,
    playSec: rows[0].play_sec,
    updatedAt: rows[0].updated_at,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) return unauthorized();

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "bad-json" }, { status: 400 });
  }
  if (!isValidPack(body && body.pack)) {
    return Response.json({ ok: false, error: "bad-pack" }, { status: 400 });
  }
  const pack = body.pack;
  const playSec = cleanPlaySec(body.playSec);

  await ensureWenxueyuTables(env);

  // 覆蓋前留歷史：先讀目前雲端那份與最後一份歷史的時間。
  const cur = await neonQuery(
    env,
    "SELECT save_pack, play_sec FROM wenxueyu_saves WHERE google_sub = $1",
    [user.sub],
  );
  if (cur && cur.length) {
    const lastHist = await neonQuery(
      env,
      "SELECT created_at FROM wenxueyu_save_history WHERE google_sub = $1 ORDER BY created_at DESC LIMIT 1",
      [user.sub],
    );
    const lastAt = lastHist && lastHist.length ? Date.parse(lastHist[0].created_at) : 0;
    // forceHistory：玩家還原了舊存檔/備份後，下一次上傳前強制先把目前
    // 雲端那份留進歷史（對應原遊戲 restoreCloudHist 設 HIST_AT=-1 的用意）。
    if (body.forceHistory === true || !lastAt || Date.now() - lastAt >= HIST_GAP_MS) {
      await neonQuery(
        env,
        "INSERT INTO wenxueyu_save_history (google_sub, save_pack, play_sec) VALUES ($1, $2, $3)",
        [user.sub, JSON.stringify(cur[0].save_pack), cur[0].play_sec],
      );
      await neonQuery(
        env,
        `DELETE FROM wenxueyu_save_history
         WHERE google_sub = $1 AND id NOT IN (
           SELECT id FROM wenxueyu_save_history
           WHERE google_sub = $1 ORDER BY created_at DESC LIMIT $2
         )`,
        [user.sub, HIST_MAX],
      );
    }
  }

  const rows = await neonQuery(
    env,
    `INSERT INTO wenxueyu_saves (google_sub, display_name, save_pack, play_sec)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_sub) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       save_pack = EXCLUDED.save_pack,
       play_sec = EXCLUDED.play_sec,
       updated_at = now()
     RETURNING updated_at`,
    [user.sub, user.name || "", JSON.stringify(pack), playSec],
  );
  return Response.json({
    ok: true,
    updatedAt: rows && rows.length ? rows[0].updated_at : null,
  });
}
