// A note row for lists, with swipe right to pin and swipe left to archive.
import { h, icon, KIND_ICON } from './dom.js';
import * as store from '../store.js';
import * as actions from './actions.js';
import { plain } from '../markdown.js';
import { relTime, formatDue, escapeHtml, haptic } from '../util.js';

export function noteRow(n, { onTap, swipe = true, highlight, snippet, extra } = {}) {
  const inf = store.info(n);
  const sys = n.systemId ? store.state.systems.get(n.systemId) : null;
  const comet = n.dueAt && !n.doneAt;
  const over = comet && n.dueAt < Date.now();
  const meta = h('div.m');
  if (comet) meta.append(h('span', { class: over ? 'over' : 'due' }, (over ? 'Overdue · ' : '☄ ') + formatDue(n.dueAt)));
  if (n.pinned) meta.append(h('span.pin-badge', '★'));
  meta.append(h('span', `${sys ? sys.name : 'Nebula'} · ${relTime(n.updatedAt)}`));
  if (inf.checklist.total) meta.append(h('span', `· ${inf.checklist.done}/${inf.checklist.total}`));
  if (n.locked) meta.append(h('span', '· 🔒'));
  const titleEl = h('div.t');
  const s = snippet ?? plain(store.textOf(n).body, 150);
  const snipEl = s ? h('div.s') : null;
  if (highlight) {
    titleEl.innerHTML = mark(inf.title, highlight);
    if (snipEl) snipEl.innerHTML = mark(s, highlight);
  } else {
    titleEl.textContent = inf.title;
    if (snipEl) snipEl.textContent = s;
  }
  const row = h('button.row', { onclick: () => { if (!row._swiped) onTap?.(n); } },
    h('span.ic', { html: icon(n.pinned ? 'pin' : KIND_ICON[inf.kind]), style: { '--c': inf.color } }),
    h('div.main', titleEl, snipEl, meta),
    extra || null);
  const wrap = h('div.row-wrap', row);
  if (swipe) attachSwipe(wrap, row, n);
  return wrap;
}

function mark(text, terms) {
  let html = escapeHtml(text);
  for (const t of terms) {
    if (t.length < 2) continue;
    const re = new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    html = html.replace(re, '<mark>$1</mark>');
  }
  return html;
}

function attachSwipe(wrap, row, n) {
  let x0 = 0, y0 = 0, dx = 0, active = false, decided = false, bg = null;
  row.style.touchAction = 'pan-y';
  row.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    x0 = e.clientX; y0 = e.clientY; dx = 0; active = true; decided = false; row._swiped = false;
  });
  row.addEventListener('pointermove', (e) => {
    if (!active) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!decided) {
      if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
      decided = true;
      if (Math.abs(my) > Math.abs(mx)) { active = false; return; }
      row.setPointerCapture(e.pointerId);
      row.style.transition = 'none';
      bg = h('div.row-bg', h('span.l', n.pinned ? 'Unpin' : '★ Pin'), h('span.r', 'Archive'));
      wrap.prepend(bg);
    }
    dx = mx;
    row._swiped = true;
    bg.className = 'row-bg ' + (dx > 0 ? 'pin' : 'arch');
    row.style.transform = `translateX(${dx}px)`;
  });
  const end = () => {
    if (!active) return;
    active = false;
    if (!decided) return;
    row.style.transition = '';
    const w = wrap.offsetWidth;
    if (dx > Math.min(110, w * 0.3)) {
      haptic(10);
      row.style.transform = '';
      actions.pin(n.id);
    } else if (dx < -Math.min(110, w * 0.3)) {
      haptic(14);
      row.style.transform = `translateX(-${w}px)`;
      wrap.style.transition = 'height .3s ease';
      wrap.style.height = wrap.offsetHeight + 'px';
      requestAnimationFrame(() => { wrap.style.height = '0px'; });
      setTimeout(() => actions.archive(n.id), 260);
    } else row.style.transform = '';
    setTimeout(() => { bg?.remove(); bg = null; row._swiped = false; }, 350);
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', () => { if (decided) { dx = 0; } end(); });
}
