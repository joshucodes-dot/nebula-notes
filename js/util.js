// Small shared helpers.

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// FNV-1a string hash -> unsigned 32-bit int
export function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
// Deterministic 0..1 value from a string + salt
export const rand01 = (str, salt = 0) => (hash(str + ':' + salt) % 100000) / 100000;

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);

export function debounce(fn, ms) {
  let t;
  const d = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  d.flush = (...args) => { clearTimeout(t); fn(...args); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const pad2 = (n) => String(n).padStart(2, '0');
export function dayKey(d = new Date()) {
  d = new Date(d);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export function startOfDay(d = new Date()) {
  const x = new Date(d); x.setHours(0, 0, 0, 0); return x;
}

const DAY = 86400000;
export const MIN = 60000, HOUR = 3600000, DAY_MS = DAY;

export function formatTime(d) {
  return new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function formatDate(d, opts = {}) {
  const x = new Date(d);
  const sameYear = x.getFullYear() === new Date().getFullYear();
  return x.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), ...opts });
}

// "Today 3:00 PM", "Tomorrow 9:00 AM", "Tue 3:00 PM", "Dec 12, 9:00 AM"
export function formatDue(ts) {
  const d = new Date(ts);
  const today = startOfDay();
  const diffDays = Math.round((startOfDay(d) - today) / DAY);
  const time = formatTime(d);
  if (diffDays === 0) return `Today ${time}`;
  if (diffDays === 1) return `Tomorrow ${time}`;
  if (diffDays === -1) return `Yesterday ${time}`;
  if (diffDays > 1 && diffDays < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return `${formatDate(d)}, ${time}`;
}

export function relTime(ts) {
  const diff = Date.now() - ts;
  if (diff < MIN) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m ago`;
  if (diff < DAY && new Date(ts).getDate() === new Date().getDate()) return `${Math.floor(diff / HOUR)}h ago`;
  const days = Math.round((startOfDay() - startOfDay(ts)) / DAY);
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Date(ts).toLocaleDateString([], { weekday: 'long' });
  return formatDate(ts);
}

export function dueStatus(ts) {
  if (!ts) return null;
  const now = Date.now();
  if (ts < now) return 'overdue';
  const days = Math.round((startOfDay(ts) - startOfDay()) / DAY);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return 'week';
  return 'later';
}

// Star colors for tags, from hot/blue to cool/red (spectral classes O B A F G K M).
export const SPECTRAL = [
  { cls: 'O', name: 'Blue giant', color: '#6fa8ff' },
  { cls: 'B', name: 'Blue-white', color: '#7fe0ff' },
  { cls: 'A', name: 'Violet', color: '#c3a6ff' },
  { cls: 'F', name: 'White', color: '#fff3d1' },
  { cls: 'G', name: 'Yellow', color: '#ffd45e' },
  { cls: 'K', name: 'Orange', color: '#ff9b4a' },
  { cls: 'M', name: 'Red dwarf', color: '#ff6470' },
];
export const DEFAULT_STAR = '#e8ecff';
export const tagColor = (tag) => SPECTRAL[hash(tag.toLowerCase()) % SPECTRAL.length].color;

export const SYSTEM_COLORS = ['#ffcf6b', '#8fd3ff', '#ff8fb1', '#a0ffb8', '#c3a6ff', '#ffa86b', '#7f9bff'];

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export const haptic = (ms = 8) => { try { navigator.vibrate?.(ms); } catch {} };

export const wordCount = (s) => (s.trim().match(/\S+/g) || []).length;

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// Share a file with the system share sheet when possible (best on iPhone), else download it.
export async function shareOrDownload(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
