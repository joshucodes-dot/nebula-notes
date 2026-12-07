// Things you can do to a note, shared by the galaxy, preview card, Log and editor.
import * as store from '../store.js';
import { app } from './app.js';
import { h, icon } from './dom.js';
import { toast, actionSheet, confirm, prompt, pickSystem, pickDue, dialog } from './overlay.js';
import { addToCalendar } from '../features/calendar.js';
import * as templates from '../features/templates.js';
import * as vault from '../features/crypto.js';
import { formatDue, isIOS, haptic, relTime } from '../util.js';
import * as reminders from '../features/reminders.js';

export function pin(id) {
  const n = store.togglePin(id);
  haptic(8);
  toast(n.pinned ? 'Pinned as a North Star' : 'Unpinned', { icon: 'pin' });
}

export function archive(id) {
  const snap = store.snapshot(id);
  app.galaxy?.swallow(id);
  store.archiveNote(id);
  haptic(12);
  toast('Pulled into the black hole', { icon: 'archive', action: 'Undo', onAction: () => store.restoreSnapshot(snap) });
}
export function unarchive(id) { store.unarchiveNote(id); toast('Escaped the black hole', { icon: 'archive' }); }

export function trash(id) {
  const snap = store.snapshot(id);
  app.galaxy?.supernova(id);
  store.trashNote(id);
  haptic(20);
  toast('Supernova! Moved to Stardust', { icon: 'sparkle', action: 'Undo', onAction: () => store.restoreSnapshot(snap) });
}

export async function remind(id) {
  const n = store.state.notes.get(id);
  const v = await pickDue(n.dueAt && !n.doneAt ? n.dueAt : null);
  if (v == null) return;
  if (v === 'clear') { store.setDue(id, null); toast('No longer a comet', { icon: 'comet' }); return; }
  store.setDue(id, v);
  toast(`Comet set · ${formatDue(v)}`, { icon: 'comet', action: 'Add to calendar', onAction: () => calendar(id), duration: 5500 });
}

export function complete(id) {
  store.completeComet(id);
  app.galaxy?.burst(id);
  haptic(14);
  toast('Comet caught ✓', { icon: 'check', action: 'Undo', onAction: () => store.updateNote(id, { doneAt: null }) });
}

export async function calendar(id) {
  const n = store.state.notes.get(id);
  if (!n?.dueAt) return;
  if (isIOS()) { addToCalendar(n, 'apple'); return; }
  const kind = await actionSheet({ title: 'Add to calendar', items: [
    { label: 'Google Calendar', icon: 'calendar', value: 'google' },
    { label: 'Calendar file (.ics)', icon: 'download', value: 'apple' },
  ] });
  if (kind) addToCalendar(n, kind);
}

export async function move(id) {
  const n = store.state.notes.get(id);
  const sys = await pickSystem(n.systemId);
  if (sys === undefined) return;
  store.moveNote(id, sys);
  const name = sys ? store.state.systems.get(sys).name : 'the Nebula';
  toast(`Now orbiting ${name}`, { icon: 'orbit' });
}

// Pick another note (search box + list)
export function pickNote(excludeId, title = 'Link to…') {
  return new Promise((resolve) => {
    const list = h('div', { style: { maxHeight: '42vh', overflowY: 'auto', margin: '0 -6px 8px' } });
    const input = h('input', { placeholder: 'Search notes', autocomplete: 'off' });
    const render = () => {
      const q = input.value.trim();
      const res = q ? store.search(q).map((r) => r.note) : store.notesIn().sort((a, b) => b.updatedAt - a.updatedAt);
      list.replaceChildren(...res.filter((n) => n.id !== excludeId).slice(0, 30).map((n) => {
        const inf = store.info(n);
        return h('button.mini-row', { onclick: () => { resolve(n.id); close(); } },
          h('i.dot', { style: { '--c': inf.color } }), h('span.t', inf.title), h('span.m', relTime(n.updatedAt)));
      }));
      if (!list.children.length) list.append(h('div.empty', 'No matching notes'));
    };
    input.addEventListener('input', render);
    let close = () => {};
    const p = dialog({ title, content: h('div', input, list), buttons: [{ label: 'Cancel', value: 'cancel' }] });
    p.then(() => resolve(null));
    // dialog() has no external close hook; emulate a cancel click
    close = () => document.querySelector('.dialog.show .row-btns .btn')?.click();
    input.style.cssText = 'width:100%;height:46px;border-radius:14px;border:0;outline:0;background:var(--chip);padding:0 14px;font-size:17px;margin-bottom:10px';
    render();
  });
}

export async function link(id) {
  const target = await pickNote(id);
  if (!target) return;
  const n = store.state.notes.get(id);
  const t = store.info(store.state.notes.get(target)).title;
  const { body } = store.textOf(n);
  store.updateNote(id, { body: body.replace(/\s*$/, '') + `\n[[${t}]]` });
  haptic(10);
  toast(`Linked to “${t}” — constellation formed ✦`, { icon: 'link' });
}
export function linkTo(id, targetId) {
  const n = store.state.notes.get(id);
  const t = store.info(store.state.notes.get(targetId)).title;
  const { body } = store.textOf(n);
  if (store.info(n).links.includes(t.toLowerCase())) { toast('Already linked'); return; }
  store.updateNote(id, { body: body.replace(/\s*$/, '') + `\n[[${t}]]` });
  toast(`Linked to “${t}” ✦`, { icon: 'link' });
}

export async function nameConstellation(id) {
  const existing = store.state.constellations.find((c) => c.anchorId === id);
  const name = await prompt('Name this constellation', { value: existing?.name || '', placeholder: 'Like “Japan trip”', message: 'Every note linked to this one, directly or through others, joins the constellation.' });
  if (name == null) return;
  store.state.constellations = store.state.constellations.filter((c) => c.anchorId !== id);
  if (name.trim()) store.state.constellations.push({ id: id + '-c', name: name.trim(), anchorId: id });
  store.saveConstellations();
}

export async function share(id) {
  const n = store.state.notes.get(id);
  const title = store.info(n).title;
  const { body } = store.textOf(n);
  const text = body.trim() ? `${title}\n\n${body}` : title;
  try {
    if (navigator.share) { await navigator.share({ title, text }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } catch { toast('Sharing is not available here'); }
}

export async function saveTemplate(id) {
  const n = store.state.notes.get(id);
  const name = await prompt('Save as template', { value: store.info(n).title, placeholder: 'Template name' });
  if (!name?.trim()) return;
  templates.saveFromNote(n, name.trim());
  toast('Template saved', { icon: 'template' });
}

// ----- Dark Matter -----
export async function setupVault() {
  if (!vault.supported()) { toast('Encryption is not available in this browser'); return false; }
  const ok = await confirm('Set up Dark Matter', 'Locked notes are encrypted with a passphrase that is never stored. If you forget it, those notes cannot be recovered by anyone.', 'Continue');
  if (!ok) return false;
  const p1 = await prompt('Choose a passphrase', { type: 'password', placeholder: 'At least 6 characters', okLabel: 'Next' });
  if (!p1) return false;
  if (p1.length < 6) { toast('Use at least 6 characters'); return false; }
  const p2 = await prompt('Type it again', { type: 'password', okLabel: 'Create' });
  if (p2 !== p1) { toast('Passphrases did not match'); return false; }
  const { salt, verifier, key } = await vault.createVault(p1);
  store.setVault({ salt, verifier });
  await store.openVault(key);
  toast('Dark Matter ready — vault unlocked', { icon: 'lock' });
  return true;
}
export async function unlockVault() {
  if (!store.state.vault) return setupVault();
  const p = await prompt('Unlock Dark Matter', { type: 'password', placeholder: 'Passphrase', okLabel: 'Unlock' });
  if (!p) return false;
  const key = await vault.unlockVault(p, store.state.vault);
  if (!key) { toast('Wrong passphrase'); haptic(30); return false; }
  await store.openVault(key);
  toast('Dark Matter revealed', { icon: 'unlock' });
  return true;
}
export async function lockVault() { await store.closeVault(); toast('Dark Matter hidden', { icon: 'lock' }); }
export async function lockNote(id) {
  const n = store.state.notes.get(id);
  if (n.attachment) { toast('Notes with photos or voice can’t go into Dark Matter yet'); return; }
  if (!store.state.darkKey && !(await unlockVault())) return;
  await store.lockNote(id);
  toast('Moved into Dark Matter — encrypted', { icon: 'lock' });
}
export async function unlockNote(id) {
  await store.unlockNotePermanently(id);
  toast('Removed from Dark Matter', { icon: 'unlock' });
}

export async function deleteForever(id) {
  if (await confirm('Delete forever?', 'This note will be gone for good. This can’t be undone.', 'Delete', true)) {
    await store.deleteForever(id);
    toast('Deleted forever');
  }
}

// The full action menu for a note
export async function menu(id, { fromEditor = false } = {}) {
  const n = store.state.notes.get(id);
  if (!n) return;
  const inf = store.info(n);
  const comet = n.dueAt && !n.doneAt;
  const items = [
    !fromEditor && { label: 'Open', icon: 'open', value: 'open' },
    { label: n.pinned ? 'Unpin' : 'Pin as North Star', icon: 'pin', value: 'pin' },
    comet ? { label: 'Mark done', icon: 'check', value: 'done' } : null,
    { label: comet ? 'Change due date' : 'Make it a comet (remind me)', icon: 'comet', value: 'remind' },
    comet ? { label: 'Add to calendar', icon: 'calendar', value: 'cal' } : null,
    { label: 'Move to star system', icon: 'orbit', value: 'move' },
    { label: 'Link to another note', icon: 'link', value: 'link' },
    inf.links.length || store.backlinks(n).length ? { label: 'Name constellation', icon: 'sparkle', value: 'const' } : null,
    { label: 'Share', icon: 'share', value: 'share' },
    { label: 'Save as template', icon: 'template', value: 'tpl' },
    n.locked ? { label: 'Remove from Dark Matter', icon: 'unlock', value: 'unlock' } : { label: 'Move to Dark Matter', icon: 'lock', value: 'lock' },
    'sep',
    { label: 'Archive (black hole)', icon: 'archive', value: 'archive' },
    { label: 'Delete (supernova)', icon: 'trash', value: 'trash', danger: true },
  ];
  const v = await actionSheet({ title: inf.title, items });
  switch (v) {
    case 'open': app.openNote(id); break;
    case 'pin': pin(id); break;
    case 'done': complete(id); break;
    case 'remind': remind(id); break;
    case 'cal': calendar(id); break;
    case 'move': move(id); break;
    case 'link': link(id); break;
    case 'const': nameConstellation(id); break;
    case 'share': share(id); break;
    case 'tpl': saveTemplate(id); break;
    case 'lock': lockNote(id); break;
    case 'unlock': unlockNote(id); break;
    case 'archive': if (fromEditor) app.closeEditor(); setTimeout(() => archive(id), fromEditor ? 350 : 0); break;
    case 'trash': if (fromEditor) app.closeEditor(); setTimeout(() => trash(id), fromEditor ? 350 : 0); break;
  }
}

// Turn on phone notifications for comets. Must run straight from a tap (iPhone requires it).
export async function enableReminders() {
  const r = await reminders.enable();
  if (r.ok) {
    haptic(10);
    toast('Reminders on — your phone will ping you when a comet is due', { icon: 'comet', duration: 5000 });
    return true;
  }
  const why = {
    install: ['Add Nebula to your Home Screen first', 'On iPhone, notifications only work in the Home Screen app. In Safari tap Share → Add to Home Screen, then open Nebula from its icon and turn reminders on there.'],
    blocked: ['Notifications are turned off', isIOS()
      ? 'Open the iPhone Settings app → Notifications → Nebula, and turn on Allow Notifications. Then come back and try again.'
      : 'Notifications for this site are blocked in your browser settings. Allow them, then try again.'],
    unsupported: ['Not supported here', 'This browser cannot receive notifications. On iPhone, update to iOS 16.4 or later and use the Home Screen app.'],
    unavailable: ['Reminders are not set up', 'This copy of Nebula has no reminder server configured.'],
    offline: ['You’re offline', 'Connect to the internet once to turn reminders on. After that, reminders arrive whenever your phone has signal.'],
    error: ['Couldn’t reach the reminder server', 'Please try again in a minute.'],
  }[r.reason];
  if (why) await dialog({ title: why[0], message: why[1] });
  return false;
}
