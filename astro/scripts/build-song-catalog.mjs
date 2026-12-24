// 《不說猜歌王》題庫產生器：把 song-catalog-seeds.mjs 的策展歌單，
// 用 iTunes Search API（免金鑰）與 Deezer 公開 API（免金鑰）對應到
// 30 秒試聽網址，產出 astro/public/games/song-guess/catalog.json。
//
// 比對原則（寧缺勿濫）：歌名正規化後必須相等（或互為包含且長度接近），
// 歌手也要命中（中文名或英文名任一）。對不到就丟棄並列入失敗清單。
//
// 用法：node astro/scripts/build-song-catalog.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTISTS, AKA } from "./song-catalog-seeds.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../public/games/song-guess/catalog.json");
const CLIP_START = 7;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function norm(s) {
  return String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s　]+/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

// 去掉歌名常見後綴：（...）(...)【...】、- xxx 版、feat. xxx 等，再正規化。
export function titleCore(s) {
  let t = String(s || "");
  t = t.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, "");
  t = t.replace(/\s*[-–—]\s*(remaster|remastered|live|伴奏|demo).*$/i, "");
  t = t.replace(/\s*feat\.?.*$/i, "");
  return norm(t);
}

function artistHit(resultArtist, seed) {
  const ra = norm(resultArtist);
  if (!ra) return false;
  const cands = [norm(seed.artist), norm(seed.en)].filter(Boolean);
  return cands.some((c) => ra.includes(c) || c.includes(ra));
}

function titleScore(resultTitle, seedTitle) {
  const rt = titleCore(resultTitle);
  const st = titleCore(seedTitle);
  if (!rt || !st) return 0;
  if (rt === st) return 3;
  // 互為包含但長度差太多（例如加了長副標）只給低分，需再靠歌手命中把關。
  if ((rt.includes(st) || st.includes(rt)) && Math.abs(rt.length - st.length) <= 2) return 2;
  return 0;
}

// 連同 AKA（平台上架別名）一起評分，取最高。
function titleScoreSeed(resultTitle, seed) {
  let best = titleScore(resultTitle, seed.title);
  for (const aka of seed.aka || []) best = Math.max(best, titleScore(resultTitle, aka));
  return best;
}

async function fetchJson(url, timeoutMs = 12000) {
  // iTunes 會限流（429）：失敗/限流時退避重試兩次，避免整批假性失敗。
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "song-guess-catalog-builder/1.0" } });
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) return null;
    } catch {
      // 網路錯誤同樣重試。
    } finally {
      clearTimeout(t);
    }
    await sleep(900 * (attempt + 1));
  }
  return null;
}

const COUNTRIES = {
  "華": ["TW"], "台": ["TW"], "粵": ["HK", "TW"],
  "英": ["US", "TW"], "日": ["JP", "US"], "韓": ["KR", "US"],
};

async function matchItunes(seed) {
  for (const country of COUNTRIES[seed.lang] || ["TW"]) {
    // 英文名與中文名兩種 term 都試（華語歌用中文名在 TW 商店命中率更高）。
    for (const who of [seed.en, seed.artist]) {
      const term = encodeURIComponent(`${who} ${seed.title}`);
      const url = `https://itunes.apple.com/search?term=${term}&media=music&entity=song&limit=25&country=${country}`;
      const data = await fetchJson(url);
      const results = (data && data.results) || [];
      let best = null;
      for (const r of results) {
        if (!r.previewUrl || r.kind !== "song") continue;
        const ts = titleScoreSeed(r.trackName, seed);
        if (ts === 0) continue;
        if (!artistHit(r.artistName, seed)) continue;
        if (!best || ts > best.ts) best = { r, ts };
      }
      if (best) {
        const r = best.r;
        return {
          previewUrl: r.previewUrl,
          source: "itunes",
          year: r.releaseDate ? Number(String(r.releaseDate).slice(0, 4)) || null : null,
          matchedTitle: r.trackName,
          matchedArtist: r.artistName,
        };
      }
      await sleep(60);
    }
  }
  return null;
}

async function matchDeezer(seed) {
  for (const who of [seed.en, seed.artist]) {
    const hit = await matchDeezerOnce(seed, who);
    if (hit) return hit;
    await sleep(40);
  }
  return null;
}

async function matchDeezerOnce(seed, who) {
  const q = encodeURIComponent(`${who} ${seed.title}`);
  const data = await fetchJson(`https://api.deezer.com/search?q=${q}&limit=25`);
  const results = (data && data.data) || [];
  let best = null;
  for (const r of results) {
    if (!r.preview) continue;
    const ts = titleScoreSeed(r.title, seed) || titleScoreSeed(r.title_short, seed);
    if (ts === 0) continue;
    if (!artistHit(r.artist && r.artist.name, seed)) continue;
    if (!best || ts > best.ts) best = { r, ts };
  }
  if (!best) return null;
  const r = best.r;
  // Deezer 搜尋結果不帶年份，補查 track 詳情拿 release_date。
  let year = null;
  if (r.id) {
    const det = await fetchJson(`https://api.deezer.com/track/${r.id}`);
    if (det && det.release_date) year = Number(String(det.release_date).slice(0, 4)) || null;
  }
  return {
    previewUrl: r.preview,
    source: "deezer",
    year,
    matchedTitle: r.title,
    matchedArtist: r.artist && r.artist.name,
  };
}

async function main() {
  const seeds = [];
  for (const block of ARTISTS) {
    for (const [title, ...themes] of block.songs) {
      seeds.push({
        title,
        artist: block.artist,
        en: block.en,
        lang: block.lang,
        aka: AKA[`${block.artist}|${title}`] || [],
        themes: themes.length ? themes : ["流行金曲"],
      });
    }
  }
  console.log(`種子共 ${seeds.length} 首，開始對應…`);

  // 增量模式：已有 catalog 的命中直接保留，只補抓缺的（重跑只會變多不會變少）。
  const existing = new Map();
  try {
    const prev = JSON.parse((await import("node:fs")).readFileSync(OUT, "utf8"));
    for (const s of prev.songs || []) existing.set(`${norm(s.title)}|${norm(s.artist)}`, s);
  } catch { /* 第一次跑沒有舊檔 */ }

  const songs = [];
  const failed = [];
  const seen = new Set();
  let i = 0;
  const CONCURRENCY = 3;
  async function worker() {
    while (i < seeds.length) {
      const seed = seeds[i++];
      const key = `${norm(seed.title)}|${norm(seed.artist)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kept = existing.get(key);
      if (kept) {
        songs.push({ ...kept, themes: seed.themes, lang: seed.lang, aliases: seed.aka || [] });
        continue;
      }
      const hit = (await matchItunes(seed)) || (await matchDeezer(seed));
      if (!hit) {
        failed.push(`${seed.artist}《${seed.title}》`);
        continue;
      }
      songs.push({
        id: 0,
        title: seed.title,
        artist: seed.artist,
        lang: seed.lang,
        year: hit.year,
        themes: seed.themes,
        aliases: seed.aka || [],
        previewUrl: hit.previewUrl,
        source: hit.source,
        clipStart: CLIP_START,
      });
      await sleep(80);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  songs.forEach((s, idx) => { s.id = idx + 1; });

  songs.sort((a, b) => a.id - b.id);
  const byLang = {};
  for (const s of songs) byLang[s.lang] = (byLang[s.lang] || 0) + 1;
  const out = {
    game: "song-guess",
    generatedAt: new Date().toISOString(),
    count: songs.length,
    songs,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n", "utf8");
  console.log(`完成：成功 ${songs.length} 首，各語言 ${JSON.stringify(byLang)}`);
  console.log(`失敗 ${failed.length} 首：`);
  for (const f of failed) console.log(`  - ${f}`);
  console.log(`已寫入 ${OUT}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
