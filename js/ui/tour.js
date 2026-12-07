// First-run tour.
import { h } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import { isIOS, isStandalone } from '../util.js';

const STEPS = [
  { e: '🌌', t: 'Welcome to your galaxy', p: 'Every note is a star. Pinch to zoom, drag to fly around. Tap a star to peek at it, double-tap to open it.' },
  { e: '☀️', t: 'The Sun is Today', p: 'Give a note a due date and it becomes a comet. Comets fall toward the Sun as their time gets closer, and glow red when they’re late.' },
  { e: '✨', t: 'Capture in one tap', p: 'Tap + to write. Quick notes land in the Nebula. Long-press a star and drag it onto a sun to file it, or into the black hole to archive it.' },
  { e: '🔭', t: 'Find anything', p: 'The Telescope searches everything and lights up matching stars. The Log is a plain list — swipe right to pin, left to archive.' },
  { e: '📲', t: 'Make it an app', p: '' },
];

export function tour(replay = false) {
  let i = 0;
  const last = STEPS.length - 1;
  STEPS[last].p = isStandalone()
    ? 'You’re all set. These sample notes show what each body means — keep them to explore, or start fresh.'
    : isIOS()
      ? 'In Safari, tap Share, then “Add to Home Screen”. Then keep the sample notes to explore, or start fresh.'
      : 'Use your browser’s “Install app” or “Add to Home screen”. Then keep the sample notes to explore, or start fresh.';
  const scrim = h('div.scrim', { style: { zIndex: 79 } });
  const card = h('div.tour.glass-thick');
  document.body.append(scrim, card);
  requestAnimationFrame(() => { scrim.classList.add('show'); card.classList.add('show'); });
  const close = () => {
    card.classList.remove('show'); scrim.classList.remove('show');
    setTimeout(() => { card.remove(); scrim.remove(); }, 400);
    store.state.app.onboarded = true;
    store.saveMeta('app');
  };
  const render = () => {
    const s = STEPS[i];
    const btns = i < last
      ? [h('button.btn', { onclick: close }, 'Skip'), h('button.btn.primary', { onclick: () => { i++; render(); } }, 'Next')]
      : replay
        ? [h('button.btn.primary', { onclick: close }, 'Done')]
        : [h('button.btn', { onclick: async () => { close(); await app.clearSample?.(); } }, 'Start empty'), h('button.btn.primary', { onclick: close }, 'Keep samples')];
    card.replaceChildren(
      h('div.emoji', s.e), h('h3', s.t), h('p', s.p),
      h('div.dots', STEPS.map((_, k) => h('i', { class: k === i ? 'on' : '' }))),
      h('div.row-btns', btns));
  };
  render();
}
