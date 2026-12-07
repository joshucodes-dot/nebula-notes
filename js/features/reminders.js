// Reminders: a phone notification when a comet (a note with a due date) is due, even when
// Nebula is closed. A tiny push server (server/worker.js) wakes the phone at the right times.
// It is only ever sent reminder times and this phone's push address, never note text: when the
// push arrives, the service worker looks up the due note on the phone and shows it.
import * as store from '../store.js';
import * as db from '../db.js';
import { isIOS, isStandalone, debounce, DAY_MS } from '../util.js';

export const PUSH_SERVER = 'https://nebula-push.joshucodes.workers.dev'; // the reminder server (server/worker.js)

const live = (n) => n.dueAt && !n.doneAt && !n.deletedAt && !n.archivedAt;
const swReady = () => navigator.serviceWorker.ready;

export const configured = () => !!PUSH_SERVER;
export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// 'unavailable' | 'install' | 'unsupported' | 'blocked' | 'off' | 'on'
export function status() {
  if (!configured()) return 'unavailable';
  if (isIOS() && !isStandalone()) return 'install'; // iPhone only allows it for Home Screen apps
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return store.state.app.push?.id && Notification.permission === 'granted' ? 'on' : 'off';
}

async function api(path, body) {
  const res = await fetch(PUSH_SERVER + path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; throw e; }
  return data;
}

const b64uToBytes = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const sameKey = (buf, b64) => {
  if (!buf) return false;
  const a = new Uint8Array(buf), b = b64uToBytes(b64);
  return a.length === b.length && a.every((v, i) => v === b[i]);
};

async function register() {
  const reg = await swReady();
  const { publicKey } = await api('/vapid');
  let sub = await reg.pushManager.getSubscription();
  // A subscription made for a different server key cannot be used; replace it.
  if (sub && !sameKey(sub.options?.applicationServerKey, publicKey)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
  const { id, token } = await api('/subscribe', { endpoint: sub.endpoint });
  store.state.app.push = { id, token, since: Date.now() };
  store.saveMeta('app');
}

// Call straight from a tap: iPhone only shows the permission prompt in response to one.
export async function enable() {
  const st = status();
  if (st === 'install' || st === 'unsupported' || st === 'unavailable') return { ok: false, reason: st };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: perm === 'denied' ? 'blocked' : 'dismissed' };
  try {
    await register();
    lastSent = null;
    await sync();
    updateBadge();
    return { ok: true };
  } catch (e) {
    console.error('reminders', e);
    return { ok: false, reason: navigator.onLine === false ? 'offline' : 'error' };
  }
}

export async function disable() {
  const p = store.state.app.push;
  store.state.app.push = null;
  store.saveMeta('app');
  lastSent = null;
  try { const sub = await (await swReady()).pushManager.getSubscription(); await sub?.unsubscribe(); } catch {}
  if (p) api('/unsubscribe', { id: p.id, token: p.token }).catch(() => {});
}

export async function sendTest() {
  const p = store.state.app.push;
  if (!p) return false;
  await db.setMeta('pushTest', Date.now()); // tells the service worker that this push is the test
  await api('/test', { id: p.id, token: p.token });
  return true;
}

// Times of upcoming reminders, across every galaxy.
export function upcoming(now = Date.now()) {
  const times = new Set();
  for (const n of store.state.notes.values()) if (live(n) && n.dueAt > now && n.dueAt < now + 365 * DAY_MS) times.add(n.dueAt);
  return [...times].sort((a, b) => a - b).slice(0, 300);
}

// Send the server the reminder times, only when they changed since the last send.
let lastSent = null;
let inFlight = null;
export async function sync() {
  if (status() !== 'on') return;
  if (inFlight) { await inFlight; }
  const times = upcoming();
  const key = times.join(',');
  if (key === lastSent) return;
  const p = store.state.app.push;
  inFlight = (async () => {
    try {
      await api('/schedule', { id: p.id, token: p.token, times });
      lastSent = key;
    } catch (e) {
      if (e.status === 404 || e.status === 410) {
        // The server no longer knows this phone (for example it was reset): register again.
        try { await register(); await api('/schedule', { ...store.state.app.push, times }); lastSent = key; } catch {}
      }
      // Offline or server busy: the next change, or the next launch, tries again.
    }
  })();
  try { await inFlight; } finally { inFlight = null; }
}
export const syncSoon = debounce(() => sync(), 1500);

// The number on the app icon: comets that are due or overdue.
export function updateBadge() {
  if (!('setAppBadge' in navigator)) return;
  const now = Date.now();
  let n = 0;
  for (const x of store.state.notes.values()) if (live(x) && x.dueAt <= now) n++;
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}

// While Nebula is open: call onDue(time) when the next comet comes due.
let timer = 0;
export function armInApp(onDue) {
  clearTimeout(timer);
  const next = upcoming()[0];
  if (!next) return;
  const wait = next - Date.now();
  if (wait > 2147483000) return;
  timer = setTimeout(() => { onDue(next); armInApp(onDue); }, Math.max(0, wait) + 400);
}
