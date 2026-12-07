// The glass card that peeks at a tapped star, system, Nebula or black hole.
import { h, icon, KIND_ICON } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import * as actions from './actions.js';
import { editSystem, confirm, toast, actionSheet } from './overlay.js';
import { plain } from '../markdown.js';
import { relTime, formatDue } from '../util.js';
import { NEBULA, BLACKHOLE } from '../galaxy/layout.js';

let card;
export let current = null; // {type, id}

export function buildPreview() {
  card = h('section.glass-thick', { id: 'preview' });
  document.getElementById('app').append(card);
}

const btn = (label, ic, onclick, cls = '') =>
  h('button.btn', { class: cls, onclick }, ic ? h('span', { html: icon(ic), style: { display: 'grid' } }) : null, label);

function frame(kindIcon, color, title, meta, snip, acts) {
  card.replaceChildren(...[
    h('div.ph',
      h('div.kind', { html: icon(kindIcon), style: { '--c': color } }),
      h('div.tt', h('div.title', title), meta ? h('div.meta', meta) : null),
      h('button.close', { html: icon('x'), 'aria-label': 'Close', onclick: () => app.select(null) })),
    snip ? h('div.snip', snip) : null,
    h('div.acts', acts)].filter(Boolean));
  card.classList.add('show');
}

export function showNote(id) {
  const n = store.state.notes.get(id);
  if (!n || !store.isVisible(n)) return hide();
  current = { type: 'note', id };
  const inf = store.info(n);
  const sys = n.systemId ? store.state.systems.get(n.systemId) : null;
  const comet = n.dueAt && !n.doneAt;
  const over = comet && n.dueAt < Date.now();
  const meta = h('span');
  if (comet) meta.append(h('span', { class: over ? 'over' : '' }, (over ? 'Overdue · ' : '☄ ') + formatDue(n.dueAt)), ' · ');
  meta.append(`${sys ? sys.name : 'Nebula'} · ${relTime(n.updatedAt)}`);
  if (inf.checklist.total) meta.append(` · ${inf.checklist.done}/${inf.checklist.total} done`);
  if (n.locked) meta.append(' · Dark Matter');
  const { body } = store.textOf(n);
  frame(n.pinned ? 'pin' : KIND_ICON[inf.kind], inf.color, inf.title, meta, plain(body, 160), [
    btn('Open', 'open', (e) => { const r = e.currentTarget.getBoundingClientRect(); app.openNote(id, { from: app.galaxy.screenPos(id) }); }, 'primary'),
    comet ? btn('Done', 'check', () => actions.complete(id)) : btn(n.pinned ? 'Unpin' : 'Pin', 'pin', () => actions.pin(id)),
    btn(comet ? 'Due' : 'Remind', 'comet', () => actions.remind(id)),
    btn('Move', 'orbit', () => actions.move(id)),
    h('button.btn.icon', { html: icon('more'), 'aria-label': 'More', onclick: () => actions.menu(id) }),
  ]);
}

export function showSystem(id) {
  const s = store.state.systems.get(id);
  if (!s) return hide();
  current = { type: 'system', id };
  const count = store.notesIn().filter((n) => n.systemId === id).length;
  frame('sun', s.color, s.name, `Star system · ${count} note${count === 1 ? '' : 's'}`, null, [
    btn('New note here', 'plus', () => app.capture({ systemId: id }), 'primary'),
    btn('List', 'log', () => { app.logFilter?.({ system: id }); app.show('log'); }),
    btn('Edit', 'edit', async () => { await editSystem(s); showSystem(id); }),
    h('button.btn.icon', { html: icon('more'), onclick: () => systemMenu(id) }),
  ]);
}

export async function systemMenu(id) {
  const s = store.state.systems.get(id);
  const v = await actionSheet({ title: s.name, items: [
    { label: 'New note here', icon: 'plus', value: 'new' },
    { label: 'Rename or recolor', icon: 'edit', value: 'edit' },
    s.manual ? { label: 'Let it find its own place', icon: 'orbit', value: 'auto' } : null,
    'sep',
    { label: 'Delete star system', icon: 'trash', value: 'del', danger: true },
  ] });
  if (v === 'new') app.capture({ systemId: id });
  if (v === 'edit') editSystem(s);
  if (v === 'auto') store.updateSystem(id, { manual: false });
  if (v === 'del' && await confirm(`Delete “${s.name}”?`, 'Its notes are kept and drift back into the Nebula.', 'Delete', true)) {
    await store.deleteSystem(id);
    hide();
    toast('Star system collapsed — notes are in the Nebula');
  }
}

export function showNebula() {
  current = { type: 'nebula' };
  const n = store.notesIn().filter((x) => !x.systemId && !(x.dueAt && !x.doneAt)).length;
  frame('sparkle', '#c3a6ff', 'Nebula · Inbox', `${n} unsorted note${n === 1 ? '' : 's'}`,
    'Quick notes land here. Long-press one and drag it onto a star system to file it.', [
      btn('Quick note', 'plus', () => app.capture({}), 'primary'),
      btn('List them', 'log', () => { app.logFilter?.({ system: '__nebula' }); app.show('log'); }),
    ]);
  app.galaxy.focusPoint(NEBULA.x, NEBULA.y, Math.max(app.galaxy.cam.scale, 0.75), 80);
}

export function showBlackHole() {
  current = { type: 'blackhole' };
  const n = store.archived().filter((x) => x.galaxyId === store.state.app.currentGalaxyId).length;
  frame('archive', '#ff9a5c', 'Black hole · Archive', `${n} archived note${n === 1 ? '' : 's'}`,
    'Drag a note in to archive it. Nothing is lost — you can pull notes back out.', [
      btn('Open archive', 'open', () => { app.openArchive?.(); }, 'primary'),
    ]);
  app.galaxy.focusPoint(BLACKHOLE.x, BLACKHOLE.y, Math.max(app.galaxy.cam.scale, 0.8), 80);
}

export function hide() {
  current = null;
  card?.classList.remove('show');
}

export function refresh() {
  if (!current) return;
  if (current.type === 'note') showNote(current.id);
  else if (current.type === 'system') showSystem(current.id);
}
