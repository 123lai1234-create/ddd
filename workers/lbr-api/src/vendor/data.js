/* ── VENDOR COPY ─────────────────────────────────────────────
 * 來源：frontend/games/lockdown-survival/js/data.js（本站自己的程式）
 * 用途：workers/lbr-api 的 Durable Object 伺服器權威引擎。
 * 與來源的差異只在檔案頭註解，以及 engine.js 的 mulberry32 修補
 * （rng 狀態可序列化，見 PORTING.md）。其餘邏輯原樣。
 * ──────────────────────────────────────────────────────────── */
/* =====================================================================
 * 禁閉逃殺 Lockdown Survival — 靜態資料層
 * 房間 / 物品 / 連接 / 地圖座標 / 成就 / 機器人政策
 * ---------------------------------------------------------------------
 * 規則原型參考 https://lockdown-survival.ksever.com/
 * 本檔為純資料，不含任何網路請求。
 * ===================================================================== */
(function (global) {
    'use strict';

    const LS = (global.LS = global.LS || {});

    /* ── 樓層順序（由上到下）──────────────────────────────────────── */
    LS.FLOOR_ORDER = ['2F', '1F', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];

    /* ── 樓層分組（畫地圖用；B501 橫跨 B4+B5）─────────────────────── */
    LS.FLOOR_BANDS = [
        { id: '2F', label: '2F', y: 44, h: 70 },
        { id: '1F', label: '1F', y: 129, h: 70 },
        { id: 'B1', label: 'B1', y: 201, h: 70 },
        { id: 'B2', label: 'B2', y: 273, h: 70 },
        { id: 'B3', label: 'B3', y: 347, h: 70 },
        { id: 'B4B5', label: 'B4 / B5', y: 419, h: 141 },
        { id: 'B6', label: 'B6', y: 562, h: 70 },
        { id: 'B7', label: 'B7', y: 633, h: 70 },
    ];

    /* ── 道具（2026-12-16 晚改版：照 LBR 範本遊戲內解說逐字版）────────
     * category: consumable(消耗品) / equipment(裝備) / other(其他)
     * usableInResolution: 是否能在判定後的「道具階段」主動使用
     * actionPhase: 改在行動階段使用（腎上腺素／循環回收裝置）
     * limitOne: 全身最多持有 1 張（刀／防毒面具） */
    LS.ITEMS = {
        water: { id: 'water', name: '水', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: false },
        food: { id: 'food', name: '糧食', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: false },
        survival_kit: { id: 'survival_kit', name: '生存補給', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        pill: { id: 'pill', name: '藥片', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        adrenaline: { id: 'adrenaline', name: '腎上腺素', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: false, actionPhase: true },
        wine: { id: 'wine', name: '酒', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        fine_wine: { id: 'fine_wine', name: '美酒', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        gold_bar: { id: 'gold_bar', name: '金條', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        knife: { id: 'knife', name: '刀', category: 'equipment', attackBonus: 1, isFirearm: false, usableInResolution: false, limitOne: true },
        pistol: { id: 'pistol', name: '手槍', category: 'equipment', attackBonus: 2, isFirearm: true, usableInResolution: false },
        shotgun: { id: 'shotgun', name: '霰彈槍', category: 'equipment', attackBonus: 4, isFirearm: true, usableInResolution: false },
        bayonet: { id: 'bayonet', name: '軍用刺刀', category: 'equipment', attackBonus: 4, isFirearm: false, usableInResolution: false },
        rope: { id: 'rope', name: '繩索', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false, actionPhase: true },
        gas_mask: { id: 'gas_mask', name: '防毒面具', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false, limitOne: true },
        rocket_launcher: { id: 'rocket_launcher', name: '火箭筒', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false },
        dimension_pocket: { id: 'dimension_pocket', name: '次元口袋', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false },
        recycler: { id: 'recycler', name: '循環回收裝置', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false, actionPhase: true },
        junk: { id: 'junk', name: '垃圾', category: 'other', attackBonus: 0, isFirearm: false, usableInResolution: false },
    };

    LS.ITEM_HELP = {
        water: '結算時抵銷脫水的 1 點生命消耗。無法代替糧食。（水塔 10、大倉庫 5）',
        food: '結算時抵銷飢餓的 1 點生命消耗。無法代替水。（糧倉 10、大倉庫 5）',
        survival_kit: '結算時抵銷本回合所有飢渴。（僅空投）',
        pill: '任何階段可用：恢復 2 點生命（生命最多 10）。（藥房 3、大倉庫 2、空投 1）',
        adrenaline: '只能在行動階段使用：本回合速度變成 10，任何情況下生命最低保留 1，只維持一回合。（藥房 3、大倉庫 2、空投 1）',
        wine: '結算時擲骰一次（1：丟失所有道具；2：無事發生；3：武力永久 +1；4：速度永久 +1；5：負重永久 +1；6：生命 +2）。調酒師的酒可以對他人使用。修士不可持有酒。（酒窖 6、大倉庫 2）',
        fine_wine: '結算時擲骰兩次，效果可疊加（骰面效果同酒）。（空投）',
        gold_bar: '1 根金條可換取任意一樣道具；遊戲結算時每根金條算 1 點生命。不是武器，不加武力。（金庫 4、大倉庫 1）',
        knife: '武力 +1。（武器庫 5、大倉庫 3）',
        bayonet: '武力 +4。雇傭兵武器精通時具有槍的特性。（僅空投）',
        pistol: '武力 +2。無視對方總武力（戰鬥奪取規則照常）；持槍者不被吸血。（武器庫 2、大倉庫 1、空投 1）',
        shotgun: '武力 +4。（武器庫 1、大倉庫 1）',
        rope: '任何時候使用：本回合可自由在電梯上／下行動（垂直通道免費）。貨車司機無法使用繩索。（垃圾場 1）',
        gas_mask: '持有即可抵擋毒氣與生化傷害，不消耗。（垃圾場 1）',
        rocket_launcher: '第四層結算時對目標房間造成 4 點轟炸傷害。修士的金鐘罩可抵擋；偽影狀態不可使用。（垃圾場 1）',
        dimension_pocket: '持有時負重變為無限；次元口袋本身佔 1 點負重。（垃圾場 1）',
        recycler: '行動階段使用：從棄牌堆抽 1 張道具。（垃圾場 1）',
        junk: '沒有任何效果；抽到垃圾時，下一回合自動抽取道具 5 張。（垃圾場 20）',
    };

    /* ── 房間 ────────────────────────────────────────────────────── */
    // special: 特殊房間功能 id；resourcePool: 初始物資池；drawLimit: 停留後最多抽幾張
    // spawn: 出生點；helipad: 可用停機坪飛行抵達；gasImmune: 永久免疫毒氣
    // laser: 經過或停留受 1 點傷害；goldBarDisabled: 不能在此使用金條
    // maxNonJunkPickup: 非垃圾最多保留幾件（垃圾場）
    const R = (o) => Object.assign({
        name: '(空房)', special: null, resourcePool: null, drawLimit: 0,
        goldBarDisabled: false, maxNonJunkPickup: null,
        spawn: false, helipad: false, gasImmune: false, laser: false,
    }, o);

    /* 2026-12-16 晚改版：功能房編號↔功能照範本遊戲內解說逐字版重對。
     * 房間改「抽卡／庫存制」：停留房間時抽最多 drawLimit 張（engine
     * .applyRoomEntry 自動抽取保留），庫存即 resourcePool；
     * B503 垃圾場的庫存另含全場棄牌堆，B701 停屍間庫存為死亡玩家道具卡。 */
    LS.ROOMS = [
        /* 2F */
        R({ id: '201', name: '基因庫', floors: ['2F'], special: 'gene_bank', helipad: true }),
        R({ id: '202', name: '停機坪', floors: ['2F'], special: 'helipad', gasImmune: true, resourcePool: [] }),
        /* 1F */
        R({ id: '101', name: '水塔', floors: ['1F'], helipad: true, resourcePool: [{ itemId: 'water', quantity: 10 }], drawLimit: 4 }),
        R({ id: '102', name: '雷射室', floors: ['1F'], laser: true }),
        R({ id: '103', floors: ['1F'], spawn: true }),
        R({ id: '104', floors: ['1F'] }),
        /* B1 */
        R({ id: 'B101', name: '控制室', floors: ['B1'], special: 'control_room', helipad: true }),
        R({ id: 'B102', floors: ['B1'] }),
        R({ id: 'B103', floors: ['B1'], helipad: true, spawn: true }),
        R({ id: 'B104', floors: ['B1'] }),
        R({ id: 'B105', name: '回收站', floors: ['B1'], helipad: true }),
        R({ id: 'B106', floors: ['B1'] }),
        R({ id: 'B107', name: '武器庫', floors: ['B1'], resourcePool: [{ itemId: 'knife', quantity: 5 }, { itemId: 'pistol', quantity: 2 }, { itemId: 'shotgun', quantity: 1 }], drawLimit: 2 }),
        /* B2 */
        R({ id: 'B201', floors: ['B2'] }),
        R({ id: 'B202', name: '手術室', floors: ['B2'], special: 'operating_room' }),
        R({ id: 'B203', floors: ['B2'] }),
        R({ id: 'B204', name: '餐廳', floors: ['B2'], special: 'dining_room' }),
        R({ id: 'B205', floors: ['B2'] }),
        R({ id: 'B206', name: '金庫', floors: ['B2'], resourcePool: [{ itemId: 'gold_bar', quantity: 4 }], drawLimit: 2 }),
        /* B3 */
        R({ id: 'B301', name: '藥房', floors: ['B3'], resourcePool: [{ itemId: 'pill', quantity: 3 }, { itemId: 'adrenaline', quantity: 3 }], drawLimit: 2 }),
        R({ id: 'B302', floors: ['B3'] }),
        R({ id: 'B303', floors: ['B3'], spawn: true }),
        R({ id: 'B304', name: '操作室', floors: ['B3'], special: 'gene_op' }),
        R({ id: 'B305', floors: ['B3'] }),
        R({ id: 'B306', floors: ['B3'] }),
        R({ id: 'B307', floors: ['B3'], spawn: true }),
        R({ id: 'B308', floors: ['B3'] }),
        /* B4 */
        R({ id: 'B401', floors: ['B4'] }),
        R({ id: 'B402', floors: ['B4'], spawn: true }),
        R({ id: 'B403', name: '傳送室', floors: ['B4'], special: 'teleport_room' }),
        R({ id: 'B404', floors: ['B4'] }),
        R({ id: 'B405', floors: ['B4'] }),
        /* B5 */
        R({ id: 'B501', name: '大倉庫', floors: ['B4', 'B5'], resourcePool: [{ itemId: 'water', quantity: 5 }, { itemId: 'food', quantity: 5 }, { itemId: 'knife', quantity: 3 }, { itemId: 'wine', quantity: 2 }, { itemId: 'pill', quantity: 2 }, { itemId: 'adrenaline', quantity: 2 }, { itemId: 'pistol', quantity: 1 }, { itemId: 'gold_bar', quantity: 1 }, { itemId: 'shotgun', quantity: 1 }], drawLimit: 3 }),
        R({ id: 'B502', floors: ['B5'] }),
        R({ id: 'B503', name: '垃圾場', floors: ['B5'], resourcePool: [{ itemId: 'junk', quantity: 20 }, { itemId: 'rope', quantity: 1 }, { itemId: 'gas_mask', quantity: 1 }, { itemId: 'rocket_launcher', quantity: 1 }, { itemId: 'dimension_pocket', quantity: 1 }, { itemId: 'recycler', quantity: 1 }], drawLimit: 5, goldBarDisabled: true, maxNonJunkPickup: 2 }),
        R({ id: 'B504', floors: ['B5'] }),
        R({ id: 'B505', name: '糧倉', floors: ['B5'], resourcePool: [{ itemId: 'food', quantity: 10 }], drawLimit: 4 }),
        /* B6 */
        R({ id: 'B601', name: '酒窖', floors: ['B6'], resourcePool: [{ itemId: 'wine', quantity: 6 }], drawLimit: 2 }),
        R({ id: 'B602', floors: ['B6'] }),
        R({ id: 'B603', floors: ['B6'], spawn: true }),
        R({ id: 'B604', floors: ['B6'] }),
        /* B7 */
        R({ id: 'B701', name: '停屍間', floors: ['B7'], resourcePool: [], drawLimit: 3 }),
    ];

    LS.ROOM_MAP = new Map(LS.ROOMS.map((r) => [r.id, r]));
    LS.ROOM_HELP = {
        '201': '每回合首次抵達：結算時三項屬性各永久 +1，並可查看全員基因面板。',
        '202': '停留本回合不受毒氣影響。下一回合可消耗 1 步搭直升機前往 B101、101、B103、201、B105。空投照時程送達：R1 軍用刺刀×2／R2 美酒×2／R3 生存補給／R4 手槍／R5 腎上腺素／R6 藥片。',
        '101': '每回合抽最多 4 張。（庫存：水 ×10）',
        '102': '經過或停留：判定第一層受 1 點雷射傷害。',
        B101: '二選一：本回合你的毒氣投票 1 票算 10 票；或選一個毒氣房間永久解毒（立即生效、不公示）。',
        B105: '經過可消耗 1 步，經垃圾管道單向滑行至 B503 垃圾場。',
        B107: '每回合抽最多 2 張。（庫存：刀 ×5、手槍 ×2、霰彈槍 ×1）',
        B202: '手術室：1 人無事；恰 2 人同房時結算各 +4 生命；3 人以上不手術、直接亂鬥。',
        B204: '餐廳：本回合結算無需上交水糧。',
        B206: '每回合抽最多 2 張。（庫存：金條 ×4）',
        B301: '每回合抽最多 2 張。（庫存：藥片 ×3、腎上腺素 ×3）',
        B304: '操作室：立即重新分配你的基因點數（總點數不變）。',
        B403: '傳送室：經過可消耗 1 步，傳送至任意普通房間。',
        B501: '每回合抽最多 3 張。（庫存：水 5／糧食 5／刀 3／酒 2／藥片 2／腎上腺素 2／手槍 1／金條 1／霰彈槍 1）橫跨 B4 與 B5，兩層同時是毒氣層時此房才成為毒氣區。',
        B503: '每回合抽最多 5 張；不可使用金條；一次抽到 2 張以上非垃圾時只能保留最多 2 張。庫存為垃圾 ×20 與特殊道具，且所有被丟棄的道具卡都會回到垃圾場。',
        B505: '每回合抽最多 4 張。（庫存：糧食 ×10）',
        B601: '每回合抽最多 2 張。（庫存：酒 ×6）',
        B701: '每回合抽最多 3 張。庫存＝本回合之前所有死亡玩家的道具卡。',
    };

    /* ── 房間標籤（地圖上直接顯示）────────────────────────────────── */
    LS.ROOM_TAGS = {
        '201': '基因 +1', '202': '空投・直升機', '101': '抽水 ×4', B101: '毒票 ×10／解毒',
        B105: '滑行→垃圾場', B107: '武器抽 ×2', B202: '雙人手術 +4',
        B204: '免繳水糧', B206: '金條抽 ×2', B301: '藥抽 ×2', B304: '重配基因',
        B403: '傳送', B501: '抽 ×3', B503: '抽 ×5', B505: '抽糧 ×4', B601: '酒抽 ×2',
        B701: '抽遺物 ×3',
    };

    /* ── 連接 ────────────────────────────────────────────────────── */
    // type 'walk' = 一般通道；type 'climb' = 需要繩索或已是暗影才能走的垂直通道
    // type 'link' = 特殊直達（回收站 → 垃圾場）
    const link = (a, b, type) => ({ from: a, to: b, type: type || 'walk' });
    const chain = (ids, type) => {
        const out = [];
        for (let i = 0; i < ids.length - 1; i++) {
            out.push(link(ids[i], ids[i + 1], type));
            out.push(link(ids[i + 1], ids[i], type));
        }
        return out;
    };

    LS.EDGES = [].concat(
        chain(['103', '104']),
        chain(['B101', 'B102', 'B103', 'B104', 'B105', 'B106', 'B107']),
        chain(['B201', 'B202', 'B203', 'B204', 'B205']),
        chain(['B301', 'B302', 'B303', 'B304', 'B305', 'B306', 'B307', 'B308']),
        chain(['B401', 'B402']),
        chain(['B403', 'B404', 'B405']),
        chain(['B501', 'B502', 'B503']),
        chain(['B504', 'B505']),
        chain(['B601', 'B602', 'B603', 'B604']),
        chain(['101', 'B102']),
        chain(['B102', 'B201']),
        chain(['B501', 'B601']),
        chain(['201', '102']),
        chain(['102', 'B104']),
        chain(['B105', 'B205']),
        chain(['B204', 'B305']),
        chain(['B304', 'B401']),
        chain(['B402', 'B503']),
        chain(['B602', 'B701']),
        chain(['202', '104']),
        chain(['103', 'B106']),
        chain(['B106', 'B206']),
        chain(['B206', 'B308']),
        chain(['B307', 'B404']),
        chain(['B405', 'B505']),
        chain(['B504', 'B604']),
        // 需要繩索或暗影的垂直通道
        chain(['B101', 'B201'], 'climb'),
        chain(['B103', 'B202'], 'climb'),
        chain(['B201', 'B301'], 'climb'),
        chain(['B201', 'B302'], 'climb'),
        chain(['B202', 'B303'], 'climb'),
        chain(['B301', 'B501'], 'climb'),
        chain(['B302', 'B501'], 'climb'),
        chain(['B303', 'B501'], 'climb'),
        chain(['B104', 'B203'], 'climb'),
        chain(['B104', 'B204'], 'climb'),
        chain(['B205', 'B305'], 'climb'),
        chain(['B203', 'B304'], 'climb'),
        chain(['B401', 'B502'], 'climb'),
        chain(['B401', 'B503'], 'climb'),
        chain(['B502', 'B601'], 'climb'),
        chain(['B503', 'B601'], 'climb'),
        chain(['B305', 'B402'], 'climb'),
        chain(['B503', 'B602'], 'climb'),
        chain(['202', '103'], 'climb'),
        chain(['104', 'B107'], 'climb'),
        chain(['B107', 'B206'], 'climb'),
        chain(['B206', 'B306'], 'climb'),
        chain(['B206', 'B307'], 'climb'),
        chain(['B306', 'B403'], 'climb'),
        chain(['B308', 'B405'], 'climb'),
        chain(['B403', 'B504'], 'climb'),
        chain(['B404', 'B504'], 'climb'),
        chain(['B102', 'B202'], 'climb'),
        chain(['B202', 'B302'], 'climb'),
        chain(['B203', 'B303'], 'climb'),
        chain(['B204', 'B304'], 'climb'),
        chain(['B404', 'B505'], 'climb'),
        chain(['B401', 'B305'], 'climb'),
        chain(['B307', 'B403'], 'climb'),
        chain(['B106', '104'], 'climb'),
        // 回收站可一步直達垃圾場
        link('B105', 'B503', 'link')
    );

    /* ── 地圖座標（與原版 1568 × 721 版面一致）───────────────────── */
    LS.MAP_WIDTH = 1568;
    LS.MAP_HEIGHT = 721;
    LS.MAP_BOXES = {
        '201': { x: 556, y: 59, w: 192, h: 70 },
        '202': { x: 977, y: 59, w: 236, h: 70 },
        '101': { x: 437, y: 129, w: 66, h: 70 },
        '102': { x: 556, y: 129, w: 192, h: 70 },
        '103': { x: 977, y: 130, w: 77, h: 70 },
        '104': { x: 1055, y: 130, w: 158, h: 70 },
        B101: { x: 362, y: 201, w: 75, h: 70 },
        B102: { x: 437, y: 201, w: 66, h: 70 },
        B103: { x: 506, y: 201, w: 52, h: 70 },
        B104: { x: 558, y: 201, w: 190, h: 70 },
        B105: { x: 748, y: 201, w: 112, h: 70 },
        B106: { x: 1027, y: 201, w: 67, h: 70 },
        B107: { x: 1096, y: 201, w: 118, h: 70 },
        B201: { x: 362, y: 273, w: 118, h: 70 },
        B202: { x: 481, y: 273, w: 76, h: 70 },
        B203: { x: 558, y: 273, w: 82, h: 70 },
        B204: { x: 640, y: 273, w: 110, h: 70 },
        B205: { x: 750, y: 273, w: 73, h: 70 },
        B206: { x: 977, y: 273, w: 236, h: 70 },
        B301: { x: 362, y: 347, w: 83, h: 70 },
        B302: { x: 446, y: 347, w: 69, h: 70 },
        B303: { x: 516, y: 347, w: 77, h: 70 },
        B304: { x: 594, y: 347, w: 79, h: 70 },
        B305: { x: 674, y: 347, w: 151, h: 70 },
        B306: { x: 977, y: 347, w: 53, h: 70 },
        B307: { x: 1031, y: 347, w: 104, h: 70 },
        B308: { x: 1136, y: 347, w: 77, h: 70 },
        B501: { x: 362, y: 419, w: 232, h: 141 },
        B401: { x: 595, y: 419, w: 153, h: 70 },
        B402: { x: 748, y: 419, w: 71, h: 70 },
        B403: { x: 977, y: 419, w: 77, h: 70 },
        B404: { x: 1056, y: 419, w: 77, h: 70 },
        B405: { x: 1135, y: 419, w: 78, h: 70 },
        B502: { x: 595, y: 490, w: 113, h: 70 },
        B503: { x: 710, y: 490, w: 151, h: 70 },
        B504: { x: 977, y: 490, w: 121, h: 70 },
        B505: { x: 1100, y: 490, w: 113, h: 70 },
        B601: { x: 558, y: 562, w: 188, h: 70 },
        B602: { x: 748, y: 562, w: 114, h: 70 },
        B603: { x: 863, y: 562, w: 116, h: 70 },
        B604: { x: 980, y: 562, w: 114, h: 70 },
        B701: { x: 748, y: 633, w: 114, h: 70 },
    };

    /* ── 基因 ────────────────────────────────────────────────────── */
    LS.GENE_INFO = {
        might: { name: '武力', desc: '戰鬥值，武器另加；戰鬥時比大小，高者奪取對方道具。' },
        weight: { name: '負重', desc: '能帶幾件物品（背包容量）。' },
        speed: { name: '速度', desc: '每回合最多走幾步。' },
    };
    LS.DEFAULT_GENES = { might: 4, weight: 3, speed: 3 };
    LS.MAX_HP = 10;
    LS.TOTAL_ROUNDS = 6;

    /* ── 規則單一來源（引擎邏輯與所有規則文字共用，改這裡就好） ──
     * SUPPLY_FROM_ROUND：水糧上繳從第幾回合開始（第 1 回合免繳）。
     * RANK_TIE_BREAKS：終局名次的排序鍵，依序比下去；結果頁與說明頁
     * 都用 RANK_RULE_TEXT 這句，不要在各處另寫一份。 */
    LS.RULES = {
        SUPPLY_FROM_ROUND: 2,
        GOLD_HP_VALUE: 1,
        RANK_RULE_TEXT: '名次依序比：有效生命（生命＋金條，每根 +1）→ 道具總數 → 武力 → 綜合分',
    };

    /* 每回合在毒氣房間停留所受的傷害（範本實測：R1 每人 1、R2 起每人 2） */
    LS.GAS_DAMAGE_BY_ROUND = [1, 2, 2, 2, 2, 2];

    /* 投毒同票時的優先序（範本：同票取樓層編號小者；鈕序 1、2、B1–B7） */
    LS.FLOOR_TIE_ORDER = ['1F', '2F', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];

    /* 202 停機坪空投時程（範本遊戲內解說逐字版）：每回合開始送達該回合物資 */
    LS.AIRDROP_SCHEDULE = {
        1: ['bayonet', 'bayonet'],
        2: ['fine_wine', 'fine_wine'],
        3: ['survival_kit'],
        4: ['pistol'],
        5: ['adrenaline'],
        6: ['pill'],
    };

    /* 駭客「功能封鎖」可關閉的房間（範本解說列名） */
    LS.BLOCKABLE_ROOMS = ['102', 'B202', '202', 'B105', 'B403', 'B204', 'B101', 'B304', '201'];

    /* ── 特殊房間效果 ────────────────────────────────────────────── */
    LS.SPECIAL_INFO = {
        gene_bank: { name: '基因庫', desc: '每回合首次抵達：結算時三項屬性各永久 +1，並可查看全員基因面板。' },
        helipad: { name: '停機坪', desc: '停留本回合不受毒氣；下一回合可消耗 1 步搭直升機前往 B101、101、B103、201、B105。空投照時程送達。' },
        control_room: { name: '控制室', desc: '二選一：本回合毒氣投票 1 票算 10 票；或選一個毒氣房間永久解毒（立即生效、不公示）。' },
        operating_room: { name: '手術室', desc: '恰 2 人同房時結算各 +4 生命；3 人以上不手術、直接亂鬥。' },
        dining_room: { name: '餐廳', desc: '本回合結算無需上交水糧。' },
        gene_op: { name: '操作室', desc: '立即重新分配基因點數（總點數不變、速度至少 1）。' },
        teleport_room: { name: '傳送室', desc: '經過可消耗 1 步，傳送至任意普通房間。' },
    };

    /* ── 機器人政策 ──────────────────────────────────────────────── */
    LS.BOT_POLICIES = [
        { id: 'gunner', label: '槍手', hint: '銀行拿金條 → 軍械庫拿武器；有槍才主動找人打' },
        { id: 'hoarder', label: '拾荒', hint: '大倉庫拿隨機道具，垃圾丟回去；避開人多的地方' },
        { id: 'gambler', label: '賭徒', hint: '垃圾場賭隨機道具，不怕跟人擠' },
        { id: 'medic', label: '醫者', hint: '藥房囤藥片；血低就躲' },
        { id: 'ranger', label: '游擊', hint: '餐廳拿糧 → 電梯四散；很怕撞到人' },
        { id: 'drunkard', label: '酒鬼', hint: '酒窖囤酒；有酒就喝' },
        { id: 'warden', label: '操控者', hint: '反覆進控制室看全員位置，操控毒氣投票' },
        { id: 'brute', label: '莽夫A', hint: '點數全押武力打落地戰，四處找人戰鬥奪道具' },
        { id: 'brute_b', label: '莽夫B', hint: '點數全押武力打落地戰，保住武力，繞著餐廳纏鬥' },
        { id: 'hydro', label: '水行俠', hint: '水塔包水，和包糧的互換；補夠了就躲餐廳、不碰功能房' },
        { id: 'grain', label: '糧山泊', hint: '糧倉包糧，和包水的互換；補夠了就躲餐廳、不碰功能房' },
        { id: 'mule', label: '馱夫', hint: '水塔包水，自己不吃，全部轉給主將' },
        { id: 'marshal', label: '主將', hint: '糧倉包糧，水由馱夫供給；武力留給名次' },
    ];

    LS.DIFFICULTIES = [
        { id: 'easy', label: '新手', hint: '像第一次玩的人：到處逛，也不會互相幫忙' },
        { id: 'normal', label: '一般', hint: '各有拿手的開局，會兩兩組隊：互通物資、分頭搜刮' },
        { id: 'boss', label: '魔王', hint: '各有拿手的開局，而且全體聯手對付真人玩家' },
    ];

    /* ── 成就 ────────────────────────────────────────────────────── */
    // tier: common / rare / epic / legendary
    LS.ACHIEVEMENTS = [
        { id: 'perfect', name: '完美生存', group: 'survival', tier: 'epic' },
        { id: 'onlyHunger', name: '毫髮無傷', group: 'survival', tier: 'common' },
        { id: 'fullHp', name: 'ㄅ級分', group: 'survival', tier: 'legendary' },
        { id: 'goldFullHp', name: '老子有錢', group: 'survival', tier: 'epic' },
        { id: 'supply5Both', name: '豐衣足食', group: 'survival', tier: 'legendary' },
        { id: 'supply4Both', name: '衣食無憂', group: 'survival', tier: 'epic' },
        { id: 'supply5Water', name: '行走的水庫', group: 'survival', tier: 'rare' },
        { id: 'supply5Food', name: '家中有糧', group: 'survival', tier: 'epic' },
        { id: 'loner', name: '獨行俠', group: 'survival', tier: 'common' },
        { id: 'fasting', name: '辟穀仙人', group: 'survival', tier: 'common' },
        { id: 'junkieFan', name: '拾荒狂熱者', group: 'resource', tier: 'common' },
        { id: 'junkKing', name: '垃圾王', group: 'resource', tier: 'rare' },
        { id: 'treasure', name: '寶物獵人', group: 'resource', tier: 'common' },
        { id: 'gold5', name: '全球首富', group: 'resource', tier: 'legendary' },
        { id: 'gold4', name: '我爸郭X銘', group: 'resource', tier: 'epic' },
        { id: 'gold3', name: '土豪', group: 'resource', tier: 'rare' },
        { id: 'goldGot4', name: '我家有礦', group: 'resource', tier: 'rare' },
        { id: 'goldGot3', name: '掏金客', group: 'resource', tier: 'rare' },
        { id: 'freeGot4', name: '我全都要', group: 'resource', tier: 'rare' },
        { id: 'freeGot3', name: 'Sugar Baby', group: 'resource', tier: 'rare' },
        { id: 'freeGave4', name: '大慈善家', group: 'resource', tier: 'epic' },
        { id: 'freeGave3', name: '糖果爸爸', group: 'resource', tier: 'rare' },
        { id: 'onePunch', name: '一拳超人', group: 'combat', tier: 'rare' },
        { id: 'blade', name: '拔刀齋', group: 'combat', tier: 'epic' },
        { id: 'warlord', name: '軍火之王', group: 'combat', tier: 'common' },
        { id: 'stalker', name: '跟蹤狂', group: 'combat', tier: 'legendary' },
        { id: 'warmonger', name: '好戰分子', group: 'combat', tier: 'rare' },
        { id: 'prey', name: '專屬獵物', group: 'combat', tier: 'epic' },
        { id: 'enemyOfAll', name: '全民公敵', group: 'combat', tier: 'rare' },
        { id: 'peacemaker', name: '和平大使', group: 'combat', tier: 'rare' },
        { id: 'rocketPerfect', name: '彈無虛發', group: 'combat', tier: 'epic' },
        { id: 'rocketKing', name: '砲王之王', group: 'combat', tier: 'rare' },
        { id: 'rocketAce', name: '神射手', group: 'combat', tier: 'rare' },
        { id: 'masochist', name: '自虐狂', group: 'combat', tier: 'common' },
        { id: 'tough9', name: '金剛不壞', group: 'combat', tier: 'rare' },
        { id: 'tough8', name: '銅皮鐵骨', group: 'combat', tier: 'rare' },
        { id: 'bigHit10', name: '血肉模糊', group: 'combat', tier: 'common' },
        { id: 'onehit', name: '皮開肉綻', group: 'combat', tier: 'common' },
        { id: 'bombed3', name: '炸彈磁鐵', group: 'combat', tier: 'legendary' },
        { id: 'bombed2', name: '人形標靶', group: 'combat', tier: 'rare' },
        { id: 'purifier', name: '淨化大師', group: 'gas', tier: 'legendary' },
        { id: 'gasCommander', name: '毒氣指揮官', group: 'gas', tier: 'epic' },
        { id: 'oracle6', name: '毒氣預言家', group: 'gas', tier: 'common' },
        { id: 'oracle5', name: '毒氣算命師', group: 'gas', tier: 'rare' },
        { id: 'blackJack', name: '怪醫黑傑克', group: 'medical', tier: 'legendary' },
        { id: 'resident', name: '住院醫師', group: 'medical', tier: 'rare' },
        { id: 'needle5', name: '重度針癮', group: 'medical', tier: 'epic' },
        { id: 'needle4', name: '針不能停', group: 'medical', tier: 'rare' },
        { id: 'needle3', name: '針不離手', group: 'medical', tier: 'rare' },
        { id: 'save5', name: '閻王不收', group: 'medical', tier: 'epic' },
        { id: 'save4', name: '不死之身', group: 'medical', tier: 'rare' },
        { id: 'save3', name: '打不死的蟑螂', group: 'medical', tier: 'rare' },
        { id: 'save2', name: '命還挺硬', group: 'medical', tier: 'rare' },
        { id: 'pill6', name: '藥神', group: 'medical', tier: 'legendary' },
        { id: 'pill5', name: '藥罐子', group: 'medical', tier: 'legendary' },
        { id: 'pill4', name: '久病成醫', group: 'medical', tier: 'epic' },
        { id: 'pill3', name: '小病自理', group: 'medical', tier: 'rare' },
        { id: 'drainedDead', name: '精盡人亡', group: 'life', tier: 'rare' },
        { id: 'drainedAlive', name: '血牛', group: 'life', tier: 'legendary' },
        { id: 'haunt', name: 'X地縛靈', group: 'life', tier: 'common' },
        { id: 'vampireKing', name: '吸血鬼之王', group: 'life', tier: 'epic' },
        { id: 'vampire', name: '狂吸猛吸', group: 'life', tier: 'rare' },
        { id: 'phoenix', name: '不死鳳凰', group: 'life', tier: 'legendary' },
        { id: 'ninelives', name: '九命怪貓', group: 'life', tier: 'epic' },
        { id: 'comeback', name: '逆轉人生', group: 'life', tier: 'rare' },
        { id: 'deadRevenge', name: '亡者逆襲', group: 'life', tier: 'legendary' },
        { id: 'lyingWin', name: '躺贏玩家', group: 'life', tier: 'epic' },
        { id: 'thriceDead', name: '三生三逝', group: 'life', tier: 'legendary' },
        { id: 'jumper', name: '跳躍者', group: 'movement', tier: 'common' },
        { id: 'slider', name: '滑梯愛好者', group: 'movement', tier: 'rare' },
        { id: 'airportVip', name: '機場 VIP', group: 'movement', tier: 'legendary' },
        { id: 'frequentFlyer', name: '機場常客', group: 'movement', tier: 'epic' },
        { id: 'miles', name: '累積里程', group: 'movement', tier: 'rare' },
        { id: 'runner35', name: '馬拉松跑者', group: 'movement', tier: 'rare' },
        { id: 'runner30', name: '跑步愛好者', group: 'movement', tier: 'common' },
        { id: 'plainWater', name: '這是水吧', group: 'luck', tier: 'legendary' },
        { id: 'unlucky4', name: '地獄倒楣鬼', group: 'luck', tier: 'legendary' },
        { id: 'unlucky3', name: '倒楣鬼', group: 'luck', tier: 'legendary' },
        { id: 'drunk5', name: '千杯不醉', group: 'luck', tier: 'epic' },
        { id: 'drunk4', name: '嗜酒如命', group: 'luck', tier: 'epic' },
    ];

    LS.ACHIEVEMENT_GROUPS = {
        survival: '生存', resource: '資源', combat: '戰鬥',
        gas: '毒氣', medical: '醫療', life: '生死', movement: '移動', luck: '運氣',
    };

    LS.TIER_LABEL = { common: '普通', rare: '稀有', epic: '史詩', legendary: '傳說' };

    /* ── 出生點 ──────────────────────────────────────────────────── */
    /* 出生點：範本實測 6 間（103、B103、B303、B307、B402、B603） */
    LS.SPAWN_POINTS = [
        { id: '103', near: '1F 空房', tip: '1F 中樞，往水塔、基因庫與 B1 都方便。' },
        { id: 'B103', near: 'B1 空房', tip: '近控制室與回收站，開局情報與滑行路線都在附近。' },
        { id: 'B303', near: 'B3 空房', tip: '近藥房與操作室，補給線短。' },
        { id: 'B307', near: 'B3 空房', tip: '範本落地戰常在此展開；往 B4 傳送室一帶也近。' },
        { id: 'B402', near: 'B4 空房', tip: '近垃圾場與傳送室，拾荒與機動兼備。' },
        { id: 'B603', near: 'B6 空房', tip: '近酒窖與停屍間，深層開局。' },
    ];

    /* 各 policy 適合的出生點 */
    LS.POLICY_HOME = {
        gunner: 'B402', hoarder: 'B303', gambler: 'B307', medic: '103',
        ranger: 'B603', drunkard: 'B402', warden: '103',
        hydro: '103', grain: 'B303', mule: '103', marshal: 'B307',
        brute: 'B402', brute_b: 'B307', rookie: 'B603',
    };

    /* ── 職業（2026-12-16 晚：駭客三技能照範本遊戲內解說重寫）──────
     * 技能機器欄位：kind＝roomBuff/roomHarm（同房 ±1、全場限 3 次、結算
     * 公開）/deadBuff（對暗影玩家 +1）/steal（奪 1 道具）/phantom（偽影）
     * /dog（獵犬）/blockRoom・remoteControl・monitor（駭客）/hypnotize
     * （催眠）/passive（被動，僅文案與引擎常駐效果）。limit＝全場可用次數。 */
    const CAREER = (o) => Object.assign({ skills: [] }, o);
    const RB = (name, desc) => ({ name, desc, kind: 'roomBuff', delta: 1, limit: 3 });
    const RH = (name, desc) => ({ name, desc, kind: 'roomHarm', delta: -1, limit: 3 });
    const ROOM_FX = '對同房玩家使用：被作用者本回合生命 ±1，結算時公開。全場限 3 次。';
    LS.CAREERS = [
        CAREER({ id: 'shadow_envoy', name: '暗影使者', icon: '🌑', color: '#8b5cf6', skills: [
            { name: '暗影共鳴', kind: 'passive', desc: '被動：免疫暗影吸血；每有暗影從你同房的人身上吸走 1 點生命，你回復 1 點生命。' },
            { name: '遁入黑暗', kind: 'phantom', limit: 1, desc: '化為偽影：背包屬性失效、速度＝基因速度 +2、仍要投毒、不受傷、不繳水糧，並從同房每人身上吸 1 點生命。全場限 1 次，第 6 回合不可使用。' },
        ] }),
        CAREER({ id: 'beast_tamer', name: '馴獸師', icon: '🐺', color: '#22c55e', skills: [
            { name: '巡迴獵犬', kind: 'dog', limit: 4, desc: '被動：武力、負重永久 +1。移動結束後可派獵犬去 5 步內有庫存的房間，隨機叼回 1 張道具。全場限 4 次，單回合限 1 次。' },
        ] }),
        CAREER({ id: 'hacker', name: '駭客', icon: '💻', color: '#38bdf8', skills: [
            { name: '功能封鎖', kind: 'blockRoom', desc: '每回合秘密關閉 1 個房間的功能（雷射室、手術室、停機坪、回收站垃圾通道、傳送室、餐廳、控制室、操作室、基因庫）：順位在你之後的玩家進入時無法觸發該房間效果（仍可抽卡）。發動後不可更改或取消。與遠程控制每回合擇一使用。' },
            { name: '遠程控制', kind: 'remoteControl', desc: '第二回合開始：每回合行動結束前，可遠端使用基因庫／控制室／操作室的功能各一次（每種全場限 1 次）。與功能封鎖每回合擇一使用。' },
            { name: '監視系統', kind: 'monitor', desc: '每回合在你的起始位置放置監視：結算後得知該房間經過的玩家來往與房內發生的一切事件（不含抽卡訊息），效果維持一回合。' },
        ] }),
        CAREER({ id: 'bartender', name: '調酒師', icon: '🍸', color: '#f43f5e', skills: [
            { name: '調製美酒', kind: 'roomBuff', delta: 1, limit: 3, brew: true, desc: '將酒調製成美酒。' + ROOM_FX },
            { name: '品酒', kind: 'roomHarm', delta: -1, limit: 3, desc: ROOM_FX },
        ] }),
        CAREER({ id: 'mortician', name: '入殮師', icon: '⚰️', color: '#d4af37', skills: [
            { name: '復活', kind: 'deadBuff', delta: 1, limit: 3, desc: '對死亡（暗影）玩家使用：其暗影生命 +1。全場限 3 次，結算時公開。' },
            { name: '入殮', kind: 'deadBuff', delta: 1, limit: 3, desc: '對死亡（暗影）玩家使用：其暗影生命 +1。全場限 3 次，結算時公開。' },
        ] }),
        CAREER({ id: 'detective', name: '私家偵探', icon: '🕵️', color: '#f59e0b', skills: [
            RH('調查', ROOM_FX), RH('跟蹤', ROOM_FX),
        ] }),
        CAREER({ id: 'influencer', name: '意見領袖', icon: '📣', color: '#ec4899', skills: [
            RB('演講', ROOM_FX), RH('煽動', ROOM_FX),
        ] }),
        CAREER({ id: 'mercenary', name: '雇傭兵', icon: '⚔️', color: '#ef4444', skills: [
            { name: '武器精通', kind: 'passive', desc: '被動：持有軍用刺刀時，刺刀具有槍的特性（持槍者不被吸血）。' },
            RB('護衛', ROOM_FX), RH('暗殺', ROOM_FX),
        ] }),
        CAREER({ id: 'truck_driver', name: '貨車司機', icon: '🚚', color: '#3b82f6', skills: [
            { name: '橫衝直撞', kind: 'passive', desc: '被動：判定第一層時，你移動後所在房間的其他存活玩家受 1 點衝撞傷害。貨車司機無法使用繩索。' },
            RB('運輸', ROOM_FX), RH('搬運', ROOM_FX),
        ] }),
        CAREER({ id: 'chemist', name: '化學家', icon: '⚗️', color: '#a855f7', skills: [
            RB('製藥', ROOM_FX), RH('製毒', ROOM_FX),
        ] }),
        CAREER({ id: 'hypnotist', name: '催眠師', icon: '🌀', color: '#d946ef', skills: [
            { name: '催眠', kind: 'hypnotize', limit: 4, desc: '指定自己或順位在你之後的存活玩家，走到你指定的房間（5 步內）。被催眠者在第一層回復 1 點生命、不繳水糧、本回合不能使用道具（第 6 回合金條換算仍可）。全場限 4 次，每人限被催眠 1 次。' },
        ] }),
        CAREER({ id: 'virus_carrier', name: '病毒攜帶者', icon: '🦠', color: '#84cc16', skills: [
            RH('感染', ROOM_FX), RH('傳播', ROOM_FX),
        ] }),
        CAREER({ id: 'vampire', name: '吸血鬼', icon: '🦇', color: '#b91c1c', skills: [
            { name: '詛咒', kind: 'passive', desc: '被動：你使用技能的該回合，自己不能使用道具（金條換生命除外）。' },
            { name: '夜行', kind: 'phantom', limit: 3, desc: '化為偽影：背包屬性失效、速度＝基因速度 +2、仍要投毒、不受傷、不繳水糧，並從同房每人身上吸 1 點生命。' },
            { name: '吸血', kind: 'roomHarm', delta: -1, limit: 3, selfCurse: true, desc: ROOM_FX },
            { name: '血之契約', kind: 'roomHarm', delta: -1, limit: 3, selfCurse: true, desc: ROOM_FX },
        ] }),
        CAREER({ id: 'monk', name: '修士', icon: '🙏', color: '#eab308', skills: [
            { name: '戒律', kind: 'passive', desc: '被動：不能使用與持有酒；金鐘罩可抵擋火箭筒的轟炸傷害。' },
            RB('祈禱', ROOM_FX), RB('懺悔', ROOM_FX),
        ] }),
        CAREER({ id: 'warlock', name: '咒術師', icon: '🔯', color: '#7c3aed', skills: [
            { name: '詛咒', kind: 'roomHarm', delta: -1, limit: 3, curses: true, desc: ROOM_FX },
            { name: '加倍奉還', kind: 'passive', desc: '被動：被你詛咒的玩家在本回合受傷時，你回復 1 點生命。' },
        ] }),
        CAREER({ id: 'poisoner', name: '毒師', icon: '☣️', color: '#16a34a', skills: [
            RH('下毒', ROOM_FX), RB('解毒', ROOM_FX),
            { name: '生化攻擊', kind: 'passive', desc: '被動：結算第四層時，對與你同房的其他存活玩家發動生化攻擊。' },
        ] }),
        CAREER({ id: 'gene_freak', name: '基因怪人', icon: '🧬', color: '#14b8a6', skills: [
            RH('基因改造', ROOM_FX), RH('基因竊取', ROOM_FX),
        ] }),
        CAREER({ id: 'lucky', name: '幸運兒', icon: '🍀', color: '#4ade80', skills: [
            RB('幸運', ROOM_FX), RH('厄運', ROOM_FX),
        ] }),
        CAREER({ id: 'cheerleader', name: '啦啦隊員', icon: '🎉', color: '#fbbf24', skills: [
            RB('應援', ROOM_FX), RB('加油', ROOM_FX),
        ] }),
        CAREER({ id: 'phantom_thief', name: '怪盜', icon: '🎩', color: '#60a5fa', skills: [
            { name: '偷竊', kind: 'steal', limit: 3, desc: '對同房玩家使用：奪取其 1 張道具。全場限 3 次，結算時公開。' },
            { name: '偽裝', kind: 'steal', limit: 3, desc: '對同房玩家使用：奪取其 1 張道具。全場限 3 次，結算時公開。' },
        ] }),
        CAREER({ id: 'succubus', name: '魅魔', icon: '💋', color: '#f472b6', skills: [
            RH('魅惑', ROOM_FX), RH('吸血', ROOM_FX),
        ] }),
    ];
    LS.CAREER_MAP = new Map(LS.CAREERS.map((c) => [c.id, c]));

    /* ── 勝利條件 ────────────────────────────────────────────────── */
    LS.END_REASONS = {
        last_survivor: '僅剩一名存活玩家，直接獲勝',
        all_shadow: '全員化為暗影，以各自生前一回合的生命值排名',
        six_rounds: '六回合結束',
    };
})(typeof window !== 'undefined' ? window : globalThis);
