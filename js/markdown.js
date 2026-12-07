// Markdown-lite renderer: headings, bold/italic/strike/code, lists, checkboxes,
// quotes, rules, links, [[wiki links]] and #tags. Checkboxes carry their source line number.
import { escapeHtml, tagColor } from './util.js';
import { CHECK_RE } from './store.js';

const TAG_RE = /(^|[\s(,])#([\p{L}\p{N}][\p{L}\p{N}_\-/]*)/gu;

export function inline(src) {
  const slots = [];
  const keep = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = escapeHtml(src);
  s = s.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => keep(`<a href="${u}" target="_blank" rel="noopener">${t}</a>`));
  s = s.replace(/\[\[([^\[\]]+)\]\]/g, (_, t) => keep(`<a class="md-wiki" data-link="${t}">${t}</a>`));
  s = s.replace(/\bhttps?:\/\/[^\s<]*[^\s<.,;:!?)'"]/g, (u) => keep(`<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`));
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?![*\w])/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\w])_(?!\s)([^_]+?)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~(.+?)~~/g, '<del>$1</del>');
  s = s.replace(TAG_RE, (m, pre, tag) =>
    /^\d+$/.test(tag) ? m : `${pre}<span class="md-tag" data-tag="${tag.toLowerCase()}" style="--c:${tagColor(tag)}">#${tag}</span>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[+i]);
}

export function render(body) {
  const lines = body.split('\n');
  const out = [];
  let list = null;
  let code = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const openList = (type) => { if (list !== type) { closeList(); out.push(`<${type}>`); list = type; } };

  lines.forEach((line, i) => {
    if (line.trim().startsWith('```')) {
      if (code) { out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`); code = null; }
      else { closeList(); code = []; }
      return;
    }
    if (code) { code.push(line); return; }
    let m;
    if ((m = line.match(CHECK_RE))) {
      closeList();
      const done = (m[2] || '').toLowerCase() === 'x';
      out.push(`<div class="md-check${done ? ' done' : ''}" data-line="${i}" role="checkbox" aria-checked="${done}" style="--indent:${Math.min(4, Math.floor(m[1].length / 2))}"><span class="box"></span><span class="txt">${inline(m[3]) || '&nbsp;'}</span></div>`);
    } else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      closeList();
      const lvl = m[1].length + 1;
      out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`);
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      closeList(); out.push('<hr>');
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      closeList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`);
    } else if ((m = line.match(/^\s*[-*•]\s*(.*)$/)) && /^\s*[-*•](\s|$)/.test(line)) {
      openList('ul'); out.push(`<li>${inline(m[1]) || '&nbsp;'}</li>`);
    } else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)$/))) {
      openList('ol'); out.push(`<li value="${m[1]}">${inline(m[2])}</li>`);
    } else if (!line.trim()) {
      closeList(); out.push('<div class="md-gap"></div>');
    } else {
      closeList(); out.push(`<p>${inline(line)}</p>`);
    }
  });
  if (code) out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
  closeList();
  return out.join('');
}

// Plain-text preview (for cards and lists)
export function plain(body, max = 140) {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .split('\n').map((l) => l.replace(CHECK_RE, (m, a, b, t) => (b && b.trim() ? '✓ ' : '○ ') + t)
      .replace(/^#+\s*/, '').replace(/^\s*[-*•]\s+/, '• ').replace(/^>\s?/, ''))
    .filter((l) => l.trim()).join('  ·  ')
    .replace(/\*\*|~~|`|\[\[|\]\]/g, '')
    .slice(0, max);
}
