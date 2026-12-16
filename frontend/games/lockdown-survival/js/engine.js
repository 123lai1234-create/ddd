/* =====================================================================
 * 禁閉逃殺 Lockdown Survival — 遊戲引擎
 * 純邏輯，無 DOM、無網路。可在 Node 直接 require 做 headless 測試。
 * ===================================================================== */
(function (global) {
    'use strict';

    const LS = (global.LS = global.LS || {});
    const D = LS;
    const ITEMS = D.ITEMS;
    const ROOM_MAP = D.ROOM_MAP;

    /* ── 小工具 ──────────────────────────────────────────────────── */
    function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0; a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

    function itemCount(player, itemId) {
        let n = 0;
        for (const it of player.items) if (it.itemId === itemId) n += it.quantity;
        return n;
    }
    function totalItems(player) {
        let n = 0;
        for (const it of player.items) n += it.quantity;
        return n;
    }
    function hasItem(player, itemId) { return itemCount(player, itemId) > 0; }
    function addItem(player, itemId, qty = 1) {
        if (qty <= 0) return;
        const found = player.items.find((i) => i.itemId === itemId);
        if (found) found.quantity += qty;
        else player.items.push({ itemId, quantity: qty });
    }
    function removeItem(player, itemId, qty = 1) {
        let left = qty;
        for (let i = player.items.length - 1; i >= 0 && left > 0; i--) {
            const it = player.items[i];
            if (it.itemId !== itemId) continue;
            const take = Math.min(it.quantity, left);
            it.quantity -= take; left -= take;
            if (it.quantity <= 0) player.items.splice(i, 1);
        }
        return qty - left;
    }
    function capacityOf(player) {
        if (player.cheat) return Infinity;   /* 作弊測試模式：背包不受負重限制 */
        /* 範本：次元口袋每個讓持有上限 +2 */
        return Math.max(0, player.genes.weight) + 2 * itemCount(player, 'dimension_pocket');
    }
    function itemName(id) { return (ITEMS[id] && ITEMS[id].name) || id; }
    function fmtItems(list) {
        if (!list || !list.length) return '無';
        const map = new Map();
        for (const it of list) map.set(it.itemId, (map.get(it.itemId) || 0) + it.quantity);
        return [...map].map(([id, q]) => (q > 1 ? `${itemName(id)}×${q}` : itemName(id))).join('、');
    }
    function isEmptyRoom(room) {
        return !room.special && !room.resourcePool && !room.laser;
    }
    function roomLabel(id) {
        const r = ROOM_MAP.get(id);
        return r && r.name !== '(空房)' ? `${id} ${r.name}` : id;
    }

    /* ── 建立遊戲 ────────────────────────────────────────────────── */
    function createGame(opts) {
        const o = opts || {};
        const seed = o.seed != null ? o.seed : (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
        const rng = mulberry32(seed);
        const difficulty = o.difficulty || 'normal';
        const botCount = clamp(o.botCount == null ? 5 : o.botCount, 0, 11);   /* 上限 11：支援線上 12 人房（第二段改版）；單機 UI 仍只送 ≤7 */

        const state = {
            seed, rng, difficulty,
            round: 0,
            phase: 'setup',
            players: [],
            rooms: {},
            airdrop: [],
            usedPile: [],
            discardPile: [],
            gassedFloors: [],
            detoxedRooms: [],
            order: [],
            log: [],
            steps: [],
            result: null,
            pending: null,
            /* 第四段：本輪丟棄（回收裝置用）、隨機道具房互斥標記、咒術記錄 */
            roundDiscards: [],
            randomLootRound: 0,
            warlockCurses: [],
        };

        for (const r of D.ROOMS) {
            state.rooms[r.id] = {
                id: r.id,
                pool: (r.resourcePool || []).map((p) => ({ itemId: p.itemId, quantity: p.quantity })),
            };
        }

        /* 玩家 */
        const human = makePlayer({
            id: 'p1', name: (o.playerName || '不說').slice(0, 10),
            isBot: false, policy: null,
            genes: Object.assign({}, D.DEFAULT_GENES),
        });
        state.players.push(human);

        const pool = D.BOT_POLICIES.slice();
        const policyOrder = pickBotPolicies(pool, botCount, difficulty, state.rng);
        for (let i = 0; i < botCount; i++) {
            const pol = policyOrder[i];
            const p = makePlayer({
                id: 'b' + (i + 1),
                name: pol.label + '·' + String.fromCharCode(65 + i),
                isBot: true,
                policy: pol.id,
                genes: startingGenes(pol.id),
            });
            state.players.push(p);
        }

        state.human = human;
        return state;
    }

    function makePlayer(o) {
        return {
            id: o.id, name: o.name, isBot: !!o.isBot, policy: o.policy || null,
            genes: o.genes,
            hp: D.MAX_HP, maxHp: D.MAX_HP,
            isShadow: false, shadowHp: 0,
            items: [],
            roomId: null, path: [],
            orderCard: 0,
            adrenaline: { active: false, round: 0 },
            helicopter: false,
            alive: true,
            action: null,
            pendingDraw: null,
            pendingSpecial: null,
            controlChoice: null,
            geneRealloc: null,
            /* 第四段：職業技能狀態 */
            career: o.career || null,
            skillUsed: {},          /* { 技能名: 已用次數 }（全場累計） */
            phantom: false,         /* 本輪偽影中 */
            canSurgery: false,      /* 本輪進過手術室 */
            hypnotized: false,      /* 本輪被催眠 */
            hypnotizedEver: false,  /* 全場被催眠過 */
            cursedNoItems: false,   /* 本輪不能用道具（吸血鬼詛咒） */
            skillBlocked: false,    /* 本輪技能被駭客封鎖 */
            skillUsedThisRound: false, /* 本輪已用過技能（每輪至多 1 次） */
            stats: newStats(),
        };
    }

    function newStats() {
        return {
            damageTotal: 0, damageCombat: 0, damageGas: 0, damageSupply: 0, damageOther: 0,
            damageFromHunger: 0, damageFromThirst: 0,
            fights: 0, wins: 0, losses: 0, maxSingleHit: 0, timesHit: 0,
            deaths: 0, revives: 0,
            pillsUsed: 0, adrenalsUsed: 0, saves: 0, healedTotal: 0,
            wineCount: 0, wineRolls: [], wineWins: 0, shadowDrain: 0,
            goldGot: 0, goldHeld: 0, goldSpent: 0,
            itemsGiven: 0, freeGot: 0,
            junkTaken: 0, junkMax: 0, treasureFromDump: 0,
            detoxed: 0, gasVoteHits: 0,
            rocketShots: 0, rocketHitPlayers: 0, rocketHitCount: 0, rocketHitRounds: 0,
            steps: 0, maxSteps: 0, teleports: 0, climbs: 0, flights: 0,
            metCount: {}, opponents: {}, metSameRound: 0, sameRoomRounds: 0,
            supplyGave: 0, lowHp: false, lowHpThenHigh: 0, aliveRounds: 0, moneySpent: 0,
            lastSupplyDamage: 0, lastSupplyExempt: false, resupplyRuns: 0, exemptRuns: 0,
        };
    }

    /* 難度 → 機器人政策配對 */
    function pickBotPolicies(pool, n, difficulty, rng) {
        const out = [];
        if (difficulty === 'easy') {
            for (let i = 0; i < n; i++) out.push({ id: 'rookie', label: '初心者', hint: '' });
            return out;
        }
        /* normal：各自拿手開局，兩兩組隊
           boss：各自拿手開局，而且全體聯手對付真人玩家（行為更兇，見 bots.js） */
        const ids = pool.map((p) => p.id);
        for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [ids[i], ids[j]] = [ids[j], ids[i]];
        }
        for (let i = 0; i < n; i++) out.push(pool.find((p) => p.id === ids[i % ids.length]));
        return out;
    }
    /* 產生機器人基因 */
    function startingGenes(policy) {
        const base = { might: 4, weight: 3, speed: 3 };
        switch (policy) {
            case 'gunner': return { might: 5, weight: 3, speed: 3 };
            case 'brute': case 'brute_b': case 'marshal': return { might: 6, weight: 2, speed: 3 };
            case 'hoarder': case 'gambler': return { might: 3, weight: 5, speed: 3 };
            case 'medic': case 'warden': return { might: 3, weight: 4, speed: 4 };
            case 'ranger': case 'drunkard': return { might: 4, weight: 3, speed: 4 };
            case 'hydro': case 'grain': case 'mule': return { might: 3, weight: 5, speed: 3 };
            default: return base;
        }
    }

    /* ── 回合流程 ────────────────────────────────────────────────── */
    function startRound(state) {
        state.round += 1;
        state.phase = 'action';
        state.steps = [];
        state.pending = null;

        /* 空投：每回合一張道具卡累積到停機坪 */
        const poolIds = Object.keys(ITEMS).filter((id) => id !== 'junk' && id !== 'gold_bar');
        const drop = poolIds[Math.floor(state.rng() * poolIds.length)];
        state.airdrop.push({ itemId: drop, quantity: 1 });

        /* 行動順序卡 */
        const ids = state.players.map((p) => p.id);
        for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(state.rng() * (i + 1));
            [ids[i], ids[j]] = [ids[j], ids[i]];
        }
        state.order = ids.slice();
        state.players.forEach((p) => { p.orderCard = state.order.indexOf(p.id) + 1; });

        state.roundDiscards = [];
        state.warlockCurses = [];
        state.players.forEach((p) => {
            p.action = null;
            p.pendingDraw = null;
            p.pendingSpecial = null;
            p.controlChoice = null;
            p.geneRealloc = null;
            p.path = [];
            /* 腎上腺素：道具階段使用後，下一輪整輪生效（速度 10、保底 1） */
            p.adrenaline.active = p.adrenaline.round === state.round;
            p.phantom = false;
            p.canSurgery = false;
            p.hypnotized = false;
            p.cursedNoItems = false;
            p.skillBlocked = false;
            p.skillUsedThisRound = false;
            p.stats.aliveRounds += 1;
        });

        logRound(state, `第 ${state.round} 回合開始`);
    }

    function logRound(state, text) {
        state.log.push({ round: state.round, text, gm: true, kind: 'round' });
    }
    function log(state, text, gm, step) {
        state.log.push({ round: state.round, text, gm: !!gm, step: step || null });
    }

    /* ── 移動 ────────────────────────────────────────────────────── */
    function neighbors(state, player, fromRoomId, opts) {
        const out = new Set();
        const canClimb = player.isShadow || hasItem(player, 'rope');
        for (const e of D.EDGES) {
            if (e.from !== fromRoomId) continue;
            if (e.type === 'climb' && !canClimb) continue;
            out.add(e.to);
        }
        if (!player.isShadow) {
            if (opts && opts.helipad && fromRoomId === '202') {
                for (const r of D.ROOMS) if (r.helipad) out.add(r.id);
            }
        }
        out.delete(fromRoomId);
        return [...out];
    }

    function speedOf(player) {
        if (player.adrenaline.active) return 10;
        /* 偽影：速度＝基因速度 +2 */
        if (player.phantom) return player.genes.speed + 2;
        return player.genes.speed;
    }

    function validatePath(state, player, path) {
        if (!Array.isArray(path) || path.length === 0) return { ok: false, error: '路徑是空的' };
        if (path[0] !== player.roomId) return { ok: false, error: '路徑起點必須是目前所在房間' };
        if (path.length - 1 > speedOf(player)) return { ok: false, error: `超過移動力 ${speedOf(player)}` };
        for (let n = 1; n < path.length; n++) {
            const from = path[n - 1], to = path[n];
            if (!ROOM_MAP.has(to)) return { ok: false, error: `不存在的房間 ${to}` };
            const opts = { helipad: n === 1 && player.helicopter && !player.isShadow };
            if (!neighbors(state, player, from, opts).includes(to)) {
                return { ok: false, error: `${from} 無法前往 ${to}` };
            }
            if (path.slice(0, n).includes(to)) return { ok: false, error: `不可往回走（${to} 已在路徑中）` };
        }
        return { ok: true };
    }

    /* BFS：可達房間（含距離） */
    function reachable(state, player, fromRoomId) {
        const max = speedOf(player);
        const seen = new Map([[fromRoomId, 0]]);
        let frontier = [fromRoomId];
        for (let d = 1; d <= max && frontier.length; d++) {
            const next = [];
            for (const cur of frontier) {
                const opts = { helipad: d === 1 && player.helicopter && !player.isShadow };
                for (const nb of neighbors(state, player, cur, opts)) {
                    if (seen.has(nb)) continue;
                    seen.set(nb, d);
                    next.push(nb);
                }
            }
            frontier = next;
        }
        seen.delete(fromRoomId);
        return seen;
    }

    /* 執行移動 */
    function applyMove(state, player, path) {
        const v = validatePath(state, player, path);
        if (!v.ok) return v;
        const from = player.roomId;
        player.path = path.slice();
        player.roomId = path[path.length - 1];
        player.stats.steps += path.length - 1;
        player.stats.maxSteps = Math.max(player.stats.maxSteps, path.length - 1);

        /* 經過的樓層通道（繩索） */
        for (let i = 1; i < path.length; i++) {
            const edge = D.EDGES.find((e) => e.from === path[i - 1] && e.to === path[i] && e.type === 'climb');
            if (edge) player.stats.climbs += 1;
            if (path[i] === 'B403') player.stats.teleports += 1;
        }
        if (path[1] === 'B403' || path.includes('B403')) { /* 傳送點過 */ }

        /* 激光室：經過或停留受 1 點傷害 */
        for (const roomId of path) {
            const room = ROOM_MAP.get(roomId);
            if (room && room.laser && !player.isShadow) {
                applyDamage(state, player, 1, 'laser', '經過激光室 −1');
                break;
            }
        }
        return { ok: true };
    }

    /* ── 抽取 ────────────────────────────────────────────────────── */
    function drawLimitOf(state, roomId) {
        const room = ROOM_MAP.get(roomId);
        if (!room) return 0;
        if (roomId === '202') return state.airdrop.length;
        if (!state.rooms[roomId].pool.length) return 0;
        if (room.drawLimit === 'all') return state.rooms[roomId].pool.length;
        return Math.min(room.drawLimit, state.rooms[roomId].pool.length);
    }

    /* 抽牌：回傳抽到的 [{itemId,quantity}] */
    function drawCards(state, player, roomId) {
        const room = ROOM_MAP.get(roomId);
        if (!room) return [];
        const drawn = [];

        if (roomId === '202') {
            const n = state.airdrop.length;
            for (let i = 0; i < n; i++) {
                const c = state.airdrop[i];
                drawn.push({ itemId: c.itemId, quantity: 1 });
            }
            return drawn;
        }

        const limit = Math.min(
            room.drawLimit === 'all' ? 999 : room.drawLimit,
            state.rooms[roomId].pool.reduce((s, i) => s + i.quantity, 0)
        );
        const pool = state.rooms[roomId].pool;
        for (let i = 0; i < limit; i++) {
            /* 依剩餘數量隨機挑一張 */
            const total = pool.reduce((s, x) => s + x.quantity, 0);
            if (total <= 0) break;
            let r = Math.floor(state.rng() * total);
            let chosen = null;
            for (const p of pool) {
                if (p.quantity <= 0) continue;
                if (r < p.quantity) { chosen = p; break; }
                r -= p.quantity;
            }
            if (!chosen) break;
            chosen.quantity -= 1;
            drawn.push({ itemId: chosen.itemId, quantity: 1 });
        }
        return drawn;
    }

    /* 保留規則：負重、垃圾場上限、金庫金條不可選、空投最多 1 張 */
    function keepRules(state, player, roomId) {
        const room = ROOM_MAP.get(roomId);
        const rules = { maxNonJunk: null, forceJunk: false, maxTotal: null, noGoldBar: false };
        if (roomId === 'B503') { rules.maxNonJunk = room.maxNonJunkPickup; rules.forceJunk = true; }
        if (roomId === '202') rules.maxTotal = 1;
        return rules;
    }

    /* 執行抽取並回傳可保留的清單 */
    function performDraw(state, player, roomId) {
        const room = ROOM_MAP.get(roomId);
        if (!room || !room.resourcePool) return null;
        const drawn = drawCards(state, player, roomId);
        if (!drawn.length) return null;

        /* 停機坪：攤開整疊空投卡，但被拿走的才從池子扣除
           （不整疊清空，否則同回合後到的人什麼都拿不到） */
        if (roomId === '202') {
            const rules = keepRules(state, player, roomId);
            const options = drawn.map((c, i) => ({
                index: i, itemId: c.itemId, quantity: c.quantity,
                junk: false, forced: false, gold: c.itemId === 'gold_bar',
            }));
            player.pendingDraw = { roomId, drawn, options, rules, airdrop: true };
            return player.pendingDraw;
        }

        const rules = keepRules(state, player, roomId);
        const options = drawn.map((c, i) => ({
            index: i,
            itemId: c.itemId, quantity: c.quantity,
            junk: c.itemId === 'junk',
            forced: rules.forceJunk && c.itemId === 'junk',
            gold: c.itemId === 'gold_bar',
        }));
        player.pendingDraw = { roomId, drawn, options, rules };
        return player.pendingDraw;
    }

    /* 依玩家選擇保留（垃圾強制帶走，其餘丟回）
       keepIndexes: options 陣列的索引清單 */
    function applyKeep(state, player, keepIndexes) {
        const pd = player.pendingDraw;
        if (!pd) return { kept: [], discarded: [] };
        const rules = pd.rules;
        const keepSet = new Set((keepIndexes || []).map(Number));
        const kept = [];
        const discarded = [];

        /* 垃圾強制帶走 */
        let forcedCount = 0;
        for (const o of pd.options) {
            if (o.forced) { forcedCount += o.quantity; kept.push({ itemId: o.itemId, quantity: o.quantity }); }
        }
        let keptCount = forcedCount;
        let nonJunkKept = 0;

        for (const o of pd.options) {
            if (o.forced) continue;
            if (!keepSet.has(o.index)) {
                discarded.push({ itemId: o.itemId, quantity: o.quantity });
                continue;
            }
            if (rules.maxNonJunk != null && nonJunkKept >= rules.maxNonJunk) {
                discarded.push({ itemId: o.itemId, quantity: o.quantity });
                continue;
            }
            if (rules.maxTotal != null && keptCount >= rules.maxTotal) {
                discarded.push({ itemId: o.itemId, quantity: o.quantity });
                continue;
            }
            const cap = capacityOf(player);
            if (keptCount >= cap) {
                discarded.push({ itemId: o.itemId, quantity: o.quantity });
                continue;
            }
            /* 修士戒律：不能持有酒；限 1 道具（刀／刺刀／防毒面具）最多 1 張 */
            if (player.career === 'monk' && (o.itemId === 'wine' || o.itemId === 'fine_wine')) {
                discarded.push({ itemId: o.itemId, quantity: o.quantity });
                continue;
            }
            if (ITEMS[o.itemId] && ITEMS[o.itemId].limitOne
                && itemCount(player, o.itemId) + kept.filter((k) => k.itemId === o.itemId).reduce((s, k) => s + k.quantity, 0) >= 1) {
                discarded.push({ itemId: o.itemId, quantity: o.quantity });
                continue;
            }
            kept.push({ itemId: o.itemId, quantity: o.quantity });
            keptCount += o.quantity;
            if (!o.junk) nonJunkKept += o.quantity;
        }

        for (const k of kept) {
            addItem(player, k.itemId, k.quantity);
            if (k.itemId === 'gold_bar') player.stats.goldGot += k.quantity;
            if (k.itemId === 'junk') {
                player.stats.junkTaken += k.quantity;
                player.stats.junkMax = Math.max(player.stats.junkMax, totalItems(player, 'junk'));
            }
            if (pd.roomId === 'B503' && k.itemId !== 'junk') player.stats.treasureFromDump += 1;
        }
        for (const d of discarded) {
            state.discardPile.push({ itemId: d.itemId, quantity: d.quantity });
            state.roundDiscards.push({ itemId: d.itemId, quantity: d.quantity });
        }

        /* 停機坪：拿走的卡從空投池扣除 */
        if (pd.airdrop) {
            for (const k of kept) {
                for (let i = 0; i < state.airdrop.length; i++) {
                    if (state.airdrop[i].itemId === k.itemId && state.airdrop[i].quantity > 0) {
                        state.airdrop[i].quantity -= 1;
                        if (state.airdrop[i].quantity <= 0) state.airdrop.splice(i, 1);
                        break;
                    }
                }
            }
        }

        player.pendingDraw = null;
        return { kept, discarded };
    }
    function totalItems(player, itemId) { return itemCount(player, itemId); }

    /* ── 傷害 ────────────────────────────────────────────────────── */
    function applyDamage(state, player, amount, source, note) {
        if (player.isShadow || amount <= 0) return 0;
        if (player.phantom) return 0;   /* 偽影：不受傷 */
        let dmg = amount;
        if (player.adrenaline.active && dmg >= player.hp) {
            player.stats.saves += 1;
            dmg = player.hp - 1;
            if (dmg < 0) dmg = 0;
            if (state.currentSaves) state.currentSaves.push(player.id);
        }
        const before = player.hp;
        player.hp = Math.max(0, player.hp - dmg);
        const dealt = before - player.hp;
        player.stats.damageTotal += dealt;
        player.stats.maxSingleHit = Math.max(player.stats.maxSingleHit, dealt);
        if (source === 'combat') player.stats.damageCombat += dealt;
        else if (source === 'gas') player.stats.damageGas += dealt;
        else if (source === 'supply') player.stats.damageSupply += dealt;
        else player.stats.damageOther += dealt;
        if (player.hp <= 5) player.stats.lowHp = true;
        if (player.hp <= 0) becomeShadow(state, player, source);
        return dealt;
    }

    function becomeShadow(state, player, source) {
        if (player.isShadow) return;
        player.isShadow = true;
        player.shadowHp = 0;
        player.alive = true;          /* 暗影仍算在場上，但不再算「存活玩家」 */
        player.stats.deaths += 1;
        player.stats.deathCause = source || 'unknown';
        player.deathRound = state.round;
        player.lastAliveHp = player.hp;
        player.hp = 0;

        /* 身上的道具留在當時房間的資源池 */
        const room = state.rooms[player.roomId] || (player.roomId && state.rooms[player.roomId]);
        if (room && player.items.length) {
            for (const it of player.items) {
                const found = room.pool.find((p) => p.itemId === it.itemId);
                if (found) found.quantity += it.quantity;
                else room.pool.push({ itemId: it.itemId, quantity: it.quantity });
            }
            player.items = [];
        }
        log(state, `💀 ${player.name} 生命值歸 0，化為暗影`, true, 'shadow');
    }

    /* ── 戰鬥核心（第四段改版：照範本改為「奪道具」）──────────────────
     * 同房持戰鬥武器（手槍／霰彈槍／繩索）者互相比較武力：最高者向每位
     * 較弱者奪 1 張道具，武力高 2 點以上奪 2 張。不造成生命傷害；
     * 暗影／偽影不參與、不可被奪；被奪者背包為空則無事。
     * damage 欄位保留全 0（相容舊渲染），stolen 記錄奪取明細。 */
    function stealRandomItem(state, from, to) {
        const pool = [];
        for (const it of from.items) for (let i = 0; i < it.quantity; i++) pool.push(it.itemId);
        if (!pool.length) return null;
        const id = pool[Math.floor(state.rng() * pool.length)];
        removeItem(from, id, 1);
        addItem(to, id, 1);
        return id;
    }

    function combatInRoom(state, roomId, alive, skippedRooms) {
        if (alive.length < 2) return null;
        if (skippedRooms && skippedRooms.includes(roomId)) return null;

        /* 全員比武力（落地戰無道具也會打）；武器只提供武力加成 */
        const fighters = alive.filter((p) => !p.phantom);
        const combatants = alive.map((p) => {
            const power = attackPower(p);
            return {
                playerId: p.id,
                might: p.genes.might,
                attackPower: power.total,
                hasFirearm: power.hasFirearm,
                effective: power.total,
                fighter: fighters.includes(p),
            };
        });
        const dm = {};
        for (const c of combatants) dm[c.playerId] = 0;
        const stolen = [];
        if (fighters.length >= 2) {
            const powers = new Map(fighters.map((p) => [p.id, attackPower(p).total]));
            const maxPow = Math.max(...powers.values());
            const tops = fighters.filter((p) => powers.get(p.id) === maxPow);
            for (const f of fighters) {
                f.stats.fights += 1;
                f.stats.opponents = f.stats.opponents || {};
                for (const o of fighters) {
                    if (o.id === f.id) continue;
                    f.stats.opponents[o.id] = (f.stats.opponents[o.id] || 0) + 1;
                }
            }
            for (const top of tops) {
                for (const f of fighters) {
                    if (f.id === top.id) continue;
                    const diff = maxPow - powers.get(f.id);
                    if (diff <= 0) continue;
                    const n = diff >= 2 ? 2 : 1;
                    for (let i = 0; i < n; i++) {
                        const got = stealRandomItem(state, f, top);
                        if (!got) break;
                        stolen.push({ from: f.id, to: top.id, itemId: got });
                        top.stats.wins += 1;
                        f.stats.losses += 1;
                    }
                }
            }
        }
        return { combatants, damage: dm, stolen };
    }

    /* ── 出生點 ──────────────────────────────────────────────────── */
    /* 選到同一個出生點的人，落地就會先打一場。 */
    function assignSpawns(state, humanSpawn) {
        const spawns = D.SPAWN_POINTS.map((s) => s.id);
        const others = state.players.filter((p) => p.id !== state.human.id);
        /* 機器人依 policy 分到適合的出生點；重複的用隨機補 */
        const bag = spawns.slice();
        for (const p of others) {
            const home = D.POLICY_HOME[p.policy];
            let idx = bag.indexOf(home);
            if (idx < 0) idx = Math.floor(state.rng() * bag.length);
            p.roomId = bag.splice(idx, 1)[0] || home;
            if (!bag.length) bag.push(...spawns);
        }
        const humanRoom = spawns.includes(humanSpawn) ? humanSpawn : spawns[0];
        state.human.roomId = humanRoom;
        state.spawnRoom = { [state.human.id]: humanRoom };
        for (const p of others) state.spawnRoom[p.id] = p.roomId;
        resolveSpawnFight(state);
        return state.players.map((p) => p.roomId);
    }

    function resolveSpawnFight(state) {
        const byRoom = new Map();
        for (const p of state.players) {
            if (p.isShadow || !p.roomId) continue;
            if (!byRoom.has(p.roomId)) byRoom.set(p.roomId, []);
            byRoom.get(p.roomId).push(p);
        }
        const fights = [];
        for (const [roomId, group] of byRoom) {
            if (group.length < 2) continue;
            state.currentSaves = [];
            const res = combatInRoom(state, roomId, group, null);
            if (res) {
                fights.push({ roomId, players: group.map((p) => p.id), damage: res.damage });
                log(state, `⚔ ${roomLabel(roomId)} 落地遭遇：${group.map((p) => p.name).join('、')}`, true, 'spawn');
            }
        }
        return fights;
    }

    /* ── 交易 ────────────────────────────────────────────────────── */
    /* 提議：{ targetId, give:[itemId], want:[itemId] }
       judge(target, from, trade) → true 接受 / false 拒絕 / null 交給玩家決定 */
    function resolveTrades(state, judge) {
        state.pendingTrades = [];
        const executed = [];
        for (const id of state.order) {
            const p = state.players.find((x) => x.id === id);
            if (!p || p.isShadow) continue;
            const t = p.action && p.action.trade;
            if (!t || !t.targetId || !t.give || !t.give.length) continue;
            const target = state.players.find((x) => x.id === t.targetId);
            if (!target || target.isShadow || target.id === p.id) continue;
            if (!t.give.every((it) => hasItem(p, it))) continue;
            const want = t.want || [];
            if (want.length && !want.every((it) => hasItem(target, it))) continue;

            const verdict = judge ? judge(target, p, t) : false;
            if (verdict === true) {
                for (const it of t.give) { removeItem(p, it, 1); addItem(target, it, 1); p.stats.itemsGiven += 1; }
                for (const it of want) { removeItem(target, it, 1); addItem(p, it, 1); }
                executed.push({ from: p.id, to: target.id, give: t.give.slice(), want: want.slice() });
                log(state, `${p.name} ⇄ ${target.name}：${p.name} 給 ${fmtItems(t.give.map((id) => ({ itemId: id, quantity: 1 })))}`, true, 'trade');
            } else if (verdict === null) {
                state.pendingTrades.push({ from: p.id, to: target.id, give: t.give.slice(), want: want.slice() });
            }
        }
        state.tradeResult = { executed, pending: state.pendingTrades };
        return state.tradeResult;
    }

    /* 玩家回應待決交易 */
    function answerTrade(state, index, accept) {
        const t = state.pendingTrades && state.pendingTrades[index];
        if (!t) return false;
        state.pendingTrades.splice(index, 1);
        if (!accept) return false;
        const from = state.players.find((x) => x.id === t.from);
        const to = state.players.find((x) => x.id === t.to);
        if (!from || !to) return false;
        if (!t.give.every((it) => hasItem(from, it))) return false;
        if (t.want.length && !t.want.every((it) => hasItem(to, it))) return false;
        for (const it of t.give) { removeItem(from, it, 1); addItem(to, it, 1); from.stats.itemsGiven += 1; }
        for (const it of t.want) { removeItem(to, it, 1); addItem(from, it, 1); }
        log(state, `${from.name} ⇄ ${to.name}：${from.name} 給 ${fmtItems(t.give.map((id) => ({ itemId: id, quantity: 1 })))}`, true, 'trade');
        return true;
    }

    /* ── 第四段輔助：治療／隨機得道具／房間進入效果／技能 ────────── */
    function healPlayer(state, player, amount) {
        if (player.isShadow || amount <= 0) return 0;
        const before = player.hp;
        player.hp = Math.min(player.maxHp, player.hp + amount);
        const gained = player.hp - before;
        player.stats.healedTotal += gained;
        return gained;
    }
    function canTakeItem(player, itemId) {
        if (player.career === 'monk' && (itemId === 'wine' || itemId === 'fine_wine')) return false;
        if (ITEMS[itemId] && ITEMS[itemId].limitOne && itemCount(player, itemId) >= 1) return false;
        return totalItems(player) < capacityOf(player);
    }
    function takeFromPool(state, player, roomState, itemId) {
        const slot = roomState.pool.find((x) => x.itemId === itemId && x.quantity > 0);
        if (!slot || !canTakeItem(player, itemId)) return false;
        slot.quantity -= 1;
        addItem(player, itemId, 1);
        if (itemId === 'gold_bar') player.stats.goldGot += 1;
        return true;
    }
    /* 隨機獲得 1 張道具（酒骰／美酒用）：排除垃圾，受容量／限 1／修士禁酒約束 */
    function gainRandomItem(state, player) {
        const ids = Object.keys(ITEMS).filter((id) => id !== 'junk');
        for (let tries = 0; tries < 12; tries++) {
            const id = ids[Math.floor(state.rng() * ids.length)];
            if (!canTakeItem(player, id)) continue;
            addItem(player, id, 1);
            return id;
        }
        return null;
    }

    /* 房間進入時觸發（範本制）：移動結束後呼叫，回傳提示文字陣列 */
    function applyRoomEntry(state, player) {
        const notices = [];
        if (player.isShadow || player.phantom || !player.roomId) return notices;
        const room = ROOM_MAP.get(player.roomId);
        if (!room) return notices;
        const rs = state.rooms[player.roomId];
        if (room.giveItem && rs) {
            if (takeFromPool(state, player, rs, room.giveItem)) {
                notices.push(`${roomLabel(room.id)}：獲得 ${itemName(room.giveItem)}`);
            }
        }
        if (room.givePool && rs) {
            const avail = rs.pool.filter((x) => x.quantity > 0 && canTakeItem(player, x.itemId));
            if (avail.length) {
                const total = avail.reduce((s, x) => s + x.quantity, 0);
                let r = Math.floor(state.rng() * total);
                let chosen = avail[avail.length - 1];
                for (const x of avail) { if (r < x.quantity) { chosen = x; break; } r -= x.quantity; }
                if (takeFromPool(state, player, rs, chosen.itemId)) {
                    notices.push(`${roomLabel(room.id)}：獲得 ${itemName(chosen.itemId)}`);
                }
            }
        }
        if (room.randomLoot) {
            if (state.randomLootRound === state.round) {
                notices.push(`${roomLabel(room.id)}：本輪隨機道具已被領走，沒有庫存`);
            } else {
                let got = null;
                if (rs && rs.pool.some((x) => x.quantity > 0)) {
                    const avail = rs.pool.filter((x) => x.quantity > 0 && canTakeItem(player, x.itemId));
                    if (avail.length) {
                        const pick = avail[Math.floor(state.rng() * avail.length)];
                        if (takeFromPool(state, player, rs, pick.itemId)) got = pick.itemId;
                    }
                } else {
                    const list = room.randomLoot === 'airdrop' ? D.RANDOM_LOOT_AIRDROP : D.RANDOM_LOOT_GENERIC;
                    for (let t = 0; t < 12 && !got; t++) {
                        const id = list[Math.floor(state.rng() * list.length)];
                        if (canTakeItem(player, id)) { addItem(player, id, 1); got = id; }
                    }
                }
                if (got) {
                    state.randomLootRound = state.round;
                    notices.push(`${roomLabel(room.id)}：隨機道具 ${itemName(got)}`);
                }
            }
        }
        if (room.special === 'operating_room') {
            player.canSurgery = true;
            notices.push('手術室：本輪可為 1 位同房玩家手術（結算 +2 生命）');
        }
        if (room.special === 'gene_bank') notices.push('基因庫：可查看全員基因面板');
        if (room.special === 'control_room') notices.push('控制室：可查看全員生命、位置與毒氣樓層');
        return notices;
    }

    function careerSkill(player, skillName) {
        const c = player.career ? D.CAREER_MAP.get(player.career) : null;
        if (!c) return null;
        return (c.skills || []).find((s) => s.name === skillName) || null;
    }
    function skillUsedCount(player, name) { return (player.skillUsed && player.skillUsed[name]) || 0; }
    function consumeSkill(player, def) {
        player.skillUsed = player.skillUsed || {};
        player.skillUsed[def.name] = skillUsedCount(player, def.name) + 1;
    }
    /* BFS 步數（催眠／獵犬用，依該玩家自身移動規則） */
    function bfsDistance(state, player, fromId, toId, maxDepth) {
        if (fromId === toId) return 0;
        const seen = new Map([[fromId, 0]]);
        let frontier = [fromId];
        for (let d = 1; d <= maxDepth && frontier.length; d++) {
            const next = [];
            for (const cur of frontier) {
                for (const nb of neighbors(state, player, cur, {})) {
                    if (seen.has(nb)) continue;
                    seen.set(nb, d);
                    if (nb === toId) return d;
                    next.push(nb);
                }
            }
            frontier = next;
        }
        return Infinity;
    }

    /* 執行一個技能（駭客複製時 actor 為駭客、def 為被複製的技能） */
    function executeSkill(state, actor, def, use, effects) {
        const name = (p) => p.name;
        const target = use.targetId ? state.players.find((x) => x.id === use.targetId) : null;
        if (def.kind === 'roomBuff' || def.kind === 'roomHarm') {
            if (!target || target.isShadow || target.phantom || target.roomId !== actor.roomId) {
                effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} ${def.name}：沒有生效` });
                return;
            }
            if (def.kind === 'roomBuff') {
                const g = healPlayer(state, target, def.delta || 1);
                effects.push({ actor: actor.id, skill: def.name, target: target.id, delta: g, text: `${name(actor)} ${def.name}：${name(target)} +${g} 生命` });
                if (def.brew && hasItem(actor, 'wine')) {
                    removeItem(actor, 'wine', 1);
                    addItem(actor, 'fine_wine', 1);
                    effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} 將 1 瓶酒調製成美酒` });
                }
            } else {
                const dealt = applyDamage(state, target, 1, 'skill', def.name);
                if (def.curses) state.warlockCurses.push({ warlock: actor.id, target: target.id, hp: target.hp });
                if (def.selfCurse) actor.cursedNoItems = true;
                effects.push({ actor: actor.id, skill: def.name, target: target.id, delta: -dealt, text: `${name(actor)} ${def.name}：${name(target)} −${dealt} 生命` });
            }
            return;
        }
        if (def.kind === 'deadBuff') {
            if (!target || !target.isShadow) {
                effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} ${def.name}：沒有生效` });
                return;
            }
            target.shadowHp = Math.min(D.MAX_HP, target.shadowHp + 1);
            effects.push({ actor: actor.id, skill: def.name, target: target.id, delta: 1, text: `${name(actor)} ${def.name}：${name(target)} 暗影生命 +1` });
            return;
        }
        if (def.kind === 'steal') {
            if (!target || target.isShadow || target.phantom || target.roomId !== actor.roomId) {
                effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} ${def.name}：沒有生效` });
                return;
            }
            const got = stealRandomItem(state, target, actor);
            effects.push({ actor: actor.id, skill: def.name, target: target.id, text: got ? `${name(actor)} ${def.name}：從 ${name(target)} 身上奪走 ${itemName(got)}` : `${name(actor)} ${def.name}：${name(target)} 身上沒有道具` });
            return;
        }
        if (def.kind === 'dog') {
            const roomId = use.roomId;
            const rs = roomId && state.rooms[roomId];
            if (!rs || bfsDistance(state, actor, actor.roomId, roomId, 5) > 5 || !rs.pool.some((x) => x.quantity > 0)) {
                effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} 巡迴獵犬：沒有叼回道具` });
                return;
            }
            const avail = rs.pool.filter((x) => x.quantity > 0 && canTakeItem(actor, x.itemId));
            if (!avail.length) {
                effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} 巡迴獵犬：背包放不下` });
                return;
            }
            const pick = avail[Math.floor(state.rng() * avail.length)];
            takeFromPool(state, actor, rs, pick.itemId);
            effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} 巡迴獵犬：從 ${roomLabel(roomId)} 叼回 ${itemName(pick.itemId)}` });
            return;
        }
        if (def.kind === 'hypnotize') {
            const roomId = use.roomId;
            if (!target || target.isShadow || target.phantom || target.hypnotizedEver || !roomId
                || bfsDistance(state, target, target.roomId, roomId, 5) > 5) {
                effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} 催眠：沒有生效` });
                return;
            }
            target.roomId = roomId;
            target.path = [roomId];
            target.hypnotized = true;
            target.hypnotizedEver = true;
            const g = healPlayer(state, target, 1);
            effects.push({ actor: actor.id, skill: def.name, target: target.id, text: `${name(actor)} 催眠：${name(target)} 走到 ${roomLabel(roomId)}（+${g} 生命）` });
            return;
        }
        effects.push({ actor: actor.id, skill: def.name, text: `${name(actor)} ${def.name}` });
    }

    /* 技能結算（判定第一層，手術之後、遭遇之前；駭客封鎖先行） */
    function resolveSkills(state, steps) {
        const R = state.round;
        const effects = [];
        const ordered = state.order.map((id) => state.players.find((p) => p.id === id)).filter(Boolean);
        const uses = new Map();
        for (const p of ordered) {
            const u = p.action && p.action.skillUse;
            if (u && u.skill) uses.set(p.id, u);
        }
        const blocked = new Set();
        for (const p of ordered) {
            const u = uses.get(p.id);
            if (!u || p.career !== 'hacker' || p.isShadow) continue;
            const def = careerSkill(p, u.skill);
            if (!def || def.kind !== 'block') continue;
            const t = state.players.find((x) => x.id === u.targetId);
            if (t && uses.has(t.id)) { blocked.add(t.id); t.skillBlocked = true; }
        }
        for (const p of ordered) {
            if (p.isShadow) continue;
            const u = uses.get(p.id);
            if (!u) continue;
            if (blocked.has(p.id)) {
                effects.push({ actor: p.id, skill: u.skill, text: `${p.name} 的技能被駭客封鎖` });
                continue;
            }
            const def = careerSkill(p, u.skill);
            if (!def || def.kind === 'passive') continue;
            if (p.skillUsedThisRound && !(def.kind === 'phantom' && p.phantom)) {
                effects.push({ actor: p.id, skill: u.skill, text: `${p.name} 本輪已使用過技能` });
                continue;
            }
            if (def.limit != null && skillUsedCount(p, def.name) >= def.limit) continue;
            if (def.kind === 'block') {
                if (!blocked.size && !uses.has(u.targetId || '')) {
                    /* 目標本輪沒用技能：封鎖落空，不耗次數與生命 */
                    effects.push({ actor: p.id, skill: def.name, text: `${p.name} 功能封鎖：目標本輪沒有使用技能` });
                    continue;
                }
                consumeSkill(p, def);
                p.skillUsedThisRound = true;
                applyDamage(state, p, 1, 'skill', '駭客技能消耗');
                const t = state.players.find((x) => x.id === u.targetId);
                effects.push({ actor: p.id, skill: def.name, target: u.targetId, text: `${p.name} 功能封鎖：${t ? t.name : ''} 本輪技能不生效（駭客 −1 生命）` });
                continue;
            }
            if (def.kind === 'copy') {
                const t = state.players.find((x) => x.id === u.targetId);
                const tu = t && uses.get(t.id);
                const tdef = t && tu ? careerSkill(t, tu.skill) : null;
                consumeSkill(p, def);
                p.skillUsedThisRound = true;
                applyDamage(state, p, 1, 'skill', '駭客複製消耗');
                if (tdef && !['passive', 'block', 'copy'].includes(tdef.kind) && !blocked.has(t.id)) {
                    effects.push({ actor: p.id, skill: def.name, text: `${p.name} 駭客複製：複製 ${t.name} 的 ${tdef.name}（駭客 −1 生命）` });
                    executeSkill(state, p, tdef, { skill: tdef.name, targetId: tu.targetId, roomId: tu.roomId }, effects);
                } else {
                    effects.push({ actor: p.id, skill: def.name, text: `${p.name} 駭客複製：沒有可複製的技能（駭客 −1 生命）` });
                }
                continue;
            }
            if (def.kind === 'phantom') {
                if (p.career === 'shadow_envoy' && R >= D.TOTAL_ROUNDS) {
                    effects.push({ actor: p.id, skill: def.name, text: `${p.name} 遁入黑暗：第 6 輪不可使用` });
                    continue;
                }
                /* 移動階段已宣告過（bots／線上預套用）：不重複計次 */
                if (!p.phantom) {
                    consumeSkill(p, def);
                    p.skillUsedThisRound = true;
                    p.phantom = true;
                }
                effects.push({ actor: p.id, skill: def.name, text: `${p.name} ${def.name}：化為偽影` });
                continue;
            }
            consumeSkill(p, def);
            p.skillUsedThisRound = true;
            executeSkill(state, p, def, u, effects);
        }
        steps.push({ step: 'skills', round: R, content: { effects } });
    }

    /* ── 結算（第四段改版：範本四層）──────────────────────────────
     * resolveVerdict ＝ 第一層判定＋第二層水糧；resolveItems ＝
     * 第三層道具＋第四層轟炸/生化。resolveRound 為兩者串接（相容舊呼叫）。 */
    function resolveVerdict(state) {
        state.phase = 'resolution';
        state.surgeryRoom = null;
        const steps = [];
        const R = state.round;

        /* 交易先結算，物品轉移要趕在水糧上繳之前 */
        resolveTrades(state, state.tradeJudge);

        /* ── 第一層 1：手術（B107 手術室，同房手術回 2）────────── */
        {
            const occupants = state.players.filter((p) => !p.isShadow && p.roomId === 'B107').map((p) => p.id);
            const heals = [];
            for (const p of state.players) {
                if (!p.canSurgery || p.isShadow || p.phantom) continue;
                const tid = p.action && p.action.surgeryTarget;
                const t = state.players.find((x) => x.id === tid);
                if (!t || t.isShadow || t.phantom || t.roomId !== 'B107') continue;
                const gained = healPlayer(state, t, 2);
                heals.push({ by: p.id, target: t.id, amount: gained });
            }
            if (heals.length) state.surgeryRoom = 'B107';
            steps.push({ step: 'operating_room', round: R, content: { effect: heals.length ? 'heal' : 'none', occupants, heals } });
        }

        /* ── 第一層：職業技能 ─────────────────────────────────── */
        resolveSkills(state, steps);

        /* ── 第一層 2–4、7：戰鬥／亂鬥／暗影相遇／吸血鬼吸血／偽影 ── */
        {
            const byRoom = new Map();
            for (const p of state.players) {
                if (!p.roomId) continue;
                if (!byRoom.has(p.roomId)) byRoom.set(p.roomId, []);
                byRoom.get(p.roomId).push(p);
            }
            const fightRooms = [], brawlRooms = [], shadowRooms = [];
            const details = {};
            const damage = {};
            const stolenAll = [];
            const drained = {}, gained = {};
            const vampireDrained = {}, vampireGained = {};
            state.currentSaves = [];
            const adrenalineSaved = state.currentSaves;

            for (const [roomId, group] of byRoom) {
                const alive = group.filter((p) => !p.isShadow);
                const shadows = group.filter((p) => p.isShadow);
                if (alive.length === 0 && shadows.length === 0) continue;

                /* 戰鬥／亂鬥：比武力奪道具（無生命傷害） */
                const standing = alive.filter((p) => !p.phantom);
                if (standing.length >= 2) {
                    const res = combatInRoom(state, roomId, alive, null);
                    if (res) {
                        details[roomId] = res;
                        for (const s of res.stolen || []) stolenAll.push(Object.assign({ roomId }, s));
                        if (standing.length === 2) fightRooms.push(roomId); else brawlRooms.push(roomId);
                    }
                }

                /* 暗影吸血：每人吸 1；暗影使者共鳴回血 */
                if (shadows.length && alive.length) {
                    shadowRooms.push(roomId);
                    const envoy = alive.find((p) => p.career === 'shadow_envoy' && !p.phantom);
                    for (const s of shadows) {
                        for (const a of alive) {
                            if (a.isShadow || a.phantom) continue;
                            if (a.career === 'shadow_envoy') continue;   /* 暗影共鳴：免疫暗影吸血 */
                            const dealt = applyDamage(state, a, 1, 'shadow', '暗影吸血');
                            if (dealt > 0) {
                                drained[a.id] = (drained[a.id] || 0) + dealt;
                                s.shadowHp = Math.min(D.MAX_HP, s.shadowHp + dealt);
                                s.stats.shadowDrain += dealt;
                                gained[s.id] = (gained[s.id] || 0) + dealt;
                                if (envoy && !envoy.isShadow) {
                                    const g = healPlayer(state, envoy, dealt);
                                    if (g > 0) gained[envoy.id] = (gained[envoy.id] || 0) + g;
                                }
                            }
                        }
                    }
                }

                /* 吸血鬼吸血：同房每人吸 1（判定第 7 項） */
                for (const v of alive) {
                    if (v.career !== 'vampire' || v.phantom) continue;
                    for (const a of alive) {
                        if (a.id === v.id || a.isShadow || a.phantom) continue;
                        const dealt = applyDamage(state, a, 1, 'vampire', '吸血鬼吸血');
                        if (dealt > 0) {
                            vampireDrained[a.id] = (vampireDrained[a.id] || 0) + dealt;
                            const g = healPlayer(state, v, dealt);
                            if (g > 0) vampireGained[v.id] = (vampireGained[v.id] || 0) + g;
                        }
                    }
                }

                /* 偽影吸血：同房每人吸 1 */
                for (const ph of alive) {
                    if (!ph.phantom) continue;
                    for (const a of alive) {
                        if (a.id === ph.id || a.isShadow || a.phantom) continue;
                        const dealt = applyDamage(state, a, 1, 'phantom', '偽影吸血');
                        if (dealt > 0) {
                            drained[a.id] = (drained[a.id] || 0) + dealt;
                            const g = healPlayer(state, ph, dealt);
                            if (g > 0) gained[ph.id] = (gained[ph.id] || 0) + g;
                        }
                    }
                }
            }

            steps.push({
                step: 'encounter', round: R,
                content: { fightRooms, brawlRooms, shadowEncounterRooms: shadowRooms, details, damage, stolen: stolenAll, drained, gained, vampireDrained, vampireGained, adrenalineSaved },
            });
        }

        /* ── 第一層 5–6：毒氣（每輪 +1 層、每人 1 點）────────────── */
        {
            const tally = new Map();
            for (const p of state.players) {
                const a = p.action;
                if (!a || !a.gasVote) continue;
                const w = a.gasVoteWeight || 1;
                if (!tally.has(a.gasVote)) tally.set(a.gasVote, { floorId: a.gasVote, votes: 0, voters: [] });
                const t = tally.get(a.gasVote);
                t.votes += w; t.voters.push({ playerId: p.id, weight: w });
            }
            const ranked = [...tally.values()].sort((a, b) => b.votes - a.votes || D.FLOOR_ORDER.indexOf(a.floorId) - D.FLOOR_ORDER.indexOf(b.floorId));
            const newGasFloors = [];
            if (ranked.length) {
                const top = ranked[0].votes;
                for (const t of ranked) {
                    if (t.votes === top && !state.gassedFloors.includes(t.floorId)) {
                        newGasFloors.push(t.floorId);
                        state.gassedFloors.push(t.floorId);
                    }
                }
            }
            state.gassedFloors.sort((a, b) => D.FLOOR_ORDER.indexOf(a) - D.FLOOR_ORDER.indexOf(b));

            for (const p of state.players) {
                if (p.action && p.action.gasVote && newGasFloors.includes(p.action.gasVote)) p.stats.gasVoteHits += 1;
            }

            const tallyObj = Object.fromEntries([...tally.values()].map((t) => [t.floorId, t.votes]));
            state.lastGasTally = ranked.length
                ? { floorId: ranked[0].floorId, votes: ranked[0].votes, all: tallyObj }
                : null;

            const gasDamage = D.GAS_DAMAGE_BY_ROUND[R - 1] != null ? D.GAS_DAMAGE_BY_ROUND[R - 1] : 1;
            const damaged = {};
            state.currentSaves = [];
            const gasSaved = state.currentSaves;
            for (const p of state.players) {
                if (p.isShadow || !p.roomId) continue;
                const room = ROOM_MAP.get(p.roomId);
                if (!room) continue;
                if (state.detoxedRooms.includes(p.roomId)) continue;
                if (room.gasImmune) continue;
                if (hasItem(p, 'gas_mask')) continue;
                const allGassed = room.floors.every((f) => state.gassedFloors.includes(f));
                if (!allGassed) continue;
                const dealt = applyDamage(state, p, gasDamage, 'gas', '毒氣');
                damaged[p.id] = dealt;
            }

            steps.push({
                step: 'gas', round: R,
                content: { newGasFloors, tally: tallyObj, detoxedRooms: [], damaged, adrenalineSaved: gasSaved },
            });
        }

        /* ── 第一層 9：復活（暗影生命 ≥2 轉生；入殮師在技能步加值）── */
        {
            const revived = [];
            for (const p of state.players) {
                if (!p.isShadow) continue;
                if (p.shadowHp >= 2) {
                    p.isShadow = false;
                    p.hp = Math.min(p.maxHp, p.shadowHp);
                    p.shadowHp = 0;
                    p.stats.revives += 1;
                    revived.push(p.id);
                    log(state, `✨ ${p.name} 暗影回血 ${p.hp} HP，復活`, true, 'revival');
                }
            }
            steps.push({ step: 'revival', round: R, content: { revived } });
        }

        /* ── 第二層：水糧（不公布；偽影／被催眠者免繳）──────────── */
        {
            const perPlayer = {};
            const orderIds = state.order;
            for (const id of orderIds) {
                const p = state.players.find((x) => x.id === id);
                if (!p || p.isShadow) continue;
                if (p.phantom || p.hypnotized) {
                    perPlayer[p.id] = { water: true, food: true, kit: false, exempt: true, damage: 0, adrenalineSaved: false };
                    p.stats.lastSupplyDamage = 0;
                    p.stats.lastSupplyExempt = true;
                    continue;
                }
                let kit = false, usedWater = false, usedFood = false;
                let water = false, food = false;
                if (hasItem(p, 'water')) { water = true; usedWater = true; }
                if (hasItem(p, 'food')) { food = true; usedFood = true; }
                if (!water && !food && hasItem(p, 'survival_kit')) {
                    kit = true; water = true; food = true;
                    removeItem(p, 'survival_kit', 1);
                }
                if (usedWater) removeItem(p, 'water', 1);
                if (usedFood) removeItem(p, 'food', 1);
                if (usedWater || usedFood) p.stats.supplyGave += (usedWater ? 1 : 0) + (usedFood ? 1 : 0);

                let dmg = 0;
                if (!water) { dmg += 1; p.stats.damageFromThirst += 1; }
                if (!food) { dmg += 1; p.stats.damageFromHunger += 1; }
                p.stats.lastSupplyDamage = dmg;
                p.stats.lastSupplyExempt = false;
                const before = p.hp;
                if (dmg > 0) applyDamage(state, p, dmg, 'supply', '脫水／飢餓');
                const saved = before > 0 && p.hp > 0 && p.adrenaline.active;
                perPlayer[p.id] = { water, food, kit, exempt: false, damage: dmg, adrenalineSaved: saved };
            }
            steps.push({ step: 'supplies', round: R, content: { perPlayer, inProgress: false } });
        }

        state.steps = steps;
        return steps;
    }

    /* 第三層道具＋第四層轟炸/生化（判定後另行結算） */
    function resolveItems(state) {
        const steps = [];
        const R = state.round;

        /* ── 第三層：道具 ─────────────────────────────────────── */
        {
            const used = [];
            for (const id of state.order) {
                const p = state.players.find((x) => x.id === id);
                if (!p || p.isShadow) continue;
                const a = p.action;
                if (!a || !a.itemUses || !a.itemUses.length) continue;
                for (const use of a.itemUses) {
                    const itemId = use.itemId;
                    if (!ITEMS[itemId] || !ITEMS[itemId].usableInResolution) continue;
                    if (p.phantom || p.hypnotized) continue;
                    if (p.cursedNoItems && itemId !== 'gold_bar') continue;
                    if (p.career === 'monk' && (itemId === 'wine' || itemId === 'fine_wine')) continue;

                    if (itemId === 'recycler') {
                        if (!hasItem(p, 'recycler')) continue;
                        const back = state.roundDiscards.splice(0, state.roundDiscards.length);
                        const rs = state.rooms[p.roomId];
                        if (rs) {
                            for (const d of back) {
                                const slot = rs.pool.find((x) => x.itemId === d.itemId);
                                if (slot) slot.quantity += d.quantity;
                                else rs.pool.push({ itemId: d.itemId, quantity: d.quantity });
                            }
                        }
                        used.push({ playerId: p.id, result: '循環回收裝置', detail: back.length ? `本輪丟棄的 ${back.reduce((s, d) => s + d.quantity, 0)} 張道具回到 ${roomLabel(p.roomId)} 庫存` : '本輪沒有被丟棄的道具' });
                        continue;
                    }
                    if (itemId === 'gold_bar') {
                        if (itemCount(p, 'gold_bar') < 2) continue;
                        removeItem(p, 'gold_bar', 2);
                        state.usedPile.push({ itemId: 'gold_bar', quantity: 2 });
                        const gained = healPlayer(state, p, 1);
                        used.push({ playerId: p.id, result: '金條 ×2 換生命', detail: `生命 +${gained}` });
                        continue;
                    }
                    if (!hasItem(p, itemId)) continue;
                    if (use.brew && p.career === 'bartender' && itemId === 'wine') {
                        removeItem(p, 'wine', 1);
                        addItem(p, 'fine_wine', 1);
                        used.push({ playerId: p.id, result: '調酒師調製', detail: '酒 → 美酒' });
                        continue;
                    }
                    removeItem(p, itemId, 1);
                    state.usedPile.push({ itemId, quantity: 1 });

                    if (itemId === 'pill') {
                        const gained = healPlayer(state, p, 2);
                        p.stats.pillsUsed += 1;
                        used.push({ playerId: p.id, result: `藥片 +${gained} HP`, detail: `目前 ${p.hp} HP` });
                    } else if (itemId === 'adrenaline') {
                        p.adrenaline.round = R + 1;
                        p.stats.adrenalsUsed += 1;
                        used.push({ playerId: p.id, result: '使用腎上腺素', detail: '下一輪速度 10，每層生命最低保留 1' });
                    } else if (itemId === 'wine') {
                        const roll = 1 + Math.floor(state.rng() * 6);
                        p.stats.wineCount += 1;
                        p.stats.wineRolls.push(roll);
                        let detail;
                        if (roll === 1) {
                            const dealt = applyDamage(state, p, 1, 'wine', '酒');
                            detail = `擲出 1：扣 ${dealt} 點生命`;
                        } else if (roll <= 4) {
                            const heal = roll - 1;
                            const gained = healPlayer(state, p, heal);
                            detail = `擲出 ${roll}：回復 ${gained} 點生命`;
                            p.stats.wineWins += 1;
                        } else {
                            const n = roll - 4;
                            const got = [];
                            for (let i = 0; i < n; i++) {
                                const g = gainRandomItem(state, p);
                                if (g) got.push(itemName(g));
                            }
                            detail = `擲出 ${roll}：獲得道具 ${got.length ? got.join('、') : '（背包已滿）'}`;
                            p.stats.wineWins += 1;
                        }
                        used.push({ playerId: p.id, result: `酒（擲骰 ${roll}）`, detail });
                    } else if (itemId === 'fine_wine') {
                        p.stats.wineCount += 1;
                        const g = gainRandomItem(state, p);
                        used.push({ playerId: p.id, result: '美酒', detail: g ? `隨機獲得 ${itemName(g)}` : '背包已滿，沒有獲得' });
                    } else if (itemId === 'survival_kit') {
                        addItem(p, 'water', 1);
                        addItem(p, 'food', 1);
                        used.push({ playerId: p.id, result: '生存補給', detail: '獲得 水 ×1、糧食 ×1' });
                    }
                }
            }
            steps.push({ step: 'items', round: R, content: { used, inProgress: false } });
        }

        /* ── 第四層：火箭筒轟炸（目標房全員 3 傷）────────────────── */
        {
            const bombedRooms = [];
            const damaged = {};
            state.currentSaves = [];
            const saved = state.currentSaves;
            for (const p of state.players) {
                const a = p.action;
                if (!a || !a.rocketTarget) continue;
                if (p.isShadow || p.phantom) continue;
                if (!hasItem(p, 'rocket_launcher')) continue;
                if (!bombedRooms.includes(a.rocketTarget)) bombedRooms.push(a.rocketTarget);
                p.stats.rocketShots += 1;
            }
            for (const roomId of bombedRooms) {
                const victims = state.players.filter((p) => !p.isShadow && p.roomId === roomId);
                for (const v of victims) {
                    const dealt = applyDamage(state, v, 3, 'rocket', '火箭筒');
                    damaged[v.id] = (damaged[v.id] || 0) + dealt;
                }
            }
            for (const p of state.players) {
                const a = p.action;
                if (!a || !a.rocketTarget || !hasItem(p, 'rocket_launcher')) continue;
                const victims = state.players.filter((v) => !v.isShadow && v.roomId === a.rocketTarget);
                p.stats.rocketHitPlayers += victims.length;
                p.stats.rocketHitCount += victims.length;
            }
            for (const v of state.players) {
                if (damaged[v.id]) v.stats.rocketHitRounds += 1;
            }
            steps.push({ step: 'rocket', round: R, content: { bombedRooms, damaged, adrenalineSaved: saved } });
        }

        /* ── 第四層：毒師生化攻擊＋咒術師加倍奉還 ────────────────── */
        {
            const damaged = {};
            const paybacks = [];
            for (const p of state.players) {
                if (p.isShadow || p.phantom || p.career !== 'poisoner') continue;
                for (const v of state.players) {
                    if (v.id === p.id || v.isShadow || v.phantom || v.roomId !== p.roomId) continue;
                    const dealt = applyDamage(state, v, 1, 'biochem', '生化攻擊');
                    if (dealt > 0) damaged[v.id] = (damaged[v.id] || 0) + dealt;
                }
            }
            for (const c of state.warlockCurses || []) {
                const w = state.players.find((x) => x.id === c.warlock);
                const t = state.players.find((x) => x.id === c.target);
                if (!w || !t || w.isShadow) continue;
                if (t.hp < c.hp) {
                    const g = healPlayer(state, w, 1);
                    if (g > 0) paybacks.push({ warlock: w.id, amount: g });
                }
            }
            steps.push({ step: 'biochem', round: R, content: { damaged, paybacks } });
        }

        /* ── 生命值公告 ─────────────────────────────────────────── */
        {
            const hp = {};
            const shadows = [];
            for (const p of state.players) {
                hp[p.id] = p.isShadow ? p.shadowHp : p.hp;
                if (p.isShadow) shadows.push(p.id);
            }
            steps.push({ step: 'hp_announce', round: R, content: { hp, shadows } });
        }

        /* ── 回合末：停機坪飛行權 ───────────────────────────────── */
        for (const p of state.players) {
            p.helicopter = (p.roomId === '202' && !p.isShadow);
        }

        state.steps = (state.steps || []).concat(steps);
        return steps;
    }

    /* 相容舊呼叫：判定＋水糧＋道具＋轟炸/生化一次結算完 */
    function resolveRound(state) {
        const a = resolveVerdict(state);
        const b = resolveItems(state);
        return a.concat(b);
    }

    /* 攻擊力：基因武力 + 裝備加成（限 1 道具只計一次；偽影時背包屬性失效） */
    function attackPower(player) {
        if (player.phantom) return { total: player.genes.might, hasFirearm: false, bonus: 0 };
        let bonus = 0, hasFirearm = false;
        for (const it of player.items) {
            const def = ITEMS[it.itemId];
            if (!def) continue;
            const qty = def.limitOne ? Math.min(1, it.quantity) : it.quantity;
            bonus += (def.attackBonus || 0) * qty;
            if (def.isFirearm && it.quantity > 0) hasFirearm = true;
        }
        return { total: player.genes.might + bonus, hasFirearm, bonus };
    }

    /* ── 勝負判定 ────────────────────────────────────────────────── */
    function livingPlayers(state) {
        return state.players.filter((p) => !p.isShadow);
    }
    function checkEnd(state) {
        const living = livingPlayers(state);
        if (living.length === 1 && state.players.length > 1) {
            return finish(state, 'last_survivor');
        }
        if (living.length === 0 && state.players.length > 1) {
            return finish(state, 'all_shadow');
        }
        if (state.round >= D.TOTAL_ROUNDS) {
            return finish(state, 'six_rounds');
        }
        return null;
    }

    function finish(state, reason) {
        state.phase = 'ended';
        /* 第四段：金條改在結算道具階段 2 條換 1 命，終局不再折算。
           名次：生命 → 道具數 → 武力 → 綜合分。 */
        const finalRanking = state.players.slice().sort((a, b) => {
            const ha = a.isShadow ? a.shadowHp : a.hp;
            const hb = b.isShadow ? b.shadowHp : b.hp;
            if (hb !== ha) return hb - ha;
            const ia = totalItems(a), ib = totalItems(b);
            if (ib !== ia) return ib - ia;
            const pa = attackPower(a).total, pb = attackPower(b).total;
            if (pb !== pa) return pb - pa;
            return rankKey(b) - rankKey(a);
        });
        state.result = {
            reason,
            reasonText: D.END_REASONS[reason] || reason,
            ranking: finalRanking.map((p, i) => ({
                rank: i + 1,
                id: p.id, name: p.name, isBot: p.isBot,
                hp: p.isShadow ? p.shadowHp : p.hp,
                isShadow: p.isShadow,
                score: scoreOf(p),
                achievements: achievementsFor(p, state),
            })),
        };
        return state.result;
    }
    /* 名次：生命值優先（同值再比綜合分） */
    function rankKey(p) {
        const hp = p.isShadow ? (p.lastAliveHp || 0) : p.hp;
        return hp * 1000 + scoreOf(p);
    }
    function scoreOf(p) {
        const ach = achievementsFor(p, null).length;
        if (p.isShadow) return (p.lastAliveHp || 0) * 10;
        return p.hp * 10 + itemCount(p, 'gold_bar') * 3 + ach * 2 + p.stats.wins;
    }

    /* ── 成就 ────────────────────────────────────────────────────── */
    function achievementsFor(player, state) {
        const s = player.stats;
        const out = [];
        const add = (id) => { if (!out.includes(id)) out.push(id); };
        const gold = itemCount(player, 'gold_bar');
        const water = itemCount(player, 'water');
        const food = itemCount(player, 'food');
        const junk = itemCount(player, 'junk');

        if (s.damageTotal === 0 && s.aliveRounds >= D.TOTAL_ROUNDS) add('perfect');
        if (s.damageCombat === 0 && s.damageGas === 0 && s.damageOther === 0) add('onlyHunger');
        if (!player.isShadow && player.hp >= player.maxHp) add('fullHp');
        if (!player.isShadow && player.hp >= player.maxHp && gold > 0) add('goldFullHp');
        if (water >= 5 && food >= 5) add('supply5Both');
        if (water >= 4 && food >= 4) add('supply4Both');
        if (water >= 5) add('supply5Water');
        if (food >= 5) add('supply5Food');
        if (Object.keys(s.metCount).length === 0) add('loner');
        if (s.damageFromHunger === 0) add('fasting');

        if (junk >= 3) add('junkieFan');
        if (junk >= 6) add('junkKing');
        if (s.treasureFromDump >= 3) add('treasure');
        if (gold >= 5) add('gold5');
        if (gold >= 4) add('gold4');
        if (gold >= 3) add('gold3');
        if (s.goldGot >= 4) add('goldGot4');
        if (s.goldGot >= 3) add('goldGot3');
        if (s.freeGot >= 4) add('freeGot4');
        if (s.freeGot >= 3) add('freeGot3');
        if (s.itemsGiven >= 4) add('freeGave4');
        if (s.itemsGiven >= 3) add('freeGave3');

        if (s.maxSingleHit >= 4) add('onePunch');
        if (s.wins >= 1 && hasItem(player, 'knife')) add('blade');
        if (s.wins >= 1 && (hasItem(player, 'pistol') || hasItem(player, 'shotgun'))) add('warlord');
        if (Object.values(s.metCount).some((n) => n >= 3)) add('stalker');
        if (s.fights >= 3) add('warmonger');
        if (Object.values(s.opponents).some((n) => n >= 2)) add('prey');
        if (Object.keys(s.opponents).length >= Math.max(1, player.teamSize || 1)) add('enemyOfAll');
        if (s.fights === 0 && s.aliveRounds >= 2) add('peacemaker');
        if (s.rocketShots >= 1 && s.rocketHitCount === 0) add('rocketPerfect');
        if (s.rocketHitPlayers >= 3) add('rocketKing');
        if (s.rocketHitPlayers >= 2) add('rocketAce');
        if (s.damageTotal >= 10) add('masochist');
        if (s.damageTotal >= 9 && !player.isShadow) add('tough9');
        if (s.damageTotal >= 8 && !player.isShadow) add('tough8');
        if (s.damageTotal >= 10) add('bigHit10');
        if (s.maxSingleHit >= 4) add('onehit');
        if (s.rocketHitRounds >= 3) add('bombed3');
        if (s.rocketHitRounds >= 2) add('bombed2');

        if (s.detoxed >= 2) add('purifier');
        if (s.gasVoteHits >= 3) add('gasCommander');
        if (s.gasVoteHits >= 6) add('oracle6');
        if (s.gasVoteHits >= 5) add('oracle5');

        if (s.healedTotal >= player.maxHp) add('blackJack');
        if (s.healedTotal >= 10) add('resident');
        if (s.pillsUsed >= 5) add('needle5');
        if (s.pillsUsed >= 4) add('needle4');
        if (s.pillsUsed >= 3) add('needle3');
        if (s.saves >= 5) add('save5');
        if (s.saves >= 4) add('save4');
        if (s.saves >= 3) add('save3');
        if (s.saves >= 2) add('save2');
        if (s.pillsUsed >= 6) add('pill6');
        if (s.pillsUsed >= 5) add('pill5');
        if (s.pillsUsed >= 4) add('pill4');
        if (s.pillsUsed >= 3) add('pill3');

        if (s.damageTotal >= 5 && player.isShadow) add('drainedDead');
        if (s.damageTotal >= 10 && player.isShadow) add('drainedAlive');
        if (player.isShadow && player.roomId === 'B701') add('haunt');
        if (s.shadowDrain >= 8) add('vampireKing');
        if (s.shadowDrain >= 4) add('vampire');
        if (s.revives >= 1) add('phoenix');
        if (s.pillsUsed + s.adrenalsUsed >= 9) add('ninelives');
        if (s.lowHp && player.hp >= 8) add('comeback');
        if (s.revives >= 1 && s.wins >= 1) add('deadRevenge');
        if (s.damageTotal === 0 && s.aliveRounds >= D.TOTAL_ROUNDS) add('lyingWin');
        if (s.deaths >= 3) add('thriceDead');

        if (s.teleports >= 3) add('jumper');
        if (s.climbs >= 2) add('slider');
        if (s.flights >= 3) add('airportVip');
        if (s.flights >= 2) add('frequentFlyer');
        if (s.steps >= 20) add('miles');
        if (s.maxSteps >= 5) add('runner35');
        if (s.maxSteps >= 4) add('runner30');

        if (water >= 10) add('plainWater');
        if (s.wineRolls.length >= 4 && s.wineRolls.slice(-4).every((r) => r <= 2)) add('unlucky4');
        if (s.wineRolls.length >= 3 && s.wineRolls.slice(-3).every((r) => r <= 2)) add('unlucky3');
        if (s.wineCount >= 5) add('drunk5');
        if (s.wineCount >= 4) add('drunk4');

        return out;
    }

    /* ── 匯出 ────────────────────────────────────────────────────── */
    LS.engine = {
        createGame, startRound, resolveRound, resolveVerdict, resolveItems, checkEnd, finish,
        validatePath, reachable, neighbors, applyMove, combatInRoom,
        assignSpawns, resolveSpawnFight, answerTrade,
        performDraw, applyKeep, applyDamage, becomeShadow,
        attackPower, itemCount, totalItems, hasItem, addItem, removeItem,
        capacityOf, fmtItems, roomLabel, isEmptyRoom, achievementsFor, scoreOf,
        mulberry32, clamp, speedOf,
        applyRoomEntry, healPlayer, gainRandomItem, careerSkill, skillUsedCount, consumeSkill,
        bfsDistance, stealRandomItem,
    };
    LS.util = { itemCount, totalItems, hasItem, addItem, removeItem, fmtItems, roomLabel, isEmptyRoom };
})(typeof window !== 'undefined' ? window : globalThis);
