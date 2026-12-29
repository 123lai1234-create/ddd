(() => {
    const filterButtons = document.querySelectorAll('.filter-btn');
    const workCards = document.querySelectorAll('.work-card');
    const configuredApiBase = typeof window.APP_CONFIG?.API_BASE_URL === 'string'
        ? window.APP_CONFIG.API_BASE_URL.trim().replace(/\/+$/, '')
        : '';
    const appConfigUtils = window.APP_CONFIG_UTILS;
    let resolvedApiBase = '';

    filterButtons.forEach((button) => {
        button.addEventListener('click', () => {
            filterButtons.forEach((node) => node.classList.remove('active'));
            button.classList.add('active');
            const filter = button.dataset.filter;

            workCards.forEach((card, index) => {
                const categories = card.dataset.cat.split(' ');
                const visible = filter === 'all' || categories.includes(filter);
                if (visible) {
                    card.classList.remove('hidden');
                    card.style.animationDelay = `${index * 0.04}s`;
                    card.style.animation = 'none';
                    requestAnimationFrame(() => {
                        card.style.animation = '';
                    });
                } else {
                    card.classList.add('hidden');
                }
            });
        });
    });

    async function resolveApiBase() {
        if (resolvedApiBase) {
            return resolvedApiBase;
        }

        // The stats need multi-segment /api/* endpoints. The shared resolver
        // prefers donttalk.vercel.app (its /api/healthz answers ok), but
        // Vercel's catch-all cannot serve /api/sequences/summary (platform
        // 404), and /healthz there 308s to an HTML page - so a base that only
        // passes the health probe still leaves the stats at "—". Verify each
        // candidate with a real summary call (plus a JSON shape check, since
        // pages.dev answers unknown /api/* paths with HTML 200) and use the
        // first one that actually serves the summaries.
        const candidates = [];
        const pushCandidate = (value) => {
            const normalized = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
            if (normalized && !candidates.includes(normalized)) {
                candidates.push(normalized);
            }
        };
        (Array.isArray(window.APP_CONFIG?.API_CANDIDATES) ? window.APP_CONFIG.API_CANDIDATES : []).forEach(pushCandidate);
        if (typeof appConfigUtils?.deriveApiCandidates === 'function') {
            appConfigUtils.deriveApiCandidates({ cacheKey: 'works' }).forEach(pushCandidate);
        }
        pushCandidate(configuredApiBase);
        for (const base of candidates) {
            try {
                const probe = await fetch(`${base}/api/sequences/summary`, { signal: AbortSignal.timeout(25000) });
                if (!probe.ok) {
                    continue;
                }
                const data = await probe.json().catch(() => null);
                if (data && typeof data === 'object' && ('proteinCount' in data || 'protein_count' in data)) {
                    resolvedApiBase = base;
                    return base;
                }
            } catch {
                // Try the next candidate.
            }
        }

        if (typeof appConfigUtils?.resolveApiBase === 'function') {
            resolvedApiBase = await appConfigUtils.resolveApiBase({ cacheKey: 'works' });
            return resolvedApiBase;
        }

        resolvedApiBase = configuredApiBase || window.location.origin.replace(/\/+$/, '');
        return resolvedApiBase;
    }

    async function apiGet(path) {
        const apiBase = await resolveApiBase();
        if (!apiBase) {
            throw new Error('API unavailable');
        }

        const response = await fetch(apiBase + path, { signal: AbortSignal.timeout(25000) });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
    }

    async function loadLiveStats() {
        const indicator = document.getElementById('liveIndicator');
        const label = document.getElementById('liveLabel');
        try {
            // Try /api/healthz first (Vercel proxy base) then /healthz (Fly
            // direct base): the two backends expose the health check at
            // different paths, and /healthz on Vercel 308s to an HTML page.
            let health = null;
            for (const healthPath of ['/api/healthz', '/healthz']) {
                try {
                    const candidate = await apiGet(healthPath);
                    if (candidate && candidate.status === 'ok') { health = candidate; break; }
                } catch {
                    // Try the next health path.
                }
            }
            if (!health) {
                throw new Error('API offline');
            }

            const [seqSummary, knowSummary, inquiryStats] = await Promise.all([
                apiGet('/api/sequences/summary'),
                apiGet('/api/knowledge/summary'),
                apiGet('/api/inquiries/stats')
            ]);

            // The API returns camelCase keys (proteinCount, geneCount,
            // proteinAnnotationCount, literatureCount, totalInquiries);
            // keep snake_case as a fallback for older responses.
            const seqTotal = (seqSummary.proteinCount ?? seqSummary.protein_count ?? 0) + (seqSummary.geneCount ?? seqSummary.gene_count ?? 0);
            const knowTotal = (knowSummary.proteinAnnotationCount ?? knowSummary.protein_annotation_count ?? 0) + (knowSummary.literatureCount ?? knowSummary.literature_count ?? 0);
            const inquiryTotal = inquiryStats.totalInquiries ?? inquiryStats.total ?? inquiryStats.count ?? 0;

            document.getElementById('lsSeq').textContent = seqTotal.toLocaleString();
            document.getElementById('lsKnow').textContent = knowTotal.toLocaleString();
            document.getElementById('lsInq').textContent = inquiryTotal.toLocaleString();
            document.getElementById('lsTime').textContent = new Date().toLocaleTimeString('zh-TW', {
                hour: '2-digit',
                minute: '2-digit'
            });

            ['lsSeq', 'lsKnow', 'lsInq', 'lsTime'].forEach((id) => {
                const element = document.getElementById(id);
                if (element) {
                    element.classList.remove('loading');
                }
            });

            indicator.classList.add('connected');
            label.textContent = 'API 後端 · 已連線';

            // Auto-sync if DB completely empty
            if (seqTotal === 0 && knowTotal === 0) {
                label.textContent = 'API 已連線 · 正在初始化資料…';
                const base = await resolveApiBase();
                const syncSecret = window.APP_CONFIG_UTILS?.getSyncSecret?.() || '';
                const headers = { 'Content-Type': 'application/json', ...(syncSecret ? { 'X-Sync-Secret': syncSecret } : {}) };
                try {
                    await Promise.allSettled([
                        fetch(`${base}/api/sequences/sync`, { method: 'POST', headers, body: JSON.stringify({ protein_query: 'kinase', gene_symbols: ['TP53', 'BRCA1'], species: 'homo_sapiens', limit: 4 }) }),
                        fetch(`${base}/api/knowledge/sync`, { method: 'POST', headers, body: JSON.stringify({ protein_query: 'kinase', literature_query: 'kinase AND cancer', limit: 4 }) }),
                    ]);
                    label.textContent = 'API 已連線 · 初始化完成';
                    loadLiveStats(); // reload stats
                } catch { label.textContent = 'API 已連線'; }
            }
        } catch (error) {
            indicator.classList.add('error');
            label.textContent = 'API 暫時離線';
            ['lsSeq', 'lsKnow', 'lsInq'].forEach((id) => {
                const element = document.getElementById(id);
                if (element) {
                    element.textContent = '—';
                    element.classList.add('loading');
                }
            });
        }
    }

    // ── Accordion opening cards(2026-12-30,展開式卡片)──────
    // 把既有卡片內容包進 .work-body,另建直式標題條 .work-strip,
    // 卡片每 4 張分一列(.works-row);點收合的卡片 → 該列改開它。
    // 篩選/搜尋把卡片藏掉後,fixOpen 會替每列補開第一張可見的。
    const worksGrid = document.getElementById('worksGrid');
    if (worksGrid) {
        const accordionCards = [...worksGrid.querySelectorAll('.work-card')];
        accordionCards.forEach((card, i) => {
            const body = document.createElement('div');
            body.className = 'work-body';
            while (card.firstChild) body.appendChild(card.firstChild);
            card.appendChild(body);
            const strip = document.createElement('div');
            strip.className = 'work-strip';
            const idx = document.createElement('span');
            idx.className = 'strip-idx';
            idx.textContent = String(i + 1).padStart(2, '0');
            const title = document.createElement('span');
            title.className = 'strip-title';
            title.textContent = body.querySelector('h3')?.textContent ?? '';
            const kicker = document.createElement('span');
            kicker.className = 'strip-kicker';
            kicker.textContent = body.querySelector('.work-kicker')?.textContent ?? '';
            const chev = document.createElement('span');
            chev.className = 'strip-chev';
            chev.textContent = '›';
            strip.append(idx, title, kicker, chev);
            card.appendChild(strip);
            card.setAttribute('tabindex', '0');
        });
        for (let i = 0; i < accordionCards.length; i += 4) {
            const row = document.createElement('div');
            row.className = 'works-row';
            worksGrid.appendChild(row);
            accordionCards.slice(i, i + 4).forEach((card) => row.appendChild(card));
        }
        worksGrid.classList.add('accordion-on');
        const openCard = (card) => {
            card.parentElement?.querySelectorAll('.work-card.open').forEach((node) => node.classList.remove('open'));
            card.classList.add('open');
        };
        worksGrid.querySelectorAll('.works-row').forEach((row) => {
            row.querySelector('.work-card')?.classList.add('open');
        });
        worksGrid.addEventListener('click', (event) => {
            const card = event.target.closest('.work-card');
            if (!card || event.target.closest('a')) return;
            if (!card.classList.contains('open')) openCard(card);
        });
        worksGrid.addEventListener('keydown', (event) => {
            if ((event.key === 'Enter' || event.key === ' ') && event.target.classList?.contains('work-card')) {
                event.preventDefault();
                if (!event.target.classList.contains('open')) openCard(event.target);
            }
        });
        const fixOpen = () => {
            worksGrid.querySelectorAll('.works-row').forEach((row) => {
                const visible = [...row.querySelectorAll('.work-card')].filter(
                    (card) => !card.classList.contains('hidden') && card.style.display !== 'none',
                );
                if (visible.length && !visible.some((card) => card.classList.contains('open'))) {
                    openCard(visible[0]);
                }
            });
        };
        document.querySelectorAll('.filter-btn').forEach((button) => {
            button.addEventListener('click', () => setTimeout(fixOpen, 380));
        });
        document.getElementById('works-search')?.addEventListener('input', () => setTimeout(fixOpen, 380));
    }

    loadLiveStats();
})();