// Service worker: l'app si apre anche offline e le copertine restano in cache.
const SHELL = 'backlog-shell-v106';
const IMAGES = 'backlog-img-v1';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== IMAGES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Copertine e screenshot: prima la cache
  if (req.destination === 'image' && /steamstatic\.com|rawg\.io|igdb\.com|wikimedia\.org|githubusercontent\.com|launchbox-app\.com|wsrv\.nl/.test(url.hostname)) {
    e.respondWith(caches.open(IMAGES).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }

  // File dell'app: prima la rete (per gli aggiornamenti), poi la cache
  if (url.origin === location.origin) {
    // no-cache: chiede sempre al server se c'è una versione nuova (GitHub Pages altrimenti tiene la vecchia per 10 minuti)
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(SHELL).then(c => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
  }
});
