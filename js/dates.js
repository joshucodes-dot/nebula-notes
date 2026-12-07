// Natural-language date finder: "dentist tomorrow 3pm", "call mom fri at 6", "in 2 hours", "dec 12".
// Returns { date: Date, text: matched phrase, index } or null.

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ABBR = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 };
const DEFAULT_HOUR = 9;

const monthIndex = (s) => MONTHS.indexOf(s.slice(0, 3));
const usOrder = () => /^en-(US|PH|CA)/i.test(navigator.language || 'en-US') || navigator.language === 'en';

function nextWeekday(now, dow, forceNext) {
  const d = new Date(now);
  let diff = (dow - d.getDay() + 7) % 7;
  if (diff === 0 && forceNext) diff = 7;
  d.setDate(d.getDate() + diff);
  return d;
}

function findDay(t, now) {
  let m;
  const res = (index, text, date, opts = {}) => ({ index, end: index + text.length, date, ...opts });
  if ((m = t.match(/\bday after tomorrow\b/))) { const d = new Date(now); d.setDate(d.getDate() + 2); return res(m.index, m[0], d); }
  if ((m = t.match(/\b(today|tonight|tomorrow|tmrw|tmr)\b/))) {
    const d = new Date(now);
    if (m[1].startsWith('tm') || m[1] === 'tomorrow') d.setDate(d.getDate() + 1);
    return res(m.index, m[0], d, m[1] === 'tonight' ? { hour: 20 } : {});
  }
  if ((m = t.match(/\b(end of (?:the )?day|eod)\b/))) return res(m.index, m[0], new Date(now), { hour: 17 });
  if ((m = t.match(/\b(end of (?:the )?week|eow)\b/))) return res(m.index, m[0], nextWeekday(now, 5, false), { hour: 17 });
  if ((m = t.match(/\bnext week\b/))) return res(m.index, m[0], nextWeekday(now, 1, true));
  if ((m = t.match(/\b(?:this )?weekend\b/))) return res(m.index, m[0], nextWeekday(now, 6, false), { hour: 10 });
  if ((m = t.match(/\bnext month\b/))) { const d = new Date(now); d.setMonth(d.getMonth() + 1, 1); return res(m.index, m[0], d); }
  if ((m = t.match(/\b(?:(next|this|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?\b/))) {
    return res(m.index, m[0], nextWeekday(now, DAYS.indexOf(m[2]), m[1] === 'next'));
  }
  if ((m = t.match(/\b(next|this|on)\s+(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/))) {
    return res(m.index, m[0], nextWeekday(now, ABBR[m[2]], m[1] === 'next'));
  }
  if ((m = t.match(/\b(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\b(?=\s+(?:at\s+)?\d)/))) {
    return res(m.index, m[0], nextWeekday(now, ABBR[m[1]], false));
  }
  if ((m = t.match(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`)))) {
    return res(m.index, m[0], monthDay(now, monthIndex(m[1]), +m[2]));
  }
  if ((m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b`)))) {
    return res(m.index, m[0], monthDay(now, monthIndex(m[2]), +m[1]));
  }
  if ((m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
    let [a, b] = [+m[1], +m[2]];
    const [mo, da] = usOrder() ? [a, b] : [b, a];
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      const d = monthDay(now, mo - 1, da);
      if (m[3]) d.setFullYear(m[3].length === 2 ? 2000 + +m[3] : +m[3]);
      return res(m.index, m[0], d);
    }
  }
  return null;
}

function monthDay(now, month, day) {
  const d = new Date(now.getFullYear(), month, day, DEFAULT_HOUR);
  if (d < new Date(now.getTime() - 86400000)) d.setFullYear(d.getFullYear() + 1);
  return d;
}

function guessHour(h) { return h === 12 ? 12 : h >= 1 && h <= 7 ? h + 12 : h; }

function findTime(t) {
  let m;
  if ((m = t.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|am|pm)(?![a-z])/))) {
    let h = +m[1] % 12; const min = +(m[2] || 0);
    if (m[3].startsWith('p')) h += 12;
    if (+m[1] <= 12 && min < 60) return { index: m.index, end: m.index + m[0].length, hour: h, minute: min };
  }
  if ((m = t.match(/\b(noon|midday|midnight)\b/))) return { index: m.index, end: m.index + m[0].length, hour: m[1] === 'midnight' ? 23 : 12, minute: m[1] === 'midnight' ? 59 : 0 };
  if ((m = t.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\b/))) {
    const h = +m[1], min = +(m[2] || 0);
    if (h <= 23 && min < 60) return { index: m.index, end: m.index + m[0].length, hour: h > 12 ? h : guessHour(h), minute: min };
  }
  if ((m = t.match(/\b(\d{1,2}):(\d{2})\b/))) {
    const h = +m[1], min = +m[2];
    if (h <= 23 && min < 60) return { index: m.index, end: m.index + m[0].length, hour: h > 12 || h === 0 ? h : guessHour(h), minute: min };
  }
  return null;
}

function findPartOfDay(t) {
  const m = t.match(/\b(?:in the |this )?(morning|afternoon|evening|night)\b/);
  if (!m) return null;
  const hour = { morning: 9, afternoon: 15, evening: 18, night: 20 }[m[1]];
  return { index: m.index, end: m.index + m[0].length, hour, minute: 0, explicit: /this|in the/.test(m[0]) };
}

function findRelative(t, now) {
  let m;
  if ((m = t.match(/\bin\s+half\s+an?\s+hour\b/))) return { index: m.index, end: m.index + m[0].length, date: new Date(now.getTime() + 30 * 60000) };
  m = t.match(/\bin\s+(an?|\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w)\b/);
  if (!m) return null;
  const n = NUMS[m[1]] ?? +m[1];
  const u = m[2][0];
  const ms = u === 'm' ? 60000 : u === 'h' ? 3600000 : u === 'd' ? 86400000 : 604800000;
  const d = new Date(now.getTime() + n * ms);
  if (u === 'd' || u === 'w') d.setHours(DEFAULT_HOUR, 0, 0, 0);
  else d.setSeconds(0, 0);
  return { index: m.index, end: m.index + m[0].length, date: d };
}

export function parseDate(text, now = new Date()) {
  if (!text) return null;
  const t = text.toLowerCase();
  const rel = findRelative(t, now);
  if (rel) return { date: rel.date, text: text.slice(rel.index, rel.end), index: rel.index };

  const day = findDay(t, now);
  const time = findTime(t);
  const part = findPartOfDay(t);
  if (!day && !time && !(part && part.explicit)) return null;

  let date;
  const spans = [];
  if (day) {
    date = new Date(day.date);
    spans.push(day);
    const tm = time || (part && Math.abs(part.index - day.end) < 4 ? part : null);
    if (tm) { date.setHours(tm.hour, tm.minute, 0, 0); spans.push(tm); }
    else date.setHours(day.hour ?? DEFAULT_HOUR, 0, 0, 0);
  } else {
    const tm = time || part;
    date = new Date(now);
    date.setHours(tm.hour, tm.minute, 0, 0);
    if (date <= now) date.setDate(date.getDate() + 1);
    spans.push(tm);
  }
  const start = Math.min(...spans.map((s) => s.index));
  const end = Math.max(...spans.map((s) => s.end));
  return { date, text: text.slice(start, end), index: start };
}

// Remove the matched phrase from a title ("Dentist tomorrow 3pm" -> "Dentist")
export function stripDate(text, match) {
  if (!match) return text;
  return (text.slice(0, match.index) + text.slice(match.index + match.text.length)).replace(/\s{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
}
