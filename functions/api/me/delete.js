// POST /api/me/delete — 刪除 LBR 帳號資料（成就／統計／對局連結）。
// 站台帳號本身不動；刪完順手設 lbr_acct_off，讓 /api/me 回到未登入態
// （與原版「帳號已刪除」的行為一致）。
import { getSessionUser } from "../../_lib/session.js";
import { lbrData, lbrJson, offCookieHeader } from "../../_lib/lbr-data.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) return lbrJson({ ok: false, message: "請先登入" });
  const data = await lbrData(env, { op: "delete", sub: user.sub });
  if (!data || !data.ok) return lbrJson({ ok: false, message: "刪除失敗" });
  return lbrJson({ ok: true }, 200, { "Set-Cookie": offCookieHeader(true) });
}
