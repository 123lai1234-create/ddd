// 掌機遊戲間 service worker：殼與圖鑑預快取，模擬器檔案用時快取，離線可玩。
const VERSION = 'hh51-v54';
const CACHE = 'handheld51-' + VERSION;
const SHELL = ["./", "index.html", "play.html", "emulator.html", "lobby.html",
  "traveler.html", "share-code.js", "cover.svg", "manifest.webmanifest", "roms/tobunes.nes", "roms/tobu.gb", "roms/gb/covers/tobu.svg", "roms/gb/covers/tobudx.svg", "roms/gb/covers/libbet.svg", "roms/gb/covers/gb2048.svg", "roms/tobudx.gb", "roms/libbet.gb", "roms/gb2048.gb", "roms/anguna.gba", "systems.json", "roms/fc/falling.nes", "roms/fc/stallar.nes", "roms/fc/croom.nes", "roms/fc/thwaite.nes", "roms/fc/minekart.nes", "roms/fc/covers/falling.svg", "roms/fc/covers/stallar.svg", "roms/fc/covers/croom.svg", "roms/fc/covers/thwaite.svg", "roms/fc/covers/minekart.svg", "roms/fc/nova.nes", "roms/fc/alterego.nes", "roms/fc/tilt.nes", "roms/fc/frombelow.nes", "roms/fc/bobl.nes", "roms/fc/covers/nova.svg", "roms/fc/covers/alterego.svg", "roms/fc/covers/tilt.svg", "roms/fc/covers/frombelow.svg", "roms/fc/covers/bobl.svg", "roms/fc/nova-v1.0.6a-source.zip", "roms/fc/licenses.txt", "roms/snes/superbossgaiden.sfc", "roms/snes/pinkwall.sfc", "roms/snes/botmanager.sfc", "roms/snes/covers/superbossgaiden.svg", "roms/snes/covers/pinkwall.svg", "roms/snes/covers/botmanager.svg", "roms/snes/licenses.txt", "roms/md/miniplanets.bin", "roms/md/chase.bin", "roms/md/5stars.bin", "roms/md/covers/miniplanets.svg", "roms/md/covers/chase.svg", "roms/md/covers/5stars.svg", "roms/md/licenses.txt", "roms/fc/thwaite-v0.04-source.zip", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "avatars/boy.webp", "sprites/boy.png", "sprites/arsonist.png", "sprites/ashen.png", "sprites/assassin.png", "sprites/bartender.png", "sprites/berserker.png", "sprites/bodyguard.png", "sprites/bomb.png", "sprites/boss.png", "sprites/butcher.png", "sprites/chair.png", "sprites/chef.png", "sprites/chemist.png", "sprites/climber.png", "sprites/courier.png", "sprites/detective.png", "sprites/diver.png", "sprites/exorcist.png", "sprites/fatty.png", "sprites/fatty2.png", "sprites/gambler.png", "sprites/geneFreak.png", "sprites/gourmet.png", "sprites/hacker.png", "sprites/herbalist.png", "sprites/hunter.png", "sprites/janitor.png", "sprites/leader.png", "sprites/locker.png", "sprites/lucky.png", "sprites/medic.png", "sprites/mediocre.png", "sprites/merc.png", "sprites/miner.png", "sprites/paramedic.png", "sprites/qing.png", "sprites/quilt.png", "sprites/runner.png", "sprites/scavenger.png", "sprites/sentinel.png", "sprites/shade.png", "sprites/sniper.png", "sprites/sock.png", "sprites/survivor.png", "sprites/tamer.png", "sprites/tin.png", "sprites/torch.png", "sprites/trucker.png", "sprites/tycoon.png", "sprites/vampire.png", "sprites/veteran.png", "sprites/witch.png", "avatars/arsonist.webp", "avatars/ashen.webp", "avatars/assassin.webp", "avatars/bartender.webp", "avatars/berserker.webp", "avatars/bodyguard.webp", "avatars/bomb.webp", "avatars/boss.webp", "avatars/butcher.webp", "avatars/chair.webp", "avatars/chef.webp", "avatars/chemist.webp", "avatars/climber.webp", "avatars/courier.webp", "avatars/detective.webp", "avatars/diver.webp", "avatars/exorcist.webp", "avatars/fatty.webp", "avatars/fatty2.webp", "avatars/gambler.webp", "avatars/geneFreak.webp", "avatars/gourmet.webp", "avatars/hacker.webp", "avatars/herbalist.webp", "avatars/hunter.webp", "avatars/janitor.webp", "avatars/leader.webp", "avatars/locker.webp", "avatars/lucky.webp", "avatars/medic.webp", "avatars/mediocre.webp", "avatars/merc.webp", "avatars/miner.webp", "avatars/paramedic.webp", "avatars/qing.webp", "avatars/quilt.webp", "avatars/runner.webp", "avatars/scavenger.webp", "avatars/sentinel.webp", "avatars/shade.webp", "avatars/sniper.webp", "avatars/sock.webp", "avatars/survivor.webp", "avatars/tamer.webp", "avatars/tin.webp", "avatars/torch.webp", "avatars/trucker.webp", "avatars/tycoon.webp", "avatars/vampire.webp", "avatars/veteran.webp", "avatars/witch.webp"];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((u) => cache.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('handheld51-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/games/handheld-51/')) return;

  if (req.mode === 'navigate') {
    // 頁面：先網路（保住登入 gate 行為），失敗才用快取（離線）
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('/games/handheld-51/index.html')))
    );
    return;
  }

  // 靜態資源：快取優先，缺了才抓並存起來（模擬器核心用時快取）
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
