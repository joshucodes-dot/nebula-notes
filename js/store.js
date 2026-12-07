// App state: galaxies, star systems, notes, settings. Kept in memory, persisted to IndexedDB.
import * as db from './db.js';
import { uid, dayKey, tagColor, DEFAULT_STAR, SYSTEM_COLORS, DAY_MS, wordCount, debounce } from './util.js';
import { encryptText, decryptText } from './features/crypto.js';

// ---------- events ----------
const listeners = new Map();
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}
export function emit(evt, data) {
  listeners.get(evt)?.forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });
  if (evt !== 'any') listeners.get('any')?.forEach((fn) => fn(evt, data));
}

// ---------- state ----------
export const DEFAULT_SETTINGS = {
  theme: 'deep',        // deep | aurora | mars | daylight
  glass: 'liquid',      // liquid | frosted | solid
  tilt: false,          // glass highlight follows phone tilt
  lowPower: false,
  quality: 'auto',      // graphics: auto | high | balanced | battery
  motion: true,         // gentle ambient motion when idle
  ambient: false,       // space hum
  backupReminder: true,
};

export const state = {
  galaxies: new Map(),
  systems: new Map(),
  notes: new Map(),
  attachments: new Map(),   // id -> {id, noteId, kind, mime, blob, thumb}
  thumbs: new Map(),        // attachment id -> ImageBitmap (photo planets)
  settings: { ...DEFAULT_SETTINGS },
  stats: { days: {} },
  templates: [],
  constellations: [],       // {id, name, anchorId}
  app: { currentGalaxyId: null, onboarded: false, lastBackupAt: 0, backupNagAt: 0, shootingDay: '', camera: {} },
  vault: null,              // {salt, verifier} when Dark Matter is set up
  darkKey: null,            // CryptoKey while unlocked (memory only)
  revealed: new Map(),      // id -> {title, body} for unlocked dark notes
};

// ---------- text parsing ----------
export const CHECK_RE = /^(\s*)(?:[-*+•]\s+)?\[( |x|X)?\]\s?(.*)$/;
const TAG_RE = /(^|[\s(,])#([\p{L}\p{N}][\p{L}\p{N}_\-/]*)/gu;
const TRAILING_TAGS = /(?:\s+#[\p{L}\p{N}][\p{L}\p{N}_\-/]*)+\s*$/u;
const LINK_RE = /\[\[([^\[\]\n]{1,120})\]\]/g;

export function parseTags(text) {
  const out = new Set();
  for (const m of text.matchAll(TAG_RE)) if (!/^\d+$/.test(m[2])) out.add(m[2].toLowerCase());
  return [...out];
}
export function parseLinks(text) {
  const out = new Set();
  for (const m of text.matchAll(LINK_RE)) out.add(m[1].trim().toLowerCase());
  return [...out];
}
export function parseChecklist(body) {
  const items = [];
  let inCode = false;
  body.split('\n').forEach((line, i) => {
    if (line.trim().startsWith('```')) inCode = !inCode;
    if (inCode) return;
    const m = line.match(CHECK_RE);
    if (m) items.push({ line: i, done: (m[2] || '').toLowerCase() === 'x', text: m[3] });
  });
  return { items, total: items.length, done: items.filter((x) => x.done).length };
}

// Text of a note (decrypted for unlocked Dark Matter notes)
export function textOf(note) {
  if (note.locked) return state.revealed.get(note.id) || { title: '', body: '' };
  return { title: note.title, body: note.body };
}
export const displayTitle = (note) => {
  const { title, body } = textOf(note);
  if (title.trim()) return title.replace(TRAILING_TAGS, '').trim() || title.trim();
  const first = body.split('\n').find((l) => l.trim());
  if (first) return first.replace(/^#+\s*/, '').replace(CHECK_RE, '$3').slice(0, 60);
  if (note.attachment?.kind === 'audio') return 'Voice memo';
  if (note.attachment?.kind === 'image') return 'Photo';
  return 'Untitled';
};

// Derived info per note, cached by update time.
const derivedCache = new Map();
export function info(note) {
  const key = note.updatedAt + ':' + (note.locked ? (state.revealed.has(note.id) ? 'r' : 'l') : 'p');
  const c = derivedCache.get(note.id);
  if (c && c.key === key) return c.val;
  const { title, body } = textOf(note);
  const all = title + '\n' + body;
  const tags = parseTags(all);
  const checklist = parseChecklist(body);
  const words = wordCount(body) + wordCount(title);
  let kind = 'star';
  if (note.dueAt && !note.doneAt) kind = 'comet';
  else if (note.attachment?.kind === 'audio') kind = 'pulsar';
  else if (note.attachment?.kind === 'image') kind = 'photo';
  else if (checklist.total) kind = 'planet';
  const val = {
    title: displayTitle(note), tags, links: parseLinks(all), checklist, words, kind,
    color: tags.length ? tagColor(tags[0]) : DEFAULT_STAR,
    size: 4.5 + Math.min(9, Math.sqrt(words) * 0.85),
  };
  derivedCache.set(note.id, { key, val });
  return val;
}

// Brightness 0.3..1 from how recently the note was touched ("old notes fade")
export function brightness(note) {
  const age = Date.now() - Math.max(note.updatedAt, note.openedAt || 0);
  if (age < DAY_MS) return 1;
  if (age < 7 * DAY_MS) return 0.88;
  if (age < 30 * DAY_MS) return 0.7;
  if (age < 180 * DAY_MS) return 0.5;
  return 0.34;
}

// ---------- queries ----------
export const currentGalaxy = () => state.galaxies.get(state.app.currentGalaxyId);
export const isVisible = (n) => !n.deletedAt && !n.archivedAt && (!n.locked || !!state.darkKey);

export function notesIn(galaxyId = state.app.currentGalaxyId, { includeHidden = false } = {}) {
  const out = [];
  for (const n of state.notes.values()) if (n.galaxyId === galaxyId && (includeHidden || isVisible(n))) out.push(n);
  return out;
}
export function systemsIn(galaxyId = state.app.currentGalaxyId) {
  return [...state.systems.values()].filter((s) => s.galaxyId === galaxyId).sort((a, b) => a.createdAt - b.createdAt);
}
export const archived = () => [...state.notes.values()].filter((n) => n.archivedAt && !n.deletedAt).sort((a, b) => b.archivedAt - a.archivedAt);
export const trashed = () => [...state.notes.values()].filter((n) => n.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);

// Resolve a [[link]] title to a note id (same galaxy first)
export function resolveLink(titleLower, galaxyId = state.app.currentGalaxyId) {
  let fallback = null;
  for (const n of state.notes.values()) {
    if (!isVisible(n)) continue;
    if (info(n).title.toLowerCase() === titleLower) {
      if (n.galaxyId === galaxyId) return n;
      fallback ||= n;
    }
  }
  return fallback;
}
export function backlinks(note) {
  const t = info(note).title.toLowerCase();
  return notesIn(note.galaxyId).filter((n) => n.id !== note.id && info(n).links.includes(t));
}
// Link edges between visible notes in a galaxy: [[aId, bId], ...]
export function linkEdges(galaxyId = state.app.currentGalaxyId) {
  const notes = notesIn(galaxyId);
  const byTitle = new Map();
  for (const n of notes) byTitle.set(info(n).title.toLowerCase(), n.id);
  const seen = new Set();
  const edges = [];
  for (const n of notes) {
    for (const l of info(n).links) {
      const target = byTitle.get(l);
      if (!target || target === n.id) continue;
      const k = n.id < target ? n.id + '|' + target : target + '|' + n.id;
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push([n.id, target]);
    }
  }
  return edges;
}
export function allTags(galaxyId = state.app.currentGalaxyId) {
  const counts = new Map();
  for (const n of notesIn(galaxyId)) for (const t of info(n).tags) counts.set(t, (counts.get(t) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

// ---------- search ----------
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function fuzzy(term, text) {
  // subsequence match, allowing typos-by-skipping; returns true if all chars appear in order
  let i = 0;
  for (const ch of text) if (ch === term[i] && ++i === term.length) return true;
  return false;
}
export function search(query, galaxyId = state.app.currentGalaxyId) {
  const filters = { tag: [], type: [], due: null, in: null, is: [] };
  const terms = [];
  for (const raw of query.trim().split(/\s+/).filter(Boolean)) {
    const m = raw.match(/^(tag|type|due|in|is):(.+)$/i);
    if (m) {
      const k = m[1].toLowerCase(), v = m[2].toLowerCase();
      if (k === 'tag') filters.tag.push(v.replace(/^#/, ''));
      else if (k === 'type') filters.type.push(v);
      else if (k === 'is') filters.is.push(v);
      else filters[k] = v;
    } else if (raw.startsWith('#') && raw.length > 1) filters.tag.push(raw.slice(1).toLowerCase());
    else terms.push(norm(raw));
  }
  const typeMap = { note: 'star', star: 'star', checklist: 'planet', planet: 'planet', comet: 'comet', reminder: 'comet', task: 'comet', voice: 'pulsar', pulsar: 'pulsar', photo: 'photo', image: 'photo' };
  const wantArchived = filters.is.includes('archived');
  const pool = [...state.notes.values()].filter((n) =>
    n.galaxyId === galaxyId && !n.deletedAt && (!n.locked || state.darkKey) && (wantArchived ? n.archivedAt : !n.archivedAt));
  const now = Date.now();
  const endToday = new Date(); endToday.setHours(23, 59, 59, 999);
  const results = [];
  for (const n of pool) {
    const inf = info(n);
    if (filters.tag.length && !filters.tag.every((t) => inf.tags.some((x) => x.startsWith(t)))) continue;
    if (filters.type.length && !filters.type.some((t) => typeMap[t] === inf.kind)) continue;
    if (filters.is.includes('pinned') && !n.pinned) continue;
    if (filters.is.includes('locked') && !n.locked) continue;
    if (filters.is.includes('done') && !n.doneAt) continue;
    if (filters.due) {
      if (!n.dueAt || n.doneAt) continue;
      const d = filters.due;
      if (d === 'overdue' && n.dueAt >= now) continue;
      if (d === 'today' && n.dueAt > endToday.getTime()) continue;
      if (d === 'tomorrow' && (n.dueAt <= endToday.getTime() || n.dueAt > endToday.getTime() + DAY_MS)) continue;
      if (d === 'week' && n.dueAt > now + 7 * DAY_MS) continue;
    }
    if (filters.in) {
      const sys = n.systemId ? state.systems.get(n.systemId) : null;
      const name = sys ? norm(sys.name) : 'nebula inbox';
      if (!name.includes(norm(filters.in))) continue;
    }
    const { title, body } = textOf(n);
    const T = norm(inf.title), B = norm(body), G = inf.tags.join(' ');
    let score = 0, ok = true;
    for (const t of terms) {
      if (T.includes(t)) score += T.startsWith(t) ? 14 : 10;
      else if (G.includes(t)) score += 6;
      else if (B.includes(t)) score += 3;
      else if (t.length >= 3 && fuzzy(t, T)) score += 1;
      else { ok = false; break; }
    }
    if (!ok) continue;
    if (!terms.length) score = 1;
    score += (n.pinned ? 2 : 0) + Math.max(0, 2 - (now - n.updatedAt) / (30 * DAY_MS));
    let snippet = '';
    const flat = body.replace(/\*\*|__|~~|`/g, '').replace(/\s+/g, ' ').trim();
    if (terms.length) {
      const idx = norm(flat).indexOf(terms[0]);
      if (idx >= 0) snippet = (idx > 30 ? '…' : '') + flat.slice(Math.max(0, idx - 30), idx + 70);
    }
    if (!snippet) snippet = flat.slice(0, 90);
    results.push({ note: n, score, snippet, title });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 80);
}

// ---------- persistence ----------
const dirty = new Set();
async function persistNote(n) {
  if (n.locked && state.darkKey && state.revealed.has(n.id)) {
    const r = state.revealed.get(n.id);
    n.cipher = await encryptText(state.darkKey, JSON.stringify(r));
    n.title = ''; n.body = '';
  }
  await db.put('notes', n);
}
export async function flush() {
  const ids = [...dirty];
  dirty.clear();
  for (const id of ids) {
    const n = state.notes.get(id);
    if (n) await persistNote(n).catch((e) => console.error('save failed', e));
  }
}
const scheduleFlush = debounce(flush, 450);
function touch(n, persist) {
  dirty.add(n.id);
  if (persist === 'now') scheduleFlush.flush(); else scheduleFlush();
}
const saveStatsSoon = debounce(() => db.setMeta('stats', state.stats), 800);
export function saveMeta(key) { return db.setMeta(key, state[key]); }

// ---------- notes ----------
export function createNote(p = {}) {
  const now = Date.now();
  const n = {
    id: uid(), galaxyId: p.galaxyId || state.app.currentGalaxyId, systemId: p.systemId ?? null,
    title: p.title || '', body: p.body || '', pinned: !!p.pinned, dueAt: p.dueAt || null, doneAt: null,
    attachment: p.attachment || null, daily: p.daily || null,
    createdAt: p.createdAt || now, updatedAt: p.updatedAt || now, openedAt: p.openedAt || now,
    archivedAt: null, deletedAt: null, locked: false, cipher: null,
  };
  state.notes.set(n.id, n);
  touch(n, 'now');
  if (!p.quiet) recordActivity('w');
  emit('notes', [n.id]);
  return n;
}

export function updateNote(id, patch, { persist = 'soon', silent = false, bump = true } = {}) {
  const n = state.notes.get(id);
  if (!n) return null;
  if (n.locked && ('title' in patch || 'body' in patch)) {
    const r = { ...textOf(n) };
    if ('title' in patch) r.title = patch.title;
    if ('body' in patch) r.body = patch.body;
    state.revealed.set(id, r);
    const { title, body, ...rest } = patch;
    patch = rest;
  }
  Object.assign(n, patch);
  if (bump) n.updatedAt = Date.now();
  touch(n, persist);
  if (!silent) emit('notes', [id]);
  return n;
}

let lastWriteDay = '';
export function noteEdited(id) {
  // count at most one "write" per note per day for streaks
  const k = dayKey() + id;
  if (k !== lastWriteDay) { lastWriteDay = k; recordActivity('w'); }
}

export const markOpened = (id) => updateNote(id, { openedAt: Date.now() }, { bump: false, silent: true });
export const snapshot = (id) => structuredClone(state.notes.get(id));
export function restoreSnapshot(snap) {
  state.notes.set(snap.id, snap);
  touch(snap, 'now');
  emit('notes', [snap.id]);
}

export const togglePin = (id) => updateNote(id, { pinned: !state.notes.get(id).pinned }, { bump: false });
export const archiveNote = (id) => updateNote(id, { archivedAt: Date.now(), pinned: false }, { bump: false, persist: 'now' });
export const unarchiveNote = (id) => updateNote(id, { archivedAt: null }, { bump: false, persist: 'now' });
export const trashNote = (id) => updateNote(id, { deletedAt: Date.now() }, { bump: false, persist: 'now' });
export const restoreNote = (id) => updateNote(id, { deletedAt: null, archivedAt: null }, { bump: false, persist: 'now' });
export const moveNote = (id, systemId) => updateNote(id, { systemId }, { bump: false, persist: 'now' });
export const setDue = (id, dueAt) => updateNote(id, { dueAt, doneAt: null }, { persist: 'now' });
export function completeComet(id) {
  recordActivity('t');
  return updateNote(id, { doneAt: Date.now() }, { persist: 'now' });
}

export function toggleCheck(id, line) {
  const n = state.notes.get(id);
  const { body } = textOf(n);
  const lines = body.split('\n');
  const m = lines[line]?.match(CHECK_RE);
  if (!m) return;
  const done = (m[2] || '').toLowerCase() === 'x';
  lines[line] = lines[line].replace(/\[( |x|X)?\]/, done ? '[ ]' : '[x]');
  if (!done) recordActivity('t');
  updateNote(id, { body: lines.join('\n') }, { persist: 'now' });
  return !done;
}

export async function deleteForever(id) {
  const n = state.notes.get(id);
  if (!n) return;
  state.notes.delete(id);
  derivedCache.delete(id);
  state.revealed.delete(id);
  await db.del('notes', id);
  if (n.attachment) await removeAttachment(n.attachment.id);
  emit('notes', [id]);
}
export async function emptyTrash() {
  for (const n of trashed()) await deleteForever(n.id);
}

// ---------- attachments ----------
export async function addAttachment(att) {
  const a = { id: uid(), ...att };
  state.attachments.set(a.id, a);
  await db.put('attachments', a);
  if (a.kind === 'image' && a.thumb) {
    try { state.thumbs.set(a.id, await createImageBitmap(a.thumb)); } catch {}
  }
  return a;
}
export async function removeAttachment(id) {
  state.attachments.delete(id);
  state.thumbs.get(id)?.close?.();
  state.thumbs.delete(id);
  await db.del('attachments', id);
}

// ---------- systems & galaxies ----------
export function createSystem(name, { galaxyId = state.app.currentGalaxyId, color } = {}) {
  const count = systemsIn(galaxyId).length;
  const s = { id: uid(), galaxyId, name: name || 'New system', color: color || SYSTEM_COLORS[count % SYSTEM_COLORS.length], x: 0, y: 0, manual: false, createdAt: Date.now() };
  state.systems.set(s.id, s);
  db.put('systems', s);
  emit('systems', [s.id]);
  return s;
}
export function updateSystem(id, patch) {
  const s = state.systems.get(id);
  Object.assign(s, patch);
  db.put('systems', s);
  emit('systems', [id]);
  return s;
}
export async function deleteSystem(id) {
  for (const n of state.notes.values()) if (n.systemId === id) updateNote(n.id, { systemId: null }, { bump: false, silent: true });
  state.systems.delete(id);
  await db.del('systems', id);
  emit('systems', [id]);
  emit('notes', []);
}
export function systemByName(name, galaxyId = state.app.currentGalaxyId) {
  return systemsIn(galaxyId).find((s) => s.name.toLowerCase() === name.toLowerCase());
}

export function createGalaxy(name) {
  const g = { id: uid(), name: name || 'New galaxy', createdAt: Date.now() };
  state.galaxies.set(g.id, g);
  db.put('galaxies', g);
  emit('galaxies', [g.id]);
  return g;
}
export function renameGalaxy(id, name) {
  const g = state.galaxies.get(id);
  g.name = name;
  db.put('galaxies', g);
  emit('galaxies', [id]);
}
export async function deleteGalaxy(id) {
  if (state.galaxies.size <= 1) return false;
  for (const n of [...state.notes.values()]) if (n.galaxyId === id) await deleteForever(n.id);
  for (const s of [...state.systems.values()]) if (s.galaxyId === id) { state.systems.delete(s.id); await db.del('systems', s.id); }
  state.galaxies.delete(id);
  await db.del('galaxies', id);
  if (state.app.currentGalaxyId === id) setCurrentGalaxy([...state.galaxies.keys()][0]);
  emit('galaxies', [id]);
  return true;
}
export function setCurrentGalaxy(id) {
  state.app.currentGalaxyId = id;
  saveMeta('app');
  emit('galaxy-switch', id);
}

// ---------- daily note ----------
export function dailyNote(galaxyId = state.app.currentGalaxyId) {
  const key = dayKey();
  for (const n of state.notes.values()) if (n.daily === key && n.galaxyId === galaxyId && !n.deletedAt) {
    if (n.archivedAt) unarchiveNote(n.id);
    return n;
  }
  const sys = systemByName('Journal', galaxyId) || createSystem('Journal', { galaxyId, color: '#c3a6ff' });
  const d = new Date();
  const title = d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  return createNote({ galaxyId, systemId: sys.id, daily: key, title, body: '**Highlights**\n- \n\n**Grateful for**\n- \n\n**Tomorrow**\n- [ ] ' });
}

// ---------- settings, stats, templates ----------
export function setSetting(key, value) {
  state.settings[key] = value;
  db.setMeta('settings', state.settings);
  emit('settings', key);
}
export function recordActivity(kind) {
  const k = dayKey();
  const d = (state.stats.days[k] ||= { w: 0, t: 0 });
  d[kind]++;
  saveStatsSoon();
  emit('stats');
}
export function streak() {
  let s = 0;
  const d = new Date();
  if (!state.stats.days[dayKey(d)]?.w) d.setDate(d.getDate() - 1); // today not written yet: count from yesterday
  while (state.stats.days[dayKey(d)]?.w) { s++; d.setDate(d.getDate() - 1); }
  return s;
}
export function weekStats() {
  let w = 0, t = 0;
  const d = new Date();
  for (let i = 0; i < 7; i++) {
    const x = state.stats.days[dayKey(d)];
    if (x) { w += x.w; t += x.t; }
    d.setDate(d.getDate() - 1);
  }
  const weekAgo = Date.now() - 7 * DAY_MS;
  const created = [...state.notes.values()].filter((n) => !n.deletedAt && n.createdAt > weekAgo).length;
  return { writes: w, tasks: t, created };
}
export function saveTemplates() { db.setMeta('templates', state.templates); emit('templates'); }
export function saveConstellations() { db.setMeta('constellations', state.constellations); emit('notes', []); }

// ---------- Dark Matter ----------
export async function lockNote(id) {
  const n = state.notes.get(id);
  if (!state.darkKey || n.locked || n.attachment) return false;
  state.revealed.set(id, { title: n.title, body: n.body });
  n.locked = true;
  n.pinned = false;
  n.updatedAt = Date.now();
  await persistNote(n);
  emit('notes', [id]);
  return true;
}
export async function unlockNotePermanently(id) {
  const n = state.notes.get(id);
  if (!n.locked || !state.revealed.has(id)) return false;
  const r = state.revealed.get(id);
  Object.assign(n, { locked: false, cipher: null, title: r.title, body: r.body, updatedAt: Date.now() });
  state.revealed.delete(id);
  await db.put('notes', n);
  emit('notes', [id]);
  return true;
}
export async function openVault(key) {
  state.darkKey = key;
  for (const n of state.notes.values()) {
    if (n.locked && n.cipher) {
      try { state.revealed.set(n.id, JSON.parse(await decryptText(key, n.cipher))); }
      catch (e) { console.error('decrypt failed', n.id, e); }
    }
  }
  emit('notes', []);
  emit('vault', true);
}
export async function closeVault() {
  await flush();
  state.darkKey = null;
  state.revealed.clear();
  emit('notes', []);
  emit('vault', false);
}

// ---------- boot ----------
export async function load() {
  const [galaxies, systems, notes, attachments] = await Promise.all(['galaxies', 'systems', 'notes', 'attachments'].map(db.getAll));
  galaxies.forEach((g) => state.galaxies.set(g.id, g));
  systems.forEach((s) => state.systems.set(s.id, s));
  notes.forEach((n) => state.notes.set(n.id, n));
  attachments.forEach((a) => state.attachments.set(a.id, a));
  state.settings = { ...DEFAULT_SETTINGS, ...(await db.getMeta('settings', {})) };
  state.stats = await db.getMeta('stats', { days: {} });
  state.templates = await db.getMeta('templates', []);
  state.constellations = await db.getMeta('constellations', []);
  state.app = { ...state.app, ...(await db.getMeta('app', {})) };
  state.vault = await db.getMeta('vault', null);

  let fresh = false;
  if (!state.galaxies.size) {
    const g = createGalaxy('Personal');
    state.app.currentGalaxyId = g.id;
    saveMeta('app');
    fresh = true;
  }
  if (!state.galaxies.has(state.app.currentGalaxyId)) state.app.currentGalaxyId = [...state.galaxies.keys()][0];

  // Stardust: delete notes trashed more than 30 days ago
  const cutoff = Date.now() - 30 * DAY_MS;
  for (const n of [...state.notes.values()]) if (n.deletedAt && n.deletedAt < cutoff) await deleteForever(n.id);

  // Decode photo thumbnails for photo planets
  await Promise.all([...state.attachments.values()].filter((a) => a.kind === 'image' && a.thumb).map(async (a) => {
    try { state.thumbs.set(a.id, await createImageBitmap(a.thumb)); } catch {}
  }));
  return { fresh };
}

export function setVault(v) { state.vault = v; db.setMeta('vault', v); }
