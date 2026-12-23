/* ── lbr-api Worker 入口 ─────────────────────────────────────────
 * Lockdown Survival 線上後端（階段一，2026-12-17）：
 *   GET  /online?v=                  版本檢查（前端判斷要不要刷新）
 *   GET  /api/rooms                  房間列表（LobbyDO 索引）
 *   POST /api/rooms                  建房 → { code, seatId, resumeToken }
 *   GET  /api/rooms/{code}           房間公開狀態
 *   WS   /api/rooms/{code}/ws       房間連線（mode=join|resume|watch）
 * 房間本體全部在 RoomDO（每房一個），這裡只做路由、CORS 與身分前驗。
 * ──────────────────────────────────────────────────────────────── */
import { RoomDO } from "./room.js";
import { LobbyDO } from "./lobby.js";
import { identityFromRequest, authMode } from "./auth.js";

export { RoomDO, LobbyDO };

const ALLOWED_ORIGINS = new Set([
  "https://donttalk.pages.dev",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
  "http://localhost:8899",
  "http://127.0.0.1:8899",
]);

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  if (!ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function json(request, body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(request),
      ...(init.headers || {}),
    },
  });
}

function lobbyStub(env) {
  return env.LOBBY.get(env.LOBBY.idFromName("lobby"));
}
function roomStub(env, code) {
  return env.ROOM.get(env.ROOM.idFromName(code));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    try {
      /* 版本檢查（對齊 LBR：GET /online?v=） */
      if (path === "/online" && request.method === "GET") {
        return json(request, {
          ok: true,
          version: Number(env.BACKEND_VERSION || 1),
          v: url.searchParams.get("v"),
          authMode: authMode(env),
          ts: Date.now(),
        });
      }

      /* 帳號／成就資料（Pages /api/me 專用）：HMAC-SHA256(body) 驗章，
       * 密鑰與 ws-token 共用 WS_AUTH_SECRET；未設定密鑰時整支關閉。 */
      if (path === "/api/lbr-data" && request.method === "POST") {
        if (!env.WS_AUTH_SECRET) {
          return json(request, { ok: false, error: "not configured" }, { status: 404 });
        }
        const raw = await request.text();
        const sig = request.headers.get("x-lbr-sig") || "";
        const key = await crypto.subtle.importKey(
          "raw", new TextEncoder().encode(env.WS_AUTH_SECRET),
          { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
        );
        const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
        const hexSig = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
        if (sig !== hexSig) {
          return json(request, { ok: false, error: "bad signature" }, { status: 401 });
        }
        const res = await lobbyStub(env).fetch("https://lobby/data", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: raw,
        });
        const data = await res.json();
        return json(request, data, { status: res.status });
      }

      /* 房間列表 */
      if (path === "/api/rooms" && request.method === "GET") {
        const res = await lobbyStub(env).fetch("https://lobby/list");
        const data = await res.json();
        return json(request, data, { status: res.status });
      }

      /* 意見回饋（原版客戶端 POST /api/feedback）：落 LobbyDO 存檔 */
      if (path === "/api/feedback" && request.method === "POST") {
        let body = {};
        try { body = await request.json(); } catch { /* 空 body 也收 */ }
        try {
          await lobbyStub(env).fetch("https://lobby/feedback", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
        } catch { /* 回饋存檔失敗不擋流程 */ }
        return json(request, { ok: true });
      }

      /* 建房：原版客戶端不帶身分（房主＝第一位 WS 加入者）；
       * 本站舊流程有身分時先建房主座位（claim 時輪換 token）。 */
      if (path === "/api/rooms" && request.method === "POST") {
        let body = {};
        try { body = await request.json(); } catch { /* 空 body 走預設 */ }
        let identity = await identityFromRequest(request, env);
        if (!identity && !env.WS_AUTH_SECRET && body.devSub) {
          identity = {
            sub: String(body.devSub).slice(0, 64),
            name: String(body.devName || body.name || "玩家").slice(0, 24),
            picture: "",
          };
        }
        if (!identity && body.host && body.host.sub && !env.WS_AUTH_SECRET) {
          /* dev-open：body.host 直傳（只在未設定密鑰時） */
          identity = {
            sub: String(body.host.sub).slice(0, 64),
            name: String(body.host.name || "玩家").slice(0, 24),
            picture: String(body.host.picture || ""),
          };
        }
        const alloc = await lobbyStub(env).fetch("https://lobby/alloc", { method: "POST" });
        const allocData = await alloc.json();
        if (!allocData.ok) return json(request, { ...allocData, message: allocData.error }, { status: 503 });
        const code = allocData.code;
        const res = await roomStub(env, code).fetch("https://room/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code,
            name: body.name,
            mode: body.mode,
            maxPlayers: body.maxPlayers,
            password: body.password,
            timings: body.timings,
            host: identity || undefined,
          }),
        });
        const data = await res.json();
        if (!data.ok) return json(request, { ...data, message: data.error }, { status: res.status });
        return json(request, {
          ok: true,
          code,
          seatId: data.seatId,
          resumeToken: data.resumeToken,
          wsPath: `/api/rooms/${code}/ws`,
        });
      }

      /* 獎章牆唯讀檢視：/api/rooms/{code}/wall/{no}（原版 12/23） */
      const wm = path.match(/^\/api\/rooms\/([A-Z0-9]{4,8})\/wall\/(\d+)$/i);
      if (wm && request.method === "GET") {
        const stub = roomStub(env, wm[1].toUpperCase());
        const res = await stub.fetch(`https://room/wall/${wm[2]}`);
        const data = await res.json();
        return json(request, data, { status: res.status });
      }

      /* 單房路由：/api/rooms/{code} 與 /api/rooms/{code}/ws */
      const m = path.match(/^\/api\/rooms\/([A-Z0-9]{4,8})(\/ws)?$/i);
      if (m) {
        const code = m[1].toUpperCase();
        const stub = roomStub(env, code);
        if (m[2]) {
          /* WebSocket 升級：原封轉給 RoomDO（身分/密碼在 DO 內驗） */
          return await stub.fetch(new Request("https://room/ws" + url.search, request));
        }
        if (request.method === "GET") {
          const res = await stub.fetch("https://room/state");
          const data = await res.json();
          return json(request, data, { status: res.status });
        }
        return json(request, { ok: false, error: "method not allowed" }, { status: 405 });
      }

      return json(request, { ok: false, error: "not found", path }, { status: 404 });
    } catch (e) {
      return json(request, { ok: false, error: String((e && e.message) || e) }, { status: 500 });
    }
  },
};
