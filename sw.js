// Offline support: cache the app so it opens with no connection. Notes live in IndexedDB, not here.
const VERSION = 'nebula-v1.0.0';
const ASSETS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/maskable-512.png',
  'js/main.js', 'js/util.js', 'js/db.js', 'js/store.js', 'js/dates.js', 'js/markdown.js',
  'js/galaxy/camera.js', 'js/galaxy/layout.js', 'js/galaxy/renderer.js', 'js/galaxy/sprites.js',
  'js/ui/app.js', 'js/ui/dom.js', 'js/ui/overlay.js', 'js/ui/actions.js', 'js/ui/shell.js', 'js/ui/today.js',
  'js/ui/preview.js', 'js/ui/editor.js', 'js/ui/capture.js', 'js/ui/noterow.js', 'js/ui/log.js',
  'js/ui/telescope.js', 'js/ui/settings.js', 'js/ui/timewarp.js', 'js/ui/tour.js',
  'js/features/crypto.js', 'js/features/calendar.js', 'js/features/templates.js', 'js/features/media.js',
  'js/features/backup.js', 'js/features/light.js', 'js/features/ambient.js', 'js/features/sample.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    // Navigations (including share-target and shortcut URLs with ?query) get the app shell
    if (req.mode === 'navigate') {
      const shell = await cache.match('index.html');
      if (shell) return shell;
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match('index.html')) || Response.error();
    }
  })());
});
