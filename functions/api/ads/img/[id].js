// GET /api/ads/img/:id — 活動 DM 海報圖（代理原版，與 /api/ads 同源）。
const UPSTREAM = "https://lbr-online.ryoshichang.workers.dev";

export async function onRequestGet(context) {
  const id = String(context.params.id || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return new Response("bad id", { status: 400 });
  try {
    const res = await fetch(`${UPSTREAM}/api/ads/img/${encodeURIComponent(id)}`);
    if (!res.ok) return new Response("not found", { status: 404 });
    const headers = new Headers();
    headers.set("Content-Type", res.headers.get("Content-Type") || "image/webp");
    headers.set("Cache-Control", "public, max-age=300");
    return new Response(res.body, { status: 200, headers });
  } catch {
    return new Response("upstream error", { status: 502 });
  }
}
