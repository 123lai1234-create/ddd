/* ── dub-night-api Worker 入口 ───────────────────────────────────
 * 《不說配音夜》後端（照 song-guess-api 模式）：
 *   GET  /online                       版本檢查
 *   POST /api/rooms                    建房 → { code, playerId }
 *   POST /api/rooms/{code}/join       加入 → { playerId, room }
 *   GET  /api/rooms/{code}             房間公開狀態
 *   WS   /api/rooms/{code}/ws?pid=    房間連線
 * 房間本體在 DubRoomDO（每房一個），這裡只做路由與 CORS。
 * 玩家用暱稱＋playerId 識別（好友局）；頁面本身由站台 Google
 * 登入閘把關，本 Worker 不另做帳號系統。
 * ──────────────────────────────────────────────────────────────── */
import { DubRoomDO } from "./room.js";

export { DubRoomDO };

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

function roomStub(env, code) {
  return env.ROOM.get(env.ROOM.idFromName(code));
}

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    try {
      if (path === "/online" && request.method === "GET") {
        return json(request, {
          ok: true,
          version: Number(env.BACKEND_VERSION || 1),
          ts: Date.now(),
        });
      }

      /* 建房：隨機 4 位數房號，撞房（DO 已有未結束的房）就換一組 */
      if (path === "/api/rooms" && request.method === "POST") {
        const body = await readJson(request);
        if (!body || !String(body.name || "").trim()) {
          return json(request, { ok: false, error: "需要名字" }, { status: 400 });
        }
        for (let i = 0; i < 16; i++) {
          const code = String(1000 + Math.floor(Math.random() * 9000));
          const res = await roomStub(env, code).fetch("https://room/create", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...body, code }),
          });
          if (res.status === 409) continue; // 房號使用中，換一組
          const data = await res.json();
          return json(request, data, { status: res.status });
        }
        return json(request, { ok: false, error: "房號不足，請稍後再試" }, { status: 503 });
      }

      const m = path.match(/^\/api\/rooms\/(\d{4})(\/join|\/ws)?$/);
      if (m) {
        const code = m[1];
        const stub = roomStub(env, code);
        if (m[2] === "/join" && request.method === "POST") {
          const body = await readJson(request);
          if (!body || !String(body.name || "").trim()) {
            return json(request, { ok: false, error: "需要名字" }, { status: 400 });
          }
          const res = await stub.fetch("https://room/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          const data = await res.json();
          return json(request, data, { status: res.status });
        }
        if (m[2] === "/ws") {
          if (request.headers.get("Upgrade") !== "websocket") {
            return json(request, { ok: false, error: "需要 WebSocket" }, { status: 426 });
          }
          return stub.fetch(request); // 原封轉給 DO（含 pid query）
        }
        if (!m[2] && request.method === "GET") {
          const res = await stub.fetch("https://room/state");
          const data = await res.json();
          return json(request, data, { status: res.status });
        }
      }

      return json(request, { ok: false, error: "not_found" }, { status: 404 });
    } catch (e) {
      return json(request, { ok: false, error: String(e && e.message || e) }, { status: 500 });
    }
  },
};
