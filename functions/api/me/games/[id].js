// GET /api/me/games/:id — 單局摘要戰報（lbr-acct.js 的 showGame）。
// 只給本人參與過的對局（Worker 端 acctGame 驗 sub）。
import { getSessionUser, parseCookies } from "../../../_lib/session.js";
import { lbrData, lbrJson, LBR_OFF_COOKIE } from "../../../_lib/lbr-data.js";

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const user = await getSessionUser(request, env);
  const off = parseCookies(request)[LBR_OFF_COOKIE] === "1";
  if (!user || off) return lbrJson({ ok: false, message: "請先登入" });
  const data = await lbrData(env, { op: "game", sub: user.sub, id: String(params.id || "") });
  if (!data) return lbrJson({ ok: false, message: "讀取失敗" });
  return lbrJson(data);
}
