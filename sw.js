// Offline support: cache the app so it opens with no connection. Notes live in IndexedDB, not here.
const VERSION = 'nebula-v1.1.0';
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
  'js/features/reminders.js',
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

self.addEventListener('message', (e) => {
  if (e.data === 'skip') self.skipWaiting();
  // Lets the app check which notifications a push would show right now, without showing them.
  if (e.data?.type === 'push-dry-run') e.waitUntil(collectDue(Date.now()).then((r) => e.ports[0]?.postMessage(r.list)));
});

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

// ---------- Reminders ----------
// The push server sends an empty push at a reminder time. Everything shown comes from this
// phone's own storage, so note text never leaves the device.
function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('nebula');
    r.onupgradeneeded = () => r.transaction.abort(); // never create the app's database from here
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const reqP = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const isLive = (n) => n.dueAt && !n.doneAt && !n.deletedAt && !n.archivedAt;
const TRAILING_TAGS = /(?:\s+#[\p{L}\p{N}][\p{L}\p{N}_\-/]*)+\s*$/u;
function titleOf(n) {
  if (n.locked) return 'A Dark Matter note';
  const first = (n.title || '').trim() || (n.body || '').split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+•]\s+)?(?:\[[ xX]?\]\s*)?#{0,3}\s*/, '').trim()).find(Boolean) || 'Untitled';
  return (first.replace(TRAILING_TAGS, '').trim() || first).slice(0, 90);
}
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

async function collectDue(now) {
  let notes = [], notified = {}, test = 0;
  try {
    const db = await openDB();
    try {
      const tx = db.transaction(['notes', 'meta'], 'readonly');
      const [a, b, c] = await Promise.all([
        reqP(tx.objectStore('notes').getAll()),
        reqP(tx.objectStore('meta').get('notified')),
        reqP(tx.objectStore('meta').get('pushTest')),
      ]);
      notes = a || []; notified = b?.value || {}; test = c?.value || 0;
    } finally { db.close(); }
  } catch {}
  const list = [];
  if (test && now - test < 5 * 60000) {
    list.push({ title: 'Notifications are on ✨', options: { body: 'Nebula will let you know here when a comet is due.', tag: 'nebula-test' } });
    return { list, notified, test: true, overdue: 0 };
  }
  const due = notes.filter((n) => isLive(n) && n.dueAt <= now + 90000 && n.dueAt > now - 12 * 3600000 && notified[n.id] !== n.dueAt)
    .sort((a, b) => a.dueAt - b.dueAt);
  for (const n of due.slice(0, 4)) {
    const late = now - n.dueAt > 5 * 60000;
    list.push({ title: '☄️ ' + titleOf(n), options: { body: late ? `Was due at ${clock(n.dueAt)}` : 'Due now', tag: 'comet-' + n.id, data: { id: n.id }, timestamp: n.dueAt } });
    notified[n.id] = n.dueAt;
  }
  if (due.length > 4) list.push({ title: `☄️ ${due.length - 4} more comets are due`, options: { body: 'Open Nebula to see them all.', tag: 'comet-more' } });
  // iPhone expects every push to show something
  if (!list.length) list.push({ title: 'Nebula', options: { body: 'A reminder is due. Tap to see your comets.', tag: 'nebula-reminder' } });
  // forget entries for notes that are gone or rescheduled
  const keep = {};
  for (const n of notes) if (notified[n.id] === n.dueAt) keep[n.id] = n.dueAt;
  const overdue = notes.filter((n) => isLive(n) && n.dueAt <= now + 90000).length;
  return { list, notified: keep, test: false, overdue };
}

async function writeMeta(entries) {
  const db = await openDB();
  try {
    const tx = db.transaction('meta', 'readwrite');
    for (const [key, value] of entries) tx.objectStore('meta').put({ key, value });
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  } finally { db.close(); }
}

self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    const r = await collectDue(Date.now());
    for (const { title, options } of r.list) {
      await self.registration.showNotification(title, { icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', ...options });
    }
    await writeMeta(r.test ? [['pushTest', 0]] : [['notified', r.notified]]).catch(() => {});
    if (!r.test && self.navigator.setAppBadge) await (r.overdue ? self.navigator.setAppBadge(r.overdue) : self.navigator.clearAppBadge()).catch(() => {});
  })());
});

// Tapping a notification opens Nebula on that note.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data?.id;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (id) w.postMessage({ type: 'open-note', id });
      if ('focus' in w) return w.focus();
    }
    return self.clients.openWindow(new URL(id ? `./?note=${encodeURIComponent(id)}` : './', self.registration.scope).href);
  })());
});
