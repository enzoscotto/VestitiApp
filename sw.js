// Service worker: la pagina si apre anche offline. Incrementa VERSION a ogni aggiornamento dei file.
const VERSION = 'vestiti-v2';
const FILES = ['./', 'index.html', 'style.css', 'js/prova.js', 'js/worker.js', 'js/models.js', 'js/image.js', 'js/color.js', 'js/recognize.js', 'js/describe.js', 'js/photos.js', 'js/capo.js', 'js/vendor/transformers.min.js', 'data/labels.json'];

self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
// Cancella solo le proprie versioni vecchie: mai i modelli (vestiti-modelli) né le cache dell'app spese.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => /^vestiti-v\d+$/.test(k) && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Rete prima, copia salvata se la rete manca o non risponde entro WAIT ms. Gli altri siti non passano di qui.
const WAIT = 1500;
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => {
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    });
    if (!cached) return net;
    const safe = net.then(r => r.ok ? r : cached, () => cached);
    if (self.navigator.onLine === false) return cached;
    return Promise.race([safe, new Promise(res => setTimeout(() => res(cached), WAIT))]);
  })());
});
