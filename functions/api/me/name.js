// POST /api/me/name {name} — 改 LBR 帳號暱稱（不影響站台帳號名）。
import { getSessionUser, parseCookies } from "../../_lib/session.js";
import { lbrData, lbrJson, LBR_OFF_COOKIE } from "../../_lib/lbr-data.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  const off = parseCookies(request)[LBR_OFF_COOKIE] === "1";
  if (!user || off) return lbrJson({ ok: false, message: "請先登入" });
  let body = {};
  try { body = await request.json(); } catch { /* 空 body */ }
  const name = String(body.name || "").trim().slice(0, 12);
  if (!name) return lbrJson({ ok: false, message: "暱稱不能空白" });
  const data = await lbrData(env, { op: "rename", sub: user.sub, name });
  if (!data || !data.ok) return lbrJson({ ok: false, message: "儲存失敗" });
  return lbrJson({ ok: true });
}
