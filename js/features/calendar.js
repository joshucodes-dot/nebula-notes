// Hand a comet to the phone's real calendar, which can alert even when Nebula is closed.
import * as store from '../store.js';
import { isIOS, pad2, downloadBlob } from '../util.js';

const stamp = (ts) => {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}00Z`;
};
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

export function icsFor(note) {
  const title = store.info(note).title;
  const { body } = store.textOf(note);
  const start = note.dueAt, end = note.dueAt + 30 * 60000;
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nebula Notes//EN', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${note.id}@nebula-notes`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(body.slice(0, 800))}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'TRIGGER:-PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

export function googleUrl(note) {
  const title = store.info(note).title;
  const { body } = store.textOf(note);
  const p = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${stamp(note.dueAt)}/${stamp(note.dueAt + 30 * 60000)}`, details: body.slice(0, 500) });
  return `https://calendar.google.com/calendar/render?${p}`;
}

// kind: 'apple' (.ics) or 'google'
export function addToCalendar(note, kind = isIOS() ? 'apple' : 'google') {
  if (!note.dueAt) return false;
  if (kind === 'google') { window.open(googleUrl(note), '_blank', 'noopener'); return true; }
  const ics = icsFor(note);
  if (isIOS()) {
    // iPhone opens calendar files as an "Add to Calendar" preview
    const url = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
    const w = window.open(url, '_blank');
    if (!w) location.href = url;
  } else {
    downloadBlob(new Blob([ics], { type: 'text/calendar' }), 'nebula-event.ics');
  }
  return true;
}
