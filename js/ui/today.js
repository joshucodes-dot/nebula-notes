// The Today card on the galaxy: comets due, pinned North Stars, recent notes and your mission log.
import { h, icon } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import * as actions from './actions.js';
import { formatTime, formatDue, relTime, startOfDay, DAY_MS, haptic } from '../util.js';

let card, countEl, inner;

export function buildToday() {
  countEl = h('span.count');
  inner = h('div.inner');
  card = h('section.glass-thick', { id: 'today' },
    h('button.head', { onclick: () => toggle() }, h('i.sun-dot'), h('span', 'Today'), countEl, h('span.chev', { html: icon('down') })),
    h('div.body-wrap', h('div.body', inner)));
  document.getElementById('app').append(card);
}

export function toggle(open = !card.classList.contains('open')) {
  card.classList.toggle('open', open);
  if (open) render();
  setTimeout(() => app.updateLens?.(), 420);
}
export const collapse = () => card?.classList.contains('open') && toggle(false);

function row(n, { comet } = {}) {
  const inf = store.info(n);
  const over = n.dueAt && n.dueAt < Date.now();
  return h('div.mini-row', { role: 'button', onclick: () => { toggle(false); app.select(n.id, { fly: true }); } },
    comet
      ? h('button.check-btn', { html: icon('check'), 'aria-label': 'Mark done', onclick: (e) => { e.stopPropagation(); e.currentTarget.classList.add('done'); haptic(10); setTimeout(() => actions.complete(n.id), 280); } })
      : h('i.dot', { style: { '--c': inf.color } }),
    h('span.t', inf.title),
    comet ? h('span.m', { class: over ? 'over' : '' }, over ? 'Overdue' : formatTime(n.dueAt)) : h('span.m', relTime(n.updatedAt)));
}

export function render() {
  if (!card) return;
  const notes = store.notesIn();
  const endToday = startOfDay().getTime() + DAY_MS;
  const due = notes.filter((n) => n.dueAt && !n.doneAt && n.dueAt < endToday).sort((a, b) => a.dueAt - b.dueAt);
  const soon = notes.filter((n) => n.dueAt && !n.doneAt && n.dueAt >= endToday && n.dueAt < endToday + 2 * DAY_MS).sort((a, b) => a.dueAt - b.dueAt);
  const pinned = notes.filter((n) => n.pinned);
  const shown = new Set([...due, ...soon, ...pinned].map((n) => n.id));
  const recent = notes.filter((n) => !shown.has(n.id) && !(n.dueAt && !n.doneAt)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
  const overdue = due.filter((n) => n.dueAt < Date.now()).length;
  countEl.textContent = due.length ? `· ${due.length} due${overdue ? `, ${overdue} late` : ''}` : pinned.length ? `· ${pinned.length} pinned` : '· all clear';
  if (!card.classList.contains('open')) return; // collapsed: only the count is visible

  const kids = [];
  if (due.length) kids.push(h('div.section-label', 'Comets today'), ...due.map((n) => row(n, { comet: true })));
  if (soon.length) kids.push(h('div.section-label', 'Coming up'), ...soon.map((n) => {
    const r = row(n, { comet: true });
    r.querySelector('.m').textContent = formatDue(n.dueAt);
    return r;
  }));
  if (pinned.length) kids.push(h('div.section-label', 'North Stars'), ...pinned.map((n) => row(n)));
  if (recent.length) kids.push(h('div.section-label', 'Recent'), ...recent.map((n) => row(n)));
  if (!notes.length) kids.push(h('div.empty', { style: { padding: '16px' } }, 'Your galaxy is empty. Tap + to make your first star.'));

  const ws = store.weekStats();
  kids.push(h('div.section-label', 'Mission log'), h('div.stats',
    h('div.stat', h('b', String(store.streak())), h('span', 'day streak')),
    h('div.stat', h('b', String(ws.created)), h('span', 'new this week')),
    h('div.stat', h('b', String(ws.tasks)), h('span', 'tasks done'))));
  kids.push(h('div.today-actions',
    h('button.btn', { onclick: () => { toggle(false); app.openNote(store.dailyNote().id, { edit: true }); } }, h('span', { html: icon('moon'), style: { display: 'grid' } }), 'Daily log'),
    h('button.btn', { onclick: () => { toggle(false); app.galaxy.focusPoint(0, 0, 0.9, 0); } }, h('span', { html: icon('sun'), style: { display: 'grid' } }), 'Fly to the Sun')));
  inner.replaceChildren(...kids);
}
