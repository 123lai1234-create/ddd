/* ── VENDOR COPY ─────────────────────────────────────────────
 * 來源：frontend/games/lockdown-survival/js/online-game.js（本站自己的程式）
 * 用途：workers/lbr-api 的 Durable Object 伺服器權威引擎。
 * 與來源的差異只在檔案頭註解，以及 engine.js 的 mulberry32 修補
 * （rng 狀態可序列化，見 PORTING.md）。其餘邏輯原樣。
 * ──────────────────────────────────────────────────────────── */
/* =====================================================================
 * 禁閉逃殺 Lockdown Survival — 線上對局（房主權威・短輪詢）
 * ---------------------------------------------------------------------
 * LS.onlineCore：純邏輯（建局／套用移動／套用決定／快照），Node 可測。
 * LS.onlineGame：瀏覽器端。房主瀏覽器跑 engine 當權威，把公開快照寫到
 * 伺服器；其他玩家拉快照渲染、把行動送到伺服器，房主拉回套用。
 * 快照分 public（所有人可見）與 private（只給本人，伺服器以 token 把關）。
 * ===================================================================== */
(function (global) {
    'use strict';

    const LS = (global.LS = global.LS || {});
    const D = LS;
    const E = LS.engine;
    const B = LS.bots;

    /* ═══════════════════════════════════════════════════════════════
     *  純邏輯核心
     * ═══════════════════════════════════════════════════════════════ */
    /* 第二段改版（照範本）：總和 10、速度至少 1；武力／負重可為 0。 */
    function validGenes(g) {
        if (!g || typeof g !== 'object') return null;
        const keys = ['might', 'weight', 'speed'];
        const out = {};
        let total = 0;
        for (const k of keys) {
            const n = Math.round(Number(g[k]));
            if (!Number.isFinite(n) || n < 0 || n > 10) return null;
            out[k] = n; total += n;
        }
        if (out.speed < 1) return null;
        return total === 10 ? out : null;
    }

    /* 志願驗證：恰好 3 個、互不重複、皆為有效職業 id。通過回傳清理後陣列。 */
    function validWishes(w) {
        if (!Array.isArray(w) || w.length !== 3) return null;
        const seen = new Set();
        const out = [];
        for (const id of w) {
            if (typeof id !== 'string' || !D.CAREER_MAP.has(id) || seen.has(id)) return null;
            seen.add(id);
            out.push(id);
        }
        return out;
    }

    /* humans: [{ serverId, name, spawn, genes, career }]，第一位必須是房主。
       seats = maxPlayers（2–12）；不足的人數用機器人補位，
       opts.aiCareers = [careerId...] 依 AI 座位順序對應機器人座位。 */
    function buildOnlineGame(opts) {
        const humans = (opts.humans || []).slice();
        const maxPlayers = Math.max(2, Math.min(12, Math.round(opts.maxPlayers) || humans.length));
        const state = E.createGame({
            playerName: humans[0] ? humans[0].name : '房主',
            difficulty: 'normal',
            botCount: maxPlayers - 1,
            seed: opts.seed,
        });
        const engineIdByServerId = {};
        const serverIdByEngineId = {};
        const aiCareers = Array.isArray(opts.aiCareers) ? opts.aiCareers : [];
        state.players.forEach((p, i) => {
            if (i >= humans.length) {
                const ac = aiCareers[i - humans.length];
                p.career = D.CAREER_MAP.has(ac) ? ac : null;
                return;
            }
            const h = humans[i];
            p.isBot = false;
            p.policy = null;
            p.name = String(h.name || p.name).slice(0, 10);
            p.genes = validGenes(h.genes) || Object.assign({}, D.DEFAULT_GENES);
            p.career = D.CAREER_MAP.has(h.career) ? h.career : null;
            engineIdByServerId[h.serverId] = p.id;
            serverIdByEngineId[p.id] = h.serverId;
        });
        /* 馴獸師被動：武力、負重永久 +1 */
        for (const p of state.players) {
            if (p.career === 'beast_tamer') { p.genes.might += 1; p.genes.weight += 1; }
        }
        state.human = state.players[0];
        state.tradeJudge = (target, from, trade) => {
            if (target.isBot) return B.wantsTrade(state, target, from, trade);
            return null;   /* 真人目標：掛起，等本人回覆 */
        };
        assignSpawnsOnline(state, humans);
        return { state, engineIdByServerId, serverIdByEngineId };
    }

    /* 比照 engine.assignSpawns 的機器人分點，真人改用各自選的出生點 */
    function assignSpawnsOnline(state, humans) {
        const spawns = D.SPAWN_POINTS.map((s) => s.id);
        const bag = spawns.slice();
        for (const p of state.players) {
            if (!p.isBot) continue;
            const home = D.POLICY_HOME[p.policy];
            let idx = bag.indexOf(home);
            if (idx < 0) idx = Math.floor(state.rng() * bag.length);
            p.roomId = bag.splice(idx, 1)[0] || home;
            if (!bag.length) bag.push(...spawns);
        }
        const wantByIndex = humans.map((h) => h && h.spawn);
        state.players.forEach((p, i) => {
            if (p.isBot) return;
            const want = wantByIndex[i];
            p.roomId = spawns.includes(want) ? want : spawns[0];
        });
        state.spawnRoom = {};
        for (const p of state.players) state.spawnRoom[p.id] = p.roomId;
        E.resolveSpawnFight(state);
    }

    /* 套用一回合的移動（依順位卡順序，只處理真人；機器人在 decide 收尾時 playTurn）
       subs: { engineId: { path:[...], skillUse? } }；回傳 { engineId: [提示文字] }
       偽影技能在移動前宣告：先套用（計次）才驗路徑，速度 +2 才算得準。 */
    function applyMoves(state, subs) {
        const notices = {};
        const ordered = state.order
            .map((id) => state.players.find((p) => p.id === id))
            .filter(Boolean);
        for (const p of ordered) {
            if (p.isBot) continue;
            const sub = subs[p.id];
            /* 偽影預套用 */
            const su = sub && sub.skillUse;
            if (su && !p.isShadow && !p.skillUsedThisRound) {
                const def = E.careerSkill(p, su.skill);
                if (def && def.kind === 'phantom'
                    && !(p.career === 'shadow_envoy' && state.round >= D.TOTAL_ROUNDS)
                    && (def.limit == null || E.skillUsedCount(p, def.name) < def.limit)) {
                    E.consumeSkill(p, def);
                    p.skillUsedThisRound = true;
                    p.phantom = true;
                }
            }
            let path = sub && Array.isArray(sub.path) && sub.path.length ? sub.path.slice() : [p.roomId];
            if (path[0] !== p.roomId) path = [p.roomId];
            if (!E.validatePath(state, p, path).ok) path = [p.roomId];
            E.applyMove(state, p, path);
            for (const ln of E.applyRoomEntry(state, p)) {
                (notices[p.id] = notices[p.id] || []).push(ln);
            }
        }
        return notices;
    }

    /* 沒送出決定時的預設：只帶移動步驟已投的毒氣票，其餘不做 */
    function defaultDecide(state, player) {
        return { gasVote: null, rocketTarget: null, trade: null, skillUse: null, surgeryTarget: null };
    }

    /* 基因重配驗證：總點數與目前相同、速度 ≥1、單項 0–10 */
    function validRealloc(p, g) {
        if (!g || typeof g !== 'object') return null;
        const total = p.genes.might + p.genes.weight + p.genes.speed;
        const out = {};
        let t = 0;
        for (const k of ['might', 'weight', 'speed']) {
            const n = Math.round(Number(g[k]));
            if (!Number.isFinite(n) || n < 0 || n > 10) return null;
            out[k] = n; t += n;
        }
        if (t !== total || out.speed < 1) return null;
        return out;
    }

    /* 技能使用驗證：回傳清理後的 { skill, targetId?, roomId?, ... } 或 null */
    function sanitizeSkillUse(state, p, su) {
        if (!su || typeof su !== 'object' || typeof su.skill !== 'string') return null;
        const def = E.careerSkill(p, su.skill);
        if (!def || def.kind === 'passive') return null;
        if (p.skillUsedThisRound) return null;
        if (def.limit != null && E.skillUsedCount(p, def.name) >= def.limit) return null;
        if (def.kind === 'phantom' && p.career === 'shadow_envoy' && state.round >= D.TOTAL_ROUNDS) return null;
        /* 駭客三技能（範本版） */
        if (def.kind === 'blockRoom') {
            if (!D.BLOCKABLE_ROOMS.includes(su.roomId)) return null;
            return { skill: def.name, roomId: su.roomId };
        }
        if (def.kind === 'monitor') {
            return { skill: def.name };
        }
        if (def.kind === 'remoteControl') {
            const mode = su.remoteMode;
            if (state.round < 2 || !['gene', 'control', 'genes'].includes(mode)) return null;
            if (p.remoteUsed && p.remoteUsed[mode]) return null;
            const out = { skill: def.name, remoteMode: mode };
            if (mode === 'control') {
                const cc = sanitizeControlChoice(state, p, su.controlChoice);
                if (!cc) return null;
                out.controlChoice = cc;
            }
            if (mode === 'genes') {
                const g = validRealloc(p, su.genes);
                if (!g) return null;
                out.genes = g;
            }
            return out;
        }
        const out = { skill: def.name };
        if (su.targetId) {
            const t = state.players.find((x) => x.id === su.targetId);
            if (!t) return null;
            out.targetId = t.id;
        }
        if (su.roomId) {
            if (!D.ROOM_MAP.has(su.roomId)) return null;
            out.roomId = su.roomId;
        }
        if (['roomBuff', 'roomHarm', 'deadBuff', 'steal'].includes(def.kind) && !out.targetId) return null;
        if (['dog', 'hypnotize'].includes(def.kind) && !out.roomId) return null;
        if (def.kind === 'hypnotize' && !out.targetId) return null;
        return out;
    }

    /* 控制室選擇驗證：{ mode:'gas10' } 或 { mode:'detox', target: 房間 id } */
    function sanitizeControlChoice(state, p, cc) {
        if (!cc || typeof cc !== 'object') return null;
        if (cc.mode === 'gas10') return { mode: 'gas10' };
        if (cc.mode === 'detox' && D.ROOM_MAP.has(cc.target)) return { mode: 'detox', target: cc.target };
        return null;
    }

    function sanitizeDecide(state, p, sub) {
        const s = sub && typeof sub === 'object' ? sub : {};
        const out = {
            gasVote: null, rocketTarget: null, trade: null, skillUse: null,
            controlChoice: null, geneRealloc: null, adrenaline: false, useRecycler: false,
        };

        if (s.gasVote && D.FLOOR_ORDER.includes(s.gasVote) && !state.gassedFloors.includes(s.gasVote)) {
            out.gasVote = s.gasVote;
        }
        if (s.rocketTarget && D.ROOM_MAP.has(s.rocketTarget)) out.rocketTarget = s.rocketTarget;

        if (s.trade && typeof s.trade === 'object' && s.trade.targetId) {
            const target = state.players.find((x) => x.id === s.trade.targetId);
            const give = Array.isArray(s.trade.give) ? s.trade.give.filter((id) => D.ITEMS[id] && E.hasItem(p, id)) : [];
            const want = Array.isArray(s.trade.want) ? s.trade.want.filter((id) => D.ITEMS[id]) : [];
            if (target && target.id !== p.id && give.length) out.trade = { targetId: target.id, give, want };
        }
        out.skillUse = sanitizeSkillUse(state, p, s.skillUse);
        /* 控制室（B101）與操作室（B304）：人在房內才可使用 */
        if (p.roomId === 'B101') out.controlChoice = sanitizeControlChoice(state, p, s.controlChoice);
        if (p.roomId === 'B304') out.geneRealloc = validRealloc(p, s.geneRealloc);
        /* 行動階段道具：腎上腺素／循環回收裝置 */
        if (s.adrenaline && E.hasItem(p, 'adrenaline') && !p.isShadow && !p.phantom) out.adrenaline = true;
        if (s.useRecycler && E.hasItem(p, 'recycler') && !p.isShadow && !p.phantom) out.useRecycler = true;
        return out;
    }

    /* 套用一回合的決定（行動階段：投票／火箭／交易／技能／控制室／操作室）。
       道具使用改在判定後的道具階段（applyItemPhase），這裡 itemUses 一律清空；
       腎上腺素與回收裝置是行動階段道具，在此立即生效。 */
    function applyDecides(state, subs) {
        for (const p of state.players) {
            if (p.isBot) continue;
            const sub = sanitizeDecide(state, p, subs[p.id] || defaultDecide(state, p));
            p.action = {
                path: p.path && p.path.length ? p.path.slice() : [p.roomId],
                gasVote: sub.gasVote,
                gasVoteWeight: 1,
                rocketTarget: sub.rocketTarget,
                itemUses: [],
                trade: sub.trade,
                skillUse: sub.skillUse,
                controlChoice: sub.controlChoice,
                geneRealloc: sub.geneRealloc,
            };
            p.controlChoice = sub.controlChoice;
            p.geneRealloc = sub.geneRealloc;
            if (sub.adrenaline) {
                E.removeItem(p, 'adrenaline', 1);
                p.adrenaline.active = true;
                p.adrenaline.round = state.round;
                p.stats.adrenalsUsed += 1;
            }
            if (sub.useRecycler) {
                const avail = state.discardPile.filter((d) => d.quantity > 0);
                if (avail.length && E.totalItems(p) < E.capacityOf(p)) {
                    const pick = avail[Math.floor(state.rng() * avail.length)];
                    pick.quantity -= 1;
                    E.addItem(p, pick.itemId, 1);
                }
            }
        }
    }

    /* 道具階段：把真人的道具使用寫進 action（機器人的已在 playTurn 決定）。
       subs: { engineId: { itemUses: [{itemId, brew?}] } } */
    function sanitizeItemUses(state, p, list) {
        const out = [];
        if (!Array.isArray(list)) return out;
        const counts = {};
        for (const u of list) {
            const id = u && u.itemId;
            if (!id || !D.ITEMS[id] || !D.ITEMS[id].usableInResolution) continue;
            if (p.phantom || p.hypnotized) break;
            if (p.cursedNoItems && id !== 'gold_bar') continue;
            if (p.career === 'monk' && (id === 'wine' || id === 'fine_wine')) continue;
            counts[id] = (counts[id] || 0) + 1;
            if (counts[id] > E.itemCount(p, id)) continue;
            const entry = { itemId: id };
            if (u && u.brew && p.career === 'bartender' && id === 'wine') entry.brew = true;
            /* 調酒師的酒可對他人使用 */
            if (id === 'wine' && u && u.targetId && p.career === 'bartender') {
                const t = state.players.find((x) => x.id === u.targetId);
                if (t && !t.isShadow) entry.targetId = t.id;
            }
            out.push(entry);
        }
        return out;
    }

    function applyItemPhase(state, subs) {
        for (const p of state.players) {
            if (p.isBot) continue;
            const sub = subs[p.id];
            const uses = sub ? sanitizeItemUses(state, p, sub.itemUses) : [];
            p.action = Object.assign({}, p.action || {}, { itemUses: uses });
        }
        return E.resolveItems(state);
    }

    /* 順位制道具階段：只套用一位玩家的道具使用（回傳 items step） */
    function applyItemUse(state, p, uses) {
        const clean = sanitizeItemUses(state, p, uses || []);
        p.action = Object.assign({}, p.action || {}, { itemUses: clean });
        return E.resolvePlayerItems(state, p);
    }

    /* 順位制道具階段收尾：第四層＋生命公布（回傳 finale steps） */
    function finishItemPhase(state) {
        return E.resolveFinale(state);
    }

    /* 機器人補完本回合（移動＋抽取＋決定都在 playTurn 內） */
    function runBots(state) {
        for (const p of state.players) {
            if (p.isBot) B.playTurn(state, p);
        }
    }

    /* 即時動作（第四段起停用：金條與回收裝置都改在判定後道具階段使用） */
    function applyInstant(state, engineId, payload) {
        return { ok: false, msg: '道具改在判定後的道具階段使用' };
    }

    /* ── 快照 ──────────────────────────────────────────────────── */
    function nameOf(state, id) {
        const p = state.players.find((x) => x.id === id);
        return p ? p.name : id;
    }

    function buildSnapshot(state, ctx) {
        const c = ctx || {};
        return {
            v: 1,
            round: state.round,
            phase: c.phase || state.phase,
            players: state.players.map((p) => ({
                id: p.id, name: p.name, isBot: p.isBot, career: p.career || null,
                roomId: p.roomId, hp: p.hp, maxHp: p.maxHp,
                isShadow: p.isShadow, shadowHp: p.shadowHp,
                orderCard: p.orderCard, helicopter: !!p.helicopter,
                submitted: c.submitted ? !!c.submitted[p.id] : false,
                /* 第三段（照 LBR 範本）：全員卡片公開基因與負重 */
                genes: { might: p.genes.might, speed: p.genes.speed, weight: p.genes.weight },
                itemsCount: E.totalItems(p),
                capacity: (() => { const cap = E.capacityOf(p); return cap === Infinity ? null : cap; })(),
            })),
            gassedFloors: state.gassedFloors.slice(),
            detoxedRooms: state.detoxedRooms.slice(),
            lastGasTally: state.lastGasTally || null,
            airdropCount: state.airdrop.length,
            waitingFor: c.waitingFor || [],
            announce: c.announce || [],
            summary: c.summary || null,
            /* 第三段：生命與事件歷史表（落地戰＋逐回合）與階段截止時間 */
            history: c.history || [],
            deadline: c.deadline || null,
            /* 順位制道具階段進度與託管名單（房主編排提供） */
            itemsTurn: c.itemsTurn || null,
            autoPlayers: c.autoPlayers || [],
            result: state.result ? {
                reason: state.result.reason,
                reasonText: state.result.reasonText,
                ranking: state.result.ranking.map((r) => ({
                    rank: r.rank, id: r.id, name: r.name, isBot: r.isBot,
                    hp: r.hp, isShadow: r.isShadow, score: r.score,
                    achievements: (r.achievements || []).slice(),
                })),
            } : null,
        };
    }

    function buildPrivate(state, p, notices) {
        const cap = E.capacityOf(p);
        const trades = [];
        (state.pendingTrades || []).forEach((t, i) => {
            if (t.to === p.id) {
                trades.push({ index: i, from: t.from, fromName: nameOf(state, t.from), give: t.give.slice(), want: t.want.slice() });
            }
        });
        return {
            you: p.id, name: p.name, career: p.career || null,
            genes: Object.assign({}, p.genes),
            speedNow: E.speedOf(p),
            hp: p.hp, maxHp: p.maxHp, isShadow: p.isShadow, shadowHp: p.shadowHp,
            items: p.items.map((i) => ({ itemId: i.itemId, quantity: i.quantity })),
            capacity: cap === Infinity ? null : cap,
            totalItems: E.totalItems(p),
            attack: E.attackPower(p).total,
            pendingDraw: null,
            /* 技能剩餘／偽影／控制室資訊／道具禁用原因／監視報告／遠程控制 */
            skillUses: Object.assign({}, p.skillUsed || {}),
            skillUsedThisRound: !!p.skillUsedThisRound,
            canSurgery: false,
            phantom: !!p.phantom,
            remoteUsed: Object.assign({}, p.remoteUsed || {}),
            monitorReport: (state.monitorReports && state.monitorReports[p.id]) || null,
            discardCount: (state.discardPile || []).reduce((s, d) => s + d.quantity, 0),
            myBlockedRoom: state.blockedRoom && state.blockedRoom.byId === p.id ? state.blockedRoom.roomId : null,
            hypnotized: !!p.hypnotized,
            itemBan: p.isShadow ? '暗影不能使用道具'
                : p.phantom ? '偽影狀態不能使用道具'
                : p.hypnotized ? '被催眠，本回合不能使用道具'
                : p.cursedNoItems ? '詛咒：本回合只能使用金條換生命'
                : null,
            controlInfo: (() => {
                const room = p.roomId ? D.ROOM_MAP.get(p.roomId) : null;
                if (!room || room.special !== 'control_room') return null;
                return {
                    players: state.players.map((x) => ({ name: x.name, hp: x.isShadow ? x.shadowHp : x.hp, isShadow: x.isShadow, roomId: x.roomId })),
                    gassedFloors: state.gassedFloors.slice(),
                };
            })(),
            pendingTrades: trades,
            myRoomPool: p.roomId && state.rooms[p.roomId]
                ? state.rooms[p.roomId].pool.filter((x) => x.quantity > 0).map((x) => ({ itemId: x.itemId, quantity: x.quantity }))
                : [],
            usedPileCount: state.usedPile.length,
            notices: notices || [],
        };
    }

    /* 結算步驟 → 宣讀文字（精簡版，純文字，渲染端負責 escape） */
    function describeSteps(state, steps) {
        const name = (id) => nameOf(state, id);
        const room = (id) => E.roomLabel(id);
        const blocks = [];
        const labels = {
            operating_room: '手術結算', skills: '職業技能', encounter: '戰鬥 / 亂鬥 / 暗影相遇',
            gas: '毒氣樓層公布', supplies: '水糧上繳', rocket: '火箭筒轟炸',
            items: '道具卡使用', revival: '暗影復活', hp_announce: '生命值公告',
            biochem: '生化攻擊', truck: '貨車衝撞', laser: '雷射機關',
            infection: '病毒／遺毒', gene_fx: '基因',
        };
        for (const s of steps) {
            const c = s.content || {};
            const lines = [];
            switch (s.step) {
                case 'operating_room': {
                    for (const h of c.heals || []) lines.push(`🏥 B202 手術室雙人手術：${name(h.target)} 回復 ${h.amount} 點生命`);
                    if (!lines.length) lines.push(c.count >= 3 ? 'B202 手術室有 3 人以上，不手術、直接亂鬥' : '本回合沒有手術發生');
                    break;
                }
                case 'truck': {
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 被貨車衝撞 −${v}`);
                    if (!lines.length) lines.push('本回合沒有人被貨車衝撞');
                    break;
                }
                case 'laser': {
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 雷射機關 −${v}`);
                    if (!lines.length) lines.push('本回合沒有人觸發雷射機關');
                    break;
                }
                case 'infection': {
                    for (const [pid, v] of Object.entries(c.virusDamaged || {})) if (v > 0) lines.push(`${name(pid)} 病毒交叉感染 −${v}`);
                    for (const [pid, v] of Object.entries(c.poisonDamaged || {})) if (v > 0) lines.push(`${name(pid)} 毒師遺毒殘響 −${v}`);
                    if (!lines.length) lines.push('本回合沒有病毒感染或遺毒殘響');
                    break;
                }
                case 'gene_fx': {
                    for (const e of c.effects || []) lines.push(e.text);
                    if (!lines.length) lines.push('本回合沒有基因變化');
                    break;
                }
                case 'skills': {
                    for (const e of c.effects || []) lines.push(e.text);
                    if (!lines.length) lines.push('本回合沒有人使用技能');
                    break;
                }
                case 'biochem': {
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 生化攻擊受傷 −${v}`);
                    for (const pb of c.paybacks || []) lines.push(`${name(pb.warlock)} 加倍奉還 +${pb.amount}`);
                    if (!lines.length) lines.push('本回合沒有生化攻擊');
                    break;
                }
                case 'encounter': {
                    for (const rid of c.fightRooms || []) lines.push(`⚔ ${room(rid)} 戰鬥`);
                    for (const rid of c.brawlRooms || []) lines.push(`⚔ ${room(rid)} 亂鬥`);
                    for (const rid of c.shadowEncounterRooms || []) lines.push(`🌑 ${room(rid)} 暗影相遇`);
                    for (const s of c.stolen || []) lines.push(`🗡 ${name(s.to)} 從 ${name(s.from)} 身上奪走 ${D.ITEMS[s.itemId] ? D.ITEMS[s.itemId].name : s.itemId}`);
                    for (const [pid, v] of Object.entries(c.drained || {})) if (v > 0) lines.push(`${name(pid)} 被吸血 −${v}`);
                    for (const [pid, v] of Object.entries(c.gained || {})) if (v > 0) lines.push(`${name(pid)} 吸血回復 +${v}`);
                    for (const [pid, v] of Object.entries(c.vampireDrained || {})) if (v > 0) lines.push(`${name(pid)} 被吸血鬼吸血 −${v}`);
                    if (!lines.length) lines.push('本回合沒有遭遇戰');
                    break;
                }
                case 'gas': {
                    if ((c.newGasFloors || []).length) lines.push(`☣ 新中毒樓層：${c.newGasFloors.join('、')}`);
                    else lines.push('☣ 本回合沒有新的中毒樓層');
                    for (const rid of c.detoxedRooms || []) lines.push(`🧪 ${room(rid)} 已永久解毒`);
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 毒氣受傷 −${v}`);
                    break;
                }
                case 'supplies': {
                    if (c.skipped) { lines.push('第一回合免上繳'); break; }
                    for (const [pid, v] of Object.entries(c.perPlayer || {})) {
                        if (v.exempt) lines.push(`${name(pid)} 本回合免繳水糧`);
                        else if (v.damage) lines.push(`${name(pid)} 缺${!v.water ? '水' : ''}${!v.food ? '糧' : ''}，受傷 −${v.damage}`);
                        else if (v.kit) lines.push(`${name(pid)} 用生存補給上繳`);
                        else lines.push(`${name(pid)} 水糧上繳完成`);
                    }
                    break;
                }
                case 'rocket': {
                    for (const rid of c.bombedRooms || []) lines.push(`🚀 火箭筒轟炸 ${room(rid)}`);
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 被火箭筒炸傷 −${v}`);
                    if (!lines.length) lines.push('本回合沒有火箭筒開火');
                    break;
                }
                case 'items': {
                    for (const u of c.used || []) lines.push(`${name(u.playerId)}：${u.result}${u.detail ? `（${u.detail}）` : ''}`);
                    if (!lines.length) lines.push('本回合沒有人使用道具卡');
                    break;
                }
                case 'revival': {
                    for (const pid of c.revived || []) lines.push(`✨ ${name(pid)} 暗影復活`);
                    if (!lines.length) lines.push('本回合沒有暗影復活');
                    break;
                }
                case 'hp_announce': {
                    const parts = [];
                    for (const p of state.players) {
                        parts.push(p.isShadow ? `${p.name} 暗影 ${(c.hp || {})[p.id] != null ? (c.hp || {})[p.id] : p.shadowHp}` : `${p.name} ${(c.hp || {})[p.id] != null ? (c.hp || {})[p.id] : p.hp}`);
                    }
                    lines.push('生命值：' + parts.join('・'));
                    break;
                }
                default: break;
            }
            blocks.push({ round: s.round || state.round, title: labels[s.step] || s.step, lines });
        }
        return blocks;
    }

    /* 判定宣讀（範本四層）：第一層 貨車衝撞／雷射機關／手術／催眠治療 →
       第二層 戰鬥／亂鬥／暗影・偽影／吸血鬼／毒氣 → 第三層 病毒交叉感染／
       毒師遺毒殘響 → 飢渴 →（道具階段後）第四層轟炸／生化另行宣讀。 */
    function describeVerdict(state, steps, hpBefore) {
        const name = (id) => nameOf(state, id);
        const room = (id) => E.roomLabel(id);
        const by = {};
        for (const s of steps || []) by[s.step] = s.content || {};
        const R = state.round;
        const items = [];
        const dmgLines = (obj) => Object.entries(obj || {}).filter(([, v]) => v > 0).map(([pid, v]) => `${name(pid)} −${v}`);
        /* 第一層 */
        const truck = by.truck || {};
        const truckHit = dmgLines(truck.damaged);
        items.push('貨車衝撞 ' + (truckHit.length ? truckHit.join('、') : '沒有人被衝撞'));
        const laser = by.laser || {};
        const laserHit = dmgLines(laser.damaged);
        items.push('雷射機關 ' + (laserHit.length ? laserHit.join('、') : '沒有人觸發雷射'));
        const op = by.operating_room || {};
        if ((op.heals || []).length) items.push('手術 ' + op.heals.map((h) => `${name(h.target)} 手術 +${h.amount}`).join('；'));
        else if (op.count >= 3) items.push('手術 B202 有 3 人以上，不手術、直接亂鬥');
        else items.push('手術 沒有手術發生');
        const hypno = state.hypnoHeals || [];
        items.push('催眠治療 ' + (hypno.length ? hypno.map((h) => `${name(h.target)} +${h.amount}`).join('、') : '沒有人被催眠治療'));
        /* 第二層 */
        const enc = by.encounter || {};
        const stealLines = (enc.stolen || []).map((s) => `${name(s.to)} 奪 ${name(s.from)} 的 ${D.ITEMS[s.itemId] ? D.ITEMS[s.itemId].name : s.itemId}`);
        const fight = (enc.fightRooms || []).map((r) => `${room(r)}`);
        const brawl = (enc.brawlRooms || []).map((r) => `${room(r)}`);
        items.push('戰鬥 ' + (fight.length ? fight.join('、') + (stealLines.length && !brawl.length ? '；' + stealLines.join('、') : '') : '沒有戰鬥發生'));
        items.push('亂鬥 ' + (brawl.length ? brawl.join('、') + (stealLines.length ? '；' + stealLines.join('、') : '') : '沒有亂鬥發生'));
        const sh = (enc.shadowEncounterRooms || []).map((r) => `${room(r)}`);
        const drainLines = dmgLines(enc.drained);
        items.push('暗影・偽影 ' + (sh.length || drainLines.length ? (sh.join('、') + (drainLines.length ? '；' + drainLines.join('、') : '')) : '沒有暗影或偽影吸取'));
        const vamp = dmgLines(enc.vampireDrained);
        items.push('吸血鬼吸血 ' + (vamp.length ? vamp.join('、') : '沒有吸血鬼吸血'));
        const gas = by.gas || {};
        items.push('新增毒氣層 ' + ((gas.newGasFloors || []).length ? gas.newGasFloors.join('、') : '沒有新增'));
        const gasHit = dmgLines(gas.damaged);
        const gasDmg = gas.gasDamage != null ? gas.gasDamage : (D.GAS_DAMAGE_BY_ROUND[R - 1] || 1);
        items.push(`毒氣傷害 停在毒氣樓層每人 ${gasDmg} 點` + (gasHit.length ? '；' + gasHit.join('、') : ''));
        /* 第三層 */
        const inf = by.infection || {};
        const virusHit = dmgLines(inf.virusDamaged);
        items.push('病毒交叉感染 ' + (virusHit.length ? virusHit.join('、') : '沒有發生'));
        const poisonHit = dmgLines(inf.poisonDamaged);
        items.push('毒師遺毒殘響 ' + (poisonHit.length ? poisonHit.join('、') : '沒有發生'));
        /* 飢渴（不算層） */
        const sup = by.supplies || {};
        const supHit = Object.entries(sup.perPlayer || {}).filter(([, v]) => v && v.damage > 0)
            .map(([pid, v]) => `${name(pid)} 缺${!v.water ? '水' : ''}${!v.food ? '糧' : ''} −${v.damage}`);
        items.push('飢渴 ' + (supHit.length ? supHit.join('、') : '全員水糧充足'));
        /* 生死 */
        const newShadows = state.players.filter((p) => p.isShadow && p.deathRound === R).map((p) => p.name);
        items.push('本回合成為暗影 ' + (newShadows.length ? newShadows.join('、') : '沒有'));
        const rev = ((by.revival || {}).revived || []).map(name);
        items.push('本回合復活 ' + (rev.length ? rev.join('、') : '沒有'));
        /* 淨變化（口徑統一）：上面各行是各來源的毛傷害／毛治療，生命實際
           變化是淨值——同回合有手術／催眠／吸血等治療時，傷害合計會大於
           實際下降。這一行直接給判定前 → 判定後（道具階段前）的淨變化，
           讓宣讀與生命值公告對得起來。 */
        if (hpBefore) {
            const nets = [];
            for (const p of state.players) {
                const b = hpBefore[p.id];
                if (b == null) continue;
                const nowTxt = p.isShadow ? '暗影' : String(p.hp);
                if (p.isShadow || p.hp !== b) nets.push(`${p.name} ${b} → ${nowTxt}`);
            }
            items.push('本回合淨變化 ' + (nets.length ? nets.join('、') : '全員生命無變化'));
        }
        return {
            round: R, title: '判定', verdict: true, hotLines: [8, 9],
            lines: items.map((t, i) => `${i + 1} ${t}`),
        };
    }

    /* 第四層宣讀（道具階段後）：轟炸＋生化攻擊 */
    function describeFinale(state, steps) {
        const name = (id) => nameOf(state, id);
        const room = (id) => E.roomLabel(id);
        const by = {};
        for (const s of steps || []) by[s.step] = s.content || {};
        const rk = by.rocket || {};
        const bombHit = Object.entries(rk.damaged || {}).filter(([, v]) => v > 0).map(([pid, v]) => `${name(pid)} −${v}`);
        const lines = [];
        lines.push('轟炸 ' + ((rk.bombedRooms || []).length ? (rk.bombedRooms || []).map(room).join('、') + (bombHit.length ? '；' + bombHit.join('、') : '') : '本回合沒有轟炸'));
        const bc = by.biochem || {};
        const bcHit = Object.entries(bc.damaged || {}).filter(([, v]) => v > 0).map(([pid, v]) => `${name(pid)} −${v}`);
        lines.push('生化攻擊 ' + (bcHit.length ? bcHit.join('、') : '本回合沒有生化攻擊'));
        return { round: state.round, title: '轟炸／生化', lines };
    }

    /* 第三段：落地戰宣讀（開局出生點遭遇，取 state.log 的 spawn 記錄） */
    function landingLines(state) {
        const fights = (state.log || []).filter((l) => l.step === 'spawn').map((l) => l.text.replace(/^⚔\s*/, ''));
        const brawl = fights.filter((t) => { const seg = t.split('：')[1] || ''; return seg.split('、').length >= 3; });
        const duel = fights.filter((t) => !brawl.includes(t));
        const shadows = state.players.filter((p) => p.isShadow && p.deathRound != null && p.deathRound <= 0).map((p) => p.name);
        return [
            '戰鬥 ' + (duel.length ? duel.join('；') : '沒有戰鬥發生'),
            '亂鬥 ' + (brawl.length ? brawl.join('；') : '沒有亂鬥發生'),
            '成為暗影 ' + (shadows.length ? shadows.join('、') : '沒有'),
        ];
    }

    /* 第三段：生命與事件歷史表的一列（hp 為結算後值；events 為六類摘要） */
    function historyRow(state, label, steps) {
        const hp = {};
        for (const p of state.players) hp[p.id] = p.isShadow ? p.shadowHp : p.hp;
        const events = { surgery: '-', fight: '-', brawl: '-', shadow: '-', gas: '-', bomb: '-' };
        if (steps) {
            const by = {};
            for (const s of steps) by[s.step] = s.content || {};
            if (((by.operating_room || {}).heals || []).length) events.surgery = '有';
            if (((by.encounter || {}).fightRooms || []).length) events.fight = '有';
            if (((by.encounter || {}).brawlRooms || []).length) events.brawl = '有';
            if (((by.encounter || {}).shadowEncounterRooms || []).length) events.shadow = '有';
            if (((by.gas || {}).newGasFloors || []).length) events.gas = by.gas.newGasFloors.join(' ');
            if (((by.rocket || {}).bombedRooms || []).length) events.bomb = '有';
        }
        const itemsCount = {};
        for (const p of state.players) itemsCount[p.id] = E.totalItems(p);
        return { label, hp, events, items: itemsCount };
    }

    /* 結算步驟 → 總表列（與單機版 summarizeRound 同口徑） */
    function summarizeSteps(state, steps) {
        const events = new Map(state.players.map((p) => [p.id, []]));
        const push = (pid, txt) => { if (txt && events.has(pid)) events.get(pid).push(txt); };
        for (const s of steps) {
            const c = s.content || {};
            if (s.step === 'operating_room') {
                for (const h of c.heals || []) push(h.target, `手術 +${h.amount} HP`);
            } else if (s.step === 'skills') {
                for (const e of c.effects || []) push(e.actor, e.text);
            } else if (s.step === 'encounter') {
                for (const st of c.stolen || []) { push(st.to, `奪走 ${D.ITEMS[st.itemId] ? D.ITEMS[st.itemId].name : st.itemId}`); push(st.from, `被奪走 ${D.ITEMS[st.itemId] ? D.ITEMS[st.itemId].name : st.itemId}`); }
                for (const [pid, v] of Object.entries(c.drained || {})) if (v > 0) push(pid, `被吸血 −${v}`);
                for (const [pid, v] of Object.entries(c.gained || {})) if (v > 0) push(pid, `吸血回復 +${v}`);
                for (const [pid, v] of Object.entries(c.vampireDrained || {})) if (v > 0) push(pid, `被吸血鬼吸血 −${v}`);
            } else if (s.step === 'biochem') {
                for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) push(pid, `生化攻擊 −${v}`);
                for (const pb of c.paybacks || []) push(pb.warlock, `加倍奉還 +${pb.amount}`);
            } else if (s.step === 'gas') {
                for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) push(pid, `毒氣 −${v}`);
            } else if (s.step === 'truck') {
                for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) push(pid, `貨車衝撞 −${v}`);
            } else if (s.step === 'laser') {
                for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) push(pid, `雷射 −${v}`);
            } else if (s.step === 'infection') {
                for (const [pid, v] of Object.entries(c.virusDamaged || {})) if (v > 0) push(pid, `病毒感染 −${v}`);
                for (const [pid, v] of Object.entries(c.poisonDamaged || {})) if (v > 0) push(pid, `遺毒殘響 −${v}`);
            } else if (s.step === 'supplies' && !c.skipped) {
                for (const [pid, v] of Object.entries(c.perPlayer || {})) {
                    if (v.exempt) push(pid, '免繳水糧');
                    else if (v.damage) push(pid, `缺${!v.water ? '水' : ''}${!v.food ? '糧' : ''} −${v.damage}`);
                    else if (v.kit) push(pid, '生存補給上繳');
                }
            } else if (s.step === 'rocket') {
                for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) push(pid, `火箭筒 −${v}`);
            } else if (s.step === 'items') {
                for (const u of c.used || []) push(u.playerId, u.result);
            } else if (s.step === 'revival') {
                for (const pid of c.revived || []) push(pid, '暗影復活');
            }
        }
        for (const p of state.players) {
            if (p.isShadow && p.deathRound === state.round) push(p.id, '化為暗影');
        }
        return {
            round: state.round,
            rows: state.players.map((p) => ({
                id: p.id, name: p.name, isBot: p.isBot,
                roomId: p.roomId,
                hp: p.isShadow ? p.shadowHp : p.hp,
                isShadow: p.isShadow,
                events: events.get(p.id) || [],
            })),
        };
    }

    /* ── SHA-256（同步純 JS 實作；供職業分配抽籤與種子指紋，輸入皆短字串）── */
    function sha256Hex(str) {
        const K = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];
        const s = String(str);
        const bytes = [];
        for (let i = 0; i < s.length; i++) {
            const c = s.charCodeAt(i);
            if (c < 0x80) bytes.push(c);
            else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
            else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
        const bitLen = bytes.length * 8;
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);
        bytes.push(0, 0, 0, 0, (bitLen >>> 24) & 0xff, (bitLen >>> 16) & 0xff, (bitLen >>> 8) & 0xff, bitLen & 0xff);
        let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
        let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
        const w = new Array(64);
        const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;
        for (let chunk = 0; chunk < bytes.length; chunk += 64) {
            for (let i = 0; i < 16; i++) {
                const j = chunk + i * 4;
                w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
            }
            for (let i = 16; i < 64; i++) {
                const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
                const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
            }
            let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
            for (let i = 0; i < 64; i++) {
                const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
                const ch = (e & f) ^ (~e & g);
                const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
                const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
                const maj = (a & b) ^ (a & c) ^ (b & c);
                const t2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + t1) >>> 0;
                d = c; c = b; b = a; a = (t1 + t2) >>> 0;
            }
            h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
            h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
        }
        return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
    }

    /* 職業分配（範本公開種子＋雜湊驗證）——同志願競逐時，以
     * sha256(`${seed}|{志願序}|{職業}|{候選人清單}`) 前 8 碼轉十進位 value，
     * winner = candidates[value % 候選人數]。戰報公布種子指紋與每筆計算
     * 過程（雜湊 = value ÷ n 餘 r → 第 r+1 位候選人獲勝），任何人可驗算。
     * 三志願都沒分到的人由剩餘職業以同法補位（wishRank = 0）。 */
    function lotteryPick(seedStr, rank, career, candidates) {
        const h = sha256Hex(`${seedStr}|${rank}|${career}|${candidates.join(',')}`);
        const hash = h.slice(0, 8);
        const value = parseInt(hash, 16);
        const remainder = value % candidates.length;
        return { winner: candidates[remainder], hash, value, remainder, candidates: candidates.slice() };
    }

    function assignCareers(entries, seed) {
        const seedStr = String(seed || '');
        const assignment = {};
        const wishesOf = {};
        const unassigned = new Set();
        for (const e of entries) {
            wishesOf[e.key] = validWishes(e.wishes) || [];
            unassigned.add(e.key);
        }
        const taken = new Set();
        const sections = [];
        for (let rank = 1; rank <= 3; rank++) {
            const byCareer = new Map();
            for (const e of entries) {
                if (!unassigned.has(e.key)) continue;
                const want = wishesOf[e.key][rank - 1];
                if (!want || taken.has(want)) continue;
                if (!byCareer.has(want)) byCareer.set(want, []);
                byCareer.get(want).push(e.key);
            }
            const lines = [];
            for (const c of D.CAREERS) {
                const cands = byCareer.get(c.id);
                if (!cands || !cands.length) continue;
                if (cands.length === 1) {
                    assignment[cands[0]] = { career: c.id, wishRank: rank };
                    lines.push({ key: cands[0], career: c.id, via: 'bound', candidates: cands.slice() });
                } else {
                    const pick = lotteryPick(seedStr, rank, c.id, cands);
                    assignment[pick.winner] = { career: c.id, wishRank: rank };
                    lines.push({ key: pick.winner, career: c.id, via: 'lottery', candidates: pick.candidates, hash: pick.hash, value: pick.value, remainder: pick.remainder });
                }
                taken.add(c.id);
                for (const k of cands) if (assignment[k]) unassigned.delete(k);
            }
            sections.push({ wishRank: rank, lines });
        }
        const leftovers = [];
        if (unassigned.size) {
            const pool = D.CAREERS.map((c) => c.id).filter((id) => !taken.has(id));
            for (const e of entries) {
                if (!unassigned.has(e.key) || !pool.length) continue;
                const h = sha256Hex(`${seedStr}|R2|S0|${e.key}|${pool.join(',')}`);
                const hash = h.slice(0, 8);
                const value = parseInt(hash, 16);
                const idx = value % pool.length;
                const career = pool.splice(idx, 1)[0];
                assignment[e.key] = { career, wishRank: 0 };
                leftovers.push({ key: e.key, career, via: 'random', hash, value, remainder: idx });
            }
        }
        return { assignment, report: { seed: seedStr, seedHash: sha256Hex(seedStr), sections, leftovers, wishes: wishesOf } };
    }

    /* AI 自動行為：隨機 3 志願、隨機合法基因（總和 10、速度 ≥1） */
    function autoWishes(rand) {
        const r = typeof rand === 'function' ? rand : Math.random;
        const ids = D.CAREERS.map((c) => c.id);
        for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(r() * (i + 1));
            const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
        }
        return ids.slice(0, 3);
    }
    function autoGenes(rand) {
        const r = typeof rand === 'function' ? rand : Math.random;
        const speed = 1 + Math.floor(r() * 4);
        const rest = 10 - speed;
        const might = Math.floor(r() * (rest + 1));
        return { might, weight: rest - might, speed };
    }

    LS.onlineCore = {
        validGenes, validWishes, buildOnlineGame, assignSpawnsOnline,
        applyMoves, applyDecides, defaultDecide, runBots, applyInstant,
        applyItemPhase, applyItemUse, finishItemPhase, sanitizeItemUses, sanitizeSkillUse,
        buildSnapshot, buildPrivate, describeSteps, summarizeSteps,
        describeVerdict, describeFinale, landingLines, historyRow,
        sha256Hex, assignCareers, autoWishes, autoGenes,
    };
})(typeof window !== 'undefined' ? window : globalThis);

/* =====================================================================
 * 線上對局 — 瀏覽器端（渲染共用；房主跑編排、訪客送行動）
 * ===================================================================== */
(function (global) {
    'use strict';
    if (typeof document === 'undefined') return;

    const LS = global.LS;
    const D = LS;
    const E = LS.engine;
    const C = LS.onlineCore;
    const $ = (id) => document.getElementById(id);
    const el = (tag, cls, html) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (html != null) n.innerHTML = html;
        return n;
    };
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function toast(msg, ms) {
        const t = $('toast');
        if (!t) return;
        t.textContent = msg;
        t.classList.add('show');
        clearTimeout(t._timer);
        t._timer = setTimeout(() => t.classList.remove('show'), ms || 2200);
    }
    function showScreen(id) {
        for (const s of document.querySelectorAll('.ls-screen')) s.classList.add('hidden');
        const n = $(id);
        if (n) n.classList.remove('hidden');
        global.scrollTo(0, 0);
    }

    /* ── 共用畫面狀態 ──────────────────────────────────────────── */
    const View = {
        session: null,          /* { code, token, playerId, isHost, name } */
        snapshot: null,
        priv: null,
        version: -1,
        draft: null,
        draftKey: '',
        localSubmittedKey: '',
        tab: 'action',          /* 第三段：右欄分頁 action/skill/players/bag/help */
        helpTab: 'items',       /* 解說子頁 items/careers/rooms/order */
        rtView: 'hp',           /* 戰況表檢視 hp/items */
        overlayKey: '',         /* 結算遮罩已播到哪一回合 */
        overlayStep: -1,        /* -1 關閉；0 判定 1 道具階段 2 生命公布 */
        cine: null,             /* 判定全屏演出（F-04）：{ key, total, hot, shown, done, timer } */
        lastRooms: null,        /* 上一幀各玩家所在房間（結算移動動畫比對用） */
        dotOverrideRoom: null,  /* 移動預覽播放前，強制把自己的棋子畫在這個房間 */
        onSubmit: null,         /* (phase, payload) => void */
        onInstant: null,        /* (payload) => void */
        onAnswerTrade: null,    /* (index, accept) => void */
        hostUi: null,           /* { force(), next() } 房主才有 */
    };

    function myPub() {
        if (!View.snapshot || !View.priv) return null;
        return View.snapshot.players.find((p) => p.id === View.priv.you) || null;
    }
    function myStub() {
        const me = myPub();
        if (!me || !View.priv) return null;
        return {
            roomId: me.roomId, isShadow: me.isShadow,
            items: View.priv.items,
            genes: Object.assign({}, View.priv.genes, { speed: View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed }),
            adrenaline: { active: false }, helicopter: !!me.helicopter,
        };
    }
    function bfsTo(target, maxSteps) {
        const stub = myStub();
        if (!stub) return null;
        const max = maxSteps != null ? maxSteps : stub.genes.speed;
        const prev = new Map([[stub.roomId, null]]);
        let frontier = [stub.roomId];
        for (let d = 1; d <= max && frontier.length; d++) {
            const next = [];
            for (const cur of frontier) {
                const opts = { helipad: d === 1 && stub.helicopter && !stub.isShadow };
                for (const nb of E.neighbors(null, stub, cur, opts)) {
                    if (prev.has(nb)) continue;
                    prev.set(nb, cur);
                    if (nb === target) {
                        const path = [target];
                        let c = cur;
                        while (c) { path.unshift(c); c = prev.get(c); }
                        return path;
                    }
                    next.push(nb);
                }
            }
            frontier = next;
        }
        return null;
    }
    function reachableSet() {
        const stub = myStub();
        const out = new Map();
        if (!stub) return out;
        const seen = new Map([[stub.roomId, 0]]);
        let frontier = [stub.roomId];
        for (let d = 1; d <= stub.genes.speed && frontier.length; d++) {
            const next = [];
            for (const cur of frontier) {
                const opts = { helipad: d === 1 && stub.helicopter && !stub.isShadow };
                for (const nb of E.neighbors(null, stub, cur, opts)) {
                    if (seen.has(nb)) continue;
                    seen.set(nb, d);
                    next.push(nb);
                }
            }
            frontier = next;
        }
        seen.delete(stub.roomId);
        return seen;
    }
    function isGassedRoom(roomId) {
        const snap = View.snapshot;
        const r = D.ROOM_MAP.get(roomId);
        if (!snap || !r) return false;
        if (snap.detoxedRooms.includes(roomId)) return false;
        if (r.gasImmune) return false;
        return r.floors.every((f) => snap.gassedFloors.includes(f));
    }

    function resetDraftIfNeeded() {
        const snap = View.snapshot;
        if (!snap || !View.priv) return;
        const key = snap.round + ':' + snap.phase;
        if (View.draftKey === key && View.draft) return;
        /* 同一回合換階段時，移動步驟投的毒票帶進新草稿（顯示與預設沿用） */
        const carryGas = View.draft && View.draftRound === snap.round ? View.draft.gasVote : null;
        View.draftKey = key;
        View.draftRound = snap.round;
        const me = myPub();
        View.draft = {
            path: me ? [me.roomId] : [],
            gasVote: carryGas,
            rocketTarget: null,
            itemUses: [],
            trade: null,
            skillUse: null,
            controlChoice: null,
            geneRealloc: null,
            adrenaline: false,
            useRecycler: false,
            wineTarget: null,
        };
    }

    /* ═══════════════════════════════════════════════════════════
     *  移動預覽動畫（點擊先預覽）
     *  ─ 點可達房間：棋子從本回合起點沿 BFS 路徑跑過去（每格
     *    0.25 秒、朝向翻面、輕微彈跳），停在目標格；只是視覺，
     *    草稿路徑在動畫播完才寫入，按「確定位置」才真正送出。
     *  ─ 鄰房按鈕／方向鍵：逐步走，一步一段動畫，播完才接上草稿。
     *  ─ 播放中鎖住其他操作（送出／投毒／道具…）；點地圖別格 =
     *    取消重算、「退一步／重新規劃」= 取消預覽。
     *  ─ 結算時別人的移動（含託管）若遮罩沒開，也用同一套動畫
     *    加速播（每格 0.09 秒）。
     * ═══════════════════════════════════════════════════════════ */
    const MoveAnim = {
        busy: false, gen: 0, raf: 0, pendingRender: false, onCancel: null,
        cancel() {
            this.gen++;
            if (this.raf) cancelAnimationFrame(this.raf);
            this.raf = 0;
            const wasBusy = this.busy;
            this.busy = false;
            const cb = this.onCancel; this.onCancel = null;
            if (wasBusy && cb) cb();
            flushPendingRender();
        },
    };
    function flushPendingRender() {
        if (MoveAnim.pendingRender && !MoveAnim.busy) {
            MoveAnim.pendingRender = false;
            renderAll();
        }
    }
    /* 棋子在某房間的錨點（與 renderMap 的棋子定位一致：房間底部中央） */
    function soloAnchor(roomId) {
        const box = D.MAP_BOXES[roomId];
        if (!box) return { x: 0, y: 0 };
        return { x: box.x + box.w / 2, y: box.y + box.h - 5 };
    }
    function dotElOf(playerId) {
        const svg = $('online-map');
        return svg ? svg.querySelector(`g.p-dot[data-player="${playerId}"]`) : null;
    }
    /* 棋子圖形的錨點＝影子橢圓的中心（renderMap 第一個 rect：cx-8, base-3, 16×3） */
    function dotBaseOf(dot) {
        const r = dot.querySelector('rect');
        if (!r) return { x: 0, y: 0 };
        return { x: (Number(r.getAttribute('x')) || 0) + 8, y: (Number(r.getAttribute('y')) || 0) + 1.5 };
    }
    /* 沿 anchors（絕對座標陣列）移動一個棋子元素；每段 perStep 毫秒，
       帶朝向翻面與彈跳弧線。完成呼叫 onDone（取消則不呼叫）。 */
    function runDotAnim(dot, anchors, perStep, onDone) {
        if (!dot || !anchors || anchors.length < 2) { if (onDone) onDone(); return; }
        const gen = MoveAnim.gen; /* 取消＝epoch+1，本動畫即失效；多隻棋子可同 epoch 並行 */
        const base = dotBaseOf(dot);
        let seg = 0;
        let segStart = performance.now();
        let from = anchors[0];
        let flip = 1;
        const frame = (now) => {
            if (gen !== MoveAnim.gen) return; /* 已取消 */
            let t = (now - segStart) / perStep;
            if (t >= 1) {
                seg++;
                if (seg > anchors.length - 1) {
                    dot.removeAttribute('transform');
                    MoveAnim.raf = 0;
                    if (onDone) onDone();
                    return;
                }
                from = anchors[seg];
                segStart = now;
                t = 0;
            }
            const to = anchors[Math.min(seg + 1, anchors.length - 1)];
            const dx = to.x - from.x;
            if (dx < -2) flip = -1; else if (dx > 2) flip = 1;
            const x = from.x + (to.x - from.x) * t;
            const y = from.y + (to.y - from.y) * t - Math.sin(Math.PI * Math.min(1, t)) * 4.5;
            dot.setAttribute('transform',
                `translate(${x} ${y}) scale(${flip} 1) translate(${-base.x} ${-base.y})`);
            MoveAnim.raf = requestAnimationFrame(frame);
        };
        MoveAnim.raf = requestAnimationFrame(frame);
    }
    /* 自己的棋子目前應該畫在哪個房間（移動階段＝草稿路徑末端） */
    function myDisplayRoom() {
        const me = myPub();
        if (!me) return null;
        if (View.dotOverrideRoom) return View.dotOverrideRoom;
        const snap = View.snapshot;
        if (snap && snap.phase === 'move' && View.draft && View.draft.path && View.draft.path.length > 1) {
            return View.draft.path[View.draft.path.length - 1];
        }
        return me.roomId;
    }
    /* 點地圖預覽：從起點沿 path 跑一遍，播完才寫入草稿 */
    function startPreview(path) {
        const me = myPub();
        if (!me || !path || path.length < 2 || !View.draft) return;
        if (MoveAnim.busy) MoveAnim.cancel();
        if ((View.draft.path || []).join() === path.join()) return;
        View.dotOverrideRoom = me.roomId;
        renderMap();
        const dot = dotElOf(View.priv.you);
        if (!dot || prefersReducedMotion()) {
            View.dotOverrideRoom = null;
            View.draft.path = path.slice();
            renderMap(); renderAction();
            return;
        }
        MoveAnim.busy = true;
        MoveAnim.onCancel = () => {
            View.dotOverrideRoom = null;
            renderMap(); renderAction();
        };
        renderAction(); /* 播放中先把操作鈕鎖上 */
        runDotAnim(dot, path.map(soloAnchor), 250, () => {
            MoveAnim.busy = false;
            MoveAnim.onCancel = null;
            View.dotOverrideRoom = null;
            View.draft.path = path.slice();
            renderMap(); renderAction();
            flushPendingRender();
        });
    }
    /* 逐步移動一段（鄰房按鈕／方向鍵／退一步共用）：
       先播 from→to，播完才執行 commit（改草稿＋重繪） */
    function animateStep(fromRoom, toRoom, perStep, commit) {
        const dot = View.priv ? dotElOf(View.priv.you) : null;
        if (!dot || prefersReducedMotion()) { commit(); return; }
        MoveAnim.busy = true;
        MoveAnim.onCancel = () => { renderMap(); renderAction(); };
        renderAction(); /* 播放中先把操作鈕鎖上 */
        runDotAnim(dot, [soloAnchor(fromRoom), soloAnchor(toRoom)], perStep, () => {
            MoveAnim.busy = false;
            MoveAnim.onCancel = null;
            commit();
            flushPendingRender();
        });
    }
    function appendStep(nb) {
        const d = View.draft, me = myPub();
        if (!d || !me || MoveAnim.busy) return;
        if (d.path.includes(nb)) return;
        const speed = View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed;
        if (d.path.length - 1 >= speed) return;
        const from = d.path[d.path.length - 1] || me.roomId;
        animateStep(from, nb, 250, () => {
            d.path.push(nb);
            renderMap(); renderAction();
        });
    }
    function stepBackPreview() {
        const d = View.draft;
        if (!d) return;
        if (MoveAnim.busy) { MoveAnim.cancel(); return; }
        if (d.path.length <= 1) return;
        const from = d.path[d.path.length - 1];
        const to = d.path[d.path.length - 2];
        animateStep(from, to, 150, () => {
            d.path.pop();
            renderMap(); renderAction();
        });
    }
    function resetPreview() {
        const d = View.draft, me = myPub();
        if (!d || !me) return;
        if (MoveAnim.busy) {
            MoveAnim.cancel();
            d.path = [me.roomId];
            renderMap(); renderAction();
            return;
        }
        if (d.path.length <= 1) return;
        const back = d.path.slice().reverse();
        const dot = dotElOf(View.priv.you);
        if (!dot || prefersReducedMotion()) {
            d.path = [me.roomId];
            renderMap(); renderAction();
            return;
        }
        MoveAnim.busy = true;
        MoveAnim.onCancel = () => { renderMap(); renderAction(); };
        runDotAnim(dot, back.map(soloAnchor), 90, () => {
            MoveAnim.busy = false;
            MoveAnim.onCancel = null;
            d.path = [me.roomId];
            renderMap(); renderAction();
            flushPendingRender();
        });
    }
    /* 方向鍵逐步移動：從草稿末端往該方向最對齊的鄰房走一步 */
    function stepByDirection(dir) {
        const d = View.draft, me = myPub(), stub = myStub();
        if (!d || !me || !stub || MoveAnim.busy) return false;
        const head = d.path[d.path.length - 1] || me.roomId;
        const hc = (() => { const b = D.MAP_BOXES[head]; return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null; })();
        if (!hc) return false;
        const opts = { helipad: d.path.length === 1 && stub.helicopter && !stub.isShadow };
        const nbs = E.neighbors(null, stub, head, opts).filter((r) => !d.path.includes(r));
        let best = null, bestScore = 0.5;
        for (const nb of nbs) {
            const b = D.MAP_BOXES[nb];
            if (!b) continue;
            const vx = (b.x + b.w / 2) - hc.x, vy = (b.y + b.h / 2) - hc.y;
            const len = Math.hypot(vx, vy) || 1;
            const score = (vx * dir.x + vy * dir.y) / len;
            if (score > bestScore) { bestScore = score; best = nb; }
        }
        if (!best) return false;
        appendStep(best);
        return true;
    }
    /* 結算移動動畫：快照裡位置變了的玩家（含託管／機器人），
       遮罩沒開時沿其路徑加速跑到新房間；遮罩開著就直接跳過。 */
    function playSnapshotMoves() {
        const snap = View.snapshot;
        if (!snap) return;
        const cur = new Map();
        for (const p of snap.players) if (p.roomId) cur.set(p.id, p.roomId);
        const prev = View.lastRooms;
        View.lastRooms = cur;
        if (!prev || View.overlayStep !== -1 || MoveAnim.busy) return;
        if (prefersReducedMotion()) return;
        const movers = [];
        for (const p of snap.players) {
            const from = prev.get(p.id);
            if (!from || from === p.roomId || !p.roomId) continue;
            const path = (p.path && p.path.length > 1 && p.path[0] === from && p.path[p.path.length - 1] === p.roomId)
                ? p.path : [from, p.roomId];
            movers.push({ id: p.id, from, path });
        }
        if (!movers.length) return;
        if (!View.dotOverrideRooms) View.dotOverrideRooms = new Map();
        for (const m of movers) View.dotOverrideRooms.set(m.id, m.from);
        renderMap(); /* 先把移動者畫回舊房間，再沿路徑跑到新房間 */
        MoveAnim.busy = true;
        let remain = movers.length;
        const finish = () => {
            for (const m of movers) View.dotOverrideRooms.delete(m.id);
            MoveAnim.busy = false;
            MoveAnim.onCancel = null;
            renderMap();
            flushPendingRender();
        };
        MoveAnim.onCancel = finish;
        for (const m of movers) {
            const dot = dotElOf(m.id);
            if (!dot) { if (--remain === 0) finish(); continue; }
            runDotAnim(dot, m.path.map(soloAnchor), 90, () => { if (--remain === 0) finish(); });
        }
    }
    /* 道具階段自動略過：輪到我且身上沒有可用道具時，自動送出空清單，
       不讓玩家卡在沒東西可用的道具視窗（結局遮罩同樣受惠） */
    function usableItemCount() {
        const priv = View.priv;
        if (!priv) return 0;
        return priv.items.filter((it) => D.ITEMS[it.itemId] && D.ITEMS[it.itemId].usableInResolution).length;
    }
    function maybeAutoSkipItems() {
        const snap = View.snapshot;
        if (!snap || snap.phase !== 'itemphase' || !View.priv || !View.draft) return;
        if (View.priv.itemBan) return; /* 有禁令要讓玩家看原因，不自動跳 */
        if (View.localSubmittedKey === View.draftKey) return;
        const turn = snap.itemsTurn;
        if (turn && turn.mode === 'sequential' && turn.current !== View.priv.you) return;
        if (usableItemCount() > 0) return;
        submitItems();
        if (View.overlayStep === 1) { View.overlayStep = 2; renderOverlay(); }
    }

    /* ── 渲染 ──────────────────────────────────────────────────── */
    function renderAll() {
        if (!View.snapshot || !View.priv) return;
        if (MoveAnim.busy) { MoveAnim.pendingRender = true; return; }
        resetDraftIfNeeded();
        renderTop();
        renderMap();
        renderPlayers();
        renderAction();
        renderSkill();
        renderBag();
        renderHelp();
        renderAnnounce();
        renderRoundTable();
        renderWar();
        playSnapshotMoves();
        maybeAutoSkipItems();
        maybeOverlay();
        tickTimer();
        applyTabs();
    }

    const PHASE_NAMES = { landing: '落地戰', move: '自由階段', decide: '行動階段', itemphase: '道具階段', resolution: '結算階段', ended: '本局結束' };
    function floorLabel(f) { return f === '1F' ? '1' : f === '2F' ? '2' : f; }

    function renderTop() {
        const snap = View.snapshot;
        const me = myPub();
        const spectating = !!(View.priv && View.priv.spectating);
        const code = (View.session && View.session.code) || View.spectateCode || '----';
        const rb = $('online-room-badge');
        if (rb) rb.textContent = `房號 ${code}・第 ${snap.phase === 'landing' ? 1 : snap.round} 回合`;
        const nm = $('online-status-name');
        if (nm) {
            if (spectating) nm.textContent = '觀戰中';
            else if (me) {
                const seat = snap.players.indexOf(me) + 1;
                nm.textContent = `${me.name}（${seat} 號）`;
            }
        }
        /* 觀戰者沒有個人數值：生命／武力／速度／負重四格直接隱藏，
           不要停在 HTML 預設值（生命 10 等）誤導 */
        for (const id of ['online-hp-num', 'online-status-might', 'online-status-speed', 'online-status-weight']) {
            const n = $(id);
            if (n && n.closest('.lbr-stat')) n.closest('.lbr-stat').style.display = spectating ? 'none' : '';
        }
        const ph = $('online-status-phase');
        if (ph) ph.textContent = PHASE_NAMES[snap.phase] || snap.phase;
        if (me && View.priv) {
            const hp = me.isShadow ? me.shadowHp : me.hp;
            $('online-hp-num').textContent = me.isShadow ? `暗影 ${hp}` : String(hp);
            const g = View.priv.genes;
            $('online-status-might').textContent = String(g.might);
            $('online-status-speed').textContent = String(g.speed);
            const cap = View.priv.capacity == null ? '∞' : View.priv.capacity;
            $('online-status-weight').textContent = `${View.priv.totalItems}/${cap}`;
        }
        const badge = $('online-cheat-badge');
        if (badge) badge.textContent = View.session && View.session.isHost ? '房主' : '';
    }

    /* 倒數計時（依快照 deadline 本地推算） */
    let timerInt = null;
    function tickTimer() {
        const t = $('online-timer');
        if (!t) return;
        const upd = () => {
            const snap = View.snapshot;
            if (!snap || !snap.deadline) { t.textContent = '—'; return; }
            const left = Math.max(0, Math.round((snap.deadline - Date.now()) / 1000));
            t.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
        };
        upd();
        if (!timerInt) timerInt = setInterval(upd, 1000);
    }

    function rectCenter(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
    function rectBorder(r, tx, ty) {
        const c = rectCenter(r);
        const dx = tx - c.x, dy = ty - c.y;
        if (dx === 0 && dy === 0) return c;
        const sx = dx === 0 ? Infinity : (r.w / 2) / Math.abs(dx);
        const sy = dy === 0 ? Infinity : (r.h / 2) / Math.abs(dy);
        const s = Math.min(sx, sy);
        return { x: c.x + dx * s, y: c.y + dy * s };
    }

    function renderMap() {
        const snap = View.snapshot;
        const svg = $('online-map');
        if (!svg) return;
        const parts = [];
        /* ── 像素插畫風剖面場景（F-02）：全部自製 SVG 程式繪製，未用範本圖檔。
         * 夕陽天空＋像素太陽／方塊雲／直升機、建築剖面背板＋中央電梯豎井、
         * 特殊房像素小圖示、房號房名白粗字、爬梯 glyph、玩家小像素人形。
         * 座標沿用 D.MAP_BOXES（viewBox 1245×712）。 */
        const R = (x, y, w, h, fill, extra) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;
        parts.push('<defs>'
            + '<linearGradient id="lbr-sky" x1="0" y1="0" x2="0" y2="1">'
            + '<stop offset="0%" stop-color="#241743"/><stop offset="20%" stop-color="#6d2a50"/>'
            + '<stop offset="34%" stop-color="#e2703a"/><stop offset="48%" stop-color="#8a4433"/>'
            + '<stop offset="66%" stop-color="#2a161c"/><stop offset="100%" stop-color="#0b0709"/>'
            + '</linearGradient>'
            + '<linearGradient id="lbr-room" x1="0" y1="0" x2="0" y2="1">'
            + '<stop offset="0%" stop-color="#263449"/><stop offset="100%" stop-color="#131c2a"/>'
            + '</linearGradient>'
            + '<linearGradient id="lbr-room-sp" x1="0" y1="0" x2="0" y2="1">'
            + '<stop offset="0%" stop-color="#37301c"/><stop offset="100%" stop-color="#1b1710"/>'
            + '</linearGradient>'
            + '<linearGradient id="lbr-room-danger" x1="0" y1="0" x2="0" y2="1">'
            + '<stop offset="0%" stop-color="#3d2126"/><stop offset="100%" stop-color="#1d1216"/>'
            + '</linearGradient>'
            + '<radialGradient id="lbr-spot" cx="50%" cy="50%" r="50%">'
            + '<stop offset="0%" stop-color="#ffffff" stop-opacity=".13"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>'
            + '</radialGradient>'
            + '<pattern id="lbr-dither" width="4" height="4" patternUnits="userSpaceOnUse">'
            + '<rect x="0" y="0" width="1" height="1" fill="#ffffff" opacity=".05"/><rect x="2" y="2" width="1" height="1" fill="#ffffff" opacity=".05"/>'
            + '</pattern>'
            + '<pattern id="lbr-gasdots" width="9" height="9" patternUnits="userSpaceOnUse">'
            + '<rect width="9" height="9" fill="rgba(110,255,110,.06)"/><rect x="1" y="1" width="2" height="2" fill="#7cff7a" opacity=".28"/><rect x="5" y="5" width="2" height="2" fill="#7cff7a" opacity=".2"/>'
            + '</pattern>'
            + '</defs>');
        /* 天空底 + 星點 */
        parts.push(R(0, 0, 1245, 712, 'url(#lbr-sky)'));
        parts.push('<g fill="#ffffff" opacity=".65">'
            + [[30, 18], [210, 10], [420, 22], [640, 12], [905, 20], [1180, 14], [520, 34], [760, 30], [90, 44], [330, 40]]
                .map(([sx, sy]) => R(sx, sy, 2, 2, '#ffffff')).join('') + '</g>');
        /* 像素太陽（左上） */
        {
            const sunRows = [[84, 20, '#ffd97a'], [90, 28, '#ffd97a'], [96, 32, '#ffcf6e'], [102, 34, '#ffb347'], [108, 36, '#f79c4e'], [114, 36, '#f2703a'], [120, 34, '#e85d3d'], [126, 32, '#e85d3d'], [132, 28, '#d94f35'], [138, 20, '#d94f35']];
            parts.push('<g>' + sunRows.map(([sy, hw, col]) => R(150 - hw, sy, hw * 2, 5, col)).join('') + '</g>');
        }
        /* 方塊雲 */
        {
            const cloud = (x, y, col) => `<g fill="${col}" opacity=".85">${R(x, y + 5, 44, 7, col)}${R(x + 7, y, 20, 5, col)}${R(x + 26, y + 2, 16, 4, col)}</g>`;
            parts.push(cloud(56, 24, '#f7a072') + cloud(430, 10, '#e88a68') + cloud(690, 14, '#f7a072'));
        }
        /* 像素直升機（202 停機坪上方） */
        parts.push('<g>'
            + R(1002, 10, 190, 3, '#2b2b33') + R(1090, 13, 4, 6, '#2b2b33')
            + R(1058, 19, 62, 20, '#f5c518') + R(1064, 23, 20, 9, '#12303f') + R(1088, 23, 10, 9, '#1d4e5f')
            + R(1006, 26, 52, 6, '#d9a521') + R(998, 18, 8, 16, '#d9a521') + R(996, 16, 3, 20, '#2b2b33')
            + R(1102, 30, 14, 5, '#b98a1e')
            + R(1066, 39, 3, 4, '#8a6b1c') + R(1110, 39, 3, 4, '#8a6b1c') + R(1054, 43, 70, 3, '#8a6b1c')
            + '</g>');
        /* 地面土壤帶 + 斑點 */
        parts.push(R(0, 703, 1245, 9, '#17100b'));
        parts.push('<g>' + [[40, 706], [180, 708], [300, 705], [520, 707], [700, 708], [900, 706], [1050, 705], [1150, 708]]
            .map(([sx, sy]) => R(sx, sy, 2, 2, '#2e2118')).join('') + '</g>');
        /* 左側瞭望塔剪影 + 圍籬 */
        parts.push('<g fill="#1d1622">'
            + R(264, 512, 60, 7, '#1d1622') + R(272, 519, 44, 30, '#1d1622')
            + R(278, 549, 5, 154, '#1d1622') + R(305, 549, 5, 154, '#1d1622')
            + R(276, 586, 36, 4, '#1d1622') + R(276, 640, 36, 4, '#1d1622')
            + '</g>' + R(284, 526, 12, 10, '#ffd97a', 'opacity=".9"'));
        {
            let fence = '';
            for (let fx = 16; fx <= 232; fx += 24) fence += R(fx, 678, 4, 25, '#241a20');
            fence += R(12, 684, 226, 3, '#241a20') + R(12, 694, 226, 3, '#241a20');
            parts.push('<g>' + fence + '</g>');
        }
        /* 建築背板 + 屋頂線 + 側牆 + 樓層隔板線 */
        parts.push(R(344, 40, 888, 670, '#0d1320', 'stroke="#2b3f58" stroke-width="2"'));
        parts.push(R(344, 40, 888, 7, '#3d5a80'));
        parts.push(R(344, 47, 4, 663, '#223650') + R(1228, 47, 4, 663, '#223650'));
        for (const ly of [129, 199, 271, 343, 417, 489, 560, 632]) parts.push(R(348, ly, 880, 2, '#ffffff', 'opacity=".05"'));
        /* 中央電梯豎井（x 876..940：2F–B5 連續段 + B7 段）+ 電梯廂 */
        {
            const shaft = (y0, y1) => R(876, y0, 64, y1 - y0, '#0a0e16', 'stroke="#26334a" stroke-width="1.5"')
                + R(882, y0, 3, y1 - y0, '#3d5a80') + R(930, y0, 3, y1 - y0, '#3d5a80');
            parts.push(shaft(59, 560) + shaft(633, 703));
            let rungs = '';
            for (let ry = 84; ry < 556; ry += 26) rungs += R(885, ry, 45, 2, '#22314a');
            parts.push('<g>' + rungs + '</g>');
            parts.push(R(907, 59, 2, 241, '#3d5a80')
                + R(900, 279, 16, 4, '#ffd94d')
                + R(888, 286, 40, 46, '#1c2a3f', 'stroke="#c9a227" stroke-width="2"')
                + R(892, 292, 13, 16, '#0e2a38') + R(911, 292, 13, 16, '#0e2a38')
                + R(907, 286, 2, 46, '#c9a227')
                + R(892, 312, 32, 3, '#c9a227', 'opacity=".55"')
                + '<path d="M 904 324 L 908 319 L 912 324 Z" fill="#ffd94d"/>');
        }
        /* 樓層標籤 */
        for (const b of D.FLOOR_BANDS) {
            parts.push(`<text class="lbr-floor-label" x="14" y="${b.y + b.h / 2 + 5}">${esc(b.label)}</text>`);
        }
        /* 連接線；climb 邊另收集梯子位置（去重後畫在房間之上） */
        const ladders = [];
        const climbSeen = new Set();
        for (const e of D.EDGES) {
            const a = D.MAP_BOXES[e.from], b = D.MAP_BOXES[e.to];
            if (!a || !b) continue;
            const ca = rectCenter(a), cb = rectCenter(b);
            const pa = rectBorder(a, cb.x, cb.y), pb = rectBorder(b, ca.x, ca.y);
            const cls = e.type === 'climb' ? 'climb' : e.type === 'link' ? 'link' : '';
            parts.push(`<line class="rm-edge ${cls}" x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}"/>`);
            if (e.type === 'climb') {
                const k = e.from < e.to ? e.from + '>' + e.to : e.to + '>' + e.from;
                if (!climbSeen.has(k)) { climbSeen.add(k); ladders.push([(pa.x + pb.x) / 2, (pa.y + pb.y) / 2]); }
            }
        }
        /* ── 功能房室內場景（F-02 v2）：每間功能房一幅自製 SVG 小場景，
         * 基準座標 52×40（B501 為 84×66），以 transform 等比縮放貼到房間右下。
         * 物件刻意靠右下，左上留給房號／房名／標籤文字。 */
        const SCENE_FLOOR = R(0, 37, 52, 3, '#060a10', 'opacity=".5"');
        const SCENES = {
            '201': [52, 40, () => SCENE_FLOOR
                + [0, 1, 2, 3, 4, 5].map((i) => R(4, 4 + i * 5, 3, 3, '#57e6c9') + R(11, 6 + i * 5, 3, 3, '#f472b6') + R(7, 5 + i * 5, 4, 1, '#5b6b82')).join('')
                + R(20, 34, 30, 3, '#5b6b82') + R(22, 20, 2, 14, '#5b6b82') + R(46, 20, 2, 14, '#5b6b82') + R(20, 18, 30, 2, '#5b6b82')
                + [25, 31, 37, 43].map((tx, i) => R(tx, 22, 4, 12, '#9fb0c3') + R(tx + 1, 27, 2, 6, ['#57e6c9', '#f472b6', '#ffd94d', '#57b6e6'][i]) + R(tx, 20, 4, 2, '#dfe7f2')).join('')],
            '101': [52, 40, () => SCENE_FLOOR
                + R(11, 3, 32, 3, '#5b87a8') + R(14, 6, 26, 16, '#3f6d8e') + R(17, 9, 4, 10, '#5b87a8') + R(14, 17, 26, 2, '#57b6e6')
                + R(16, 22, 3, 15, '#2c4a61') + R(35, 22, 3, 15, '#2c4a61') + R(19, 28, 16, 2, '#2c4a61')
                + R(41, 8, 2, 26, '#5b87a8') + R(41, 13, 3, 1, '#5b87a8') + R(41, 19, 3, 1, '#5b87a8') + R(41, 25, 3, 1, '#5b87a8')
                + R(46, 12, 2, 2, '#bfe6ff') + R(45, 14, 4, 4, '#bfe6ff') + R(46, 18, 2, 1, '#bfe6ff')],
            B101: [52, 40, () => SCENE_FLOOR
                + R(4, 6, 30, 20, '#0e2a38', 'stroke="#39465c" stroke-width="1.5"')
                + '<path d="M7 22 L13 15 L18 19 L24 11 L30 14" stroke="#39d0d8" fill="none" stroke-width="1.6"/>'
                + '<circle cx="27" cy="21" r="3" fill="none" stroke="#7fd4a8" stroke-width="1.2"/>' + R(26, 20, 2, 2, '#7fd4a8')
                + R(17, 26, 4, 2, '#5b6b82') + R(2, 28, 36, 2, '#5b6b82') + R(10, 31, 14, 2, '#39465c')
                + R(40, 8, 10, 26, '#131c2a', 'stroke="#39465c" stroke-width="1.5"')
                + [[42, 12, '#7cff7a'], [46, 12, '#ffd94d'], [42, 18, '#39d0d8'], [46, 18, '#7cff7a'], [42, 24, '#ffd94d'], [46, 24, '#39d0d8']].map(([lx, ly, c]) => R(lx, ly, 2, 2, c)).join('')],
            B105: [52, 40, () => SCENE_FLOOR
                + R(14, 0, 3, 3, '#7fd4a8') + R(24, 0, 3, 3, '#ffd94d') + R(34, 0, 3, 3, '#9fb0c3')
                + '<path d="M10 5 L36 5 L28 17 L18 17 Z" fill="#7fd4a8" opacity=".85"/>'
                + R(20, 17, 6, 5, '#5b6b82')
                + '<path d="M23 22 L35 33 L40 29 L28 20 Z" fill="#39465c"/>'
                + '<path d="M34 32 L42 32 L38 38 Z" fill="#ffd94d"/>'
                + R(28, 34, 16, 5, '#6b5636') + R(28, 34, 16, 2, '#8a6b42')],
            B107: [52, 40, () => SCENE_FLOOR
                + R(3, 4, 46, 30, '#1a2432')
                + R(8, 8, 3, 20, '#c8d4e4') + R(11, 12, 10, 3, '#8fa3c8') + R(13, 15, 3, 5, '#8fa3c8')
                + R(26, 10, 9, 3, '#c8d4e4') + R(27, 13, 3, 6, '#8fa3c8')
                + R(40, 8, 2, 12, '#dfe7f2') + R(39, 20, 4, 4, '#5b4632')
                + R(8, 27, 20, 3, '#8fa3c8') + R(28, 27, 7, 4, '#7a4a2b')
                + R(3, 34, 46, 3, '#5b4632')],
            B202: [52, 40, () => SCENE_FLOOR
                + R(24, 1, 2, 6, '#5b6b82') + R(13, 7, 11, 4, '#dfe7f2') + R(26, 7, 11, 4, '#dfe7f2')
                + '<path d="M15 11 L24 24 L10 24 Z" fill="#ffd97a" opacity=".13"/><path d="M28 11 L37 24 L23 24 Z" fill="#ffd97a" opacity=".13"/>'
                + R(2, 14, 10, 8, '#0e2a38') + '<path d="M3 18 L5 18 L6 15 L8 20 L9 18 L11 18" stroke="#7cff7a" fill="none" stroke-width="1.1"/>'
                + R(44, 3, 8, 8, '#dfe7f2') + R(47, 4, 2, 6, '#ff5a6e') + R(45, 6, 6, 2, '#ff5a6e')
                + R(9, 23, 8, 3, '#dfe7f2') + R(8, 26, 36, 3, '#8fa3c8') + R(20, 24, 20, 2, '#7fd4a8')
                + R(11, 29, 3, 8, '#5b6b82') + R(38, 29, 3, 8, '#5b6b82')],
            B204: [52, 40, () => SCENE_FLOOR
                + R(25, 0, 2, 5, '#5b6b82') + '<path d="M18 5 L34 5 L30 12 L22 12 Z" fill="#ffd94d"/>'
                + '<circle cx="26" cy="14" r="5" fill="#ffd97a" opacity=".25"/>'
                + R(4, 22, 3, 15, '#7a4a2b') + R(4, 28, 8, 2, '#7a4a2b')
                + R(45, 22, 3, 15, '#7a4a2b') + R(40, 28, 8, 2, '#7a4a2b')
                + R(10, 24, 32, 3, '#dfe7f2') + R(24, 27, 4, 10, '#5b4632')
                + R(18, 17, 3, 7, '#2b8a76') + R(28, 22, 8, 2, '#c8d4e4') + R(38, 20, 3, 4, '#f2f5fa')],
            B206: [52, 40, () => SCENE_FLOOR
                + '<circle cx="14" cy="20" r="12" fill="#39465c" stroke="#8fa3c8" stroke-width="2"/>'
                + '<circle cx="14" cy="20" r="7" fill="none" stroke="#8fa3c8" stroke-width="1.5"/>'
                + '<path d="M14 13 L14 27 M7 20 L21 20 M9 15 L19 25" stroke="#8fa3c8" stroke-width="1.5"/>'
                + R(13, 19, 2, 2, '#ffd94d') + R(2, 10, 3, 4, '#5b6b82') + R(2, 26, 3, 4, '#5b6b82')
                + R(30, 32, 9, 4, '#eab308') + R(40, 32, 9, 4, '#f5c518') + R(35, 27, 9, 4, '#eab308') + R(38, 22, 9, 4, '#f5c518')
                + R(47, 18, 2, 2, '#fff3b0')],
            B301: [52, 40, () => SCENE_FLOOR
                + R(4, 4, 2, 34, '#5b4632') + R(46, 4, 2, 34, '#5b4632') + R(4, 16, 44, 2, '#5b4632') + R(4, 28, 44, 2, '#5b4632')
                + R(9, 9, 5, 7, '#7fd4a8') + R(17, 8, 6, 8, '#57b6e6') + R(26, 10, 4, 6, '#f2f5fa') + R(34, 9, 5, 7, '#ffd94d')
                + R(10, 21, 6, 7, '#9fb0c3') + R(20, 20, 5, 8, '#7fd4a8') + R(29, 21, 7, 7, '#57b6e6')
                + R(38, 19, 11, 13, '#dfe7f2') + R(42, 21, 3, 9, '#ff5a6e') + R(40, 24, 7, 3, '#ff5a6e')],
            B304: [52, 40, () => SCENE_FLOOR
                + [0, 1, 2, 3, 4, 5].map((i) => { const ly = 3 + i * 5, off = i % 2 ? 3 : 0; return R(6 + off, ly, 3, 3, '#57e6c9') + R(17 - off, ly, 3, 3, '#f472b6') + R(9, ly + 1, 8, 1, '#5b6b82'); }).join('')
                + R(26, 24, 24, 13, '#131c2a', 'stroke="#39465c" stroke-width="1.5"')
                + R(29, 27, 12, 6, '#0e2a38') + '<path d="M30 31 L34 28 L37 30 L40 29" stroke="#39d0d8" fill="none" stroke-width="1.1"/>'
                + R(44, 27, 2, 2, '#ff5a6e') + R(44, 31, 2, 2, '#7cff7a') + R(30, 34, 8, 1, '#39465c')],
            B403: [52, 40, () => SCENE_FLOOR
                + '<ellipse cx="26" cy="18" rx="11" ry="15" fill="none" stroke="#b07cff" stroke-width="3"/>'
                + '<ellipse cx="26" cy="18" rx="6" ry="10" fill="none" stroke="#57e6c9" stroke-width="2"/>'
                + R(25, 14, 2, 8, '#e9d5ff')
                + R(10, 34, 32, 4, '#39465c') + R(14, 31, 24, 3, '#5b6b82')
                + R(6, 6, 2, 2, '#e9d5ff') + R(45, 10, 2, 2, '#e9d5ff') + R(40, 3, 2, 2, '#57e6c9')],
            B501: [84, 66, () => R(0, 63, 84, 3, '#060a10', 'opacity=".5"')
                + R(41, 0, 2, 8, '#5b6b82') + R(35, 8, 14, 4, '#ffd94d', 'opacity=".85"')
                + WAREHOUSE(2, 18) + WAREHOUSE(46, 18)
                + R(4, 54, 14, 10, '#96754a') + R(22, 56, 12, 8, '#b08954') + R(62, 54, 16, 10, '#7a5f3a')
                + R(4, 58, 14, 2, '#5b4632') + R(62, 58, 16, 2, '#5b4632')],
            B503: [52, 40, () => SCENE_FLOOR
                + R(6, 30, 20, 8, '#5b6b82') + R(10, 25, 13, 6, '#6b7a8c') + R(14, 20, 7, 6, '#7c8ea6')
                + R(19, 13, 3, 7, '#57b6e6') + R(4, 33, 2, 2, '#ffd94d')
                + '<circle cx="33" cy="22" r="5" fill="none" stroke="#22262e" stroke-width="3"/>'
                + R(29, 32, 5, 6, '#9fb0c3') + R(38, 30, 10, 8, '#6b5636') + R(38, 30, 10, 2, '#8a6b42')
                + R(45, 24, 7, 13, '#39465c') + R(44, 22, 9, 2, '#5b6b82')],
            B505: [52, 40, () => SCENE_FLOOR
                + R(11, 20, 8, 4, '#a8894f') + R(8, 24, 14, 14, '#c9a86a')
                + R(27, 22, 7, 4, '#a8894f') + R(24, 26, 13, 12, '#bfa05e')
                + R(18, 9, 6, 3, '#a8894f') + R(15, 12, 12, 11, '#d3b578')
                + R(43, 16, 2, 21, '#a8894f')
                + [0, 1, 2, 3].map((i) => R(40, 8 + i * 4, 3, 3, '#d9b380') + R(45, 10 + i * 4, 3, 3, '#d9b380')).join('')
                + R(4, 38, 22, 2, '#d9b380', 'opacity=".55"')],
            B601: [52, 40, () => SCENE_FLOOR
                + R(4, 9, 44, 2, '#5b4632')
                + [[8, '#2b8a76'], [17, '#7a2b3a'], [26, '#2b8a76'], [35, '#8a6b1c']].map(([bx, c]) => R(bx, 2, 4, 7, c) + R(bx + 1, 0, 2, 2, c)).join('')
                + [5, 20, 35].map((bx) => R(bx, 18, 13, 19, '#7a4a2b') + R(bx, 23, 13, 2, '#3d2c1c') + R(bx, 30, 13, 2, '#3d2c1c') + R(bx + 1, 18, 11, 2, '#96603a')).join('')],
            B701: [52, 40, () => SCENE_FLOOR
                + R(4, 3, 44, 35, '#1a2432', 'stroke="#39465c" stroke-width="1.5"')
                + [[7, 6], [22, 6], [37, 6], [7, 22], [37, 22]].map(([dx, dy]) => `<rect x="${dx}" y="${dy}" width="12" height="13" fill="#131c2a" stroke="#5b6b82" stroke-width="1.2"/>` + R(dx + 3, dy + 9, 6, 2, '#8fa3c8')).join('')
                + R(20, 25, 15, 7, '#8fa3c8') + R(21, 22, 13, 4, '#dfe7f2') + R(34, 27, 3, 5, '#ffd94d')],
            '202': [44, 30, () => R(0, 27, 44, 3, '#060a10', 'opacity=".5"')
                + R(2, 17, 12, 11, '#6b5636') + R(2, 17, 12, 2, '#8a6b42') + R(16, 21, 10, 7, '#96754a')
                + R(36, 2, 2, 25, '#5b6b82') + '<path d="M38 4 L46 7 L38 10 Z" fill="#f2703a"/>'],
            '102': [30, 30, () => '<path d="M15 3 L28 26 L2 26 Z" fill="#ffd94d" stroke="#0d1420" stroke-width="1.5"/>'
                + R(14, 11, 2, 8, '#0d1420') + R(14, 21, 2, 2, '#0d1420')],
        };
        /* 場景貼附：等比縮放、錨在房間右下（B501 例外用大版面） */
        function sceneG(id, box, wWant) {
            const sc = SCENES[id];
            if (!sc) return '';
            const [bw, bh, draw] = sc;
            let w = wWant || Math.min(58, box.w - 12);
            if (id === 'B501') w = Math.min(100, box.w - 16);
            const h = (w * bh) / bw;
            const sx = box.x + box.w - w - 3;
            const sy = box.y + box.h - h - 1;
            return `<g class="rm-scene" data-scene="${id}" transform="translate(${sx.toFixed(1)} ${sy.toFixed(1)}) scale(${(w / bw).toFixed(3)})">${draw()}</g>`;
        }
        /* 標籤估寬（全形 ≈9.8px、半形 ≈5.6px，字級 9.5）：放得下才畫，不硬編 */
        const tagW = (t) => [...t].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 9.8 : 5.6), 0);
        /* 大倉庫貨架（34×34 版） */
        const WAREHOUSE = (x, y) => R(x, y + 2, 2, 30, '#5b4632') + R(x + 32, y + 2, 2, 30, '#5b4632')
            + R(x, y + 14, 34, 2, '#8a6b42') + R(x, y + 27, 34, 2, '#8a6b42')
            + R(x + 2, y + 7, 7, 7, '#b08954') + R(x + 11, y + 8, 6, 6, '#96754a') + R(x + 20, y + 6, 8, 8, '#b08954') + R(x + 29, y + 8, 5, 6, '#7a5f3a')
            + R(x + 3, y + 20, 8, 7, '#96754a') + R(x + 14, y + 21, 7, 6, '#b08954') + R(x + 24, y + 20, 7, 7, '#7a5f3a');
        /* 空房小裝飾（窗／通風口／管線，依房號雜湊三選一） */
        const emptyDecor = (r, x, y) => {
            const v = (r.id.charCodeAt(0) + r.id.charCodeAt(r.id.length - 1)) % 3;
            if (v === 0) return `<rect x="${x}" y="${y}" width="11" height="11" fill="#101c2c" stroke="#3d5a80" stroke-width="1.5"/>`
                + R(x + 5, y, 1, 11, '#3d5a80') + R(x, y + 5, 11, 1, '#3d5a80');
            if (v === 1) return R(x, y + 1, 12, 2, '#2c3a4f') + R(x, y + 5, 12, 2, '#2c3a4f') + R(x, y + 9, 12, 2, '#2c3a4f');
            return R(x + 1, y, 3, 13, '#33455e') + R(x, y + 5, 5, 3, '#46586e') + R(x + 4, y + 6, 9, 2, '#33455e');
        };
        const me = myPub();
        const reach = snap.phase === 'move' ? reachableSet() : new Map();
        const pathSet = new Set(View.draft ? View.draft.path : []);
        for (const r of D.ROOMS) {
            const box = D.MAP_BOXES[r.id];
            if (!box) continue;
            const cls = [
                'rm-box',
                r.special ? 'special' : '',
                r.laser ? 'danger' : '',
                reach.has(r.id) ? 'reachable' : '',
                pathSet.has(r.id) && me && r.id !== me.roomId ? 'path' : '',
                isGassedRoom(r.id) ? 'gassed' : '',
                me && r.id === me.roomId ? 'here' : '',
            ].join(' ');
            parts.push(`<g data-room="${r.id}">`);
            parts.push(`<rect class="${cls}" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="4"/>`);
            parts.push('<g class="rm-decor">');
            parts.push(`<ellipse cx="${box.x + box.w / 2}" cy="${box.y + 13}" rx="${Math.round(box.w * 0.44)}" ry="13" fill="url(#lbr-spot)"/>`);
            parts.push(R(box.x + 1, box.y + box.h - 6, box.w - 2, 5, '#000000', 'opacity=".32"'));
            if (r.laser) {
                for (const ly of [30, 39, 48]) {
                    parts.push(`<line x1="${box.x + 5}" y1="${box.y + ly}" x2="${box.x + box.w - 5}" y2="${box.y + ly}" stroke="#ff4757" stroke-width="3" opacity=".28"/>`);
                    parts.push(`<line x1="${box.x + 5}" y1="${box.y + ly}" x2="${box.x + box.w - 5}" y2="${box.y + ly}" stroke="#ff8fa3" stroke-width="1.2"/>`);
                }
                parts.push(R(box.x + 1, box.y + 26, 4, 26, '#39465c') + R(box.x + box.w - 5, box.y + 26, 4, 26, '#39465c'));
                parts.push(sceneG('102', box, 30));
            } else if (r.id === '202') {
                parts.push(`<circle cx="${box.x + box.w / 2}" cy="${box.y + 32}" r="17" fill="none" stroke="#ffd94d" stroke-width="2" stroke-dasharray="4 3" opacity=".85"/>`);
                parts.push(`<text class="rm-helipad" x="${box.x + box.w / 2}" y="${box.y + 38}" style="font-size:16px">H</text>`);
                parts.push(sceneG('202', box, 46));
            } else if (SCENES[r.id]) {
                parts.push(sceneG(r.id, box));
            } else if (!r.spawn && !r.helipad) {
                parts.push(emptyDecor(r, box.x + box.w - 17, box.y + 6));
            }
            if (isGassedRoom(r.id)) parts.push(`<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="url(#lbr-gasdots)"/>`);
            parts.push(`<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="url(#lbr-dither)"/>`);
            parts.push('</g>');
            /* 房號＋房名（左上白粗字、深色描邊）＋功能標籤（寬房才放） */
            parts.push(`<text class="rm-pid" x="${box.x + 7}" y="${box.y + 17}">${esc(r.id)}</text>`);
            if (r.name !== '(空房)') parts.push(`<text class="rm-pname${r.special ? ' sp' : ''}" x="${box.x + 7}" y="${box.y + 32}">${esc(r.name)}</text>`);
            if (D.ROOM_TAGS[r.id] && tagW(D.ROOM_TAGS[r.id]) <= box.w - 14) parts.push(`<text class="rm-ptag" x="${box.x + 7}" y="${box.y + 47}">${esc(D.ROOM_TAGS[r.id])}</text>`);
            if (r.spawn) parts.push(`<g class="rm-decor">${R(box.x + box.w - 13, box.y + 5, 2, 12, '#c9a227')}<path d="M ${box.x + box.w - 11} ${box.y + 5} L ${box.x + box.w - 3} ${box.y + 8.5} L ${box.x + box.w - 11} ${box.y + 12} Z" fill="#ffd94d"/></g>`);
            if (r.helipad && r.id !== '202') parts.push(`<text class="rm-helipad" x="${box.x + box.w - 11}" y="${box.y + 15}">H</text>`);
            parts.push(`</g>`);
        }
        const byRoom = new Map();
        for (const p of snap.players) {
            if (!p.roomId) continue;
            /* 自己的棋子跟草稿／預覽走；結算移動動畫中的玩家先停在舊房間 */
            let roomFor = p.roomId;
            if (View.priv && p.id === View.priv.you) roomFor = myDisplayRoom() || p.roomId;
            else if (View.dotOverrideRooms && View.dotOverrideRooms.has(p.id)) roomFor = View.dotOverrideRooms.get(p.id);
            if (!byRoom.has(roomFor)) byRoom.set(roomFor, []);
            byRoom.get(roomFor).push(p);
        }
        const colors = ['#9dff8a', '#60a5fa', '#f2b544', '#f472b6', '#b07cff', '#f87171', '#2dd4bf', '#fbbf24'];
        let ci = 0;
        for (const [roomId, group] of byRoom) {
            const box = D.MAP_BOXES[roomId];
            if (!box) continue;
            group.forEach((p, i) => {
                const mine = View.priv && p.id === View.priv.you;
                const col = mine ? '#9dff8a' : colors[ci++ % colors.length];
                const cx = box.x + box.w / 2 + (i - (group.length - 1) / 2) * 17;
                const base = box.y + box.h - 5;
                const dim = p.isShadow ? 0.45 : 1;
                /* 小像素人形：影子橢圓＋腿＋身體（玩家色）＋頭＋名字首字 */
                parts.push(`<g class="p-dot" data-player="${p.id}" opacity="${dim}">`);
                parts.push(R(cx - 8, base - 3, 16, 3, '#000000', 'opacity=".3"'));
                parts.push(R(cx - 5, base - 9, 4, 6, p.isShadow ? '#05080b' : '#0d1420') + R(cx + 1, base - 9, 4, 6, p.isShadow ? '#05080b' : '#0d1420'));
                parts.push(`<rect x="${cx - 6}" y="${base - 19}" width="12" height="11" fill="${p.isShadow ? '#05080b' : col}"${p.isShadow ? ` stroke="${col}" stroke-width="1.5"` : ' stroke="rgba(0,0,0,.5)" stroke-width="1"'}/>`);
                parts.push(`<rect x="${cx - 4}" y="${base - 27}" width="8" height="8" fill="${p.isShadow ? '#05080b' : '#f0c08a'}"${p.isShadow ? ` stroke="${col}" stroke-width="1"` : ''}/>`);
                parts.push(`<text class="p-label ${p.isShadow ? 'out' : ''}" x="${cx}" y="${base - 11}">${esc(p.name.slice(0, 1))}</text>`);
                parts.push(`</g>`);
            });
        }
        /* 爬梯 glyph（畫在最上層）：細版金梯；若與房號標籤區或有人房間的
         * 棋子區重疊，沿邊界水平移位（±30／±54）找空位，避免壓字壓人。 */
        const labelHit = (x0, y0, x1, y1) => {
            for (const r of D.ROOMS) {
                const b = D.MAP_BOXES[r.id];
                if (!b) continue;
                if (x0 < b.x + 54 && x1 > b.x + 3 && y0 < b.y + 22 && y1 > b.y + 3) return true;
            }
            return false;
        };
        const tokenHit = (x0, y0, x1, y1) => {
            for (const [roomId, group] of byRoom) {
                const b = D.MAP_BOXES[roomId];
                if (!b || !group.length) continue;
                const half = (group.length * 17) / 2 + 12;
                if (x0 < b.x + b.w / 2 + half && x1 > b.x + b.w / 2 - half && y0 < b.y + b.h - 2 && y1 > b.y + b.h - 34) return true;
            }
            return false;
        };
        for (const [lx, ly] of ladders) {
            let px = lx;
            const blocked = (cx) => labelHit(cx - 8, ly - 13, cx + 8, ly + 13) || tokenHit(cx - 8, ly - 13, cx + 8, ly + 13);
            if (blocked(px)) {
                for (const dx of [30, -30, 54, -54]) {
                    if (!blocked(lx + dx)) { px = lx + dx; break; }
                }
            }
            parts.push(`<g class="rm-ladder" transform="translate(${px} ${ly})">`
                + R(-6.5, -12, 2.6, 24, '#e8b923') + R(3.9, -12, 2.6, 24, '#e8b923')
                + R(-6.5, -8, 13, 2.2, '#e8b923') + R(-6.5, -1, 13, 2.2, '#e8b923') + R(-6.5, 6, 13, 2.2, '#e8b923')
                + '</g>');
        }
        svg.innerHTML = parts.join('');

        const fl = $('online-floor-legend');
        if (fl) {
            fl.innerHTML = D.FLOOR_ORDER.map((f) => {
                const gassed = snap.gassedFloors.includes(f);
                const hot = snap.lastGasTally && snap.lastGasTally.floorId === f;
                return `<span class="ls-fl ${gassed ? 'gassed' : ''} ${hot && !gassed ? 'hot' : ''}">${esc(f)}</span>`;
            }).join('');
        }
        const foot = $('online-map-foot');
        if (foot && me && View.priv) {
            const cap = View.priv.capacity == null ? '∞' : View.priv.capacity;
            foot.innerHTML = `你在 <b>${esc(me.roomId)}</b>｜武力 ${View.priv.genes.might}（攻擊 ${View.priv.attack}）・負重 ${View.priv.genes.weight}・速度 ${View.priv.genes.speed}｜負重 ${View.priv.totalItems}/${cap}${me.isShadow ? '｜<b style="color:#f87171">你是暗影</b>' : ''}`;
        }
        const ms = $('online-map-status');
        if (ms && me) {
            const used = View.draft && snap.phase === 'move' ? View.draft.path.length - 1 : 0;
            const head = View.draft && snap.phase === 'move' && View.draft.path.length ? View.draft.path[View.draft.path.length - 1] : me.roomId;
            const left = Math.max(0, (View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed) - used);
            ms.textContent = snap.phase === 'move'
                ? `目前位置：${head}｜剩餘步數：${left}`
                : `目前位置：${me.roomId}`;
        }
    }

    /* 全員分頁（照範本卡片）：編號／名稱／職業／生命／位置／三圍／負重／狀態 */
    function renderPlayers() {
        const snap = View.snapshot;
        const list = $('online-players');
        if (!list) return;
        list.innerHTML = '';
        if (View.hostUi && View.hostUi.setItemsMode) {
            const bar = el('div', 'ls-box');
            const mode = Host.itemsMode;
            bar.innerHTML = `<p>房主設定：道具階段模式（下一回合道具階段生效）</p>
                <div class="ls-row" style="margin-top:6px">
                  <button class="ls-opt ${mode === 'sequential' ? 'on' : ''}" data-imode="sequential">依順位輪流</button>
                  <button class="ls-opt ${mode === 'simultaneous' ? 'on' : ''}" data-imode="simultaneous">全員同時</button>
                </div>`;
            list.appendChild(bar);
        }
        snap.players.forEach((p, i) => {
            const mine = View.priv && p.id === View.priv.you;
            const career = p.career ? D.CAREER_MAP.get(p.career) : null;
            const room = p.roomId ? D.ROOM_MAP.get(p.roomId) : null;
            const roomTxt = p.roomId ? (room && room.name !== '(空房)' ? `${p.roomId} ${room.name}` : p.roomId) : '—';
            const cap = p.capacity == null ? '∞' : p.capacity;
            const wait = snap.waitingFor && snap.waitingFor.includes(p.id);
            const card = el('div', 'lbr-pcard' + (mine ? ' me' : '') + (p.isShadow ? ' dead' : ''));
            card.innerHTML = `<div class="lbr-pcard-head">${p.career ? `<img class="ls-career-img" src="images/careers/${p.career}.webp" alt="" onerror="this.classList.add('noimg')">` : ''}<span>👤 ${i + 1} 號</span><b>${esc(p.name)}</b>${p.isBot ? ' <span class="tag">AI</span>' : ''}${mine ? ' <span class="tag">你</span>' : ''}${(snap.autoPlayers || []).includes(p.id) ? ' <span class="tag">🤖 託管</span>' : ''}</div>
                <div class="lbr-pcard-grid">
                  <span>${career ? `${career.icon} ${esc(career.name)}` : '職業未定'}</span>
                  <span>❤️ 生命 ${p.isShadow ? `暗影 ${p.shadowHp}` : p.hp}</span>
                  <span>📍 位置 ${esc(roomTxt)}</span>
                  <span>武力 ${p.genes ? p.genes.might : '—'}・速度 ${p.genes ? p.genes.speed : '—'}・負重 ${p.itemsCount != null ? p.itemsCount : 0}/${cap}</span>
                  <span>狀態：${p.isShadow ? '🌑 暗影' : '✅ 正常'}${wait ? '（未行動）' : ''}</span>
                </div>`;
            list.appendChild(card);
        });
    }

    function renderAnnounce() {
        if (!View.snapshot) return;
        const blocks = View.snapshot.announce || [];
        let inner;
        if (!blocks.length) {
            inner = '<p class="ls-hint" style="margin:6px 2px">尚無宣讀。</p>';
        } else {
            const html = [];
            for (let i = blocks.length - 1; i >= 0; i--) {
                const b = blocks[i];
                html.push(`<span class="line head">${b.round ? `— 第 ${b.round} 回合 —` : '— 落地戰 —'}${b.title === '判定' || b.title === '落地戰' ? '' : '・' + esc(b.title)}</span>`);
                (b.lines || []).forEach((ln, li) => {
                    const hot = b.verdict && (b.hotLines || []).includes(li);
                    html.push(`<span class="line${hot ? ' hot' : ''}">${esc(ln)}</span>`);
                });
            }
            inner = html.join('');
        }
        for (const id of ['online-broadcast', 'online-broadcast-w']) {
            const box = $(id);
            if (box) { box.innerHTML = inner; box.scrollTop = 0; }
        }
    }

    /* 生命與事件列表（照範本）：列＝落地戰＋逐回合，欄＝各玩家生命＋六類事件 */
    function renderRoundTable() {
        const note = $('online-round-note');
        const scroll = $('online-round-scroll');
        if (!View.snapshot) return;
        const snap = View.snapshot;
        const hist = snap.history || [];
        if (note) note.textContent = hist.length > 1 ? `已結算 ${hist.length - 1} 回合` : '落地戰後開始累積';
        const cats = [['surgery', '手術'], ['fight', '戰鬥'], ['brawl', '亂鬥'], ['shadow', '暗影'], ['gas', '毒氣'], ['bomb', '轟炸']];
        let html = `<div class="ls-row" style="margin-bottom:6px">
            <button class="ls-opt ${View.rtView === 'hp' ? 'on' : ''}" data-rtview="hp">❤️ 生命</button>
            <button class="ls-opt ${View.rtView === 'items' ? 'on' : ''}" data-rtview="items">🎒 道具</button></div>`;
        html += '<table class="ls-rt"><thead><tr><th></th>';
        for (const p of snap.players) html += `<th>${esc(p.name)}</th>`;
        for (const [, label] of cats) html += `<th>${label}</th>`;
        html += '</tr></thead><tbody>';
        const labels = ['落地戰'];
        for (let r = 1; r <= D.TOTAL_ROUNDS; r++) labels.push(`第 ${r} 回合`);
        labels.forEach((label, li) => {
            const row = hist[li];
            html += `<tr><td class="c-ev">${label}</td>`;
            for (const p of snap.players) {
                if (!row) { html += '<td>·</td>'; continue; }
                if (View.rtView === 'items') {
                    const n = row.items ? row.items[p.id] : null;
                    html += `<td>${n == null ? '·' : n + ' 件'}</td>`;
                } else {
                    const v = row.hp ? row.hp[p.id] : null;
                    html += `<td class="c-hp">${v == null ? '·' : v}</td>`;
                }
            }
            for (const [key] of cats) html += `<td>${row && row.events ? esc(row.events[key] || '-') : '-'}</td>`;
            html += '</tr>';
        });
        html += '</tbody></table>';
        if (scroll) scroll.innerHTML = html;
        const scrollW = $('online-round-scroll-w');
        if (scrollW) scrollW.innerHTML = html;
    }

    /* 第 6 分頁「戰況」（窄版）：宣讀＋戰況表的複本容器，由
       renderAnnounce/renderRoundTable 同步寫入，這裡只切換檢視鈕狀態 */
    function renderWar() { /* 內容由 renderAnnounce/renderRoundTable 雙寫 */ }

    /* ── 分頁切換 ──────────────────────────────────────────────── */
    function switchTab(t) {
        View.tab = t;
        applyTabs();
    }
    function applyTabs() {
        const map = { action: 'online-action', skill: 'online-skill', players: 'online-players', bag: 'online-bag', help: 'online-help', war: 'online-war' };
        for (const [k, id] of Object.entries(map)) {
            const n = $(id);
            if (n) n.classList.toggle('hidden', View.tab !== k);
        }
        document.querySelectorAll('#online-tabs [data-tab]').forEach((b) =>
            b.classList.toggle('on', b.getAttribute('data-tab') === View.tab));
    }

    /* ── 技能分頁（第四段：可實際選擇技能與目標，寫入 draft.skillUse）── */
    function renderSkill() {
        const box = $('online-skill');
        if (!box || !View.priv) return;
        const priv = View.priv;
        const snap = View.snapshot;
        const c = priv.career ? D.CAREER_MAP.get(priv.career) : null;
        if (!c) { box.innerHTML = '<p class="ls-hint">尚無職業。</p>'; return; }
        const d = View.draft;
        const me = myPub();
        const canAct = snap && (snap.phase === 'move' || snap.phase === 'decide') && !priv.isShadow;
        let html = `<p class="ls-step-title">🎭 我的技能</p><div class="ls-box">
            <p>🎭 職業：<b style="color:${c.color}">${c.icon} ${esc(c.name)}</b></p>`;
        if (priv.phantom) html += '<p class="ls-cost" style="margin-top:6px">🌑 本回合已化為偽影。</p>';
        if (d && d.skillUse) {
            const su = d.skillUse;
            const tgt = su.targetId ? snap.players.find((p) => p.id === su.targetId) : null;
            html += `<p class="ls-cost" style="margin-top:6px">✔ 本回合技能：<b>${esc(su.skill)}</b>${tgt ? ` → ${esc(tgt.name)}` : ''}${su.roomId ? ` @ ${esc(su.roomId)}` : ''}
                <button class="ls-btn sm ghost" data-skill-clear="1">取消</button></p>`;
        }
        for (const s of c.skills || []) {
            const used = (priv.skillUses || {})[s.name] || 0;
            const left = s.limit == null ? null : Math.max(0, s.limit - used);
            html += `<div class="ls-item"><span class="inm">🎴 ${esc(s.name)}</span>${left != null ? `<span class="qty">剩 ${left} 次</span>` : ''}</div>
                <p class="ls-cost" style="margin:-4px 0 8px">${esc(s.desc)}</p>`;
            if (!canAct || s.kind === 'passive' || (left != null && left <= 0) || priv.skillUsedThisRound) continue;
            if (d && d.skillUse) continue;
            if (s.kind === 'phantom') {
                html += `<button class="ls-btn sm ghost" data-skill-phantom="${esc(s.name)}">本回合使用（移動時生效）</button>`;
            } else if (s.kind === 'monitor') {
                html += `<button class="ls-btn sm ghost" data-skill-phantom="${esc(s.name)}">本回合使用（監視起始房間）</button>`;
            } else if (s.kind === 'blockRoom') {
                html += `<div class="ls-row"><select class="ls-select" data-skill-room="${esc(s.name)}" style="flex:1;padding:7px;border-radius:8px;background:#0d1218;border:1px solid #23303f;color:#e8edf3">
                    <option value="">（選要封鎖的房間）</option>${D.BLOCKABLE_ROOMS.map((rid) => { const r = D.ROOM_MAP.get(rid); return `<option value="${rid}">${esc(rid)} ${esc(r ? r.name : '')}</option>`; }).join('')}</select></div>
                    <button class="ls-btn sm ghost" data-skill-dog="${esc(s.name)}">封鎖選定房間</button>`;
            } else if (s.kind === 'remoteControl') {
                const ru = priv.remoteUsed || {};
                const modes = [['gene', '遠程・基因庫'], ['control', '遠程・控制室'], ['genes', '遠程・操作室']];
                html += '<div class="ls-row">' + modes.map(([m, label]) =>
                    `<button class="ls-opt" data-skill-remote="${esc(s.name)}:${m}" ${snap.round < 2 || ru[m] ? 'disabled' : ''}>${label}${ru[m] ? '（已用）' : ''}</button>`).join('') + '</div>'
                    + (snap.round < 2 ? '<p class="ls-cost">第二回合起才能使用遠程控制。</p>' : '');
            } else if (s.kind === 'dog' || s.kind === 'hypnotize') {
                html += `<div class="ls-row"><select class="ls-select" data-skill-room="${esc(s.name)}" style="flex:1;padding:7px;border-radius:8px;background:#0d1218;border:1px solid #23303f;color:#e8edf3">
                    <option value="">（選房間）</option>${D.ROOMS.map((r) => `<option value="${r.id}">${esc(r.id)} ${esc(r.name)}</option>`).join('')}</select></div>`;
                if (s.kind === 'hypnotize') {
                    html += '<div class="ls-row" style="margin-top:4px">' + snap.players.filter((p) => !p.isShadow).map((p) =>
                        `<button class="ls-opt" data-skill-target="${esc(s.name)}:${p.id}">${esc(p.name)}${p.id === priv.you ? '（自己）' : ''}</button>`).join('') + '</div>';
                } else {
                    html += `<button class="ls-btn sm ghost" data-skill-dog="${esc(s.name)}">派獵犬去選定房間</button>`;
                }
            } else {
                /* 同房／全場目標鈕 */
                const targets = s.kind === 'deadBuff'
                    ? snap.players.filter((p) => p.isShadow)
                    : snap.players.filter((p) => p.id !== priv.you && !p.isShadow && me && p.roomId === me.roomId);
                if (targets.length) {
                    html += '<div class="ls-row">' + targets.map((p) =>
                        `<button class="ls-opt" data-skill-target="${esc(s.name)}:${p.id}">${esc(p.name)}</button>`).join('') + '</div>';
                } else {
                    html += '<p class="ls-cost">目前沒有可作用的目標。</p>';
                }
            }
        }
        html += `<button class="ls-btn primary grow" data-oa="goto-action" style="margin-top:10px">回到行動分頁</button>
            <p class="ls-hint" style="margin-top:8px">💡 技能在每回合結算判定時生效（偽影要在移動前選好）；每回合至多使用 1 個技能。</p></div>`;
        box.innerHTML = html;
    }

    /* ── 背包分頁 ──────────────────────────────────────────────── */
    function renderBag() {
        const box = $('online-bag');
        if (!box || !View.priv) return;
        const priv = View.priv;
        const cap = priv.capacity == null ? '∞' : priv.capacity;
        let html = `<p class="ls-step-title">🎒 我的背包</p>
            <p class="ls-hint">🎒 負重：${priv.totalItems} / ${cap}</p>`;
        if (!priv.items.length) {
            html += '<div class="ls-box"><p>📦 背包是空的</p></div>';
        } else {
            html += '<div class="ls-box">';
            for (const it of priv.items) {
                html += `<div class="ls-item"><span class="inm">🎴 ${esc(itemName(it.itemId))}</span><span class="qty">×${it.quantity}</span></div>
                    <p class="ls-cost" style="margin:-4px 0 8px">${esc(D.ITEM_HELP[it.itemId] || '')}</p>`;
            }
            html += '</div>';
        }
        html += '<p class="ls-hint">💡 提示：可以在行動階段到達房間時獲得道具，道具會自動放入背包。部分道具有使用限制，請在道具階段使用。</p>';
        box.innerHTML = html;
    }

    /* ── 解說分頁 ──────────────────────────────────────────────── */
    function renderHelp() {
        const box = $('online-help');
        if (!box) return;
        const t = View.helpTab;
        let html = '<p class="ls-step-title">📖 遊戲解說</p><div class="ls-row">'
            + [['items', '🃏 道具解說'], ['careers', '🎭 職業圖鑑'], ['rooms', '🏠 房間解說'], ['order', '📋 結算順序']]
                .map(([k, l]) => `<button class="ls-opt ${t === k ? 'on' : ''}" data-help="${k}">${l}</button>`).join('') + '</div>';
        if (t === 'items') {
            html += '<div class="ls-box"><h4>🃏 道具圖鑑</h4>';
            for (const [id, it] of Object.entries(D.ITEMS)) {
                html += `<p style="margin-top:6px"><b>🎴 ${esc(it.name)}</b><br><span class="ls-cost">${esc(D.ITEM_HELP[id] || '')}</span></p>`;
            }
            html += '</div>';
        } else if (t === 'careers') {
            html += '<div class="ls-box"><h4>🎭 職業圖鑑</h4>';
            for (const c of D.CAREERS) {
                const desc = (c.skills || []).map((s) => `${s.name}：${s.desc}`).join('；');
                html += `<p style="margin-top:6px"><b style="color:${c.color}">${c.icon} ${esc(c.name)}</b><br><span class="ls-cost">${esc(desc)}</span></p>`;
            }
            html += '</div>';
        } else if (t === 'rooms') {
            html += '<div class="ls-box"><h4>🏠 房間圖鑑</h4>';
            for (const r of D.ROOMS) {
                html += `<p style="margin-top:6px"><b>${esc(r.id)} ${esc(r.name)}</b><br><span class="ls-cost">${esc(D.ROOM_HELP[r.id] || '')}</span></p>`;
            }
            html += '</div>';
        } else {
            html += `<div class="ls-box"><h4>📋 結算順序</h4>
                <p style="margin-top:6px">第一層 判定：貨車衝撞／雷射機關／B202 手術（恰 2 人各 +4）／催眠治療</p>
                <p style="margin-top:6px">第二層：戰鬥（2 人）・亂鬥（3 人以上）／暗影・偽影吸取／吸血鬼吸血／毒氣（投票決定新毒層、同票小號優先、傷害第 1 回合 1 點、第 2 回合起 2 點）</p>
                <p style="margin-top:6px">第三層：病毒交叉感染／毒師遺毒殘響</p>
                <p style="margin-top:6px">飢渴（不算層）：第 ${D.RULES.SUPPLY_FROM_ROUND} 回合起每回合上繳 1 份水＋1 份糧，缺水或缺糧各 −1（第 ${D.RULES.SUPPLY_FROM_ROUND - 1} 回合免繳；餐廳 B204 免繳、生存補給可抵銷）</p>
                <p style="margin-top:6px">道具階段：判定後依順位輪流使用道具（藥片、酒、金條換道具……）</p>
                <p style="margin-top:6px">第四層：火箭筒轟炸（4 點）／毒師生化攻擊</p>
                <p style="margin-top:6px">名次：${esc(D.RULES.RANK_RULE_TEXT)}</p>
                <p class="ls-hint" style="margin-top:8px">💡 提示：腎上腺素與循環回收裝置在行動階段使用；其餘道具在判定宣讀後的道具階段使用。</p></div>`;
        }
        box.innerHTML = html;
    }

    /* ── 結算遮罩（判定 → 道具階段 → 生命值公布，照範本節奏） ── */
    /* 已看過的判定遮罩（同房同回合）記在 sessionStorage：重新整理／重連
       回來不要重彈。值帶房號，重整後比對得上才略過。 */
    function seenOverlayTag(key) {
        const code = View.session ? View.session.code : '';
        return code + ':' + key;
    }
    function loadSeenOverlay() {
        try { return sessionStorage.getItem('ls-seen-overlay') || ''; } catch { return ''; }
    }
    function saveSeenOverlay(key) {
        if (!key) return;
        try { sessionStorage.setItem('ls-seen-overlay', seenOverlayTag(key)); } catch {}
    }

    function maybeOverlay() {
        const snap = View.snapshot;
        if (!snap) return;
        /* 終局：直接收尾——關掉所有前一階段視窗、切到結算分頁看最終排名，
           不再疊判定／道具／生命公告（P0 定版）。 */
        if (snap.phase === 'ended') {
            if (View.overlayStep !== -1) {
                View.overlayStep = -1;
                saveSeenOverlay(View.overlayKey);
                renderOverlay();
                switchTab('action');
            }
            return;
        }
        if (snap.phase !== 'itemphase' && snap.phase !== 'resolution') {
            if (View.overlayStep !== -1) { View.overlayStep = -1; renderOverlay(); }
            return;
        }
        /* 以回合為鍵：itemphase → resolution 不重播遮罩 */
        const key = snap.round + ':res';
        if (View.overlayKey !== key) {
            View.overlayKey = key;
            View.overlayStep = loadSeenOverlay() === seenOverlayTag(key) ? -1 : 0;
        }
        renderOverlay();
    }
    /* ── 判定全屏演出（F-04）：黑底金字、說書人逐步揭示 ──────────
     * 節奏：標題與開場白先行 → 呼吸圓點 → 判定行逐行浮現（一般行
     * 約 0.62 秒一行、毒氣等 hot 行前停頓較久）。點任意處可跳過；
     * prefers-reduced-motion 直接全顯示。所有行都留在 DOM（只是
     * 未揭示的行先透明），揭示進度存 View.cine，輪詢重繪不重播。 */
    function prefersReducedMotion() {
        try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
        catch (_) { return false; }
    }
    function cineStop() {
        if (View.cine && View.cine.timer) { clearTimeout(View.cine.timer); View.cine.timer = null; }
    }
    function cineFinish() {
        const c = View.cine;
        if (!c || c.done) return;
        cineStop();
        c.shown = c.total;
        c.done = true;
        const body = $('online-overlay-body');
        if (body) {
            body.classList.add('lbr-cine-done');
            body.querySelectorAll('.lbr-vline.wait').forEach((n) => { n.classList.remove('wait'); n.classList.add('in'); });
            body.dataset.cineSig = c.key + ':' + c.shown + ':1';
        }
    }
    function cineSchedule() {
        const c = View.cine;
        if (!c || c.done || c.timer) return;
        const hotNext = (c.hot || []).includes(c.shown);
        const delay = c.shown === 0 ? 900 : (hotNext ? 1050 : 620);
        c.timer = setTimeout(() => {
            c.timer = null;
            if (!View.cine || View.cine !== c || View.overlayStep !== 0) return;
            c.shown += 1;
            const body = $('online-overlay-body');
            if (body) {
                const node = body.querySelector(`.lbr-vline[data-li="${c.shown - 1}"]`);
                if (node) { node.classList.remove('wait'); node.classList.add('in'); }
            }
            if (c.shown >= c.total) {
                c.done = true;
                if (body) {
                    body.classList.add('lbr-cine-done');
                    body.dataset.cineSig = c.key + ':' + c.shown + ':1';
                }
                return;
            }
            cineSchedule();
        }, delay);
    }
    function cineCleanup(ov, body) {
        cineStop();
        if (ov) ov.classList.remove('lbr-cinema');
        if (body) { body.classList.remove('lbr-cine-done'); delete body.dataset.cineSig; }
    }

    function renderOverlay() {
        const ov = $('online-overlay');
        const body = $('online-overlay-body');
        if (!ov || !body) return;
        const snap = View.snapshot;
        if (View.overlayStep < 0 || !snap) { ov.classList.add('hidden'); cineCleanup(ov, body); return; }
        const blocks = snap.announce || [];
        const verdict = [...blocks].reverse().find((b) => b.verdict && b.round === snap.round);
        const hpBlock = [...blocks].reverse().find((b) => b.title === '生命值公告' && b.round === snap.round);
        /* 終局：不要再停在「道具階段」殘留視窗，直接跳到生命公布／最終結果 */
        if (View.overlayStep === 1 && snap.phase === 'ended') View.overlayStep = 2;
        ov.classList.remove('hidden');
        if (View.overlayStep === 0) {
            ov.classList.add('lbr-cinema');
            const lines = verdict ? (verdict.lines || []) : [];
            const hot = verdict ? (verdict.hotLines || []) : [];
            const key = View.overlayKey + ':v';
            if (!View.cine || View.cine.key !== key) {
                cineStop();
                const rm = prefersReducedMotion();
                View.cine = {
                    key, total: lines.length, hot,
                    shown: (rm || !lines.length) ? lines.length : 0,
                    done: rm || !lines.length, timer: null,
                };
            }
            const c = View.cine;
            body.classList.toggle('lbr-cine-done', c.done);
            const sig = key + ':' + c.shown + ':' + (c.done ? 1 : 0);
            if (body.dataset.cineSig !== sig) {
                body.dataset.cineSig = sig;
                body.innerHTML = '<div class="lbr-cine-kicker">— 說書人宣讀 —</div>'
                    + `<h3 class="lbr-cine-title">第 ${snap.round} 回合・判定</h3>`
                    + '<p class="lbr-narrate">夜幕低垂，監獄的燈一盞一盞熄滅。說書人翻開命運之頁，緩緩宣讀這一回合的審判……</p>'
                    + '<div class="lbr-dots"><span></span><span></span><span></span></div>'
                    + '<div class="lbr-cine-lines">'
                    + (lines.length
                        ? lines.map((ln, li) => `<p class="lbr-vline${hot.includes(li) ? ' hot' : ''} ${li < c.shown ? 'in' : 'wait'}" data-li="${li}">${esc(ln)}</p>`).join('')
                        : '<p class="lbr-vline in">（無判定資料）</p>')
                    + '</div>'
                    + '<p class="lbr-cine-skip">說書人宣讀中……點任意處可跳過</p>'
                    + '<button class="ls-btn primary grow lbr-cine-next" data-ov="next">下一步 →</button>';
            }
            if (!c.done) cineSchedule();
        } else if (View.overlayStep === 1) {
            cineCleanup(ov, body);
            if (snap.phase === 'itemphase') {
                /* 判定後道具階段：遮罩內直接操作（與行動分頁同一份草稿） */
                body.innerHTML = '<h3>💊 道具階段</h3>'
                    + '<p class="ls-hint">水糧已在結算時使用。藥片每片 +2 生命（最多 10）；腎上腺素下一回合速度 10、每層生命最低保留 1；酒一瓶一瓶喝，擲骰決定效果。</p>'
                    + itemUseControlsHtml()
                    + '<button class="ls-btn primary grow" data-ov="submit-items">送出道具使用</button>';
            } else {
                const sum = snap.summary && snap.summary.round === snap.round ? snap.summary : null;
                const myRow = sum && View.priv ? sum.rows.find((r) => r.id === View.priv.you) : null;
                const evs = myRow ? (myRow.events || []) : [];
                body.innerHTML = '<h3>💊 道具階段</h3>'
                    + (evs.length
                        ? '<p>本回合你的結算紀錄：</p>' + evs.map((e) => `<p class="lbr-vline">${esc(e)}</p>`).join('')
                        : '<p>你沒有可以在這個階段使用的道具。</p>')
                    + '<button class="ls-btn primary grow" data-ov="next">完成</button>';
            }
        } else {
            cineCleanup(ov, body);
            body.innerHTML = `<h3>📢 第 ${snap.round} 回合・生命值公布</h3><p class="ls-hint">本回合結束。公布全員目前的生命值……</p>`
                + (hpBlock ? hpBlock.lines.map((ln) => `<p class="lbr-vline">${esc(ln)}</p>`).join('') : '')
                + `<button class="ls-btn primary grow" data-ov="close">${snap.phase === 'ended' ? '查看最終結果' : '關閉'}</button>`;
        }
    }

    /* ── 行動面板 ──────────────────────────────────────────────── */
    function itemName(id) { return (D.ITEMS[id] && D.ITEMS[id].name) || id; }
    function itemList(ids) { return (ids || []).map(itemName).join('、') || '無'; }
    function submittedNow() {
        const snap = View.snapshot;
        if (!snap || !View.priv) return false;
        const me = snap.players.find((p) => p.id === View.priv.you);
        if (me && me.submitted) return true;
        return View.localSubmittedKey === View.draftKey;
    }

    function renderAction() {
        const panel = $('online-action');
        if (!panel || !View.snapshot || !View.priv) return;
        const snap = View.snapshot;
        const priv = View.priv;
        const me = myPub();
        panel.innerHTML = '';
        if (priv.spectating) {
            panel.appendChild(el('div', 'ls-box', '<p>👁️ <b>觀戰中</b>：你正在旁觀這場對局，只能看不能操作。用上方分頁查看地圖、全員與戰況。</p>'));
            return;
        }
        if (!me) return;

        /* 私人提示（基因庫、即時動作結果…） */
        for (const n of priv.notices || []) {
            panel.appendChild(el('div', 'ls-box info', `<p>${esc(n)}</p>`));
        }
        /* 待回覆的交易 */
        if (priv.pendingTrades && priv.pendingTrades.length) {
            const box = el('div', 'ls-pending');
            let html = '<h4>有人想跟你交換</h4>';
            priv.pendingTrades.forEach((t) => {
                html += `<div class="ls-box" style="margin-bottom:8px">
                    <p><b>${esc(t.fromName)}</b> 想給你 <b>${esc(itemList(t.give))}</b>${t.want.length ? `，換 <b>${esc(itemList(t.want))}</b>` : '（單方贈送）'}</p>
                    <div class="ls-row">
                      <button class="ls-btn sm primary" data-trade-accept="${t.index}">接受</button>
                      <button class="ls-btn sm ghost" data-trade-reject="${t.index}">拒絕</button>
                    </div></div>`;
            });
            box.innerHTML = html;
            panel.appendChild(box);
        }

        if (snap.phase === 'landing') {
            const box = el('div', 'ls-box');
            const land = (snap.announce || []).find((b) => b.title === '落地戰');
            let html = '<h4>— 落地戰 —</h4>';
            for (const ln of (land ? land.lines : [])) html += `<p>${esc(ln)}</p>`;
            html += '<p class="ls-hint">落地戰結束後進入第 1 回合自由階段。</p>';
            box.innerHTML = html;
            if (View.hostUi && View.hostUi.begin) {
                const b = el('button', 'ls-btn primary grow', '開始第 1 回合 →');
                b.onclick = () => View.hostUi.begin();
                box.appendChild(b);
            }
            panel.appendChild(box);
            return;
        }
        if (snap.phase === 'ended') { panel.appendChild(resultBox()); return; }
        if (snap.phase === 'resolution') {
            const box = el('div', 'ls-box', '<p>結算完成，等待房主開始下一回合…</p>');
            if (View.hostUi) {
                const b = el('button', 'ls-btn primary grow', '下一回合 →');
                b.onclick = () => View.hostUi.next();
                box.appendChild(b);
            }
            panel.appendChild(box);
            return;
        }
        if (snap.phase === 'move') panel.appendChild(moveBox());
        else if (snap.phase === 'decide') panel.appendChild(decideBox());
        else if (snap.phase === 'itemphase') panel.appendChild(itemPhaseBox());

        if (['move', 'decide', 'itemphase'].includes(snap.phase)) {
            const auto = (snap.autoPlayers || []).includes(priv.you);
            const ab = el('div', 'ls-box');
            ab.innerHTML = `<p>🤖 託管：${auto ? '<b>已開啟</b>，AI 會代你行動；你手動送出行動時會自動關閉。' : '關閉中。開啟後 AI 會代你完成移動、決定與道具使用。'}</p>`;
            const tb = el('button', 'ls-btn sm ' + (auto ? 'ghost' : 'primary'), auto ? '關閉託管' : '開啟託管 🤖');
            tb.setAttribute('data-oa', 'toggle-auto');
            ab.appendChild(tb);
            panel.appendChild(ab);
        }

        if (View.hostUi && (snap.phase === 'move' || snap.phase === 'decide' || snap.phase === 'itemphase')) {
            const hb = el('div', 'ls-box warn');
            hb.innerHTML = '<p>房主工具：有人遲遲未行動時，可代替未提交者用預設行動推進。</p>';
            const b = el('button', 'ls-btn sm ghost', '代替未提交者推進');
            b.onclick = () => View.hostUi.force();
            hb.appendChild(b);
            panel.appendChild(hb);
        }
    }

    /* 行動分頁・移動（照範本）：鄰房按鈕逐步走＋投毒樓層同面板 */
    function moveBox() {
        const snap = View.snapshot;
        const me = myPub();
        const d = View.draft;
        const stub = myStub();
        const speed = View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed;
        const used = d.path.length - 1;
        const moved = used > 0;
        const left = Math.max(0, speed - used);
        const head = d.path[d.path.length - 1] || me.roomId;
        const box = el('div');
        let html = `<p class="ls-step-title">🗺️ 我的行動</p>
            <p class="ls-hint">本回合起點 ${esc(me.roomId)}・速度 ${speed}</p>
            <button class="ls-btn grow lbr-skill-btn" data-oa="goto-skill">🎭 使用技能 ▶</button>
            <div class="ls-box"><p><b>${esc(head)}</b>（${moved ? `已走 ${used} 步` : '還沒移動，至少要走 1 步'}，剩 ${left} 步）</p>`;
        if (moved) {
            html += `<p class="ls-cost">路徑：${esc(d.path.map((r) => { const rm = D.ROOM_MAP.get(r); return rm && rm.name !== '(空房)' ? r + ' ' + rm.name : r; }).join(' → '))}</p>`;
        }
        if (left > 0 && stub) {
            const opts = { helipad: d.path.length === 1 && stub.helicopter && !stub.isShadow };
            const nbs = E.neighbors(null, stub, head, opts).filter((r) => !d.path.includes(r));
            html += '<p class="ls-cost" style="margin-top:6px">可前往的房間：</p><div class="ls-floor-pick lbr-nb">';
            for (const r of nbs) {
                const rm = D.ROOM_MAP.get(r);
                html += `<button data-nb="${r}" ${MoveAnim.busy ? 'disabled' : ''}>${esc(r)}${rm && rm.name !== '(空房)' ? ' ' + esc(rm.name) : ''}</button>`;
            }
            if (!nbs.length) html += '<span class="ls-cost">沒有可前往的房間</span>';
            html += '</div>';
        }
        html += `<div class="ls-row" style="margin-top:8px">
              <button class="ls-btn ghost sm" data-oa="step-back" ${(!moved && !MoveAnim.busy) ? 'disabled' : ''}>${MoveAnim.busy ? '✕ 取消預覽' : '↶ 退一步'}</button>
              <button class="ls-btn ghost sm" data-oa="reset-path" ${(!moved && !MoveAnim.busy) ? 'disabled' : ''}>⟲ 重新規劃</button>
            </div></div>`;

        /* 投毒樓層（照範本同面板；已中毒樓層不可再投；鈕序照範本 1、2、B1–B7） */
        html += `<div class="ls-box"><h4>☣️ 投毒樓層</h4><div class="ls-floor-pick">`;
        for (const f of ['1F', '2F', ...D.FLOOR_ORDER.slice(2)]) {
            const gassed = snap.gassedFloors.includes(f);
            html += `<button class="${d.gasVote === f ? 'on' : ''}" data-gas="${f}" ${gassed ? 'disabled' : ''}>${esc(floorLabel(f))}${gassed ? ' ☣' : ''}</button>`;
        }
        html += `<button class="${!d.gasVote ? 'on' : ''}" data-gas="">不投</button></div>`;
        html += d.gasVote
            ? `<p class="ls-cost" style="margin-top:6px">✔ 已選投毒 ${esc(floorLabel(d.gasVote))}（送出行動時一併生效）</p>`
            : '<p class="ls-cost" style="margin-top:6px">尚未送出設定（不能停在原地，至少要走 1 步）</p>';
        html += '</div>';

        html += `<div class="ls-actions">
              <button class="ls-btn primary grow" data-oa="submit-move" ${(!moved || MoveAnim.busy) ? 'disabled' : ''}>${submittedNow() ? '更新路徑' : '確定位置'}</button>
            </div>`;
        if (!moved) html += '<p class="ls-cost" style="margin-top:6px">至少要走 1 步才能確定位置：點地圖上可達的房間（會先播放移動預覽）、按上方房間鈕，或用方向鍵走一步。</p>';
        html += '<p class="ls-cost" style="margin-top:6px">按鍵：方向鍵／WASD 逐步移動・Backspace 退一步・Enter 確定位置。</p>';
        if (submittedNow()) html += '<p class="ls-cost" style="margin-top:6px">已提交，等全員完成移動後繼續（仍可改路徑再送一次）。</p>';
        if (snap.waitingFor && snap.waitingFor.length) {
            const names = snap.waitingFor.map((id) => { const p = snap.players.find((x) => x.id === id); return p ? p.name : id; });
            html += `<p class="ls-cost" style="margin-top:6px">等待中：${esc(names.join('、'))}</p>`;
        }
        box.innerHTML = html;
        return box;
    }

    /* 行動階段（判定前）：手術目標／火箭筒／技能摘要／交易。
       道具使用已移到判定後的道具階段（itemPhaseBox）。 */
    function decideBox() {
        const snap = View.snapshot;
        const priv = View.priv;
        const me = myPub();
        const d = View.draft;
        const room = D.ROOM_MAP.get(me.roomId);
        let html = `<p class="ls-step-title">行動階段・抵達 ${esc(me.roomId)}${room && room.name !== '(空房)' ? ' ' + esc(room.name) : ''}</p>`;

        /* 控制室資訊 */
        if (priv.controlInfo) {
            html += `<div class="ls-box"><h4>🖥️ 控制室情報</h4>
                ${priv.controlInfo.players.map((x) => `<p>${esc(x.name)}｜${x.isShadow ? `暗影 ${x.hp}` : '生命 ' + x.hp}｜📍 ${esc(x.roomId || '—')}</p>`).join('')}
                <p class="ls-cost" style="margin-top:6px">目前毒氣樓層：${priv.controlInfo.gassedFloors.length ? priv.controlInfo.gassedFloors.join('、') : '無'}</p></div>`;
        }

        /* 控制室（B101）：毒氣票 1 票算 10 票／為一間房永久解毒 */
        if (me.roomId === 'B101') {
            const cc = d.controlChoice;
            html += `<div class="ls-box"><h4>🖥️ 控制室：選擇本回合操作</h4><div class="ls-row">
                <button class="ls-opt ${cc && cc.mode === 'gas10' ? 'on' : ''}" data-oa="ctrl-gas10">毒氣票 ×10</button>
                <button class="ls-opt ${cc && cc.mode === 'detox' ? 'on' : ''}" data-oa="ctrl-detox">為一間房解毒</button>
              </div>`;
            if (cc && cc.mode === 'detox') {
                html += '<div class="ls-row" style="margin-top:6px">' + D.ROOMS.map((r) =>
                    `<button class="ls-opt sm ${cc.target === r.id ? 'on' : ''}" data-detox="${r.id}">${esc(r.id)}</button>`).join('') + '</div>'
                    + '<p class="ls-cost" style="margin-top:6px">選一間房間永久解毒（立即生效、不公示）。</p>';
            }
            html += '</div>';
        }

        /* 操作室（B304）：立即重配基因（總點數不變、速度至少 1） */
        if (me.roomId === 'B304') {
            const g = d.geneRealloc || priv.genes;
            const total = priv.genes.might + priv.genes.weight + priv.genes.speed;
            const now = g.might + g.weight + g.speed;
            html += `<div class="ls-box"><h4>🧬 操作室：重配基因（合計須為 ${total}，目前 ${now}）</h4>`;
            for (const [k, label] of [['might', '武力'], ['weight', '負重'], ['speed', '速度']]) {
                html += `<div class="ls-row" style="align-items:center;gap:8px;margin-top:4px"><span style="min-width:3em">${label}</span>
                    <button class="ls-btn sm ghost" data-realloc-down="${k}">−</button><b>${g[k]}</b><button class="ls-btn sm ghost" data-realloc="${k}">＋</button></div>`;
            }
            html += '<p class="ls-cost" style="margin-top:6px">送出行動時生效；合計不等於原總點數時不會套用。</p></div>';
        }

        /* 行動階段道具：腎上腺素／循環回收裝置 */
        const has = (id) => priv.items.some((i) => i.itemId === id && i.quantity > 0);
        if (!priv.isShadow && !priv.phantom && (has('adrenaline') || has('recycler'))) {
            html += '<div class="ls-box"><h4>⚡ 行動階段道具</h4><div class="ls-row">';
            if (has('adrenaline')) html += `<button class="ls-opt ${d.adrenaline ? 'on' : ''}" data-oa="use-adrenaline">💉 腎上腺素${d.adrenaline ? '（已排）' : ''}</button>`;
            if (has('recycler')) html += `<button class="ls-opt ${d.useRecycler ? 'on' : ''}" data-oa="use-recycler">♻️ 循環回收裝置${d.useRecycler ? '（已排）' : ''}</button>`;
            html += '</div><p class="ls-cost" style="margin-top:6px">腎上腺素：本回合速度 10、生命最低保留 1。回收裝置：從棄牌堆隨機抽 1 張（棄牌堆現有 ${priv.discardCount || 0} 張）。</p></div>';
        }

        /* 火箭筒 */
        html += '<div class="ls-box"><h4>資源動作</h4>';
        let any = false;
        if (has('rocket_launcher')) {
            any = true;
            html += `<p>火箭筒：選一個房間，結算第四層對裡面每位玩家造成 4 點傷害（修士金鐘罩可擋）。</p>
              <select class="ls-select" data-rocket-select style="width:100%;margin-top:6px;padding:8px;border-radius:8px;background:#0d1218;border:1px solid #23303f;color:#e8edf3">
                <option value="">（不瞄準）</option>`;
            for (const r of D.ROOMS) {
                const n = snap.players.filter((p) => p.roomId === r.id && !p.isShadow).length;
                html += `<option value="${r.id}" ${d.rocketTarget === r.id ? 'selected' : ''}>${esc(r.id)} ${esc(r.name)}${n ? `（${n} 人）` : ''}</option>`;
            }
            html += '</select>';
        }
        if (!any) html += '<p class="ls-cost">沒有可用的資源動作。</p>';
        html += '</div>';

        /* 技能摘要 */
        html += '<div class="ls-box"><h4>🎭 本回合技能</h4>';
        if (d.skillUse) {
            const tgt = d.skillUse.targetId ? snap.players.find((p) => p.id === d.skillUse.targetId) : null;
            html += `<p>✔ 已選：<b>${esc(d.skillUse.skill)}</b>${tgt ? ` → ${esc(tgt.name)}` : ''}${d.skillUse.roomId ? ` @ ${esc(d.skillUse.roomId)}` : ''}</p>`;
        } else {
            html += '<p class="ls-cost">尚未選擇（到技能分頁選）。</p>';
        }
        html += `<button class="ls-btn sm ghost" data-oa="goto-skill">🎭 使用技能 ▶</button></div>`;

        /* 投毒票已在移動步驟設定，這裡只顯示 */
        html += `<div class="ls-box"><h4>☣️ 投毒樓層</h4>
            <p>${d.gasVote ? `✔ 設定已送出・投毒 ${esc(floorLabel(d.gasVote))}` : '本回合沒有投毒（移動步驟未選）'}</p></div>`;

        /* 交易 */
        html += '<div class="ls-box"><h4>交易（可略過）</h4>';
        const others = snap.players.filter((p) => p.id !== priv.you && !p.isShadow);
        if (d.trade) {
            const tgt = snap.players.find((x) => x.id === d.trade.targetId);
            html += `<p>提議：給 <b>${esc(tgt ? tgt.name : '?')}</b> ${esc(itemList(d.trade.give))}${d.trade.want.length ? `，換 ${esc(itemList(d.trade.want))}` : '（單方贈送）'}</p>
              <button class="ls-btn sm ghost" data-oa="clear-trade">取消</button>`;
        } else if (priv.items.length) {
            html += '<div class="ls-row">';
            for (const o of others) html += `<button class="ls-opt" data-trade-with="${o.id}">${esc(o.name)}</button>`;
            html += '</div><p class="ls-cost" style="margin-top:6px">線上版交易：給出你清單的第一項道具；房主可指定回換，真人玩家之間以贈送為主。</p>';
        } else {
            html += '<p class="ls-cost">你沒有東西可以給。</p>';
        }
        html += '</div>';

        html += `<div class="ls-actions"><button class="ls-btn primary grow" data-oa="submit-decide">${submittedNow() ? '更新行動' : '提前行動完'}</button></div>`;
        if (submittedNow()) html += '<p class="ls-cost" style="margin-top:6px">已提交，等全員完成後結算判定（仍可修改再送一次）。</p>';
        if (snap.waitingFor && snap.waitingFor.length) {
            const names = snap.waitingFor.map((id) => { const p = snap.players.find((x) => x.id === id); return p ? p.name : id; });
            html += `<p class="ls-cost" style="margin-top:6px">等待中：${esc(names.join('、'))}</p>`;
        }
        const box = el('div');
        box.innerHTML = html;
        return box;
    }

    /* 道具階段（判定後）：排入要使用的道具並送出 */
    function itemUseControlsHtml() {
        const priv = View.priv;
        const d = View.draft;
        if (priv.itemBan) return `<p class="ls-cost">${esc(priv.itemBan)}。</p>`;
        const usable = priv.items.filter((it) => D.ITEMS[it.itemId] && D.ITEMS[it.itemId].usableInResolution);
        let html = '';
        if (!usable.length) html += '<p class="ls-cost">身上沒有能在這個階段使用的道具。</p>';
        for (const it of usable) {
            const isGold = it.itemId === 'gold_bar';
            const maxUse = it.quantity;
            const n = d.itemUses.filter((u) => u.itemId === it.itemId).length;
            html += `<div class="ls-item${n ? ' on' : ''}">
                <span class="inm"><img class="ls-item-img" src="images/items/${it.itemId}.webp" alt="" onerror="this.classList.add('noimg')"> ${esc(itemName(it.itemId))} ×${it.quantity}${isGold ? '（1 根換 1 樣道具）' : ''}</span>
                <span>
                  <button class="ls-btn sm ghost" data-use-item="${it.itemId}" ${n >= maxUse ? 'disabled' : ''}>${n ? `已排 ${n}` : '排入使用'}</button>
                  ${n ? `<button class="ls-btn sm ghost" data-use-clear="${it.itemId}">清除</button>` : ''}
                </span></div>
                <p class="ls-cost" style="margin:-4px 0 8px">${esc(D.ITEM_HELP[it.itemId] || '')}</p>`;
        }
        if (priv.career === 'bartender' && priv.items.some((i) => i.itemId === 'wine' && i.quantity > 0)) {
            const nb = d.itemUses.filter((u) => u.itemId === 'wine' && u.brew).length;
            html += `<div class="ls-item${nb ? ' on' : ''}">
                <span class="inm">🍸 調製美酒（酒 → 美酒）</span>
                <span><button class="ls-btn sm ghost" data-use-brew="1">${nb ? `已排 ${nb}` : '排入調製'}</button>
                ${nb ? `<button class="ls-btn sm ghost" data-use-clear="wine-brew">清除</button>` : ''}</span></div>`;
            /* 調酒師的酒可指定對象（預設自己） */
            const snap = View.snapshot;
            if (snap) {
                html += '<p class="ls-cost" style="margin:2px 0 4px">🍷 酒的使用對象：</p><div class="ls-row">'
                    + snap.players.filter((p) => !p.isShadow).map((p) =>
                        `<button class="ls-opt ${(!d.wineTarget && p.id === priv.you) || d.wineTarget === p.id ? 'on' : ''}" data-wine-target="${p.id}">${esc(p.name)}${p.id === priv.you ? '（自己）' : ''}</button>`).join('') + '</div>';
            }
        }
        return html;
    }

    function itemPhaseBox() {
        const snap = View.snapshot;
        const priv = View.priv;
        const box = el('div');
        const turn = snap.itemsTurn;
        let html = `<p class="ls-step-title">💊 道具階段</p><div class="ls-box">`;
        if (turn && turn.mode === 'sequential') {
            const cur = turn.current ? snap.players.find((p) => p.id === turn.current) : null;
            const total = (turn.order || []).length;
            html += `<p class="ls-hint">判定後依順位輪流使用道具（第 ${(turn.orderIdx || 0) + 1}/${total} 位）。</p>`;
            if (cur && cur.id !== priv.you) {
                html += `<p>⏳ 現在輪到 <b>${esc(cur.name)}</b> 使用道具，請稍候……</p></div>`;
                box.innerHTML = html;
                return box;
            }
            html += `<p class="ls-hint">輪到你了！藥片每片 +2 生命（最多 10）；酒擲骰決定效果；金條 1 根換所在房間庫存 1 樣道具。送出後換下一位。</p>
            ${itemUseControlsHtml()}
            <div class="ls-actions"><button class="ls-btn primary grow" data-oa="submit-items">送出並換下一位</button></div></div>`;
            box.innerHTML = html;
            return box;
        }
        html += `<p class="ls-hint">水糧已在結算時使用。藥片每片 +2 生命（最多 10）；酒一瓶一瓶喝，擲骰決定效果。</p>
            ${itemUseControlsHtml()}
            <div class="ls-actions"><button class="ls-btn primary grow" data-oa="submit-items">${submittedNow() ? '更新道具使用' : '送出道具使用'}</button></div>`;
        if (submittedNow()) html += '<p class="ls-cost" style="margin-top:6px">已提交，等全員完成後公布生命值（仍可修改再送一次）。</p>';
        if (snap.waitingFor && snap.waitingFor.length) {
            const names = snap.waitingFor.map((id) => { const p = snap.players.find((x) => x.id === id); return p ? p.name : id; });
            html += `<p class="ls-cost" style="margin-top:6px">等待中：${esc(names.join('、'))}</p>`;
        }
        html += '</div>';
        box.innerHTML = html;
        return box;
    }

    function submitItems() {
        const d = View.draft;
        if (!d) return;
        const uses = d.itemUses.map((u) => (u.itemId === 'wine' && d.wineTarget && !u.brew)
            ? Object.assign({}, u, { targetId: d.wineTarget })
            : u);
        View.onSubmit && View.onSubmit('items', { itemUses: uses });
        View.localSubmittedKey = View.draftKey;
        renderAction();
        renderOverlay();
    }

    function resultBox() {
        const res = View.snapshot.result;
        const box = el('div');
        if (!res) { box.innerHTML = '<p class="ls-hint">本局結束。</p>'; return box; }
        const achName = (id) => {
            const a = (D.ACHIEVEMENTS || []).find((x) => x.id === id);
            return a ? a.name : id;
        };
        let html = `<div class="ls-box"><h4>${esc(res.reasonText || '本局結束')}</h4>`;
        html += `<p class="ls-cost">${esc(D.RULES.RANK_RULE_TEXT)}。</p>`;
        for (const r of res.ranking) {
            const mine = View.priv && r.id === View.priv.you;
            const hpText = r.isShadow ? '暗影'
                : (r.goldBars > 0 && r.effHp != null
                    ? `HP ${r.hp}＋金條 ${r.goldBars} 根＝有效生命 ${r.effHp}`
                    : 'HP ' + r.hp);
            html += `<p>${r.rank}. <b>${esc(r.name)}</b>${r.isBot ? ' <span class="tag">BOT</span>' : ''}${mine ? ' <span class="tag">你</span>' : ''}｜${hpText}｜分數 ${r.score}${r.achievements && r.achievements.length ? `<br><span class="ls-cost">成就：${esc(r.achievements.map(achName).join('、'))}</span>` : ''}</p>`;
        }
        html += '</div>';
        box.innerHTML = html;
        return box;
    }

    /* ── 面板事件（委派） ──────────────────────────────────────── */
    function bindOnlineEvents() {
        const panel = $('online-action');
        panel.addEventListener('click', (e) => {
            const t = e.target.closest('button');
            if (!t || t.disabled) return;
            const snap = View.snapshot, priv = View.priv, d = View.draft;
            if (!snap || !priv || !d) return;

            if (t.hasAttribute('data-trade-accept')) { View.onAnswerTrade && View.onAnswerTrade(Number(t.getAttribute('data-trade-accept')), true); return; }
            if (t.hasAttribute('data-trade-reject')) { View.onAnswerTrade && View.onAnswerTrade(Number(t.getAttribute('data-trade-reject')), false); return; }

            const oa = t.getAttribute('data-oa');
            /* 移動預覽播放中：只放行「取消預覽」性質的兩顆鈕，其餘操作一律鎖住 */
            if (MoveAnim.busy && oa !== 'step-back' && oa !== 'reset-path') return;
            if (oa === 'reset-path') { resetPreview(); return; }
            if (oa === 'step-back') { stepBackPreview(); return; }
            if (oa === 'goto-skill') { switchTab('skill'); return; }
            if (oa === 'goto-action') { switchTab('action'); return; }
            if (t.hasAttribute('data-nb')) {
                appendStep(t.getAttribute('data-nb'));
                return;
            }
            if (oa === 'submit-move') {
                if (MoveAnim.busy) return;
                /* 照範本：不能停在原地，至少走 1 步（按鈕在未移動時已 disable，這裡是雙保險） */
                if (d.path.length < 2) { toast('至少要走 1 步，不能停在原地'); return; }
                View.onSubmit && View.onSubmit('move', { path: d.path.slice(), gasVote: d.gasVote, skillUse: d.skillUse });
                View.localSubmittedKey = View.draftKey;
                renderAction();
                return;
            }
            if (oa === 'submit-decide') { submitDecide(); return; }
            if (oa === 'submit-items') { submitItems(); return; }
            if (oa === 'use-adrenaline') { d.adrenaline = !d.adrenaline; renderAction(); return; }
            if (oa === 'use-recycler') { d.useRecycler = !d.useRecycler; renderAction(); return; }
            if (oa === 'toggle-auto') {
                const on = !(snap.autoPlayers || []).includes(priv.you);
                if (View.hostUi && View.hostUi.toggleAuto) View.hostUi.toggleAuto();
                else if (View.onAutoToggle) View.onAutoToggle(on);
                return;
            }
            if (t.hasAttribute('data-wine-target')) {
                d.wineTarget = t.getAttribute('data-wine-target') || null;
                renderAction(); renderOverlay(); return;
            }
            if (t.hasAttribute('data-use-brew')) {
                const owned = (priv.items.find((i) => i.itemId === 'wine') || {}).quantity || 0;
                const usedAll = d.itemUses.filter((u) => u.itemId === 'wine').length;
                if (usedAll >= owned) { toast('沒有更多酒了'); return; }
                d.itemUses.push({ itemId: 'wine', brew: true });
                renderAction(); renderOverlay(); return;
            }
            if (oa === 'ctrl-gas10') { d.controlChoice = { mode: 'gas10' }; renderAction(); return; }
            if (oa === 'ctrl-detox') { d.controlChoice = { mode: 'detox', target: null }; renderAction(); return; }
            if (oa === 'clear-trade') { d.trade = null; renderAction(); return; }
            if (oa === 'instant-recycler') { View.onInstant && View.onInstant({ kind: 'recycler' }); return; }

            if (t.hasAttribute('data-detox')) {
                if (!d.controlChoice) d.controlChoice = { mode: 'detox' };
                d.controlChoice.target = t.getAttribute('data-detox');
                renderAction(); return;
            }
            if (t.hasAttribute('data-gas')) {
                const f = t.getAttribute('data-gas');
                d.gasVote = f || null;
                renderAction(); return;
            }
            if (t.hasAttribute('data-realloc') || t.hasAttribute('data-realloc-down')) {
                const key = t.getAttribute('data-realloc') || t.getAttribute('data-realloc-down');
                const delta = t.hasAttribute('data-realloc') ? 1 : -1;
                const base = d.geneRealloc || Object.assign({}, priv.genes);
                const next = Object.assign({}, base);
                next[key] += delta;
                if (next[key] < 1) { toast('基因單項至少 1'); return; }
                d.geneRealloc = next;
                renderAction(); return;
            }
            if (t.hasAttribute('data-use-item')) {
                const id = t.getAttribute('data-use-item');
                const owned = (priv.items.find((i) => i.itemId === id) || {}).quantity || 0;
                const used = d.itemUses.filter((u) => u.itemId === id).length;
                if (used >= owned) { toast('沒有更多了'); return; }
                d.itemUses.push({ itemId: id });
                renderAction(); renderOverlay(); return;
            }
            if (t.hasAttribute('data-use-clear')) {
                const id = t.getAttribute('data-use-clear');
                if (id === 'wine-brew') d.itemUses = d.itemUses.filter((u) => !(u.itemId === 'wine' && u.brew));
                else d.itemUses = d.itemUses.filter((u) => u.itemId !== id);
                renderAction(); renderOverlay(); return;
            }
            if (t.hasAttribute('data-gold')) {
                View.onInstant && View.onInstant({ kind: 'gold', itemId: t.getAttribute('data-gold') });
                return;
            }
            if (t.hasAttribute('data-trade-with')) {
                const targetId = t.getAttribute('data-trade-with');
                const give = priv.items.length ? [priv.items[0].itemId] : [];
                if (!give.length) { toast('你沒有東西可以給'); return; }
                let want = [];
                if (View.hostUi && global.LS.onlineHostState) {
                    const st = global.LS.onlineHostState;
                    const tgt = st.players.find((x) => x.id === targetId);
                    if (tgt && tgt.items.length) want = [tgt.items[0].itemId];
                }
                d.trade = { targetId, give, want };
                renderAction(); return;
            }
        });
        panel.addEventListener('change', (e) => {
            const t = e.target;
            const d = View.draft;
            if (!d) return;
            if (t.hasAttribute && t.hasAttribute('data-keep')) {
                const idx = Number(t.getAttribute('data-keep'));
                if (t.checked) d.keep.add(idx); else d.keep.delete(idx);
                return;
            }
            if (t.hasAttribute && t.hasAttribute('data-rocket-select')) {
                d.rocketTarget = t.value || null;
            }
        });

        const svg = $('online-map');
        svg.addEventListener('click', (e) => {
            const g = e.target.closest('g[data-room]');
            if (!g) return;
            const snap = View.snapshot;
            if (!snap || snap.phase !== 'move') return;
            const id = g.getAttribute('data-room');
            const me = myPub();
            if (!me) return;
            if (id === me.roomId) {
                if (View.draft && View.draft.path.length > 1) { resetPreview(); return; }
                toast('你就在這個房間'); return;
            }
            const reach = reachableSet();
            if (!reach.has(id)) {
                const full = bfsTo(id, 99);
                if (!full) toast('沒有通路可以過去（可能需要繩索才能上下樓）');
                else toast(`太遠了：最短要走 ${full.length - 1} 步，這回合最多 ${View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed} 步`);
                return;
            }
            const p = bfsTo(id);
            if (!p) { toast('走不過去'); return; }
            /* 先播移動預覽：棋子沿路徑跑到目標格，播完才寫入草稿；
               播放中再點別格＝從起點重算重播（startPreview 會先取消） */
            startPreview(p);
        });

        /* 方向鍵／WASD 逐步移動（與點擊預覽共用同一套 appendStep 動畫） */
        document.addEventListener('keydown', (e) => {
            const scr = $('screen-online');
            if (!scr || scr.classList.contains('hidden')) return;
            const tag = (e.target && e.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
            const snap = View.snapshot;
            if (!snap || snap.phase !== 'move' || !View.draft || !View.priv) return;
            if (View.overlayStep !== -1) return;
            const dirs = {
                ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
                ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
                w: { x: 0, y: -1 }, s: { x: 0, y: 1 }, a: { x: -1, y: 0 }, d: { x: 1, y: 0 },
                W: { x: 0, y: -1 }, S: { x: 0, y: 1 }, A: { x: -1, y: 0 }, D: { x: 1, y: 0 },
            };
            if (dirs[e.key]) {
                if (stepByDirection(dirs[e.key])) e.preventDefault();
                return;
            }
            if (e.key === 'Backspace') { stepBackPreview(); e.preventDefault(); return; }
            if (e.key === 'Enter') {
                const d = View.draft;
                if (!MoveAnim.busy && d.path.length >= 2) {
                    View.onSubmit && View.onSubmit('move', { path: d.path.slice(), gasVote: d.gasVote, skillUse: d.skillUse });
                    View.localSubmittedKey = View.draftKey;
                    renderAction();
                }
            }
        });

        $('btn-online-quit').addEventListener('click', () => {
            if (confirm('離開這個房間？')) {
                LS.onlineGame.leaveCurrent();
            }
        });
        const rt = $('btn-online-round-toggle');
        if (rt) rt.addEventListener('click', () => {
            const sc = $('online-round-scroll');
            const hide = !sc.classList.contains('hidden');
            sc.classList.toggle('hidden', hide);
            rt.textContent = hide ? '▸' : '▾';
        });

        /* 第三段：分頁列／解說子頁／戰況表檢視／結算遮罩 */
        const tabs = $('online-tabs');
        if (tabs) tabs.addEventListener('click', (e) => {
            const b = e.target.closest('[data-tab]');
            if (b) switchTab(b.getAttribute('data-tab'));
        });
        const skillPanel = $('online-skill');
        if (skillPanel) {
            skillPanel.addEventListener('click', (e) => {
                const t = e.target.closest('button');
                if (!t || t.disabled) return;
                const d = View.draft;
                if (t.getAttribute('data-oa') === 'goto-action') { switchTab('action'); return; }
                if (!d) return;
                if (t.hasAttribute('data-skill-clear')) { d.skillUse = null; renderSkill(); renderAction(); return; }
                if (t.hasAttribute('data-skill-phantom')) {
                    d.skillUse = { skill: t.getAttribute('data-skill-phantom') };
                    renderSkill(); renderAction(); return;
                }
                if (t.hasAttribute('data-skill-target')) {
                    const [skill, targetId] = t.getAttribute('data-skill-target').split(':');
                    const prev = d.skillUse && d.skillUse.skill === skill ? d.skillUse : { skill };
                    d.skillUse = Object.assign({}, prev, { skill, targetId });
                    renderSkill(); renderAction(); return;
                }
                if (t.hasAttribute('data-skill-dog')) {
                    const skill = t.getAttribute('data-skill-dog');
                    const sel = skillPanel.querySelector(`[data-skill-room="${skill}"]`);
                    const roomId = sel && sel.value;
                    if (!roomId) { toast('先選房間'); return; }
                    d.skillUse = { skill, roomId };
                    renderSkill(); renderAction(); return;
                }
                if (t.hasAttribute('data-skill-remote')) {
                    const [skill, mode] = t.getAttribute('data-skill-remote').split(':');
                    const su = { skill, remoteMode: mode };
                    if (mode === 'control') su.controlChoice = { mode: 'gas10' };
                    if (mode === 'genes') su.genes = Object.assign({}, View.priv.genes);
                    d.skillUse = su;
                    renderSkill(); renderAction(); return;
                }
            });
            skillPanel.addEventListener('change', (e) => {
                const t = e.target;
                const d = View.draft;
                if (!d || !t.hasAttribute || !t.hasAttribute('data-skill-room')) return;
                const skill = t.getAttribute('data-skill-room');
                const career = View.priv && View.priv.career ? D.CAREER_MAP.get(View.priv.career) : null;
                const def = career ? (career.skills || []).find((s) => s.name === skill) : null;
                if (def && def.kind === 'hypnotize') {
                    const prev = d.skillUse && d.skillUse.skill === skill ? d.skillUse : { skill };
                    d.skillUse = Object.assign({}, prev, { skill, roomId: t.value || undefined });
                }
            });
        }
        const helpPanel = $('online-help');
        if (helpPanel) helpPanel.addEventListener('click', (e) => {
            const b = e.target.closest('[data-help]');
            if (b) { View.helpTab = b.getAttribute('data-help'); renderHelp(); }
        });
        const playersPanel = $('online-players');
        if (playersPanel) playersPanel.addEventListener('click', (e) => {
            const b = e.target.closest('[data-imode]');
            if (b && View.hostUi && View.hostUi.setItemsMode) {
                View.hostUi.setItemsMode(b.getAttribute('data-imode'));
                renderPlayers();
            }
        });
        for (const rsId of ['online-round-scroll', 'online-round-scroll-w']) {
            const roundScroll = $(rsId);
            if (roundScroll) roundScroll.addEventListener('click', (e) => {
                const b = e.target.closest('[data-rtview]');
                if (b) { View.rtView = b.getAttribute('data-rtview'); renderRoundTable(); }
            });
        }
        /* 地圖工具列（範本）：起點／聚焦／房間功能／你的位置／空投／樓上 */
        const mapTools = document.querySelector('.lbr-map-tools');
        if (mapTools) mapTools.addEventListener('click', (e) => {
            const b = e.target.closest('[data-mtool]');
            if (!b) return;
            const snap = View.snapshot;
            const me = myPub();
            const kind = b.getAttribute('data-mtool');
            const svg = $('online-map');
            if (kind === 'focus' || kind === 'start') {
                if (svg) svg.scrollIntoView({ behavior: 'smooth', block: 'center' });
                if (kind === 'start') toast(me ? `本回合起點在 ${me.roomId}（你的目前位置）` : '尚無位置資訊');
            } else if (kind === 'mypos') {
                toast(me ? `你現在在 ${me.roomId}${(D.ROOM_MAP.get(me.roomId) || {}).name ? ' ' + D.ROOM_MAP.get(me.roomId).name : ''}` : '尚無位置資訊');
            } else if (kind === 'roomfn') {
                if (!me) { toast('尚無位置資訊'); return; }
                toast(`${me.roomId}：${D.ROOM_HELP[me.roomId] || '普通房間，沒有特殊功能。'}`);
            } else if (kind === 'airdrop') {
                const n = (snap && snap.airdropCount) || 0;
                const sched = (D.AIRDROP_SCHEDULE || []).map((a) => `R${a.round} ${itemName(a.itemId)}`).join('、');
                toast(n > 0 ? `202 停機坪目前有 ${n} 份空投待領取` : `本回合停機坪尚無空投待領。空投時程：${sched}`);
            } else if (kind === 'upstairs') {
                toast('樓層由上而下：2F、1F、B1、B2、B3、B4、B5、B6、B7；黃色梯子可上下樓（部分需繩索）。');
            }
        });

        const overlay = $('online-overlay');
        if (overlay) overlay.addEventListener('click', (e) => {
            /* 判定演出宣讀中：點按鈕以外的任意處 → 跳過、直接揭示全部 */
            if (View.overlayStep === 0 && View.cine && !View.cine.done && !e.target.closest('[data-ov]')) {
                cineFinish();
                return;
            }
            const t = e.target.closest('button');
            if (!t || t.disabled) return;
            const d = View.draft, priv = View.priv;
            if (t.hasAttribute('data-use-item') && d && priv) {
                const id = t.getAttribute('data-use-item');
                const owned = (priv.items.find((i) => i.itemId === id) || {}).quantity || 0;
                const used = d.itemUses.filter((u) => u.itemId === id).length;
                if (used >= owned) { toast('沒有更多了'); return; }
                d.itemUses.push({ itemId: id });
                renderOverlay(); renderAction(); return;
            }
            if (t.hasAttribute('data-use-clear') && d) {
                const id = t.getAttribute('data-use-clear');
                if (id === 'wine-brew') d.itemUses = d.itemUses.filter((u) => !(u.itemId === 'wine' && u.brew));
                else d.itemUses = d.itemUses.filter((u) => u.itemId !== id);
                renderOverlay(); renderAction(); return;
            }
            if (t.hasAttribute('data-use-brew') && d && priv) {
                const owned = (priv.items.find((i) => i.itemId === 'wine') || {}).quantity || 0;
                const usedAll = d.itemUses.filter((u) => u.itemId === 'wine').length;
                if (usedAll >= owned) { toast('沒有更多酒了'); return; }
                d.itemUses.push({ itemId: 'wine', brew: true });
                renderOverlay(); renderAction(); return;
            }
            const b = e.target.closest('[data-ov]');
            if (!b) return;
            if (b.getAttribute('data-ov') === 'submit-items') { submitItems(); View.overlayStep = 2; renderOverlay(); return; }
            if (b.getAttribute('data-ov') === 'next') { View.overlayStep = Math.min(2, View.overlayStep + 1); renderOverlay(); }
            else { saveSeenOverlay(View.overlayKey); View.overlayStep = -1; renderOverlay(); if (View.snapshot && View.snapshot.phase === 'ended') switchTab('action'); }
        });
    }

    function submitDecide() {
        const priv = View.priv, d = View.draft;
        if (!priv || !d) return;
        View.onSubmit && View.onSubmit('decide', {
            gasVote: d.gasVote,
            rocketTarget: d.rocketTarget,
            trade: d.trade,
            skillUse: d.skillUse,
            controlChoice: d.controlChoice,
            geneRealloc: d.geneRealloc,
            adrenaline: d.adrenaline,
            useRecycler: d.useRecycler,
        });
        View.localSubmittedKey = View.draftKey;
        renderAction();
    }

    /* ═══════════════════════════════════════════════════════════════
     *  房主編排
     * ═══════════════════════════════════════════════════════════════ */
    const FREE_PHASE_MS = 10 * 60 * 1000;   /* 自由階段 10 分鐘（照範本預設） */
    const DECIDE_MS = 3 * 60 * 1000;        /* 行動階段約 3 分鐘（範本實測） */
    const ITEMS_MS = 2 * 60 * 1000;         /* 道具階段（全員同時模式） */
    const ITEM_TURN_MS = 3 * 60 * 1000;     /* 道具階段順位制：每人 3 分鐘（範本實測） */
    const RESOLUTION_TOTAL_MS = 3 * 60 * 1000; /* 結算全程約 3 分鐘（範本實測） */
    const LANDING_MS = 15 * 1000;           /* 落地戰宣讀停留 */
    const Host = {
        session: null, state: null, maps: null,
        phase: 'move', subs: { move: {}, decide: {}, items: {} },
        notices: {}, announce: [], summary: null, history: [],
        deadline: null, roundDeadline: null, landingTimer: null,
        pollTimer: null, resTimer: null, publishing: false,
        verdictAt: 0, pendingSteps: null,
        /* 順位制道具階段與託管 */
        itemsMode: 'sequential', itemsOrder: [], itemsTurnIdx: 0, itemsSteps: [],
        autoPlayers: new Set(), autoFlagged: [],

        humans() { return this.state.players.filter((p) => !p.isBot); },

        async start(session, built) {
            this.session = session;
            this.state = built.state;
            this.maps = built;
            /* 第三段：先落地戰宣讀，再開始第 1 回合 */
            this.phase = 'landing';
            this.subs = { move: {}, decide: {}, items: {} };
            this.notices = {};
            this.summary = null;
            this.announce = [{ round: 0, title: '落地戰', lines: C.landingLines(this.state) }];
            this.history = [C.historyRow(this.state, '落地戰', null)];
            this.deadline = Date.now() + LANDING_MS;
            this.roundDeadline = null;
            this.itemsMode = 'sequential';
            this.itemsOrder = []; this.itemsTurnIdx = 0; this.itemsSteps = [];
            this.autoPlayers = new Set(); this.autoFlagged = [];
            View.session = session;
            View.hostUi = {
                force: () => this.force(),
                next: () => this.nextRound(),
                begin: () => this.beginRound1(),
                toggleAuto: () => this.setAuto(this.state.human.id, !this.autoPlayers.has(this.state.human.id)),
                setItemsMode: (mode) => this.setItemsMode(mode),
            };
            View.onAutoToggle = null;
            View.onSubmit = (phase, payload) => this.receiveLocal(phase, payload);
            View.onInstant = (payload) => this.receiveInstant(this.state.human.id, payload);
            View.onAnswerTrade = (index, accept) => {
                E.answerTrade(this.state, index, accept);
                this.publish();
            };
            global.LS.onlineHostState = this.state;
            await this.publish('playing');
            showScreen('screen-online');
            this.pollTimer = setInterval(() => this.pollActions(), 2000);
            clearTimeout(this.landingTimer);
            this.landingTimer = setTimeout(() => this.beginRound1(), LANDING_MS);
        },

        /* 落地戰結束 → 第 1 回合自由階段 */
        beginRound1() {
            if (this.phase !== 'landing' || !this.state) return;
            clearTimeout(this.landingTimer);
            E.startRound(this.state);
            this.phase = 'move';
            this.subs = { move: {}, decide: {}, items: {} };
            this.roundDeadline = Date.now() + FREE_PHASE_MS;
            this.deadline = this.roundDeadline;
            this.publish();
        },

        myPrivate() {
            return C.buildPrivate(this.state, this.state.human, this.notices[this.state.human.id] || []);
        },

        subBucket() {
            /* 動作 phase 名 'items' 對應 Host 階段名 'itemphase' */
            return this.subs[this.phase === 'itemphase' ? 'items' : this.phase] || {};
        },
        submittedMap() {
            const out = {};
            const sub = this.subBucket();
            for (const p of this.state.players) out[p.id] = !!sub[p.id] || this.autoPlayers.has(p.id);
            return out;
        },
        waitingFor() {
            if (this.phase !== 'move' && this.phase !== 'decide' && this.phase !== 'itemphase') return [];
            const sub = this.subBucket();
            return this.humans().filter((p) => !sub[p.id]).map((p) => p.id);
        },

        async publish(statusOverride) {
            /* 發布中又被呼叫（同一步內連續推進階段）時不可丟棄：
               記下待補發，否則新階段的快照永遠送不出去、畫面卡在舊階段 */
            if (this.publishing) {
                this.publishQueued = true;
                if (statusOverride) this.queuedStatus = statusOverride;
                return;
            }
            this.publishing = true;
            try {
                const snapshot = C.buildSnapshot(this.state, {
                    phase: this.phase,
                    submitted: this.submittedMap(),
                    waitingFor: this.waitingFor(),
                    announce: this.announce.slice(-24),
                    summary: this.summary,
                    history: this.history,
                    deadline: this.deadline,
                    itemsTurn: this.phase === 'itemphase' && this.itemsMode === 'sequential'
                        ? {
                            mode: 'sequential',
                            current: this.itemsOrder[this.itemsTurnIdx] || null,
                            orderIdx: this.itemsTurnIdx,
                            order: this.itemsOrder.slice(),
                        }
                        : (this.phase === 'itemphase' ? { mode: 'simultaneous', current: null, orderIdx: 0, order: [] } : null),
                    autoPlayers: Array.from(this.autoPlayers),
                });
                const privates = {};
                for (const p of this.humans()) {
                    const serverId = this.maps.serverIdByEngineId[p.id];
                    if (serverId) privates[serverId] = C.buildPrivate(this.state, p, this.notices[p.id] || []);
                }
                View.snapshot = snapshot;
                View.priv = this.myPrivate();
                renderAll();
                await LS.onlineNet.hostSnapshot(this.session, snapshot, privates, statusOverride || undefined);
            } catch (e) { /* 網路失敗：本機畫面已更新，下一回合再補送 */ }
            this.publishing = false;
            if (this.publishQueued) {
                this.publishQueued = false;
                const s = this.queuedStatus;
                this.queuedStatus = undefined;
                await this.publish(s);
            }
        },

        receiveLocal(phase, payload) {
            if ((phase === 'items' ? 'itemphase' : phase) !== this.phase) return;
            if (payload.round != null && payload.round !== this.state.round) return;
            const me = this.state.human.id;
            if (phase === 'items' && this.itemsMode === 'sequential' && this.phase === 'itemphase') {
                this.submitItemTurn(me, payload.itemUses);
                return;
            }
            /* 手動操作即取消自己的託管 */
            if ((phase === 'move' || phase === 'decide') && this.autoPlayers.has(me)) this.setAuto(me, false);
            this.subs[phase][me] = payload;
            this.publish();
            this.checkAdvance();
        },

        /* ── 託管（autopilot）：開啟後由 AI 代打該玩家 ─────────────── */
        setAuto(engineId, on) {
            if (on) this.autoPlayers.add(engineId);
            else this.autoPlayers.delete(engineId);
            this.publish();
            this.checkAdvance();
        },
        setItemsMode(mode) {
            if (mode !== 'sequential' && mode !== 'simultaneous') return;
            if (this.phase === 'itemphase') { this.itemsModeNext = mode; return; }   /* 階段進行中不切換，下一回合道具階段生效 */
            this.itemsMode = mode;
            this.publish();
        },
        /* 託管玩家在結算期間暫時標記為 bot，讓 runBots 一併代打 */
        flagAuto() {
            this.autoFlagged = [];
            for (const p of this.state.players) {
                if (!p.isBot && this.autoPlayers.has(p.id)) {
                    p.isBot = true;
                    this.autoFlagged.push(p.id);
                }
            }
        },
        unflagAuto() {
            for (const id of this.autoFlagged) {
                const p = this.state.players.find((x) => x.id === id);
                if (p) p.isBot = false;
            }
            this.autoFlagged = [];
        },
        receiveInstant(engineId, payload) {
            /* 第四段起道具改在道具階段使用，即時動作停用 */
            this.addNotice(engineId, '道具改在判定後的道具階段使用');
            if (engineId === this.state.human.id) toast('道具改在判定後的道具階段使用');
            this.publish();
        },
        addNotice(engineId, msg) {
            (this.notices[engineId] = this.notices[engineId] || []).push(msg);
        },

        async pollActions() {
            let data;
            try { data = await LS.onlineNet.hostActions(this.session); }
            catch { return; }
            this.checkDeadline();
            if (!data || !data.ok || !data.actions || !data.actions.length) return;
            const ids = [];
            let dirty = false;
            for (const a of data.actions) {
                ids.push(a.id);
                const engineId = this.maps.engineIdByServerId[a.playerId];
                if (!engineId) continue;
                if (a.phase === 'autopilot') {
                    this.setAuto(engineId, !!(a.payload && a.payload.on));
                    dirty = true;
                } else if (a.phase === 'items-mode') {
                    if (engineId === this.state.human.id) this.setItemsMode(a.payload && a.payload.mode);
                    dirty = true;
                } else if (a.phase === 'items' && this.phase === 'itemphase' && this.itemsMode === 'sequential') {
                    if (a.payload && a.payload.round === this.state.round) {
                        this.submitItemTurn(engineId, a.payload.itemUses);
                        dirty = true;
                    }
                } else if (a.phase === 'move' || a.phase === 'decide' || a.phase === 'items') {
                    if (a.phase === this.phase && a.payload && a.payload.round === this.state.round) {
                        if ((a.phase === 'move' || a.phase === 'decide') && this.autoPlayers.has(engineId)) this.autoPlayers.delete(engineId);
                        this.subs[a.phase][engineId] = a.payload;
                        dirty = true;
                    }
                } else if (a.phase === 'answer-trade') {
                    E.answerTrade(this.state, a.payload && a.payload.index, !!(a.payload && a.payload.accept));
                    dirty = true;
                }
            }
            try { await LS.onlineNet.hostConsume(this.session, ids); } catch {}
            if (dirty) { this.publish(); this.checkAdvance(); }
            this.checkDeadline();
        },

        /* 計時到點：未提交者以預設行動推進（照範本：時間到照常結算） */
        checkDeadline() {
            const now = Date.now();
            if (this.phase === 'move' && this.roundDeadline && now > this.roundDeadline) this.advanceMove();
            else if (this.phase === 'decide' && this.deadline && now > this.deadline) this.advanceDecide();
            else if (this.phase === 'itemphase' && this.deadline && now > this.deadline) {
                if (this.itemsMode === 'sequential') this.passItemTurn();
                else this.advanceItems();
            }
        },

        allSubmitted() {
            const sub = this.subBucket();
            return this.humans().every((p) => !!sub[p.id] || this.autoPlayers.has(p.id));
        },
        checkAdvance() {
            if (this.phase === 'itemphase' && this.itemsMode === 'sequential') return;   /* 順位制由回合驅動 */
            if (!['move', 'decide', 'itemphase'].includes(this.phase)) return;
            if (!this.allSubmitted()) return;
            if (this.phase === 'move') this.advanceMove();
            else if (this.phase === 'decide') this.advanceDecide();
            else this.advanceItems();
        },
        force() {
            if (this.phase === 'move') this.advanceMove();
            else if (this.phase === 'decide') this.advanceDecide();
            else if (this.phase === 'itemphase') {
                if (this.itemsMode === 'sequential') this.passItemTurn();
                else this.advanceItems();
            }
        },

        advanceMove() {
            this.flagAuto();
            const notices = C.applyMoves(this.state, this.subs.move);
            for (const [pid, lines] of Object.entries(notices)) {
                for (const ln of lines) this.addNotice(pid, ln);
            }
            this.phase = 'decide';
            this.subs.decide = {};
            this.roundDeadline = null;
            this.deadline = Date.now() + DECIDE_MS;
            this.publish();
        },

        advanceDecide() {
            /* 投毒票在移動步驟就先投（照範本自由階段同面板），
               決定步驟沒改票時沿用移動步驟那一票 */
            for (const p of this.humans()) {
                const dSub = this.subs.decide[p.id];
                const mSub = this.subs.move[p.id];
                if (mSub && mSub.gasVote && !(dSub && dSub.gasVote)) {
                    this.subs.decide[p.id] = Object.assign({}, dSub || {}, { gasVote: mSub.gasVote });
                }
            }
            C.applyDecides(this.state, this.subs.decide);
            C.runBots(this.state);
            /* 先只結算判定四層中的一、二、三層與飢渴，道具改判定後使用 */
            const hpBefore = {};
            for (const p of this.state.players) hpBefore[p.id] = p.isShadow ? null : p.hp;
            const steps = E.resolveVerdict(this.state);
            this.pendingSteps = steps;
            this.unflagAuto();
            this.announce.push(C.describeVerdict(this.state, steps, hpBefore));
            this.verdictAt = Date.now();
            this.roundDeadline = null;
            this.beginItems();
        },

        /* 道具階段開始：順位制（預設）逐人輪流，全員同時為房主可切換模式 */
        beginItems() {
            this.phase = 'itemphase';
            this.subs.items = {};
            if (this.itemsModeNext) { this.itemsMode = this.itemsModeNext; this.itemsModeNext = null; }
            if (this.itemsMode === 'simultaneous') {
                this.deadline = this.verdictAt + ITEMS_MS;
                this.publish();
                return;
            }
            this.itemsOrder = this.state.order.filter((id) => {
                const p = this.state.players.find((x) => x.id === id);
                return p && !p.isShadow;
            });
            this.itemsTurnIdx = 0;
            this.itemsSteps = [];
            this.processItemTurn();
        },

        /* 順位制：推進到下一位真人玩家（bot 與託管者自動使用） */
        processItemTurn() {
            while (this.itemsTurnIdx < this.itemsOrder.length) {
                const pid = this.itemsOrder[this.itemsTurnIdx];
                const p = this.state.players.find((x) => x.id === pid);
                if (!p) { this.itemsTurnIdx += 1; continue; }
                if (p.isBot || this.autoPlayers.has(pid)) {
                    const uses = LS.bots.decideItemUses(this.state, p);
                    const step = C.applyItemUse(this.state, p, uses);
                    if (step) this.itemsSteps.push(step);
                    this.itemsTurnIdx += 1;
                    continue;
                }
                this.deadline = Date.now() + ITEM_TURN_MS;
                this.publish();
                return;
            }
            this.finishSequentialItems();
        },

        submitItemTurn(engineId, uses) {
            if (this.phase !== 'itemphase' || this.itemsMode !== 'sequential') return;
            if (this.itemsOrder[this.itemsTurnIdx] !== engineId) return;
            const p = this.state.players.find((x) => x.id === engineId);
            if (!p) return;
            const step = C.applyItemUse(this.state, p, uses || []);
            if (step) this.itemsSteps.push(step);
            this.itemsTurnIdx += 1;
            this.processItemTurn();
        },

        passItemTurn() {
            if (this.phase !== 'itemphase' || this.itemsMode !== 'sequential') return;
            const pid = this.itemsOrder[this.itemsTurnIdx];
            if (pid) this.submitItemTurn(pid, []);
        },

        finishSequentialItems() {
            const steps2 = this.itemsSteps.concat(C.finishItemPhase(this.state));
            this.itemsSteps = [];
            this.completeResolution(steps2);
        },

        advanceItems() {
            const steps2 = C.applyItemPhase(this.state, this.subs.items);
            this.completeResolution(steps2);
        },

        completeResolution(steps2) {
            const allSteps = (this.pendingSteps || []).concat(steps2);
            this.pendingSteps = null;
            /* 第四層宣讀＋生命值公告 */
            this.announce.push(C.describeFinale(this.state, steps2));
            for (const b of C.describeSteps(this.state, steps2)) {
                if (b.title === '生命值公告') this.announce.push(b);
            }
            this.summary = C.summarizeSteps(this.state, allSteps);
            this.history.push(C.historyRow(this.state, `第 ${this.state.round} 回合`, allSteps));
            const end = E.checkEnd(this.state);
            this.phase = end ? 'ended' : 'resolution';
            this.notices = {};
            this.publish(end ? 'ended' : undefined);
            if (!end) {
                /* 結算全程約 3 分鐘：剩餘時間留給生命公布畫面 */
                const remain = Math.max(5000, this.verdictAt + RESOLUTION_TOTAL_MS - Date.now());
                this.deadline = Date.now() + remain;
                clearTimeout(this.resTimer);
                this.resTimer = setTimeout(() => this.nextRound(), remain);
            } else {
                this.deadline = null;
            }
        },

        nextRound() {
            if (this.phase !== 'resolution' || !this.state || this.state.phase === 'ended') return;
            clearTimeout(this.resTimer);
            E.startRound(this.state);
            this.phase = 'move';
            this.subs = { move: {}, decide: {}, items: {} };
            this.notices = {};
            this.roundDeadline = Date.now() + FREE_PHASE_MS;
            this.deadline = this.roundDeadline;
            this.publish();
        },

        stop() {
            clearInterval(this.pollTimer);
            clearTimeout(this.resTimer);
            clearTimeout(this.landingTimer);
            this.pollTimer = null;
        },
    };

    /* ═══════════════════════════════════════════════════════════════
     *  訪客驅動
     * ═══════════════════════════════════════════════════════════════ */
    const Guest = {
        session: null, pollTimer: null,
        enter(session) {
            this.session = session;
            View.session = session;
            View.hostUi = null;
            View.onSubmit = (phase, payload) => {
                LS.onlineNet.sendAction(session, phase, Object.assign({}, payload, { round: View.snapshot ? View.snapshot.round : 0 }))
                    .then(() => toast('已送出'))
                    .catch(() => toast('送出失敗，檢查網路後再試'));
            };
            View.onInstant = (payload) => {
                LS.onlineNet.sendAction(session, 'instant', payload)
                    .then(() => toast('已送出'))
                    .catch(() => toast('送出失敗'));
            };
            View.onAnswerTrade = (index, accept) => {
                LS.onlineNet.sendAction(session, 'answer-trade', { index, accept })
                    .then(() => toast('已回覆'))
                    .catch(() => toast('送出失敗'));
            };
            View.onAutoToggle = (on) => {
                LS.onlineNet.sendAction(session, 'autopilot', { on: !!on })
                    .then(() => toast(on ? '已開啟託管，AI 將代你行動' : '已關閉託管'))
                    .catch(() => toast('送出失敗'));
            };
            /* 不先 showScreen：等第一份真快照進來再切畫面，
               免得先閃過房號 ----／第 1 輪／生命 10 等預設值 */
            this.poll();
            this.pollTimer = setInterval(() => this.poll(), 2500);
        },
        async poll() {
            let data;
            try { data = await LS.onlineNet.fetchState(this.session); }
            catch { return; }
            if (!data || !data.ok) return;
            if (data.status === 'lobby' || data.status === 'setup') {
                /* 被房主退回或房間解散中的狀態交回房間畫面處理 */
                return;
            }
            if (!data.snapshot || !data.private) return;
            if (data.version === View.version && View.snapshot) return;
            View.version = data.version;
            View.snapshot = data.snapshot;
            View.priv = data.private;
            renderAll();
            const scr = $('screen-online');
            if (scr && scr.classList.contains('hidden')) showScreen('screen-online');
        },
        stop() { clearInterval(this.pollTimer); this.pollTimer = null; },
    };

    /* ═══════════════════════════════════════════════════════════════
     *  觀戰驅動（唯讀：無 token 拉公開快照，priv 合成為空殼）
     * ═══════════════════════════════════════════════════════════════ */
    const Spectator = {
        code: null, pollTimer: null,
        enter(code) {
            this.code = code;
            View.session = null;
            View.spectateCode = code; /* 頂欄房號用（session 為 null 時的來源） */
            View.hostUi = null;
            View.onSubmit = () => toast('觀戰中，不能操作');
            View.onInstant = () => toast('觀戰中，不能操作');
            View.onAnswerTrade = () => toast('觀戰中，不能操作');
            View.onAutoToggle = null;
            View.priv = {
                spectating: true, you: null, name: '觀戰者', career: null,
                genes: { might: 0, weight: 0, speed: 0 }, speedNow: 0,
                hp: 0, maxHp: 0, isShadow: false, shadowHp: 0,
                items: [], capacity: null, totalItems: 0, attack: 0,
                pendingDraw: null, skillUses: {}, skillUsedThisRound: false,
                canSurgery: false, phantom: false, remoteUsed: {}, monitorReport: null,
                discardCount: 0, myBlockedRoom: null, hypnotized: false,
                itemBan: '觀戰中', controlInfo: null, pendingTrades: [],
                myRoomPool: [], usedPileCount: 0, notices: [],
            };
            /* 同 Guest：等第一份快照再切畫面，不閃預設值 */
            this.poll();
            this.pollTimer = setInterval(() => this.poll(), 2500);
        },
        async poll() {
            let data;
            try { data = await LS.onlineNet.spectate(this.code); }
            catch { return; }
            if (!data || !data.ok || !data.snapshot) return;
            if (data.version === View.version && View.snapshot) return;
            View.version = data.version;
            View.snapshot = data.snapshot;
            renderAll();
            const scr = $('screen-online');
            if (scr && scr.classList.contains('hidden')) showScreen('screen-online');
        },
        stop() { clearInterval(this.pollTimer); this.pollTimer = null; },
    };

    /* ── 對外入口（online.js 呼叫） ────────────────────────────── */
    LS.onlineGame = {
        View,
        enterHost(session, built) { Guest.stop(); Spectator.stop(); View.spectateCode = null; View.draft = null; View.draftKey = ''; View.localSubmittedKey = ''; return Host.start(session, built); },
        enterGuest(session) { Host.stop(); Spectator.stop(); View.spectateCode = null; View.draft = null; View.draftKey = ''; View.localSubmittedKey = ''; View.version = -1; Guest.enter(session); },
        enterSpectator(code) { Host.stop(); Guest.stop(); View.draft = null; View.draftKey = ''; View.localSubmittedKey = ''; View.version = -1; Spectator.enter(code); },
        leaveCurrent() {
            Host.stop();
            Guest.stop();
            Spectator.stop();
            global.LS.onlineHostState = null;
            if (LS.onlineNet && View.session) {
                LS.onlineNet.leave(View.session).catch(() => {});
                LS.onlineNet.clearSession();
            }
            View.session = null; View.snapshot = null; View.priv = null; View.version = -1;
            try {
                const u = new URL(global.location.href);
                u.searchParams.delete('room');
                global.history.replaceState(null, '', u);
            } catch {}
            if (LS.onlineLobby) LS.onlineLobby.showTitle();
        },
        bindEvents: bindOnlineEvents,
        _host: Host, _guest: Guest,
    };
})(typeof window !== 'undefined' ? window : globalThis);
