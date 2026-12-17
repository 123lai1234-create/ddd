/* =====================================================================
 * 禁閉逃殺 Lockdown Survival — 線上房間（大廳／房間／開局設定）
 * ---------------------------------------------------------------------
 * LS.onlineNet：/api/game/rooms 的客戶端（房主權威＋短輪詢，後端併在
 * api/game/[...all].mjs：單段路徑＋query 參數 ?code= 傳房號）。
 * LS.onlineLobby：標題頁入口、大廳（房間列表／開房／房號加入）、
 * 房間等候室（準備／房主開始）、開局設定（出生點＋基因）收集。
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
            /* 可追查錯誤：端點＋狀態碼＋後端 requestId 寫進 console，
               並把短編號附在錯誤訊息後面，使用者回報時給這個編號就能查 log */
            const requestId = (data && data.requestId) || res.headers.get('x-request-id') || '';
            const errorCode = (data && data.errorCode) || '';
            console.error('[lockdown-api] 請求失敗', {
                url, status: res.status, requestId, errorCode,
                error: (data && data.error) || null,
            });
            const short = requestId ? requestId.replace(/^rq_/, '').slice(0, 6) : '';
            const err = new Error(((data && data.error) || ('http ' + res.status)) + (short ? `（錯誤編號 ${short}）` : ''));
            err.data = data;
            err.status = res.status;
            err.requestId = requestId;
            err.errorCode = errorCode;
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
        removeAi(session, playerId) { return post(session, { op: 'remove-ai', playerId }); },
        spectate(code) { return req(`${API_BASE}?code=${encodeURIComponent(code)}&op=spectate`); },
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
            /* 帶 ?room= 回來且本機存有同房憑證 → 直接走原席重連，不要先落到
               大廳／標題畫面。沒有憑證的才走「輸入房號加入」（已開局房間會
               被擋，那是正確行為；原席重連靠 token 認證、是另一條路徑）。 */
            if (roomParam) {
                const saved = onlineNet.loadSession();
                if (saved && saved.code === roomParam.toUpperCase()) {
                    showScreen('screen-lobby');
                    this.rejoin(saved);
                    return;
                }
            }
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
                s.resumed = true; /* 進對局畫面後要告知：未提交的草稿不保留 */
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
                    if (live) {
                        const sb = el('button', 'ls-btn sm ghost', '👁️ 觀戰');
                        sb.onclick = () => LS.onlineGame.enterSpectator(r.code);
                        card.appendChild(sb);
                    }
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
            const maxPlayers = Number(($('lobby-max') || {}).value) || 12;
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

        /* 快速開始（流程統一後的「單人玩法」）：自動開一間範本預設 12 人房 →
           AI 逐一補位到滿員（AI 自動準備、房主免準備，開始鈕隨即啟用）→
           停在等候室，房主按「開始遊戲」即以同一套房間流程開局。 */
        async quickStart() {
            if (this._quickBusy) return;
            this._quickBusy = true;
            const btn = $('btn-quickstart');
            if (btn) { btn.disabled = true; btn.textContent = '開房中…'; }
            try {
                const nameInput = $('lobby-name');
                if (nameInput && !nameInput.value) {
                    nameInput.value = identity.name || '不說';
                    await this.prefillAccountName(nameInput.value);
                }
                const disp = this.myDisplay();
                let session;
                try {
                    const data = await onlineNet.createRoom({
                        name: disp.name, maxPlayers: 12, password: '', displayMode: disp.displayMode,
                    });
                    session = { code: data.code, playerId: data.playerId, token: data.token, isHost: true, name: data.name || disp.name };
                } catch (e) {
                    toast('快速開始失敗：' + (e.message || '網路問題'));
                    return;
                }
                onlineNet.saveSession(session);
                this.leave();
                Room.enter(session);
                toast(`房間 ${session.code} 已建立，AI 補位中…`);
                /* add-ai 一次補一位：查狀態、未滿就補，直到滿員或失敗為止 */
                for (let i = 0; i < 11; i++) {
                    let st;
                    try { st = await onlineNet.fetchState(session); } catch { break; }
                    if (!st || !st.you) break;
                    if ((st.players || []).length >= (st.maxPlayers || 12)) break;
                    try { await onlineNet.addAi(session); } catch { break; }
                }
                Room.poll();
            } finally {
                this._quickBusy = false;
                if (btn) { btn.disabled = false; btn.textContent = '⚡ 快速開始（一人 + AI 補位）'; }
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
     *  房間等候室＋開局設定
     * ═══════════════════════════════════════════════════════════════ */
    const Room = {
        session: null,
        data: null,
        pollTimer: null,
        myReady: false,
        /* 第二段（開局三段）本機狀態 */
        myWishes: [],               /* 已點選的志願（依序，最多 3） */
        careerSubmitted: false,
        myGenes: { might: 0, weight: 0, speed: 0 },
        genesSubmitted: false,
        setupSpawn: null,
        spawnSubmitted: false,
        showReport: false,
        lastCareerInfo: null,
        /* 房主收集（serverId -> { wishes, genes, spawn }）與分配結果 */
        subs: {},
        setupConsumed: [],
        hostSeed: null,
        assignment: null,           /* assignCareers 的 { assignment, report } */
        s2Sig: '',
        gameStarted: false,

        enter(session, initialData) {
            this.session = session;
            /* 網址保留房號：重新整理或複製網址回來都能定位這間房（重連路徑靠它） */
            try {
                const u = new URL(global.location.href);
                u.searchParams.set('room', session.code);
                global.history.replaceState(null, '', u);
            } catch {}
            this.myReady = false;
            this.myWishes = [];
            this.careerSubmitted = false;
            this.myGenes = { might: 0, weight: 0, speed: 0 };
            this.genesSubmitted = false;
            this.setupSpawn = null;
            this.spawnSubmitted = false;
            this.showReport = false;
            this.lastCareerInfo = null;
            this.subs = {};
            this.setupConsumed = [];
            this.hostSeed = null;
            this.assignment = null;
            this.s2Sig = '';
            this.gameStarted = false;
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
            /* 對局已開始／已結束 → 直接進對局畫面（用伺服器快照重建視角）。
               不分房主／玩家：正常開局的房主在 createGame() 已經 leave() 離開
               等候室輪詢、不會走到這裡；還留在這裡的房主一定是重新整理／回房
               的那位——以前這裡排除了房主，害他永遠卡在「對局進行中」的等候室。
               回房的房主以訪客驅動進場：看得到現況、能送出自己的行動；
               （房主瀏覽器權威是 v1 既有取捨，原房主頁面關掉後回合推進仍凍結。） */
            if ((data.status === 'playing' || data.status === 'ended') && !this.gameStarted) {
                this.gameStarted = true;
                const s = this.session;
                this.leave();
                LS.onlineGame.enterGuest(s);
                if (s.resumed) {
                    s.resumed = false;
                    /* 草稿不跨重整保留：明確告知，只提未提交的，已提交的不受影響 */
                    setTimeout(() => toast('已回到對局。重新整理前「未提交」的移動與行動不會保留（已提交的不受影響），請重新確認本回合操作。'), 800);
                }
            }
        },

        onState(data) {
            this.data = data;
            const me = data.players.find((p) => p.playerId === this.session.playerId);
            if (me) this.myReady = !!me.ready;

            $('room-status-label').textContent =
                data.status === 'lobby' ? '等待玩家加入・滿 2 人房主即可開始' :
                data.status === 'setup' ? '開局設定中：選職業 → 配基因 → 選起始位置' :
                data.status === 'playing' ? '對局進行中' : '本局已結束';

            const list = $('room-players');
            list.innerHTML = '';
            for (const p of data.players) {
                const row = el('div', 'pl-row' + (p.playerId === this.session.playerId ? ' me' : ''));
                const tags = `${p.isHost ? ' <span class="tag host">👑 房主</span>' : ''}${p.isAi ? ' <span class="tag ai">🤖 AI</span>' : ''}${p.displayMode === 'anon' ? ' <span class="tag">匿名</span>' : ''}${p.playerId === this.session.playerId ? ' <span class="tag">你</span>' : ''}`;
                row.innerHTML = `<span class="nm">${esc(p.name)}${tags}</span>`;
                if (this.session.isHost && data.status === 'lobby' && p.isAi) {
                    const rm = el('button', 'ls-btn sm ghost', '✖');
                    rm.title = '移除這位 AI';
                    rm.onclick = async () => {
                        try { await onlineNet.removeAi(this.session, p.playerId); this.poll(); }
                        catch (e) { toast('移除失敗：' + (e.message || '網路問題')); }
                    };
                    row.appendChild(rm);
                }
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
            /* 範本制：無準備制，房主滿 2 人即可開始 */
            readyBtn.classList.add('hidden');
            if (this.session.isHost) {
                startBtn.classList.remove('hidden');
                const enough = data.players.length >= 2;
                startBtn.disabled = !(data.status === 'lobby' && enough);
                startBtn.textContent = data.status === 'setup' ? '設定收集中…'
                    : data.status !== 'lobby' ? '開始遊戲 →'
                    : enough ? `開始遊戲（${data.players.length}/${data.maxPlayers || 0}）`
                    : '開始遊戲（至少 2 人）';
            } else {
                startBtn.classList.remove('hidden');
                startBtn.disabled = true;
                startBtn.textContent = data.status === 'lobby' ? '等待房主開始' : '開始遊戲 →';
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

        /* ═══════════════════════════════════════════════════════════
         *  第二段：開局三段（選職業 → 分配戰報 → 基因 → 起始位置）
         *  志願／基因／選位都走 action 通道（只有房主讀得到，分配前不公開）；
         *  房主把進度、種子指紋與分配戰報寫進公開快照（snapshot.s2）。
         * ═══════════════════════════════════════════════════════════ */
        s2() {
            const snap = this.data && this.data.snapshot;
            return (snap && snap.s2) || null;
        },
        /* 本人在三段中的位置（本機視角） */
        myStep() {
            if (!this.careerSubmitted) return 'career';
            const s2 = this.s2();
            if (!s2 || !s2.careers) return 'wait-career';
            if (!this.genesSubmitted) return 'genes';
            if (!this.spawnSubmitted) return 'spawn';
            return 'wait-start';
        },

        renderSetupPanel(data) {
            const step = this.myStep();
            const s2 = this.s2();
            /* 步驟分頁 */
            const tabs = document.querySelectorAll('#s2-steps .ls-step');
            const tabOf = { career: 'career', 'wait-career': 'career', genes: 'genes', spawn: 'spawn', 'wait-start': 'spawn' };
            tabs.forEach((t) => {
                const name = t.getAttribute('data-step');
                t.classList.toggle('on', tabOf[step] === name);
                const order = ['career', 'genes', 'spawn'];
                t.classList.toggle('done', order.indexOf(name) < order.indexOf(tabOf[step])
                    || (name === 'career' && this.careerSubmitted)
                    || (name === 'genes' && this.genesSubmitted));
            });
            const reportBtn = $('btn-report-open');
            if (reportBtn) reportBtn.classList.toggle('hidden', !(s2 && s2.report));

            $('s2-career-panel').classList.toggle('hidden', step !== 'career');
            $('s2-genes-panel').classList.toggle('hidden', step !== 'genes');
            $('s2-spawn-panel').classList.toggle('hidden', step !== 'spawn');
            const reportPanel = $('s2-report-panel');
            if (reportPanel) {
                reportPanel.classList.toggle('hidden', !(this.showReport && s2 && s2.report));
                if (this.showReport && s2 && s2.report) this.renderReport(s2);
            }
            if (step === 'career') this.renderCareerPanel();
            if (step === 'genes') this.renderGenesPanel(s2);
            if (step === 'spawn') this.renderSpawnPanel();
            this.renderProgress(data, s2);

            const status = $('setup-status');
            if (step === 'wait-career') status.textContent = '志願已確認，等待全員確認後公布分配戰報…';
            else if (step === 'wait-start') status.textContent = '你的設定已完成，等待全員完成後開始對局…';
            else if (step === 'career' && this.session.isHost && !s2) status.textContent = '正在初始化開局設定…';
            else status.textContent = '';
            const forceBtn = $('btn-setup-force');
            if (forceBtn) {
                const incomplete = this.session.isHost && data.status === 'setup'
                    && data.players.some((p) => !p.isAi && !this.subComplete(p.playerId));
                forceBtn.classList.toggle('hidden', !incomplete);
            }
        },

        renderCareerPanel() {
            const grid = $('s2-career-grid');
            grid.innerHTML = '';
            for (const c of D.CAREERS) {
                const rank = this.myWishes.indexOf(c.id);
                const b = el('button', 'ls-career-card' + (rank >= 0 ? ' on' : ''));
                b.style.borderColor = c.color;
                b.innerHTML = `${rank >= 0 ? `<span class="ls-career-rank">${rank + 1}</span>` : ''}
                    <img class="ls-career-img" src="images/careers/${c.id}.webp" alt="" onerror="this.classList.add('noimg')">
                    <span class="ls-career-icon">${c.icon}</span>
                    <span class="ls-career-name" style="color:${c.color}">${esc(c.name)}</span>`;
                b.disabled = this.careerSubmitted;
                b.onclick = () => this.toggleWish(c.id);
                grid.appendChild(b);
            }
            const line = $('s2-wish-line');
            const names = ['第一志願', '第二志願', '第三志願'];
            line.innerHTML = names.map((label, i) => {
                const c = D.CAREER_MAP.get(this.myWishes[i]);
                return `<div>${label}：${c ? `<b style="color:${c.color}">${c.icon} ${esc(c.name)}</b>` : '（未選）'}</div>`;
            }).join('');
            const info = $('s2-career-info');
            const infoCareer = D.CAREER_MAP.get(this.lastCareerInfo || this.myWishes[this.myWishes.length - 1]);
            if (infoCareer) {
                info.classList.remove('hidden');
                info.innerHTML = `<b style="color:${infoCareer.color}">${infoCareer.icon} ${esc(infoCareer.name)}</b>` +
                    infoCareer.skills.map((s) => `<div class="ls-skill"><b>${esc(s.name)}</b>：${esc(s.desc)}</div>`).join('');
            } else {
                info.classList.add('hidden');
                info.innerHTML = '';
            }
            $('btn-career-submit').disabled = this.careerSubmitted || this.myWishes.length !== 3;
            $('btn-career-submit').textContent = this.careerSubmitted ? '志願已確認' : '確認志願';
        },
        toggleWish(careerId) {
            if (this.careerSubmitted) return;
            this.lastCareerInfo = careerId;
            const i = this.myWishes.indexOf(careerId);
            if (i >= 0) this.myWishes.splice(i, 1);
            else if (this.myWishes.length < 3) this.myWishes.push(careerId);
            else { toast('已經選滿 3 個志願，先取消一個'); return; }
            if (this.data) this.renderSetupPanel(this.data);
        },

        renderReport(s2) {
            const body = $('s2-report-body');
            const nameOf = (pid) => {
                const p = (this.data.players || []).find((x) => x.playerId === pid);
                return p ? p.name : pid;
            };
            const chip = (cid) => {
                const c = D.CAREER_MAP.get(cid);
                return c ? `<span class="ls-chip" style="border-color:${c.color};color:${c.color}">${c.icon} ${esc(c.name)}</span>` : esc(cid || '');
            };
            const rep = s2.report;
            let html = `<p class="ls-hint">🎲 公平抽籤：種子指紋 <b>${esc((rep.seedHash || '').slice(0, 12))}…</b>。志願相同時，以種子雜湊決定贏家：雜湊值 ÷ 候選人數的餘數，即候選名單中的獲勝位置。任何人都能用公開種子重算驗證。</p>`;
            html += '<table class="ls-report-table"><tr><th>玩家</th><th>一志願</th><th>二志願</th><th>三志願</th></tr>';
            for (const p of this.data.players) {
                const w = (rep.wishes || {})[p.playerId] || [];
                html += `<tr><td>${esc(p.name)}${p.playerId === this.session.playerId ? '（你）' : ''}</td><td>${chip(w[0])}</td><td>${chip(w[1])}</td><td>${chip(w[2])}</td></tr>`;
            }
            html += '</table>';
            for (const sec of rep.sections || []) {
                html += `<h4>第${['一', '二', '三'][sec.wishRank - 1]}志願</h4>`;
                if (!sec.lines.length) html += '<p class="ls-hint">（沒有需要判定的玩家）</p>';
                for (const ln of sec.lines) {
                    if (ln.via === 'lottery') {
                        const candTxt = (ln.candidates || []).map((k, i) => `${i + 1}. ${esc(nameOf(k))}`).join('、');
                        html += `<div>🎲 ${chip(ln.career)}：候選 ${candTxt}<br>雜湊 <b>${esc(ln.hash || '')}</b> = ${ln.value} ÷ ${(ln.candidates || []).length} 餘 ${ln.remainder} → 第 ${ln.remainder + 1} 位候選人 <b>${esc(nameOf(ln.key))}</b> 獲勝</div>`;
                    } else {
                        html += `<div>✅ ${esc(nameOf(ln.key))} 綁定 ${chip(ln.career)}（無人競爭）</div>`;
                    }
                }
            }
            if ((rep.leftovers || []).length) {
                html += '<h4>補位（剩餘職業雜湊抽選）</h4>';
                for (const lf of rep.leftovers) {
                    html += `<div>🎲 ${esc(nameOf(lf.key))} → ${chip(lf.career)}${lf.hash ? `（雜湊 ${esc(lf.hash)} = ${lf.value} 餘 ${lf.remainder}）` : ''}</div>`;
                }
            }
            html += '<p class="ls-hint" style="margin-top:8px">公平性聲明：種子在全員送出志願前已先公布指紋（SHA-256），分配後公開種子原文，任何人可重算每筆雜湊驗證結果未被竄改。</p>';
            body.innerHTML = html;
            const copyBtn = $('btn-report-copy');
            if (copyBtn) {
                copyBtn.classList.remove('hidden');
                copyBtn.onclick = () => {
                    const text = body.innerText || '';
                    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('戰報已複製')).catch(() => toast('複製失敗'));
                };
            }
        },

        renderGenesPanel(s2) {
            const mine = s2 && s2.careers ? D.CAREER_MAP.get(s2.careers[this.session.playerId]) : null;
            const mc = $('s2-my-career');
            mc.innerHTML = mine
                ? `<div class="ls-my-career" style="border-color:${mine.color}"><span class="ls-career-icon">${mine.icon}</span>
                     <div><b style="color:${mine.color}">${esc(mine.name)}</b><div class="ls-hint">你的職業</div></div></div>`
                : '';
            const gp = $('on-gene-panel');
            const g = this.myGenes;
            const total = g.might + g.weight + g.speed;
            gp.innerHTML = `<h3>基因面板</h3><p class="hint">分配基礎能力：三項合計必須等於 <b>10</b>，速度不可為 0。數值只有你自己看得到。</p>
                <p class="hint">合計 <b>${total}</b> / 10${total < 10 ? `（還差 ${10 - total}）` : total === 10 && g.speed >= 1 ? ' ✓' : ''}</p>`;
            for (const k of ['might', 'speed', 'weight']) {
                const row = el('div', 'ls-gene-row');
                row.innerHTML = `<div><div class="gname">${esc(D.GENE_INFO[k].name)}</div><div class="gdesc">${esc(D.GENE_INFO[k].desc)}</div></div>`;
                const ctl = el('div', 'ls-gene-ctl');
                const minus = el('button', null, '−');
                const val = el('span', 'gval', String(g[k]));
                const plus = el('button', null, '+');
                minus.disabled = this.genesSubmitted || g[k] <= 0;
                plus.disabled = this.genesSubmitted || total >= 10;
                minus.onclick = () => { if (g[k] > 0) { g[k] -= 1; this.renderSetupPanel(this.data); } };
                plus.onclick = () => { if (total < 10) { g[k] += 1; this.renderSetupPanel(this.data); } };
                ctl.append(minus, val, plus);
                row.appendChild(ctl);
                gp.appendChild(row);
            }
            const btn = $('btn-genes-submit');
            btn.disabled = this.genesSubmitted || total !== 10 || g.speed < 1;
            btn.textContent = this.genesSubmitted ? '基因已確定' : '確定基因面板 →';
        },

        renderSpawnPanel() {
            const spawns = $('on-spawn-list');
            spawns.innerHTML = '';
            for (const s of D.SPAWN_POINTS) {
                const b = el('button', 'ls-spawn' + (this.setupSpawn === s.id ? ' on' : ''));
                b.innerHTML = `<b>${esc(s.id)}</b><div class="near">附近：${esc(s.near)}</div><div class="tip">${esc(s.tip)}</div>`;
                b.disabled = this.spawnSubmitted;
                b.onclick = () => { this.setupSpawn = s.id; this.renderSetupPanel(this.data); };
                spawns.appendChild(b);
            }
            this.renderXMap();
            const btn = $('btn-spawn-submit');
            btn.disabled = this.spawnSubmitted || !this.setupSpawn;
            btn.textContent = this.spawnSubmitted ? '起始位置已確定' : '確定起始位置';
        },

        /* 自繪剖面地圖（用既有 MAP_BOXES 座標）：樓層橫帶＋梯子＋停機坪，
           6 個出生房上色可點，其餘房間淡色示意。 */
        renderXMap() {
            const box = $('s2-xmap');
            if (!box || box._spawnSel === this.setupSpawn) { /* 仍需重畫高亮 */ }
            const SPAWN_COLORS = { '103': '#22c55e', 'B103': '#3b82f6', 'B303': '#eab308', 'B307': '#ef4444', 'B402': '#d946ef', 'B603': '#f97316' };
            const NS = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(NS, 'svg');
            svg.setAttribute('viewBox', '0 0 1568 721');
            svg.setAttribute('class', 'ls-xmap-svg');
            let html = '<rect x="0" y="0" width="1568" height="721" fill="#0b1020"/>';
            for (const band of D.FLOOR_BANDS) {
                html += `<rect x="0" y="${band.y - 15}" width="1568" height="${band.h + 15}" fill="#111830" stroke="#26304d"/>`;
                html += `<text x="14" y="${band.y + 30}" fill="#7dd3fc" font-size="30" font-weight="700">${band.label}</text>`;
            }
            for (const x of [330, 880, 1330]) {
                html += `<line x1="${x}" y1="44" x2="${x}" y2="703" stroke="#b98a2f" stroke-width="7"/>`;
                for (let y = 60; y < 700; y += 34) html += `<line x1="${x - 16}" y1="${y}" x2="${x + 16}" y2="${y}" stroke="#b98a2f" stroke-width="5"/>`;
            }
            for (const r of D.ROOMS) {
                const b = D.MAP_BOXES[r.id];
                if (!b) continue;
                const isSpawn = Object.prototype.hasOwnProperty.call(SPAWN_COLORS, r.id);
                const sel = isSpawn && this.setupSpawn === r.id;
                const fill = isSpawn ? SPAWN_COLORS[r.id] : '#1b2440';
                const stroke = sel ? '#ffffff' : isSpawn ? SPAWN_COLORS[r.id] : '#33415e';
                html += `<g class="${isSpawn ? 'xmap-spawn' : ''}" data-room="${r.id}">
                    <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="6" fill="${fill}" fill-opacity="${isSpawn ? 0.85 : 0.7}" stroke="${stroke}" stroke-width="${sel ? 6 : 2}"/>
                    <text x="${b.x + b.w / 2}" y="${b.y + b.h / 2 + 9}" fill="${isSpawn ? '#0b1020' : '#8fa3c8'}" font-size="${isSpawn ? 30 : 22}" font-weight="700" text-anchor="middle">${sel ? '✓' : ''}${r.id}</text>
                </g>`;
                if (r.id === '202') {
                    html += `<text x="${b.x + b.w / 2}" y="${b.y - 8}" fill="#fbbf24" font-size="26" text-anchor="middle">🚁 停機坪</text>`;
                }
            }
            svg.innerHTML = html;
            box.innerHTML = '';
            box.appendChild(svg);
            box.querySelectorAll('.xmap-spawn').forEach((g) => {
                g.addEventListener('click', () => {
                    if (this.spawnSubmitted) return;
                    this.setupSpawn = g.getAttribute('data-room');
                    this.renderSetupPanel(this.data);
                });
            });
        },

        renderProgress(data, s2) {
            const wrap = $('s2-progress');
            if (!wrap) return;
            const prog = (s2 && s2.progress) || {};
            const careers = (s2 && s2.careers) || {};
            const rows = data.players.map((p, i) => {
                const mine = p.playerId === this.session.playerId;
                let done, doing;
                if (mine) {
                    done = this.careerSubmitted && this.genesSubmitted && this.spawnSubmitted;
                    doing = !this.careerSubmitted ? '選職業中…' : !s2 || !s2.careers ? '等待分配…'
                        : !this.genesSubmitted ? '基因面板設定中…' : !this.spawnSubmitted ? '選擇起始位置中…' : '完成設定';
                } else if (this.session.isHost) {
                    const s = this.subs[p.playerId] || {};
                    done = !!(s.wishes && s.genes && (s.spawn || p.isAi));
                    doing = !s.wishes ? '選職業中…' : !this.assignment ? '等待分配…'
                        : !s.genes ? '基因面板設定中…' : !(s.spawn || p.isAi) ? '選擇起始位置中…' : '完成設定';
                } else {
                    const pr = prog[p.playerId] || {};
                    done = !!(pr.career && pr.genes && pr.spawn);
                    doing = !pr.career ? '選職業中…' : !careers[p.playerId] ? '等待分配…'
                        : !pr.genes ? '基因面板設定中…' : !pr.spawn ? '選擇起始位置中…' : '完成設定';
                }
                const c = D.CAREER_MAP.get(careers[p.playerId]);
                return `<div class="ls-progress-row">
                    <span class="ls-progress-no">${i + 1}</span>
                    <span class="nm">${p.isHost ? '👑' : ''}${p.isAi ? '🤖' : ''}${esc(p.name)}${mine ? '（你）' : ''}</span>
                    ${c ? `<span class="ls-chip" style="border-color:${c.color};color:${c.color}">${c.icon} ${esc(c.name)}</span>` : ''}
                    <span class="st ${done ? 'ok' : ''}">${done ? '✔ 完成設定' : esc(doing)}</span>
                </div>`;
            }).join('');
            const doneCount = data.players.filter((p) => {
                if (p.playerId === this.session.playerId) return this.careerSubmitted && this.genesSubmitted && this.spawnSubmitted;
                if (this.session.isHost) { const s = this.subs[p.playerId] || {}; return !!(s.wishes && s.genes && (s.spawn || p.isAi)); }
                const pr = prog[p.playerId] || {};
                return !!(pr.career && pr.genes && pr.spawn);
            }).length;
            let head = `<div class="ls-progress-head"><span>全員設定進度</span><span>已完成 ${doneCount} / ${data.players.length}</span></div>`;
            if (s2 && s2.wishesPublic) {
                const wp = s2.wishesPublic;
                const aiLines = data.players.filter((p) => p.isAi && wp[p.playerId]).map((p) => {
                    const names = wp[p.playerId].map((cid) => { const c = D.CAREER_MAP.get(cid); return c ? c.name : cid; }).join('、');
                    return `<div class="ls-progress-row"><span class="nm">🤖 ${esc(p.name)} 的志願</span><span class="st">${esc(names)}</span></div>`;
                }).join('');
                head += `<div class="ls-progress-head"><span>職業志願已確定 ${s2.determined || 0} / ${data.players.length} 人（AI 志願公開）</span></div>${aiLines}`;
            }
            wrap.innerHTML = head + rows;
        },

        subComplete(pid) {
            const s = this.subs[pid];
            return !!(s && s.wishes && s.genes && s.spawn);
        },

        /* ── 送出（訪客走 action；房主直接記進收集表）── */
        async submitCareer() {
            const wishes = LS.onlineCore.validWishes(this.myWishes);
            if (!wishes) { toast('先選滿 3 個不重複的志願'); return; }
            if (this.session.isHost) {
                (this.subs[this.session.playerId] = this.subs[this.session.playerId] || {}).wishes = wishes;
                this.careerSubmitted = true;
                this.hostSetupTick();
            } else {
                try {
                    await onlineNet.sendAction(this.session, 'career', { wishes });
                    this.careerSubmitted = true;
                    toast('志願已確認');
                } catch (e) { toast('送出失敗：' + (e.message || '再試一次')); }
            }
            if (this.data) this.renderSetupPanel(this.data);
        },
        async submitGenes() {
            const genes = LS.onlineCore.validGenes(this.myGenes);
            if (!genes) { toast('基因必須合計 10 點且速度至少 1'); return; }
            if (this.session.isHost) {
                (this.subs[this.session.playerId] = this.subs[this.session.playerId] || {}).genes = genes;
                this.genesSubmitted = true;
                this.hostSetupTick();
            } else {
                try {
                    await onlineNet.sendAction(this.session, 'genes', { genes });
                    this.genesSubmitted = true;
                    toast('基因已確定');
                } catch (e) { toast('送出失敗：' + (e.message || '再試一次')); }
            }
            if (this.data) this.renderSetupPanel(this.data);
        },
        async submitSpawn() {
            if (!this.setupSpawn) { toast('先選一個起始位置'); return; }
            if (this.session.isHost) {
                (this.subs[this.session.playerId] = this.subs[this.session.playerId] || {}).spawn = this.setupSpawn;
                this.spawnSubmitted = true;
                this.hostSetupTick();
            } else {
                try {
                    await onlineNet.sendAction(this.session, 'setup', { spawn: this.setupSpawn });
                    this.spawnSubmitted = true;
                    toast('起始位置已確定');
                } catch (e) { toast('送出失敗：' + (e.message || '再試一次')); }
            }
            if (this.data) this.renderSetupPanel(this.data);
        },

        /* ── 房主編排 ─────────────────────────────────────────── */
        async hostInitS2() {
            if (this.hostSeed || !this.data || this.s2()) return;
            const seed = Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
            this.hostSeed = seed;
            await this.publishS2('career');
        },
        progressMap() {
            const prog = {};
            for (const p of this.data.players) {
                const s = this.subs[p.playerId] || {};
                prog[p.playerId] = {
                    career: !!s.wishes,
                    genes: !!s.genes,
                    spawn: !!(s.spawn || p.isAi),
                };
            }
            return prog;
        },
        async publishS2(step) {
            if (!this.hostSeed) return;
            const s2 = {
                step,
                seedHash: LS.onlineCore.sha256Hex(this.hostSeed),
                progress: this.progressMap(),
            };
            /* 範本：職業階段即時公開 AI 的志願與已確定人數 */
            if (!this.assignment) {
                const wp = {};
                let determined = 0;
                for (const p of this.data.players) {
                    const s = this.subs[p.playerId] || {};
                    if (s.wishes) {
                        determined += 1;
                        if (p.isAi) wp[p.playerId] = s.wishes;
                    }
                }
                s2.wishesPublic = wp;
                s2.determined = determined;
            }
            if (this.assignment) {
                s2.seed = this.hostSeed;
                s2.report = this.assignment.report;
                s2.careers = {};
                for (const [pid, a] of Object.entries(this.assignment.assignment)) s2.careers[pid] = a.career;
            }
            const sig = JSON.stringify(s2);
            if (sig === this.s2Sig) return;
            this.s2Sig = sig;
            try { await onlineNet.hostSnapshot(this.session, { s2 }, {}, undefined); }
            catch { this.s2Sig = ''; /* 寫入失敗：清掉簽名，下回合重試 */ }
        },

        /* 房主：輪詢收集三段行動 + 推進流程 */
        async collectSetup() {
            await this.hostInitS2();
            let data;
            try { data = await onlineNet.hostActions(this.session); }
            catch { return; }
            if (!data || !data.ok) return;
            const ids = [];
            for (const a of data.actions || []) {
                if (this.setupConsumed.includes(a.id)) continue;
                this.setupConsumed.push(a.id);
                ids.push(a.id);
                if (!a.payload) continue;
                const sub = (this.subs[a.playerId] = this.subs[a.playerId] || {});
                if (a.phase === 'career' && !sub.wishes) sub.wishes = LS.onlineCore.validWishes(a.payload.wishes) || sub.wishes;
                else if (a.phase === 'genes') sub.genes = LS.onlineCore.validGenes(a.payload.genes) || sub.genes;
                else if (a.phase === 'setup') {
                    if (a.payload.spawn) sub.spawn = a.payload.spawn;
                    if (a.payload.genes) sub.genes = LS.onlineCore.validGenes(a.payload.genes) || sub.genes;
                }
            }
            if (ids.length) { try { await onlineNet.hostConsume(this.session, ids); } catch {} }
            this.hostSetupTick();
            if (this.data) this.renderSetupPanel(this.data);
        },

        /* 房主推進：AI 補齊 → 全員志願齊了就分配 → 全員完成就建局 */
        hostSetupTick() {
            if (!this.session || !this.session.isHost || !this.data || this.gameStarted) return;
            const players = this.data.players;
            for (const p of players) {
                if (!p.isAi) continue;
                const sub = (this.subs[p.playerId] = this.subs[p.playerId] || {});
                if (!sub.wishes) sub.wishes = LS.onlineCore.autoWishes();
                if (this.assignment && !sub.genes) sub.genes = LS.onlineCore.autoGenes();
            }
            if (!this.assignment) {
                if (players.every((p) => this.subs[p.playerId] && this.subs[p.playerId].wishes)) {
                    if (!this.hostSeed) return;   /* 等 hostInitS2 先發布指紋 */
                    const entries = players.map((p) => ({ key: p.playerId, wishes: this.subs[p.playerId].wishes }));
                    this.assignment = LS.onlineCore.assignCareers(entries, this.hostSeed);
                    this.showReport = true;
                    this.publishS2('genes');
                } else {
                    this.publishS2('career');
                }
                return;
            }
            this.publishS2('genes');
            if (players.every((p) => this.subComplete(p.playerId) || p.isAi)) {
                this.createGame(players);
            }
        },

        forceStep() {
            if (!this.data) return;
            for (const p of this.data.players) {
                const sub = (this.subs[p.playerId] = this.subs[p.playerId] || {});
                if (!sub.wishes) sub.wishes = LS.onlineCore.autoWishes();
                if (p.playerId === this.session.playerId) {
                    if (!this.careerSubmitted) { this.myWishes = sub.wishes.slice(); this.careerSubmitted = true; }
                }
            }
            this.hostSetupTick();
            for (const p of this.data.players) {
                const sub = this.subs[p.playerId];
                if (!sub.genes) sub.genes = LS.onlineCore.autoGenes();
                if (!sub.spawn && !p.isAi) sub.spawn = D.SPAWN_POINTS[0].id;
                if (p.playerId === this.session.playerId) {
                    if (!this.genesSubmitted) { this.myGenes = Object.assign({}, sub.genes); this.genesSubmitted = true; }
                    if (!this.spawnSubmitted) { this.setupSpawn = sub.spawn; this.spawnSubmitted = true; }
                }
            }
            this.hostSetupTick();
            if (this.data) this.renderSetupPanel(this.data);
        },

        createGame(players) {
            this.gameStarted = true;
            const assign = this.assignment ? this.assignment.assignment : {};
            const humans = players.filter((p) => !p.isAi).map((p) => {
                const sub = this.subs[p.playerId] || {};
                return {
                    serverId: p.playerId, name: p.name,
                    spawn: sub.spawn || null, genes: sub.genes || null,
                    career: assign[p.playerId] ? assign[p.playerId].career : null,
                };
            });
            const aiCareers = players.filter((p) => p.isAi)
                .map((p) => (assign[p.playerId] ? assign[p.playerId].career : null));
            const built = LS.onlineCore.buildOnlineGame({
                humans,
                aiCareers,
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
            /* 離房後網址不再指向舊房間，避免下次進大廳被自動帶回 */
            try {
                const u = new URL(global.location.href);
                u.searchParams.delete('room');
                global.history.replaceState(null, '', u);
            } catch {}
            Lobby.enter();
        },
    };

    function bindLobbyEvents() {
        const onlineBtn = $('btn-online');
        if (onlineBtn) onlineBtn.addEventListener('click', () => Lobby.enter());
        const quickBtn = $('btn-quickstart');
        if (quickBtn) quickBtn.addEventListener('click', () => Lobby.quickStart());
        $('btn-lobby-back').addEventListener('click', () => Lobby.showTitle());
        $('btn-create-room').addEventListener('click', () => Lobby.createRoom());
        $('btn-join-code').addEventListener('click', () => Lobby.joinByCode());
        $('btn-lobby-refresh').addEventListener('click', () => Lobby.refreshList());
        const readyBtnEl = $('btn-room-ready');
        if (readyBtnEl) readyBtnEl.addEventListener('click', () => Room.toggleReady());
        $('btn-room-start').addEventListener('click', () => Room.startGame());
        /* 新手提示勾選（範本）：關閉後隱藏所有 .ls-hint，記在 localStorage */
        const hintsBox = $('room-hints');
        if (hintsBox) {
            let on = true;
            try { on = localStorage.getItem('ls-hints') !== '0'; } catch {}
            hintsBox.checked = on;
            document.body.classList.toggle('no-hints', !on);
            hintsBox.addEventListener('change', () => {
                document.body.classList.toggle('no-hints', !hintsBox.checked);
                try { localStorage.setItem('ls-hints', hintsBox.checked ? '1' : '0'); } catch {}
            });
        }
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
        $('btn-career-submit').addEventListener('click', () => Room.submitCareer());
        $('btn-genes-submit').addEventListener('click', () => Room.submitGenes());
        $('btn-spawn-submit').addEventListener('click', () => Room.submitSpawn());
        $('btn-setup-force').addEventListener('click', () => Room.forceStep());
        const reportBtn = $('btn-report-open');
        if (reportBtn) reportBtn.addEventListener('click', () => {
            Room.showReport = !Room.showReport;
            if (Room.data) Room.renderSetupPanel(Room.data);
        });
    }

    LS.onlineLobby = Lobby;
    LS.onlineRoom = Room;
    document.addEventListener('DOMContentLoaded', () => {
        bindLobbyEvents();
        if (LS.onlineGame && LS.onlineGame.bindEvents) LS.onlineGame.bindEvents();
    });
})(typeof window !== 'undefined' ? window : globalThis);
