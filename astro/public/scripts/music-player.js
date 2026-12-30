/**
 * 🎵 Music Player - 音樂播放平台核心邏輯
 * 包含播放控制、播放清單、等化器、視覺化效果
 */

(function () {
    "use strict";

    // ═══════════════════════════════════════════════════════════════════
    // 範例音樂數據
    // ═══════════════════════════════════════════════════════════════════
    const SAMPLE_MUSIC = [
        {
            id: 1,
            title: "晨曦中的鋼琴",
            artist: "鋼琴詩人",
            album: "黎明時分",
            duration: 245,
            url: "",
            cover: "🎹",
            lyrics: [
                "陽光穿透窗簾的縫隙",
                "喚醒沉睡的鋼琴鍵盤",
                "每一個音符都是",
                "新的一天開始的旋律"
            ],
            favorite: false
        },
        {
            id: 2,
            title: "城市節奏",
            artist: "電子浪潮",
            album: "都會夜曲",
            duration: 312,
            url: "",
            cover: "🌆",
            lyrics: [
                "霓虹燈閃爍的街道",
                "人群穿梭的地鐵",
                "城市的心跳",
                "在夜色中加速"
            ],
            favorite: true
        },
        {
            id: 3,
            title: "海洋的呼喚",
            artist: "自然之音",
            album: "海邊時光",
            duration: 278,
            url: "",
            cover: "🌊",
            lyrics: [
                "海浪輕拍著沙灘",
                "海鷗在天空翱翔",
                "潮汐的韻律",
                "是大海的呼吸"
            ],
            favorite: false
        },
        {
            id: 4,
            title: "森林小路",
            artist: "環境音樂",
            album: "自然之旅",
            duration: 356,
            url: "",
            cover: "🌲",
            lyrics: [
                "陽光穿過樹葉縫隙",
                "鳥鳴迴盪在林間",
                "踩著落葉的小徑",
                "通往內心的寧靜"
            ],
            favorite: false
        },
        {
            id: 5,
            title: "星空下的約定",
            artist: "夢幻樂團",
            album: "銀河紀元",
            duration: 289,
            url: "",
            cover: "⭐",
            lyrics: [
                "星星點亮夜的帷幕",
                "我們仰望同一片天空",
                "在星河之下許下願望",
                "永遠不分開"
            ],
            favorite: true
        },
        {
            id: 6,
            title: "咖啡館時光",
            artist: "爵士融合",
            album: "慵懶午後",
            duration: 234,
            url: "",
            cover: "☕",
            lyrics: [
                "拿鐵的香氣瀰漫",
                "爵士樂輕聲迴盪",
                "在靠窗的位置",
                "享受慢時光"
            ],
            favorite: false
        },
        {
            id: 7,
            title: "雨後的彩虹",
            artist: "清新樂章",
            album: "希望的顏色",
            duration: 267,
            url: "",
            cover: "🌈",
            lyrics: [
                "暴風雨後的天空",
                "總會出現彩虹",
                "就像困難過後",
                "迎來的是希望"
            ],
            favorite: false
        },
        {
            id: 8,
            title: "深夜圖書館",
            artist: "古典鋼琴",
            album: "書香歲月",
            duration: 423,
            url: "",
            cover: "📚",
            lyrics: [
                "安靜的圖書館裡",
                "只有翻頁的聲音",
                "知識的海洋",
                "在心靈深處流淌"
            ],
            favorite: true
        }
    ];

    // ═══════════════════════════════════════════════════════════════════
    // 播放器狀態
    // ═══════════════════════════════════════════════════════════════════
    let state = {
        // 預設填入 SAMPLE_MUSIC 8 首歌，避免 tracks.json 載入前（首次 Vercel edge MISS 可能要 11s）
        // 頁面空白。tracks.json 拿到後 loadTracksManifest 會覆蓋此值。
        playlist: SAMPLE_MUSIC.slice(),
        currentIndex: -1,
        isPlaying: false,
        volume: 75,
        isMuted: false,
        shuffle: false,
        repeat: "none", // none, one, all
        karaoke: true, // 卡拉OK逐字漸亮模式（預設開，向下相容）
        karaokeStyle: "compact", // all | compact — compact 只顯示當前+下一行（預設 compact 避免歌詞撐爆中欄；要看全部按 F 或 ⛶ 進全螢幕）
        drawerOpen: false,
        // 用來取消 300ms 強制 tryPlay 計時器：每次 pauseTrack 會 +1
        // 計時器跑時若發現 token 改變就放棄，不會重新播放
        playToken: 0,
        // 睡眠定時器狀態
        sleepMode: null, // null | 'minutes' | 'endOfTrack'
        sleepEndTime: null, // 計時器到期的 Date 物件
        sleepTimerId: null, // setTimeout id（null 表示未啟動）
        // 迷你播放器狀態（切到其他 tab 時縮小到右下角）
        isMini: false,
        audioContext: null,
        analyser: null,
        audioSource: null,
        stats: {
            totalPlayedTime: 0,
            todayPlays: 0,
            mostPlayed: null,
            playCounts: {}
        }
    };

    // ═══════════════════════════════════════════════════════════════════
    // DOM 元素緩存
    // ═══════════════════════════════════════════════════════════════════
    const elements = {};

    // ═══════════════════════════════════════════════════════════════════
    // 本機音樂上傳 — IndexedDB 持久化（跨重整保留音檔）
    // ═══════════════════════════════════════════════════════════════════
    let _idb = null;

    function idbOpen() {
        return new Promise((resolve, reject) => {
            if (_idb) return resolve(_idb);
            if (!window.indexedDB) return reject(new Error("IndexedDB 不支援"));
            const req = indexedDB.open("music-player-local", 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains("audio")) {
                    db.createObjectStore("audio", { keyPath: "id" });
                }
            };
            req.onsuccess = () => { _idb = req.result; resolve(_idb); };
            req.onerror = () => reject(req.error);
        });
    }

    async function idbPut(id, blob) {
        const db = await idbOpen();
        return new Promise((resolve, reject) => {
            const tx = db.transaction("audio", "readwrite");
            tx.objectStore("audio").put({ id, blob });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async function idbGet(id) {
        const db = await idbOpen();
        return new Promise((resolve, reject) => {
            const tx = db.transaction("audio", "readonly");
            const rq = tx.objectStore("audio").get(id);
            rq.onsuccess = () => resolve(rq.result ? rq.result.blob : null);
            rq.onerror = () => reject(rq.error);
        });
    }

    async function idbDelete(id) {
        const db = await idbOpen();
        return new Promise((resolve, reject) => {
            const tx = db.transaction("audio", "readwrite");
            tx.objectStore("audio").delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    // ═══════════════════════════════════════════════════════════════════
    // 初始化
    // ═══════════════════════════════════════════════════════════════════
    function init() {
        cacheElements();
        loadFromStorage();
        bindEvents();
        // 注入「上傳本機音樂」UI 到新增音樂 modal
        injectUploadUI();
        // 注入卡拉OK切換鈕到歌詞區
        injectKaraokeToggle();
        // 注入同曲多版本的切換 UI 到播放列
        injectVersionSwitcher();
        // 歌詞 click seek 與雙擊全螢幕
        bindLyricsEvents();
        setupMiniPlayer();
        // 設定卡拉OK預設
        setKaraokeMode(state.karaoke);
        // 啟動睡眠定時器 UI 倒計時 ticker
        startSleepUiTicker();
        // 切到其他 tab 時自動進入迷你模式，回到頁面恢復
        document.addEventListener("visibilitychange", () => {
            if (document.hidden && state.isPlaying) {
                enterMiniMode();
            } else {
                exitMiniMode();
            }
        });
        // 立即 render playlist（用 SAMPLE_MUSIC 或 localStorage 的 userAdded），
        // 避免 tracks.json 載入前（Vercel edge MISS 11s）頁面空白
        renderPlaylist();
        updateStats();
        // 頂欄版本編號改顯示清單版本（之前寫死 0，從未更新）
        const versionEl = document.querySelector(".ck-version b");
        if (versionEl) versionEl.textContent = String(TRACKS_MANIFEST_VERSION);
        // 用真實的 manifest 啟動；失敗才退回 SAMPLE_MUSIC demo
        loadTracksManifest().then(() => {
            renderPlaylist();
            updateStats();
            // 重新接上上一回上傳、保存在 IndexedDB 的音檔（blob -> objectURL）
            restoreLocalAudio();
            // 只預載「下一首」的 LRC：延遲 8 秒等頁面穩定後再背景跑，
            // 不再全量預載（省流量、避免與用戶操作時的 rAF + 音訊播放競爭網路）
            setTimeout(preloadNextLyric, 8000);
        });
        loadStatsFromStorage();

        // 設置預設音量（新版 layout 把 slider 搬到右側混音台）
        elements.audioPlayer.volume = state.volume / 100;
        if (elements.volumeSlider) elements.volumeSlider.value = state.volume;
        if (elements.volumeValue) elements.volumeValue.textContent = state.volume + "%";

        // rAF 持續更新歌詞（不靠 timeupdate，更可靠）
        startLyricSyncLoop();
    }

    // rAF loop：每幀依 audio.currentTime 更新 active line
    // 沒選曲時自動停止（省 CPU）
    // 用 cachedLines 避免每幀 querySelectorAll 整個 lyrics 容器
    let _rafId = null;
    let _cachedLyricLines = null; // 快取 querySelectorAll 結果，歌詞重 render 時清掉
    function startLyricSyncLoop() {
        if (_rafId) return;
        function tick() {
            // 沒選曲或曲目被刪除：自我停止 rAF
            if (state.currentIndex < 0 || !state.playlist[state.currentIndex]) {
                _rafId = null;
                return;
            }
            const t = elements.audioPlayer.currentTime || 0;
            updateLyrics(t);
            _rafId = requestAnimationFrame(tick);
        }
        _rafId = requestAnimationFrame(tick);
    }

    // 只預載「下一首」的 LRC（背景 fetch + parse）
    // 下一首跟 nextTrack() 的順序邏輯一致：清單順序的下一曲，尾端繞回第一首；
    // 隨機模式無法預知下一曲，同樣預載順序下一首。
    // 尚未選曲（currentIndex = -1）時預載第一首。
    async function preloadNextLyric() {
        if (!state.playlist || state.playlist.length === 0) return;
        const nextIndex = (state.currentIndex + 1) % state.playlist.length;
        const track = state.playlist[nextIndex];
        if (!track || !track.lyricsUrl || track.lyricsTimed || track.lyrics) return;
        const ok = await preloadLyric(track);
        console.log(`[music] preloaded next LRC (${nextIndex}): ${ok ? "ok" : "failed"}`);
    }

    // 讀 response 並強制用 UTF-8 解碼（避開 application/octet-stream 預設 Latin-1）
    async function readResponseAsUtf8(r) {
        const buf = await r.arrayBuffer();
        return new TextDecoder('utf-8').decode(buf);
    }

    async function preloadLyric(track) {
        if (!track.lyricsUrl) return false;
        try {
            // 與點歌路徑一致用 force-cache，不再以 reload 繞過快取重抓
            const r = await fetch(track.lyricsUrl, { cache: "force-cache" });
            if (!r.ok) return false;
            const text = await readResponseAsUtf8(r);
            if (isLrcFormat(text)) {
                track.lyricsTimed = parseLrc(text);
            } else {
                const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                if (lines.length > 0) track.lyrics = lines;
            }
            // 若這首是當前播放曲，預載完成後重跑 updateNowPlaying，
            // 避免用戶在 preload 完成前點歌抓到 placeholder 的 race condition
            if (state.playlist[state.currentIndex] === track) {
                updateNowPlaying(track);
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    // 從 /music/tracks.json 載入真實音樂清單
    // 快取策略：用 manifest 版本號當 cache buster（改 tracks.json 時同步改
    // TRACKS_MANIFEST_VERSION），不要再用 Date.now() + no-store——之前每次
    // 進頁都重抓 148K。
    const TRACKS_MANIFEST_VERSION = 21;
    async function loadTracksManifest() {
        try {
            const r = await fetch("/music/tracks.json?v=" + TRACKS_MANIFEST_VERSION);
            if (!r.ok) throw new Error("HTTP " + r.status);
            const data = await r.json();
            if (data && Array.isArray(data.tracks) && data.tracks.length > 0) {
                // 保留 localStorage 裡使用者新增的（標題 + url 都不在 manifest 才算 userAdded；
                // url 為空的是 SAMPLE_MUSIC 佔位 demo，不可保留，否則清單會多出 8 首假歌）
                const userAdded = (state.playlist || []).filter(t => {
                    if (!t.url) return false;
                    if (data.tracks.some(mt => mt.url === t.url && mt.title === t.title)) return false;
                    // 合併群組條目被回存 localStorage 後，title 是 groupTitle、url 是當時選的版本，
                    // 上面比不到；改用 versions 裡任一版本的 url 比對，避免被誤判成使用者新增、
                    // 跟著 manifest 又出現一次（重複列）
                    if (Array.isArray(t.versions) && t.versions.some(v => data.tracks.some(mt => mt.url === v.url))) return false;
                    return true;
                });
                state.playlist = groupTrackVersions(data.tracks).concat(userAdded);
                return;
            }
        } catch (err) {
            console.warn("[music] tracks.json 載入失敗，使用 SAMPLE_MUSIC：", err && err.message);
        }
        // manifest 抓不到才退回 SAMPLE_MUSIC demo
        if (!state.playlist || state.playlist.length === 0) {
            state.playlist = SAMPLE_MUSIC.slice();
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 同曲多版本合併（不服輸／十年後的重逢／等天亮，各有「優化版」「原版」）
    // tracks.json 以 group/groupTitle/version 欄位標記；原始兩條都保留
    // （id 是 MV 重做計畫的記帳主鍵，不刪不改號）。這裡在載入時把同 group
    // 的條目併成一筆：清單標題用 groupTitle，版本清單放在 entry.versions，
    // entry 本身的播放欄位（url/lyricsUrl/mvVideoId/mvDriveId/duration）
    // 永遠鏡射目前選定的版本，預設選「優化版」。
    // ═══════════════════════════════════════════════════════════════════
    function groupTrackVersions(tracks) {
        const out = [];
        const byGroup = new Map();
        for (const t of tracks) {
            if (!t.group) { out.push(t); continue; }
            let entry = byGroup.get(t.group);
            if (!entry) {
                entry = Object.assign({}, t);
                entry.title = t.groupTitle || t.title;
                entry.versions = [];
                entry.activeVersion = 0;
                byGroup.set(t.group, entry);
                out.push(entry);
            }
            entry.versions.push({
                id: t.id,
                version: t.version || "",
                title: t.title,
                url: t.url,
                lyricsUrl: t.lyricsUrl,
                mvVideoId: t.mvVideoId,
                mvDriveId: t.mvDriveId,
                duration: t.duration
            });
        }
        for (const entry of byGroup.values()) {
            let def = entry.versions.findIndex(v => v.version === "優化版");
            if (def < 0) def = 0;
            applyTrackVersion(entry, def);
        }
        return out;
    }

    // 把 entry 的播放欄位換成指定版本；歌詞快取要清掉，讓新版本的 LRC 重新載入
    function applyTrackVersion(entry, vIdx) {
        if (!entry || !Array.isArray(entry.versions)) return;
        const v = entry.versions[vIdx];
        if (!v) return;
        entry.activeVersion = vIdx;
        entry.url = v.url;
        entry.lyricsUrl = v.lyricsUrl;
        entry.mvVideoId = v.mvVideoId;
        entry.mvDriveId = v.mvDriveId;
        entry.duration = v.duration;
        delete entry.lyrics;
        delete entry.lyricsTimed;
    }

    // 切換目前播放曲目的版本：保留播放位置與播放/暫停狀態
    function switchTrackVersion(vIdx) {
        const entry = state.playlist[state.currentIndex];
        if (!entry || !Array.isArray(entry.versions) || vIdx === entry.activeVersion) return;
        const wasPlaying = state.isPlaying;
        const pos = elements.audioPlayer.currentTime || 0;
        applyTrackVersion(entry, vIdx);
        const restorePos = () => {
            const d = elements.audioPlayer.duration;
            if (pos > 0 && isFinite(d) && d > 1) {
                try { elements.audioPlayer.currentTime = Math.min(pos, d - 0.5); } catch (_) {}
            }
        };
        if (wasPlaying) {
            playTrack(state.currentIndex);
            if (pos > 0) elements.audioPlayer.addEventListener("loadedmetadata", restorePos, { once: true });
        } else {
            // 暫停中切換：只換 src 與顯示，不自動開播
            if (simulateInterval) { clearInterval(simulateInterval); simulateInterval = null; }
            elements.audioPlayer.src = entry.url;
            if (pos > 0) elements.audioPlayer.addEventListener("loadedmetadata", restorePos, { once: true });
            elements.audioPlayer.load();
            updateNowPlaying(entry);
        }
        syncPlaylistVersionChips(entry);
    }

    // 同步清單列上的版本 chip 啟用狀態與時長（不整表重繪，避免抽屜捲動跳掉）
    function syncPlaylistVersionChips(entry) {
        const idx = state.playlist.indexOf(entry);
        const item = elements.playlist.querySelector('.playlist-item[data-index="' + idx + '"]');
        if (!item) return;
        item.querySelectorAll(".version-chip").forEach((chip, ci) => {
            chip.classList.toggle("active", ci === entry.activeVersion);
        });
        const dur = item.querySelector(".playlist-item-duration");
        if (dur) dur.textContent = formatTime(entry.duration);
    }

    // 播放列的版本切換 UI 同步（只有群組曲目才顯示）
    function syncVersionSwitcher(track) {
        const box = document.getElementById("version-switcher");
        if (!box) return;
        if (!track || !Array.isArray(track.versions) || track.versions.length < 2) {
            box.hidden = true;
            box.innerHTML = "";
            return;
        }
        box.hidden = false;
        box.innerHTML = "";
        const label = document.createElement("span");
        label.className = "ck-version-label";
        label.textContent = "版本";
        box.appendChild(label);
        track.versions.forEach((v, vi) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "ck-version-btn" + (vi === track.activeVersion ? " active" : "");
            btn.textContent = v.version || ("版本 " + (vi + 1));
            btn.setAttribute("aria-pressed", vi === track.activeVersion ? "true" : "false");
            btn.addEventListener("click", () => switchTrackVersion(vi));
            box.appendChild(btn);
        });
    }

    // 注入版本切換 UI 到播放列（曲名/歌手下方）；init 時呼叫一次
    function injectVersionSwitcher() {
        const meta = document.querySelector(".ck-tb-meta");
        if (!meta || document.getElementById("version-switcher")) return;
        const box = document.createElement("div");
        box.id = "version-switcher";
        box.className = "ck-version-switcher";
        box.hidden = true;
        meta.appendChild(box);
    }

    function cacheElements() {
        elements.audioPlayer = document.getElementById("audio-player");
        elements.playlist = document.getElementById("playlist");
        elements.playBtn = document.getElementById("play-btn");
        elements.prevBtn = document.getElementById("prev-btn");
        elements.nextBtn = document.getElementById("next-btn");
        elements.shuffleBtn = document.getElementById("shuffle-btn");
        elements.repeatBtn = document.getElementById("repeat-btn");
        elements.volumeBtn = document.getElementById("volume-btn");
        elements.volumeSlider = document.getElementById("volume-slider");
        elements.volumeValue = document.getElementById("volume-value");
        elements.progressBar = document.getElementById("progress-bar");
        elements.progressFill = document.getElementById("progress-fill");
        elements.progressHandle = document.getElementById("progress-handle");
        elements.timeCurrent = document.getElementById("time-current");
        elements.timeTotal = document.getElementById("time-total");
        elements.trackTitle = document.getElementById("track-title");
        elements.trackArtist = document.getElementById("track-artist");
        elements.searchInput = document.getElementById("search-input");
        elements.addMusicBtn = document.getElementById("add-music-btn");
        elements.addMusicModal = document.getElementById("add-music-modal");
        elements.modalClose = document.getElementById("modal-close");
        elements.addMusicConfirm = document.getElementById("add-music-confirm");
        elements.lyrics = document.getElementById("lyrics");
        elements.qualitySelect = document.getElementById("quality-select");
        elements.totalSongs = document.getElementById("total-songs");
        elements.totalSongsDrawer = document.getElementById("total-songs-drawer");
        elements.totalDuration = document.getElementById("total-duration");
        elements.tabBtns = document.querySelectorAll(".tab-btn");
        // 抽屜
        elements.openPlaylistBtn = document.getElementById("open-playlist-btn");
        elements.drawer = document.getElementById("playlist-drawer");
        elements.drawerBackdrop = document.getElementById("drawer-backdrop");
        elements.drawerClose = document.getElementById("drawer-close");
    }

    function bindEvents() {
        // 播放控制
        elements.playBtn.addEventListener("click", togglePlay);
        elements.prevBtn.addEventListener("click", prevTrack);
        elements.nextBtn.addEventListener("click", nextTrack);
        elements.shuffleBtn.addEventListener("click", toggleShuffle);
        elements.repeatBtn.addEventListener("click", toggleRepeat);

        // 進度條
        elements.progressBar.addEventListener("click", seekTo);
        elements.progressBar.addEventListener("mousedown", startSeek);

        // 音量（新版 layout 把 slider 搬到右側混音台，binding 改成選擇性）
        if (elements.volumeBtn) elements.volumeBtn.addEventListener("click", toggleMute);
        if (elements.volumeSlider) elements.volumeSlider.addEventListener("input", setVolume);

        // 搜尋
        elements.searchInput.addEventListener("input", filterPlaylist);

        // 抽屜
        elements.openPlaylistBtn?.addEventListener("click", openPlaylistDrawer);
        elements.drawerClose?.addEventListener("click", closePlaylistDrawer);
        elements.drawerBackdrop?.addEventListener("click", closePlaylistDrawer);
        document.addEventListener("keydown", e => {
            if (e.key === "Escape" && state.drawerOpen) closePlaylistDrawer();
        });

        // 新增音樂
        elements.addMusicBtn?.addEventListener("click", openAddMusicModal);
        elements.modalClose?.addEventListener("click", closeAddMusicModal);
        elements.addMusicConfirm?.addEventListener("click", addMusic);
        elements.addMusicModal?.addEventListener("click", e => {
            if (e.target === elements.addMusicModal) closeAddMusicModal();
        });

        // 音頻事件
        elements.audioPlayer.addEventListener("timeupdate", updateProgress);
        elements.audioPlayer.addEventListener("loadedmetadata", onMetadataLoaded);
        elements.audioPlayer.addEventListener("ended", onTrackEnded);
        elements.audioPlayer.addEventListener("error", onAudioError);

        // 睡眠定時器按鈕
        document.querySelectorAll(".sleep-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const mode = btn.dataset.sleep;
                document.querySelectorAll(".sleep-btn").forEach(b => b.classList.remove("active"));
                if (mode === "0") {
                    cancelSleepTimer();
                } else {
                    btn.classList.add("active");
                    startSleepTimer(mode);
                }
            });
        });

        // 全螢幕歌詞按鈕
        const fsBtn = document.getElementById("fullscreen-lyrics-btn");
        if (fsBtn) {
            fsBtn.addEventListener("click", () => toggleFullscreenLyrics());
        }

        // 鍵盤快捷鍵
        document.addEventListener("keydown", handleKeyboard);
    }

    // ═══════════════════════════════════════════════════════════════════
    // 上傳本機音樂 UI（注入「新增音樂」modal）
    // ═══════════════════════════════════════════════════════════════════
    function injectUploadUI() {
        const modalBody = document.querySelector("#add-music-modal .modal-body");
        if (!modalBody) return;

        // 避免重複注入
        if (modalBody.querySelector(".upload-zone")) return;

        const zone = document.createElement("div");
        zone.className = "upload-zone";
        zone.innerHTML = `
            <div class="upload-header">☁️ 上傳本機音樂</div>
            <div class="upload-hint">點擊選擇或拖放音檔至此（mp3 / wav / ogg / m4a / webm）</div>
            <input type="file" id="audio-file-input" accept="audio/*" multiple hidden>
            <input type="file" id="lyrics-file-input" accept=".lrc,.txt,text/plain" hidden>
            <div class="upload-actions">
                <button type="button" class="upload-btn" id="upload-audio-btn">📁 選擇音檔</button>
                <button type="button" class="upload-btn" id="upload-lyrics-btn">📄 上傳歌詞 (.lrc)</button>
            </div>
            <div class="upload-status" id="upload-status"></div>
        `;
        modalBody.insertBefore(zone, modalBody.firstChild);

        const fileInput = zone.querySelector("#audio-file-input");
        const lyricsInput = zone.querySelector("#lyrics-file-input");
        const statusEl = zone.querySelector("#upload-status");
        const audioBtn = zone.querySelector("#upload-audio-btn");
        const lyricsBtn = zone.querySelector("#upload-lyrics-btn");

        audioBtn.addEventListener("click", () => fileInput.click());
        lyricsBtn.addEventListener("click", () => lyricsInput.click());

        fileInput.addEventListener("change", () => {
            if (fileInput.files && fileInput.files.length) {
                handleUploadFiles(fileInput.files, statusEl);
                fileInput.value = "";
            }
        });
        lyricsInput.addEventListener("change", () => {
            if (lyricsInput.files && lyricsInput.files.length) {
                importLyricsFile(lyricsInput.files[0], statusEl);
                lyricsInput.value = "";
            }
        });

        // 拖放
        ["dragenter", "dragover"].forEach(evt => {
            zone.addEventListener(evt, e => {
                e.preventDefault();
                e.stopPropagation();
                zone.classList.add("dragover");
            });
        });
        ["dragleave", "drop"].forEach(evt => {
            zone.addEventListener(evt, e => {
                e.preventDefault();
                e.stopPropagation();
                zone.classList.remove("dragover");
            });
        });
        zone.addEventListener("drop", e => {
            const files = e.dataTransfer && e.dataTransfer.files;
            if (files && files.length) {
                const audio = Array.from(files).filter(f => /^audio\//.test(f.type));
                if (audio.length) handleUploadFiles(audio, statusEl);
                else statusEl.textContent = "⚠️ 請拖放音檔（mp3 / wav / ogg / m4a / webm）";
            }
        });
    }

    // 一次新增一個或多個音檔；由 addMusic() 寫入 playlist 時接上 blob
    async function handleUploadFiles(fileList, statusEl) {
        const files = Array.from(fileList).filter(f => /^audio\//.test(f.type) || /\.(mp3|wav|ogg|m4a|webm)$/i.test(f.name));
        if (files.length === 0) {
            if (statusEl) statusEl.textContent = "⚠️ 未偵測到可用的音檔。";
            return;
        }

        // 準備批量資料：先讀取 metadata 取得 duration / 當封面
        const pending = [];
        for (const file of files) {
            const track = await buildUploadedTrack(file);
            pending.push(track);
            state.playlist.push(track);
        }

        renderPlaylist(elements.searchInput.value);
        updatePlaylistStats();
        saveToStorage();

        if (statusEl) {
            statusEl.textContent = `✅ 已新增 ${pending.length} 首本機音樂：${pending.map(t => t.title).join("、")}`;
        }
        // 自動播第一首剛上傳的（若有）
        if (pending.length && state.currentIndex === -1) {
            playTrack(state.playlist.indexOf(pending[0]));
        }
    }

    async function buildUploadedTrack(file) {
        const id = Date.now() + "_" + Math.random().toString(36).slice(2, 8);
        const blob = file; // Blob 直接存 IDB
        // 存到 IndexedDB，以便重整後還原
        try {
            await idbPut(id, blob);
        } catch (e) {
            console.warn("[music] 無法持久化音檔到 IndexedDB：", e);
        }

        // 讀取音檔 metadata（長度/時長）
        let duration = 0;
        const cover = await extractCoverMetadata(file);
        duration = await probeAudioDuration(id, blob);

        return {
            id,
            title: titleFromFilename(file.name),
            artist: "本機上傳",
            album: "我的音樂",
            duration: duration || 0,
            url: URL.createObjectURL(blob),
            cover: cover || "🎵",
            lyrics: [],
            lyricsTimed: null,
            lyricsUrl: null,
            favorite: false,
            local: true       // 標記為本機上傳，重整後從 IDB 還原
        };
    }

    function titleFromFilename(name) {
        const base = name.replace(/\.[^.]*$/, "");
        return base || "未知歌曲";
    }

    // 用暫時 <audio> 抓長度（讀 objectURL；blob 若在 IDB，重新造 URL）
    function probeAudioDuration(id, blob) {
        return new Promise((resolve) => {
            let src;
            try {
                // 優先直接吃 blob
                const url = URL.createObjectURL(blob);
                src = url;
            } catch (_) {
                src = "";
            }
            if (!src) return resolve(0);
            const a = document.createElement("audio");
            a.preload = "metadata";
            const cleanup = () => { URL.revokeObjectURL(src); };
            a.addEventListener("loadedmetadata", () => {
                const d = a.duration && isFinite(a.duration) ? Math.round(a.duration) : 0;
                cleanup();
                resolve(d);
            });
            a.addEventListener("error", () => { cleanup(); resolve(0); });
            setTimeout(() => { cleanup(); resolve(0); }, 4000);
            a.src = src;
        });
    }

    // 從音檔 ID3 抓封面（無則回 null）
    function extractCoverMetadata(file) {
        return new Promise((resolve) => {
            if (!window.FileReader) return resolve(null);
            try {
                const reader = new FileReader();
                reader.onload = () => {
                    // 嘗試解析 ID3 APIC；太複雜就跳過，避免阻塞
                    const buf = new Uint8Array(reader.result);
                    const header = String.fromCharCode.apply(null, buf.slice(0, 3));
                    if (header !== "ID3") return resolve(null);
                    // 找 ID3v2 APIC frame（粗略掃描）
                    const str = String.fromCharCode.apply(null, buf);
                    const idx = str.indexOf("APIC");
                    if (idx > 0 && idx < buf.length) {
                        const start = idx + 4;
                        const len = buf[start];
                        const mimeEnd = start + 1 + len;
                        const mime = String.fromCharCode.apply(null, buf.slice(start + 1, mimeEnd));
                        let picStart = mimeEnd + 3;
                        if (buf[picStart - 1] === 0) picStart++;
                        const b64 = arrayBufferToBase64(buf.slice(picStart, picStart + 40000));
                        if (b64 && /^image\//.test(mime)) {
                            resolve(`data:${mime};base64,${b64}`);
                            return;
                        }
                    }
                    resolve(null);
                };
                reader.onerror = () => resolve(null);
                reader.readAsArrayBuffer(file);
            } catch (_) {
                resolve(null);
            }
        });
    }

    function arrayBufferToBase64(buf) {
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < buf.length; i += chunk) {
            binary += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    // 上傳 .lrc 歌詞 → 直接填入 modal 歌詞欄
    async function importLyricsFile(file, statusEl) {
        try {
            const text = await file.text();
            const ta = document.getElementById("new-lyrics");
            if (ta) {
                ta.value = text;
                if (statusEl) statusEl.textContent = `✅ 歌詞已匯入：${file.name}（${text.split(/\r?\n/).filter(Boolean).length} 行）`;
            }
        } catch (e) {
            if (statusEl) statusEl.textContent = "⚠️ 歌詞讀取失敗。";
        }
    }

    // 重整後：把上傳過的 local 歌曲從 IndexedDB 還原 objectURL
    async function restoreLocalAudio() {
        for (let i = 0; i < state.playlist.length; i++) {
            const t = state.playlist[i];
            if (t && t.local) {
                try {
                    const blob = await idbGet(t.id);
                    if (blob) {
                        // blob URL 每次 session 都失效，一律重建
                        if (t.url && t.url.startsWith("blob:")) {
                            try { URL.revokeObjectURL(t.url); } catch (_) {}
                        }
                        t.url = URL.createObjectURL(blob);
                    }
                } catch (_) { /* ignore */ }
            }
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 卡拉OK模式
    // ═══════════════════════════════════════════════════════════════════
    function injectKaraokeToggle() {
        const container = document.querySelector(".lyrics-container");
        if (!container) return;
        if (container.querySelector("#karaoke-toggle")) return;

        const btn = document.createElement("button");
        btn.id = "karaoke-toggle";
        btn.className = "karaoke-toggle";
        btn.type = "button";
        btn.title = "切換卡拉OK逐字模式";
        btn.textContent = "🎤";
        btn.addEventListener("click", () => {
            state.karaoke = !state.karaoke;
            setKaraokeMode(state.karaoke);
            // 依目前播放中的歌曲重新渲染歌詞，讓結構符合新模式
            const track = state.playlist[state.currentIndex];
            if (track && state.currentIndex >= 0) {
                if (track.lyricsTimed && track.lyricsTimed.length) {
                    renderLyricsTimed(track.lyricsTimed);
                } else if (track.lyrics && track.lyrics.length) {
                    renderLyricsPlain(track.lyrics);
                }
            }
        });
        container.appendChild(btn);
    }

    function setKaraokeMode(on) {
        const modeBtn = document.getElementById("karaoke-toggle");
        const lyricsEl = document.getElementById("lyrics");
        if (modeBtn) modeBtn.classList.toggle("on", on);
        if (lyricsEl) lyricsEl.classList.toggle("karaoke", on);
    }

    // ═══════════════════════════════════════════════════════════════════
    // 播放控制
    // ═══════════════════════════════════════════════════════════════════
    function togglePlay() {
        if (state.currentIndex === -1) {
            if (state.playlist.length > 0) {
                playTrack(0);
            }
            return;
        }

        if (state.isPlaying) {
            pauseTrack();
        } else {
            resumeTrack();
        }
    }

    function playTrack(index) {
        if (index < 0 || index >= state.playlist.length) return;

        const track = state.playlist[index];
        state.currentIndex = index;
        state.currentLyricIndex = -1; // 重置歌詞高亮索引

        // 這些只負責顯示（不依賴 play() 是否成功）
        updateNowPlaying(track);
        updatePlaylistUI();

        // 更新播放統計
        updatePlayStats(track);

        // 有真實音檔 → 用 <audio> 播；沒 url 才退回模擬
        if (track.url) {
            // 切換曲目先歸零：換 src 會讓 audio 暫停，舊的 isPlaying=true
            // 會讓下面 300ms 保險誤判已在播而跳過，凍在 0:00（上一首 bug）
            state.isPlaying = false;
            updatePlayButton();
            if (simulateInterval) { clearInterval(simulateInterval); simulateInterval = null; }
            const absUrl = new URL(track.url, location.href).href;
            const srcChanged = elements.audioPlayer.src !== absUrl;
            if (srcChanged) {
                elements.audioPlayer.src = track.url;
            }
            elements.audioPlayer.volume = state.isMuted ? 0 : state.volume / 100;

            // 嘗試播放：根據 readyState 決定 sync 或等 canplay
            const tryPlay = () => {
                elements.audioPlayer.play().then(() => {
                    state.isPlaying = true;
                    updatePlayButton();
                }).catch(err => {
                    if (err && (err.name === "AbortError" || err.name === "NotAllowedError" || err.code === 20)) {
                        console.info("[music] play() blocked:", err && err.name);
                        return;
                    }
                    console.warn("[music] play() rejected:", err && err.message);
                });
            };

            // HAVE_NOTHING = 0, HAVE_METADATA = 1, HAVE_CURRENT_DATA = 2, HAVE_FUTURE_DATA = 3, HAVE_ENOUGH_DATA = 4
            if (srcChanged || elements.audioPlayer.readyState < 2) {
                // 改 src 後需要等 load 完成才能 play；否則 Chrome 可能會擋下
                const onCanPlay = () => {
                    elements.audioPlayer.removeEventListener("canplay", onCanPlay);
                    elements.audioPlayer.removeEventListener("loadeddata", onCanPlay);
                    tryPlay();
                };
                elements.audioPlayer.addEventListener("canplay", onCanPlay, { once: true });
                elements.audioPlayer.addEventListener("loadeddata", onCanPlay, { once: true });
                // 觸發 load（如果 src 沒變可能不會重新 load，確保觸發一次）
                if (srcChanged) elements.audioPlayer.load();
                // 保險：若 300ms 內還沒 canplay，強制嘗試 play（避免永遠卡住）
                // 用 token 檢查：如果用戶在 300ms 內暫停（pauseTrack 會遞增 token），就放棄這次 tryPlay
                const playTokenSnapshot = state.playToken;
                setTimeout(() => {
                    elements.audioPlayer.removeEventListener("canplay", onCanPlay);
                    elements.audioPlayer.removeEventListener("loadeddata", onCanPlay);
                    if (playTokenSnapshot !== state.playToken) return; // 用戶已暫停
                    if (elements.audioPlayer.paused) tryPlay();
                }, 300);
            } else {
                // src 沒變且已載入，直接 play
                tryPlay();
            }
        }

        // 沒 url 才模擬播放進度
        if (!track.url) {
            simulatePlayback(track.duration);
        }
    }

    function pauseTrack() {
        elements.audioPlayer.pause();
        state.isPlaying = false;
        // 遞增 token，取消 playTrack 中尚未觸發的 300ms 強制 tryPlay
        state.playToken++;
        updatePlayButton();
    }

    function resumeTrack() {
        if (state.currentIndex >= 0) {
            elements.audioPlayer.play().then(() => {
                state.isPlaying = true;
                updatePlayButton();
            }).catch(err => {
                if (err && (err.name === "AbortError" || err.name === "NotAllowedError" || err.code === 20)) return;
                console.warn("[music] resume play() rejected:", err && err.message);
            });
        }
    }

    function prevTrack() {
        let newIndex = state.currentIndex - 1;
        if (newIndex < 0) {
            newIndex = state.playlist.length - 1;
        }
        playTrack(newIndex);
    }

    function nextTrack() {
        let newIndex;
        if (state.shuffle) {
            newIndex = Math.floor(Math.random() * state.playlist.length);
        } else {
            newIndex = state.currentIndex + 1;
            if (newIndex >= state.playlist.length) {
                if (state.repeat === "all") {
                    newIndex = 0;
                } else {
                    newIndex = state.currentIndex;
                    pauseTrack();
                    return;
                }
            }
        }
        playTrack(newIndex);
    }

    function toggleShuffle() {
        state.shuffle = !state.shuffle;
        elements.shuffleBtn.classList.toggle("active", state.shuffle);
        elements.shuffleBtn.setAttribute("aria-pressed", state.shuffle ? "true" : "false");
        elements.shuffleBtn.title = state.shuffle ? "隨機：開啟" : "隨機：關閉";
    }

    function toggleRepeat() {
        // 三態循環：none → all → one → none
        const modes = ["none", "all", "one"];
        const currentModeIndex = modes.indexOf(state.repeat);
        state.repeat = modes[(currentModeIndex + 1) % modes.length];

        elements.repeatBtn.classList.remove("active", "repeat-one");
        if (state.repeat === "all" || state.repeat === "one") {
            elements.repeatBtn.classList.add("active");
        }
        if (state.repeat === "one") {
            elements.repeatBtn.classList.add("repeat-one");
        }
        // 更新按鈕文字：none=🔁 all=🔁 one=1️⃣
        elements.repeatBtn.textContent = state.repeat === "one" ? "1️⃣" : "🔁";
        elements.repeatBtn.title =
            state.repeat === "none" ? "重複：關閉 (R)"
            : state.repeat === "all" ? "重複：全部 (R)"
            : "重複：單曲 (R)";
    }

    // ═══════════════════════════════════════════════════════════════════
    // 進度條控制
    // ═══════════════════════════════════════════════════════════════════
    function updateProgress() {
        if (state.currentIndex < 0) return;

        const current = elements.audioPlayer.currentTime;
        const duration = elements.audioPlayer.duration || state.playlist[state.currentIndex].duration;
        const progress = (current / duration) * 100;

        elements.progressFill.style.width = progress + "%";
        elements.progressHandle.style.left = progress + "%";
        elements.timeCurrent.textContent = formatTime(current);

        // 更新歌詞
        updateLyrics(current);
    }

    function seekTo(e) {
        if (state.currentIndex < 0) return;

        const rect = elements.progressBar.getBoundingClientRect();
        const percent = (e.clientX - rect.left) / rect.width;
        const duration = elements.audioPlayer.duration || state.playlist[state.currentIndex].duration;
        elements.audioPlayer.currentTime = percent * duration;
    }

    // 快捷鍵 0-9 跳到對應百分比（0 = 開頭，9 = 90%）
    function seekToPercent(percent) {
        if (state.currentIndex < 0) return;
        const p = Math.max(0, Math.min(1, percent));
        const duration = elements.audioPlayer.duration || state.playlist[state.currentIndex].duration;
        elements.audioPlayer.currentTime = p * duration;
    }

    let isSeeking = false;
    function startSeek() {
        isSeeking = true;
        document.addEventListener("mousemove", onSeek);
        document.addEventListener("mouseup", stopSeek);
    }

    function onSeek(e) {
        if (!isSeeking) return;
        const rect = elements.progressBar.getBoundingClientRect();
        const percent = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
        elements.progressFill.style.width = percent + "%";
        elements.progressHandle.style.left = percent + "%";
    }

    function stopSeek(e) {
        if (!isSeeking) return;
        isSeeking = false;
        document.removeEventListener("mousemove", onSeek);
        document.removeEventListener("mouseup", stopSeek);
        seekTo(e);
    }

    // ═══════════════════════════════════════════════════════════════════
    // 進度條模擬（因為沒有真實音頻）
    // ═══════════════════════════════════════════════════════════════════
    let simulateInterval = null;
    let simulateProgress = 0;

    function simulatePlayback(duration) {
        if (simulateInterval) clearInterval(simulateInterval);

        simulateProgress = 0;
        elements.timeTotal.textContent = formatTime(duration);

        simulateInterval = setInterval(() => {
            if (!state.isPlaying) {
                clearInterval(simulateInterval);
                return;
            }

            simulateProgress++;
            const progress = (simulateProgress / duration) * 100;

            elements.progressFill.style.width = progress + "%";
            elements.progressHandle.style.left = progress + "%";
            elements.timeCurrent.textContent = formatTime(simulateProgress);

            // 更新歌詞
            updateLyrics(simulateProgress);

            if (simulateProgress >= duration) {
                onTrackEnded();
            }
        }, 1000);
    }

    function onMetadataLoaded() {
        const d = elements.audioPlayer.duration;
        if (d && !isNaN(d) && isFinite(d)) {
            // 用真實 metadata duration 蓋過 manifest 的估計值
            const track = state.playlist[state.currentIndex];
            if (track) track.duration = Math.round(d);
            if (track && Array.isArray(track.versions) && track.versions[track.activeVersion]) {
                track.versions[track.activeVersion].duration = Math.round(d);
            }
            elements.timeTotal.textContent = formatTime(d);
            // 同步更新抽屜裡該首顯示的秒數（不重繪整個清單，避免捲動位置跳掉）
            const itemDur = elements.playlist.querySelector('.playlist-item[data-index="' + state.currentIndex + '"] .playlist-item-duration');
            if (itemDur) itemDur.textContent = formatTime(d);
            updatePlaylistStats();
        }
    }

    function onTrackEnded() {
        if (simulateInterval) clearInterval(simulateInterval);

        // 睡眠定時器 endOfTrack 模式：播完這首後暫停
        if (state.sleepMode === "endOfTrack") {
            cancelSleepTimer();
            state.isPlaying = false;
            updatePlayButton();
            return;
        }

        if (state.repeat === "one") {
            simulateProgress = 0;
            if (state.playlist[state.currentIndex].url) {
                elements.audioPlayer.currentTime = 0;
                elements.audioPlayer.play().catch(() => { });
            } else {
                simulatePlayback(state.playlist[state.currentIndex].duration);
            }
        } else {
            nextTrack();
        }
    }

    function onAudioError() {
        console.warn("[music] audio error:", elements.audioPlayer.error);
        const track = state.playlist[state.currentIndex];
        if (track) {
            // 改標題為「點此重試」讓用戶可一鍵重試
            elements.trackTitle.textContent = "⚠️ 載入失敗（點此重試）";
            elements.trackTitle.style.cursor = "pointer";
            elements.trackTitle.style.color = "#f87171";
            elements.trackArtist.textContent = (track.artist || "") + " · " + (track.album || "");
            // 一次性重試 handler
            const retry = () => {
                elements.trackTitle.textContent = track.title;
                elements.trackTitle.style.cursor = "";
                elements.trackTitle.style.color = "";
                elements.trackTitle.removeEventListener("click", retry);
                playTrack(state.currentIndex);
            };
            elements.trackTitle.addEventListener("click", retry, { once: true });
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 歌詞點擊 seek：點歌詞行直接跳到對應時間
    // ═══════════════════════════════════════════════════════════════════
    function bindLyricsEvents() {
        if (!elements.lyrics) return;
        // 用 mousedown 而非 click：避免與拖動文字選取衝突
        elements.lyrics.addEventListener("dblclick", e => {
            // 雙擊歌詞進入全螢幕模式
            toggleFullscreenLyrics(true);
        });
        elements.lyrics.addEventListener("click", e => {
            const line = e.target.closest(".lyric-line");
            if (!line) return;
            // 跳過 karaoke 的字元 span（只對整行 click 響應）
            if (e.target.classList.contains("kar-ch")) return;
            // 優先用 data-time；沒有就 fallback 用 data-idx 與 audio.currentTime
            const t = parseFloat(line.dataset.time);
            if (!Number.isNaN(t)) {
                elements.audioPlayer.currentTime = t;
            } else {
                const idx = parseInt(line.dataset.idx, 10);
                if (!Number.isNaN(idx) && state.playlist[state.currentIndex]) {
                    const track = state.playlist[state.currentIndex];
                    const seg = (track.duration || 0) / Math.max(1, (track.lyricsTimed || track.lyrics || []).length);
                    elements.audioPlayer.currentTime = idx * seg;
                }
            }
            // 暫停時也允許 seek（不自動播放）
        });
    }

    // ═══════════════════════════════════════════════════════════════════
    // 全螢幕歌詞（F 鍵切換或雙擊歌詞）
    // ═══════════════════════════════════════════════════════════════════
    function toggleFullscreenLyrics(force) {
        const willBeOn = typeof force === "boolean" ? force : !document.body.classList.contains("lyrics-fullscreen");
        document.body.classList.toggle("lyrics-fullscreen", willBeOn);
        // ESC 也退出全螢幕
        if (willBeOn) {
            const onKey = (e) => {
                if (e.key === "Escape" && document.body.classList.contains("lyrics-fullscreen")) {
                    toggleFullscreenLyrics(false);
                    document.removeEventListener("keydown", onKey);
                }
            };
            document.addEventListener("keydown", onKey);
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 睡眠定時器：minutes 分鐘後暫停 / 播完當前曲暫停
    // ═══════════════════════════════════════════════════════════════════
    function startSleepTimer(mode) {
        cancelSleepTimer();
        state.sleepMode = mode;
        if (mode === "endOfTrack") {
            // 播完當前曲後暫停：在 onTrackEnded 檢查 state.sleepMode
            return;
        }
        // mode 是分鐘數字（字串 "5" / "15" / "30" / "60"）
        const minutes = parseInt(mode, 10);
        if (!minutes || minutes <= 0) return;
        state.sleepEndTime = new Date(Date.now() + minutes * 60 * 1000);
        state.sleepTimerId = setTimeout(() => {
            pauseTrack();
            cancelSleepTimer();
        }, minutes * 60 * 1000);
    }

    function cancelSleepTimer() {
        if (state.sleepTimerId) {
            clearTimeout(state.sleepTimerId);
            state.sleepTimerId = null;
        }
        state.sleepEndTime = null;
        state.sleepMode = null;
    }

    // 睡眠定時器 UI：在 trackArtist 旁顯示倒計時
    function updateSleepTimerUI() {
        if (!state.sleepEndTime) return;
        const remaining = Math.max(0, state.sleepEndTime - Date.now());
        const mins = Math.floor(remaining / 60000);
        const secs = Math.floor((remaining % 60000) / 1000);
        if (elements.trackArtist) {
            const baseText = state.currentIndex >= 0
                ? (state.playlist[state.currentIndex]?.artist || "") + " · " + (state.playlist[state.currentIndex]?.album || "")
                : "-";
            elements.trackArtist.textContent = `💤 睡眠：${mins}:${String(secs).padStart(2, "0")}  ·  ${baseText}`;
        }
    }
    let _sleepUiInterval = null;
    function startSleepUiTicker() {
        if (_sleepUiInterval) return;
        _sleepUiInterval = setInterval(updateSleepTimerUI, 1000);
    }
    function stopSleepUiTicker() {
        if (_sleepUiInterval) {
            clearInterval(_sleepUiInterval);
            _sleepUiInterval = null;
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 迷你播放器：切到其他 tab 時，舞台縮小到右下角浮動
    // ═══════════════════════════════════════════════════════════════════
    function enterMiniMode() {
        if (state.isMini) return;
        state.isMini = true;
        document.body.classList.add("mini-mode");
    }
    function exitMiniMode() {
        if (!state.isMini) return;
        state.isMini = false;
        document.body.classList.remove("mini-mode");
    }
    function setupMiniPlayer() {
        const mp = document.getElementById("mini-player");
        if (!mp) return;
        const handle = document.getElementById("mini-player-handle");
        const closeBtn = document.getElementById("mini-player-close");
        const playBtn = document.getElementById("mini-player-play");
        const titleEl = document.getElementById("mini-player-title");
        const artistEl = document.getElementById("mini-player-artist");
        const toggleBtn = document.getElementById("mini-player-toggle");
        if (toggleBtn) toggleBtn.addEventListener("click", () => { if (state.isMini) exitMiniMode(); else enterMiniMode(); });
        if (closeBtn) closeBtn.addEventListener("click", () => exitMiniMode());
        if (playBtn) playBtn.addEventListener("click", () => togglePlay());
        function updateMiniInfo() {
            if (!titleEl || !artistEl) return;
            const t = state.playlist[state.currentIndex];
            if (t) { titleEl.textContent = t.title; artistEl.textContent = (t.artist || "") + " �P " + (t.album || ""); }
            else { titleEl.textContent = "�X"; artistEl.textContent = "�X"; }
        }
        updateMiniInfo();
        setupMiniPlayer.updateInfo = updateMiniInfo;
        if (handle) {
            let dragging = false, offsetX = 0, offsetY = 0;
            function getPointerXY(e) {
                if (e.touches && e.touches[0]) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
                return { x: e.clientX, y: e.clientY };
            }
            function onStart(e) {
                e.preventDefault();
                dragging = true;
                const p = getPointerXY(e);
                const r = mp.getBoundingClientRect();
                offsetX = p.x - r.left; offsetY = p.y - r.top;
                mp.classList.add("dragging");
            }
            function onMove(e) {
                if (!dragging) return;
                e.preventDefault();
                const p = getPointerXY(e);
                const x = p.x - offsetX, y = p.y - offsetY;
                const maxX = window.innerWidth - mp.offsetWidth;
                const maxY = window.innerHeight - mp.offsetHeight;
                mp.style.left = Math.max(0, Math.min(x, maxX)) + "px";
                mp.style.top = Math.max(0, Math.min(y, maxY)) + "px";
                mp.style.right = "auto"; mp.style.bottom = "auto";
            }
            function onEnd() { if (dragging) { dragging = false; mp.classList.remove("dragging"); } }
            handle.addEventListener("mousedown", onStart);
            document.addEventListener("mousemove", onMove);
            document.addEventListener("mouseup", onEnd);
            handle.addEventListener("touchstart", onStart, { passive: false });
            document.addEventListener("touchmove", onMove, { passive: false });
            document.addEventListener("touchend", onEnd);
        }
    }



    // ═══════════════════════════════════════════════════════════════════
    // 播放清單抽屜
    // ═══════════════════════════════════════════════════════════════════
    function openPlaylistDrawer() {
        state.drawerOpen = true;
        hydrateLazyCovers();
        elements.drawer.classList.add("open");
        elements.drawer.setAttribute("aria-hidden", "false");
        document.body.style.overflow = "hidden";
    }

    function closePlaylistDrawer() {
        state.drawerOpen = false;
        elements.drawer.classList.remove("open");
        // a11y: focus 在 drawer 內先 blur，避免 aria-hidden 隱藏 focused element
        const af = document.activeElement;
        if (af && elements.drawer && elements.drawer.contains(af) && typeof af.blur === "function") {
            af.blur();
        }
        elements.drawer.setAttribute("aria-hidden", "true");
        document.body.style.overflow = "";
    }

    // ═══════════════════════════════════════════════════════════════════
    // 音量控制
    // ═══════════════════════════════════════════════════════════════════
    function toggleMute() {
        state.isMuted = !state.isMuted;
        elements.audioPlayer.muted = state.isMuted;
        elements.volumeBtn.textContent = state.isMuted ? "🔇" : "🔊";

        if (state.isMuted) {
            elements.volumeValue.textContent = "0%";
        } else {
            elements.volumeValue.textContent = state.volume + "%";
        }
    }

    function setVolume() {
        if (!elements.volumeSlider) return; // 新 layout 把 slider 搬到右側混音台了
        state.volume = parseInt(elements.volumeSlider.value);
        elements.audioPlayer.volume = state.volume / 100;
        if (elements.volumeValue) elements.volumeValue.textContent = state.volume + "%";

        if (state.volume === 0) {
            elements.volumeBtn.textContent = "🔇";
        } else if (state.volume < 50) {
            elements.volumeBtn.textContent = "🔉";
        } else {
            elements.volumeBtn.textContent = "🔊";
        }

        saveToStorage();
    }

    // ═══════════════════════════════════════════════════════════════════
    // 播放清單
    // ═══════════════════════════════════════════════════════════════════
    function renderPlaylist(filter = "") {
        elements.playlist.innerHTML = "";

        let filteredPlaylist = state.playlist;
        if (filter) {
            const searchTerm = filter.toLowerCase();
            filteredPlaylist = state.playlist.filter(track =>
                track.title.toLowerCase().includes(searchTerm) ||
                track.artist.toLowerCase().includes(searchTerm) ||
                track.album.toLowerCase().includes(searchTerm) ||
                (Array.isArray(track.versions) && track.versions.some(v => (v.title || "").toLowerCase().includes(searchTerm)))
            );
        }

        filteredPlaylist.forEach((track, index) => {
            const originalIndex = state.playlist.indexOf(track);
            const item = createPlaylistItem(track, originalIndex);
            elements.playlist.appendChild(item);
        });

        updatePlaylistStats();
        // 抽屜已開著時重渲染（搜尋/切分頁）要立刻補封面 src，否則會看到空白圖
        if (state.drawerOpen) hydrateLazyCovers();
    }

    function createPlaylistItem(track, index) {
        const item = document.createElement("div");
        item.className = "playlist-item";
        if (index === state.currentIndex) {
            item.classList.add("playing");
        }
        item.dataset.index = index;

        const coverHtml = renderCoverHtml(track.cover, true);

        // 群組曲目在清單列直接給版本 chip：點 chip 就播那個版本，不必先播再切
        const versionsHtml = (Array.isArray(track.versions) && track.versions.length > 1)
            ? `<div class="playlist-item-versions">${track.versions.map((v, vi) =>
                `<button type="button" class="version-chip ${vi === track.activeVersion ? "active" : ""}" data-version="${vi}">${escapeHtml(v.version || ("版本 " + (vi + 1)))}</button>`
            ).join("")}</div>`
            : "";

        item.innerHTML = `
            <div class="playlist-item-cover">${coverHtml}</div>
            <div class="playlist-item-info">
                <div class="playlist-item-title">${escapeHtml(track.title)}</div>
                <div class="playlist-item-artist">${escapeHtml(track.artist || "")}</div>
                ${versionsHtml}
            </div>
            <div class="playlist-item-duration">${formatTime(track.duration)}</div>
            <div class="playlist-item-actions">
                <button class="playlist-item-action favorite ${track.favorite ? 'active' : ''}" title="收藏">❤️</button>
                <button class="playlist-item-action delete" title="刪除">🗑️</button>
            </div>
        `;

        // 點擊播放
        item.addEventListener("click", e => {
            if (!e.target.closest(".playlist-item-action")) {
                playTrack(index);
            }
        });

        // 版本 chip：目前曲目就地切換，其他曲目先套用版本再播
        item.querySelectorAll(".version-chip").forEach(chip => {
            chip.addEventListener("click", e => {
                e.stopPropagation();
                const vi = parseInt(chip.dataset.version, 10);
                if (index === state.currentIndex) {
                    switchTrackVersion(vi);
                } else {
                    applyTrackVersion(track, vi);
                    playTrack(index);
                    syncPlaylistVersionChips(track);
                }
            });
        });

        // 收藏按鈕
        const favoriteBtn = item.querySelector(".favorite");
        favoriteBtn.addEventListener("click", e => {
            e.stopPropagation();
            toggleFavorite(track.id);
        });

        // 刪除按鈕
        const deleteBtn = item.querySelector(".delete");
        deleteBtn.addEventListener("click", e => {
            e.stopPropagation();
            deleteTrack(track.id);
        });

        return item;
    }

    function toggleFavorite(trackId) {
        const track = state.playlist.find(t => t.id === trackId);
        if (track) {
            track.favorite = !track.favorite;
            renderPlaylist(elements.searchInput.value);
            saveToStorage();
        }
    }

    function deleteTrack(trackId) {
        const index = state.playlist.findIndex(t => t.id === trackId);
        if (index !== -1) {
            const removed = state.playlist[index];
            // 若是本機上傳的音檔，也從 IndexedDB 移除
            if (removed && removed.local) {
                idbDelete(removed.id).catch(() => {});
                if (removed.url && removed.url.startsWith("blob:")) {
                    try { URL.revokeObjectURL(removed.url); } catch (_) {}
                }
            }
            state.playlist.splice(index, 1);
            if (state.currentIndex === index) {
                pauseTrack();
                state.currentIndex = -1;
                updateNowPlaying(null);
            } else if (state.currentIndex > index) {
                state.currentIndex--;
            }
            renderPlaylist(elements.searchInput.value);
            saveToStorage();
        }
    }

    function filterPlaylist() {
        renderPlaylist(elements.searchInput.value);
    }

    function updatePlaylistUI() {
        const items = elements.playlist.querySelectorAll(".playlist-item");
        items.forEach((item, index) => {
            item.classList.toggle("playing", index === state.currentIndex);
        });
    }

    function updatePlaylistStats() {
        const totalSongs = state.playlist.length;
        const totalSeconds = state.playlist.reduce((sum, track) => sum + track.duration, 0);

        elements.totalSongs.textContent = totalSongs;
        if (elements.totalSongsDrawer) elements.totalSongsDrawer.textContent = totalSongs;
        elements.totalDuration.textContent = formatTime(totalSeconds);
    }

    // ═══════════════════════════════════════════════════════════════════
    // 當前播放資訊
    // ═══════════════════════════════════════════════════════════════════
    function updateNowPlaying(track) {
        if (!track) {
            syncVersionSwitcher(null);
            elements.trackTitle.textContent = "選擇一首音樂開始";
            elements.trackArtist.textContent = "-";
            elements.lyrics.innerHTML = '<p class="lyric-line">歌詞將在播放時顯示</p>';
            return;
        }

        // 群組曲目：播放列顯示目前版本的完整標題（例「不服輸 (優化版)」）。
        // 切換版本時標題文字會變，music-mv.js 靠標題變化偵測換曲並重綁 MV；
        // 清單列顯示的仍是 entry.title（groupTitle，不帶版本後綴）
        elements.trackTitle.textContent = (Array.isArray(track.versions) && track.versions[track.activeVersion])
            ? track.versions[track.activeVersion].title
            : track.title;
        elements.trackArtist.textContent = (track.artist || "") + " · " + (track.album || "");
        // 供 music-mv.js 判斷該曲有沒有綁定 MV（tracks.json 的 mvVideoId 欄位）
        window.__currentTrackMvVideoId = track.mvVideoId || null;
        // Google Drive 自架 MV（主綁）；有 mvDriveId 時 music-mv.js 優先用 Drive 播放
        window.__currentTrackMvDriveId = track.mvDriveId || null;
        syncVersionSwitcher(track);
        elements.timeTotal.textContent = formatTime(track.duration);
        elements.progressFill.style.width = "0%";
        elements.progressHandle.style.left = "0%";
        elements.timeCurrent.textContent = "0:00";

        // 渲染歌詞（支援 LRC timed array > plain lyrics array > lyricsUrl 抓 > placeholder fallback）
        if (track.lyricsTimed && track.lyricsTimed.length > 0) {
            renderLyricsTimed(track.lyricsTimed);
        } else if (track.lyrics && track.lyrics.length > 0) {
            renderLyricsPlain(track.lyrics);
        } else if (track.lyricsUrl) {
            loadLyricsFromUrl(track.lyricsUrl);
        } else {
            // 沒歌詞的 track：生成 placeholder 歌詞（用 track 標題 + artist + album）
            // 這樣 sync 還是有東西可以 highlight
            const placeholder = buildPlaceholderLyrics(track);
            track.lyrics = placeholder;
            renderLyricsPlain(placeholder);
        }
    }

    // 從 track metadata 生成 placeholder 歌詞（用於沒 LRC 的歌）
    // 8 行 pseudo 歌詞，平均分佈在整首歌長度上
    function buildPlaceholderLyrics(track) {
        const title = track.title || "未命名";
        const artist = track.artist || "";
        const album = track.album || "";
        return [
            "♪ 音樂輕輕響起 ♪",
            title,
            artist ? `詞：${artist}` : "",
            album ? `專輯：${album}` : "",
            "♪ 旋律在心中流淌 ♪",
            "🎵 跟著節拍一起 🎵",
            "♪ 時光在此刻停留 ♪",
            "♫ 聆聽這段旋律 ♫"
        ].filter(Boolean);
    }

    // 渲染 plain lyrics（無時間戳）成 karaoke 字元 span
    function renderLyricsPlain(lines) {
        _cachedLyricLines = null; // 清空快取，下個 rAF tick 會重新 querySelectorAll
        elements.lyrics.classList.toggle("karaoke", state.karaoke);
        elements.lyrics.innerHTML = lines
            .map(line => {
                const chars = Array.from(line || "");
                const spans = chars
                    .map(ch => `<span class="kar-ch">${escapeHtml(ch)}</span>`)
                    .join("");
                return `<p class="lyric-line song-line">${spans || '<span class="kar-ch">&nbsp;</span>'}</p>`;
            })
            .join("");
    }

    // 渲染 timed lyrics：[{ time: 12.34, text: '...' }, ...]
    // 卡拉OK模式：每一行拆成「字元 span」，用 --kar-fill 逐字元漸亮
    function renderLyricsTimed(timed) {
        _cachedLyricLines = null; // 清空快取，下個 rAF tick 會重新 querySelectorAll
        elements.lyrics.classList.toggle("karaoke", state.karaoke);
        elements.lyrics.innerHTML = timed
            .map((l, i) => {
                const chars = Array.from(l.text || "");
                const spans = chars
                    .map(ch => `<span class="kar-ch">${escapeHtml(ch)}</span>`)
                    .join("");
                return `<p class="lyric-line song-line" data-time="${l.time.toFixed(2)}" data-idx="${i}" data-next="${i + 1 < timed.length ? (timed[i + 1].time - l.time).toFixed(2) : '3.00'}">${spans}</p>`;
            })
            .join("");
    }

    // 渲染封面 HTML（URL 用 <img>，emoji 純字串）
    // defer=true 時只放 data-lazy-src 不設 src：瀏覽器不會抓圖，
    // 等 hydrateLazyCovers() 補 src 才載入（給抽屜裡的清單封面用）。
    function renderCoverHtml(cover, defer = false) {
        if (!cover) return "🎵";
        if (typeof cover === "string" && /^(\/|https?:|data:)/i.test(cover)) {
            const esc = escapeHtml(cover);
            if (defer) {
                return `<img data-lazy-src="${esc}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='🎵'" />`;
            }
            return `<img src="${esc}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='🎵'" />`;
        }
        return escapeHtml(cover);
    }

    // 播放清單在抽屜裡（預設關閉）：封面先不抓圖，抽屜打開才補 src，
    // 避免首屏把全部有封面的曲目圖片一次載完。
    function hydrateLazyCovers() {
        if (!elements.playlist) return;
        elements.playlist.querySelectorAll("img[data-lazy-src]").forEach(img => {
            img.src = img.dataset.lazySrc;
            img.removeAttribute("data-lazy-src");
        });
    }

    function escapeHtml(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    async function loadLyricsFromUrl(url) {
        // 已被預載 → 直接 render
        const t = state.playlist[state.currentIndex];
        if (t && t.lyricsTimed && t.lyricsTimed.length > 0) {
            renderLyricsTimed(t.lyricsTimed);
            return;
        }
        if (t && t.lyrics && t.lyrics.length > 0) {
            renderLyricsPlain(t.lyrics);
            return;
        }
        elements.lyrics.innerHTML = '<p class="lyric-line">歌詞載入中…</p>';
        try {
            const r = await fetch(url, { cache: "force-cache" });
            if (!r.ok) throw new Error("HTTP " + r.status);
            const text = await readResponseAsUtf8(r);
            const track = state.playlist[state.currentIndex];
            if (track) {
                track.lyricsUrl = url;
                if (isLrcFormat(text)) {
                    const timed = parseLrc(text);
                    track.lyricsTimed = timed;
                    track.lyrics = null;
                    renderLyricsTimed(timed);
                } else {
                    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                    if (lines.length === 0) {
                        // 純文字歌詞是空 → fallback 到 placeholder
                        const placeholder = buildPlaceholderLyrics(track);
                        track.lyrics = placeholder;
                        track.lyricsTimed = null;
                        renderLyricsPlain(placeholder);
                    } else {
                        track.lyrics = lines;
                        track.lyricsTimed = null;
                        renderLyricsPlain(lines);
                    }
                }
            }
        } catch (err) {
            // LRC 載入失敗（404 / 網路錯誤）→ fallback 到 placeholder
            console.warn("[music] lyrics load failed:", err);
            const t = state.playlist[state.currentIndex];
            if (t) {
                const placeholder = buildPlaceholderLyrics(t);
                t.lyrics = placeholder;
                t.lyricsTimed = null;
                t.lyricsUrl = null; // 不要重試壞掉的 URL
                renderLyricsPlain(placeholder);
            } else {
                elements.lyrics.innerHTML = '<p class="lyric-line">歌詞載入失敗</p>';
            }
        }
    }

    // LRC 格式：[mm:ss.xx] 歌詞
    function isLrcFormat(text) {
        return /^\s*\[\d{1,2}:\d{1,2}(?:\.\d{1,3})?\]/m.test(text);
    }

    // 解析 LRC 為 [{time, text}]，處理多時間標籤同一行
    function parseLrc(text) {
        const lines = text.split(/\r?\n/);
        const out = [];
        const tagRe = /\[(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;
        const metaRe = /^\[(ti|ar|al|length|by|offset|re|ve):/i;
        for (const raw of lines) {
            const line = raw.trim();
            if (!line) continue;
            if (metaRe.test(line)) continue; // 跳過 [ti:..] [ar:..] 等 metadata
            // 找所有時間標籤
            const times = [];
            let m;
            tagRe.lastIndex = 0;
            while ((m = tagRe.exec(line)) !== null) {
                const min = parseInt(m[1], 10);
                const sec = parseInt(m[2], 10);
                const ms = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
                times.push(min * 60 + sec + ms / 1000);
            }
            if (times.length === 0) continue;
            // 去掉時間標籤，剩下的是歌詞
            const text = line.replace(tagRe, '').trim();
            for (const t of times) {
                out.push({ time: t, text });
            }
        }
        // 按時間排序
        out.sort((a, b) => a.time - b.time);
        return out;
    }

    // 找當前播放時間對應的歌詞行（用 lyricsTimed 二分搜尋）
    function findCurrentLyricLine(timed, currentTime) {
        if (!timed || timed.length === 0) return -1;
        let lo = 0, hi = timed.length - 1, idx = -1;
        // 找最大的 t <= currentTime
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (timed[mid].time <= currentTime) {
                idx = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return idx;
    }

    function updateLyrics(currentTime) {
        if (state.currentIndex < 0) return;

        const track = state.playlist[state.currentIndex];
        if (!track) return;

        let currentLineIndex = -1;

        if (track.lyricsTimed && track.lyricsTimed.length > 0) {
            // LRC 模式：二分配對時間
            currentLineIndex = findCurrentLyricLine(track.lyricsTimed, currentTime);
        } else if (track.lyrics && track.lyrics.length > 0) {
            // 純文字 fallback：均分時間
            const duration = track.duration / track.lyrics.length;
            currentLineIndex = Math.floor(currentTime / duration);
        } else {
            return;
        }

        // 切換 active/passed class（避免不必要的 DOM 操作）
        // 用 cachedLines 快取避免每幀都做 querySelectorAll
        let lines = _cachedLyricLines;
        if (!lines) {
            lines = elements.lyrics.querySelectorAll(".lyric-line");
            _cachedLyricLines = lines;
        }
        if (lines.length === 0) return;

        // 計算當前行在整行時間窗內的完成度（k 値 0..1）→ 卡拉OK漸亮
        let lineFill = 0;
        if (currentLineIndex >= 0) {
            if (track.lyricsTimed && track.lyricsTimed.length) {
                const start = track.lyricsTimed[currentLineIndex].time;
                const end = (currentLineIndex + 1 < track.lyricsTimed.length)
                    ? track.lyricsTimed[currentLineIndex + 1].time
                    : (start + 3);
                lineFill = Math.max(0, Math.min(1, (currentTime - start) / Math.max(0.05, end - start)));
            } else if (track.lyrics && track.lyrics.length) {
                const seg = track.duration / track.lyrics.length;
                const s = currentLineIndex * seg;
                lineFill = Math.max(0, Math.min(1, (currentTime - s) / Math.max(0.05, seg)));
            }
        }

        const prev = state.currentLyricIndex ?? -1;
        const lineChanged = prev !== currentLineIndex;

        // KTV 緊湊模式：只顯示當前 active + 下一行，其他行隱藏';
        if (state.karaokeStyle === 'compact') {
            for (let i = 0; i < lines.length; i++) {
                const isActive = i === currentLineIndex;
                const isNext = i === currentLineIndex + 1;
                lines[i].style.display = (isActive || isNext) ? '' : 'none';
            }
        } else {
            for (let i = 0; i < lines.length; i++) {
                lines[i].style.display = '';
            }
        }

        if (lineChanged) {
            // 移除所有舊狀態
            for (let i = 0; i < lines.length; i++) {
                const c = lines[i].classList;
                if (c.contains("active") || c.contains("passed")) {
                    c.remove("active", "passed");
                }
            }
            // 標記已過的 + 當前的
            if (currentLineIndex >= 0) {
                for (let i = 0; i < currentLineIndex; i++) {
                    lines[i].classList.add("passed");
                }
                lines[currentLineIndex].classList.add("active");
                // 平滑滾動到當前行（置中）
                try {
                    lines[currentLineIndex].scrollIntoView({ behavior: "smooth", block: "center" });
                } catch (_) { /* scrollIntoView not supported */ }
            }
            // 行切換時，把非當前行所有字元的 .lit 清除，避免殘留高亮
            for (let i = 0; i < lines.length; i++) {
                if (i !== currentLineIndex) {
                    lines[i].querySelectorAll(".lit").forEach(el => el.classList.remove("lit"));
                }
            }
            state.currentLyricIndex = currentLineIndex;
        }

        // 卡拉OK：即使行沒變，把當前行細分成字元，依 lineFill 上色
        if (state.karaoke && currentLineIndex >= 0 && lines[currentLineIndex]) {
            const activeLine = lines[currentLineIndex];
            const chars = activeLine.querySelectorAll(".kar-ch");
            if (chars.length) {
                const threshold = lineFill * chars.length;
                const prevLit = activeLine.dataset.litCount || "0";
                const litCount = Math.floor(threshold);
                if (prevLit !== String(litCount)) {
                    for (let i = 0; i < chars.length; i++) {
                        chars[i].classList.toggle("lit", i < litCount);
                    }
                    activeLine.dataset.litCount = String(litCount);
                }
            }
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 音效視覺化（已移除）
    // ═══════════════════════════════════════════════════════════════════
    // 新增音樂 Modal
    // ═══════════════════════════════════════════════════════════════════
    function openAddMusicModal() {
        elements.addMusicModal.classList.add("active");
        clearModalInputs();
    }

    function closeAddMusicModal() {
        elements.addMusicModal.classList.remove("active");
    }

    function clearModalInputs() {
        document.getElementById("new-title").value = "";
        document.getElementById("new-artist").value = "";
        document.getElementById("new-album").value = "";
        document.getElementById("new-url").value = "";
        document.getElementById("new-cover").value = "";
        document.getElementById("new-duration").value = "180";
        document.getElementById("new-lyrics").value = "";
    }

    function addMusic() {
        const title = document.getElementById("new-title").value.trim();
        const artist = document.getElementById("new-artist").value.trim();
        const album = document.getElementById("new-album").value.trim() || "未知專輯";
        const url = document.getElementById("new-url").value.trim();
        const cover = document.getElementById("new-cover").value.trim() || "🎵";
        const duration = parseInt(document.getElementById("new-duration").value) || 180;
        const lyricsText = document.getElementById("new-lyrics").value.trim();

        /************* Local content check *************/
        if (!title || !artist) {
            alert("請填寫歌曲標題和藝術家");
            return;
        }

        const newTrack = {
            id: Date.now(),
            title,
            artist,
            album,
            duration,
            url,
            cover,
            lyrics: lyricsText ? lyricsText.split("\n") : [],
            favorite: false
        };

        // 若歌詞欄是 LRC 格式，改用 timed 模式
        if (lyricsText && isLrcFormat(lyricsText)) {
            newTrack.lyricsTimed = parseLrc(lyricsText);
            newTrack.lyrics = null;
        }

        state.playlist.push(newTrack);
        renderPlaylist(elements.searchInput.value);
        saveToStorage();
        closeAddMusicModal();
    }

    // ═══════════════════════════════════════════════════════════════════
    // 播放統計
    // ═══════════════════════════════════════════════════════════════════
    function updatePlayStats(track) {
        state.stats.todayPlays++;
        state.stats.playCounts[track.id] = (state.stats.playCounts[track.id] || 0) + 1;

        // 找出最常播放
        let maxPlays = 0;
        let mostPlayedTrack = null;
        for (const [trackId, plays] of Object.entries(state.stats.playCounts)) {
            if (plays > maxPlays) {
                maxPlays = plays;
                mostPlayedTrack = state.playlist.find(t => t.id === parseInt(trackId));
            }
        }
        state.stats.mostPlayed = mostPlayedTrack;

        updateStats();
        saveStatsToStorage();
    }

    function updateStats() {
        const statPlayed = document.getElementById("stat-played");
        const statPlays = document.getElementById("stat-plays");
        const statMostPlayed = document.getElementById("stat-most-played");

        if (statPlayed) {
            statPlayed.textContent = formatTime(state.stats.totalPlayedTime);
        }
        if (statPlays) {
            statPlays.textContent = state.stats.todayPlays;
        }
        if (statMostPlayed && state.stats.mostPlayed) {
            statMostPlayed.textContent = state.stats.mostPlayed.title;
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 按鈕狀態
    // ═══════════════════════════════════════════════════════════════════
    function updatePlayButton() {
        elements.playBtn.textContent = state.isPlaying ? "⏸️" : "▶️";
        elements.playBtn.classList.toggle("playing", state.isPlaying);
    }

    // ═══════════════════════════════════════════════════════════════════
    // 鍵盤快捷鍵
    // ═══════════════════════════════════════════════════════════════════
    function handleKeyboard(e) {
        // 忽略輸入框中的按鍵
        if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
        // 修飾鍵（Ctrl/Meta/Alt）按下時不觸發快捷鍵（避免瀏覽器快捷鍵衝突）
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        switch (e.code) {
            case "Space":
                e.preventDefault();
                togglePlay();
                break;
            case "ArrowLeft":
            case "KeyJ":
                e.preventDefault();
                prevTrack();
                break;
            case "ArrowRight":
            case "KeyL":
                e.preventDefault();
                nextTrack();
                break;
            case "ArrowUp":
                e.preventDefault();
                state.volume = Math.min(100, state.volume + 5);
                elements.volumeSlider.value = state.volume;
                setVolume();
                break;
            case "ArrowDown":
                e.preventDefault();
                state.volume = Math.max(0, state.volume - 5);
                elements.volumeSlider.value = state.volume;
                setVolume();
                break;
            case "KeyM":
                e.preventDefault();
                toggleMute();
                break;
            case "KeyR":
                e.preventDefault();
                toggleRepeat();
                break;
            case "KeyF":
                e.preventDefault();
                toggleFullscreenLyrics();
                break;
            case "Digit0":
            case "Digit1":
            case "Digit2":
            case "Digit3":
            case "Digit4":
            case "Digit5":
            case "Digit6":
            case "Digit7":
            case "Digit8":
            case "Digit9": {
                e.preventDefault();
                const n = parseInt(e.code.replace("Digit", ""), 10);
                seekToPercent(n / 10);
                break;
            }
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 本地存儲
    // ═══════════════════════════════════════════════════════════════════
    function saveToStorage() {
        try {
            localStorage.setItem("musicPlayer", JSON.stringify({
                playlist: state.playlist,
                volume: state.volume,
                currentIndex: state.currentIndex
            }));
        } catch (e) {
            console.log("本地存儲保存失敗", e);
        }
    }

    function loadFromStorage() {
        try {
            const saved = localStorage.getItem("musicPlayer");
            if (saved) {
                const data = JSON.parse(saved);
                // 若 localStorage 沒 playlist 仍 fallback 到 SAMPLE_MUSIC
                state.playlist = (Array.isArray(data.playlist) && data.playlist.length > 0)
                    ? data.playlist
                    : SAMPLE_MUSIC.slice();
                state.volume = data.volume || 75;
                state.currentIndex = data.currentIndex ?? -1;
            }
            // 沒 localStorage 不預塞 SAMPLE_MUSIC，留給 loadTracksManifest() 填
        } catch (e) {
            // ignore
        }
    }

    function saveStatsToStorage() {
        try {
            localStorage.setItem("musicStats", JSON.stringify(state.stats));
        } catch (e) {
            console.log("統計保存失敗", e);
        }
    }

    function loadStatsFromStorage() {
        try {
            const saved = localStorage.getItem("musicStats");
            if (saved) {
                const savedStats = JSON.parse(saved);
                // 檢查是否是今天
                const today = new Date().toDateString();
                if (savedStats.lastDate !== today) {
                    state.stats = {
                        totalPlayedTime: savedStats.totalPlayedTime || 0,
                        todayPlays: 0,
                        mostPlayed: savedStats.mostPlayed || null,
                        playCounts: savedStats.playCounts || {}
                    };
                } else {
                    state.stats = savedStats;
                }
            }
        } catch (e) {
            console.log("統計載入失敗", e);
        }
    }

    // ═══════════════════════════════════════════════════════════════════
    // 工具函數
    // ═══════════════════════════════════════════════════════════════════
    function formatTime(seconds) {
        if (isNaN(seconds)) return "0:00";
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, "0")}`;
    }

    // ═══════════════════════════════════════════════════════════════════
    // 啟動
    // ═══════════════════════════════════════════════════════════════════
    document.addEventListener("DOMContentLoaded", init);
})();