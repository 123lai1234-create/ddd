// POST /api/me/wall {items:[{id,x,y}]} — 儲存我的獎章牆（原版 12/23）。
// 身分 = 站台 dt_session；本體存 LBR Worker LobbyDO（op: wall_set），
// Worker 端會過濾未解鎖／目錄外獎章並夾座標，這裡只做登入把關與轉呼。
import { getSessionUser, parseCookies } from "../../_lib/session.js";
import { lbrData, lbrJson, LBR_OFF_COOKIE } from "../../_lib/lbr-data.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  const off = parseCookies(request)[LBR_OFF_COOKIE] === "1";
  if (!user || off) return lbrJson({ ok: false, message: "請先登入" });
  let body = {};
  try { body = await request.json(); } catch { /* 空 body */ }
  const items = Array.isArray(body.items) ? body.items.slice(0, 80) : [];
  const data = await lbrData(env, { op: "wall_set", sub: user.sub, items });
  if (!data || !data.ok) return lbrJson({ ok: false, message: "儲存失敗" });
  return lbrJson({ ok: true, wall: data.wall || [] });
}
