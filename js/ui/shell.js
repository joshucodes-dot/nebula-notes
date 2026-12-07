// App chrome: Liquid Glass dock, + button, top bar, view switching and lens regions.
import { h, icon, $, $$, liquidMove } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import { actionSheet, prompt, toast, confirm } from './overlay.js';
import { haptic } from '../util.js';

const TABS = [
  ['galaxy', 'Galaxy', 'galaxy'],
  ['log', 'Log', 'log'],
  ['search', 'Telescope', 'telescope'],
  ['settings', 'Settings', 'settings'],
];
export const hooks = {}; // view -> { onShow, onHide }
let dock, blob, fab, topbar, gswLabel, gravityBtn;

export function buildShell() {
  // Top bar: galaxy switcher + tools
  gswLabel = h('span.label', 'Personal');
  const gsw = h('button.pill.glass.press', { id: 'galaxy-switch', onclick: galaxyMenu, 'aria-label': 'Switch galaxy' },
    h('span', { html: icon('galaxy'), style: { display: 'grid' } }), gswLabel, h('span', { html: icon('down'), style: { display: 'grid', opacity: '.6' } }));
  gravityBtn = h('button', { html: icon('gravity'), 'aria-label': 'Gravity', title: 'Gravity', onclick: () => { app.collapseToday?.(); toggleGravity(); } });
  const tools = h('div.capsule.glass', { id: 'tools' },
    h('button', { html: icon('timewarp'), 'aria-label': 'Time Warp', title: 'Time Warp', onclick: () => { app.collapseToday?.(); app.timeWarp?.(); } }),
    gravityBtn,
    h('button', { html: icon('target'), 'aria-label': 'Show whole galaxy', title: 'Show whole galaxy', onclick: () => { app.select(null); app.collapseToday?.(); app.galaxy.fitAll(); } }));
  topbar = h('header', { id: 'topbar' }, gsw, tools);

  // Dock
  blob = h('div.blob');
  dock = h('nav.glass', { id: 'dock' }, blob, TABS.map(([view, label, ic]) =>
    h('button.tab', { dataset: { view }, onclick: () => { haptic(5); app.show(view === app.view && view !== 'galaxy' ? 'galaxy' : view); } },
      h('span', { html: icon(ic), style: { display: 'grid' } }), h('span', label))));
  fab = h('button.glass', { id: 'fab', 'aria-label': 'New note', html: icon('plus'), onclick: () => { haptic(8); app.capture({}); } });

  document.getElementById('app').append(topbar, dock, fab);
  refreshChrome();
  window.addEventListener('resize', () => { positionBlob(); updateLens(); });
  dock.addEventListener('transitionend', updateLens);
}

export function refreshChrome() {
  gswLabel.textContent = store.currentGalaxy()?.name || 'Galaxy';
  gravityBtn.classList.toggle('on', !!store.state.app.gravity);
  updateLens();
}

function positionBlob() {
  const tab = dock.querySelector(`.tab[data-view="${app.view}"]`) || dock.querySelector('.tab');
  liquidMove(blob, tab.offsetLeft, tab.offsetWidth);
}

export function show(view) {
  const prev = app.view;
  if (prev !== view) hooks[prev]?.onHide?.();
  app.view = view;
  document.body.dataset.view = view;
  $$('.view').forEach((v) => v.classList.toggle('show', v.id === 'view-' + view));
  $$('#dock .tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  positionBlob();
  app.galaxy?.setActive(view === 'galaxy' || view === 'search');
  hooks[view]?.onShow?.();
  setTimeout(updateLens, 50);
}

// Tell the renderer where the glass controls are so it can bend the stars beneath them.
export function updateLens() {
  if (!app.galaxy) return;
  const els = [dock, fab, $('#galaxy-switch'), $('#tools')];
  const rects = els.map((el) => {
    if (!el || document.body.classList.contains('hide-chrome')) return null;
    if (el !== dock && el !== fab && app.view !== 'galaxy') return null;
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    return { x: r.left, y: r.top, w: r.width, h: r.height, r: Math.min(radius, r.height / 2) };
  });
  app.galaxy.setLens(rects);
  app.lensEls = els;
}

// Adaptive tint: glass darkens a little over bright parts of the galaxy so icons stay readable.
export function onGlassTint(i, luma) {
  const el = app.lensEls?.[i];
  if (!el) return;
  const light = document.documentElement.dataset.theme === 'daylight';
  const t = light ? 0 : Math.max(0, Math.min(1, (luma - 0.12) * 3));
  el.style.setProperty('--tint', t.toFixed(2));
}

async function galaxyMenu() {
  const cur = store.state.app.currentGalaxyId;
  const gs = [...store.state.galaxies.values()].sort((a, b) => a.createdAt - b.createdAt);
  const v = await actionSheet({
    title: 'Galaxies',
    items: [
      ...gs.map((g) => ({ label: g.name, icon: g.id === cur ? 'check' : 'galaxy', value: g.id, sub: `${store.notesIn(g.id).length} notes` })),
      'sep',
      { label: 'New galaxy…', icon: 'plus', value: '__new' },
      { label: 'Rename this galaxy…', icon: 'edit', value: '__rename' },
      gs.length > 1 ? { label: 'Delete this galaxy…', icon: 'trash', value: '__delete', danger: true } : null,
    ],
  });
  if (!v) return;
  if (v === '__new') {
    const name = await prompt('New galaxy', { placeholder: 'Like Work or School', message: 'Galaxies keep separate spaces apart.' });
    if (name?.trim()) { const g = store.createGalaxy(name.trim()); store.setCurrentGalaxy(g.id); toast(`Welcome to ${g.name}`, { icon: 'galaxy' }); }
  } else if (v === '__rename') {
    const name = await prompt('Rename galaxy', { value: store.currentGalaxy().name });
    if (name?.trim()) { store.renameGalaxy(cur, name.trim()); refreshChrome(); }
  } else if (v === '__delete') {
    const g = store.currentGalaxy();
    if (await confirm(`Delete “${g.name}”?`, `All ${store.notesIn(g.id, { includeHidden: true }).length} notes in it will be deleted for good.`, 'Delete', true)) {
      await store.deleteGalaxy(cur);
      toast('Galaxy deleted');
    }
  } else if (v !== cur) store.setCurrentGalaxy(v);
}

function toggleGravity() {
  const on = !store.state.app.gravity;
  store.state.app.gravity = on;
  store.saveMeta('app');
  app.galaxy.layout.setGravity(on);
  app.galaxy.invalidate();
  refreshChrome();
  haptic(10);
  toast(on ? 'Gravity on — related notes drift together' : 'Gravity off — back to orbits', { icon: 'gravity' });
}
