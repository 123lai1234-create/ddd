/* ── 成就目錄（46 項）──────────────────────────────────────────
 * 與原版 LBR /api/me 的 defs 完全一致（2026-12-22 取自原版公開端點）：
 * id／icon／name／desc／cat／tier 直接給客戶端顯示；goal／ranked／pro／
 * group 是伺服器評估欄位（goal=[統計鍵, 門檻]、ranked=看名次、
 * pro=職業初體驗的職業鍵）。評估邏輯在 acct-store.js。
 * ──────────────────────────────────────────────────────────────── */
export const ACHV_DEFS = [
  {
    "tier": 1,
    "id": "first_landing",
    "icon": "🪂",
    "name": "初次降落",
    "desc": "完成第 1 局（玩到排名出來）",
    "cat": "累計"
  },
  {
    "tier": 1,
    "id": "veteran_1",
    "group": "veteran",
    "icon": "🎖️",
    "name": "老鳥",
    "desc": "完成 10 局",
    "cat": "累計",
    "goal": [
      "games",
      10
    ]
  },
  {
    "tier": 2,
    "id": "veteran_2",
    "group": "veteran",
    "icon": "🎖️",
    "name": "老鳥",
    "desc": "完成 50 局",
    "cat": "累計",
    "goal": [
      "games",
      50
    ]
  },
  {
    "tier": 3,
    "id": "veteran_3",
    "group": "veteran",
    "icon": "🎖️",
    "name": "老鳥",
    "desc": "完成 200 局",
    "cat": "累計",
    "goal": [
      "games",
      200
    ]
  },
  {
    "tier": 2,
    "id": "survivor",
    "icon": "👑",
    "name": "最後的倖存者",
    "desc": "拿到第 1 名",
    "cat": "單局",
    "ranked": true
  },
  {
    "tier": 1,
    "id": "champ_1",
    "group": "champ",
    "icon": "👑",
    "name": "冠軍常客",
    "desc": "第 1 名累計 5 次",
    "cat": "累計",
    "goal": [
      "wins",
      5
    ]
  },
  {
    "tier": 2,
    "id": "champ_2",
    "group": "champ",
    "icon": "👑",
    "name": "冠軍常客",
    "desc": "第 1 名累計 20 次",
    "cat": "累計",
    "goal": [
      "wins",
      20
    ]
  },
  {
    "tier": 3,
    "id": "champ_3",
    "group": "champ",
    "icon": "👑",
    "name": "冠軍常客",
    "desc": "第 1 名累計 50 次",
    "cat": "累計",
    "goal": [
      "wins",
      50
    ]
  },
  {
    "tier": 1,
    "id": "podium",
    "icon": "🥉",
    "name": "站上頒獎台",
    "desc": "進前 3 名",
    "cat": "單局",
    "ranked": true
  },
  {
    "tier": 3,
    "id": "flawless",
    "icon": "🛡️",
    "name": "毫髮無傷",
    "desc": "第 6 輪結束時生命值仍是滿的",
    "cat": "單局"
  },
  {
    "tier": 2,
    "id": "last_breath",
    "icon": "🩸",
    "name": "一息尚存",
    "desc": "生命值曾掉到 1，仍活到最後",
    "cat": "單局"
  },
  {
    "tier": 2,
    "id": "revive",
    "icon": "✨",
    "name": "死而復生",
    "desc": "成為暗影後復活，並活到最後",
    "cat": "單局"
  },
  {
    "tier": 2,
    "id": "shadow_king",
    "icon": "👻",
    "name": "暗影之王",
    "desc": "全員暗影結束時排名第 1",
    "cat": "單局",
    "ranked": true
  },
  {
    "tier": 1,
    "id": "self_sufficient",
    "icon": "🍞",
    "name": "自給自足",
    "desc": "每一輪都繳齊水糧沒有被扣血，並活到最後",
    "cat": "單局"
  },
  {
    "tier": 2,
    "id": "gold_heist",
    "icon": "💰",
    "name": "金庫大盜",
    "desc": "遊戲結束時身上有 3 張以上金條",
    "cat": "單局"
  },
  {
    "tier": 1,
    "id": "airdrop",
    "icon": "🚁",
    "name": "空投接收者",
    "desc": "在 202 停機坪拿到物資",
    "cat": "單局"
  },
  {
    "tier": 3,
    "id": "sole_survivor",
    "icon": "🏆",
    "name": "唯一倖存者",
    "desc": "你是唯一的生存者（只剩你一人存活，獨贏）",
    "cat": "單局",
    "ranked": true
  },
  {
    "tier": 3,
    "id": "undying",
    "icon": "💉",
    "name": "不死狂人",
    "desc": "第 1 輪到第 6 輪，每一輪都施打腎上腺素",
    "cat": "單局"
  },
  {
    "tier": 3,
    "id": "flyer",
    "icon": "🚁",
    "name": "空中飛人",
    "desc": "同一局搭乘直升機 2 次以上",
    "cat": "單局"
  },
  {
    "tier": 1,
    "id": "vs_ai",
    "icon": "🤖",
    "name": "人機大戰",
    "desc": "和 AI 同桌，名次贏過所有 AI",
    "cat": "單局"
  },
  {
    "tier": 1,
    "id": "trader_1",
    "group": "trader",
    "icon": "🤝",
    "name": "交易達人",
    "desc": "累計完成 10 次交易",
    "cat": "累計",
    "goal": [
      "trades",
      10
    ]
  },
  {
    "tier": 2,
    "id": "trader_2",
    "group": "trader",
    "icon": "🤝",
    "name": "交易達人",
    "desc": "累計完成 50 次交易",
    "cat": "累計",
    "goal": [
      "trades",
      50
    ]
  },
  {
    "tier": 2,
    "id": "gene_podium",
    "icon": "🧬",
    "name": "破缸而出",
    "desc": "以基因怪人拿到前 3 名",
    "cat": "職業",
    "ranked": true
  },
  {
    "tier": 2,
    "id": "tamer_survive",
    "icon": "🐕",
    "name": "雪橇隊長",
    "desc": "以馴獸師活到最後",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_shadow_envoy",
    "group": "pro",
    "pro": "shadow_envoy",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_beast_tamer",
    "group": "pro",
    "pro": "beast_tamer",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_hacker",
    "group": "pro",
    "pro": "hacker",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_bartender",
    "group": "pro",
    "pro": "bartender",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_undertaker",
    "group": "pro",
    "pro": "undertaker",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_detective",
    "group": "pro",
    "pro": "detective",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_opinion_leader",
    "group": "pro",
    "pro": "opinion_leader",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_mercenary",
    "group": "pro",
    "pro": "mercenary",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_truck_driver",
    "group": "pro",
    "pro": "truck_driver",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_chemist",
    "group": "pro",
    "pro": "chemist",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_hypnotist",
    "group": "pro",
    "pro": "hypnotist",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_virus_carrier",
    "group": "pro",
    "pro": "virus_carrier",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_vampire",
    "group": "pro",
    "pro": "vampire",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_monk",
    "group": "pro",
    "pro": "monk",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_cursemaster",
    "group": "pro",
    "pro": "cursemaster",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_toxicologist",
    "group": "pro",
    "pro": "toxicologist",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_gene_freak",
    "group": "pro",
    "pro": "gene_freak",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_lucky_one",
    "group": "pro",
    "pro": "lucky_one",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_cheerleader",
    "group": "pro",
    "pro": "cheerleader",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_phantom_thief",
    "group": "pro",
    "pro": "phantom_thief",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 1,
    "id": "pro_succubus",
    "group": "pro",
    "pro": "succubus",
    "icon": "🎭",
    "name": "職業初體驗",
    "desc": "用這個職業玩完一局",
    "cat": "職業"
  },
  {
    "tier": 3,
    "id": "allrounder",
    "icon": "🎭",
    "name": "萬能專家",
    "desc": "21 個職業都拿過第 1 名",
    "cat": "職業",
    "goal": [
      "proWinKinds",
      21
    ]
  }
];
