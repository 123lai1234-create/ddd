// 鐵道／捷運／公車資料的 DB 先行快取層（2026-12-21 使用者下令的架構）。
//
// 儲存分工（2026-12-28 改）：快照本體改存 Cloudflare D1（binding RAIL_D1、
// 資料庫 donttalk-rail）——D1 不按流量計費，Neon 免費版每月 5GB 傳輸額度
// 已被快照進出燒爆過一次（2026-12 實測 8.78GB、整庫被鎖到 1/1 重置）。
// Neon 只留給帳號／看板／統計等瘦資料；本層在沒有 D1 binding 時才退回
// Neon（DATABASE_URL），兩者都沒有就走快取備援直打。
//
// 規則：前端只打本站端點、端點只讀 DB 裡的 rail_snapshots；TDX 上游
// 由「同步」寫進 DB，不再每次請求即時轉打。同步採 stale-while-revalidate：
//   - 快照新鮮（age <= ttl）→ 直接回 DB 資料。
//   - 快照過期 → 先回舊資料，同時用 ctx.waitUntil 在背景刷新寫回 DB。
//   - DB 完全沒這筆（冷啟動）→ 只能 inline 同步一次（第一位訪客等一下），
//     之後所有人都是讀 DB。
//   - 同步失敗（TDX 429 等）→ fail_count 累加、退避拉長（20s→40s→…→300s），
//     舊資料照供，不白屏、不給假數字。
//   - 同一 isolate／同一 key 的並發刷新會先互相合併（inflight map），
//     last_try_at 也先寫 DB 做跨 isolate 的基本節流。
//
// DB 存取照 stats-db.js 慣例（Neon HTTP /sql、參數化查詢）。DATABASE_URL
// 未設定或 DB 出錯時，getRailSnapshot 退回直接呼叫 loader（舊行為），
// 讓地圖永遠不因 DB 問題死掉；這是緊急降級路徑，正常路徑一律走 DB。
//
// 表 lazy 建立（ensureRailTables，同 stats-db 的 ensureAnalyticsTables
// 慣例）；同一份 SQL 也留在 migrations/006_create_rail_snapshots.sql。

import { neonQuery } from "./stats-db.js";

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS rail_snapshots (
     key         TEXT PRIMARY KEY,
     payload     JSONB,
     updated_at  TIMESTAMPTZ,
     last_try_at TIMESTAMPTZ,
     fail_count  INTEGER NOT NULL DEFAULT 0,
     last_error  TEXT
   )`,
];

const D1_CREATE = `CREATE TABLE IF NOT EXISTS rail_snapshots (
     key         TEXT PRIMARY KEY,
     payload     TEXT,
     updated_at  INTEGER,
     last_try_at INTEGER,
     fail_count  INTEGER NOT NULL DEFAULT 0,
     last_error  TEXT
   )`;

function useD1(env) {
  return Boolean(env && env.RAIL_D1);
}

let ensurePromise = null;
let ensurePromiseD1 = null;

export function ensureRailTables(env) {
  if (useD1(env)) {
    if (!ensurePromiseD1) {
      ensurePromiseD1 = (async () => {
        await env.RAIL_D1.prepare(D1_CREATE).run();
        return true;
      })().catch((e) => {
        ensurePromiseD1 = null;
        throw e;
      });
    }
    return ensurePromiseD1;
  }
  if (!env || !env.DATABASE_URL) return Promise.resolve(false);
  if (!ensurePromise) {
    ensurePromise = (async () => {
      for (const sql of CREATE_STATEMENTS) {
        await neonQuery(env, sql);
      }
      return true;
    })().catch((e) => {
      ensurePromise = null;
      throw e;
    });
  }
  return ensurePromise;
}

/* 診斷用：讀各快照的更新時間/失敗次數/最後錯誤（不含 payload 本體）。 */
export async function readRailSnapshotMeta(env, keys) {
  const out = {};
  for (const key of keys) {
    const row = await readRow(env, key).catch(() => null);
    out[key] = row
      ? {
          updatedMs: row.updatedMs,
          tryMs: row.tryMs,
          failCount: row.failCount,
          lastError: row.lastError,
          hasData: row.payload != null,
        }
      : null;
  }
  return out;
}

const inflight = new Map(); // key -> Promise（同 isolate 並發合併）

/* ── 快取備援（2026-12-28，Neon 免費傳輸額度爆掉後加的第二層保險）──
   DB 讀不到或上游同步失敗時，先供「上一份好資料」而不是整片空白：
   第一層是同 isolate 的記憶體（連 TTL 內重複請求都不必再打上游，直接
   砍掉 DB 故障時每請求都直打 TDX 的請求風暴），第二層是 Cache API
   （跨 isolate／PoP 共享）。抓到新資料就順手回填這兩層。 */
const memCache = new Map(); // key -> { data, updatedMs }
const CACHE_ORIGIN = "https://rail-snap-cache.internal";

function acceptAgeMs(ttlSec) {
  // 備援資料可接受的最大年齡：至少 10 分鐘，最多 24 小時（靜態路網類）。
  return Math.min(86400000, Math.max(600000, ttlSec * 10000));
}

async function cacheApiGet(key) {
  try {
    if (typeof caches === "undefined" || !caches.default) return null;
    const res = await caches.default.match(
      new Request(CACHE_ORIGIN + "/snap/" + encodeURIComponent(key)),
    );
    if (!res) return null;
    const body = await res.json();
    if (!body || body.data === undefined || typeof body.updatedMs !== "number")
      return null;
    return body;
  } catch {
    return null;
  }
}

async function cacheApiPut(key, data, updatedMs) {
  try {
    if (typeof caches === "undefined" || !caches.default) return;
    const res = new Response(JSON.stringify({ data, updatedMs }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=86400",
      },
    });
    await caches.default.put(
      new Request(CACHE_ORIGIN + "/snap/" + encodeURIComponent(key)),
      res,
    );
  } catch {
    /* 快取回填失敗不擋主流程 */
  }
}

function remember(key, data, updatedMs) {
  const prev = memCache.get(key);
  if (prev && prev.updatedMs === updatedMs) return;
  memCache.set(key, { data, updatedMs });
  cacheApiPut(key, data, updatedMs); // 不 await：回填失敗不影響本次回應
}

async function lastGood(key, ttlSec) {
  const now = Date.now();
  const limit = acceptAgeMs(ttlSec);
  const m = memCache.get(key);
  if (m && now - m.updatedMs <= limit)
    return { data: m.data, updatedMs: m.updatedMs, stale: true };
  const c = await cacheApiGet(key);
  if (c && now - c.updatedMs <= limit) {
    memCache.set(key, c);
    return { data: c.data, updatedMs: c.updatedMs, stale: true };
  }
  return null;
}

/* DB 不可用時的降級直打：TTL 內先用記憶體那份（不重打上游），
   loader 成功回填備援，失敗改供備援舊資料，都沒有才把錯誤往外拋。 */
async function degradedLoad(key, ttlSec, loader, optional) {
  const m = memCache.get(key);
  if (m && Date.now() - m.updatedMs <= ttlSec * 1000)
    return { data: m.data, updatedMs: m.updatedMs, stale: false };
  try {
    const data = await loader();
    const now = Date.now();
    remember(key, data, now);
    return { data, updatedMs: now, stale: false };
  } catch (e) {
    const g = await lastGood(key, ttlSec);
    if (g) return g;
    if (optional) return { data: null, updatedMs: null, stale: true };
    throw e;
  }
}

function retryGapMs(failCount) {
  if (!failCount || failCount <= 0) return 0;
  // 失敗退避：20s、40s、80s、160s、之後封頂 300s。
  return Math.min(300000, 20000 * Math.pow(2, Math.min(failCount - 1, 4)));
}

/* ── D1 存取 ──
   D1 單列上限 2MB：payload 序列化超過 CHUNK_CHARS 就切塊，頭列 payload 存
   {"__chunked":1,"parts":N} 標記，本體切片存在 key::part::00… 列，讀時拼回。 */
const CHUNK_CHARS = 1400000;

function partKey(key, i) {
  return key + "::part::" + String(i).padStart(2, "0");
}

async function d1ReadRow(env, key) {
  const db = env.RAIL_D1;
  const r = await db
    .prepare(
      `SELECT payload, updated_at, last_try_at, fail_count, last_error
         FROM rail_snapshots WHERE key = ?`,
    )
    .bind(key)
    .first();
  if (!r) return null;
  let payload = null;
  if (r.payload != null) {
    let parsed = null;
    try {
      parsed = JSON.parse(r.payload);
    } catch {
      parsed = null;
    }
    if (parsed && parsed.__chunked === 1 && Number.isInteger(parsed.parts)) {
      let joined = "";
      for (let i = 0; i < parsed.parts; i++) {
        const part = await db
          .prepare(`SELECT payload FROM rail_snapshots WHERE key = ?`)
          .bind(partKey(key, i))
          .first();
        if (!part || part.payload == null)
          throw new Error("rail snapshot chunk missing: " + key + " #" + i);
        joined += part.payload;
      }
      payload = JSON.parse(joined);
    } else {
      payload = parsed;
    }
  }
  return {
    payload,
    updatedMs: r.updated_at == null ? null : Number(r.updated_at),
    tryMs: r.last_try_at == null ? null : Number(r.last_try_at),
    failCount: Number(r.fail_count) || 0,
    lastError: r.last_error || null,
  };
}

async function d1WriteRow(env, key, patch) {
  const db = env.RAIL_D1;
  if (patch.payload !== undefined) {
    const str = JSON.stringify(patch.payload);
    const updatedAt = patch.updatedAt === undefined ? null : patch.updatedAt;
    const tryAt = patch.tryAt === undefined ? null : patch.tryAt;
    const stmts = [
      // 先清掉舊切片，避免改版後殘留孤兒列。
      db
        .prepare(
          `DELETE FROM rail_snapshots WHERE substr(key, 1, length(?1)) = ?1`,
        )
        .bind(key + "::part::"),
    ];
    if (str.length <= CHUNK_CHARS) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO rail_snapshots (key, payload, updated_at, last_try_at, fail_count, last_error)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
               payload = excluded.payload,
               updated_at = excluded.updated_at,
               last_try_at = excluded.last_try_at,
               fail_count = excluded.fail_count,
               last_error = excluded.last_error`,
          )
          .bind(
            key,
            str,
            updatedAt,
            tryAt,
            patch.failCount || 0,
            patch.lastError || null,
          ),
      );
    } else {
      const parts = Math.ceil(str.length / CHUNK_CHARS);
      stmts.push(
        db
          .prepare(
            `INSERT INTO rail_snapshots (key, payload, updated_at, last_try_at, fail_count, last_error)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
               payload = excluded.payload,
               updated_at = excluded.updated_at,
               last_try_at = excluded.last_try_at,
               fail_count = excluded.fail_count,
               last_error = excluded.last_error`,
          )
          .bind(
            key,
            JSON.stringify({ __chunked: 1, parts }),
            updatedAt,
            tryAt,
            patch.failCount || 0,
            patch.lastError || null,
          ),
      );
      for (let i = 0; i < parts; i++) {
        stmts.push(
          db
            .prepare(
              `INSERT OR REPLACE INTO rail_snapshots (key, payload, updated_at, last_try_at, fail_count, last_error)
               VALUES (?, ?, ?, ?, 0, NULL)`,
            )
            .bind(
              partKey(key, i),
              str.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS),
              updatedAt,
              tryAt,
            ),
        );
      }
    }
    await db.batch(stmts);
    return;
  }
  // 只更新嘗試時間／失敗計數：payload 與 updated_at 保留原值。
  await db
    .prepare(
      `INSERT INTO rail_snapshots (key, payload, updated_at, last_try_at, fail_count, last_error)
       VALUES (?, NULL, NULL, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         last_try_at = excluded.last_try_at,
         fail_count = excluded.fail_count,
         last_error = excluded.last_error`,
    )
    .bind(
      key,
      patch.tryAt === undefined ? null : patch.tryAt,
      patch.failCount || 0,
      patch.lastError || null,
    )
    .run();
}

async function readRow(env, key) {
  if (useD1(env)) return d1ReadRow(env, key);
  const rows = await neonQuery(
    env,
    `SELECT payload,
            EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_ms,
            EXTRACT(EPOCH FROM last_try_at) * 1000 AS try_ms,
            fail_count, last_error
       FROM rail_snapshots WHERE key = $1`,
    [key],
  );
  if (!rows || !rows.length) return null;
  const r = rows[0];
  return {
    payload: r.payload == null ? null : r.payload,
    updatedMs: r.updated_ms == null ? null : Number(r.updated_ms),
    tryMs: r.try_ms == null ? null : Number(r.try_ms),
    failCount: Number(r.fail_count) || 0,
    lastError: r.last_error || null,
  };
}

async function writeRow(env, key, patch) {
  if (useD1(env)) return d1WriteRow(env, key, patch);
  await neonQuery(
    env,
    `INSERT INTO rail_snapshots (key, payload, updated_at, last_try_at, fail_count, last_error)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6)
     ON CONFLICT (key) DO UPDATE SET
       payload     = COALESCE(EXCLUDED.payload, rail_snapshots.payload),
       updated_at  = COALESCE(EXCLUDED.updated_at, rail_snapshots.updated_at),
       last_try_at = EXCLUDED.last_try_at,
       fail_count  = EXCLUDED.fail_count,
       last_error  = EXCLUDED.last_error`,
    [
      key,
      patch.payload === undefined ? null : JSON.stringify(patch.payload),
      patch.updatedAt === undefined
        ? null
        : new Date(patch.updatedAt).toISOString(),
      patch.tryAt === undefined ? null : new Date(patch.tryAt).toISOString(),
      patch.failCount || 0,
      patch.lastError || null,
    ],
  );
}

/* 跑一次同步：成功寫 payload＋清 fail_count；失敗累加 fail_count 並記錯誤。
   回傳 { ok, data? , error? }，不丟例外（呼叫端決定要不要把錯誤往外拋）。 */
async function runSync(env, key, loader, prev) {
  const now = Date.now();
  try {
    const data = await loader();
    remember(key, data, now);
    await writeRow(env, key, {
      payload: data,
      updatedAt: now,
      tryAt: now,
      failCount: 0,
      lastError: null,
    });
    return { ok: true, data, updatedMs: now };
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 300);
    try {
      await writeRow(env, key, {
        tryAt: now,
        failCount: (prev ? prev.failCount : 0) + 1,
        lastError: msg,
      });
    } catch {
      /* DB 也寫不了就放棄記錄，本次同步照樣算失敗 */
    }
    return { ok: false, error: msg };
  }
}

/**
 * 讀一份 DB 先行快照。
 * @param env     Pages env（有 RAIL_D1 binding 走 D1，否則 DATABASE_URL 走 Neon）
 * @param ctx     Pages context（用 waitUntil 做背景刷新；可為 null）
 * @param key     快照鍵，如 'metro:board'
 * @param ttlSec  新鮮期（秒）
 * @param loader  () => Promise<payload>，真正打上游組 payload 的函式
 * @returns { data, updatedMs, stale }；冷啟動同步失敗且無舊資料時 throw。
 */
export async function getRailSnapshot(env, ctx, key, ttlSec, loader, opts) {
  const optional = Boolean(opts && opts.optional);
  if (!env || (!env.RAIL_D1 && !env.DATABASE_URL)) {
    // 降級：沒有任何 DB 就走快取備援版直打，不擋功能。
    return degradedLoad(key, ttlSec, loader, optional);
  }

  let row = null;
  try {
    await ensureRailTables(env);
    row = await readRow(env, key);
  } catch {
    // DB 讀不到 → 降級直打＋快取備援，別讓地圖死在 DB 上。
    return degradedLoad(key, ttlSec, loader, optional);
  }

  const now = Date.now();
  const ttlMs = ttlSec * 1000;
  const fresh =
    row &&
    row.payload != null &&
    row.updatedMs != null &&
    now - row.updatedMs <= ttlMs;
  if (fresh) {
    remember(key, row.payload, row.updatedMs);
    return { data: row.payload, updatedMs: row.updatedMs, stale: false };
  }

  // 過期或沒有：判斷要不要觸發同步（節流＋退避）。
  const gap = Math.max(10000, retryGapMs(row ? row.failCount : 0));
  const mayTry = !row || row.tryMs == null || now - row.tryMs >= gap;

  if (mayTry && !inflight.has(key)) {
    const p = (async () => {
      // 先佔位寫 last_try_at，跨 isolate 也能擋下大部分並發重打。
      try {
        await writeRow(env, key, {
          tryAt: now,
          failCount: row ? row.failCount : 0,
          lastError: row ? row.lastError : null,
        });
      } catch {
        /* 佔位失敗不擋同步 */
      }
      return runSync(env, key, loader, row);
    })();
    inflight.set(key, p);
    p.finally(() => {
      if (inflight.get(key) === p) inflight.delete(key);
    });

    if (row && row.payload != null) {
      // 有舊資料：背景刷新、手上這份先回（stale-while-revalidate）。
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
      return { data: row.payload, updatedMs: row.updatedMs, stale: true };
    }
    // 冷啟動沒資料：只能等這次同步。
    const r = await p;
    if (r.ok) return { data: r.data, updatedMs: r.updatedMs, stale: false };
    // 同步失敗先找快取備援（DB 故障期間靠它撐住畫面）。
    const g = await lastGood(key, ttlSec);
    if (g) return g;
    // optional 快照（如誤點表）同步失敗且沒舊資料：回 null 讓端點降級運作，
    // 不要拖死整支端點；fail_count 已在 DB 累加、退避照走，不會狂打上游。
    if (optional) return { data: null, updatedMs: null, stale: true };
    throw new Error(r.error || "rail sync failed");
  }

  if (row && row.payload != null) {
    remember(key, row.payload, row.updatedMs);
    return { data: row.payload, updatedMs: row.updatedMs, stale: true };
  }
  // 沒資料又還在退避中（通常是冷啟動連續失敗）：先找快取備援，
  // 都沒有才把錯誤往外拋、端點回 502。
  const g2 = await lastGood(key, ttlSec);
  if (g2) return g2;
  if (optional) return { data: null, updatedMs: null, stale: true };
  throw new Error((row && row.lastError) || "rail snapshot empty");
}
