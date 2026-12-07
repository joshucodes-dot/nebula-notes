// A small sample galaxy so the first launch shows what every body means.
import * as store from '../store.js';
import { DAY_MS, HOUR } from '../util.js';

export function createSample() {
  const now = Date.now();
  const ago = (d) => now - d * DAY_MS;
  const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  const life = store.createSystem('Life', { color: '#ffcf6b' });
  const work = store.createSystem('Work', { color: '#8fd3ff' });
  const ideas = store.createSystem('Ideas', { color: '#c3a6ff' });
  const ids = [];
  const add = (p, days) => {
    const t = ago(days);
    const n = store.createNote({ createdAt: t, updatedAt: t + HOUR, openedAt: t + HOUR, quiet: true, ...p });
    ids.push(n.id);
    return n;
  };

  add({ systemId: ideas.id, title: 'Weird dream', body: 'I was mapping stars with a paintbrush and each one hummed a different note. #dream' }, 52);
  add({ systemId: ideas.id, title: 'Books to read', body: '- [ ] Project Hail Mary\n- [x] The Left Hand of Darkness\n- [ ] Cosmos\n\n#reading' }, 40);
  add({ systemId: ideas.id, title: 'App idea: plant reminders', body: 'A photo of each plant becomes its icon. Watering reminders change with the seasons.\n\n#idea' }, 35);
  add({ systemId: work.id, title: 'Q1 planning', body: 'Goals for the quarter:\n- Ship the [[Project Aurora]] beta\n- Hire a designer\n- Fix onboarding\n\n#work' }, 28);
  const aurora = add({ systemId: work.id, title: 'Project Aurora', body: 'A calmer way to plan your week.\n\n**Next steps**\n- [ ] Sketch the main screen\n- [x] Pick a name\n- [ ] Talk to 5 people who would use it\n\nSee [[Q1 planning]] and [[Meeting notes · Monday]]\n\n#work #idea' }, 21);
  add({ systemId: work.id, title: 'Meeting notes · Monday', body: '**Who:** Sam, Priya\n\n- Launch moved to March\n- We need new icons\n\n## Action items\n- [ ] Send the recap\n- [x] Book a room\n\n#work' }, 6);
  add({ systemId: life.id, title: 'Weekend chores', body: '- [x] Laundry\n- [x] Water the plants\n- [x] Vacuum\n\nAll done — see the golden ring?' }, 4);
  add({ systemId: life.id, title: 'Groceries', body: '- [x] Oat milk\n- [ ] Eggs\n- [x] Coffee beans\n- [ ] Avocados\n- [ ] Bread\n\n#shopping' }, 2);
  add({ systemId: work.id, title: 'Send the weekly report', dueAt: now + 26 * HOUR, body: '#work' }, 3);
  add({ systemId: life.id, title: 'Return library books', dueAt: now - 3 * HOUR, body: 'Two of them. They’re on the shelf by the door.' }, 5);
  add({ systemId: life.id, title: 'Call the dentist', dueAt: at(1, 10), body: 'Ask about moving the cleaning to next month.' }, 1);
  add({ systemId: life.id, title: 'Mom’s birthday dinner 🎂', dueAt: at(5, 19), body: 'Book a table somewhere nice. #family' }, 1);
  add({ title: 'Look up that song from the café' }, 3);
  add({ title: 'Gift idea for Sam: a star map print of the night they met', body: '#gifts' }, 2);
  add({ title: 'Try the new ramen place on 5th' }, 1);
  add({ title: 'Ask Priya about the bike trip' }, 0.3);
  add({ systemId: ideas.id, title: 'How comets work', body: 'A note with a due date is a **comet**. Comets fall toward the Sun — which is *today* — as their time gets closer. Late ones glow red.\n\nTry it: tap + and type **dentist tomorrow 3pm**. Nebula offers to make it a comet.\n\nBack to [[Welcome to Nebula]]' }, 0.1);
  add({ systemId: life.id, pinned: true, title: 'Welcome to Nebula', body: 'This galaxy is your notes. Things to try:\n\n- [ ] Tap a star to peek, double-tap to open\n- [ ] Pinch out to see every star system\n- [ ] Long-press a star and drag it onto a sun\n- [ ] Tap + and write something\n- [ ] Tap the magnet up top to turn on gravity\n- [ ] Try Time Warp (the clock) to watch your galaxy form\n\nLinks draw constellations: [[How comets work]] · [[Groceries]]\n\nTags color your stars: #welcome' }, 0);

  store.state.constellations.push({ id: 'aurora-c', name: 'Project Aurora', anchorId: aurora.id });
  store.saveConstellations();
  store.state.app.sampleIds = ids;
  store.state.app.sampleSystems = [life.id, work.id, ideas.id];
  store.saveMeta('app');
}

export async function clearSample() {
  for (const id of store.state.app.sampleIds || []) if (store.state.notes.has(id)) await store.deleteForever(id);
  for (const id of store.state.app.sampleSystems || []) {
    if (store.state.systems.has(id) && !store.notesIn().some((n) => n.systemId === id)) await store.deleteSystem(id);
  }
  store.state.constellations = store.state.constellations.filter((c) => c.id !== 'aurora-c');
  store.saveConstellations();
  store.state.app.sampleIds = [];
  store.state.app.sampleSystems = [];
  store.saveMeta('app');
}
