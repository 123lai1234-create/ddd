/* 階段一舊 k 協定相容煙霧測試：建房（devSub）→ resume → join →
 * ready/start → career/genes → playing landing。node test/test-legacy-smoke.mjs */
import WebSocket from "ws";
const BASE = process.argv[2] || "http://127.0.0.1:8791";
const WS_BASE = BASE.replace(/^http/, "ws");
let failures = 0;
const check = (n, c, x = "") => { if (c) console.log(`  ✓ ${n}`); else { failures++; console.log(`  ✗ ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class C1 {
  constructor() { this.room = null; this.waiters = []; }
  connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const to = setTimeout(() => reject(new Error("timeout")), 8000);
      ws.on("message", (d) => {
        let m; try { m = JSON.parse(d.toString()); } catch { return; }
        if (m.type === "welcome") { this.welcome = m; clearTimeout(to); resolve(m); }
        else if (m.type === "room") { this.room = m; this.waiters = this.waiters.filter((w) => !w(m)); }
        else if (m.type === "error") console.log("  (error)", m.message);
      });
      ws.on("error", (e) => { clearTimeout(to); reject(e); });
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  waitFor(pred, label, ms = 15000) {
    if (this.room && pred(this.room)) return Promise.resolve(this.room);
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("timeout " + label + " status=" + (this.room && this.room.status))), ms);
      this.waiters.push((m) => { if (pred(m)) { clearTimeout(to); resolve(m); return true; } return false; });
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

const res = await fetch(`${BASE}/api/rooms`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ maxPlayers: 4, devSub: "host1", devName: "Host", timings: { setupMs: 30000, landingMs: 1200 } }),
});
const created = await res.json();
check("建房（帶身分）ok+seatId", created.ok && !!created.seatId, JSON.stringify(created));
const code = created.code;

const host = new C1();
await host.connect(`${WS_BASE}/api/rooms/${code}/ws?mode=resume&seat=${created.seatId}&rt=${created.resumeToken}`);
check("host resume welcome", host.welcome && host.welcome.seatId === created.seatId);
await host.waitFor((r) => r.status === "lobby", "lobby");
check("legacy 快照有 snapshot/private 欄位形狀", "snapshot" in host.room && "private" in host.room);

const guest = new C1();
await guest.connect(`${WS_BASE}/api/rooms/${code}/ws?mode=join&devSub=guest1&devName=Guest`);
await host.waitFor((r) => r.snapshot === null && r.players && r.players.length === 2, "2 seats");
check("guest 加入、players=2", true);

guest.send({ k: "ready", on: true });
await sleep(300);
host.send({ k: "start" });
await host.waitFor((r) => r.status === "setup", "setup");
check("legacy start → setup", true);

host.send({ k: "career", wishes: ["chemist", "hacker", "monk"] });
guest.send({ k: "career", wishes: ["detective", "bartender", "chemist"] });
await host.waitFor((r) => r.status === "setup" && r.players.every((p) => p.prof), "assigned", 20000);
check("legacy career 分配完成", true, JSON.stringify(host.room.players.map((p) => p.prof)));

host.send({ k: "genes", genes: { might: 4, speed: 3, weight: 3 }, spawn: host.room.setup.you.rooms[0] });
guest.send({ k: "genes", genes: { might: 3, speed: 3, weight: 4 }, spawn: guest.room.setup.you.rooms[0] });
await host.waitFor((r) => r.status === "playing" && r.snapshot, "playing", 20000);
check("legacy genes → playing，snapshot 有 phase=landing", host.room.snapshot && host.room.snapshot.phase === "landing", host.room.snapshot && host.room.snapshot.phase);
check("legacy private 有 you/career", !!(host.room.private && host.room.private.career !== undefined));

host.close(); guest.close();
console.log(failures === 0 ? "\nLEGACY SMOKE PASS" : `\n${failures} FAILURES`);
process.exit(failures ? 1 : 0);
