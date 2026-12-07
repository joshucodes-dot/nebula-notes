// Nebula push server (Cloudflare Worker + D1).
//
// It wakes your phone when a reminder is due, so a notification appears even when Nebula is
// closed. It never sees your notes: the app sends only the times of upcoming reminders and the
// phone's push address. The push itself is empty; when it arrives, Nebula's service worker
// looks up what is due on the phone and shows it.
//
// Routes (JSON):
//   GET  /vapid        -> { publicKey }             the key phones subscribe with
//   POST /subscribe    { endpoint } -> { id, token } register a phone
//   POST /schedule     { id, token, times: [ms] }   replace that phone's reminder times
//   POST /test         { id, token }                send one push now
//   POST /unsubscribe  { id, token }                forget the phone
// A cron trigger runs every minute and sends the pushes that are due.

const ALLOWED_ORIGINS = ['https://joshucodes-dot.github.io', 'http://localhost:5173'];
const SUBJECT = 'https://joshucodes-dot.github.io/nebula-notes/';
// Only real browser push services, so the server cannot be used to send requests anywhere else.
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const MAX_TIMES = 400;
const MAX_DEVICES = 5000;
const DAY = 86400000;

const enc = new TextEncoder();
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomId = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, seen INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS reminders (device TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (device, at))',
  'CREATE INDEX IF NOT EXISTS reminders_at ON reminders (at)',
];
let ready = null;
const init = (env) => (ready ||= env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))).catch((e) => { ready = null; throw e; }));

// ---------- VAPID keys (made once, on first use, and kept in the database) ----------
let vapidCache = null;
async function vapid(env) {
  if (vapidCache) return vapidCache;
  let row = await env.DB.prepare('SELECT v FROM config WHERE k = ?').bind('vapid').first();
  if (!row) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const publicKey = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    await env.DB.prepare('INSERT OR IGNORE INTO config (k, v) VALUES (?, ?)').bind('vapid', JSON.stringify({ jwk, publicKey })).run();
    row = await env.DB.prepare('SELECT v FROM config WHERE k = ?').bind('vapid').first(); // another request may have won
  }
  const { jwk, publicKey } = JSON.parse(row.v);
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return (vapidCache = { key, publicKey });
}

// Signed VAPID header for one push service (cached for an hour per service).
const jwtCache = new Map();
async function authHeader(env, endpoint) {
  const aud = new URL(endpoint).origin;
  const hit = jwtCache.get(aud);
  if (hit && hit.until > Date.now()) return hit.value;
  const { key, publicKey } = await vapid(env);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const body = b64u(enc.encode(JSON.stringify({ aud, exp, sub: SUBJECT })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  const value = `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`;
  jwtCache.set(aud, { value, until: Date.now() + 3600000 });
  return value;
}

// An empty push: the phone's service worker works out what is due by itself.
async function push(env, endpoint) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: await authHeader(env, endpoint), TTL: '43200', Urgency: 'high', 'Content-Length': '0' },
  });
  return res.status;
}

function checkEndpoint(endpoint, env) {
  let u;
  try { u = new URL(endpoint); } catch { throw new HttpError(400, 'bad endpoint'); }
  const devOk = env.ALLOW_LOCAL_PUSH === '1' && u.hostname === '127.0.0.1';
  if (!devOk && (u.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(u.hostname)))) throw new HttpError(400, 'unsupported push service');
  if (endpoint.length > 1000) throw new HttpError(400, 'bad endpoint');
}

async function device(env, { id, token }) {
  if (typeof id !== 'string' || typeof token !== 'string') throw new HttpError(401, 'missing credentials');
  const d = await env.DB.prepare('SELECT id, token_hash, endpoint FROM devices WHERE id = ?').bind(id).first();
  if (!d || d.token_hash !== (await sha256(token))) throw new HttpError(404, 'unknown device');
  return d;
}

// ---------- routes ----------
async function subscribe(env, { endpoint }) {
  checkEndpoint(endpoint, env);
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first();
  if (n >= MAX_DEVICES) throw new HttpError(503, 'server full');
  const id = randomId(12), token = randomId(24), now = Date.now();
  const old = await env.DB.prepare('SELECT id FROM devices WHERE endpoint = ?').bind(endpoint).first();
  const stmts = [];
  if (old) stmts.push(env.DB.prepare('DELETE FROM reminders WHERE device = ?').bind(old.id), env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(old.id));
  stmts.push(env.DB.prepare('INSERT INTO devices (id, token_hash, endpoint, created, seen) VALUES (?, ?, ?, ?, ?)').bind(id, await sha256(token), endpoint, now, now));
  await env.DB.batch(stmts);
  return { id, token };
}

async function schedule(env, body) {
  const d = await device(env, body);
  const now = Date.now();
  const times = [...new Set((Array.isArray(body.times) ? body.times : [])
    .filter((t) => Number.isFinite(t) && t > now - 60000 && t < now + 400 * DAY)
    .map((t) => Math.floor(t)))].sort((a, b) => a - b).slice(0, MAX_TIMES);
  const stmts = [
    env.DB.prepare('DELETE FROM reminders WHERE device = ?').bind(d.id),
    env.DB.prepare('UPDATE devices SET seen = ? WHERE id = ?').bind(now, d.id),
    ...times.map((t) => env.DB.prepare('INSERT OR IGNORE INTO reminders (device, at) VALUES (?, ?)').bind(d.id, t)),
  ];
  await env.DB.batch(stmts);
  return { ok: true, count: times.length };
}

async function test(env, body) {
  const d = await device(env, body);
  const status = await push(env, d.endpoint);
  if (status === 404 || status === 410) { await forget(env, d.id); throw new HttpError(410, 'subscription expired'); }
  return { ok: status >= 200 && status < 300, status };
}

async function forget(env, id) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM reminders WHERE device = ?').bind(id),
    env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(id),
  ]);
}

async function unsubscribe(env, body) {
  const d = await device(env, body);
  await forget(env, d.id);
  return { ok: true };
}

// ---------- every minute: send what is due ----------
export async function sendDue(env, now = Date.now()) {
  await init(env);
  const { results } = await env.DB.prepare(
    'SELECT r.device AS device, MAX(r.at) AS at, d.endpoint AS endpoint FROM reminders r JOIN devices d ON d.id = r.device WHERE r.at <= ? GROUP BY r.device LIMIT 300',
  ).bind(now).all();
  let sent = 0;
  await Promise.allSettled(results.map(async (r) => {
    // One push per phone covers everything that came due at once. Skip ones that are hours stale.
    const status = r.at > now - 6 * 3600000 ? await push(env, r.endpoint) : 0;
    if (status === 404 || status === 410) return forget(env, r.device);
    if (status >= 200 && status < 300) sent++;
    await env.DB.prepare('DELETE FROM reminders WHERE device = ? AND at <= ?').bind(r.device, now).run();
  }));
  // Phones not heard from in 120 days are forgotten.
  await env.DB.prepare('DELETE FROM devices WHERE seen < ?').bind(now - 120 * DAY).run();
  return { due: results.length, sent };
}

const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      await init(env);
      if (url.pathname === '/vapid' && req.method === 'GET') return json({ publicKey: (await vapid(env)).publicKey }, 200, cors);
      if (req.method !== 'POST') throw new HttpError(404, 'not found');
      if ((req.headers.get('Content-Length') | 0) > 64000) throw new HttpError(413, 'too large');
      const body = await req.json().catch(() => { throw new HttpError(400, 'bad json'); });
      const route = { '/subscribe': subscribe, '/schedule': schedule, '/test': test, '/unsubscribe': unsubscribe }[url.pathname];
      if (!route) throw new HttpError(404, 'not found');
      return json(await route(env, body || {}), 200, cors);
    } catch (e) {
      return json({ error: e.message }, e.status || 500, cors);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendDue(env));
  },
};
