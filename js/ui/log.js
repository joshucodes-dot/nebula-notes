// The Log: a plain, fast list of your notes for quick scanning.
import { h, icon, liquidMove } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import { noteRow } from './noterow.js';
import { tagColor, startOfDay, DAY_MS } from '../util.js';

let view, content, chipsEl, seg, segBlob, subEl;
let mode = 'recent';
let tag = null;
let system = null; // system id, '__nebula' or null
const LIMIT = 120;
const expanded = new Set();

export function buildLog() {
  subEl = h('div.subtitle');
  segBlob = h('div.seg-blob');
  seg = h('div.seg', segBlob, [['recent', 'Recent'], ['due', 'Comets'], ['systems', 'Systems']].map(([m, label]) =>
    h('button', { dataset: { m }, onclick: () => { mode = m; render(); } }, label)));
  chipsEl = h('div.chips');
  content = h('div');
  view = h('section.view.panel', { id: 'view-log' }, h('div.big-title', 'Log'), subEl, seg, chipsEl, content);
  document.getElementById('app').append(view);
  app.logFilter = ({ system: s = null, tag: t = null } = {}) => { system = s; tag = t; mode = s ? 'recent' : mode; };
}

function placeSeg() {
  const b = seg.querySelector(`[data-m="${mode}"]`);
  seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  if (b.offsetWidth) liquidMove(segBlob, b.offsetLeft, b.offsetWidth);
}

const open = (n) => app.openNote(n.id);

function group(title, notes, key) {
  if (!notes.length) return null;
  const limit = expanded.has(key) ? Infinity : LIMIT;
  const rows = notes.slice(0, limit).map((n) => noteRow(n, { onTap: open }));
  return [
    title ? h('div.group-title', title) : null,
    h('div.group', h('div.rows', rows)),
    notes.length > limit ? h('button.btn.more-btn', { onclick: () => { expanded.add(key); render(); } }, `Show ${notes.length - limit} more`) : null,
  ];
}

export function render() {
  if (!view || app.view !== 'log') return;
  placeSeg();
  let notes = store.notesIn();
  const g = store.currentGalaxy();
  subEl.textContent = `${g?.name || ''} · ${notes.length} note${notes.length === 1 ? '' : 's'}`;

  // filter chips: systems + tags
  const tags = store.allTags().slice(0, 20);
  const chip = (label, on, onclick, color) => h('button.chip', { class: on ? 'on' : '', onclick }, color ? h('i.dot', { style: { '--c': color } }) : null, label);
  const sysName = system === '__nebula' ? 'Nebula' : system ? store.state.systems.get(system)?.name : null;
  chipsEl.replaceChildren(...[
    chip('All', !tag && !system, () => { tag = null; system = null; render(); }),
    system ? chip(sysName || 'System', true, () => { system = null; render(); }) : null,
    ...tags.map(([t, c]) => chip(`#${t} ${c}`, tag === t, () => { tag = tag === t ? null : t; render(); }, tagColor(t)))].filter(Boolean));

  if (tag) notes = notes.filter((n) => store.info(n).tags.includes(tag));
  if (system === '__nebula') notes = notes.filter((n) => !n.systemId);
  else if (system) notes = notes.filter((n) => n.systemId === system);

  const parts = [];
  if (mode === 'recent') {
    const pinned = notes.filter((n) => n.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
    const rest = notes.filter((n) => !n.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
    parts.push(group('North Stars', pinned, 'pinned'), group(pinned.length ? 'Recent' : '', rest, 'recent'));
  } else if (mode === 'due') {
    const now = Date.now();
    const end = startOfDay().getTime() + DAY_MS;
    const live = notes.filter((n) => n.dueAt && !n.doneAt).sort((a, b) => a.dueAt - b.dueAt);
    parts.push(
      group('Overdue', live.filter((n) => n.dueAt < now), 'over'),
      group('Today', live.filter((n) => n.dueAt >= now && n.dueAt < end), 'today'),
      group('Tomorrow', live.filter((n) => n.dueAt >= end && n.dueAt < end + DAY_MS), 'tom'),
      group('This week', live.filter((n) => n.dueAt >= end + DAY_MS && n.dueAt < end + 7 * DAY_MS), 'week'),
      group('Later', live.filter((n) => n.dueAt >= end + 7 * DAY_MS), 'later'),
      group('Caught recently', notes.filter((n) => n.doneAt && n.doneAt > now - 7 * DAY_MS).sort((a, b) => b.doneAt - a.doneAt), 'done'));
    if (!live.length) parts.unshift(h('div.empty', h('div.big', '☄️'), 'No comets right now.', h('br'), 'Give a note a due date and it becomes a comet.'));
  } else {
    parts.push(group('Nebula (Inbox)', notes.filter((n) => !n.systemId).sort((a, b) => b.updatedAt - a.updatedAt), 'neb'));
    for (const s of store.systemsIn()) {
      parts.push(group(s.name, notes.filter((n) => n.systemId === s.id).sort((a, b) => b.updatedAt - a.updatedAt), s.id));
    }
  }
  const flat = parts.flat(Infinity).filter(Boolean);
  if (!flat.length) flat.push(h('div.empty', h('div.big', '🌌'), notes.length ? 'Nothing matches this filter.' : 'No notes yet. Tap + to capture your first one.'));
  content.replaceChildren(...flat);
}

export const hooks = { onShow: () => { render(); view.scrollTop = 0; } };
