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

    /* ── 道具（第四段改版：照 LBR 範本 SPEC-FULL 第 5-1 節）────────────
     * category: consumable(消耗品) / equipment(裝備) / other(其他)
     * usableInResolution: 是否能在判定後的「道具階段」主動使用
     * limitOne: 全身最多持有 1 張（刀／軍用刺刀／防毒面具） */
    LS.ITEMS = {
        water: { id: 'water', name: '水', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: false },
        food: { id: 'food', name: '糧食', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: false },
        survival_kit: { id: 'survival_kit', name: '生存補給', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        pill: { id: 'pill', name: '藥片', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        adrenaline: { id: 'adrenaline', name: '腎上腺素', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        wine: { id: 'wine', name: '酒', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        fine_wine: { id: 'fine_wine', name: '美酒', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        gold_bar: { id: 'gold_bar', name: '金條', category: 'consumable', attackBonus: 0, isFirearm: false, usableInResolution: true },
        knife: { id: 'knife', name: '刀', category: 'equipment', attackBonus: 1, isFirearm: false, usableInResolution: false, limitOne: true },
        pistol: { id: 'pistol', name: '手槍', category: 'equipment', attackBonus: 3, isFirearm: true, usableInResolution: false, combatWeapon: true },
        shotgun: { id: 'shotgun', name: '霰彈槍', category: 'equipment', attackBonus: 2, isFirearm: true, usableInResolution: false, combatWeapon: true },
        bayonet: { id: 'bayonet', name: '軍用刺刀', category: 'equipment', attackBonus: 4, isFirearm: false, usableInResolution: false, limitOne: true },
        rope: { id: 'rope', name: '繩索', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false, combatWeapon: true },
        gas_mask: { id: 'gas_mask', name: '防毒面具', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false, limitOne: true },
        rocket_launcher: { id: 'rocket_launcher', name: '火箭筒', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false },
        dimension_pocket: { id: 'dimension_pocket', name: '次元口袋', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: false },
        recycler: { id: 'recycler', name: '循環回收裝置', category: 'equipment', attackBonus: 0, isFirearm: false, usableInResolution: true },
        junk: { id: 'junk', name: '垃圾', category: 'other', attackBonus: 0, isFirearm: false, usableInResolution: false },
    };

    LS.ITEM_HELP = {
        water: '結算時使用，抵銷因脫水消耗的 1 點生命。無法代替糧食。（水塔 10、大倉庫 5）',
        food: '結算時使用，抵銷因飢餓消耗的 1 點生命。無法代替水。（餐廳 5、大倉庫 5）',
        survival_kit: '結算時使用：獲得 1 份水和 1 份糧食。（空投 2）',
        pill: '結算時使用，恢復 2 點生命（生命最多 10，超過的部分不算）。（藥房 3、大倉庫 2、空投 1）',
        adrenaline: '結算時使用，下一輪速度變成 10，每層生命最低保留 1（不會死）。（藥房 1、大倉庫 1、空投 1）',
        wine: '結算時使用，擲骰決定效果（1：扣 1 點生命；2：恢復 1 點生命；3：恢復 2 點生命；4：恢復 3 點生命；5：獲得 1 張道具；6：獲得 2 張道具）。調酒師可以將酒調製成美酒，也可以對其他玩家使用。修士無法使用與持有酒。（酒窖 10、大倉庫 5）',
        fine_wine: '結算時使用：隨機獲得 1 張道具。不會中生化毒。（調酒師調製）',
        gold_bar: '結算時使用：可換成生命（每 2 條 1 點）。（銀行 10、大倉庫 5）',
        knife: '每張刀：武力 +1。限制：只能帶 1 張。（軍械庫 4）',
        bayonet: '每張軍用刺刀：武力 +4。限制：只能帶 1 張。（軍械庫 3）',
        pistol: '武力 +3。自由階段使用：與同房玩家戰鬥，雙方比較武力，較高者可以奪取較低者 1 張道具。不適用於暗影或偽影狀態的玩家。戰鬥結果將在結算時公布。（軍械庫 2）',
        shotgun: '武力 +2。自由階段使用：與同房玩家戰鬥，雙方比較武力，較高者可以奪取較低者 1 張道具；若武力比對方高 2 點以上，可以奪取 2 張道具。被槍殺的玩家（生命低於 1）不能被奪取道具。不適用於暗影或偽影狀態的玩家。戰鬥結果將在結算時公布。（軍械庫 1）',
        rope: '武力 +0。自由階段使用：與同房玩家戰鬥，奪取規則同霰彈槍；另外持有繩索可以走需要攀爬的垂直通道。（大倉庫 1）',
        gas_mask: '裝備時免疫毒氣傷害。提示：每人最多持有 1 張。（大倉庫 2）',
        rocket_launcher: '自由階段使用：對其他房間發動轟炸。結算時，目標房間所有玩家承受 3 點傷害。轟炸結果將在結算時公布。（大倉庫 1）',
        dimension_pocket: '持有上限 +2（每個次元口袋）。（大倉庫 1）',
        recycler: '結算時使用：本輪被丟棄的道具重新回到房間庫存。（大倉庫 1）',
        junk: '無用。（垃圾場 20）',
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

    /* 第四段改版：功能房編號↔功能照 SPEC-FULL 第 6 節重對。
     * 線上版效果改「進入時觸發」（engine.applyRoomEntry）：
     * giveItem＝定量給 1／givePool＝池中隨機 1／randomLoot＝隨機道具
     * （generic＝通用池、airdrop＝空投池；同一輪全場只有一個隨機房給）。 */
    LS.ROOMS = [
        /* 2F */
        R({ id: '201', name: '基因庫', floors: ['2F'], special: 'gene_bank', helipad: true, spawn: true }),
        R({ id: '202', name: '停機坪', floors: ['2F'], special: 'helipad', gasImmune: true, resourcePool: [], drawLimit: 'all', randomLoot: 'airdrop', spawn: true }),
        /* 1F */
        R({ id: '101', name: '水塔', floors: ['1F'], helipad: true, resourcePool: [{ itemId: 'water', quantity: 10 }], drawLimit: 4, giveItem: 'water', spawn: true }),
        R({ id: '102', name: '激光室', floors: ['1F'], laser: true, spawn: true }),
        R({ id: '103', floors: ['1F'], spawn: true }),
        R({ id: '104', floors: ['1F'], spawn: true }),
        /* B1 */
        R({ id: 'B101', name: '控制室', floors: ['B1'], special: 'control_room', helipad: true }),
        R({ id: 'B102', floors: ['B1'] }),
        R({ id: 'B103', floors: ['B1'], helipad: true }),
        R({ id: 'B104', floors: ['B1'] }),
        R({ id: 'B105', name: '回收站', floors: ['B1'], helipad: true, randomLoot: 'generic' }),
        R({ id: 'B106', floors: ['B1'] }),
        R({ id: 'B107', name: '手術室', floors: ['B1'], special: 'operating_room' }),
        /* B2 */
        R({ id: 'B201', floors: ['B2'] }),
        R({ id: 'B202', name: '基因庫', floors: ['B2'], special: 'gene_bank' }),
        R({ id: 'B203', floors: ['B2'] }),
        R({ id: 'B204', name: '軍械庫', floors: ['B2'], resourcePool: [{ itemId: 'knife', quantity: 4 }, { itemId: 'bayonet', quantity: 3 }, { itemId: 'pistol', quantity: 2 }, { itemId: 'shotgun', quantity: 1 }], drawLimit: 2, givePool: true }),
        R({ id: 'B205', floors: ['B2'] }),
        R({ id: 'B206', name: '毒氣室', floors: ['B2'], laser: true }),
        /* B3 */
        R({ id: 'B301', name: '藥房', floors: ['B3'], resourcePool: [{ itemId: 'pill', quantity: 3 }, { itemId: 'adrenaline', quantity: 1 }], drawLimit: 2, giveItem: 'pill' }),
        R({ id: 'B302', floors: ['B3'] }),
        R({ id: 'B303', floors: ['B3'] }),
        R({ id: 'B304', name: '酒窖', floors: ['B3'], resourcePool: [{ itemId: 'wine', quantity: 10 }], drawLimit: 2, giveItem: 'wine' }),
        R({ id: 'B305', floors: ['B3'] }),
        R({ id: 'B306', floors: ['B3'] }),
        R({ id: 'B307', floors: ['B3'] }),
        R({ id: 'B308', floors: ['B3'] }),
        /* B4 */
        R({ id: 'B401', floors: ['B4'] }),
        R({ id: 'B402', floors: ['B4'] }),
        R({ id: 'B403', name: '銀行', floors: ['B4'], resourcePool: [{ itemId: 'gold_bar', quantity: 10 }], drawLimit: 2, giveItem: 'gold_bar' }),
        R({ id: 'B404', floors: ['B4'] }),
        R({ id: 'B405', floors: ['B4'] }),
        /* B5 */
        R({ id: 'B501', name: '大倉庫', floors: ['B4', 'B5'], resourcePool: [{ itemId: 'water', quantity: 5 }, { itemId: 'food', quantity: 5 }, { itemId: 'pill', quantity: 2 }, { itemId: 'adrenaline', quantity: 1 }, { itemId: 'wine', quantity: 5 }, { itemId: 'gold_bar', quantity: 5 }, { itemId: 'rope', quantity: 1 }, { itemId: 'gas_mask', quantity: 2 }, { itemId: 'rocket_launcher', quantity: 1 }, { itemId: 'dimension_pocket', quantity: 1 }, { itemId: 'recycler', quantity: 1 }], drawLimit: 3, randomLoot: 'generic' }),
        R({ id: 'B502', floors: ['B5'] }),
        R({ id: 'B503', name: '垃圾場', floors: ['B5'], resourcePool: [{ itemId: 'junk', quantity: 20 }], drawLimit: 5, randomLoot: 'generic' }),
        R({ id: 'B504', floors: ['B5'] }),
        R({ id: 'B505', name: '餐廳', floors: ['B5'], resourcePool: [{ itemId: 'food', quantity: 5 }], drawLimit: 4, giveItem: 'food' }),
        /* B6 */
        R({ id: 'B601', name: '電梯', floors: ['B6'], randomLoot: 'generic' }),
        R({ id: 'B602', floors: ['B6'] }),
        R({ id: 'B603', floors: ['B6'] }),
        R({ id: 'B604', floors: ['B6'] }),
        /* B7 */
        R({ id: 'B701', name: '停機坪', floors: ['B7'], randomLoot: 'airdrop', resourcePool: [], drawLimit: 3 }),
    ];

    LS.ROOM_MAP = new Map(LS.ROOMS.map((r) => [r.id, r]));
    LS.ROOM_HELP = {
        '201': '進入時觸發：查看所有玩家的基因面板。',
        '202': '每輪第一次進入得 1 張隨機道具（本輪已有人領過就沒有庫存）。停留後，下回合移動的第一步可直接飛到 H 標記的房間。戶外，不受毒氣影響。',
        '101': '進入時觸發：得 1 份水。（水 ×10）',
        '102': '經過或停留受 1 點傷害。',
        B101: '進入時觸發：查看所有玩家的生命與位置，以及本輪毒氣樓層。',
        B105: '進入時觸發：得 1 張隨機道具（與其他隨機道具房全輪互斥）。經過這裡可以一步移動到垃圾場。',
        B107: '進入時觸發：本輪可以為 1 位同房玩家手術，結算時回復 2 點生命。',
        B202: '進入時觸發：查看所有玩家的基因面板。',
        B204: '進入時觸發：隨機得 1 件武器（刀／軍用刺刀／手槍／霰彈槍）。',
        B206: '進入時受 1 點傷害。',
        B301: '進入時觸發：得 1 片藥片。（藥片 ×3、腎上腺素 ×1）',
        B304: '進入時觸發：得 1 瓶酒。（酒 ×10）',
        B403: '進入時觸發：得 1 條金條。（金條 ×10）',
        B501: '進入時觸發：得 1 張隨機道具（與其他隨機道具房全輪互斥）。橫跨 B4 與 B5，兩層都下毒才會有毒氣；與 B401 之間不相通。',
        B503: '進入時觸發：得 1 張隨機道具（與其他隨機道具房全輪互斥）。（垃圾 ×20）',
        B505: '進入時觸發：得 1 份糧食。（糧食 ×5）',
        B601: '進入時觸發：得 1 張隨機道具（與其他隨機道具房全輪互斥）。',
        B701: '每輪第一次進入得 1 張隨機道具（本輪已有人領過就沒有庫存）。',
    };

    /* ── 房間標籤（地圖上直接顯示）────────────────────────────────── */
    LS.ROOM_TAGS = {
        '201': '看基因面板', '202': '隨機道具、飛行移動', '101': '水', B101: '看全員生命/位置',
        B105: '隨機道具', B107: '手術回 2', B202: '看基因面板',
        B204: '武器', B206: '受 1 傷', B301: '藥片', B304: '酒',
        B403: '金條', B501: '隨機道具', B503: '隨機道具', B505: '糧食', B601: '隨機道具',
        B701: '隨機道具',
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

    /* 每回合在毒氣房間停留所受的傷害（範本：每人 1 點） */
    LS.GAS_DAMAGE_BY_ROUND = [1, 1, 1, 1, 1, 1];

    /* 隨機道具房的抽取池（範本第 5-2 節） */
    LS.RANDOM_LOOT_GENERIC = ['water', 'food', 'pill', 'adrenaline', 'wine', 'gold_bar', 'rope', 'gas_mask', 'rocket_launcher', 'dimension_pocket', 'recycler', 'knife', 'bayonet', 'pistol', 'shotgun', 'junk'];
    LS.RANDOM_LOOT_AIRDROP = ['pill', 'adrenaline', 'survival_kit'];

    /* ── 特殊房間效果 ────────────────────────────────────────────── */
    LS.SPECIAL_INFO = {
        gene_bank: { name: '基因庫', desc: '進入時查看所有玩家目前的基因面板。' },
        helipad: { name: '停機坪', desc: '每輪第一次進入得 1 張隨機道具。停留後，下回合移動的第一步可直接飛到 H 標記的房間。戶外，不受毒氣影響。' },
        control_room: { name: '控制室', desc: '進入時查看所有玩家的生命與位置，以及本輪毒氣樓層。' },
        operating_room: { name: '手術室', desc: '進入時獲得本輪手術資格：結算時可為 1 位同房玩家手術，回復 2 點生命。' },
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
    /* 出生點：範本實測 6 個地上房（101/102/103/104/201/202） */
    LS.SPAWN_POINTS = [
        { id: '101', near: '水塔（出生即在此）', tip: '水源在腳下，先拿水再往下探。' },
        { id: '102', near: '激光室（出生即在此）', tip: '出生即受激光 1 傷，開局先往旁邊移動。' },
        { id: '103', near: '1F 空房', tip: '1F 中樞，往上下都方便。' },
        { id: '104', near: '1F 空房', tip: '往下走可達 B1 控制室、回收站一帶。' },
        { id: '201', near: '基因庫（出生即在此）', tip: '先看全員基因面板，再規劃路線。' },
        { id: '202', near: '停機坪（出生即在此）', tip: '隨機道具與飛行移動的起點，戶外不受毒氣影響。' },
    ];

    /* 各 policy 適合的出生點 */
    LS.POLICY_HOME = {
        gunner: '104', hoarder: '103', gambler: '103', medic: '101',
        ranger: '202', drunkard: '104', warden: '103',
        hydro: '101', grain: '103', mule: '101', marshal: '103',
        brute: '104', brute_b: '104', rookie: '202',
    };

    /* ── 職業（第四段改版：技能文案與機制照 SPEC-FULL 第 5-2 節）──────
     * 技能機器欄位：kind＝roomBuff/roomHarm（同房 ±1、全場限 3 次、結算
     * 公開）/deadBuff（對暗影玩家 +1）/steal（奪 1 道具）/phantom（偽影）
     * /dog（獵犬）/block・copy（駭客）/hypnotize（催眠）/curse（吸血鬼
     * 詛咒）/passive（被動，僅文案與引擎常駐效果）。limit＝全場可用次數。 */
    const CAREER = (o) => Object.assign({ skills: [] }, o);
    const RB = (name, desc) => ({ name, desc, kind: 'roomBuff', delta: 1, limit: 3 });
    const RH = (name, desc) => ({ name, desc, kind: 'roomHarm', delta: -1, limit: 3 });
    const ROOM_FX = '對同房玩家使用：被作用者本輪生命 ±1，結算時公開。全場限 3 次。';
    LS.CAREERS = [
        CAREER({ id: 'shadow_envoy', name: '暗影使者', icon: '🌑', color: '#8b5cf6', skills: [
            { name: '暗影共鳴', kind: 'passive', desc: '被動：免疫暗影吸血；每有暗影從你同房的人身上吸走 1 點生命，你回復 1 點生命。' },
            { name: '遁入黑暗', kind: 'phantom', limit: 1, desc: '化為偽影：背包屬性失效、速度＝基因速度 +2、仍要投毒、不受傷、不繳水糧，並從同房每人身上吸 1 點生命。全場限 1 次，第 6 輪不可使用。' },
        ] }),
        CAREER({ id: 'beast_tamer', name: '馴獸師', icon: '🐺', color: '#22c55e', skills: [
            { name: '巡迴獵犬', kind: 'dog', limit: 4, desc: '被動：武力、負重永久 +1。移動結束後可派獵犬去 5 步內有庫存的房間，隨機叼回 1 張道具。全場限 4 次，單輪限 1 次。' },
        ] }),
        CAREER({ id: 'hacker', name: '駭客', icon: '💻', color: '#38bdf8', skills: [
            { name: '功能封鎖', kind: 'block', desc: '封鎖 1 位玩家本輪的技能，使其本輪技能不生效。在 B202 基因庫時可查看全員基因面板。使用技能消耗 1 點生命；封鎖與複製每輪擇一使用。' },
            { name: '駭客複製', kind: 'copy', desc: '複製 1 位玩家本輪使用的技能，改由你來執行（可複製被封鎖者的技能）。使用技能消耗 1 點生命；封鎖與複製每輪擇一使用。' },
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
            RB('護衛', ROOM_FX), RH('暗殺', ROOM_FX),
        ] }),
        CAREER({ id: 'truck_driver', name: '貨車司機', icon: '🚚', color: '#3b82f6', skills: [
            RB('運輸', ROOM_FX), RH('搬運', ROOM_FX),
        ] }),
        CAREER({ id: 'chemist', name: '化學家', icon: '⚗️', color: '#a855f7', skills: [
            RB('製藥', ROOM_FX), RH('製毒', ROOM_FX),
        ] }),
        CAREER({ id: 'hypnotist', name: '催眠師', icon: '🌀', color: '#d946ef', skills: [
            { name: '催眠', kind: 'hypnotize', limit: 4, desc: '指定自己或順位在你之後的存活玩家，走到你指定的房間（5 步內）。被催眠者在第一層回復 1 點生命、不繳水糧、本輪不能使用道具（第 6 輪金條換算仍可）。全場限 4 次，每人限被催眠 1 次。' },
        ] }),
        CAREER({ id: 'virus_carrier', name: '病毒攜帶者', icon: '🦠', color: '#84cc16', skills: [
            RH('感染', ROOM_FX), RH('傳播', ROOM_FX),
        ] }),
        CAREER({ id: 'vampire', name: '吸血鬼', icon: '🦇', color: '#b91c1c', skills: [
            { name: '詛咒', kind: 'passive', desc: '被動：你使用技能的該輪，自己不能使用道具（金條換生命除外）。' },
            { name: '夜行', kind: 'phantom', limit: 3, desc: '化為偽影：背包屬性失效、速度＝基因速度 +2、仍要投毒、不受傷、不繳水糧，並從同房每人身上吸 1 點生命。' },
            { name: '吸血', kind: 'roomHarm', delta: -1, limit: 3, selfCurse: true, desc: ROOM_FX },
            { name: '血之契約', kind: 'roomHarm', delta: -1, limit: 3, selfCurse: true, desc: ROOM_FX },
        ] }),
        CAREER({ id: 'monk', name: '修士', icon: '🙏', color: '#eab308', skills: [
            { name: '戒律', kind: 'passive', desc: '被動：不能使用與持有酒。' },
            RB('祈禱', ROOM_FX), RB('懺悔', ROOM_FX),
        ] }),
        CAREER({ id: 'warlock', name: '咒術師', icon: '🔯', color: '#7c3aed', skills: [
            { name: '詛咒', kind: 'roomHarm', delta: -1, limit: 3, curses: true, desc: ROOM_FX },
            { name: '加倍奉還', kind: 'passive', desc: '被動：被你詛咒的玩家在本輪受傷時，你回復 1 點生命。' },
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
        all_shadow: '全員化為暗影，以各自生前一輪的生命值排名',
        six_rounds: '六回合結束',
    };
})(typeof window !== 'undefined' ? window : globalThis);
