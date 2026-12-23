// GET /api/me — LBR 帳號／成就（lbr-acct.js 客戶端）。
// 身分 = 站台 dt_session（全站 Google 登入）；資料本體在 LBR Worker
// 的 LobbyDO，經 _lib/lbr-data.js 簽章轉呼。enabled.line=false：
// 本站沒有 LINE 登入，客戶端會自動隱藏 LINE 按鈕（Google 為主）。
// lbr_acct_off cookie 是遊戲內「登出」狀態（不登出整個站台）。
import { getSessionUser, parseCookies } from "../_lib/session.js";
import { lbrData, lbrDefs, lbrJson, LBR_OFF_COOKIE } from "../_lib/lbr-data.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const enabled = { google: true, line: false };
  const defs = await lbrDefs(env);
  const user = await getSessionUser(request, env);
  const off = parseCookies(request)[LBR_OFF_COOKIE] === "1";
  if (!user || off) {
    return lbrJson({ ok: true, enabled, defs, user: null });
  }
  const data = await lbrData(env, { op: "me", sub: user.sub, name: user.name || "" });
  if (!data || !data.ok || !data.user) {
    return lbrJson({ ok: true, enabled, defs, user: null });
  }
  return lbrJson({
    ok: true,
    enabled,
    defs,
    user: { name: data.user.name, provider: data.user.provider },
    achv: data.achv || [],
    stats: data.stats || {},
    games: data.games || [],
    wall: data.wall || [],
  });
}
