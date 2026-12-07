// Time Warp: rewind the galaxy and watch it form in the order you wrote things.
import { h, icon } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import { formatDate } from '../util.js';

let bar, slider, dateEl, playBtn, min = 0, max = 0, playing = false, raf = 0;

export function buildTimeWarp() {
  dateEl = h('div.tw-date');
  playBtn = h('button.btn.icon', { html: icon('pause'), 'aria-label': 'Play', onclick: () => (playing ? pause() : play()) });
  slider = h('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Time' });
  slider.addEventListener('input', () => { pause(); set(+slider.value / 1000); });
  bar = h('section.glass-thick', { id: 'timewarp' },
    h('div.tw-top', playBtn, dateEl, h('button.btn.icon', { html: icon('x'), 'aria-label': 'Close', onclick: close })),
    slider);
  document.getElementById('app').append(bar);
  app.timeWarp = open;
}

function set(p) {
  const t = min + (max - min) * p;
  app.galaxy.timeWarp = p >= 1 ? max + 1 : t;
  slider.value = Math.round(p * 1000);
  const count = store.notesIn().filter((n) => n.createdAt <= t).length;
  dateEl.replaceChildren(formatDate(t, { year: 'numeric' }), h('small', `${count} star${count === 1 ? '' : 's'} in the sky`));
  app.galaxy.invalidate();
}

function play() {
  playing = true;
  playBtn.innerHTML = icon('pause');
  let p = +slider.value / 1000;
  if (p >= 1) p = 0;
  let last = performance.now();
  const step = (now) => {
    if (!playing) return;
    p = Math.min(1, p + (now - last) / 7000);
    last = now;
    set(p);
    if (p < 1) raf = requestAnimationFrame(step); else pause();
  };
  raf = requestAnimationFrame(step);
}
function pause() { playing = false; cancelAnimationFrame(raf); playBtn.innerHTML = icon('play'); }

export function open() {
  const notes = store.notesIn();
  if (notes.length < 2) { import('./overlay.js').then((m) => m.toast('Write a few notes first, then come back to watch them form')); return; }
  app.select(null);
  min = Math.min(...notes.map((n) => n.createdAt)) - 1;
  max = Date.now();
  document.body.classList.add('hide-chrome');
  bar.classList.add('show');
  app.galaxy.fitAll(600);
  set(0);
  setTimeout(play, 500);
}
export function close() {
  pause();
  bar.classList.remove('show');
  document.body.classList.remove('hide-chrome');
  app.galaxy.timeWarp = null;
  app.galaxy.invalidate();
  app.updateLens?.();
}
