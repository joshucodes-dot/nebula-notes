// Telescope: search everything. Matching stars light up in the galaxy and the view frames them.
import { h, icon } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import { noteRow } from './noterow.js';
import { debounce } from '../util.js';

let view, input, results, clearBtn;

export function buildTelescope() {
  input = h('input', { type: 'search', placeholder: 'Search your galaxy', autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'Search' });
  clearBtn = h('button.clear', { html: icon('x'), 'aria-label': 'Clear', hidden: true, onclick: () => { input.value = ''; run(); input.focus(); } });
  results = h('div.results.glass-thick');
  view = h('section.view', { id: 'view-search' },
    h('div.search-top', h('div.search-field.glass', h('span', { html: icon('search'), style: { display: 'grid', opacity: '.6' } }), input, clearBtn)),
    results);
  document.getElementById('app').append(view);
  input.addEventListener('input', () => { clearBtn.hidden = !input.value; runSoon(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') app.show('galaxy'); });
  app.search = (q) => { input.value = q; app.show('search'); run(); };
}

const hint = () => h('div.hint',
  'Search titles, text and tags. Filters you can add:', h('br'),
  ...['#tag', 'type:comet', 'type:checklist', 'type:voice', 'type:photo', 'due:today', 'due:week', 'due:overdue', 'in:work', 'is:pinned', 'is:archived'].flatMap((c) => [h('code', c), ' ']));

const runSoon = debounce(() => run(), 130);
const fitSoon = debounce((ids) => {
  if (app.view !== 'search' || !ids.length) return;
  const r = results.getBoundingClientRect();
  app.galaxy.fitBodies(ids, { top: Math.min(r.bottom, window.innerHeight * 0.6) + 20, bottom: 110 });
}, 450);

function run() {
  const q = input.value.trim();
  if (!q) {
    results.replaceChildren(hint());
    app.galaxy.highlight = null;
    app.galaxy.invalidate();
    return;
  }
  const res = store.search(q);
  const terms = q.split(/\s+/).filter((t) => !t.includes(':') && !t.startsWith('#'));
  app.galaxy.highlight = new Set(res.map((r) => r.note.id));
  app.galaxy.invalidate();
  if (!res.length) { results.replaceChildren(h('div.hint', `No stars match “${q}”.`)); return; }
  results.replaceChildren(
    h('div.hint', { style: { padding: '6px 12px 2px' } }, `${res.length} match${res.length === 1 ? '' : 'es'} · tap to fly there`),
    ...res.map((r) => noteRow(r.note, {
      swipe: false, highlight: terms, snippet: r.snippet,
      onTap: (n) => { input.blur(); app.locate(n.id); },
      extra: h('span.go', { html: icon('open'), role: 'button', 'aria-label': 'Open', onclick: (e) => { e.stopPropagation(); app.openNote(r.note.id); } }),
    })));
  fitSoon(res.slice(0, 40).map((r) => r.note.id));
}

export const hooks = {
  onShow: () => {
    run();
    input.focus({ preventScroll: true });
  },
  onHide: () => {
    input.blur();
    if (app.galaxy) { app.galaxy.highlight = null; app.galaxy.invalidate(); }
  },
};
