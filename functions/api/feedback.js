// POST /api/feedback → LBR Worker 代理（理由同 api/rooms/[[path]].js）。
// 原版客戶端的意見回饋打同源 /api/feedback，Worker 端落 LobbyDO 存檔。

const UPSTREAM = "https://lbr-api.jtlai0921.workers.dev";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const target = UPSTREAM + url.pathname + url.search;
  return fetch(target, context.request);
}
