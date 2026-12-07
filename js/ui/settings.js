// Settings: looks, glass, motion, Dark Matter, galaxies, systems, templates, archive, Stardust, backup.
import { h, icon } from './dom.js';
import { app } from './app.js';
import * as store from '../store.js';
import * as actions from './actions.js';
import * as backup from '../features/backup.js';
import * as templates from '../features/templates.js';
import { enableTilt, disableTilt, tiltSupported } from '../features/light.js';
import { startHum, stopHum } from '../features/ambient.js';
import { storageInfo, requestPersistence } from '../db.js';
import * as reminders from '../features/reminders.js';
import { noteRow } from './noterow.js';
import { toast, confirm, editSystem, actionSheet } from './overlay.js';
import { isIOS, isStandalone, relTime, formatDate } from '../util.js';

let view, content;
let sub = null; // null | 'archive' | 'trash'

export function buildSettings() {
  content = h('div');
  view = h('section.view.panel', { id: 'view-settings' }, content);
  document.getElementById('app').append(view);
  app.openArchive = () => { sub = 'archive'; app.show('settings'); };
}

const row = (lbl, right, onclick, small) =>
  h(onclick ? 'button.set-row' : 'div.set-row', { onclick }, h('div.lbl', lbl, small ? h('small', small) : null), right ?? (onclick ? h('span', { html: icon('right'), style: { display: 'grid', color: 'var(--text-faint)' } }) : null));
const sw = (on, onToggle) => h('span.switch', { class: on ? 'on' : '', role: 'switch', 'aria-checked': String(!!on), onclick: (e) => { e.stopPropagation(); onToggle(!on); } });
const toggleRow = (lbl, key, small, after) =>
  row(lbl, sw(store.state.settings[key], async (v) => {
    if (after && (await after(v)) === false) return;
    store.setSetting(key, v); render();
  }), async () => {
    const v = !store.state.settings[key];
    if (after && (await after(v)) === false) return;
    store.setSetting(key, v); render();
  }, small);

export function render() {
  if (!view || app.view !== 'settings') return;
  if (sub) return renderSub();
  const S = store.state.settings;
  const kids = [h('div.big-title', 'Settings'), h('div.subtitle', 'Make the galaxy yours')];

  // Install hint
  if (!isStandalone()) {
    kids.push(h('div.group', { style: { padding: '14px 16px', background: 'linear-gradient(135deg, rgba(122,76,255,.25), rgba(63,140,255,.18))' } },
      h('div', { style: { fontWeight: '700', marginBottom: '4px' } }, '📲 Install Nebula as an app'),
      h('div', { style: { color: 'var(--text-dim)', fontSize: '14px', lineHeight: '1.45' } },
        isIOS() ? 'In Safari, tap the Share button, then “Add to Home Screen”. It opens full-screen, works offline, and keeps your notes safe from Safari’s cleanup.'
          : 'Open your browser menu and choose “Install app” or “Add to Home screen”.')));
  }

  // Appearance
  kids.push(h('div.group-title', 'Theme'), h('div.group', h('div.themes',
    [['deep', 'Deep Space'], ['aurora', 'Aurora'], ['mars', 'Mars'], ['daylight', 'Daylight']].map(([t, name]) =>
      h('button.theme-sw', { dataset: { t }, class: S.theme === t ? 'on' : '', onclick: () => { store.setSetting('theme', t); render(); } }, name)))));

  kids.push(h('div.group-title', 'Liquid Glass'), h('div.group',
    h('div.glass-modes', [['liquid', 'Liquid', 'Clear glass that bends the stars'], ['frosted', 'Frosted', 'Softer, more blur'], ['solid', 'Solid', 'No see-through']].map(([g, name]) =>
      h('button', { class: S.glass === g ? 'on' : '', onclick: () => { store.setSetting('glass', g); render(); } },
        h('div.demo.glass', { style: g === 'solid' ? { background: 'var(--surface)' } : {} }), name))),
    tiltSupported() ? toggleRow('Light follows tilt', 'tilt', 'The shine on the glass moves as you tilt your phone', async (v) => {
      if (v) { const ok = await enableTilt(); if (!ok) { toast('Motion access was not allowed'); return false; } }
      else disableTilt();
    }) : null));

  // Graphics quality
  const mode = S.lowPower ? 'battery' : S.quality || 'auto';
  const level = ['Low', 'Balanced', 'High'][app.galaxy?.quality ?? 2];
  const qNote = {
    auto: `Picks the most detail your phone can draw smoothly. Right now: ${level}.`,
    high: 'Sharpest stars and the full glass effect.',
    balanced: 'A little softer, noticeably smoother on older phones.',
    battery: 'Least detail and no idle animation. Easiest on your battery.',
  }[mode];
  kids.push(h('div.group-title', 'Graphics'), h('div.group',
    h('div.q-chips', [['auto', 'Auto'], ['high', 'High'], ['balanced', 'Balanced'], ['battery', 'Battery saver']].map(([k, name]) =>
      h('button.chip', { class: mode === k ? 'on' : '', onclick: () => {
        store.setSetting('lowPower', k === 'battery');
        store.setSetting('quality', k === 'battery' ? 'auto' : k);
        render();
      } }, name))),
    h('div.q-note', qNote)));

  // Reminders (phone notifications for comets)
  const rs = reminders.status();
  const upcomingN = reminders.upcoming().length;
  const rKids = [];
  if (rs === 'on' || rs === 'off') {
    const on = rs === 'on';
    const flip = async () => {
      if (on) { await reminders.disable(); toast('Reminders off', { icon: 'comet' }); }
      else await actions.enableReminders();
      render();
    };
    rKids.push(row('Notify me when a comet is due', h('span.switch', { class: on ? 'on' : '', role: 'switch', 'aria-checked': String(on), onclick: (e) => { e.stopPropagation(); flip(); } }), flip,
      on ? (upcomingN ? `${upcomingN} upcoming reminder${upcomingN === 1 ? '' : 's'}` : 'No comets coming up — give a note a due date') : 'Even when Nebula is closed'));
    if (on) rKids.push(row('Send a test notification', h('span', { html: icon('comet'), style: { display: 'grid', color: 'var(--accent)' } }), async () => {
      try { await reminders.sendTest(); toast('Sent — it should pop up in a few seconds', { icon: 'comet' }); }
      catch { toast('Couldn’t reach the reminder server. Try again in a minute.'); }
    }, 'Lock your phone to see it arrive'));
  } else {
    const msg = {
      install: ['Add Nebula to your Home Screen first', 'On iPhone, notifications only work in the Home Screen app. Open Nebula from its icon, then turn this on.'],
      blocked: ['Notifications are turned off', isIOS() ? 'Turn them on in the Settings app → Notifications → Nebula.' : 'Allow notifications for this site in your browser settings.'],
      unsupported: ['Not available in this browser', 'On iPhone you need iOS 16.4 or later and the Home Screen app.'],
    }[rs] || ['', ''];
    rKids.push(row(msg[0], null, null, msg[1]));
  }
  rKids.push(h('div.q-note', 'Only the times of your reminders are sent to Nebula’s reminder server, never your notes. The notification is written on your phone.'));
  if (rs !== 'unavailable') kids.push(h('div.group-title', 'Reminders'), h('div.group', ...rKids));

  kids.push(h('div.group-title', 'Motion & sound'), h('div.group',
    toggleRow('Ambient motion', 'motion', 'Gentle orbits and twinkling while you look'),
    toggleRow('Space hum', 'ambient', 'A soft generated background sound', (v) => { v ? startHum() : stopHum(); })));

  // Mission log
  const ws = store.weekStats();
  const all = [...store.state.notes.values()].filter((n) => !n.deletedAt);
  kids.push(h('div.group-title', 'Mission log'), h('div.group', { style: { padding: '8px' } }, h('div.stats',
    h('div.stat', h('b', String(store.streak())), h('span', 'day streak')),
    h('div.stat', h('b', String(ws.created)), h('span', 'notes this week')),
    h('div.stat', h('b', String(ws.tasks)), h('span', 'tasks this week')),
    h('div.stat', h('b', String(all.length)), h('span', 'stars total')))));

  // Galaxy contents
  const systems = store.systemsIn();
  kids.push(h('div.group-title', `Star systems in ${store.currentGalaxy()?.name || 'this galaxy'}`), h('div.group',
    ...systems.map((s) => row(h('span', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, h('i.dot', { style: { '--c': s.color } }), s.name),
      h('span.val', String(store.notesIn().filter((n) => n.systemId === s.id).length)), () => app.systemMenu?.(s.id))),
    row('New star system', h('span', { html: icon('plus'), style: { display: 'grid', color: 'var(--accent)' } }), async () => { await editSystem(); render(); })));

  // Dark Matter
  const lockedCount = [...store.state.notes.values()].filter((n) => n.locked && !n.deletedAt).length;
  kids.push(h('div.group-title', 'Dark Matter'), h('div.group',
    !store.state.vault
      ? row('Set up Dark Matter', null, async () => { await actions.setupVault(); render(); }, 'Encrypted notes, hidden until you unlock them with a passphrase')
      : store.state.darkKey
        ? row('Hide Dark Matter now', h('span.val', `${lockedCount} locked`), async () => { await actions.lockVault(); render(); }, 'Locks automatically after 5 minutes in the background')
        : row('Unlock Dark Matter', h('span.val', `${lockedCount} locked`), async () => { await actions.unlockVault(); render(); })));

  // Templates
  const custom = store.state.templates;
  kids.push(h('div.group-title', 'Templates'), h('div.group',
    row('Built-in', h('span.val', templates.BUILTIN.map((t) => t.name).join(', ').slice(0, 34) + '…')),
    ...custom.map((t) => row(t.name, h('span', { html: icon('trash'), style: { display: 'grid', color: 'var(--danger)' } }), async () => {
      if (await confirm(`Delete template “${t.name}”?`, '', 'Delete', true)) { templates.remove(t.id); render(); }
    })),
    custom.length ? null : row('Save any note as a template from its ⋯ menu', null)));

  // Archive & trash
  const arch = store.archived().length, tr = store.trashed().length;
  kids.push(h('div.group-title', 'Black hole & Stardust'), h('div.group',
    row('Archive', h('span.val', String(arch)), () => { sub = 'archive'; render(); }, 'Notes pulled into the black hole'),
    row('Stardust (recently deleted)', h('span.val', String(tr)), () => { sub = 'trash'; render(); }, 'Kept for 30 days, then gone')));

  // Backup
  const last = store.state.app.lastBackupAt;
  const storeRow = h('div.set-row', h('div.lbl', 'Storage', h('small', 'Checking…')));
  storageInfo().then((s) => {
    const mb = (s.usage / 1048576).toFixed(1);
    storeRow.querySelector('small').textContent = `${mb} MB used on this device · ${s.persisted ? 'protected from cleanup ✓' : 'not yet protected'}`;
    if (!s.persisted) storeRow.append(h('button.btn', { onclick: async () => { const ok = await requestPersistence(); toast(ok ? 'Storage protected' : 'Your browser decides this automatically — installing the app helps'); render(); } }, 'Protect'));
  });
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: () => importFile(fileIn.files[0]) });
  kids.push(h('div.group-title', 'Backup'), h('div.group',
    row('Back up everything', h('span', { html: icon('download'), style: { display: 'grid', color: 'var(--accent)' } }), async () => { await backup.exportJSON(); render(); },
      last ? `Last backup ${relTime(last)}` : 'Your notes only live on this device — back up now and then'),
    row('Export as Markdown', h('span', { html: icon('share'), style: { display: 'grid', color: 'var(--accent)' } }), () => backup.exportMarkdown(), 'One readable text file with every note'),
    row('Restore from backup', h('span', { html: icon('upload'), style: { display: 'grid', color: 'var(--accent)' } }), () => fileIn.click()),
    toggleRow('Monthly backup reminder', 'backupReminder'),
    storeRow, fileIn));

  kids.push(h('div.group-title', 'Help'), h('div.group',
    row('Replay the tour', null, () => { app.show('galaxy'); setTimeout(() => app.tour?.(true), 300); }),
    row('Search tips', null, () => app.search?.(''))));
  kids.push(h('div.about', 'Nebula Notes · v1.0', h('br'), 'Everything stays on this device. No accounts, no tracking.'));
  content.replaceChildren(...kids);
}

async function importFile(file) {
  if (!file) return;
  const mode = await actionSheet({ title: 'Restore backup', items: [
    { label: 'Merge with what’s here', icon: 'galaxy', value: 'merge', sub: 'Keeps newer copies' },
    { label: 'Replace everything', icon: 'trash', value: 'replace', danger: true },
  ] });
  if (!mode) return;
  if (mode === 'replace' && !(await confirm('Replace everything?', 'All notes on this device will be replaced by the backup.', 'Replace', true))) return;
  try {
    const r = await backup.importJSON(file, mode);
    toast(`Restored ${r.notes} notes — reloading…`);
    setTimeout(() => location.reload(), 900);
  } catch (e) { toast(e.message || 'Could not read that file'); }
}

function renderSub() {
  const isArch = sub === 'archive';
  const list = isArch ? store.archived() : store.trashed();
  const back = h('button.btn', { style: { marginBottom: '8px' }, onclick: () => { sub = null; render(); } }, h('span', { html: icon('back'), style: { display: 'grid' } }), 'Settings');
  const kids = [back, h('div.big-title', isArch ? 'Archive' : 'Stardust'),
    h('div.subtitle', isArch ? 'Tap a note to open it, or bring it back into the galaxy.' : 'Deleted notes are kept here for 30 days.')];
  if (!list.length) kids.push(h('div.empty', h('div.big', isArch ? '🕳️' : '✨'), isArch ? 'The black hole is empty.' : 'No stardust here.'));
  else {
    if (!isArch) kids.push(h('button.btn.danger', { style: { marginBottom: '12px' }, onclick: async () => {
      if (await confirm('Empty Stardust?', `${list.length} notes will be deleted forever. This can’t be undone.`, 'Empty', true)) { await store.emptyTrash(); render(); }
    } }, h('span', { html: icon('trash'), style: { display: 'grid' } }), 'Empty Stardust'));
    kids.push(h('div.group', h('div.rows', list.slice(0, 300).map((n) => noteRow(n, {
      swipe: false,
      onTap: isArch ? (x) => app.openNote(x.id) : null,
      extra: h('span', { style: { display: 'flex', gap: '6px', alignSelf: 'center' } },
        h('span.go', { role: 'button', html: icon('undo'), 'aria-label': 'Restore', onclick: (e) => { e.stopPropagation(); isArch ? actions.unarchive(n.id) : store.restoreNote(n.id); if (!isArch) toast('Restored from Stardust'); render(); } }),
        !isArch ? h('span.go', { role: 'button', html: icon('trash'), style: { color: 'var(--danger)' }, 'aria-label': 'Delete forever', onclick: async (e) => { e.stopPropagation(); await actions.deleteForever(n.id); render(); } }) : null),
    })))));
  }
  content.replaceChildren(...kids);
}

export const hooks = { onShow: () => { render(); view.scrollTop = 0; }, onHide: () => { sub = null; } };
