// Poker Haven service worker. It exists so the game can be installed as an app.
// Everything comes fresh from the network (the game is live), and only if you're offline
// does a page load fall back to a small "you're offline" screen.
const OFFLINE = '/offline';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('ph-offline-v1').then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== 'ph-offline-v1').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // API calls, game sockets and assets go straight to the network
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
