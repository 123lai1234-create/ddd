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
        createRoom({ name, maxPlayers, password }) {
            return req(API_BASE, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, maxPlayers, password: password || '' }),
            });
        },
        listRooms() { return req(API_BASE); },
        joinRoom(code, { name, password }) {
            return req(`${API_BASE}?code=${encodeURIComponent(code)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: 'join', name, password: password || '' }),
            });
        },
        fetchState(session) {
            return req(`${API_BASE}?code=${encodeURIComponent(session.code)}&op=state&token=${encodeURIComponent(session.token)}`);
        },
        ready(session, ready) { return post(session, { op: 'ready', ready: !!ready }); },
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
    const Lobby = {
        listTimer: null,

        enter() {
            const nameInput = $('lobby-name');
            if (nameInput && !nameInput.value) {
                const main = $('in-name');
                nameInput.value = main ? main.value : '不說';
            }
            showScreen('screen-lobby');
            this.refreshList();
            this.refreshRejoin();
            clearInterval(this.listTimer);
            this.listTimer = setInterval(() => this.refreshList(), 5000);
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
                    const row = el('div', 'ls-room-row');
                    row.innerHTML = `<span class="ls-room-code">${esc(r.code)}</span>
                        <span class="ls-room-host">${esc(r.hostName)} 的房間</span>
                        <span class="ls-room-count">${r.players}/${r.maxPlayers} 人</span>
                        <span class="ls-room-lock">${r.hasPassword ? '🔒 有密碼' : '公開'}</span>`;
                    const b = el('button', 'ls-btn sm primary', '加入');
                    b.onclick = () => this.joinRoom(r);
                    row.appendChild(b);
                    list.appendChild(row);
                }
            } catch {
                list.innerHTML = '<p class="ls-hint">房間列表讀取失敗（線上服務未就緒或網路問題）。</p>';
            }
        },

        myName() {
            return (($('lobby-name') && $('lobby-name').value) || '不說').trim().slice(0, 10) || '不說';
        },

        async createRoom() {
            const name = this.myName();
            const maxPlayers = Number(($('lobby-max') || {}).value) || 6;
            const password = (($('lobby-password') || {}).value || '').trim();
            try {
                const data = await onlineNet.createRoom({ name, maxPlayers, password });
                const session = { code: data.code, playerId: data.playerId, token: data.token, isHost: true, name };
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
            const name = this.myName();
            try {
                const data = await onlineNet.joinRoom(code, { name, password });
                const session = { code: data.code, playerId: data.playerId, token: data.token, isHost: false, name: data.name || name };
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
                row.innerHTML = `<span class="nm">${esc(p.name)}${p.isHost ? ' <span class="tag">房主</span>' : ''}${p.playerId === this.session.playerId ? ' <span class="tag">你</span>' : ''}</span>
                    <span class="hp ${p.ready ? 'ok' : ''}">${p.isHost ? '—' : (p.ready ? '已準備' : '未準備')}</span>`;
                list.appendChild(row);
            }

            const readyBtn = $('btn-room-ready');
            const startBtn = $('btn-room-start');
            if (this.session.isHost) {
                readyBtn.classList.add('hidden');
                startBtn.classList.remove('hidden');
                const others = data.players.filter((p) => !p.isHost);
                const allReady = others.length >= 1 && others.every((p) => p.ready);
                startBtn.disabled = !(data.status === 'lobby' && allReady);
                startBtn.textContent = data.status === 'setup' ? '設定收集中…' : '開始遊戲 →';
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
                const missing = data.players.filter((p) => !this.setupSubs[p.playerId]).map((p) => p.name);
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
            if (!players.every((p) => this.setupSubs[p.playerId])) return;
            this.createGame(players);
        },
        forceCreateGame() {
            if (!this.data) return;
            this.createGame(this.data.players);
        },
        createGame(players) {
            this.gameStarted = true;
            const humans = players.map((p) => {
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
