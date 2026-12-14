// Cross-platform build wrapper for Vercel CLI (runs from D:\project/astro)
import { execSync } from 'node:child_process';
import { readdirSync, statSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const astroDir = path.resolve(here, 'astro');
const repoRoot = path.resolve(here);  // D:\project

// 1. 拉 LFS 物件（dist/ 與 public/ 下的 mp3/wav/flac/ogg/m4a/aac/lrc 都靠它）。
//    Vercel 用淺 clone，dist 已 commit 但 LFS 物件是 pointer；沒這步 dist/*.mp3 會是 132 bytes pointer，音樂就壞了。
//    但 Vercel build container 是 shallow snapshot 沒 .git/,`git lfs install` 會 fail — 跳過。
//    2026-11-02: 本步改為非致命。實測有部署的容器裡 .git 存在但
//    `git lfs install --local` 以 exit 128 失敗，舊寫法把錯誤往外丟，
//    整個部署因此失敗；LFS 只是音樂資產的 best-effort（Vercel 本就
//    直接部署 LFS 檔案），不值得賠上整個部署。失敗時只印警告就繼續。
if (existsSync(path.join(repoRoot, '.git'))) {
    try {
        console.log('[build] git lfs install --local...');
        execSync('git lfs install --local', { stdio: 'inherit' });
        console.log('[build] git lfs pull (music assets)...');
        execSync('git lfs pull', { stdio: 'inherit' });
        console.log('[build] LFS pull OK');
    } catch (err) {
        console.warn('[build] LFS pull FAILED — 繼續 build（非致命）。dist 中可能留下 LFS pointer（132 bytes），音樂/影片資產可能壞，但部署本身不受影響。');
    }
} else {
    console.log('[build] (skip LFS: no .git/ in build container — Vercel deploys LFS files directly)');
}

// 2. 跑 astro build
console.log('[build] cd to', astroDir, 'and running astro build...');
execSync('npx --no-install astro build', { cwd: astroDir, stdio: 'inherit' });

// 3. pagefind 索引
console.log('[build] running pagefind index...');
execSync('npx --no-install pagefind --site dist --output-path dist/pagefind', { cwd: astroDir, stdio: 'inherit' });

// 4. 排除清單 —— 原本必須跟 astro/scripts/prepare-deploy.ps1 的 EXCLUDE 維持一致；
//    但 prepare-deploy.ps1 已過時停用（見 AGENTS.md），自 2026-12-11 起 EXCLUDE 以本檔為準，
//    ps1 不再同步。Cloudflare 流程套用同一份清單（只跳過最後一條 Vercel 專用規則，見下）。
//
//    為什麼需要：git build 會把整個 astro/dist 原封不動上傳，而 dist 未過濾時約 207MB，
//    遠超過 Vercel Hobby 的 100MB 上限。平台不會報錯，只會靜默截斷成只收前段 ——
//    2026-10-23 實測就掉了 38 個 zh-tw Pagefind 檔，中文站內搜尋直接壞掉。
//    prebuilt 那條路由由 prepare-deploy.ps1 做同一件事，兩邊結果必須一樣，
//    否則 push 觸發的自動部署會把 prebuilt 的成果洗掉。
//
//    必須在 pagefind 之後跑：Pagefind 自己的輸出不在清單裡，但先刪再索引順序容易出問題。
const EXCLUDE = [
    // 只有舊版 ImmersiveBackground 用過的背景影片
    (rel) => /^bg[^/]*\.mp4$/.test(rel),
    // 備份檔
    (rel) => /\.(old|bak)$/.test(rel),
    // 已被取代的 3D 模型（頁面現在只用 models/mascot-3d.glb）
    (rel) => /^models\/(?:mascot-3d-full|mascot-3d-tiny|chibi-blender-v1|chibi-restyle-v1)\.glb$/.test(rel),
    // 2026-10-23: 原本這裡還排除了 img/mascot-*.png，理由寫「沒有任何頁面引用」——
    // 已經不成立。/3d-mascot/ 把它當 kawaii fallback 載入
    // (/img/mascot-front.png)，排除掉會讓兩條部署路徑都 404。
    // 四張加起來約 1.2MB，對 100MB 上限來說是雜訊，不值得為省它而壞頁面。
    (rel) => rel === 'images/chibi-hero-run.jpg',
    // 站台音檔走 jsDelivr CDN（tracks.json 的 url 欄位），本地 mp3/txt 副本不需要部署。
    // 歌詞改按需載入：播放器在曲目缺 lyricsTimed 時 fetch lyricsUrl 的 .lrc 並 parseLrc
    // 回填（優化 #9 第二步起 tracks.json 不再內嵌 lyricsTimed），故 .lrc 必須部署、不排除。
    (rel) => /^music\/[^/]*\.(?:mp3|txt)$/.test(rel),
    // 歌詞合輯 PDF（music/lyric-book.pdf，5.2MB）改走 jsDelivr（vercel.json redirect），
    // 本地副本不需要部署。2026-12-02：部署瘦身（101MB → 80MB 以下）。
    (rel) => rel === 'music/lyric-book.pdf',
    // 歌曲歌詞卡圖（music/cards/，53MB）改走 jsDelivr，頁面已改吃 CDN 連結 ——
    // 本地副本不需要部署。2026-11-26：排除後 dist 仍有 149.5MB，超過 Vercel Hobby
    // 100MB 上限，部署靜默掉檔（demo_notebook.ipynb ×3、pagefind zh-tw 13 檔）；
    // 移出 cards 後約 96.5MB。
    (rel) => rel.startsWith('music/cards/'),
    // 2026-12-02：靜態站已全數在 Cloudflare Pages（donttalk.pages.dev），
    // Vercel 只留 API 後端 —— 部署輸出不再包含任何靜態檔（只剩 api/ functions）。
    // 此規則只影響 Vercel。⚠️ 本條必須維持在清單最後一條：Cloudflare 分支用
    // EXCLUDE.slice(0, -1) 套用其餘全部規則、只跳過這一條。
    (rel) => true,
];

if (process.env.GITHUB_WORKFLOW === 'Deploy to Cloudflare Pages' || process.env.DEPLOY_TARGET === 'cloudflare') {
    const dist = path.join(astroDir, 'dist');
    // 2026-12-11（審查 #9 部署瘦身）：Cloudflare 部署也套用與 Vercel 相同的排除清單，
    // 只跳過最後一條 Vercel 專用規則（(rel) => true —— Vercel 只留 API、不出靜態檔）。
    // 清單內的檔案皆已改走 jsDelivr CDN 或無任何頁面引用（bg 影片、music 本地副本、
    // cards、lyric-book.pdf、舊模型）；源檔一律保留在 repo，只是不進 Pages 部署。
    // lyric-book.pdf 在 Pages 改由 astro/public/_redirects 轉址 jsDelivr（比照 vercel.json）。
    const CF_EXCLUDE = EXCLUDE.slice(0, -1);
    let removed = 0;
    let freed = 0;
    let count = 0;
    let bytes = 0;
    const oversized = [];
    const scan = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) { scan(full); continue; }
            const rel = path.relative(dist, full).split(path.sep).join('/');
            const size = statSync(full).size;
            if (CF_EXCLUDE.some((test) => test(rel))) {
                freed += size;
                unlinkSync(full);
                removed++;
            } else {
                count++;
                bytes += size;
                if (size > 25 * 1048576) oversized.push(rel);
            }
        }
    };
    scan(dist);
    console.log('[build] Cloudflare Pages: exclude list removed %d file(s), freed %.1f MB', removed, freed / 1048576);
    console.log('[build] Cloudflare Pages: %d files, %.1f MB after exclusions', count, bytes / 1048576);
    if (count > 20000 || oversized.length) throw new Error('Cloudflare Pages limits exceeded: ' + oversized.join(', '));
    process.exit(0);
}
console.log('[build] applying exclude list to dist...');
{
    const distDir = path.join(astroDir, 'dist');
    let removed = 0;
    let freed = 0;
    let remaining = 0;
    let bytes = 0;

    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else {
                const rel = path.relative(distDir, full).split(path.sep).join('/');
                if (EXCLUDE.some((test) => test(rel))) {
                    freed += statSync(full).size;
                    unlinkSync(full);
                    removed += 1;
                } else {
                    remaining += 1;
                    bytes += statSync(full).size;
                }
            }
        }
    };

    walk(distDir);
    console.log('[build] exclude list: removed %d file(s), freed %.1f MB', removed, freed / 1048576);
    console.log('[build] dist after exclude: %d file(s), %.1f MB (Vercel Hobby limit 100MB)',
        remaining, bytes / 1048576);
    if (bytes > 100 * 1048576) {
        console.warn('[build] WARNING: dist still exceeds the upload limit — tail files will be dropped');
    }
}

console.log('[build] done');
