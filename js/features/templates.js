// Note templates: built-in plus your own.
import * as store from '../store.js';
import { uid } from '../util.js';

export const BUILTIN = [
  { id: 'b-meeting', name: 'Meeting', icon: 'template', title: 'Meeting · {{date}}', body: '**Who:** \n\n## Notes\n- \n\n## Action items\n- [ ] ' },
  { id: 'b-grocery', name: 'Groceries', icon: 'checklist', title: 'Groceries', body: '- [ ] \n- [ ] \n- [ ] ' },
  { id: 'b-journal', name: 'Journal', icon: 'moon', title: '{{weekday}} journal', body: '**Mood:** \n\n**What happened**\n\n\n**Grateful for**\n- ' },
  { id: 'b-workout', name: 'Workout', icon: 'star', title: 'Workout · {{date}}', body: '- [ ] Warm up\n- [ ] \n- [ ] \n- [ ] Stretch\n\n#fitness' },
  { id: 'b-idea', name: 'Idea', icon: 'sparkle', title: '', body: '**The idea:** \n\n**Why it matters:** \n\n**Next step**\n- [ ] \n\n#idea' },
  { id: 'b-trip', name: 'Trip packing', icon: 'checklist', title: 'Packing · {{date}}', body: '- [ ] Passport / ID\n- [ ] Charger\n- [ ] Toiletries\n- [ ] Clothes\n- [ ] ' },
];

export const all = () => [...BUILTIN, ...store.state.templates];

export function fill(text) {
  const d = new Date();
  return text
    .replace(/\{\{date\}\}/g, d.toLocaleDateString([], { month: 'short', day: 'numeric' }))
    .replace(/\{\{time\}\}/g, d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
    .replace(/\{\{weekday\}\}/g, d.toLocaleDateString([], { weekday: 'long' }));
}

export function saveFromNote(note, name) {
  const { title, body } = store.textOf(note);
  store.state.templates.push({ id: 't-' + uid(), name, icon: 'template', title, body });
  store.saveTemplates();
}
export function remove(id) {
  store.state.templates = store.state.templates.filter((t) => t.id !== id);
  store.saveTemplates();
}
