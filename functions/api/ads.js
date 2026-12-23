// GET /api/ads — LBR 大廳「活動 DM 輪播」（原版 12/23）的資料端點。
// DM 是原作者（ryoshichang）發布的活動海報，本站照原版全搬路線以
// 代理方式即時取原版清單，內容與原版即時一致；原版無 DM 時回空陣列，
// 客戶端整塊輪播自動不顯示（與原版行為相同）。
const UPSTREAM = "https://lbr-online.ryoshichang.workers.dev";

export async function onRequestGet() {
  try {
    const res = await fetch(`${UPSTREAM}/api/ads`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const ads = Array.isArray(data.ads) ? data.ads : [];
    return new Response(JSON.stringify({ ads }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60",
      },
    });
  } catch {
    return new Response(JSON.stringify({ ads: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}
