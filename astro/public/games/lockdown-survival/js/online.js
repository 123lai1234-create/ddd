/* =====================================================================
 * 禁閉逃殺 Lockdown Survival — 線上房間（大廳／房間／開局設定）
 * ---------------------------------------------------------------------
 * LS.onlineNet：/api/game/rooms 的客戶端（房主權威＋短輪詢，後端併在
 * api/game/[...all].mjs：單段路徑＋query 參數 ?code= 傳房號）。
 * LS.onlineLobby：標題頁入口、大廳（房間列表／開房／房號加入）、
 * 房間等待室（準備／房主開始）、開局設定（出生點＋基因）收集。
 * 對局本身在 online-game.js。
 * ===================================================================== */
(function (global) {
    'use strict';
    if (typeof document === 'undefined') return;

    const LS = (global.LS = global.LS || {});
    const D = LS;
    const $ = (id) => document.getElementById(id);
    const el = (tag, cls, html) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (html != null) n.innerHTML = html;
        return n;
    };
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const API_BASE = 'https://donttalk.vercel.app/api/game/rooms';
    const LS_KEY = 'lockdown-survival-online';
    const TIMEOUT = 9000;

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
    async function req(url, opts) {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), TIMEOUT);
        let res;
        try {
            res = await fetch(url, Object.assign({ signal: ctrl.signal }, opts || {}));
        } finally { clearTimeout(tid); }
        let data = null;
        try { data = await res.json(); } catch { /* 非 JSON 回應 */ }
        if (!res.ok || !data || data.ok === false) {
            const err = new Error((data && data.error) || ('http ' + res.status));
            err.data = data;
            throw err;
        }
        return data;
    }
    function post(session, body) {
        return req(`${API_BASE}?code=${encodeURIComponent(session.code)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({ token: session.token }, body)),
        });
    }

    const onlineNet = {
        createRoom({ name, maxPlayers, password, displayMode }) {
            return req(API_BASE, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, maxPlayers, password: password || '', displayMode: displayMode || 'name' }),
            });
        },
        listRooms() { return req(API_BASE); },
        joinRoom(code, { name, password, displayMode }) {
            return req(`${API_BASE}?code=${encodeURIComponent(code)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: 'join', name, password: password || '', displayMode: displayMode || 'name' }),
            });
        },
        fetchState(session) {
            return req(`${API_BASE}?code=${encodeURIComponent(session.code)}&op=state&token=${encodeURIComponent(session.token)}`);
        },
        ready(session, ready) { return post(session, { op: 'ready', ready: !!ready }); },
        addAi(session) { return post(session, { op: 'add-ai' }); },
        start(session) { return post(session, { op: 'start' }); },
        leave(session) { return post(session, { op: 'leave' }); },
        sendAction(session, phase, payload) { return post(session, { op: 'action', phase, payload }); },
        hostActions(session) { return post(session, { op: 'actions' }); },
        hostConsume(session, ids) { return post(session, { op: 'consume', ids }); },
        hostSnapshot(session, snapshot, privates, status) {
            return post(session, { op: 'snapshot', snapshot, privates, status });
        },
        saveSession(s) { try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch {} },
        loadSession() {
            try {
                const raw = localStorage.getItem(LS_KEY);
                const s = raw ? JSON.parse(raw) : null;
                return s && s.code && s.token ? s : null;
            } catch { return null; }
        },
        clearSession() { try { localStorage.removeItem(LS_KEY); } catch {} },
    };
    LS.onlineNet = onlineNet;

    /* ═══════════════════════════════════════════════════════════════
     *  大廳
     * ═══════════════════════════════════════════════════════════════ */
    /* 身份顯示（第一段改版）：網站已登入，遊戲內二選一——
       'name' 用自己的名字（帳號顯示名稱或自填暱稱）；'anon' 匿名，
       前端不送出真名，伺服器生成「匿名玩家#編號」當公開顯示名。 */
    const ID_KEY = 'lockdown-survival-identity';
    const identity = { mode: 'name', name: '' };
    try {
        const saved = JSON.parse(localStorage.getItem(ID_KEY) || 'null');
        if (saved && (saved.mode === 'anon' || saved.mode === 'name')) {
            identity.mode = saved.mode;
            identity.name = String(saved.name || '').slice(0, 10);
        }
    } catch { /* 無法讀取就用預設 */ }
    function saveIdentity() {
        try { localStorage.setItem(ID_KEY, JSON.stringify(identity)); } catch {}
    }

    const Lobby = {
        listTimer: null,

        enter() {
            const nameInput = $('lobby-name');
            if (nameInput && !nameInput.value) {
                if (identity.name) {
                    nameInput.value = identity.name;
                } else {
                    const main = $('in-name');
                    nameInput.value = main ? main.value : '不說';
                    this.prefillAccountName(nameInput.value);
                }
            }
            this.applyMode();
            const roomParam = new URLSearchParams(global.location.search).get('room');
            const codeInput = $('lobby-code');
            if (roomParam && codeInput && !codeInput.value) {
                codeInput.value = roomParam.toUpperCase().slice(0, 8);
            }
            showScreen('screen-lobby');
            this.refreshList();
            this.refreshRejoin();
            clearInterval(this.listTimer);
            this.listTimer = setInterval(() => this.refreshList(), 5000);
        },
        /* 帳號顯示名稱預填（/auth/me，同源；失敗就略過，不擋大廳）。
           只在輸入框還停在預設值、且使用者沒存過自訂名時才覆蓋。 */
        async prefillAccountName(fallbackVal) {
            try {
                const ctrl = new AbortController();
                const tid = setTimeout(() => ctrl.abort(), 3000);
                const res = await fetch('/auth/me', { signal: ctrl.signal });
                clearTimeout(tid);
                if (!res.ok) return;
                const data = await res.json();
                const accName = data && data.user && data.user.name ? String(data.user.name).slice(0, 10) : '';
                const nameInput = $('lobby-name');
                if (accName && nameInput && !identity.name && nameInput.value === fallbackVal) {
                    nameInput.value = accName;
                }
            } catch { /* 未登入或本機預覽：略過 */ }
        },
        setMode(mode) {
            identity.mode = mode === 'anon' ? 'anon' : 'name';
            saveIdentity();
            this.applyMode();
        },
        applyMode() {
            const bName = $('lobby-mode-name');
            const bAnon = $('lobby-mode-anon');
            if (bName) bName.classList.toggle('on', identity.mode === 'name');
            if (bAnon) bAnon.classList.toggle('on', identity.mode === 'anon');
            const nameInput = $('lobby-name');
            if (nameInput) nameInput.disabled = identity.mode === 'anon';
            const hint = $('lobby-mode-hint');
            if (hint) {
                hint.textContent = identity.mode === 'anon'
                    ? '匿名：只顯示「匿名玩家#編號」，你的真名不會送出、也不會出現在任何名單。'
                    : '用自己的名字：以上面的暱稱出現在房間名單。';
            }
        },
        leave() {
            clearInterval(this.listTimer);
            this.listTimer = null;
        },
        showTitle() {
            this.leave();
            Room.leave();
            showScreen('screen-title');
        },

        refreshRejoin() {
            const s = onlineNet.loadSession();
            const box = $('lobby-rejoin');
            if (!box) return;
            if (!s) { box.classList.add('hidden'); return; }
            box.classList.remove('hidden');
            box.innerHTML = '';
            const b = el('button', 'ls-btn ghost grow', `回到房間 ${esc(s.code)}（${esc(s.name || '')}）`);
            b.onclick = () => this.rejoin(s);
            box.appendChild(b);
        },
        async rejoin(s) {
            try {
                const data = await onlineNet.fetchState(s);
                if (!data.you) throw new Error('憑證已失效');
                this.leave();
                Room.enter(s, data);
            } catch {
                onlineNet.clearSession();
                this.refreshRejoin();
                toast('房間已不存在或憑證失效');
            }
        },

        async refreshList() {
            const list = $('lobby-list');
            if (!list) return;
            try {
                const data = await onlineNet.listRooms();
                const rooms = data.rooms || [];
                if (!rooms.length) {
                    list.innerHTML = '<p class="ls-hint">目前沒有公開房間，開一個吧。</p>';
                    return;
                }
                list.innerHTML = '';
                for (const r of rooms) {
                    const live = r.status && r.status !== 'lobby';
                    const full = (r.players || 0) >= (r.maxPlayers || 0);
                    const card = el('div', 'ls-room-card' + (live ? ' live' : ''));
                    let timeText = '';
                    if (r.createdAt) {
                        const d = new Date(r.createdAt);
                        if (!Number.isNaN(d.getTime())) {
                            timeText = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
                        }
                    }
                    card.innerHTML = `<div class="ls-room-top">
                            <span class="ls-room-code">${esc(r.code)}</span>
                            <span class="ls-room-status ${live ? 'live' : 'wait'}">${live ? '進行中' : '等待中'}</span>
                        </div>
                        <div class="ls-room-meta">${esc(r.hostName)} 的房間</div>
                        <div class="ls-room-meta2">
                            <span>👥 ${r.players}/${r.maxPlayers} 人</span>
                            <span>🤖 AI ${r.aiCount || 0}</span>
                            ${timeText ? `<span>🕐 ${esc(timeText)}</span>` : ''}
                            <span>${r.hasPassword ? '🔒 有密碼' : '公開'}</span>
                        </div>`;
                    const b = el('button', 'ls-btn sm primary', live ? '進行中' : full ? '已滿' : '加入');
                    b.disabled = live || full;
                    if (!b.disabled) b.onclick = () => this.joinRoom(r);
                    card.appendChild(b);
                    list.appendChild(card);
                }
            } catch {
                list.innerHTML = '<p class="ls-hint">房間列表讀取失敗（線上服務未就緒或網路問題）。</p>';
            }
        },

        /* 目前身份：anon 時 name 傳空字串，真名不離開瀏覽器 */
        myDisplay() {
            if (identity.mode === 'anon') return { displayMode: 'anon', name: '' };
            const name = (($('lobby-name') && $('lobby-name').value) || '不說').trim().slice(0, 10) || '不說';
            identity.name = name;
            saveIdentity();
            return { displayMode: 'name', name };
        },

        async createRoom() {
            const disp = this.myDisplay();
            const maxPlayers = Number(($('lobby-max') || {}).value) || 6;
            const password = (($('lobby-password') || {}).value || '').trim();
            try {
                const data = await onlineNet.createRoom({ name: disp.name, maxPlayers, password, displayMode: disp.displayMode });
                const session = { code: data.code, playerId: data.playerId, token: data.token, isHost: true, name: data.name || disp.name };
                onlineNet.saveSession(session);
                this.leave();
                Room.enter(session);
                toast(`房間 ${data.code} 已建立`);
            } catch (e) {
                toast('開房失敗：' + (e.message || '網路問題'));
            }
        },

        async joinRoom(room) {
            let password = '';
            if (room.hasPassword) {
                password = (($('lobby-join-password') || {}).value || '').trim();
                if (!password) { toast('這個房間有密碼：在下方輸入密碼再按加入'); return; }
            }
            await this.doJoin(room.code, password);
        },
        async joinByCode() {
            const code = (($('lobby-code') || {}).value || '').trim().toUpperCase();
            if (!code) { toast('先輸入房號'); return; }
            const password = (($('lobby-join-password') || {}).value || '').trim();
            await this.doJoin(code, password);
        },
        async doJoin(code, password) {
            const disp = this.myDisplay();
            try {
                const data = await onlineNet.joinRoom(code, { name: disp.name, password, displayMode: disp.displayMode });
                const session = { code: data.code, playerId: data.playerId, token: data.token, isHost: false, name: data.name || disp.name };
                onlineNet.saveSession(session);
                this.leave();
                Room.enter(session);
            } catch (e) {
                toast('加入失敗：' + (e.message || '網路問題'));
            }
        },
    };

    /* ═══════════════════════════════════════════════════════════════
     *  房間等待室＋開局設定
     * ═══════════════════════════════════════════════════════════════ */
    const Room = {
        session: null,
        data: null,
        pollTimer: null,
        myReady: false,
        setupSpawn: null,
        setupGenes: { might: 4, weight: 3, speed: 3 },
        setupSubmitted: false,
        setupSubs: {},          /* 房主收集：serverId -> { spawn, genes } */
        setupConsumed: [],      /* 房主已處理的 action id */
        gameStarted: false,

        enter(session, initialData) {
            this.session = session;
            this.myReady = false;
            this.setupSubmitted = false;
            this.setupSubs = {};
            this.setupConsumed = [];
            this.gameStarted = false;
            this.setupSpawn = null;
            this.setupGenes = { might: 4, weight: 3, speed: 3 };
            showScreen('screen-room');
            $('room-code-label').textContent = session.code;
            const invite = $('room-invite-link');
            if (invite) invite.value = global.location.origin + '/games/lockdown-survival/?room=' + session.code;
            const addAiBtn = $('btn-room-addai');
            if (addAiBtn) addAiBtn.classList.toggle('hidden', !session.isHost);
            if (initialData) this.onState(initialData);
            this.poll();
            clearInterval(this.pollTimer);
            this.pollTimer = setInterval(() => this.poll(), 2500);
        },
        leave() {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
            this.session = null;
            this.data = null;
        },

        async poll() {
            if (!this.session) return;
            let data;
            try { data = await onlineNet.fetchState(this.session); }
            catch { return; }
            if (!data || !data.ok) return;
            if (!data.you) {
                /* 被解散或憑證失效 */
                this.leave();
                onlineNet.clearSession();
                toast('房間已解散');
                Lobby.enter();
                return;
            }
            this.onState(data);
            if (this.session.isHost && data.status === 'setup') this.collectSetup();
            if ((data.status === 'playing' || data.status === 'ended') && !this.gameStarted && !this.session.isHost) {
                this.gameStarted = true;
                const s = this.session;
                this.leave();
                LS.onlineGame.enterGuest(s);
            }
        },

        onState(data) {
            this.data = data;
            const me = data.players.find((p) => p.playerId === this.session.playerId);
            if (me) this.myReady = !!me.ready;

            $('room-status-label').textContent =
                data.status === 'lobby' ? '等待玩家加入・全員準備後房主開始' :
                data.status === 'setup' ? '開局設定中：選出生點＋分配基因' :
                data.status === 'playing' ? '對局進行中' : '本局已結束';

            const list = $('room-players');
            list.innerHTML = '';
            for (const p of data.players) {
                const row = el('div', 'pl-row' + (p.playerId === this.session.playerId ? ' me' : ''));
                const tags = `${p.isHost ? ' <span class="tag host">👑 房主</span>' : ''}${p.isAi ? ' <span class="tag ai">🤖 AI</span>' : ''}${p.displayMode === 'anon' ? ' <span class="tag">匿名</span>' : ''}${p.playerId === this.session.playerId ? ' <span class="tag">你</span>' : ''}`;
                row.innerHTML = `<span class="nm">${esc(p.name)}${tags}</span>
                    <span class="hp ${p.ready ? 'ok' : ''}">${p.isHost ? '—' : (p.ready ? '已準備' : '未準備')}</span>`;
                list.appendChild(row);
            }
            for (let i = data.players.length; i < (data.maxPlayers || 0); i++) {
                const row = el('div', 'pl-row empty');
                row.innerHTML = `<span class="nm">空位</span><span class="hp">等待加入</span>`;
                list.appendChild(row);
            }

            const readyBtn = $('btn-room-ready');
            const startBtn = $('btn-room-start');
            const addAiBtn = $('btn-room-addai');
            if (addAiBtn) {
                const canAdd = this.session.isHost && data.status === 'lobby' && data.players.length < (data.maxPlayers || 0);
                addAiBtn.classList.toggle('hidden', !this.session.isHost);
                addAiBtn.disabled = !canAdd;
            }
            if (this.session.isHost) {
                readyBtn.classList.add('hidden');
                startBtn.classList.remove('hidden');
                const others = data.players.filter((p) => !p.isHost);
                const allReady = others.length >= 1 && others.every((p) => p.ready);
                const fullRoom = data.players.length >= (data.maxPlayers || 0);
                startBtn.disabled = !(data.status === 'lobby' && fullRoom && allReady);
                startBtn.textContent = data.status === 'setup' ? '設定收集中…'
                    : data.status !== 'lobby' ? '開始遊戲 →'
                    : !fullRoom ? `開始遊戲（還差 ${data.maxPlayers - data.players.length} 人）`
                    : !allReady ? '開始遊戲（等待全員準備）'
                    : '開始遊戲 →';
            } else {
                startBtn.classList.add('hidden');
                readyBtn.classList.remove('hidden');
                readyBtn.textContent = this.myReady ? '取消準備' : '準備 ✓';
                readyBtn.disabled = data.status !== 'lobby';
            }

            /* 開局設定面板 */
            const setupBox = $('room-setup');
            if (data.status === 'setup') {
                setupBox.classList.remove('hidden');
                this.renderSetupPanel(data);
            } else {
                setupBox.classList.add('hidden');
            }
        },

        renderSetupPanel(data) {
            /* 出生點 */
            const spawns = $('on-spawn-list');
            spawns.innerHTML = '';
            for (const s of D.SPAWN_POINTS) {
                const b = el('button', 'ls-spawn' + (this.setupSpawn === s.id ? ' on' : ''));
                b.innerHTML = `<b>${esc(s.id)}</b><div class="near">附近：${esc(s.near)}</div><div class="tip">${esc(s.tip)}</div>`;
                b.onclick = () => { this.setupSpawn = s.id; this.renderSetupPanel(data); };
                spawns.appendChild(b);
            }
            /* 基因 */
            const gp = $('on-gene-panel');
            const g = this.setupGenes;
            const total = g.might + g.weight + g.speed;
            gp.innerHTML = `<h3>基因面板</h3><p class="hint">已用 <b>${total}</b> / 10 點（必須剛好 10）。</p>`;
            for (const k of ['might', 'weight', 'speed']) {
                const row = el('div', 'ls-gene-row');
                row.innerHTML = `<div><div class="gname">${esc(D.GENE_INFO[k].name)}</div><div class="gdesc">${esc(D.GENE_INFO[k].desc)}</div></div>`;
                const ctl = el('div', 'ls-gene-ctl');
                const minus = el('button', null, '−');
                const val = el('span', 'gval', String(g[k]));
                const plus = el('button', null, '+');
                minus.onclick = () => { if (g[k] > 1) { g[k] -= 1; this.renderSetupPanel(data); } };
                plus.onclick = () => { if (total < 10) { g[k] += 1; this.renderSetupPanel(data); } };
                ctl.append(minus, val, plus);
                row.appendChild(ctl);
                gp.appendChild(row);
            }
            /* 收集狀態（房主看得到誰還沒送） */
            const status = $('setup-status');
            if (this.session.isHost) {
                const missing = data.players.filter((p) => !p.isAi && !this.setupSubs[p.playerId]).map((p) => p.name);
                status.innerHTML = missing.length
                    ? `等待設定：${esc(missing.join('、'))}`
                    : '全員設定完成，正在建立對局…';
                $('btn-setup-force').classList.toggle('hidden', missing.length === 0);
            } else {
                status.innerHTML = this.setupSubmitted
                    ? '已送出設定，等待其他玩家與房主建立對局…'
                    : '選好出生點與基因後按「送出設定」。';
                $('btn-setup-force').classList.add('hidden');
            }
            $('btn-setup-submit').textContent = this.setupSubmitted ? '已送出（可再改一次重送）' : '送出設定';
        },

        async submitSetup() {
            if (!this.setupSpawn) { toast('先選一個出生點'); return; }
            const g = this.setupGenes;
            if (g.might + g.weight + g.speed !== 10) { toast('基因總點數必須是 10'); return; }
            const payload = { spawn: this.setupSpawn, genes: Object.assign({}, g) };
            if (this.session.isHost) {
                this.setupSubs[this.session.playerId] = payload;
                this.setupSubmitted = true;
                this.maybeCreateGame();
            } else {
                try {
                    await onlineNet.sendAction(this.session, 'setup', payload);
                    this.setupSubmitted = true;
                    toast('設定已送出');
                } catch { toast('送出失敗，再試一次'); }
            }
            if (this.data) this.renderSetupPanel(this.data);
        },

        /* 房主：輪詢收集 setup 行動 */
        async collectSetup() {
            let data;
            try { data = await onlineNet.hostActions(this.session); }
            catch { return; }
            if (!data || !data.ok) return;
            const ids = [];
            for (const a of data.actions || []) {
                if (this.setupConsumed.includes(a.id)) continue;
                this.setupConsumed.push(a.id);
                ids.push(a.id);
                if (a.phase === 'setup' && a.payload) {
                    this.setupSubs[a.playerId] = { spawn: a.payload.spawn, genes: a.payload.genes };
                }
            }
            if (ids.length) { try { await onlineNet.hostConsume(this.session, ids); } catch {} }
            if (this.data) this.renderSetupPanel(this.data);
            this.maybeCreateGame();
        },

        maybeCreateGame() {
            if (this.gameStarted || !this.session || !this.session.isHost || !this.data) return;
            const players = this.data.players;
            /* AI 玩家不送設定：視為已滿足，建局時由引擎 bots 驅動其座位 */
            if (!players.every((p) => p.isAi || this.setupSubs[p.playerId])) return;
            this.createGame(players);
        },
        forceCreateGame() {
            if (!this.data) return;
            this.createGame(this.data.players);
        },
        createGame(players) {
            this.gameStarted = true;
            /* 只把真人交給建局：AI 座位由 buildOnlineGame 內的引擎 bots 補位
               （滿員開局時 bots 數＝AI 數）。 */
            const humans = players.filter((p) => !p.isAi).map((p) => {
                const sub = this.setupSubs[p.playerId] || {};
                return { serverId: p.playerId, name: p.name, spawn: sub.spawn || null, genes: sub.genes || null };
            });
            const built = LS.onlineCore.buildOnlineGame({
                humans,
                maxPlayers: this.data ? this.data.maxPlayers : players.length,
            });
            const session = this.session;
            this.leave();
            LS.onlineGame.enterHost(session, built);
        },

        async toggleReady() {
            try {
                await onlineNet.ready(this.session, !this.myReady);
                this.poll();
            } catch (e) { toast('操作失敗：' + (e.message || '')); }
        },
        async addAi() {
            try {
                const data = await onlineNet.addAi(this.session);
                toast(`已加入 ${data.name || 'AI'} 補位`);
                this.poll();
            } catch (e) { toast('補位失敗：' + (e.message || '')); }
        },
        copyInvite() {
            const inp = $('room-invite-link');
            if (!inp || !inp.value) return;
            const done = () => toast('邀請連結已複製');
            if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
                global.navigator.clipboard.writeText(inp.value).then(done, () => {
                    inp.select();
                    try { document.execCommand('copy'); done(); } catch {}
                });
            } else {
                inp.select();
                try { document.execCommand('copy'); done(); } catch { toast('複製失敗，請手動複製連結'); }
            }
        },
        async startGame() {
            try {
                await onlineNet.start(this.session);
                this.poll();
            } catch (e) { toast('開始失敗：' + (e.message || '')); }
        },
        async leaveRoom() {
            const s = this.session;
            this.leave();
            if (s) { try { await onlineNet.leave(s); } catch {} }
            onlineNet.clearSession();
            Lobby.enter();
        },
    };

    function bindLobbyEvents() {
        const onlineBtn = $('btn-online');
        if (onlineBtn) onlineBtn.addEventListener('click', () => Lobby.enter());
        $('btn-lobby-back').addEventListener('click', () => Lobby.showTitle());
        $('btn-create-room').addEventListener('click', () => Lobby.createRoom());
        $('btn-join-code').addEventListener('click', () => Lobby.joinByCode());
        $('btn-lobby-refresh').addEventListener('click', () => Lobby.refreshList());
        $('btn-room-ready').addEventListener('click', () => Room.toggleReady());
        $('btn-room-start').addEventListener('click', () => Room.startGame());
        const modeName = $('lobby-mode-name');
        if (modeName) modeName.addEventListener('click', () => Lobby.setMode('name'));
        const modeAnon = $('lobby-mode-anon');
        if (modeAnon) modeAnon.addEventListener('click', () => Lobby.setMode('anon'));
        const nameField = $('lobby-name');
        if (nameField) nameField.addEventListener('change', () => {
            identity.name = nameField.value.trim().slice(0, 10);
            saveIdentity();
        });
        const copyBtn = $('btn-room-copy');
        if (copyBtn) copyBtn.addEventListener('click', () => Room.copyInvite());
        const addAiBtn = $('btn-room-addai');
        if (addAiBtn) addAiBtn.addEventListener('click', () => Room.addAi());
        $('btn-room-leave').addEventListener('click', () => {
            if (confirm('離開房間？房主離開會解散房間。')) Room.leaveRoom();
        });
        $('btn-setup-submit').addEventListener('click', () => Room.submitSetup());
        $('btn-setup-force').addEventListener('click', () => Room.forceCreateGame());
    }

    LS.onlineLobby = Lobby;
    LS.onlineRoom = Room;
    document.addEventListener('DOMContentLoaded', () => {
        bindLobbyEvents();
        if (LS.onlineGame && LS.onlineGame.bindEvents) LS.onlineGame.bindEvents();
    });
})(typeof window !== 'undefined' ? window : globalThis);
