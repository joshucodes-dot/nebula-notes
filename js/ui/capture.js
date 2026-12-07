// Quick capture: the + button melts and stretches into this glass sheet, keyboard ready.
import { h, icon } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import * as templates from '../features/templates.js';
import { parseDate, stripDate } from '../dates.js';
import { pickImage, processImage, canRecord, Recorder } from '../features/media.js';
import { toast, actionSheet, pickSystem, pickDue } from './overlay.js';
import { formatDue, formatTime, haptic, debounce } from '../util.js';

let sheet, ta, destChip, suggestEl, toolsEl, recEl, scrimEl, saveBtn, photoEl, editArea;
let st = null;
let fabRect = null;
let safeTop = 0;

const chip = (ic, label, onclick, extra = {}) =>
  h('button.chip', { onpointerdown: (e) => e.preventDefault(), onclick, ...extra }, h('span', { html: icon(ic), style: { display: 'grid' } }), label);

export function buildCapture() {
  const probe = h('div', { style: { position: 'fixed', top: 'env(safe-area-inset-top, 0px)', height: '0', visibility: 'hidden' } });
  document.body.append(probe);
  safeTop = probe.offsetTop;
  probe.remove();

  ta = h('textarea', { placeholder: 'What’s on your mind?\nFirst line becomes the title.', enterkeyhint: 'enter', autocapitalize: 'sentences' });
  destChip = h('button.chip', { onpointerdown: (e) => e.preventDefault(), onclick: chooseDest });
  saveBtn = h('button.btn.primary', { onclick: () => close(true) }, 'Save');
  suggestEl = h('div.suggest');
  photoEl = h('div', { style: { display: 'flex', gap: '6px' } });
  toolsEl = h('div.cap-tools',
    chip('checklist', 'Checklist', makeChecklist),
    chip('comet', 'Remind', remind),
    canRecord() ? chip('mic', 'Voice', startVoice) : null,
    chip('camera', 'Photo', addPhoto),
    chip('template', 'Template', useTemplate),
    chip('moon', 'Daily log', () => { close(false); setTimeout(() => app.openNote(store.dailyNote().id, { edit: true }), 380); }));
  recEl = h('div.rec', { hidden: true });
  editArea = h('div', { style: { display: 'contents' } }, ta, photoEl, suggestEl, toolsEl);
  sheet = h('section.glass-thick', { id: 'capture', role: 'dialog', 'aria-label': 'New note' },
    h('div.cap-inner',
      h('div.cap-head',
        h('button.btn.icon', { html: icon('x'), 'aria-label': 'Discard', onclick: discard }),
        destChip, h('div.grow'), saveBtn),
      editArea, recEl));
  document.getElementById('app').append(sheet);
  ta.addEventListener('input', detectDate);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close(true);
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); close(true); }
  });
}

function geometry() {
  const vv = window.visualViewport;
  const vh = vv ? vv.height : window.innerHeight;
  const w = Math.min(window.innerWidth - 20, 560);
  return { left: (window.innerWidth - w) / 2, top: safeTop + 10, width: w, height: Math.round(Math.min(360, Math.max(230, vh * 0.45))) };
}
function setGeo(g, radius) {
  Object.assign(sheet.style, { left: g.left + 'px', top: g.top + 'px', width: g.width + 'px', height: g.height + 'px', borderRadius: radius + 'px' });
}

export function open({ systemId = null, text = '', mode } = {}) {
  if (st) return;
  st = { systemId, dueAt: null, strip: null, photo: null, dismissed: '' };
  ta.value = text;
  suggestEl.replaceChildren();
  photoEl.replaceChildren();
  recEl.hidden = true; editArea.style.display = 'contents';
  renderDest();
  const fab = document.getElementById('fab');
  const r = fab.getBoundingClientRect();
  fabRect = { left: r.left, top: r.top, width: r.width, height: r.height };
  sheet.classList.remove('anim', 'open');
  setGeo(fabRect, fabRect.height / 2);
  sheet.classList.add('show');
  void sheet.offsetWidth;
  sheet.classList.add('anim', 'open');
  setGeo(geometry(), 30);
  ta.focus({ preventScroll: true });   // synchronous with the tap so the keyboard opens on iPhone
  scrimEl = h('div.scrim', { onclick: () => close(true) });
  scrimEl.style.zIndex = 49;
  document.body.append(scrimEl);
  requestAnimationFrame(() => scrimEl.classList.add('show'));
  document.body.classList.add('hide-chrome');
  app.galaxy?.setActive(app.view === 'galaxy' || app.view === 'search');
  if (mode === 'checklist') makeChecklist();
  if (mode === 'voice') setTimeout(startVoice, 400);
  if (text) detectDate();
}

export function close(save = true) {
  if (!st) return;
  let created = null;
  if (save) created = commit();
  st.rec?.cancel();
  const s = scrimEl;
  s?.classList.remove('show');
  setTimeout(() => s?.remove(), 300);
  ta.blur();
  sheet.classList.remove('open');
  setGeo(fabRect, fabRect.height / 2);
  document.body.classList.remove('hide-chrome');
  st = null;
  setTimeout(() => { if (!st) sheet.classList.remove('show', 'anim'); }, 430);
  if (created) afterCreate(created);
  return created;
}

function discard() {
  const draft = ta.value;
  const keep = { ...st };
  close(false);
  if (draft.trim()) toast('Draft discarded', { action: 'Undo', onAction: () => { const n = commitFrom(draft, keep); if (n) afterCreate(n); } });
}

function afterCreate(n) {
  const sys = n.systemId ? store.state.systems.get(n.systemId) : null;
  const where = n.dueAt ? `Comet · ${formatDue(n.dueAt)}` : sys ? `Now orbiting ${sys.name}` : 'Caught in the Nebula';
  toast(where, { icon: n.dueAt ? 'comet' : 'sparkle', action: 'Open', onAction: () => app.openNote(n.id) });
  if (app.view === 'galaxy') setTimeout(() => app.galaxy.focusNote(n.id, { scale: Math.max(app.galaxy.cam.scale, 0.85) }), 150);
}

const commit = () => commitFrom(ta.value, st);
function commitFrom(raw, s) {
  const text = raw.replace(/\s+$/, '');
  if (!text.trim() && !s.photo) return null;
  const lines = text.split('\n');
  const isCheck = (l) => /^\s*(?:[-*+•]\s+)?\[( |x|X)?\]/.test(l);
  let title = '', body = '';
  if (lines.length === 1) {
    if (isCheck(lines[0]) || lines[0].length > 90) body = lines[0];
    else title = lines[0].trim();
  } else if (isCheck(lines[0])) body = text;
  else { title = lines[0].trim(); body = lines.slice(1).join('\n').replace(/^\n+/, ''); }
  if (s.strip && title.toLowerCase().includes(s.strip.text.toLowerCase())) {
    const i = title.toLowerCase().indexOf(s.strip.text.toLowerCase());
    title = stripDate(title, { index: i, text: title.slice(i, i + s.strip.text.length) }) || title;
  }
  const n = store.createNote({ title, body, systemId: s.systemId, dueAt: s.dueAt });
  if (s.photo) {
    store.addAttachment({ kind: 'image', mime: s.photo.mime, blob: s.photo.blob, thumb: s.photo.thumb, noteId: n.id })
      .then((a) => store.updateNote(n.id, { attachment: { id: a.id, kind: 'image' } }, { bump: false, persist: 'now' }));
  }
  haptic(10);
  return n;
}

function renderDest() {
  const sys = st.systemId ? store.state.systems.get(st.systemId) : null;
  destChip.replaceChildren(h('span', { html: icon(sys ? 'sun' : 'sparkle'), style: { display: 'grid', color: sys ? sys.color : '#c3a6ff' } }), sys ? sys.name : 'Nebula', h('span', { html: icon('down'), style: { display: 'grid', opacity: '.6' } }));
}
async function chooseDest() {
  const v = await pickSystem(st?.systemId ?? null);
  if (v === undefined || !st) return;
  st.systemId = v;
  renderDest();
}

function makeChecklist() {
  const lines = ta.value.split('\n');
  if (!ta.value.trim()) ta.value = '- [ ] ';
  else if (lines.length === 1 && !/\[/.test(lines[0])) ta.value = lines[0] + '\n- [ ] ';
  else ta.value = lines.map((l, i) => (i === 0 || !l.trim() || /^\s*(?:[-*•]\s+)?\[/.test(l) ? l : '- [ ] ' + l.replace(/^\s*[-*•]\s+/, ''))).join('\n') + (ta.value.endsWith('\n') ? '- [ ] ' : '\n- [ ] ');
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
// Continue checklists in the capture box too
document.addEventListener('beforeinput', (e) => {
  if (e.target !== ta || (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph')) return;
  const pos = ta.selectionStart;
  const start = ta.value.lastIndexOf('\n', pos - 1) + 1;
  const line = ta.value.slice(start, pos);
  const m = line.match(/^(\s*)((?:[-*•]\s+)?\[(?: |x|X)?\]\s?|[-*•]\s+)(.*)$/);
  if (!m) return;
  e.preventDefault();
  const ins = m[3].trim() ? '\n' + m[1] + (/\[/.test(m[2]) ? '- [ ] ' : m[2]) : '';
  if (!m[3].trim()) ta.setRangeText('', start, pos, 'end');
  else ta.setRangeText(ins, pos, ta.selectionEnd, 'end');
  ta.dispatchEvent(new Event('input'));
});

async function remind() {
  const v = await pickDue(st?.dueAt);
  if (!st || v == null) return;
  st.dueAt = v === 'clear' ? null : v;
  renderSuggest();
}

const detectDate = debounce(() => {
  if (!st) return;
  const first = ta.value.split('\n')[0];
  const found = parseDate(first) || parseDate(ta.value);
  st.found = found && found.text !== st.dismissed ? found : null;
  renderSuggest();
}, 200);

function renderSuggest() {
  if (!st) return;
  const kids = [];
  if (st.dueAt) {
    kids.push(chip('comet', `Comet · ${formatDue(st.dueAt)}`, () => { st.dueAt = null; st.strip = null; renderSuggest(); }, { class: 'on' }));
  } else if (st.found) {
    const f = st.found;
    kids.push(chip('comet', `Make comet · ${formatDue(f.date)}`, () => { st.dueAt = f.date.getTime(); st.strip = f; haptic(8); renderSuggest(); }));
    kids.push(h('button.chip', { onpointerdown: (e) => e.preventDefault(), onclick: () => { st.dismissed = f.text; st.found = null; renderSuggest(); } }, 'Not now'));
  }
  suggestEl.replaceChildren(...kids);
}

async function addPhoto() {
  const file = await pickImage();
  if (!file || !st) return;
  try {
    st.photo = await processImage(file);
    const url = URL.createObjectURL(st.photo.thumb);
    photoEl.replaceChildren(h('img', { src: url, style: { width: '44px', height: '44px', borderRadius: '12px', objectFit: 'cover' } }),
      h('button.chip', { onclick: () => { st.photo = null; photoEl.replaceChildren(); } }, 'Remove photo'));
  } catch (e) { console.error(e); toast('Could not read that photo'); }
}

async function useTemplate() {
  const v = await actionSheet({ title: 'Templates', items: templates.all().map((t) => ({ label: t.name, icon: t.icon || 'template', value: t.id })) });
  if (!v || !st) return;
  const t = templates.all().find((x) => x.id === v);
  const title = templates.fill(t.title || '');
  ta.value = (title ? title + '\n' : '') + templates.fill(t.body || '');
  ta.focus();
  const firstGap = ta.value.indexOf('[ ] ') >= 0 ? ta.value.indexOf('[ ] ') + 4 : ta.value.length;
  ta.setSelectionRange(firstGap, firstGap);
}

async function startVoice() {
  if (!st) return;
  const rec = new Recorder();
  try { await rec.start(); }
  catch { toast('Microphone permission is needed for voice notes'); return; }
  st.rec = rec;
  ta.blur();
  editArea.style.display = 'none';
  recEl.hidden = false;
  const timer = h('div.timer', '0:00');
  const bars = Array.from({ length: 24 }, () => h('i'));
  const wave = h('div.wave', bars);
  recEl.replaceChildren(timer, wave,
    h('button.stop', { 'aria-label': 'Stop and save', onclick: () => stopVoice() }, h('i')),
    h('div', { style: { color: 'var(--text-dim)', fontSize: '13px' } }, 'Tap to stop and save'));
  let k = 0;
  const tick = () => {
    if (st?.rec !== rec) return;
    const s = Math.floor(rec.elapsed / 1000);
    timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    bars[k++ % bars.length].style.height = 6 + rec.level() * 34 + 'px';
    requestAnimationFrame(tick);
  };
  tick();
}
async function stopVoice() {
  const rec = st?.rec;
  if (!rec) return;
  const s = st;
  st.rec = null;
  const res = await rec.stop();
  if (!res || !res.blob.size) { toast('Nothing was recorded'); close(false); return; }
  const first = ta.value.split('\n')[0].trim();
  const n = store.createNote({ title: first || `Voice memo · ${formatTime(Date.now())}`, body: ta.value.split('\n').slice(1).join('\n'), systemId: s.systemId, dueAt: s.dueAt });
  const a = await store.addAttachment({ kind: 'audio', mime: res.mime, blob: res.blob, noteId: n.id, duration: res.duration });
  store.updateNote(n.id, { attachment: { id: a.id, kind: 'audio' } }, { bump: false, persist: 'now' });
  ta.value = '';
  close(false);
  afterCreate(n);
}

export const isOpen = () => !!st;
