/* ── LobbyDO：全域單一 instance，只存房間列表摘要 ────────────────
 * 房間本體在各自的 RoomDO；這裡只做索引：RoomDO 在狀態變動時用
 * binding 直呼 /put 更新摘要，GET /api/rooms 從這裡讀。
 * 只透過 Worker／RoomDO 的 binding 呼叫，不對外路由。
 * 兼管帳號／成就（acct-store.js）：RoomDO 局終直呼 /game-result；
 * Pages /api/me 經 Worker 的 /api/lbr-data（HMAC 驗章）轉呼 /data。
 * ──────────────────────────────────────────────────────────────── */
import { recordGame, acctMe, acctGame, acctRename, acctDelete, acctWall, acctSetWall, ALL_ACHV_DEFS } from "./acct-store.js";

const ROOM_TTL_MS = 12 * 60 * 60 * 1000; /* 與舊制相同：12 小時清理 */

export class LobbyDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async loadRooms() {
    return (await this.ctx.storage.get("rooms")) || {};
  }

  async saveRooms(rooms) {
    await this.ctx.storage.put("rooms", rooms);
  }

  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/alloc" && request.method === "POST") {
        const rooms = await this.loadRooms();
        const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
        for (let attempt = 0; attempt < 8; attempt++) {
          const b = new Uint8Array(6);
          crypto.getRandomValues(b);
          let code = "";
          for (let i = 0; i < 6; i++) code += alphabet[b[i] % alphabet.length];
          if (!rooms[code]) return Response.json({ ok: true, code });
        }
        return Response.json({ ok: false, error: "alloc failed" }, { status: 503 });
      }
      if (url.pathname === "/put" && request.method === "POST") {
        const { summary } = await request.json();
        if (!summary || !summary.code) {
          return Response.json({ ok: false, error: "bad summary" }, { status: 400 });
        }
        const rooms = await this.loadRooms();
        rooms[summary.code] = summary;
        await this.saveRooms(rooms);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/del" && request.method === "POST") {
        const { code } = await request.json();
        const rooms = await this.loadRooms();
        delete rooms[code];
        await this.saveRooms(rooms);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/feedback" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const list = (await this.ctx.storage.get("feedback")) || [];
        list.push({ ts: Date.now(), body });
        while (list.length > 200) list.shift();
        await this.ctx.storage.put("feedback", list);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/game-result" && request.method === "POST") {
        const { game } = await request.json();
        if (!game || !game.id || !Array.isArray(game.players)) {
          return Response.json({ ok: false, error: "bad game" }, { status: 400 });
        }
        const unlocked = await recordGame(this.ctx.storage, game);
        return Response.json({ ok: true, unlocked });
      }
      if (url.pathname === "/data" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const sub = typeof body.sub === "string" ? body.sub : "";
        if (body.op === "defs") {
          return Response.json({ ok: true, defs: ALL_ACHV_DEFS });
        }
        if (!sub) return Response.json({ ok: false, error: "no sub" }, { status: 400 });
        if (body.op === "me") {
          const data = await acctMe(this.ctx.storage, sub, body.name || "");
          return Response.json({ ok: true, ...data });
        }
        if (body.op === "game") {
          const data = await acctGame(this.ctx.storage, sub, String(body.id || ""));
          return Response.json(data);
        }
        if (body.op === "rename") {
          const name = String(body.name || "").trim().slice(0, 12);
          if (!name) return Response.json({ ok: false, message: "暱稱不能空白" });
          await acctRename(this.ctx.storage, sub, name);
          return Response.json({ ok: true });
        }
        if (body.op === "delete") {
          await acctDelete(this.ctx.storage, sub);
          return Response.json({ ok: true });
        }
        if (body.op === "wall_set") {
          const wall = await acctSetWall(this.ctx.storage, sub, body.items);
          return Response.json({ ok: true, wall });
        }
        if (body.op === "wall_get") {
          const wall = await acctWall(this.ctx.storage, sub);
          return Response.json({ ok: true, wall });
        }
        return Response.json({ ok: false, error: "bad op" }, { status: 400 });
      }
      if (url.pathname === "/list" && request.method === "GET") {
        const rooms = await this.loadRooms();
        const now = Date.now();
        const list = Object.values(rooms)
          .filter((r) => r.status !== "ended" || now - r.updatedAt < 10 * 60 * 1000)
          .filter((r) => now - r.createdAt < ROOM_TTL_MS)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 50);
        return Response.json({ ok: true, rooms: list });
      }
      return Response.json({ ok: false, error: "not found" }, { status: 404 });
    } catch (e) {
      return Response.json({ ok: false, error: String((e && e.message) || e) }, { status: 500 });
    }
  }
}
