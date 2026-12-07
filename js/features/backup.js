// Export everything to a file, and import it back.
import * as db from '../db.js';
import * as store from '../store.js';
import { dayKey, shareOrDownload, formatDate } from '../util.js';

const blobToDataURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
const dataURLToBlob = async (url) => (await fetch(url)).blob();

export async function exportJSON() {
  await store.flush();
  const [galaxies, systems, notes, attachments, meta] = await Promise.all(['galaxies', 'systems', 'notes', 'attachments', 'meta'].map(db.getAll));
  const atts = [];
  for (const a of attachments) {
    atts.push({ ...a, blob: a.blob ? await blobToDataURL(a.blob) : null, thumb: a.thumb ? await blobToDataURL(a.thumb) : null });
  }
  const data = { app: 'nebula-notes', version: 1, exportedAt: Date.now(), galaxies, systems, notes, attachments: atts, meta };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const r = await shareOrDownload(blob, `nebula-backup-${dayKey()}.json`, 'Nebula backup');
  if (r !== 'cancelled') { store.state.app.lastBackupAt = Date.now(); store.saveMeta('app'); }
  return r;
}

export async function exportMarkdown() {
  await store.flush();
  const lines = [`# Nebula Notes export — ${formatDate(Date.now())}`, ''];
  for (const g of store.state.galaxies.values()) {
    lines.push(`## Galaxy: ${g.name}`, '');
    const notes = [...store.state.notes.values()].filter((n) => n.galaxyId === g.id && !n.deletedAt && !n.locked);
    const bySys = new Map();
    for (const n of notes) { const k = n.systemId || ''; (bySys.get(k) || bySys.set(k, []).get(k)).push(n); }
    for (const [sid, list] of bySys) {
      const sys = store.state.systems.get(sid);
      lines.push(`### ${sys ? sys.name : 'Nebula (Inbox)'}`, '');
      for (const n of list.sort((a, b) => a.createdAt - b.createdAt)) {
        lines.push(`#### ${store.info(n).title}`);
        const meta = [`Created ${new Date(n.createdAt).toLocaleString()}`];
        if (n.dueAt) meta.push(`Due ${new Date(n.dueAt).toLocaleString()}${n.doneAt ? ' (done)' : ''}`);
        if (n.archivedAt) meta.push('Archived');
        if (n.pinned) meta.push('Pinned');
        lines.push(`_${meta.join(' · ')}_`, '', n.body, '');
      }
    }
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
  return shareOrDownload(blob, `nebula-notes-${dayKey()}.md`, 'Nebula notes');
}

// mode: 'merge' keeps the newer copy of each note; 'replace' wipes first.
export async function importJSON(file, mode = 'merge') {
  const data = JSON.parse(await file.text());
  if (data.app !== 'nebula-notes' || !Array.isArray(data.notes)) throw new Error('This file is not a Nebula backup.');
  if (mode === 'replace') for (const s of db.STORES) await db.clear(s);
  const existing = mode === 'merge' ? new Map((await db.getAll('notes')).map((n) => [n.id, n])) : new Map();
  const notes = data.notes.filter((n) => !existing.has(n.id) || existing.get(n.id).updatedAt < n.updatedAt);
  const atts = [];
  for (const a of data.attachments || []) {
    atts.push({ ...a, blob: a.blob ? await dataURLToBlob(a.blob) : null, thumb: a.thumb ? await dataURLToBlob(a.thumb) : null });
  }
  await db.putMany('galaxies', data.galaxies || []);
  await db.putMany('systems', data.systems || []);
  await db.putMany('notes', notes);
  await db.putMany('attachments', atts);
  if (mode === 'replace') await db.putMany('meta', data.meta || []);
  else {
    // keep this device's settings, but bring over templates and vault if missing here
    for (const m of data.meta || []) {
      if (m.key === 'templates' || m.key === 'constellations') {
        const cur = await db.getMeta(m.key, []);
        const ids = new Set(cur.map((x) => x.id));
        await db.setMeta(m.key, [...cur, ...(m.value || []).filter((x) => !ids.has(x.id))]);
      }
      if (m.key === 'vault' && !(await db.getMeta('vault', null))) await db.setMeta('vault', m.value);
    }
  }
  return { notes: notes.length };
}
