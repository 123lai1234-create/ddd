// POST /api/auth/logout — LBR 遊戲內登出（只設旗標，不登出站台）。
import { lbrJson, offCookieHeader } from "../../_lib/lbr-data.js";

export async function onRequestPost() {
  return lbrJson({ ok: true }, 200, { "Set-Cookie": offCookieHeader(true) });
}
