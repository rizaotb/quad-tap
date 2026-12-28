const CACHE_NAME = '234-player-games-v6';

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './assets/icon.svg',
  './src/main.js',
  './src/core/config.js',
  './src/core/storage.js',
  './src/core/scoring.js',
  './src/core/cup.js',
  './src/core/input.js',
  './src/core/bots.js',
  './src/core/audio.js',
  './src/ui/layout.js',
  './src/ui/screens.js',
  './src/ui/renderer.js',
  './src/ui/menuEffects.js',
  './src/games/registry.js',
  './src/games/tapRace.js',
  './src/games/timingBar.js',
  './src/games/sumoPush.js',
  './src/games/runRace.js',
  './src/games/sushiStack.js',
  './src/games/meteorDodge.js',
  './src/games/hotPotato.js',
  './src/games/balloonPump.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
      )
  );
});
