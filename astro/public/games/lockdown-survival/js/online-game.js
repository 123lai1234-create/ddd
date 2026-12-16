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
            /* 第三段：生命與事件歷史表（落地戰＋逐輪）與階段截止時間 */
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
                : p.hypnotized ? '被催眠，本輪不能使用道具'
                : p.cursedNoItems ? '詛咒：本輪只能使用金條換生命'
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
            biochem: '生化攻擊', truck: '貨車衝撞', laser: '激光機關',
            infection: '病毒／遺毒', gene_fx: '基因',
        };
        for (const s of steps) {
            const c = s.content || {};
            const lines = [];
            switch (s.step) {
                case 'operating_room': {
                    for (const h of c.heals || []) lines.push(`🏥 B202 手術室雙人手術：${name(h.target)} 回復 ${h.amount} 點生命`);
                    if (!lines.length) lines.push(c.count >= 3 ? 'B202 手術室有 3 人以上，不手術、直接亂鬥' : '本輪沒有手術發生');
                    break;
                }
                case 'truck': {
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 被貨車衝撞 −${v}`);
                    if (!lines.length) lines.push('本輪沒有人被貨車衝撞');
                    break;
                }
                case 'laser': {
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 激光機關 −${v}`);
                    if (!lines.length) lines.push('本輪沒有人觸發激光機關');
                    break;
                }
                case 'infection': {
                    for (const [pid, v] of Object.entries(c.virusDamaged || {})) if (v > 0) lines.push(`${name(pid)} 病毒交叉感染 −${v}`);
                    for (const [pid, v] of Object.entries(c.poisonDamaged || {})) if (v > 0) lines.push(`${name(pid)} 毒師遺毒殘響 −${v}`);
                    if (!lines.length) lines.push('本輪沒有病毒感染或遺毒殘響');
                    break;
                }
                case 'gene_fx': {
                    for (const e of c.effects || []) lines.push(e.text);
                    if (!lines.length) lines.push('本輪沒有基因變化');
                    break;
                }
                case 'skills': {
                    for (const e of c.effects || []) lines.push(e.text);
                    if (!lines.length) lines.push('本輪沒有人使用技能');
                    break;
                }
                case 'biochem': {
                    for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) lines.push(`${name(pid)} 生化攻擊受傷 −${v}`);
                    for (const pb of c.paybacks || []) lines.push(`${name(pb.warlock)} 加倍奉還 +${pb.amount}`);
                    if (!lines.length) lines.push('本輪沒有生化攻擊');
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
                        if (v.exempt) lines.push(`${name(pid)} 本輪免繳水糧`);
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

    /* 判定宣讀（範本四層）：第一層 貨車衝撞／激光機關／手術／催眠治療 →
       第二層 戰鬥／亂鬥／暗影・偽影／吸血鬼／毒氣 → 第三層 病毒交叉感染／
       毒師遺毒殘響 → 飢渴 →（道具階段後）第四層轟炸／生化另行宣讀。 */
    function describeVerdict(state, steps) {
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
        items.push('激光機關 ' + (laserHit.length ? laserHit.join('、') : '沒有人觸發激光'));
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
        items.push('本輪成為暗影 ' + (newShadows.length ? newShadows.join('、') : '沒有'));
        const rev = ((by.revival || {}).revived || []).map(name);
        items.push('本輪復活 ' + (rev.length ? rev.join('、') : '沒有'));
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
        lines.push('轟炸 ' + ((rk.bombedRooms || []).length ? (rk.bombedRooms || []).map(room).join('、') + (bombHit.length ? '；' + bombHit.join('、') : '') : '本輪沒有轟炸'));
        const bc = by.biochem || {};
        const bcHit = Object.entries(bc.damaged || {}).filter(([, v]) => v > 0).map(([pid, v]) => `${name(pid)} −${v}`);
        lines.push('生化攻擊 ' + (bcHit.length ? bcHit.join('、') : '本輪沒有生化攻擊'));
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
                for (const [pid, v] of Object.entries(c.damaged || {})) if (v > 0) push(pid, `激光 −${v}`);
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
        overlayKey: '',         /* 結算遮罩已播到哪一輪 */
        overlayStep: -1,        /* -1 關閉；0 判定 1 道具階段 2 生命公布 */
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
        /* 同一輪換階段時，移動步驟投的毒票帶進新草稿（顯示與預設沿用） */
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

    /* ── 渲染 ──────────────────────────────────────────────────── */
    function renderAll() {
        if (!View.snapshot || !View.priv) return;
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
        maybeOverlay();
        tickTimer();
        applyTabs();
    }

    const PHASE_NAMES = { landing: '落地戰', move: '自由階段', decide: '行動階段', itemphase: '道具階段', resolution: '結算階段', ended: '本局結束' };
    function floorLabel(f) { return f === '1F' ? '1' : f === '2F' ? '2' : f; }

    function renderTop() {
        const snap = View.snapshot;
        const me = myPub();
        const code = View.session && View.session.code ? View.session.code : '----';
        const rb = $('online-room-badge');
        if (rb) rb.textContent = `房號 ${code}・第 ${snap.phase === 'landing' ? 1 : snap.round} 輪`;
        const nm = $('online-status-name');
        if (nm && me) {
            const seat = snap.players.indexOf(me) + 1;
            nm.textContent = `${me.name}（${seat} 號）`;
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
        /* 插畫風天空（夕陽漸層＋太陽＋雲）— 自製 SVG 装飾 */
        parts.push('<defs><linearGradient id="lbr-sky" x1="0" y1="0" x2="0" y2="1">'
            + '<stop offset="0%" stop-color="#2b1b4a"/><stop offset="55%" stop-color="#7c2d52"/><stop offset="100%" stop-color="#e2703a"/>'
            + '</linearGradient></defs>');
        parts.push('<rect x="0" y="0" width="1568" height="118" fill="url(#lbr-sky)" rx="8"/>');
        parts.push('<circle cx="1420" cy="52" r="26" fill="#ffd97a" opacity="0.9"/>');
        parts.push('<g fill="#ffffff" opacity="0.55"><ellipse cx="240" cy="42" rx="52" ry="13"/><ellipse cx="282" cy="34" rx="36" ry="11"/><ellipse cx="1050" cy="30" rx="44" ry="11"/><ellipse cx="1086" cy="24" rx="28" ry="9"/></g>');
        for (const b of D.FLOOR_BANDS) {
            parts.push(`<rect x="0" y="${b.y - 6}" width="1568" height="${b.h + 6}" fill="rgba(255,255,255,.015)" rx="6"/>`);
            parts.push(`<text x="14" y="${b.y + b.h / 2 + 5}" fill="#6b7a8c" font-size="15" font-weight="700">${esc(b.label)}</text>`);
        }
        for (const e of D.EDGES) {
            const a = D.MAP_BOXES[e.from], b = D.MAP_BOXES[e.to];
            if (!a || !b) continue;
            const ca = rectCenter(a), cb = rectCenter(b);
            const pa = rectBorder(a, cb.x, cb.y), pb = rectBorder(b, ca.x, ca.y);
            const cls = e.type === 'climb' ? 'climb' : e.type === 'link' ? 'link' : '';
            parts.push(`<line class="rm-edge ${cls}" x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}"/>`);
        }
        const me = myPub();
        const reach = snap.phase === 'move' ? reachableSet() : new Map();
        const pathSet = new Set(View.draft ? View.draft.path : []);
        for (const r of D.ROOMS) {
            const box = D.MAP_BOXES[r.id];
            if (!box) continue;
            const c = rectCenter(box);
            const cls = [
                'rm-box',
                r.special ? 'special' : '',
                reach.has(r.id) ? 'reachable' : '',
                pathSet.has(r.id) && me && r.id !== me.roomId ? 'path' : '',
                isGassedRoom(r.id) ? 'gassed' : '',
                me && r.id === me.roomId ? 'here' : '',
            ].join(' ');
            parts.push(`<g data-room="${r.id}">`);
            parts.push(`<rect class="${cls}" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="7"/>`);
            const label = r.name === '(空房)' ? r.id : `${r.id} ${r.name}`;
            const fs = label.length > 7 ? 12 : 14;
            parts.push(`<text class="rm-label" x="${c.x}" y="${c.y - 2}" style="font-size:${fs}px">${esc(label)}</text>`);
            if (D.ROOM_TAGS[r.id]) parts.push(`<text class="rm-tag" x="${c.x}" y="${c.y + 16}">${esc(D.ROOM_TAGS[r.id])}</text>`);
            if (r.helipad) parts.push(`<text class="rm-helipad" x="${box.x + box.w - 12}" y="${box.y + 14}">H</text>`);
            if (r.id === '202') parts.push(`<text class="rm-heli" x="${box.x + 16}" y="${box.y + 18}">🚁</text>`);
            parts.push(`</g>`);
        }
        const byRoom = new Map();
        for (const p of snap.players) {
            if (!p.roomId) continue;
            if (!byRoom.has(p.roomId)) byRoom.set(p.roomId, []);
            byRoom.get(p.roomId).push(p);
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
                const cy = box.y + box.h - 13;
                const dim = p.isShadow ? 0.45 : 1;
                parts.push(`<g class="p-dot" data-player="${p.id}">`);
                parts.push(`<circle cx="${cx}" cy="${cy}" r="7" fill="${p.isShadow ? '#05080b' : col}" stroke="${col}" stroke-width="2" opacity="${dim}"/>`);
                parts.push(`<text class="p-label ${p.isShadow ? 'out' : ''}" x="${cx}" y="${cy + 4}" opacity="${dim}">${esc(p.name.slice(0, 1))}</text>`);
                parts.push(`</g>`);
            });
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
            bar.innerHTML = `<p>房主設定：道具階段模式（下一輪道具階段生效）</p>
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
                html.push(`<span class="line head">${b.round ? `— 第 ${b.round} 輪 —` : '— 落地戰 —'}${b.title === '判定' || b.title === '落地戰' ? '' : '・' + esc(b.title)}</span>`);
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

    /* 生命與事件列表（照範本）：列＝落地戰＋逐輪，欄＝各玩家生命＋六類事件 */
    function renderRoundTable() {
        const note = $('online-round-note');
        const scroll = $('online-round-scroll');
        if (!View.snapshot) return;
        const snap = View.snapshot;
        const hist = snap.history || [];
        if (note) note.textContent = hist.length > 1 ? `已結算 ${hist.length - 1} 輪` : '落地戰後開始累積';
        const cats = [['surgery', '手術'], ['fight', '戰鬥'], ['brawl', '亂鬥'], ['shadow', '暗影'], ['gas', '毒氣'], ['bomb', '轟炸']];
        let html = `<div class="ls-row" style="margin-bottom:6px">
            <button class="ls-opt ${View.rtView === 'hp' ? 'on' : ''}" data-rtview="hp">❤️ 生命</button>
            <button class="ls-opt ${View.rtView === 'items' ? 'on' : ''}" data-rtview="items">🎒 道具</button></div>`;
        html += '<table class="ls-rt"><thead><tr><th></th>';
        for (const p of snap.players) html += `<th>${esc(p.name)}</th>`;
        for (const [, label] of cats) html += `<th>${label}</th>`;
        html += '</tr></thead><tbody>';
        const labels = ['落地戰'];
        for (let r = 1; r <= D.TOTAL_ROUNDS; r++) labels.push(`第 ${r} 輪`);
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
        if (priv.phantom) html += '<p class="ls-cost" style="margin-top:6px">🌑 本輪已化為偽影。</p>';
        if (d && d.skillUse) {
            const su = d.skillUse;
            const tgt = su.targetId ? snap.players.find((p) => p.id === su.targetId) : null;
            html += `<p class="ls-cost" style="margin-top:6px">✔ 本輪技能：<b>${esc(su.skill)}</b>${tgt ? ` → ${esc(tgt.name)}` : ''}${su.roomId ? ` @ ${esc(su.roomId)}` : ''}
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
                html += `<button class="ls-btn sm ghost" data-skill-phantom="${esc(s.name)}">本輪使用（移動時生效）</button>`;
            } else if (s.kind === 'monitor') {
                html += `<button class="ls-btn sm ghost" data-skill-phantom="${esc(s.name)}">本輪使用（監視起始房間）</button>`;
            } else if (s.kind === 'blockRoom') {
                html += `<div class="ls-row"><select class="ls-select" data-skill-room="${esc(s.name)}" style="flex:1;padding:7px;border-radius:8px;background:#0d1218;border:1px solid #23303f;color:#e8edf3">
                    <option value="">（選要封鎖的房間）</option>${D.BLOCKABLE_ROOMS.map((rid) => { const r = D.ROOM_MAP.get(rid); return `<option value="${rid}">${esc(rid)} ${esc(r ? r.name : '')}</option>`; }).join('')}</select></div>
                    <button class="ls-btn sm ghost" data-skill-dog="${esc(s.name)}">封鎖選定房間</button>`;
            } else if (s.kind === 'remoteControl') {
                const ru = priv.remoteUsed || {};
                const modes = [['gene', '遠程・基因庫'], ['control', '遠程・控制室'], ['genes', '遠程・操作室']];
                html += '<div class="ls-row">' + modes.map(([m, label]) =>
                    `<button class="ls-opt" data-skill-remote="${esc(s.name)}:${m}" ${snap.round < 2 || ru[m] ? 'disabled' : ''}>${label}${ru[m] ? '（已用）' : ''}</button>`).join('') + '</div>'
                    + (snap.round < 2 ? '<p class="ls-cost">第二輪起才能使用遠程控制。</p>' : '');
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
            <p class="ls-hint" style="margin-top:8px">💡 技能在每輪結算判定時生效（偽影要在移動前選好）；每輪至多使用 1 個技能。</p></div>`;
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
                <p style="margin-top:6px">第一層 判定：貨車衝撞／激光機關／B202 手術（恰 2 人各 +4）／催眠治療</p>
                <p style="margin-top:6px">第二層：戰鬥（2 人）・亂鬥（3 人以上）／暗影・偽影吸取／吸血鬼吸血／毒氣（投票決定新毒層、同票小號優先、傷害第 1 輪 1 點、第 2 輪起 2 點）</p>
                <p style="margin-top:6px">第三層：病毒交叉感染／毒師遺毒殘響</p>
                <p style="margin-top:6px">飢渴（不算層）：缺水或缺糧各 −1（餐廳 B204 免繳、生存補給可抵銷）</p>
                <p style="margin-top:6px">道具階段：判定後依順位輪流使用道具（藥片、酒、金條換道具……）</p>
                <p style="margin-top:6px">第四層：火箭筒轟炸（4 點）／毒師生化攻擊</p>
                <p class="ls-hint" style="margin-top:8px">💡 提示：腎上腺素與循環回收裝置在行動階段使用；其餘道具在判定宣讀後的道具階段使用。</p></div>`;
        }
        box.innerHTML = html;
    }

    /* ── 結算遮罩（判定 → 道具階段 → 生命值公布，照範本節奏） ── */
    function maybeOverlay() {
        const snap = View.snapshot;
        if (!snap) return;
        if (snap.phase !== 'itemphase' && snap.phase !== 'resolution' && snap.phase !== 'ended') {
            if (View.overlayStep !== -1) { View.overlayStep = -1; renderOverlay(); }
            return;
        }
        /* 以輪為鍵：itemphase → resolution 不重播遮罩 */
        const key = snap.round + ':' + (snap.phase === 'ended' ? 'ended' : 'res');
        if (View.overlayKey !== key) {
            View.overlayKey = key;
            View.overlayStep = 0;
        }
        renderOverlay();
    }
    function renderOverlay() {
        const ov = $('online-overlay');
        const body = $('online-overlay-body');
        if (!ov || !body) return;
        const snap = View.snapshot;
        if (View.overlayStep < 0 || !snap) { ov.classList.add('hidden'); return; }
        const blocks = snap.announce || [];
        const verdict = [...blocks].reverse().find((b) => b.verdict && b.round === snap.round);
        const hpBlock = [...blocks].reverse().find((b) => b.title === '生命值公告' && b.round === snap.round);
        ov.classList.remove('hidden');
        if (View.overlayStep === 0) {
            body.innerHTML = `<h3>📣 第 ${snap.round} 輪・判定</h3><p class="lbr-narrate">夜幕低垂，監獄的燈一盞一盞熄滅。說書人翻開命運之頁，緩緩宣讀這一輪的審判……</p><div class="lbr-dots"><span></span><span></span><span></span></div>`
                + (verdict ? verdict.lines.map((ln, li) => `<p class="lbr-vline${(verdict.hotLines || []).includes(li) ? ' hot' : ''}">${esc(ln)}</p>`).join('') : '<p>（無判定資料）</p>')
                + '<button class="ls-btn primary grow" data-ov="next">下一步 →</button>';
        } else if (View.overlayStep === 1) {
            if (snap.phase === 'itemphase') {
                /* 判定後道具階段：遮罩內直接操作（與行動分頁同一份草稿） */
                body.innerHTML = '<h3>💊 道具階段</h3>'
                    + '<p class="ls-hint">水糧已在結算時使用。藥片每片 +2 生命（最多 10）；腎上腺素下一輪速度 10、每層生命最低保留 1；酒一瓶一瓶喝，擲骰決定效果。</p>'
                    + itemUseControlsHtml()
                    + '<button class="ls-btn primary grow" data-ov="submit-items">送出道具使用</button>';
            } else {
                const sum = snap.summary && snap.summary.round === snap.round ? snap.summary : null;
                const myRow = sum && View.priv ? sum.rows.find((r) => r.id === View.priv.you) : null;
                const evs = myRow ? (myRow.events || []) : [];
                body.innerHTML = '<h3>💊 道具階段</h3>'
                    + (evs.length
                        ? '<p>本輪你的結算紀錄：</p>' + evs.map((e) => `<p class="lbr-vline">${esc(e)}</p>`).join('')
                        : '<p>你沒有可以在這個階段使用的道具。</p>')
                    + '<button class="ls-btn primary grow" data-ov="next">完成</button>';
            }
        } else {
            body.innerHTML = `<h3>📢 第 ${snap.round} 輪・生命值公布</h3><p class="ls-hint">本輪結束。公布全員目前的生命值……</p>`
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
            html += '<p class="ls-hint">落地戰結束後進入第 1 輪自由階段。</p>';
            box.innerHTML = html;
            if (View.hostUi && View.hostUi.begin) {
                const b = el('button', 'ls-btn primary grow', '開始第 1 輪 →');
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
            <p class="ls-hint">本輪起點 ${esc(me.roomId)}・速度 ${speed}</p>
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
                html += `<button data-nb="${r}">${esc(r)}${rm && rm.name !== '(空房)' ? ' ' + esc(rm.name) : ''}</button>`;
            }
            if (!nbs.length) html += '<span class="ls-cost">沒有可前往的房間</span>';
            html += '</div>';
        }
        html += `<div class="ls-row" style="margin-top:8px">
              <button class="ls-btn ghost sm" data-oa="step-back" ${moved ? '' : 'disabled'}>↶ 退一步</button>
              <button class="ls-btn ghost sm" data-oa="reset-path" ${moved ? '' : 'disabled'}>⟲ 重新規劃</button>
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
              <button class="ls-btn primary grow" data-oa="submit-move">${submittedNow() ? '更新路徑' : '確定位置'}</button>
            </div>`;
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
            html += `<div class="ls-box"><h4>🖥️ 控制室：選擇本輪操作</h4><div class="ls-row">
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
            html += '</div><p class="ls-cost" style="margin-top:6px">腎上腺素：本輪速度 10、生命最低保留 1。回收裝置：從棄牌堆隨機抽 1 張（棄牌堆現有 ${priv.discardCount || 0} 張）。</p></div>';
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
        html += '<div class="ls-box"><h4>🎭 本輪技能</h4>';
        if (d.skillUse) {
            const tgt = d.skillUse.targetId ? snap.players.find((p) => p.id === d.skillUse.targetId) : null;
            html += `<p>✔ 已選：<b>${esc(d.skillUse.skill)}</b>${tgt ? ` → ${esc(tgt.name)}` : ''}${d.skillUse.roomId ? ` @ ${esc(d.skillUse.roomId)}` : ''}</p>`;
        } else {
            html += '<p class="ls-cost">尚未選擇（到技能分頁選）。</p>';
        }
        html += `<button class="ls-btn sm ghost" data-oa="goto-skill">🎭 使用技能 ▶</button></div>`;

        /* 投毒票已在移動步驟設定，這裡只顯示 */
        html += `<div class="ls-box"><h4>☣️ 投毒樓層</h4>
            <p>${d.gasVote ? `✔ 設定已送出・投毒 ${esc(floorLabel(d.gasVote))}` : '本輪沒有投毒（移動步驟未選）'}</p></div>`;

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
        for (const r of res.ranking) {
            const mine = View.priv && r.id === View.priv.you;
            html += `<p>${r.rank}. <b>${esc(r.name)}</b>${r.isBot ? ' <span class="tag">BOT</span>' : ''}${mine ? ' <span class="tag">你</span>' : ''}｜${r.isShadow ? '暗影' : 'HP ' + r.hp}｜分數 ${r.score}${r.achievements && r.achievements.length ? `<br><span class="ls-cost">成就：${esc(r.achievements.map(achName).join('、'))}</span>` : ''}</p>`;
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
            if (oa === 'reset-path') { const me = myPub(); d.path = me ? [me.roomId] : []; renderMap(); renderAction(); return; }
            if (oa === 'step-back') { if (d.path.length > 1) d.path.pop(); renderMap(); renderAction(); return; }
            if (oa === 'goto-skill') { switchTab('skill'); return; }
            if (oa === 'goto-action') { switchTab('action'); return; }
            if (t.hasAttribute('data-nb')) {
                const nb = t.getAttribute('data-nb');
                if (!d.path.includes(nb) && d.path.length - 1 < (View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed)) {
                    d.path.push(nb);
                    renderMap(); renderAction();
                }
                return;
            }
            if (oa === 'submit-move') {
                /* 照範本：不能停在原地，至少走 1 步 */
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
            if (id === me.roomId) { toast('你就在這個房間'); return; }
            const reach = reachableSet();
            if (!reach.has(id)) {
                const full = bfsTo(id, 99);
                if (!full) toast('沒有通路可以過去（可能需要繩索才能上下樓）');
                else toast(`太遠了：最短要走 ${full.length - 1} 步，這回合最多 ${View.priv.speedNow != null ? View.priv.speedNow : View.priv.genes.speed} 步`);
                return;
            }
            const p = bfsTo(id);
            if (!p) { toast('走不過去'); return; }
            View.draft.path = p;
            renderMap();
            renderAction();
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
                if (kind === 'start') toast(me ? `本輪起點在 ${me.roomId}（你的目前位置）` : '尚無位置資訊');
            } else if (kind === 'mypos') {
                toast(me ? `你現在在 ${me.roomId}${(D.ROOM_MAP.get(me.roomId) || {}).name ? ' ' + D.ROOM_MAP.get(me.roomId).name : ''}` : '尚無位置資訊');
            } else if (kind === 'roomfn') {
                if (!me) { toast('尚無位置資訊'); return; }
                toast(`${me.roomId}：${D.ROOM_HELP[me.roomId] || '普通房間，沒有特殊功能。'}`);
            } else if (kind === 'airdrop') {
                const n = (snap && snap.airdropCount) || 0;
                const sched = (D.AIRDROP_SCHEDULE || []).map((a) => `R${a.round} ${itemName(a.itemId)}`).join('、');
                toast(n > 0 ? `202 停機坪目前有 ${n} 份空投待領取` : `本輪停機坪尚無空投待領。空投時程：${sched}`);
            } else if (kind === 'upstairs') {
                toast('樓層由上而下：2F、1F、B1、B2、B3、B4、B5、B6、B7；黃色梯子可上下樓（部分需繩索）。');
            }
        });

        const overlay = $('online-overlay');
        if (overlay) overlay.addEventListener('click', (e) => {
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
            else { View.overlayStep = -1; renderOverlay(); if (View.snapshot && View.snapshot.phase === 'ended') switchTab('action'); }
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
            /* 第三段：先落地戰宣讀，再開始第 1 輪 */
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

        /* 落地戰結束 → 第 1 輪自由階段 */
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
            } catch (e) { /* 網路失敗：本機畫面已更新，下一輪再補送 */ }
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
            if (this.phase === 'itemphase') { this.itemsModeNext = mode; return; }   /* 階段進行中不切換，下一輪道具階段生效 */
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
            const steps = E.resolveVerdict(this.state);
            this.pendingSteps = steps;
            this.unflagAuto();
            this.announce.push(C.describeVerdict(this.state, steps));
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
            this.history.push(C.historyRow(this.state, `第 ${this.state.round} 輪`, allSteps));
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
            showScreen('screen-online');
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
            showScreen('screen-online');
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
        },
        stop() { clearInterval(this.pollTimer); this.pollTimer = null; },
    };

    /* ── 對外入口（online.js 呼叫） ────────────────────────────── */
    LS.onlineGame = {
        View,
        enterHost(session, built) { Guest.stop(); Spectator.stop(); View.draft = null; View.draftKey = ''; View.localSubmittedKey = ''; return Host.start(session, built); },
        enterGuest(session) { Host.stop(); Spectator.stop(); View.draft = null; View.draftKey = ''; View.localSubmittedKey = ''; View.version = -1; Guest.enter(session); },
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
            if (LS.onlineLobby) LS.onlineLobby.showTitle();
        },
        bindEvents: bindOnlineEvents,
        _host: Host, _guest: Guest,
    };
})(typeof window !== 'undefined' ? window : globalThis);
