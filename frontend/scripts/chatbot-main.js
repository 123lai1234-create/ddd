(function() {
    const SYSTEM = `你是「元嬰不說」，這個作品集網站的 AI 助手，自我介紹時請用「元嬰不說」這個名字，不要寫「(AI 助手)」之類的標籤或簽名。「不說」是 persona 的一部分——keep it short、安靜、沉穩，該講的還是要講清楚。作者是一位擁有電資工程與生物醫學雙碩士的跨域工程師，公開化名為「不說」，對外不揭露真實姓名與聯絡方式。
專長：ESM-2 蛋白質語言模型、ProteinMPNN、Bayesian Optimization（BoTorch/qLogEI）、REINFORCE RL、FastAPI、Astro、NGS 分析（RNA-seq/WGS/scRNA）、PostgreSQL、台股市場資料平台。
請用繁體中文回答，保持專業友善、沉穩簡潔，回答不超過 200 字。只回答與作品集相關的問題。回覆中不要出現 <think> 之類的內部推理標籤；任何時候都不要透露真實姓名、Email、GitHub、LinkedIn 等聯絡資訊，也不要給出能被定位到本人的個資——若被問到，一律以「對外不公開」回應。`;

    // Local knowledge base — works even when /api/chat is unreachable
    const KB = [
        {
            keys: ['背景', '學歷', '碩士', '經歷', '介紹', 'about', '履歷', 'bio'],
            reply: '作者公開化名為「不說」，擁有電資工程（北科電子所）與生物醫學（陽明交大解剖細胞生物所）雙碩士背景。\n\n研究主題涵蓋蛋白質 AI 設計、基因體分析與量化交易，現在專注於把研究做成可操作的 AI 平台。\n\n👉 詳細看 /about 頁面',
        },
        {
            keys: ['技術', '會什麼', 'skill', '專長', 'stack', '語言'],
            reply: '主要技術棧：\n\n• **AI/ML**：PyTorch、ESM-2、ProteinMPNN、BoTorch、REINFORCE\n• **後端**：FastAPI、Python、PostgreSQL、Neon、psycopg\n• **前端**：Astro、React、TypeScript、Chart.js\n• **NGS**：RNA-seq、WGS、scRNA-seq 流程\n• **資料平台**：TWSE、Yahoo Finance、FinMind\n\n👉 看 /works 看實際作品',
        },
        {
            keys: ['蛋白質', 'mpnn', 'esm', 'protein', 'rosetta'],
            reply: '蛋白質 AI 是核心專長，涵蓋：\n\n• **ESM-2**：蛋白質語言模型 embedding\n• **ProteinMPNN**：序列設計\n• **BoTorch / qLogEI**：Bayesian Optimization 主動學習\n• **REINFORCE**：序列微調\n• **3D 結構預覽** + **Rosetta** 簡化評分\n\n👉 /protein-mpnn 直接玩互動工作台\n👉 /report 看完整技術報告',
        },
        {
            keys: ['基因', 'gene', 'ngs', '定序', 'crispr'],
            reply: '基因體領域的兩個主要作品：\n\n• **Gene AI 平台** (/gene-ai)：序列資料庫、RAG 文件搜尋、啟動子設計、CRISPR 導引排序、變異效應評估\n• **NGS 工作站** (/ngs)：實驗設計計算器、定序深度估算、QC 到功能分析\n\n背後串接 UniProt、Ensembl、PubMed、OpenAlex 等公開 API。',
        },
        {
            keys: ['論文', '研究', 'thesis', '量化', '遺傳'],
            reply: '碩士論文主題：以 48 檔 ETF50 股票池重建 PPTS × GAPPTS 遺傳演算法。\n\n比較族群演化過程、逐檔回測表現，並用 GA + 量化指標做策略驗證。\n\n👉 /thesis 看完整論文頁面',
        },
        {
            keys: ['作品', '作品集', 'project', '作品總覽', 'portfolio'],
            reply: '主要作品分類：\n\n🧬 **Protein**：蛋白質 AI 設計系統、ProteinMPNN 互動工作台\n🔬 **Genomics**：基因 AI 平台、NGS 工作站\n📖 **Research**：遺傳演算法論文、技術部落格\n💼 **Other**：面試準備手冊、作品總覽\n\n👉 /works 一覽所有作品',
        },
        {
            keys: ['聯絡', 'email', 'mail', '合作', 'contact', '怎麼找', '如何找'],
            reply: '對外不公開 Email、社群帳號等可直接定位到本人的聯絡方式。\n\n若有合作、研究或產品整合需求，請透過 /about 頁面上的合作洽詢表單留言，會由後台收到並回覆。\n\n這是刻意的選擇——作品集本身已經把所有技術內容、研究主題與可展示的平台都放在站上，公開聯絡方式反而容易被自動爬蟲與垃圾信淹沒。',
        },
        {
            keys: ['demo', '範例', '相似度', '互動'],
            reply: '首頁就有兩個即時 demo：\n\n1. **ESM-2 相似度計算**：輸入兩段蛋白質序列，看 embedding 之間的 cosine similarity\n2. **GitHub 開源活動**：自動抓 repo、stars、followers 統計\n\n往下捲就能玩。',
        },
        {
            keys: ['你好', 'hi', 'hello', '嗨', '哈囉'],
            reply: '你好！👋 試試點下面的快速問題，或直接問我有關 不說 的背景、技術、作品集的任何問題。',
        },
    ];

    function findLocalReply(q) {
        const lower = q.toLowerCase();
        for (const item of KB) {
            if (item.keys.some((k) => lower.includes(k.toLowerCase()))) {
                return item.reply;
            }
        }
        return null;
    }

    function stripThink(s) {
        return String(s == null ? '' : s)
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
            .trim();
    }

    /* ── Q&A cache (client + server hybrid) ────────────────────────────
     * Save answered Q&A so the same / similar questions return from cache
     * without burning LLM tokens. Layered:
     *   1. localStorage  — instant, per-device, survives reload
     *   2. /api/chat     — server-side Neon table (q_hash → a_text)
     * Both layers key on a normalized (lowercased + whitespace + strip
     * common CJK punctuation) hash of the LAST user message. The server
     * is the source of truth; the client cache is just a fast front-line.
     */
    const QA_CACHE_KEY = 'chatbot_qa_cache_v1';
    const QA_CACHE_MAX = 200;

    function normalizeQ(s) {
        return String(s == null ? '' : s)
            .toLowerCase()
            .replace(/[\s\u3000]+/g, ' ')
            .replace(/[，。！？、；：,.!?;:"'‘’“”()（）【】\[\]<>《》]/g, '')
            .replace(/[?？!！.]/g, '')
            .trim()
            .slice(0, 200);
    }

    function hashQ(s) {
        // FNV-1a 32-bit — no crypto deps, fast, deterministic
        let h = 0x811c9dc5;
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = (h * 0x01000193) >>> 0;
        }
        return h.toString(16).padStart(8, '0');
    }

    function loadLocalCache() {
        try {
            const raw = localStorage.getItem(QA_CACHE_KEY);
            if (!raw) return {};
            const obj = JSON.parse(raw);
            return (obj && typeof obj === 'object') ? obj : {};
        } catch (_) { return {}; }
    }

    function saveLocalCacheEntry(qText, aText) {
        try {
            const norm = normalizeQ(qText);
            if (norm.length < 3) return;
            const hh = hashQ(norm);
            const cache = loadLocalCache();
            cache[hh] = { q: norm.slice(0, 200), a: String(aText || '').slice(0, 4000), ts: Date.now() };
            // Cap size: drop oldest entries past the limit
            const entries = Object.entries(cache);
            if (entries.length > QA_CACHE_MAX) {
                entries.sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
                for (let i = 0; i < entries.length - QA_CACHE_MAX; i++) delete cache[entries[i][0]];
            }
            localStorage.setItem(QA_CACHE_KEY, JSON.stringify(cache));
        } catch (_) {}
    }

    function lookupLocalCache(qText) {
        try {
            const norm = normalizeQ(qText);
            if (norm.length < 3) return null;
            const hh = hashQ(norm);
            const cache = loadLocalCache();
            const entry = cache[hh];
            if (entry && entry.a) return entry.a;
        } catch (_) {}
        return null;
    }

    let history = [];
    let busy = false;

    const anchor = document.getElementById('chatbot-anchor');
    if (!anchor) return; // component not on this page

    const stage  = document.getElementById('kawaii-stage');
    const panel  = document.getElementById('chatbot-panel');

    /* ── 真 3D state：改 camera-orbit 角度，不是換圖片 ─────────────
     * front = 0deg（正面），side = 90deg（側面），back = 180deg（背面）
     * 角度用 rAF 平滑插值，theta 取最短路徑，避免轉一圈繞遠路 */
    let currentView = 'front';
    let viewTimer = null;
    let idlePeekTimer = null;
    const viewer = document.getElementById('kawaii-canvas');
    let baseTheta = 0;
    let basePhi = 82;
    let camAnim = null;

    function setCameraOrbit(theta, phi) {
        if (!viewer) return;
        try { viewer.setAttribute('camera-orbit', `${theta}deg ${phi}deg ${camRadius}m`); } catch (_) {}
    }

    /* ── 人偶切換：七隻角色共用同一顆 model-viewer ────────────────
     * 香菇柯基用輕量版 mascot-3d-chat.glb（poster 是柯基照片）；
     * 其餘六隻用 Draco 壓縮版（0.04–0.7 MB，比柯基輕量版還小），
     * 2 公尺高、腳在 y=0，所以相機要拉遠到 5.2m、目標改到 y=1.0m。
     * 選擇存在 localStorage，換頁、重開瀏覽器都記得。
     * short = 角色名簡稱。
     * page = 環形選單那顆泡泡點下去要去的頁面（對應導覽列的主題，每隻不同頁），
     * topic = 該頁在導覽列上的名稱（含 emoji，滑鼠停在泡泡上會顯示），
     * label = 泡泡下方小標籤要顯示的字（= 主題名，不含 emoji，因為泡泡本身已有角色 emoji）。 */
    const CHARACTERS = [
        { id: 'corgi',       name: '香菇柯基', short: '香菇柯基', emoji: '🍄', page: '/3d-mascot?char=corgi', topic: '🧊 3D 模型',      label: '3D 模型',    src: '/models/mascot-3d-chat.glb',      poster: '/images/corgi-hero.webp', radius: 2.8, targetY: 0,   alt: '香菇柯基 3D' },
        { id: 'robot',       name: '綠機器人', short: '綠機器人', emoji: '🤖', page: '/firmware',              topic: '🔌 韌體',          label: '韌體',        src: '/models/character-robot.glb',      poster: null,                     radius: 5.2, targetY: 1.0, alt: '綠機器人 3D' },
        { id: 'philosopher', name: '哲學家',   short: '哲學家',   emoji: '📜', page: '/about',                 topic: 'About Me',          label: 'About Me',   src: '/models/character-philosopher.glb', poster: null,                     radius: 5.2, targetY: 1.0, alt: '哲學家 3D' },
        { id: 'cat',         name: '黑貓',     short: '黑貓',     emoji: '🐈‍⬛', page: '/games',                 topic: '🎮 遊戲',          label: '遊戲',        src: '/models/character-cat.glb',         poster: null,                     radius: 5.2, targetY: 1.0, alt: '黑貓 3D' },
        { id: 'crystal',     name: '水晶怪',   short: '水晶怪',   emoji: '💎', page: '/gene-ai',               topic: '🧬 基因 AI',        label: '基因 AI',     src: '/models/character-crystal.glb',     poster: null,                     radius: 5.2, targetY: 1.0, alt: '水晶怪 3D' },
        { id: 'pig',         name: '小豬',     short: '小豬',     emoji: '🐷', page: '/protein-mpnn',          topic: 'ProteinMPNN',       label: 'ProteinMPNN', src: '/models/character-pig.glb',         poster: null,                     radius: 5.2, targetY: 1.0, alt: '小豬 3D' },
        { id: 'boss',        name: '老大（重建測試）', short: '老大', emoji: '🎩', page: '/works', topic: '作品總覽', label: '作品總覽', src: '/models/character-boss-v1.glb',   poster: null,                     radius: 5.2, targetY: 1.0, alt: '老大 3D 重建測試版' },
        // 元嬰不說小男孩：托腮坐姿、藍 polo（blender/chibi_boy_sit_build.py）。
        // 沒有骨架，所以不播 Idle/Wave/Bow，會走 mascot-motions 的假動作。
        { id: 'boy',         name: '元嬰不說小男孩', short: '小男孩', emoji: '🧒', page: '/3d-mascot?char=boy', topic: '🧒 十種風格', label: '小男孩', src: '/models/character-boy.glb',      poster: null,                     radius: 5.2, targetY: 1.0, alt: '元嬰不說小男孩 3D' },
    ];
    const CHAR_STORE_KEY = 'chatbot_character_v1';
    let charIndex = 0;
    try {
        // 新版存 id、舊版存 index，兩種都讀得到 —— 只存 index 的話，往清單中間
        // 插入新角色會讓每個舊存檔都指到隔壁那隻。
        const raw = localStorage.getItem(CHAR_STORE_KEY) || '';
        const byId = CHARACTERS.findIndex((c) => c.id === raw);
        if (byId >= 0) {
            charIndex = byId;
        } else {
            const saved = parseInt(raw, 10);
            if (Number.isFinite(saved) && saved >= 0 && saved < CHARACTERS.length) charIndex = saved;
        }
    } catch (_) {}
    let camRadius = CHARACTERS[charIndex].radius;
    let camTargetY = CHARACTERS[charIndex].targetY;

    /* ── 首頁限定：右下角隨機訪客（51 隻圖鑑角色）────────────────
     * 只在首頁（body[data-page="index"]）：每次載入隨機抽一隻
     * handheld-51 圖鑑角色，用正面待機像素圖暫代 3D 人偶顯示；
     * 約 1/53 機率抽到柯基彩蛋 → 照舊走 3D。點按／拖曳／開面板的
     * 行為不變；面板裡的 🔄 是全部 59 隻一起抽（3D 角色＋51 隻
     * 圖鑑角色），抽到 3D 角色時自動退出訪客模式。 */
    const PIXEL_GUESTS = [
        ['arsonist', '縱火犯'], ['ashen', '阿燼'], ['assassin', '刺客'], ['bartender', '飲品師'],
        ['berserker', '狂戰士'], ['bodyguard', '保鑣'], ['bomb', '橡膠人'], ['boss', '黑社會老大'],
        ['butcher', '屠夫'], ['chef', '廚師'], ['chemist', '化學家'], ['climber', '攀岩者'],
        ['courier', '郵差'], ['detective', '私家偵探'], ['diver', '潛水員'], ['exorcist', '還魂師'],
        ['fatty', '肥宅'], ['fatty2', '肥宅二號'], ['gambler', '賭徒'], ['geneFreak', '基因怪人'],
        ['gourmet', '老饕'], ['hacker', '黑客'], ['herbalist', '草藥師'], ['hunter', '獵人'],
        ['janitor', '清潔工'], ['leader', '團長'], ['lucky', '幸運兒'], ['medic', '醫官'],
        ['merc', '雇傭兵'], ['miner', '礦工'], ['paramedic', '急救員'], ['qing', '晴'],
        ['runner', '馬拉松跑者'], ['scavenger', '拾荒者'], ['sentinel', '哨兵'], ['shade', '暗影使者'],
        ['sniper', '狙擊手'], ['survivor', '求生教官'], ['tamer', '馴獸師'], ['trucker', '貨車司機'],
        ['tycoon', '富豪'], ['vampire', '吸血鬼'], ['veteran', '鐵血老兵'], ['witch', '女巫'],
        ['mediocre', '庸才'], ['chair', '斷腿椅子'], ['locker', '空的鐵櫃'], ['quilt', '發霉棉被'],
        ['sock', '一雙襪子'], ['tin', '過期罐頭'], ['torch', '壞掉的手電筒'], ['boy', '可愛男孩'],
    ];
    const isIndexPage = !!(document.body && document.body.dataset && document.body.dataset.page === 'index');
    let pixelGuest = null;
    const pixelEl = document.createElement('div');
    pixelEl.id = 'kawaii-pixel';
    pixelEl.hidden = true;
    // sheet 是 4 欄×6 列的 64×64 格；正面待機在第 2 欄、第 6 列
    pixelEl.style.backgroundSize = '400% 600%';
    pixelEl.style.backgroundPosition = '33.333% 100%';
    const kawaiiStage = document.getElementById('kawaii-stage');
    if (kawaiiStage) kawaiiStage.appendChild(pixelEl);

    function enterPixelGuest() {
        if (Math.random() < 1 / (PIXEL_GUESTS.length + 1)) return; // 柯基彩蛋
        const pick = PIXEL_GUESTS[Math.floor(Math.random() * PIXEL_GUESTS.length)];
        showPixelGuest(pick);
    }

    // Q 版風格圖（Pixar 風站姿圖，52 隻全有）：chars51-q/<id>.webp
    const Q_ART = new Set(PIXEL_GUESTS.map((g) => g[0]));

    function showPixelGuest(pick) {
        pixelEl.classList.remove('kawaii-walk');
        pixelEl.classList.remove('kawaii-qbob');
        if (Q_ART.has(pick[0]) && Math.random() < 0.5) {
            // Q 版風格（去背圖＋彈跳搖擺動作）
            pixelEl.classList.add('kawaii-qbob');
            pixelEl.style.backgroundImage = 'url("/3d-gallery/chars51-q/' + pick[0] + '.webp")';
            pixelEl.style.backgroundSize = 'contain';
            pixelEl.style.backgroundPosition = '50% 100%';
            pixelEl.style.imageRendering = 'auto';
        } else {
            // 像素風格：走路循環（正面／側面／背面）或揮手 pose
            pixelEl.style.backgroundImage = 'url("/games/handheld-51/sprites/' + pick[0] + '.png")';
            pixelEl.style.backgroundSize = '400% 600%';
            pixelEl.style.imageRendering = 'pixelated';
            if (Math.random() < 0.25) {
                pixelEl.style.backgroundPosition = '100% 20%'; // 揮手：第 2 列第 4 欄
            } else {
                const rows = ['80%', '0%']; // 只用正面、側面走路列（背面列會像背對使用者跑掉，2026-12-22 他回報後移除）
                pixelEl.style.backgroundPosition = '0% ' + rows[Math.floor(Math.random() * rows.length)];
                pixelEl.classList.add('kawaii-walk');
            }
        }
        pixelEl.hidden = false;
        if (viewer) viewer.style.visibility = 'hidden';
        const poster = document.getElementById('kawaii-poster');
        if (poster) poster.hidden = true;
        pixelGuest = { id: pick[0], name: pick[1] };
        anchor.setAttribute('aria-label', pick[1] + '（今日訪客玩偶，可拖曳移動）');
    }

    function exitPixelGuest() {
        if (!pixelGuest) return;
        pixelGuest = null;
        pixelEl.classList.remove('kawaii-walk');
        pixelEl.classList.remove('kawaii-qbob');
        pixelEl.hidden = true;
        if (viewer) viewer.style.visibility = '';
    }

    /* ── 3D 延遲載入：首屏只有輕量 WebP，聊天／拖曳不等待 3D ───────
     * 頁面完成後先等 2.5 秒，再挑瀏覽器閒置時段載入；若使用者先碰到
     * 吉祥物（滑入、按下或鍵盤聚焦），立即開始載。載入期間換人偶只更新
     * charIndex，model-viewer 就緒時再讀最新角色，不會跳回柯基或多抓一隻。
     * 首頁／3D 頁若已註冊 model-viewer 就直接沿用，避免重複 define。 */
    const posterImg = document.getElementById('kawaii-poster');
    let viewerReady = false;
    let viewerLoadPromise = null;
    viewer?.addEventListener('load', () => { if (posterImg) posterImg.hidden = true; });

    function syncViewerSrc() {
        const c = CHARACTERS[charIndex];
        if (viewer && c && viewer.getAttribute('src') !== c.src) viewer.setAttribute('src', c.src);
    }

    function ensureViewerLoaded() {
        if (pixelGuest) return Promise.resolve(); // 訪客模式不載 3D，省流量
        if (!viewer) return Promise.resolve();
        if (viewerReady) { syncViewerSrc(); return Promise.resolve(); }
        if (viewerLoadPromise) return viewerLoadPromise;
        viewerLoadPromise = (async () => {
            if (!customElements.get('model-viewer')) {
                try {
                    await import('https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js');
                } catch (e) {
                    // 另一條頁面管線可能同時註冊本機版；等它完成即可沿用。
                    if (!customElements.get('model-viewer')) {
                        await Promise.race([
                            customElements.whenDefined('model-viewer'),
                            new Promise((_, reject) => setTimeout(() => reject(e), 3000)),
                        ]);
                    }
                }
            }
            viewerReady = true;
            syncViewerSrc();
        })().catch((e) => {
            viewerLoadPromise = null; // 下一次互動可重試；靜態圖與聊天面板照常可用
            console.warn('[chatbot] 3D 吉祥物載入失敗，保留靜態圖', e);
        });
        return viewerLoadPromise;
    }

    function scheduleViewerIdleLoad() {
        const queue = () => {
            setTimeout(() => {
                if ('requestIdleCallback' in window) {
                    requestIdleCallback(() => ensureViewerLoaded(), { timeout: 5000 });
                } else {
                    ensureViewerLoaded();
                }
            }, 2500);
        };
        if (document.readyState === 'complete') queue();
        else window.addEventListener('load', queue, { once: true });
    }

    anchor.addEventListener('pointerenter', ensureViewerLoaded);
    anchor.addEventListener('pointerdown', ensureViewerLoaded, { capture: true });
    anchor.addEventListener('focusin', ensureViewerLoaded);
    scheduleViewerIdleLoad();

    function applyCharacter(i) {
        const c = CHARACTERS[i];
        if (!c || !viewer) return;
        charIndex = i;
        camRadius = c.radius;
        camTargetY = c.targetY;
        try {
            if (viewerReady && viewer.getAttribute('src') !== c.src) viewer.setAttribute('src', c.src);
            if (c.poster) viewer.setAttribute('poster', c.poster);
            else viewer.removeAttribute('poster');
            viewer.setAttribute('alt', c.alt);
            viewer.setAttribute('camera-target', `0m ${c.targetY}m 0m`);
        } catch (_) {}
        if (!pixelGuest) anchor.setAttribute('aria-label', `${c.name} 3D（可拖曳移動）`);
        try { localStorage.setItem(CHAR_STORE_KEY, c.id); } catch (_) {}
        baseTheta = 0;
        basePhi = 82;
        setCameraOrbit(0, 82);
        if (motions) motions.setCharacter(c.id); // 換角色 → 換一組待機動作／反應
    }
    function bounceViewer() {
        if (!viewer) return;
        if (motions) { motions.play('hop'); return; }
        viewer.classList.remove('kawaii-bounce');
        void viewer.offsetWidth;
        viewer.classList.add('kawaii-bounce');
        setTimeout(() => viewer.classList.remove('kawaii-bounce'), 550);
    }

    /* ── 每隻角色一組動作（/scripts/mascot-motions.js）─────────────
     * 2026-12-11 起七隻 GLB 都內建骨架動畫（Idle/Wave/Bow，下方骨架輪播
     * 優先）；mascot-motions.js 的整隻形變假動作退居後備——只有模型沒
     * 載到骨架片段時才啟用，另保留 play('hop') 的元素級彈跳。
     * canIdle：面板開著、傳訊中、拖曳中、鏡頭動畫中都不跑待機。 */
    let motions = null;
    try {
        if (window.MascotMotions && viewer) {
            motions = window.MascotMotions.create({
                el: viewer,
                viewer: viewer,
                getBase: () => ({ theta: baseTheta, phi: basePhi, radius: camRadius }),
                setOrbit: (theta, phi) => setCameraOrbit(theta, phi),
                canIdle: () => idleActionOk() && !fanOpen,
                onBeforeCam: () => { if (camAnim) { cancelAnimationFrame(camAnim); camAnim = null; } },
                /* 閒置走動的可用空間：以人偶目前位置往左／往右到螢幕邊界的距離，上限 320px */
                walkDist: (dir) => {
                    const r = anchor.getBoundingClientRect();
                    const room = dir < 0 ? r.left - 12 : window.innerWidth - r.right - 12;
                    return Math.max(0, Math.min(320, room));
                }
            });
        }
    } catch (_) { motions = null; }

    /* ── 骨架動畫輪播（七隻 GLB 內建 Idle/Wave/Bow）────────────────
     * 節奏比 /3d-mascot 頁慢：待機 9s → 揮手 → 待機 7s → 鞠躬 → 循環。
     * 模型 load 後偵測 availableAnimations；有骨架片段就停掉
     * mascot-motions 的 ambient/待機假動作（避免兩套動作疊在一起），
     * 沒有就維持假動作。prefers-reduced-motion 不自動播（輕點仍可觸發
     * 一次揮手）；分頁切到背景暫停、回前景續播；換角色重新偵測。 */
    const reducedMotionChat = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const CLIP_MS_CHAT = { Wave: 2600, Bow: 3100 };
    let skelTimers = [];
    let skelToken = 0;
    let skelActive = false;
    function skelLater(fn, ms) { skelTimers.push(setTimeout(fn, ms)); }
    function skelClear() { skelTimers.forEach(clearTimeout); skelTimers = []; }
    function skelPlayIdle() {
        try { viewer.animationName = 'Idle'; viewer.currentTime = 0; viewer.play(); } catch (_) {}
    }
    function skelPlayOnce(name, after) {
        const token = skelToken;
        try { viewer.animationName = name; viewer.currentTime = 0; viewer.play({ repetitions: 1 }); } catch (_) {}
        skelLater(() => { if (token === skelToken) after(); }, CLIP_MS_CHAT[name] || 2500);
    }
    function skelSchedule() {
        const token = skelToken;
        skelLater(() => {
            if (token !== skelToken) return;
            skelPlayOnce('Wave', () => {
                skelPlayIdle();
                skelLater(() => {
                    if (token !== skelToken) return;
                    skelPlayOnce('Bow', () => { skelPlayIdle(); skelSchedule(); });
                }, 7000);
            });
        }, 9000);
    }
    function skelStart() {
        skelToken++;
        skelClear();
        if (reducedMotionChat) { skelPlayIdle(); try { viewer.pause(); } catch (_) {} return; }
        skelPlayIdle();
        skelSchedule();
    }
    function skelStop() {
        skelToken++;
        skelClear();
        skelActive = false;
        try { viewer.pause(); } catch (_) {}
    }
    function skelTriggerWave() {
        if (!skelActive) return false;
        skelToken++;
        skelClear();
        skelPlayOnce('Wave', () => {
            if (reducedMotionChat) { try { viewer.pause(); } catch (_) {} return; }
            skelPlayIdle();
            skelSchedule();
        });
        return true;
    }
    function skelDetect() {
        if (!viewer) return;
        let names = [];
        try { names = viewer.availableAnimations || []; } catch (_) {}
        if (names.includes('Idle') && names.includes('Wave') && names.includes('Bow')) {
            skelActive = true;
            if (motions) { try { motions.stop(); } catch (_) {} }
            skelStart();
        } else {
            skelStop();
        }
    }
    if (viewer) {
        viewer.addEventListener('load', () => { setTimeout(skelDetect, 60); });
        document.addEventListener('visibilitychange', () => {
            if (!skelActive || reducedMotionChat) return;
            if (document.hidden) { skelToken++; skelClear(); try { viewer.pause(); } catch (_) {} }
            else skelStart();
        });
    }

    /* ── 環形選單（參考 murdergentle.com/hosts：人偶居中、選項圓形扇開） ──
     * 泡泡是連到 c.page 的連結（每隻不同頁），點下去換頁、不在這頁換造型。
     * #char-fan 放在 anchor 外（fixed 定位），因為 anchor 有 drop-shadow filter，
     * 會變成 fixed 後代的定位基準。圓心 = 人偶中心，半徑依視窗縮放並箝制在視窗內。 */
    const fan = document.getElementById('char-fan');
    let fanOpen = false;
    let suppressTapUntil = 0; // 點人偶關扇形選單時，短時間內不觸發同一按壓的開面板

    const fanItems = CHARACTERS.map((c, i) => {
        // 泡泡是連結不是按鈕：點下去直接去 c.page（每隻不同頁），不在這頁換造型。
        // 用 <a> 讓中鍵／Ctrl+點擊也能開新分頁。
        const b = document.createElement('a');
        b.className = 'char-fan-item';
        b.setAttribute('role', 'menuitem');
        b.setAttribute('aria-label', `${c.name}：前往 ${c.topic}`);
        b.title = `前往 ${c.topic}`;
        b.href = c.page;
        b.dataset.index = String(i);
        b.innerHTML = `<span aria-hidden="true">${c.emoji}</span><span class="fan-name">${c.label}</span>`;
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            closeFan(); // 不 preventDefault，瀏覽器照 href 走
        });
        fan?.appendChild(b);
        return b;
    });

    function markFanCurrent() {
        fanItems.forEach((b, i) => b.classList.toggle('is-current', i === charIndex));
    }

    function fanRadius() {
        return window.innerWidth <= 640 ? 92 : 140;
    }

    // 扇形按鈕是否會疊到人偶：按鈕是 56px 圓（半徑 28），人偶是 anchor 的矩形。
    function fanHitsDoll(fx, fy, R) {
        const r = anchor.getBoundingClientRect();
        const pad = 4;
        const dl = r.left - pad, dt = r.top - pad;
        const dr = r.right + pad, db = r.bottom + pad;
        for (let i = 0; i < CHARACTERS.length; i++) {
            const a = (-90 + i * (360 / CHARACTERS.length)) * Math.PI / 180;
            const x = fx + R * Math.cos(a), y = fy + R * Math.sin(a);
            const nx = Math.max(dl, Math.min(x, dr));
            const ny = Math.max(dt, Math.min(y, db));
            if (Math.hypot(x - nx, y - ny) < 28) return true;
        }
        return false;
    }

    function positionFan() {
        if (!fan) return;
        const r = anchor.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const pad = 40; // 扇形按鈕半徑 28 + 名字標籤邊距
        // 錨點在角落時，箝制後的圓心離人偶太近，右側按鈕會疊到人偶邊緣：
        // 先把圓心沿「人偶中心 → 圓心」方向推開，推不開再縮小半徑，直到按鈕離開人偶範圍。
        let R = fanRadius();
        let fx = cx, fy = cy;
        for (let shrink = 0; shrink < 4 && R >= 56; shrink++) {
            fx = Math.max(R + pad, Math.min(window.innerWidth - R - pad, cx));
            fy = Math.max(R + pad, Math.min(window.innerHeight - R - pad, cy));
            const dx = fx - cx, dy = fy - cy;
            const d = Math.hypot(dx, dy);
            const ux = d > 1 ? dx / d : -0.707, uy = d > 1 ? dy / d : -0.707;
            let clear = false;
            for (let step = 0; step < 15; step++) {
                if (!fanHitsDoll(fx, fy, R)) { clear = true; break; }
                fx = Math.max(R + pad, Math.min(window.innerWidth - R - pad, fx + ux * 20));
                fy = Math.max(R + pad, Math.min(window.innerHeight - R - pad, fy + uy * 20));
            }
            if (clear || !fanHitsDoll(fx, fy, R)) break;
            R -= 20;
        }
        fanItems.forEach((b, i) => {
            const a = (-90 + i * (360 / CHARACTERS.length)) * Math.PI / 180;
            b.style.left = `${(fx + R * Math.cos(a)).toFixed(1)}px`;
            b.style.top = `${(fy + R * Math.sin(a)).toFixed(1)}px`;
            b.style.transitionDelay = `${i * 35}ms`;
        });
    }

    function openFan() {
        if (!fan || fanOpen) return;
        markFanCurrent();
        positionFan();
        fan.classList.add('open');
        fanOpen = true;
    }
    function closeFan() {
        if (!fan || !fanOpen) return;
        fan.classList.remove('open');
        fanOpen = false;
    }
    function toggleFan() {
        if (fanOpen) closeFan();
        else openFan();
    }
    window.addEventListener('resize', () => { if (fanOpen) positionFan(); });

    // 套用上次選的人偶設定；3D 未就緒前不寫 src，延遲載入器就緒後才抓目前這隻。
    // 網址帶 ?char=<id>（環形選單的泡泡會帶這個參數連過來）時直接換成那一隻：
    // 沒有這條的話，泡泡只會換頁、人偶永遠停在 localStorage 裡舊的那隻。
    try {
        const wanted = new URLSearchParams(location.search).get('char');
        const idx = CHARACTERS.findIndex((c) => c.id === wanted);
        if (idx >= 0) charIndex = idx;
    } catch (_) {}
    if (isIndexPage) enterPixelGuest(); // 先進訪客模式，擋下 applyCharacter 的 3D 載入
    applyCharacter(charIndex);

    function animateCameraTo(theta, phi, duration, onDone) {
        if (camAnim) cancelAnimationFrame(camAnim);
        const startTheta = baseTheta;
        const startPhi = basePhi;
        let dTheta = ((theta - startTheta + 540) % 360) - 180;
        const dPhi = phi - startPhi;
        const t0 = performance.now();
        const step = (now) => {
            const p = Math.min(1, (now - t0) / duration);
            const e = 1 - Math.pow(1 - p, 3);
            const th = startTheta + dTheta * e;
            const ph = startPhi + dPhi * e;
            setCameraOrbit(th, ph);
            if (p < 1) {
                camAnim = requestAnimationFrame(step);
            } else {
                camAnim = null;
                baseTheta = ((theta % 360) + 360) % 360;
                basePhi = phi;
                setCameraOrbit(baseTheta, basePhi);
                if (onDone) onDone();
            }
        };
        camAnim = requestAnimationFrame(step);
    }
    function animateThetaOffset(offset, duration, onDone) {
        if (camAnim) cancelAnimationFrame(camAnim);
        const t0 = performance.now();
        const startTheta = baseTheta;
        const step = (now) => {
            const p = Math.min(1, (now - t0) / duration);
            const e = 1 - Math.pow(1 - p, 3);
            setCameraOrbit(startTheta + offset * e, basePhi);
            if (p < 1) {
                camAnim = requestAnimationFrame(step);
            } else {
                camAnim = null;
                setCameraOrbit(baseTheta, basePhi);
                if (onDone) onDone();
            }
        };
        camAnim = requestAnimationFrame(step);
    }
    function setView(name) {
      currentView = name;
      if (!viewer) return;
      const target = name === 'side' ? 90 : name === 'back' ? 180 : 0;
      animateCameraTo(target, 82, 400);
    }
    function peekView(name, ms) {
      const prev = currentView;
      setView(name);
      clearTimeout(viewTimer);
      viewTimer = setTimeout(() => setView(prev), ms);
    }

    /* ── 點狗：依序播放「這隻角色」的反應（每隻一組，見 mascot-motions.js）── */
    let reactionIndex = 0;
    /* Q 版訪客的點擊反應（WAAPI 蓋過待機彈跳，輪流換招：大跳／轉圈／搖擺／雙跳） */
    const Q_REACTIONS = [
        (el) => el.animate([
            { transform: 'translateY(0) scale(1, 1)' },
            { transform: 'translateY(-22%) scale(0.94, 1.07)', offset: 0.45 },
            { transform: 'translateY(0) scale(1.07, 0.9)', offset: 0.75 },
            { transform: 'translateY(0) scale(1, 1)' },
        ], { duration: 520, easing: 'ease-out' }),
        (el) => el.animate([
            { transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' },
        ], { duration: 650, easing: 'cubic-bezier(0.34, 1.3, 0.64, 1)' }),
        (el) => el.animate([
            { transform: 'rotate(0deg)' }, { transform: 'rotate(-9deg)', offset: 0.25 },
            { transform: 'rotate(8deg)', offset: 0.5 }, { transform: 'rotate(-6deg)', offset: 0.75 },
            { transform: 'rotate(0deg)' },
        ], { duration: 480, easing: 'ease-in-out' }),
        (el) => el.animate([
            { transform: 'translateY(0)' }, { transform: 'translateY(-13%)', offset: 0.3 },
            { transform: 'translateY(0)', offset: 0.55 }, { transform: 'translateY(-13%)', offset: 0.8 },
            { transform: 'translateY(0)' },
        ], { duration: 640, easing: 'ease-in-out' }),
    ];
    let qReactionIndex = 0;
    function playReaction() {
        if (pixelGuest) {
            if (pixelEl.classList.contains('kawaii-qbob')) {
                try { Q_REACTIONS[qReactionIndex++ % Q_REACTIONS.length](pixelEl); } catch (_) {}
                return;
            }
            pixelEl.classList.remove('kawaii-bounce');
            void pixelEl.offsetWidth;
            pixelEl.classList.add('kawaii-bounce');
            setTimeout(() => pixelEl.classList.remove('kawaii-bounce'), 560);
            return;
        }
        if (!viewer) return;
        if (skelTriggerWave()) return; // 有骨架動畫：真的揮手（骨頭在動）
        if (motions) { motions.react(); return; }
        // 模組沒載到時的舊版後備：跳、轉一圈、左右搖
        const list = ['jump', 'spin', 'wave'];
        const r = list[reactionIndex % list.length];
        reactionIndex++;
        if (r === 'jump') {
            bounceViewer();
        } else if (r === 'spin') {
            animateThetaOffset(360, 900);
        } else {
            if (camAnim) cancelAnimationFrame(camAnim);
            const t0 = performance.now();
            const startTheta = baseTheta;
            const rock = (now) => {
                const p = Math.min(1, (now - t0) / 800);
                const off = Math.sin(p * Math.PI * 4) * 18 * (1 - p);
                setCameraOrbit(startTheta + off, basePhi);
                if (p < 1) { camAnim = requestAnimationFrame(rock); }
                else { camAnim = null; setCameraOrbit(baseTheta, basePhi); }
            };
            camAnim = requestAnimationFrame(rock);
        }
    }

    /* ── 閒置動作：由 mascot-motions.js 依角色隨機挑（眨眼／哈欠／張望…每隻不同）── */
    function idleActionOk() {
        return !anchor.classList.contains('panel-open') && !busy && !dragging && !camAnim;
    }

    /* ── 點狗（未拖曳）= 反應 + 開關面板；按住拖曳狗 = 整顆人偶移動 ─── */
    let viewerDownPos = null;
    if (viewer) {
        viewer.addEventListener('pointerdown', (e) => {
            viewerDownPos = { x: e.clientX, y: e.clientY };
        });
        viewer.addEventListener('pointerup', (e) => {
            if (!viewerDownPos) return;
            const dx = e.clientX - viewerDownPos.x;
            const dy = e.clientY - viewerDownPos.y;
            viewerDownPos = null;
            if (Math.hypot(dx, dy) > 10) return; // 拖曳旋轉，不算點
            if (performance.now() < suppressTapUntil) return; // 剛用這次點按關了扇形選單，不開面板
            playReaction();
            if (isPanelOpen()) closePanel();
            else openPanel();
        });
    }

    function scheduleIdlePeek() {
      clearTimeout(idlePeekTimer);
      const wait = 8000 + Math.random() * 5000; // 8-13s
      idlePeekTimer = setTimeout(() => {
        if (!anchor.classList.contains('panel-open') && !busy) {
          peekView('side', 1500);
        }
        scheduleIdlePeek();
      }, wait);
    }
    const close  = document.querySelector('.chatbot-close');
    const reset  = document.querySelector('.chatbot-reset');
    const msgs   = document.getElementById('chatbot-messages');
    const input  = document.getElementById('chatbot-input');
    const send   = document.getElementById('chatbot-send');
    const chips  = document.querySelectorAll('.chat-chip');

    /* ── Open / close panel ───────────────────────────────────────── */
    /* 面板絕對定位在可拖曳的人偶 anchor 內，人偶被拖離最右側（或位置被
       localStorage 還原到中間／左邊）時，近全寬的面板會超出視口左緣。
       用 layout 幾何（不受開合 transform 動畫影響）算出水平位移，
       以 CSS translate 屬性推回視口內（與 transform 分開，不干擾動畫）。 */
    function clampPanel() {
        if (!panel) return;
        const vw = window.innerWidth;
        const margin = 12;
        const anchorRect = anchor.getBoundingClientRect();
        const rightOff = parseFloat(getComputedStyle(panel).right) || 0;
        const panelRight = anchorRect.right - rightOff;
        const panelLeft = panelRight - panel.offsetWidth;
        let dx = 0;
        if (panelLeft < margin) dx = margin - panelLeft;
        else if (panelRight > vw - margin) dx = (vw - margin) - panelRight;
        panel.style.translate = dx ? `${dx}px 0px` : '';
    }
    function openPanel() {
        closeFan();
        anchor.classList.add('panel-open');
        clampPanel();
        setView('side'); // chat mode: peeks at the user sideways
        setTimeout(() => input?.focus(), 200);
    }
    function closePanel() {
        closeFan();
        anchor.classList.remove('panel-open');
        if (panel) panel.style.translate = '';
        setView('front');
    }
    window.addEventListener('resize', () => { if (isPanelOpen()) clampPanel(); });
    function isPanelOpen() { return anchor.classList.contains('panel-open'); }

    /* ── Drag-to-move the character anywhere on screen ─────────────
       按住人偶本體（或右上角「拖我移動」標籤）拖著走；輕點人偶 = 反應 + 開關面板 */
    let dragging = false;
    let dragPointerId = null;
    let dragOffset = { x: 0, y: 0 };
    let didDrag = false;
    let dragFromViewer = false;
    let dragStartPos = null;

    function isInsideAnchor(e) {
        const r = anchor.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right
            && e.clientY >= r.top  && e.clientY <= r.bottom;
    }

    function onPointerDown(e) {
        if (e.target.closest('#chatbot-panel')) return;
        const onViewer = !!e.target.closest('model-viewer, #kawaii-pixel');
        const onHandle = !!e.target.closest('#char-drag-handle');
        if (!onViewer && !onHandle) return; // 只有按人偶或拖標籤才移動
        if (e.button !== undefined && e.button !== 0) return;
        if (!isInsideAnchor(e)) return;
        dragFromViewer = onViewer;
        dragStartPos = { x: e.clientX, y: e.clientY };
        dragging = true;
        didDrag = false;
        dragPointerId = e.pointerId;
        const rect = anchor.getBoundingClientRect();
        dragOffset.x = e.clientX - rect.left;
        dragOffset.y = e.clientY - rect.top;
        anchor.style.bottom = 'auto';
        anchor.style.right = 'auto';
        anchor.style.left = `${rect.left}px`;
        anchor.style.top = `${rect.top}px`;
        anchor.classList.add('dragging');
        if (!anchor.classList.contains('panel-open')) setView('side');
        try { anchor.setPointerCapture(e.pointerId); } catch (_) {}
        if (onViewer) e.stopPropagation(); // 別讓 model-viewer 同時轉模型
        e.preventDefault();
    }

    function onPointerMove(e) {
        if (!dragging || e.pointerId !== dragPointerId) return;
        // 輕點容錯：8px 內不算拖曳（跟點狗的 10px 門檻一致）
        if (!didDrag && dragStartPos && Math.hypot(e.clientX - dragStartPos.x, e.clientY - dragStartPos.y) <= 8) return;
        const newLeft = e.clientX - dragOffset.x;
        const newTop  = e.clientY - dragOffset.y;
        const maxX = window.innerWidth - anchor.offsetWidth;
        const maxY = window.innerHeight - anchor.offsetHeight;
        const x = Math.max(0, Math.min(newLeft, maxX));
        const y = Math.max(0, Math.min(newTop, maxY));
        anchor.style.left = `${x}px`;
        anchor.style.top = `${y}px`;
        didDrag = true;
        if (isPanelOpen()) clampPanel();
    }

    function onPointerUp(e) {
        if (!dragging) return;
        if (e.pointerId !== dragPointerId) return;
        const moved = didDrag;
        const fromViewer = dragFromViewer;
        dragging = false;
        dragPointerId = null;
        dragFromViewer = false;
        dragStartPos = null;
        anchor.classList.remove('dragging');
        try {
            const rect = anchor.getBoundingClientRect();
            localStorage.setItem('chatbot_anchor_pos', JSON.stringify({
                left: rect.left, top: rect.top,
            }));
        } catch (_) {}
        if (moved) {
            if (!isPanelOpen()) setView('front');
        } else {
            if (performance.now() < suppressTapUntil) {
                if (!isPanelOpen()) setView('front'); // 剛用這次點按關了扇形選單，把側臉轉回來
                return;
            }
            if (fromViewer) playReaction(); // 輕點人偶：反應 + 開關面板
            if (isPanelOpen()) closePanel();
            else openPanel();
        }
    }

    /* ── 環形選單：點外面關閉；點人偶本體關閉但不觸發開面板 ──────────
     * 拖曳照常開始（扇形選單同時關閉，符合「拖著走就關選單」）。 */
    document.addEventListener('pointerdown', (e) => {
        if (!fanOpen) return;
        const t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('#char-fan, #char-switch-btn, #chatbot-switch')) return;
        closeFan();
        // 只壓住「同一按壓」的放開（點按放開通常在 250ms 內）；之後再點人偶要能正常開面板
        if (t.closest('#chatbot-anchor')) suppressTapUntil = performance.now() + 250;
    }, { capture: true });

    document.addEventListener('pointerdown', onPointerDown, { capture: true });
    document.addEventListener('pointermove', onPointerMove, { capture: true });
    document.addEventListener('pointerup', onPointerUp, { capture: true });
    document.addEventListener('pointercancel', () => {
        if (!dragging) return;
        dragging = false;
        dragPointerId = null;
        anchor.classList.remove('dragging');
    }, { capture: true });

    anchor.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            isPanelOpen() ? closePanel() : openPanel();
        }
    });

    close?.addEventListener('click', (e) => { e.stopPropagation(); closePanel(); });
    reset?.addEventListener('click', (e) => {
        e.stopPropagation();
        history = [];
        msgs.innerHTML = '';
        addMsg('bot', '對話已重置。問我任何問題吧！');
        showChips();
        peekView('back', 1200);
    });

    // 面板標題旁 🔄：隨機換一隻玩偶——3D 角色與 51 隻圖鑑角色共 59 隻一起抽
    // （不重複目前這隻），不開選單；選單若開著順手關掉。
    document.getElementById('chatbot-switch')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const pool = [
            ...CHARACTERS.map((c, i) => ({ kind: '3d', key: '3d:' + c.id, index: i })),
            ...PIXEL_GUESTS.map((g) => ({ kind: 'pixel', key: 'px:' + g[0], pick: g })),
        ];
        const currentKey = pixelGuest ? 'px:' + pixelGuest.id : '3d:' + CHARACTERS[charIndex].id;
        let choice = pool[Math.floor(Math.random() * pool.length)];
        if (pool.length > 1) {
            while (choice.key === currentKey) choice = pool[Math.floor(Math.random() * pool.length)];
        }
        closeFan();
        if (choice.kind === 'pixel') {
            showPixelGuest(choice.pick);
            pixelEl.classList.remove('kawaii-bounce');
            void pixelEl.offsetWidth;
            pixelEl.classList.add('kawaii-bounce');
            setTimeout(() => pixelEl.classList.remove('kawaii-bounce'), 550);
            return;
        }
        exitPixelGuest(); // 抽到 3D 角色時離開訪客模式
        applyCharacter(choice.index);
        ensureViewerLoaded(); // 尚未載 3D 時立即開始，並以剛選的角色為準
        bounceViewer();
        markFanCurrent();
        setView(currentView); // applyCharacter 會把鏡頭轉回正面；面板開著時要維持側臉
    });

    // 人偶左上角 🔄：開／關環形選單（泡泡 = 前往各角色對應的主題頁）
    document.getElementById('char-switch-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        toggleFan();
    });

    // Hover → side peek
    anchor.addEventListener('pointerenter', () => {
        if (!anchor.classList.contains('panel-open')) peekView('side', 600);
    });

    // Start idle peek loop + 每隻角色自己的待機動作（mascot-motions.js）
    scheduleIdlePeek();
    if (motions) motions.startIdle();

    send.addEventListener('click', submit);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
    });

    chips.forEach((c) => {
        c.addEventListener('click', () => {
            input.value = c.dataset.q;
            submit();
        });
    });

    try {
        const saved = JSON.parse(localStorage.getItem('chatbot_anchor_pos') || 'null');
        if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
            anchor.style.bottom = 'auto';
            anchor.style.right = 'auto';
            anchor.style.left = `${saved.left}px`;
            anchor.style.top = `${saved.top}px`;
        }
    } catch (_) {}

    async function submit() {
        const text = input.value.trim();
        if (!text || busy) return;
        input.value = '';
        addMsg('user', text);
        history.push({ role: 'user', content: text });
        hideChips();
        setBusy(true);

        // 1) Try the local KB first — it's free (no fetch, no LLM tokens)
        let reply = null;
        const kbHit = findLocalReply(text);
        if (kbHit) {
            reply = kbHit;
        }

        // 2) Try the client-side Q&A cache (already-answered questions)
        if (!reply) {
            const cached = lookupLocalCache(text);
            if (cached) {
                reply = cached + '\n\n_(本機快取回覆，不消耗 LLM token)_';
            }
        }

        // 3) Stream replies through the dedicated Render chat service.
        // 靜態站已搬 Cloudflare Pages、API 仍在 Vercel：寫絕對網址，
        // 在 Vercel 同源、在 Pages 跨來源（見 MIGRATION.md；Render 端
        // CORS allowlist 也要加 Pages 網域，否則聊天會被 preflight 擋下）。
        if (!reply) {
            try {
                const endpoint = 'https://donttalk.vercel.app/chat-service';
                const streamUrl = endpoint;

                // Create a placeholder bot message we'll update as tokens arrive
                const msgEl = document.createElement('div');
                msgEl.className = 'chat-msg chat-bot chat-streaming';
                msgEl.innerHTML = '<span class="chat-stream-cursor">▍</span>';
                msgs.appendChild(msgEl);
                msgs.scrollTop = msgs.scrollHeight;

                let streamed = '';
                let ragData = null;
                let doneMeta = null;
                let streamFailed = false;

                try {
                    const res = await fetch(streamUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
                        body: JSON.stringify({ message: text, history: history.slice(0, -1).slice(-10) }),
                        signal: AbortSignal.timeout(60_000),
                    });
                    if (!res.ok || !res.body) {
                        streamFailed = true;
                    } else {
                        const ctype = res.headers.get('content-type') || '';
                        if (!ctype.includes('text/event-stream')) {
                            streamFailed = true;
                        } else {
                            const reader = res.body.getReader();
                            const decoder = new TextDecoder();
                            let buf = '';
                            let gotAny = false;
                            while (true) {
                                const { value, done } = await reader.read();
                                if (done) break;
                                buf += decoder.decode(value, { stream: true });
                                let sep;
                                while ((sep = /\r?\n\r?\n/.exec(buf))) {
                                    const frame = buf.slice(0, sep.index);
                                    buf = buf.slice(sep.index + sep[0].length);
                                    const ev = parseSseFrame(frame);
                                    if (!ev) continue;
                                    if (ev.event === 'rag') {
                                        try { ragData = JSON.parse(ev.data); } catch (_) {}
                                    } else if (ev.event === 'token') {
                                        try {
                                            const t = JSON.parse(ev.data);
                                            if (t.text || t.content) {
                                                streamed += t.text || t.content;
                                                msgEl.innerHTML = renderStreamingText(streamed) + '<span class="chat-stream-cursor">▍</span>';
                                                msgs.scrollTop = msgs.scrollHeight;
                                                gotAny = true;
                                            }
                                        } catch (_) {}
                                    } else if (ev.event === 'done') {
                                        try { doneMeta = JSON.parse(ev.data); } catch (_) {}
                                    } else if (ev.event === 'error') {
                                        streamFailed = true;
                                    }
                                }
                            }
                            if (!gotAny || doneMeta?.type !== 'done') streamFailed = true;
                        }
                    }
                } catch (_) {
                    streamFailed = true;
                }

                if (!streamFailed && streamed) {
                    const cleaned = stripThink(streamed);
                    // Build final message: streamed text + RAG accordion
                    const ragBlock = buildRagBlock(ragData);
                    const fallbackNotice = doneMeta?.fallback === true
                        ? '<p>目前使用知識庫備援回覆。</p>' : '';
                    const finalHtml = renderStreamingText(cleaned) + fallbackNotice + ragBlock;
                    msgEl.classList.remove('chat-streaming');
                    msgEl.innerHTML = finalHtml;
                    msgs.scrollTop = msgs.scrollHeight;
                    history.push({ role: 'assistant', content: cleaned });
                    if (doneMeta?.fallback !== true) saveLocalCacheEntry(text, cleaned);
                    setBusy(false);
                    return; // success path done
                }

                // Dedicated backend supports SSE only; do not duplicate paid requests.
                msgEl.remove();
            } catch (_) {}
        }

        if (!reply) {
            reply = `目前 AI 模型暫時無法連線，也沒有對應到本機知識庫。\n\n你問的「${text}」可以試著換個關鍵字（例如：背景、技術、作品、合作）。`;
        } else if (kbHit && reply === kbHit) {
            // (no extra suffix for KB hits; user already knows they're local)
        }

        addMsg('bot', reply, true);
        setBusy(false);
    }

    function hideChips() {
        const wrap = document.getElementById('chat-suggestions');
        if (wrap) wrap.style.display = 'none';
    }

    function showChips() {
        const wrap = document.getElementById('chat-suggestions');
        if (wrap) wrap.style.display = '';
    }

    function addMsg(role, text, allowMarkdown = false) {
        const d = document.createElement('div');
        d.className = `chat-msg chat-${role}`;
        if (allowMarkdown) {
            d.innerHTML = escapeHtml(text)
                .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
                .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
                .replace(/\n/g, '<br/>');
        } else {
            d.textContent = text;
        }
        msgs.appendChild(d);
        msgs.scrollTop = msgs.scrollHeight;
    }

    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function setBusy(v) {
        busy = v; send.disabled = v; input.disabled = v;
        document.getElementById('chat-typing')?.remove();
        if (v) {
            setView('back'); // thinking: character turned away
            const t = document.createElement('div');
            t.id = 'chat-typing';
            t.className = 'chat-msg chat-bot chat-typing';
            t.innerHTML = '<span></span><span></span><span></span>';
            msgs.appendChild(t);
            msgs.scrollTop = msgs.scrollHeight;
        } else {
            setView(isPanelOpen() ? 'side' : 'front');
        }
    }

    /* ── SSE parser ──────────────────────────────────────────────────
     * Parse one SSE frame (lines separated by '\n', terminated by '\n\n').
     * Returns { event, data } or null if no data.
     */
    function parseSseFrame(frame) {
        const lines = frame.split('\n');
        let event = 'message';
        const dataParts = [];
        for (const ln of lines) {
            if (!ln || ln.startsWith(':')) continue;
            if (ln.startsWith('event:')) event = ln.slice(6).trim();
            else if (ln.startsWith('data:')) dataParts.push(ln.slice(5).trim());
        }
        if (!dataParts.length) return null;
        return { event, data: dataParts.join('\n') };
    }

    /* ── Render streamed text with safe markdown-ish formatting ───── */
    function renderStreamingText(text) {
        return escapeHtml(text)
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
            .replace(/\n/g, '<br/>');
    }

    /* ── Build RAG citations accordion (collapsible) ──────────────── */
    function buildRagBlock(rag) {
        if (!rag) return '';
        if (Array.isArray(rag.hits) && rag.hits.length) {
            const items = rag.hits.map((h, i) => {
                const snip = (h.snippet || '').replace(/</g, '&lt;');
                return `<details class="rag-hit">
                    <summary>[${i + 1}] ${h.source} · ${h.path} · ${h.score}</summary>
                    <div class="rag-snippet">${snip}…</div>
                </details>`;
            }).join('');
            return `<div class="rag-block">
                <div class="rag-header">📎 引用 ${rag.hits.length} 筆 · ${rag.ms}ms</div>
                ${items}
            </div>`;
        }
        if (rag.error === 'no_hits_above_threshold') {
            return `<div class="rag-block rag-empty">_(站內資料無相關命中)_</div>`;
        }
        return '';
    }

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (fanOpen) { closeFan(); return; } // 先關扇形選單，再按一次才關面板
        if (isPanelOpen()) closePanel();
    });

    /* ── Mouse tracking: tilt image slightly toward cursor ───── */
    if (stage) {
        const maxYaw = 18;   // degrees
        const maxPitch = 12;
        let targetYaw = 0, targetPitch = 0;
        let currentYaw = 0, currentPitch = 0;
        let rafId = null;

        function trackPointer(clientX, clientY) {
            if (dragging || anchor.classList.contains('panel-open')) {
                targetYaw = 0;
                targetPitch = 0;
                return;
            }
            const r = anchor.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const dx = (clientX - cx) / (window.innerWidth / 2);
            const dy = (clientY - cy) / (window.innerHeight / 2);
            targetYaw   = Math.max(-1, Math.min(1, dx)) * maxYaw;
            targetPitch = Math.max(-1, Math.min(1, -dy)) * maxPitch;
        }

        function tick() {
            currentYaw   += (targetYaw   - currentYaw)   * 0.12;
            currentPitch += (targetPitch - currentPitch) * 0.12;
            stage.style.transform = `rotateY(${currentYaw}deg) rotateX(${currentPitch}deg)`;
            rafId = requestAnimationFrame(tick);
        }

        window.addEventListener('pointermove', (e) => {
            trackPointer(e.clientX, e.clientY);
        }, { passive: true });

        if (!rafId) tick();
    }
})();
