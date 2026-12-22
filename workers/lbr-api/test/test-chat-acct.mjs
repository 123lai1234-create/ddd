/* 聊天＋帳號橋接煙霧測試（dev-open）：建房 → 兩人加入 → welcome.acct、
 * chat all/dm/群組 fan-out 與可見性、chat_hist 重連補送。
 * node test/test-chat-acct.mjs [base] */
import WebSocket from "ws";
const BASE = process.argv[2] || "http://127.0.0.1:8791";
const WS_BASE = BASE.replace(/^http/, "ws");
let failures = 0;
const check = (n, c, x = "") => { if (c) console.log(`  ✓ ${n}`); else { failures++; console.log(`  ✗ ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) { this.name = name; this.msgs = []; this.waiters = []; }
  connect(url) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("message", (d) => {
        const s = String(d);
        if (s === "pong") return;
        let m; try { m = JSON.parse(s); } catch { return; }
        this.msgs.push(m);
        this.waiters = this.waiters.filter((w) => !w(m));
      });
      this.ws.on("open", resolve);
      this.ws.on("error", reject);
    });
  }
  waitFor(pred, ms = 4000) {
    const hit = this.msgs.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("timeout waiting")), ms);
      this.waiters.push((m) => { if (pred(m)) { clearTimeout(to); resolve(m); return true; } return false; });
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  close() { try { this.ws.close(); } catch {} }
}

const mk = async (name, sub) => {
  const res = await fetch(`${BASE}/api/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ devSub: sub, devName: name }) });
  return res.json();
};

const room = await mk("房主甲", "sub-A");
check("建房 ok", room.ok && room.code, JSON.stringify(room));
const code = room.code;
const a = new Client("A");
await a.connect(`${WS_BASE}/api/rooms/${code}/ws?devSub=sub-A&devName=${encodeURIComponent("房主甲")}`);
const wa = await a.waitFor((m) => m.t === "welcome");
check("A welcome 有 pid", !!wa.pid);
check("A welcome acct=true（有 sub）", wa.acct === true, JSON.stringify(wa));
const hist0 = await a.waitFor((m) => m.t === "chat_hist");
check("A 收到 chat_hist（空）", Array.isArray(hist0.msgs) && hist0.msgs.length === 0);

const b = new Client("B");
await b.connect(`${WS_BASE}/api/rooms/${code}/ws?devSub=sub-B&devName=${encodeURIComponent("玩家乙")}`);
const wb = await b.waitFor((m) => m.t === "welcome");
check("B welcome acct=true", wb.acct === true);

a.send({ t: "chat", to: "all", text: "大家好" });
const cb = await b.waitFor((m) => m.t === "chat" && m.msg && m.msg.text === "大家好");
check("B 收到 all 訊息", cb.msg.ch === "all" && cb.msg.from === wa.pid);
const ca = await a.waitFor((m) => m.t === "chat" && m.msg && m.msg.text === "大家好");
check("A 自己也收到 echo", ca.msg.from === wa.pid);

b.send({ t: "chat", to: "p:" + wa.pid, text: "私密話" });
const dm = await a.waitFor((m) => m.t === "chat" && m.msg && m.msg.text === "私密話");
check("A 收到 DM", dm.msg.ch === "dm" && dm.msg.to === wa.pid);

a.send({ t: "chat_group", members: [wb.pid], name: "小隊" });
const gb = await b.waitFor((m) => m.t === "chat_group");
check("B 收到建群通知", gb.group && gb.group.name === "小隊" && gb.group.members.includes(wa.pid));
const gid = gb.group.id;
b.send({ t: "chat", to: gid, text: "群組哈囉" });
const gm = await a.waitFor((m) => m.t === "chat" && m.msg && m.msg.text === "群組哈囉");
check("A 收到群組訊息", gm.msg.ch === gid);

/* 第三人加入：只該看到 all，看不到 A↔B 的 DM 與群組 */
const c = new Client("C");
await c.connect(`${WS_BASE}/api/rooms/${code}/ws?devSub=sub-C&devName=${encodeURIComponent("路人丙")}`);
await c.waitFor((m) => m.t === "welcome");
const hc = await c.waitFor((m) => m.t === "chat_hist");
const texts = (hc.msgs || []).map((m) => m.text);
check("C hist 只有 all 訊息", texts.includes("大家好") && !texts.includes("私密話") && !texts.includes("群組哈囉"), JSON.stringify(texts));
check("C hist 無群組", (hc.groups || []).length === 0);

/* B 離群：A 端群組應消失或更新 */
b.send({ t: "chat_leave", id: gid });
const lv = await a.waitFor((m) => m.t === "chat_group" && (m.group.gone || !m.group.members.includes(wb.pid)));
check("A 收到離群更新", !!lv);

a.close(); b.close(); c.close();
await sleep(200);
console.log(failures ? `\nCHAT TEST FAIL (${failures})` : "\nCHAT TEST PASS");
process.exit(failures ? 1 : 0);
