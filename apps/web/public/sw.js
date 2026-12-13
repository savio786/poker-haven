// Poker Haven service worker: it makes the game installable, shows alerts, and shows a
// small "you're offline" screen. Everything else comes fresh from the network (the game is live).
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

// An alert rang: ask the server what it says (alerts are sent without a payload), then show it.
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let m = { title: 'Poker Haven', body: 'Something new is waiting for you at the tables.', link: '#/', tag: 'ph' };
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) {
        const r = await fetch('/api/v1/push/latest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        if (r.ok) m = { ...m, ...(await r.json()) };
      }
    } catch { /* show the general message */ }
    await self.registration.showNotification(m.title, { body: m.body, tag: m.tag || 'ph', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { link: m.link || '#/' } });
  })());
});

// Tapping an alert opens the game (or brings an open copy to the front) at the right page.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL('/' + ((e.notification.data && e.notification.data.link) || ''), self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) {
        await w.focus();
        if ('navigate' in w) await w.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
