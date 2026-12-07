// Nebula Notes — boot and wiring.
import * as store from './store.js';
import { requestPersistence } from './db.js';
import { Galaxy } from './galaxy/renderer.js';
import { app } from './ui/app.js';
import { buildShell, show, hooks, refreshChrome, updateLens, onGlassTint } from './ui/shell.js';
import { buildToday, render as renderToday, toggle as toggleToday, collapse as collapseToday } from './ui/today.js';
import * as preview from './ui/preview.js';
import * as editor from './ui/editor.js';
import * as capture from './ui/capture.js';
import * as log from './ui/log.js';
import * as telescope from './ui/telescope.js';
import * as settings from './ui/settings.js';
import { buildTimeWarp } from './ui/timewarp.js';
import { tour } from './ui/tour.js';
import * as actions from './ui/actions.js';
import { toast, confirm } from './ui/overlay.js';
import { createSample, clearSample } from './features/sample.js';
import { initLight, enableTilt, light } from './features/light.js';
import { startHum, stopHum, suspendHum } from './features/ambient.js';
import { exportJSON } from './features/backup.js';
import * as reminders from './features/reminders.js';
import { SUN } from './galaxy/layout.js';
import { debounce, dayKey, DAY_MS, relTime, haptic, isIOS } from './util.js';

const root = document.documentElement;

// Graphics quality: 'auto' adapts to the frame rate; the level that worked last time is
// remembered so the next launch starts there. iPhones start at Balanced and step up if smooth.
const Q_LEVEL = { high: 2, balanced: 1, battery: 0 };
const savedAutoQuality = () => {
  const v = Number(localStorage.getItem('nebula-quality'));
  return Number.isFinite(v) && localStorage.getItem('nebula-quality') !== null ? v : (isIOS() ? 1 : 2);
};
const qualityMode = () => (store.state.settings.lowPower ? 'battery' : store.state.settings.quality || 'auto');
function showQuality(q) {
  root.dataset.quality = String(q);
  light.minGap = q === 0 ? 400 : 140;
  updateLens();
}

function applySettings(key) {
  const S = store.state.settings;
  root.dataset.theme = S.theme;
  root.dataset.glass = S.lowPower && S.glass === 'liquid' ? 'frosted' : S.glass;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', S.theme === 'daylight' ? '#e4ebf8' : '#03040b');
  const g = app.galaxy;
  if (g) {
    if (!key || key === 'theme') g.setTheme(S.theme);
    g.motion = S.motion && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mode = qualityMode();
    const lp = mode === 'battery';
    g.autoQuality = mode === 'auto';
    if (!key || key === 'quality' || key === 'lowPower') g.setQuality(mode === 'auto' ? savedAutoQuality() : Q_LEVEL[mode]);
    if (g.lowPower !== lp) { g.lowPower = lp; g.resize(); }
    g.lensOn = S.glass === 'liquid' && !lp;
    showQuality(g.quality);
    g.invalidate();
  }
  updateLens();
}

async function boot() {
  let loaded;
  try { loaded = await store.load(); }
  catch (e) {
    console.error(e);
    document.body.innerHTML = '<div style="padding:40px;font-family:system-ui;color:#fff">Nebula could not open its storage on this device. Private browsing can block it.</div>';
    return;
  }

  // UI
  buildShell();
  buildToday();
  preview.buildPreview();
  log.buildLog();
  telescope.buildTelescope();
  settings.buildSettings();
  editor.buildEditor();
  capture.buildCapture();
  buildTimeWarp();
  hooks.log = log.hooks;
  hooks.search = telescope.hooks;
  hooks.settings = settings.hooks;
  hooks.galaxy = { onShow: () => { renderToday(); } };

  // Galaxy
  const galaxy = new Galaxy(document.getElementById('galaxy'), {
    onTap,
    onOpen: (id, x, y) => app.openNote(id, { from: [x, y] }),
    onLongPress: (hit) => {
      if (hit.type === 'note') actions.menu(hit.id);
      else if (hit.type === 'system') preview.systemMenu(hit.id);
    },
    onDrop,
    onPanStart: () => collapseToday(),
    onDragStart: () => preview.hide(),
    onCamera: () => saveCamera(),
    onGlassTint,
    onQuality: (q) => {
      localStorage.setItem('nebula-quality', String(q));
      showQuality(q);
      if (app.view === 'settings') settings.render();
    },
  });
  app.galaxy = galaxy;
  galaxy.layout.gravity = !!store.state.app.gravity;
  applySettings();

  // App context
  Object.assign(app, {
    show,
    updateLens,
    refreshChrome,
    collapseToday,
    openNote: (id, opts = {}) => { preview.hide(); collapseToday(); editor.open(id, opts); },
    closeEditor: () => editor.close(),
    onEditorClosed: (id) => {
      if (app.view === 'galaxy' && store.state.notes.get(id) && store.isVisible(store.state.notes.get(id))) { galaxy.selected = id; preview.showNote(id); }
      updateLens();
    },
    select: (id, { fly = false } = {}) => {
      galaxy.selected = id;
      if (!id) { preview.hide(); galaxy.invalidate(); return; }
      collapseToday();
      if (app.view !== 'galaxy') show('galaxy');
      preview.showNote(id);
      if (fly) galaxy.focusNote(id);
      else {
        const [, y] = galaxy.screenPos(id);
        if (y > window.innerHeight - 280 || y < 120) galaxy.focusNote(id, { scale: galaxy.cam.scale });
      }
      galaxy.invalidate();
    },
    locate: (id) => {
      const n = store.state.notes.get(id);
      if (!n) return;
      if (!store.isVisible(n)) { app.openNote(id); return; }
      show('galaxy');
      app.select(id, { fly: true });
    },
    capture: (opts) => capture.open(opts),
    systemMenu: (id) => preview.systemMenu(id),
    tour,
    clearSample: async () => { await clearSample(); galaxy.rebuild(); galaxy.fitAll(); renderToday(); toast('A fresh, empty galaxy — tap + to begin'); },
  });

  // Sample galaxy on first run
  if (loaded.fresh) createSample();
  galaxy.rebuild();
  restoreCamera(true);
  show('galaxy');
  renderToday();

  // React to data changes
  let rebuildPending = false;
  const rebuildNow = () => {
    rebuildPending = false;
    galaxy.rebuild();
    renderToday();
    if (app.view === 'log') log.render();
    if (app.view === 'settings') settings.render();
    preview.refresh();
    syncReminders();
  };
  const rebuildQuick = debounce(rebuildNow, 60);
  // While the editor is open the galaxy is hidden behind it, so typing does not rebuild it
  // after every few keystrokes; it catches up after a pause or when the editor closes.
  const rebuildLazy = debounce(rebuildNow, 1500);
  const rebuildSoon = () => {
    rebuildPending = true;
    if (editor.isOpen()) { rebuildQuick.cancel(); rebuildLazy(); }
    else { rebuildLazy.cancel(); rebuildQuick(); }
  };
  const closedBefore = app.onEditorClosed;
  app.onEditorClosed = (id) => { if (rebuildPending) rebuildLazy.flush(); closedBefore(id); };
  store.on('notes', rebuildSoon);
  store.on('systems', rebuildSoon);
  store.on('galaxy-switch', () => { preview.hide(); galaxy.selected = null; galaxy.rebuild(); restoreCamera(false); refreshChrome(); rebuildSoon(); });
  store.on('galaxies', () => refreshChrome());
  store.on('settings', (key) => applySettings(key));
  store.on('vault', () => rebuildSoon());

  initLight();
  if (store.state.settings.tilt) enableTilt(); // works without a prompt on Android; iPhone asks again from Settings
  if (store.state.settings.ambient) window.addEventListener('pointerdown', () => startHum(), { once: true });

  // Lifecycle: save on background, auto-lock Dark Matter
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); store.flush(); saveCamera.flush(); suspendHum(true); }
    else {
      suspendHum(false);
      if (store.state.darkKey && Date.now() - hiddenAt > 5 * 60000) store.closeVault();
      galaxy.invalidate();
      renderToday();
      syncReminders();
    }
  });
  window.addEventListener('pagehide', () => store.flush());
  // Tapping a reminder notification while Nebula is already open
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'open-note') openFromReminder(e.data.id);
  });

  // Keyboard shortcuts (desktop)
  window.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    if (e.key === 'n' || e.key === '+') { e.preventDefault(); app.capture({}); }
    if (e.key === '/') { e.preventDefault(); show('search'); }
    if (e.key === 'Escape') { if (app.view !== 'galaxy') show('galaxy'); else app.select(null); }
  });

  handleLaunchParams();

  if (loaded.fresh && !store.state.app.onboarded) setTimeout(() => tour(), 900);
  else {
    toggleToday(hasTodayItems());
    setTimeout(maybeShootingStar, 5000);
    setTimeout(maybeBackupReminder, 9000);
  }
  // Ask the browser to keep our data (best effort; installed apps usually get it)
  setTimeout(() => requestPersistence(), 4000);
  registerSW();
  syncReminders();
}

// ---------- reminders ----------
let knownDue = null;
function syncReminders() {
  reminders.syncSoon();
  reminders.updateBadge();
  reminders.armInApp(onCometDue);
  // The first time you set a due date after opening Nebula, offer notifications (only ever once).
  const now = Date.now(), due = new Set();
  for (const n of store.state.notes.values()) if (n.dueAt > now && !n.doneAt && !n.deletedAt && !n.archivedAt) due.add(n.id + ':' + n.dueAt);
  const added = knownDue && [...due].some((k) => !knownDue.has(k));
  knownDue = due;
  if (added && !store.state.app.pushHinted && reminders.status() === 'off') {
    store.state.app.pushHinted = true;
    store.saveMeta('app');
    setTimeout(() => toast('Get a notification when it’s due?', { icon: 'comet', action: 'Turn on', duration: 9000, onAction: () => actions.enableReminders() }), 1600);
  }
}
// A comet came due while Nebula is open
function onCometDue(t) {
  app.galaxy?.invalidate();
  renderToday();
  reminders.updateBadge();
  if (document.hidden || reminders.status() === 'on') return; // the phone notification covers it
  const n = [...store.state.notes.values()].find((x) => x.dueAt === t && !x.doneAt && !x.deletedAt && !x.archivedAt);
  if (!n) return;
  haptic(20);
  toast(`${store.info(n).title} is due`, { icon: 'comet', action: 'Open', duration: 8000, onAction: () => openFromReminder(n.id) });
}

function hasTodayItems() {
  const end = new Date(); end.setHours(23, 59, 59, 999);
  return store.notesIn().some((n) => (n.dueAt && !n.doneAt && n.dueAt <= end.getTime()) || n.pinned);
}

// ---------- galaxy interactions ----------
function onTap(hit) {
  const g = app.galaxy;
  collapseToday();
  if (!hit) { app.select(null); return; }
  if (hit.type === 'note') {
    if (g.selected === hit.id && preview.current?.id === hit.id) { app.openNote(hit.id, { from: g.screenPos(hit.id) }); return; }
    haptic(5);
    app.select(hit.id);
  } else if (hit.type === 'shooting') {
    const n = store.state.notes.get(hit.id);
    g.shooting = null;
    app.select(hit.id, { fly: true });
    if (n) toast(`A shooting star from ${relTime(n.createdAt)}`, { icon: 'sparkle' });
  } else if (hit.type === 'system') {
    g.selected = null;
    preview.showSystem(hit.id);
    const sb = hit.sb;
    g.cam.fitBounds({ minX: sb.x - sb.extent, maxX: sb.x + sb.extent, minY: sb.y - sb.extent, maxY: sb.y + sb.extent }, { top: 110, bottom: 280, maxScale: 1.4 });
    g.invalidate();
  } else if (hit.type === 'sun') {
    g.selected = null; preview.hide();
    g.focusPoint(SUN.x, SUN.y, Math.max(0.55, Math.min(1, g.cam.scale)), 0);
    toggleToday(true);
  } else if (hit.type === 'nebula') { g.selected = null; preview.showNebula(); }
  else if (hit.type === 'blackhole') { g.selected = null; preview.showBlackHole(); }
}

function onDrop(d) {
  const t = d.target;
  if (d.type === 'system') {
    store.updateSystem(d.id, { x: d.sb.x, y: d.sb.y, manual: true });
    toast(`${d.sb.name} moved`, { icon: 'sun' });
    return;
  }
  if (!t) return;
  const id = d.id;
  const n = store.state.notes.get(id);
  if (t.type === 'blackhole') actions.archive(id);
  else if (t.type === 'system' && t.id !== n.systemId) { store.moveNote(id, t.id); toast(`Now orbiting ${store.state.systems.get(t.id).name}`, { icon: 'orbit' }); }
  else if (t.type === 'nebula' && n.systemId) { store.moveNote(id, null); toast('Back in the Nebula', { icon: 'sparkle' }); }
  else if (t.type === 'sun') {
    const d2 = new Date();
    const due = d2.getHours() < 17 ? d2.setHours(18, 0, 0, 0) : Date.now() + 3600000;
    store.setDue(id, due);
    toast(`Comet · due ${new Date(due).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} today`, { icon: 'comet', action: 'Change', onAction: () => actions.remind(id) });
  } else if (t.type === 'note') actions.linkTo(id, t.id);
}

// ---------- camera memory ----------
const saveCamera = debounce(() => {
  const c = app.galaxy.cam;
  store.state.app.camera = { ...(store.state.app.camera || {}), [store.state.app.currentGalaxyId]: { x: c.x, y: c.y, s: c.scale } };
  store.saveMeta('app');
}, 1200);
function restoreCamera(initial) {
  const g = app.galaxy;
  const saved = store.state.app.camera?.[store.state.app.currentGalaxyId];
  if (saved && initial) { g.cam.x = saved.x; g.cam.y = saved.y; g.cam.scale = saved.s; g.invalidate(); }
  else if (initial) { g.cam.fitBounds(g.layout.bounds(), { ms: 0, top: 110, bottom: 130 }); g.cam.scale *= 0.55; g.fitAll(1400); }
  else g.fitAll(700);
}

// ---------- daily shooting star ----------
function maybeShootingStar() {
  if (app.view !== 'galaxy' || editor.isOpen() || capture.isOpen()) { setTimeout(maybeShootingStar, 15000); return; }
  if (store.state.app.shootingDay === dayKey()) return;
  const pool = store.notesIn().filter((n) => !n.locked && Date.now() - n.updatedAt > 3 * DAY_MS);
  if (pool.length < 2) return;
  // favor older, faded notes
  const weighted = pool.flatMap((n) => Array(Math.min(6, 1 + Math.floor((Date.now() - n.updatedAt) / (14 * DAY_MS)))).fill(n));
  const pick = weighted[Math.floor(Math.random() * weighted.length)];
  app.galaxy.launchShootingStar(pick.id);
  store.state.app.shootingDay = dayKey();
  store.saveMeta('app');
}

function maybeBackupReminder() {
  const A = store.state.app;
  const count = [...store.state.notes.values()].filter((n) => !n.deletedAt).length;
  if (!store.state.settings.backupReminder || count < 12) return;
  if (Date.now() - (A.lastBackupAt || A.firstSeen || 0) < 30 * DAY_MS || Date.now() - (A.backupNagAt || 0) < 7 * DAY_MS) return;
  A.backupNagAt = Date.now();
  store.saveMeta('app');
  toast('Your notes only live on this phone. Back them up?', { icon: 'download', action: 'Back up', onAction: () => exportJSON(), duration: 8000 });
}

// ---------- launch params: Android share target + home-screen shortcuts ----------
function handleLaunchParams() {
  const p = new URLSearchParams(location.search);
  if (!store.state.app.firstSeen) { store.state.app.firstSeen = Date.now(); store.saveMeta('app'); }
  const shared = p.has('title') || p.has('text') || p.has('url');
  if (shared) {
    const text = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join('\n').trim();
    if (text) {
      const lines = text.split('\n');
      const n = store.createNote({ title: lines[0].slice(0, 90), body: lines.slice(1).join('\n') });
      toast('Caught in the Nebula', { icon: 'sparkle', action: 'Open', onAction: () => openFromReminder(n.id) });
    }
  }
  const nw = p.get('new');
  if (nw) setTimeout(() => app.capture({ mode: nw === 'note' ? undefined : nw }), 400);
  // Opened from a reminder notification
  const nid = p.get('note');
  if (nid) setTimeout(() => openFromReminder(nid), 350);
  if (shared || nw || nid) history.replaceState(null, '', location.pathname);
}

// ---------- offline support ----------
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // During local development, skip the offline cache unless ?sw is in the address
  if (location.hostname === 'localhost' && !location.search.includes('sw')) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          toast('A new version of Nebula is ready', { action: 'Refresh', duration: 12000, onAction: () => w.postMessage('skip') });
        }
      });
    });
  }).catch(() => {});
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
}

boot();
// Open a note from a reminder, switching to its galaxy first if needed.
function openFromReminder(id) {
  const n = store.state.notes.get(id);
  if (!n || n.deletedAt) return;
  if (n.galaxyId && n.galaxyId !== store.state.app.currentGalaxyId && store.state.galaxies.has(n.galaxyId)) {
    store.setCurrentGalaxy(n.galaxyId);
    setTimeout(() => app.openNote(id), 120);
  } else app.openNote(id);
}
