// Toasts, action sheets, dialogs and pickers — all in Liquid Glass.
import { h, icon } from './dom.js';
import * as store from '../store.js';
import { formatDue, pad2, SYSTEM_COLORS, haptic } from '../util.js';
import { parseDate } from '../dates.js';

function scrim(onclick) {
  const el = h('div.scrim', { onclick });
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  return () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
}

export function toast(text, { action, onAction, duration = 3800, icon: ic } = {}) {
  const root = document.getElementById('toasts');
  let closed = false;
  const close = () => { if (closed) return; closed = true; el.classList.remove('show'); setTimeout(() => el.remove(), 380); };
  const el = h('div.toast.glass',
    ic ? h('span', { html: icon(ic), style: { display: 'grid', marginLeft: '-6px' } }) : null,
    h('span.tt', text),
    action ? h('button.btn', { onclick: () => { onAction?.(); close(); } }, action) : null);
  root.append(el);
  while (root.children.length > 3) root.firstChild.remove();
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  setTimeout(close, duration);
  return close;
}

export function actionSheet({ title, items }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return; done = true;
      sheet.classList.remove('show'); closeScrim();
      setTimeout(() => sheet.remove(), 450);
      resolve(v);
    };
    const closeScrim = scrim(() => finish(null));
    const sheet = h('div.sheet.glass-thick',
      title ? h('div.sh-title', title) : null,
      items.filter(Boolean).map((it) => it === 'sep' ? h('div.sh-sep') :
        h('button.sh-row', { class: it.danger ? 'danger' : '', onclick: () => { haptic(6); finish(it.value); } },
          it.icon ? h('span', { html: icon(it.icon), style: { display: 'grid', color: it.color || '' } }) : null,
          h('span', it.label),
          it.sub ? h('span.sub', it.sub) : null)),
      h('button.sh-cancel', { onclick: () => finish(null) }, 'Cancel'));
    document.body.append(sheet);
    requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add('show')));
  });
}

export function dialog({ title, message, input, content, buttons = [{ label: 'OK', value: 'ok', primary: true }] }) {
  return new Promise((resolve) => {
    let done = false;
    let field;
    const finish = (button) => {
      if (done) return; done = true;
      el.classList.remove('show'); closeScrim();
      setTimeout(() => el.remove(), 300);
      resolve({ button, value: field ? field.value : null });
    };
    const closeScrim = scrim(() => finish(null));
    if (input) {
      field = h('input', { type: input.type || 'text', value: input.value || '', placeholder: input.placeholder || '', autocomplete: 'off', enterkeyhint: 'done' });
      field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(buttons.find((b) => b.primary)?.value || 'ok'); } });
    }
    const el = h('div.dialog.glass-thick',
      title ? h('h3', title) : null,
      message ? h('p', message) : null,
      content || null,
      field || null,
      h('div.row-btns', buttons.map((b) => h('button.btn', { class: (b.primary ? 'primary ' : '') + (b.danger ? 'danger' : ''), onclick: () => finish(b.value) }, b.label))));
    document.body.append(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
    if (field) { field.focus(); field.select?.(); }
  });
}

export async function confirm(title, message, okLabel = 'OK', danger = false) {
  const r = await dialog({ title, message, buttons: [{ label: 'Cancel', value: 'cancel' }, { label: okLabel, value: 'ok', primary: !danger, danger }] });
  return r.button === 'ok';
}
export async function prompt(title, { value = '', placeholder = '', message, okLabel = 'Save', type } = {}) {
  const r = await dialog({ title, message, input: { value, placeholder, type }, buttons: [{ label: 'Cancel', value: 'cancel' }, { label: okLabel, value: 'ok', primary: true }] });
  return r.button === 'ok' ? r.value : null;
}

// Pick a star system (or the Nebula inbox). Returns systemId, null for Nebula, or undefined if cancelled.
export async function pickSystem(currentId) {
  const systems = store.systemsIn();
  const v = await actionSheet({
    title: 'Move to…',
    items: [
      { label: 'Nebula (Inbox)', icon: 'sparkle', value: '__nebula', sub: currentId == null ? 'Current' : '' },
      ...systems.map((s) => ({ label: s.name, icon: 'sun', color: s.color, value: s.id, sub: s.id === currentId ? 'Current' : '' })),
      'sep',
      { label: 'New star system…', icon: 'plus', value: '__new' },
    ],
  });
  if (v == null) return undefined;
  if (v === '__nebula') return null;
  if (v === '__new') {
    const s = await editSystem();
    return s ? s.id : undefined;
  }
  return v;
}

export async function editSystem(existing) {
  let color = existing?.color || SYSTEM_COLORS[store.systemsIn().length % SYSTEM_COLORS.length];
  const sw = h('div.swatches', SYSTEM_COLORS.map((c) => {
    const b = h('button', { style: { '--c': c }, class: c === color ? 'on' : '', onclick: () => { color = c; sw.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); } });
    return b;
  }));
  const r = await dialog({
    title: existing ? 'Edit star system' : 'New star system',
    message: existing ? null : 'A star system is a notebook. Its notes orbit its sun.',
    content: sw,
    input: { value: existing?.name || '', placeholder: 'Name, like Work or Recipes' },
    buttons: [{ label: 'Cancel', value: 'cancel' }, { label: existing ? 'Save' : 'Create', value: 'ok', primary: true }],
  });
  if (r.button !== 'ok' || !r.value.trim()) return null;
  if (existing) return store.updateSystem(existing.id, { name: r.value.trim(), color });
  return store.createSystem(r.value.trim(), { color });
}

// Pick a due date. Resolves to a timestamp, 'clear', or null (cancelled).
export function pickDue(current) {
  const at = (d, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.getTime(); };
  const now = new Date();
  const opts = [
    { label: 'In 1 hour', ts: Date.now() + 3600000 },
    now.getHours() < 19 ? { label: 'This evening', ts: at(0, 19) } : null,
    { label: 'Tomorrow morning', ts: at(1, 9) },
    { label: 'Tomorrow evening', ts: at(1, 19) },
    { label: 'This weekend', ts: (() => { const d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7)); d.setHours(10, 0, 0, 0); return d.getTime(); })() },
    { label: 'Next week', ts: (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.getTime(); })() },
  ].filter(Boolean);
  const toLocal = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  return new Promise((resolve) => {
    const preview = h('div', { style: { textAlign: 'center', fontWeight: '600', color: 'var(--accent)', minHeight: '22px', marginBottom: '8px' } });
    const typed = h('input', { type: 'text', placeholder: 'Type it: "fri 3pm", "in 2 days"…', autocomplete: 'off', enterkeyhint: 'done' });
    const exact = h('input', { type: 'datetime-local', value: toLocal(current || at(1, 9)) });
    let chosen = null;
    const setChosen = (ts) => { chosen = ts; preview.textContent = ts ? '☄ ' + formatDue(ts) : ''; };
    typed.addEventListener('input', () => { const p = parseDate(typed.value); setChosen(p ? p.date.getTime() : null); });
    exact.addEventListener('input', () => { if (exact.value) setChosen(new Date(exact.value).getTime()); });
    const grid = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginBottom: '10px' } },
      opts.map((o) => h('button.btn', { onclick: () => finish(o.ts) }, o.label)));
    let done = false;
    const finish = (v) => {
      if (done) return; done = true;
      el.classList.remove('show'); closeScrim();
      setTimeout(() => el.remove(), 300);
      resolve(v);
    };
    const closeScrim = scrim(() => finish(null));
    const el = h('div.dialog.glass-thick', { style: { top: '42%' } },
      h('h3', current ? 'Change due date' : 'Make it a comet'),
      h('p', 'Comets fall toward the Today sun as their time gets closer.'),
      grid, typed, exact, preview,
      h('div.row-btns',
        current ? h('button.btn.danger', { onclick: () => finish('clear') }, 'Remove') : h('button.btn', { onclick: () => finish(null) }, 'Cancel'),
        h('button.btn.primary', { onclick: () => finish(chosen) }, 'Set')));
    exact.style.marginBottom = '6px';
    document.body.append(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  });
}
