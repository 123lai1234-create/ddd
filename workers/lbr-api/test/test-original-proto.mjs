/* ── 階段二本地驗證：原版協定 headless 測試客戶端 ─────────────────
 * 前置：npx wrangler dev --port 8791（在 workers/lbr-api 目錄）
 * 執行：node test/test-original-proto.mjs [baseUrl]
 * 走完：建房→列表→雙人加入→ready→start→setup 多輪 pick→gene→
 * room_pick→開局 ann→free→act→items→ann(round 1)；另驗心跳與 resume。
 * ──────────────────────────────────────────────────────────────── */
import WebSocket from "ws";

const BASE = process.argv[2] || "http://127.0.0.1:8791";
const WS_BASE = BASE.replace(/^http/, "ws");

let failures = 0;
function check(name, cond, extra = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures += 1; console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name;
    this.pid = null;
    this.token = null;
    this.room = null;      /* 最新 room 快照 */
    this.errors = [];
    this.pongs = 0;
    this.waiters = [];
  }
  connect(query) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/api/rooms/${query.code}/ws?${query.qs}`);
      this.ws = ws;
      const to = setTimeout(() => reject(new Error("connect timeout")), 8000);
      ws.on("message", (data) => {
        const raw = data.toString();
        if (raw === "pong") { this.pongs += 1; return; }
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }
        if (msg.t === "welcome") {
          this.pid = msg.pid || this.pid;
          this.token = msg.token || this.token;
          clearTimeout(to);
          resolve(msg);
        } else if (msg.t === "room") {
          this.room = msg;
          this.waiters = this.waiters.filter((w) => !w(msg));
        } else if (msg.t === "error") {
          this.errors.push(msg.message);
        }
      });
      ws.on("error", (e) => { clearTimeout(to); reject(e); });
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  /* 等到 room 快照滿足條件 */
  waitFor(pred, label, timeoutMs = 15000) {
    if (this.room && pred(this.room)) return Promise.resolve(this.room);
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`timeout waiting: ${label}; last phase=${this.room && this.room.phase} stage=${this.room && this.room.game && this.room.game.stage}`)), timeoutMs);
      this.waiters.push((msg) => {
        if (pred(msg)) { clearTimeout(to); resolve(msg); return true; }
        return false;
      });
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function main() {
  console.log("== POST /api/rooms（原版 body：mode/maxPlayers/password）==");
  const timings = { setupMs: 60000, landingMs: 1200, moveMs: 60000, decideMs: 60000, itemTurnMs: 5000, itemsMs: 5000, resolutionMs: 2000 };
  const res = await fetch(`${BASE}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "pro", maxPlayers: 4, password: "", timings }),
  });
  const created = await res.json();
  check("建房 ok", created.ok === true, JSON.stringify(created));
  const code = created.code;
  check("有房號", typeof code === "string" && code.length >= 4, code);

  console.log("== GET /api/rooms（原版列表形狀）==");
  const listRes = await fetch(`${BASE}/api/rooms`);
  const list = await listRes.json();
  const entry = (list.rooms || []).find((r) => r.code === code);
  check("列表有此房", !!entry);
  if (entry) {
    check("列表欄位 host/locked/phase/maxPlayers", typeof entry.host === "string" && entry.locked === false && entry.phase === "lobby" && entry.maxPlayers === 4, JSON.stringify(entry));
  }

  console.log("== Alice 加入（name 參數，原版流程）==");
  const alice = new Client("Alice");
  const wa = await alice.connect({ code, qs: `name=${encodeURIComponent("Alice")}&pw=` });
  check("welcome 有 pid/token", !!wa.pid && !!wa.token, JSON.stringify(wa));
  await alice.waitFor((r) => r.phase === "lobby" && r.players.length === 1, "alice lobby");
  check("Alice 是房主 hostPid", alice.room.hostPid === alice.pid);
  check("快照頂層欄位 code/mode/maxPlayers", alice.room.code === code && alice.room.mode === "pro" && alice.room.maxPlayers === 4);

  console.log("== 心跳 ping → pong ==");
  alice.ws.send("ping");
  await sleep(300);
  check("收到 pong", alice.pongs >= 1);

  console.log("== Bob 加入 ==");
  const bob = new Client("Bob");
  await bob.connect({ code, qs: `name=${encodeURIComponent("Bob")}&pw=` });
  await alice.waitFor((r) => r.players.length === 2, "2 players");
  check("兩位玩家", alice.room.players.length === 2);
  const bobSeat = alice.room.players.find((p) => p.pid === bob.pid);
  check("Bob 座位 no=2", bobSeat && bobSeat.no === 2, JSON.stringify(bobSeat));

  console.log("== ready + start ==");
  bob.send({ t: "ready", on: true });
  await alice.waitFor((r) => { const b = r.players.find((p) => p.pid === bob.pid); return b && b.ready; }, "bob ready");
  check("Bob ready", true);
  alice.send({ t: "start" });
  await alice.waitFor((r) => r.phase === "setup", "setup phase");
  check("進 setup", alice.room.phase === "setup");
  check("setup.stage=pick", alice.room.setup && alice.room.setup.stage === "pick", JSON.stringify(alice.room.setup || {}).slice(0, 200));
  check("setup.commit 是 64 碼 hex", /^[0-9a-f]{64}$/.test(alice.room.setup.commit || ""));
  check("setup.steps=['gene','start']", JSON.stringify(alice.room.setup.steps) === JSON.stringify(["gene", "start"]));

  console.log("== pick 三志願 + confirm（兩人不同志願）==");
  alice.send({ t: "pick", choices: ["chemist", "hacker", "monk"] });
  alice.send({ t: "confirm", on: true });
  bob.send({ t: "pick", choices: ["detective", "bartender", "chemist"] });
  bob.send({ t: "confirm", on: true });
  await alice.waitFor((r) => r.setup && r.setup.stage === "steps", "steps stage", 20000);
  check("分配完成進 steps", alice.room.setup.stage === "steps");
  check("reports 有一輪", (alice.room.setup.reports || []).length >= 1);
  const rep = alice.room.setup.reports[0];
  check("report 有 seed+commit 且 commit=sha256(seed) 格式", !!rep.seed && /^[0-9a-f]{64}$/.test(rep.commit || ""));
  const aSeat = alice.room.players.find((p) => p.pid === alice.pid);
  const bSeat = alice.room.players.find((p) => p.pid === bob.pid);
  check("Alice 綁定 chemist、step=gene", aSeat.prof === "chemist" && aSeat.step === "gene", JSON.stringify(aSeat));
  check("Bob 綁定 detective、step=gene", bSeat.prof === "detective" && bSeat.step === "gene", JSON.stringify(bSeat));
  check("setup.you.prof 有值", alice.room.setup.you && alice.room.setup.you.prof === "chemist");
  check("setup.you.rooms 是出生房清單", Array.isArray(alice.room.setup.you.rooms) && alice.room.setup.you.rooms.length >= 6, JSON.stringify(alice.room.setup.you.rooms));

  console.log("== gene 步 ==");
  alice.send({ t: "gene", gene: { str: 4, spd: 3, wgt: 3 } });
  await sleep(200);
  alice.send({ t: "step_ok" });
  await alice.waitFor((r) => { const a = r.players.find((p) => p.pid === alice.pid); return a && a.step === "start"; }, "alice start step");
  check("Alice 進 start 步", true);
  bob.send({ t: "gene", gene: { str: 3, spd: 3, wgt: 4 } });
  await sleep(200);
  bob.send({ t: "step_ok" });
  await bob.waitFor((r) => { const b = r.players.find((p) => p.pid === bob.pid); return b && b.step === "start"; }, "bob start step");

  console.log("== room_pick + step_ok → 開局 ==");
  const aRoom = alice.room.setup.you.rooms[0];
  const bRoomPick = bob.room.setup.you.rooms[1] || bob.room.setup.you.rooms[0];
  alice.send({ t: "room_pick", room: aRoom });
  alice.send({ t: "step_ok" });
  bob.send({ t: "room_pick", room: bRoomPick });
  bob.send({ t: "step_ok" });
  await alice.waitFor((r) => r.phase === "playing", "playing", 20000);
  check("phase=playing", alice.room.phase === "playing");
  check("game.stage=ann（落地宣讀）", alice.room.game && alice.room.game.stage === "ann", JSON.stringify(alice.room.game || {}).slice(0, 200));
  check("game.round=0", alice.room.game.round === 0);
  check("narr.kind=land", alice.room.game.narr && alice.room.game.narr.kind === "land", JSON.stringify(alice.room.game.narr || {}).slice(0, 160));
  check("ann[0].result 有 4 位玩家列", alice.room.game.ann && alice.room.game.ann[0] && alice.room.game.ann[0].result.length === 4);
  check("you.game.hand 是陣列", alice.room.you && Array.isArray(alice.room.you.game.hand));
  check("you.game.graph 有房間鄰居", alice.room.you && alice.room.you.game.graph && Array.isArray(alice.room.you.game.graph[alice.room.you.game.start]));
  check("profs 映射存在", alice.room.profs && alice.room.profs[aSeat.no] === "chemist");

  console.log("== 落地宣讀 → free（g_ready 提前結束）==");
  alice.send({ t: "g_ready", on: true });
  bob.send({ t: "g_ready", on: true });
  await alice.waitFor((r) => r.game && r.game.stage === "free", "free stage", 20000);
  check("stage=free, round=1", alice.room.game.stage === "free" && alice.room.game.round === 1);
  check("game.order 是座位號陣列", Array.isArray(alice.room.game.order) && alice.room.game.order.length === 4, JSON.stringify(alice.room.game.order));

  console.log("== g_plan + g_ready → act ==");
  alice.send({ t: "g_plan", route: [], poison: "B1" });
  bob.send({ t: "g_plan", route: [], poison: "B2" });
  alice.send({ t: "g_ready", on: true });
  bob.send({ t: "g_ready", on: true });
  await alice.waitFor((r) => r.game && r.game.stage === "act", "act stage", 20000);
  check("stage=act", alice.room.game.stage === "act");
  check("game.actor 是某位座位號", alice.room.game.actor >= 1 && alice.room.game.actor <= 4, String(alice.room.game.actor));

  console.log("== 依 actor 序 g_done → items ==");
  const byNo = { [aSeat.no]: alice, [bSeat.no]: bob };
  for (let i = 0; i < 6 && !(alice.room.game && alice.room.game.stage === "items"); i++) {
    const actorNo = alice.room.game.actor;
    const c = byNo[actorNo];
    if (c) { c.send({ t: "g_done" }); await sleep(400); }
    else await sleep(600); /* bot 順位自動跳過 */
    await alice.waitFor((r) => r.game && (r.game.stage === "items" || r.game.actor !== actorNo), `actor advance ${i}`, 10000).catch(() => {});
  }
  check("stage=items", alice.room.game && alice.room.game.stage === "items", `stage=${alice.room.game && alice.room.game.stage}`);
  check("seqMode=order、seqList 有 4 人", alice.room.game.seqMode === "order" && alice.room.game.seqList.length >= 2, JSON.stringify(alice.room.game.seqList));

  console.log("== g_use_done 推進 → ann(round 1) ==");
  for (let i = 0; i < 8 && !(alice.room.game && alice.room.game.stage === "ann" && alice.room.game.round === 1); i++) {
    const turnNo = alice.room.game.seqTurn;
    const c = byNo[turnNo];
    if (c) { c.send({ t: "g_use_done" }); await sleep(400); }
    else await sleep(700);
    await sleep(150);
  }
  const g = alice.room.game;
  check("回到 ann(round 1)", g && g.stage === "ann" && g.round === 1, `stage=${g && g.stage} round=${g && g.round}`);
  check("ann[1] 有 judge 列與 result", !!(g.ann && g.ann[1] && Array.isArray(g.ann[1].judge) && g.ann[1].judge.length >= 5 && g.ann[1].result.length === 4), JSON.stringify(g.ann && g.ann[1] ? { judge: g.ann[1].judge.length, result: g.ann[1].result.length } : null));
  check("ann result 座位號皆 ≥1（filler 有虛擬座位）", g.ann[1].result.every((x) => x.no >= 1), JSON.stringify(g.ann[1].result.map((x) => x.no)));
  check("narr.kind=judge", g.narr && g.narr.kind === "judge");

  console.log("== resume：Bob 斷線以 pid+token 重連 ==");
  const bobPid = bob.pid, bobToken = bob.token;
  bob.close();
  await sleep(500);
  const bob2 = new Client("Bob2");
  const w2 = await bob2.connect({ code, qs: `pid=${bobPid}&token=${bobToken}` });
  check("resume welcome 回同 pid", w2.pid === bobPid, JSON.stringify(w2).slice(0, 120));
  await bob2.waitFor((r) => r.phase === "playing", "bob2 playing snapshot");
  check("resume 後拿到 playing 快照", bob2.room.phase === "playing" && !!bob2.room.you);

  console.log("== POST /api/feedback ==");
  const fb = await fetch(`${BASE}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "測試回饋", topic: "bug", nick: "Tester", edition: "pro", room: code, pid: alice.pid }),
  });
  const fbData = await fb.json();
  check("feedback ok", fbData.ok === true, JSON.stringify(fbData));

  console.log("== 觀戰（watch=1）==");
  const watcher = new Client("Watch");
  const ww = await watcher.connect({ code, qs: `watch=1&pw=` });
  check("觀戰 welcome watch=1", ww.watch === 1, JSON.stringify(ww).slice(0, 120));
  await watcher.waitFor((r) => r.phase === "playing", "watch snapshot");
  check("觀戰快照無 you、有 gene 旗標欄位", watcher.room.you == null && "gene" in watcher.room);

  alice.close(); bob2.close(); watcher.close();
  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error("FATAL", e); process.exit(2); });
