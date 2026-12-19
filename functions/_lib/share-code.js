// HH51 挑戰分享碼 — 《51隻大冒險》波次守衛挑戰設定的離線編解碼（v1）。
//
// 一組挑戰設定（角色、種子、起始波次、HP、敵速檔）打包成 40 bit →
// Crockford base32（8 字元）＋ 1 個校驗字元，前綴 W，顯示形如：
//   W3K7Q-9XD2-M
// 解析完全離線：不需要伺服器查表。任何人拿到碼，在遊戲頁貼上即可重現
// 同一組挑戰（種子決定敵人出現順序與升級卡抽選，見 game/play-challenge.md）。
//
// 本檔是 canonical source（純 UMD、無 export 陳述式），三種載入方式共用：
//   1. 瀏覽器 classic script：<script src="/games/handheld-51/share-code.js">
//      → 掛在 window.HH51Code。
//   2. Pages Functions（ESM）：import "../../_lib/share-code.js"（side-effect
//      import）後讀 globalThis.HH51Code。
//   3. Node 測試：import 後讀 globalThis.HH51Code，或 createRequire。
//
// Bit layout（40 bit，大端序組 5 bytes，再逐 byte 轉 base32）：
//   version 3 bit（目前 = 1）
//   char    6 bit（ROSTER 下標 0..51）
//   seed   16 bit（0..65535，餵 mulberry32）
//   wave    5 bit（起始波次 1..31）
//   hp      3 bit（玩家 HP 1..7）
//   spd     2 bit（敵速檔 0..3）
//   reserved 5 bit（必須為 0，非 0 視為未來版本/損壞 → 解碼失敗）
// 校驗字元：chk = (Σ byte_i * (i+1) * 7 + 13) mod 32，取 alphabet[chk]。
// alphabet 為 Crockford base32（不含 I/L/O/U）；解析時寬容：
// 小寫→大寫、O→0、I/L→1、空白與連字號忽略、可省略 W 前綴。

(function (global) {
  "use strict";

  var ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

  // 與 play.html 的 ROSTER 完全同序：['boy'] + CHARS(45) + PROPS(6) = 52。
  // 改 ROSTER 時這裡要同步（version 不變的前提是下標不變）。
  var ROSTER = [
    ["boy", "可愛男孩"],
    ["arsonist", "縱火犯"], ["ashen", "阿燼"], ["assassin", "刺客"], ["bartender", "飲品師"],
    ["berserker", "狂戰士"], ["bodyguard", "保鑣"], ["bomb", "橡膠人"], ["boss", "黑社會老大"],
    ["butcher", "屠夫"], ["chef", "廚師"], ["chemist", "化學家"], ["climber", "攀岩者"],
    ["courier", "郵差"], ["detective", "私家偵探"], ["diver", "潛水員"], ["exorcist", "還魂師"],
    ["fatty", "肥宅"], ["fatty2", "肥宅二號"], ["gambler", "賭徒"], ["geneFreak", "基因怪人"],
    ["gourmet", "老饕"], ["hacker", "黑客"], ["herbalist", "草藥師"], ["hunter", "獵人"],
    ["janitor", "清潔工"], ["leader", "團長"], ["lucky", "幸運兒"], ["medic", "醫官"],
    ["merc", "雇傭兵"], ["miner", "礦工"], ["paramedic", "急救員"], ["qing", "晴"],
    ["runner", "馬拉松跑者"], ["scavenger", "拾荒者"], ["sentinel", "哨兵"], ["shade", "暗影使者"],
    ["sniper", "狙擊手"], ["survivor", "求生教官"], ["tamer", "馴獸師"], ["trucker", "貨車司機"],
    ["tycoon", "富豪"], ["vampire", "吸血鬼"], ["veteran", "鐵血老兵"], ["witch", "女巫"],
    ["mediocre", "庸才"],
    ["chair", "斷腿椅子"], ["locker", "空的鐵櫃"], ["quilt", "發霉棉被"],
    ["sock", "一雙襪子"], ["tin", "過期罐頭"], ["torch", "壞掉的手電筒"],
  ];

  var SPD_TIERS = [
    { id: 0, name: "悠閒", mul: 0.8 },
    { id: 1, name: "標準", mul: 1.0 },
    { id: 2, name: "疾風", mul: 1.25 },
    { id: 3, name: "極速", mul: 1.5 },
  ];

  var VERSION = 1;

  function fail(msg) {
    var e = new Error("HH51Code: " + msg);
    e.code = msg;
    return e;
  }

  function checkRange(name, v, lo, hi) {
    if (!Number.isInteger(v) || v < lo || v > hi) throw fail("bad-" + name);
  }

  // settings: {char: 下標或字元 id, seed, wave, hp, spd}
  function encode(settings) {
    if (!settings || typeof settings !== "object") throw fail("bad-settings");
    var char = settings.char;
    if (typeof char === "string") {
      char = ROSTER.findIndex(function (r) { return r[0] === char; });
      if (char < 0) throw fail("bad-char");
    }
    var seed = settings.seed, wave = settings.wave;
    var hp = settings.hp, spd = settings.spd;
    checkRange("char", char, 0, ROSTER.length - 1);
    checkRange("seed", seed, 0, 65535);
    checkRange("wave", wave, 1, 31);
    checkRange("hp", hp, 1, 7);
    checkRange("spd", spd, 0, 3);

    var value =
      (((((VERSION * 64 + char) * 65536 + seed) * 32 + wave) * 8 + hp) * 4 + spd) * 32; // 低 5 bit reserved = 0
    var bytes = [];
    for (var i = 4; i >= 0; i--) {
      bytes.unshift(value % 256);
      value = Math.floor(value / 256);
    }
    // 以 bit 串方式重組（40 bit → 8 組 5 bit）
    var chars = "";
    var bits = "";
    bytes.forEach(function (n) { bits += n.toString(2).padStart(8, "0"); });
    chars = "";
    for (var k = 0; k < 8; k++) chars += ALPHABET[parseInt(bits.slice(k * 5, k * 5 + 5), 2)];
    return "W" + chars.slice(0, 4) + "-" + chars.slice(4) + "-" + ALPHABET[checksum(bytes)];
  }

  function checksum(bytes) {
    var s = 13;
    for (var i = 0; i < bytes.length; i++) s += bytes[i] * (i + 1) * 7;
    return s % 32;
  }

  function normalize(raw) {
    if (typeof raw !== "string") return null;
    var s = raw.toUpperCase().replace(/[\s\-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
    if (s.charAt(0) === "W") s = s.slice(1);
    if (!/^[0-9A-HJKMNP-TV-Z]{9}$/.test(s)) return null;
    return s;
  }

  // 成功回 {v, char(index), charId, charName, seed, wave, hp, spd, spdName, spdMul, code(正規化顯示形)}
  // 失敗丟 Error（e.code 為原因）。
  function decode(raw) {
    var s = normalize(raw);
    if (!s) throw fail("bad-format");
    var payload = s.slice(0, 8), chkChar = s.charAt(8);
    var bits = "";
    for (var k = 0; k < 8; k++) {
      var idx = ALPHABET.indexOf(payload.charAt(k));
      if (idx < 0) throw fail("bad-format");
      bits += idx.toString(2).padStart(5, "0");
    }
    var bytes = [];
    for (var b = 0; b < 5; b++) bytes.push(parseInt(bits.slice(b * 8, b * 8 + 8), 2));
    if (ALPHABET[checksum(bytes)] !== chkChar) throw fail("bad-checksum");
    var take = function (n) {
      var v = parseInt(bits.slice(0, n), 2);
      bits = bits.slice(n);
      return v;
    };
    var v = take(3), char = take(6), seed = take(16), wave = take(5), hp = take(3), spd = take(2);
    var reserved = take(5);
    if (v !== VERSION) throw fail("bad-version");
    if (reserved !== 0) throw fail("bad-reserved");
    if (char >= ROSTER.length) throw fail("bad-char");
    if (wave < 1) throw fail("bad-wave");
    if (hp < 1) throw fail("bad-hp");
    var tier = SPD_TIERS[spd];
    return {
      v: v, char: char, charId: ROSTER[char][0], charName: ROSTER[char][1],
      seed: seed, wave: wave, hp: hp, spd: spd,
      spdName: tier.name, spdMul: tier.mul,
      code: encode({ char: char, seed: seed, wave: wave, hp: hp, spd: spd }),
    };
  }

  function isValid(raw) {
    try { decode(raw); return true; } catch { return false; }
  }

  // 遊戲端挑戰模式用的可重現 RNG（mulberry32）：同一 seed → 同一序列。
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomSeed() {
    return Math.floor(Math.random() * 65536);
  }

  function describe(s) {
    return (
      s.charName + "・從第 " + s.wave + " 波・HP " + s.hp + "・敵速" + s.spdName
    );
  }

  var HH51Code = {
    VERSION: VERSION,
    ROSTER: ROSTER,
    SPD_TIERS: SPD_TIERS,
    encode: encode,
    decode: decode,
    isValid: isValid,
    checksum: checksum,
    mulberry32: mulberry32,
    randomSeed: randomSeed,
    describe: describe,
  };

  global.HH51Code = HH51Code;
  if (typeof module !== "undefined" && module.exports) module.exports = HH51Code;
})(typeof window !== "undefined" ? window : globalThis);
