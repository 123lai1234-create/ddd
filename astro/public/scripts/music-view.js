(() => {
    const stage = document.querySelector('.ck-stage[data-music-view]');
    if (!stage) return;

    const buttons = Array.from(stage.querySelectorAll('[data-music-mode]'));
    const preferenceKey = 'chillkara.musicView';

    // 混音台腳本（reverb-irs / audio-engine / visualizer / mixing-console，約 51KB）
    // 只在 studio 模式用到，首次切進 studio（或已存偏好就是 studio）才依序載入。
    // 串行 onload 鏈保證 mixing-console 執行時前三支已就緒（它自己也有缺依賴的
    // guard）。載入失敗只警告、不丟例外：listen 播放不依賴它們，不能被拖累。
    const STUDIO_SCRIPTS = [
        '/scripts/reverb-irs.js?v=20260910b',
        '/scripts/audio-engine.js?v=20260910b',
        '/scripts/visualizer.js?v=20261007a',
        '/scripts/mixing-console.js?v=20260910b'
    ];
    let studioLoadStarted = false;
    function ensureStudioScripts() {
        if (studioLoadStarted) return;
        studioLoadStarted = true;
        STUDIO_SCRIPTS.reduce((chain, src) => chain.then(() => new Promise((resolve) => {
            const el = document.createElement('script');
            el.src = src;
            el.onload = resolve;
            el.onerror = () => {
                console.warn('[music-view] failed to load studio script:', src);
                resolve();
            };
            document.head.appendChild(el);
        })), Promise.resolve());
    }

    function applyMode(mode) {
        if (mode === 'studio') ensureStudioScripts();
        stage.dataset.musicView = mode;
        for (const button of buttons) {
            button.setAttribute('aria-pressed', String(button.dataset.musicMode === mode));
        }

        const lyrics = stage.querySelector('#lyrics-container');
        const activeLine = lyrics?.querySelector('.lyric-line.active');
        if (activeLine && mode !== 'studio') {
            const offset = activeLine.getBoundingClientRect().top - lyrics.getBoundingClientRect().top;
            lyrics.scrollTop += offset - (lyrics.clientHeight - activeLine.offsetHeight) / 2;
        }
    }

    let savedMode;
    try { savedMode = localStorage.getItem(preferenceKey); } catch {}
    applyMode(buttons.some(button => button.dataset.musicMode === savedMode) ? savedMode : 'listen');

    for (const button of buttons) {
        button.addEventListener('click', () => {
            const mode = button.dataset.musicMode;
            applyMode(mode);
            try { localStorage.setItem(preferenceKey, mode); } catch {}
        });
    }
})();
