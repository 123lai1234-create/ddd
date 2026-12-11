// GET /api/admin/stats — 後台統計 JSON（僅站主帳號）。
//
// middleware 對 /api/* 一律放行，所以管理員判定在這裡自己做：
// 未登入 401、已登入但非站主 403。判定方式見 _lib/stats-db.js
// （env.ADMIN_EMAIL 優先，fallback 站主帳號；只在 server 端比對）。
//
// 統計口徑：
// - 日期一律以 Asia/Taipei 切日。
// - 會員總數與新增含站主本人；瀏覽與登入統計預設排除站主本人
//   （避免站主自己的使用灌水），最近登入名單也排除站主。
// - 登入曲線來自 login_events，自本功能上線日起累積（上線前無紀錄）；
//   瀏覽曲線來自 page_events，同理。

import { getSessionUser } from "../../_lib/session.js";
import {
  ensureAnalyticsTables,
  getAdminEmail,
  isAdminUser,
  neonQuery,
} from "../../_lib/stats-db.js";

const TZ = "Asia/Taipei";

function daySeriesSql(table, extraCols, whereClause) {
  return `
    SELECT to_char(d, 'YYYY-MM-DD') AS date, ${extraCols}
    FROM generate_series(
      (now() AT TIME ZONE '${TZ}')::date - 29,
      (now() AT TIME ZONE '${TZ}')::date,
      interval '1 day'
    ) AS d
    LEFT JOIN ${table} e
      ON (e.created_at AT TIME ZONE '${TZ}')::date = d
    ${whereClause || ""}
    GROUP BY d
    ORDER BY d`;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env).catch(() => null);
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!isAdminUser(user, env)) {
    return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  if (!env.DATABASE_URL) {
    return Response.json(
      { ok: false, error: "database_not_configured" },
      { status: 503 },
    );
  }

  const admin = getAdminEmail(env);
  try {
    await ensureAnalyticsTables(env);

    const [memberRows, newRows, dailyNew, dailyLogins, dailyViews, top7, top30, recentUsers, recentLogins, uniqRows] =
      await Promise.all([
        neonQuery(env, "SELECT count(*)::int AS n FROM users"),
        neonQuery(
          env,
          `SELECT
             count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS n7,
             count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS n30
           FROM users`,
        ),
        neonQuery(env, daySeriesSql("users", "count(e.id)::int AS count")),
        neonQuery(
          env,
          daySeriesSql(
            "login_events",
            "count(e.id)::int AS total, count(DISTINCT e.user_email)::int AS uniq",
            "AND lower(e.user_email) <> $1",
          ),
          [admin],
        ),
        neonQuery(
          env,
          `SELECT to_char(d, 'YYYY-MM-DD') AS date,
                  count(e.id)::int AS total,
                  count(DISTINCT e.user_email)::int AS uniq
           FROM generate_series(
             (now() AT TIME ZONE '${TZ}')::date - 29,
             (now() AT TIME ZONE '${TZ}')::date,
             interval '1 day'
           ) AS d
           LEFT JOIN page_events e
             ON (e.created_at AT TIME ZONE '${TZ}')::date = d
             AND (e.user_email IS NULL OR lower(e.user_email) <> $1)
           GROUP BY d
           ORDER BY d`,
          [admin],
        ),
        neonQuery(
          env,
          `SELECT path, count(*)::int AS count FROM page_events
           WHERE created_at >= now() - interval '7 days'
             AND (user_email IS NULL OR lower(user_email) <> $1)
           GROUP BY path ORDER BY count DESC, path LIMIT 10`,
          [admin],
        ),
        neonQuery(
          env,
          `SELECT path, count(*)::int AS count FROM page_events
           WHERE created_at >= now() - interval '30 days'
             AND (user_email IS NULL OR lower(user_email) <> $1)
           GROUP BY path ORDER BY count DESC, path LIMIT 10`,
          [admin],
        ),
        neonQuery(
          env,
          `SELECT name, email, picture,
                  to_char(created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS created_at
           FROM users ORDER BY created_at DESC LIMIT 10`,
        ),
        neonQuery(
          env,
          `SELECT name, email,
                  to_char(last_login_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS last_login_at
           FROM users WHERE lower(email) <> $1
           ORDER BY last_login_at DESC LIMIT 10`,
          [admin],
        ),
        neonQuery(
          env,
          `SELECT
             (SELECT count(DISTINCT user_email)::int FROM login_events
              WHERE created_at >= now() - interval '30 days'
                AND lower(user_email) <> $1) AS logins30_uniq,
             (SELECT count(DISTINCT user_email)::int FROM page_events
              WHERE created_at >= now() - interval '30 days'
                AND user_email IS NOT NULL
                AND lower(user_email) <> $1) AS views30_uniq`,
          [admin],
        ),
      ]);

    const sum = (rows, key) => (rows || []).reduce((a, r) => a + (r[key] || 0), 0);
    const views = dailyViews || [];
    const logins = dailyLogins || [];

    return Response.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      timezone: TZ,
      totals: {
        members: memberRows && memberRows[0] ? memberRows[0].n : 0,
        new7: newRows && newRows[0] ? newRows[0].n7 : 0,
        new30: newRows && newRows[0] ? newRows[0].n30 : 0,
        logins30Total: sum(logins, "total"),
        logins30Unique: uniqRows && uniqRows[0] ? uniqRows[0].logins30_uniq : 0,
        views30Total: sum(views, "total"),
        views30Unique: uniqRows && uniqRows[0] ? uniqRows[0].views30_uniq : 0,
        viewsToday: views.length ? views[views.length - 1].total : 0,
      },
      dailyNew: dailyNew || [],
      dailyLogins: logins,
      dailyViews: views,
      topPages7: top7 || [],
      topPages30: top30 || [],
      recentUsers: (recentUsers || []).map((r) => ({
        name: r.name || "",
        email: r.email,
        picture: r.picture || "",
        createdAt: r.created_at,
      })),
      recentLogins: (recentLogins || []).map((r) => ({
        name: r.name || "",
        email: r.email,
        lastLoginAt: r.last_login_at,
      })),
    });
  } catch (e) {
    console.warn("stats failed:", e && e.message ? e.message : e);
    return Response.json({ ok: false, error: "query_failed" }, { status: 500 });
  }
}
