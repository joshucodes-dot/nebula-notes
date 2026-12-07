// Note editor: rendered view with tappable checkboxes and links, plain-text editing with
// smart lists, [[link]] autocomplete, #tags and natural-language comet suggestions.
import { h, icon, $ } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import * as actions from './actions.js';
import { render as renderMd } from '../markdown.js';
import { parseDate } from '../dates.js';
import { toast, actionSheet } from './overlay.js';
import { formatDue, relTime, debounce, haptic, tagColor } from '../util.js';

let el, titleEl, bodyEl, viewEl, mediaEl, metaEl, backEl, sysChip, footEl, blEl, kbBar, suggestEl, scrollEl;
let id = null;
let editing = false;
let dismissedDate = '';
let mediaUrl = null;
let wroteToday = false;

export function buildEditor() {
  backEl = h('span', 'Galaxy');
  sysChip = h('button.chip', { onclick: async () => { await actions.move(id); refreshChrome(); } });
  titleEl = h('textarea.ed-title', { rows: 1, placeholder: 'Title', enterkeyhint: 'next' });
  bodyEl = h('textarea.ed-body', { placeholder: 'Start writing…  [] makes a checkbox, # a tag, [[ a link', hidden: true });
  viewEl = h('div.ed-view.md');
  mediaEl = h('div.ed-media');
  metaEl = h('div.ed-meta');
  blEl = h('div.backlinks');
  footEl = h('div.ed-foot');
  scrollEl = h('div.ed-scroll', mediaEl, metaEl, titleEl, viewEl, bodyEl, blEl, footEl);
  suggestEl = h('div.suggest');
  const tool = (ic, label, fn) => h('button', { html: ic ? icon(ic) : label, 'aria-label': label, onpointerdown: (e) => e.preventDefault(), onclick: fn });
  kbBar = h('div.kb-bar.glass', { hidden: true },
    suggestEl,
    h('div.kb-row',
      h('div.kb-tools',
        tool('checklist', 'Checkbox', () => toggleLinePrefix('- [ ] ', /^(\s*)(?:[-*•]\s+)?\[( |x|X)?\]\s?/)),
        tool('bullet', 'Bullet', () => toggleLinePrefix('- ', /^(\s*)[-*•]\s+(?!\[)/)),
        tool('heading', 'Heading', () => toggleLinePrefix('## ', /^(\s*)#{1,3}\s+/)),
        tool('bold', 'Bold', () => wrapSelection('**')),
        tool('link', 'Link', () => insertText('[[')),
        tool('tag', 'Tag', () => insertText((charBefore() && !/\s/.test(charBefore()) ? ' ' : '') + '#')),
        tool('comet', 'Remind', () => actions.remind(id).then(refreshChrome))),
      h('button.done', { onpointerdown: (e) => e.preventDefault(), onclick: () => finishEditing() }, 'Done')));

  el = h('section', { id: 'editor', 'aria-hidden': 'true' },
    h('div.ed-head',
      h('button.back.glass.press', { onclick: () => close() }, h('span', { html: icon('back'), style: { display: 'grid' } }), backEl),
      h('div.grow'),
      sysChip,
      h('button.round.glass.press', { html: icon('more'), 'aria-label': 'More', onclick: () => actions.menu(id, { fromEditor: true }).then(() => setTimeout(refreshChrome, 50)) })),
    scrollEl);
  document.getElementById('app').append(el, kbBar);

  titleEl.addEventListener('input', () => { autosize(titleEl); save(); });
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); startEditing(0); } });
  bodyEl.addEventListener('input', () => { autosize(bodyEl); save(); updateSuggest(); });
  bodyEl.addEventListener('beforeinput', onBeforeInput);
  bodyEl.addEventListener('keyup', updateSuggest);
  bodyEl.addEventListener('click', updateSuggest);
  for (const t of [titleEl, bodyEl]) {
    t.addEventListener('focus', () => { if (t === bodyEl) editing = true; kbBar.hidden = false; placeBar(); updateSuggest(); });
    t.addEventListener('blur', () => setTimeout(() => {
      if (document.activeElement !== titleEl && document.activeElement !== bodyEl) {
        kbBar.hidden = true;
        if (editing && document.activeElement !== titleEl) finishEditing(true);
      }
    }, 120));
  }
  viewEl.addEventListener('click', onViewClick);
  window.visualViewport?.addEventListener('resize', placeBar);
  window.visualViewport?.addEventListener('scroll', placeBar);
  window.addEventListener('popstate', () => { if (id && history.state?.nebula !== 'editor') close({ fromPop: true }); });
  store.on('notes', (ids) => {
    if (!id || (ids.length && !ids.includes(id))) return;
    if (editing || document.activeElement === bodyEl || document.activeElement === titleEl) refreshChrome();
    else refreshView();
  });
}

function placeBar() {
  const vv = window.visualViewport;
  if (!vv) return;
  const bottom = Math.max(8, window.innerHeight - vv.height - vv.offsetTop + 8);
  kbBar.style.bottom = bottom + 'px';
}

const autosize = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
const note = () => store.state.notes.get(id);

export function open(noteId, { from, edit = false } = {}) {
  const n = store.state.notes.get(noteId);
  if (!n) return;
  if (id && id !== noteId) flushAndCleanup();
  id = noteId;
  wroteToday = false;
  dismissedDate = '';
  store.markOpened(noteId);
  const { title, body } = store.textOf(n);
  titleEl.value = title;
  bodyEl.value = body;
  backEl.textContent = { log: 'Log', search: 'Telescope', settings: 'Settings' }[app.view] || 'Galaxy';
  renderMedia(n);
  refreshChrome();
  if (from && app.galaxy && app.view === 'galaxy') app.galaxy.warp(from[0], from[1]);
  el.classList.add('show');
  el.setAttribute('aria-hidden', 'false');
  document.body.classList.add('hide-chrome', 'editing');
  if (history.state?.nebula !== 'editor') history.pushState({ nebula: 'editor' }, '');
  scrollEl.scrollTop = 0;
  if (edit || (!title && !body && !n.attachment)) {
    if (!title && !body) { showView(false); titleEl.focus(); }
    else startEditing(body.length);
  } else showView(true);
  requestAnimationFrame(() => autosize(titleEl));
}

function renderMedia(n) {
  if (mediaUrl) { URL.revokeObjectURL(mediaUrl); mediaUrl = null; }
  mediaEl.replaceChildren();
  const att = n.attachment && store.state.attachments.get(n.attachment.id);
  if (!att?.blob) return;
  mediaUrl = URL.createObjectURL(att.blob);
  if (att.kind === 'image') mediaEl.append(h('img', { src: mediaUrl, alt: '' }));
  else mediaEl.append(h('audio', { src: mediaUrl, controls: true, preload: 'metadata' }));
}

function refreshChrome() {
  const n = note();
  if (!n) return;
  const inf = store.info(n);
  const sys = n.systemId ? store.state.systems.get(n.systemId) : null;
  sysChip.replaceChildren(h('span', { html: icon(sys ? 'sun' : 'sparkle'), style: { display: 'grid', color: sys ? sys.color : '#c3a6ff' } }), sys ? sys.name : 'Nebula');
  const chips = [];
  if (n.dueAt && !n.doneAt) {
    const over = n.dueAt < Date.now();
    chips.push(h('button.chip', { style: { color: over ? 'var(--danger)' : 'var(--accent)' }, onclick: () => cometMenu() },
      h('span', { html: icon('comet'), style: { display: 'grid' } }), (over ? 'Overdue · ' : '') + formatDue(n.dueAt)));
    chips.push(h('button.chip', { onclick: () => { actions.complete(id); setTimeout(refreshChrome, 50); } }, h('span', { html: icon('check'), style: { display: 'grid' } }), 'Done'));
  } else if (n.doneAt) {
    chips.push(h('button.chip', { onclick: () => { store.updateNote(id, { doneAt: null }); refreshChrome(); } }, '✓ Done ' + relTime(n.doneAt)));
  }
  if (n.pinned) chips.push(h('button.chip', { style: { color: '#ffd45e' }, onclick: () => { actions.pin(id); refreshChrome(); } }, h('span', { html: icon('pin'), style: { display: 'grid' } }), 'North Star'));
  if (n.locked) chips.push(h('span.chip', { style: { color: '#a67bff' } }, h('span', { html: icon('lock'), style: { display: 'grid' } }), 'Dark Matter'));
  for (const t of inf.tags.slice(0, 8)) chips.push(h('button.chip', { onclick: () => searchTag(t) }, h('i.dot', { style: { '--c': tagColor(t) } }), '#' + t));
  metaEl.replaceChildren(...chips);

  const bl = store.backlinks(n);
  blEl.replaceChildren(...(bl.length ? [h('div.section-label', 'Stars that link here'), ...bl.map((b) =>
    h('button.bl', { onclick: () => switchTo(b.id) }, h('i.dot', { style: { '--c': store.info(b).color } }), store.info(b).title))] : []));
  footEl.textContent = `Created ${new Date(n.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · Edited ${relTime(n.updatedAt)} · ${inf.words} word${inf.words === 1 ? '' : 's'}`;
}

async function cometMenu() {
  const v = await actionSheet({ title: formatDue(note().dueAt), items: [
    { label: 'Mark done', icon: 'check', value: 'done' },
    { label: 'Change due date', icon: 'comet', value: 'change' },
    { label: 'Add to calendar', icon: 'calendar', value: 'cal' },
  ] });
  if (v === 'done') actions.complete(id);
  if (v === 'change') await actions.remind(id);
  if (v === 'cal') actions.calendar(id);
  refreshChrome();
}

function refreshView() {
  const n = note();
  if (!n || !store.isVisible(n)) return;
  const { title, body } = store.textOf(n);
  if (document.activeElement !== titleEl) titleEl.value = title;
  bodyEl.value = body;
  showView(true);
  refreshChrome();
}

function showView(on) {
  const body = bodyEl.value;
  if (on) {
    viewEl.innerHTML = body.trim() ? renderMd(body) : '<p style="color:var(--text-faint)">Tap to write…</p>';
    viewEl.hidden = false;
    bodyEl.hidden = true;
  } else {
    viewEl.hidden = true;
    bodyEl.hidden = false;
    autosize(bodyEl);
  }
}

function startEditing(caret) {
  editing = true;
  showView(false);
  bodyEl.focus({ preventScroll: true });
  const pos = caret ?? bodyEl.value.length;
  bodyEl.setSelectionRange(pos, pos);
}

function finishEditing(fromBlur) {
  if (!editing && !fromBlur) { titleEl.blur(); return; }
  editing = false;
  save.flush?.();
  if (!fromBlur) { bodyEl.blur(); titleEl.blur(); }
  kbBar.hidden = true;
  showView(true);
  refreshChrome();
}

function onViewClick(e) {
  const check = e.target.closest('.md-check');
  if (check) {
    const done = store.toggleCheck(id, +check.dataset.line);
    haptic(done ? 12 : 6);
    check.classList.toggle('done', done);
    bodyEl.value = store.textOf(note()).body;
    setTimeout(() => { if (!editing) showView(true); refreshChrome(); }, 260);
    return;
  }
  const wiki = e.target.closest('.md-wiki');
  if (wiki) { followLink(wiki.dataset.link); return; }
  const tag = e.target.closest('.md-tag');
  if (tag) { searchTag(tag.dataset.tag); return; }
  if (e.target.closest('a')) return;
  // Estimate where the tap was, to place the caret near the tapped line
  let caret = bodyEl.value.length;
  const lineEl = e.target.closest('[data-line]');
  if (lineEl) {
    const line = +lineEl.dataset.line;
    caret = bodyEl.value.split('\n').slice(0, line + 1).join('\n').length;
  }
  startEditing(caret);
}

function followLink(title) {
  const target = store.resolveLink(title.toLowerCase());
  if (target) { switchTo(target.id); return; }
  const n = store.createNote({ title, systemId: note().systemId });
  toast(`New star “${title}” created`, { icon: 'sparkle' });
  switchTo(n.id, true);
}
function switchTo(otherId, edit = false) {
  flushAndCleanup();
  id = null;
  open(otherId, { edit });
}
function searchTag(t) {
  close();
  setTimeout(() => app.search?.('#' + t), 250);
}

// ---- saving ----
const save = debounce(() => {
  if (!id) return;
  const n = note();
  if (!n) return;
  const cur = store.textOf(n);
  if (cur.title === titleEl.value && cur.body === bodyEl.value) return;
  store.updateNote(id, { title: titleEl.value, body: bodyEl.value });
  if (!wroteToday) { wroteToday = true; store.noteEdited(id); }
}, 250);

function flushAndCleanup() {
  save.flush();
  const n = note();
  if (n && !n.attachment && !titleEl.value.trim() && !bodyEl.value.trim()) store.deleteForever(n.id);
  store.flush();
}

export function close({ fromPop = false } = {}) {
  if (!id) return;
  if (!fromPop && history.state?.nebula === 'editor') { history.back(); return; }
  const closingId = id;
  flushAndCleanup();
  id = null;
  editing = false;
  titleEl.blur(); bodyEl.blur();
  kbBar.hidden = true;
  el.classList.remove('show');
  el.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('hide-chrome', 'editing');
  if (mediaUrl) setTimeout(() => { URL.revokeObjectURL(mediaUrl); mediaUrl = null; mediaEl.replaceChildren(); }, 400);
  app.onEditorClosed?.(closingId);
}
export const isOpen = () => !!id;

// ---- text helpers ----
function charBefore() { return bodyEl.value[bodyEl.selectionStart - 1]; }
function insertText(text, selectStart, selectEnd) {
  if (bodyEl.hidden) startEditing();
  bodyEl.focus();
  if (selectStart != null) bodyEl.setSelectionRange(selectStart, selectEnd);
  const ok = document.execCommand?.('insertText', false, text);
  if (!ok) {
    bodyEl.setRangeText(text, bodyEl.selectionStart, bodyEl.selectionEnd, 'end');
    bodyEl.dispatchEvent(new Event('input'));
  }
}
function currentLine() {
  const v = bodyEl.value, pos = bodyEl.selectionStart;
  const start = v.lastIndexOf('\n', pos - 1) + 1;
  let end = v.indexOf('\n', pos);
  if (end < 0) end = v.length;
  return { start, end, text: v.slice(start, end), pos };
}
function toggleLinePrefix(prefix, re) {
  if (bodyEl.hidden) startEditing();
  const { start, end, text } = currentLine();
  const m = text.match(re);
  const indent = text.match(/^\s*/)[0];
  const rest = m ? text.slice(m[0].length) : text.replace(/^\s*(?:[-*•]\s+(?:\[( |x|X)?\]\s?)?|#{1,3}\s+|\[( |x|X)?\]\s?)/, '');
  const line = m ? indent + rest : indent + prefix + rest;
  insertText(line, start, end);
}
function wrapSelection(mark) {
  if (bodyEl.hidden) startEditing();
  const s = bodyEl.selectionStart, e = bodyEl.selectionEnd;
  const sel = bodyEl.value.slice(s, e);
  insertText(mark + sel + mark, s, e);
  if (!sel) bodyEl.setSelectionRange(s + mark.length, s + mark.length);
}

// Continue lists and checklists when pressing return
function onBeforeInput(e) {
  if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
  const { start, text, pos } = currentLine();
  if (pos !== bodyEl.selectionEnd) return;
  const before = text.slice(0, pos - start);
  const m = before.match(/^(\s*)((?:[-*•]\s+)?\[(?: |x|X)?\]\s?|[-*•]\s+|(\d+)[.)]\s+)(.*)$/);
  if (!m) return;
  e.preventDefault();
  if (!m[4].trim()) { insertText(m[1], start, pos); return; } // empty item ends the list
  let marker = m[2];
  if (/\[/.test(marker)) marker = '- [ ] ';
  else if (m[3]) marker = `${+m[3] + 1}. `;
  insertText('\n' + m[1] + marker);
}

// Date and link suggestions above the keyboard
const updateSuggest = debounce(() => {
  if (!id) return;
  const chips = [];
  const { text, start, pos } = currentLine();
  const before = text.slice(0, pos - start);
  const lm = document.activeElement === bodyEl && before.match(/\[\[([^\]\n]*)$/);
  if (lm) {
    const q = lm[1].toLowerCase();
    const matches = store.notesIn().filter((n) => n.id !== id && store.info(n).title.toLowerCase().includes(q)).slice(0, 6);
    for (const n of matches) {
      const t = store.info(n).title;
      chips.push(h('button.chip', { onpointerdown: (e) => e.preventDefault(), onclick: () => {
        const p = bodyEl.selectionStart;
        const after = bodyEl.value.slice(p).startsWith(']]') ? 2 : 0;
        insertText(`[[${t}]]`, p - lm[1].length - 2, p + after);
      } }, h('span', { html: icon('link'), style: { display: 'grid' } }), t));
    }
    if (q && !matches.some((n) => store.info(n).title.toLowerCase() === q)) {
      chips.push(h('button.chip', { onpointerdown: (e) => e.preventDefault(), onclick: () => insertText(']]') }, `New star “${lm[1]}”`));
    }
  } else {
    const n = note();
    const found = parseDate(titleEl.value) || parseDate(before);
    if (found && found.text !== dismissedDate && (!n.dueAt || n.doneAt || Math.abs(n.dueAt - found.date) > 60000)) {
      chips.push(h('button.chip.on', { onpointerdown: (e) => e.preventDefault(), onclick: () => {
        store.setDue(id, found.date.getTime());
        dismissedDate = found.text;
        toast(`Comet set · ${formatDue(found.date)}`, { icon: 'comet', action: 'Add to calendar', onAction: () => actions.calendar(id) });
        refreshChrome(); updateSuggest();
      } }, h('span', { html: icon('comet'), style: { display: 'grid' } }), `Make comet · ${formatDue(found.date)}`));
      chips.push(h('button.chip', { onpointerdown: (e) => e.preventDefault(), onclick: () => { dismissedDate = found.text; updateSuggest(); } }, 'Not now'));
    }
  }
  suggestEl.replaceChildren(...chips);
}, 220);
