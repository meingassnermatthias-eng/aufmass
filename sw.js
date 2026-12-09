/* Aufmaß als Web-App (iPad, Browser): läuft nach dem ersten Öffnen auch ohne Internet.
   Zuerst wird immer das Netz gefragt (so kommt eine neue Fassung sofort an), nur ohne Verbindung der gemerkte Stand. */
const NAME = 'aufmass-1';
const DATEIEN = ['./', 'index.html', 'app.css', 'js/app.js', 'icon.png', 'icon-180.png', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(NAME).then(c => c.addAll(DATEIEN)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== NAME).map(n => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
    e.respondWith(fetch(e.request.url, { cache: 'no-store' }).then(r => {
        if (r.ok) { const k = r.clone(); caches.open(NAME).then(c => c.put(e.request, k)); }
        return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
