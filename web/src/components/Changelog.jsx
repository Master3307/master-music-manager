import { Fragment } from 'react';

// Release notes are GitHub-flavoured markdown of a few kinds: headings, bullet lists, bold, `code`, links. Rendered as elements, never as HTML.
const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+)/g;
function inline(text, key) {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    if (part.startsWith('**')) return <b key={`${key}${i}`}>{part.slice(2, -2)}</b>;
    if (part.startsWith('`')) return <code key={`${key}${i}`}>{part.slice(1, -1)}</code>;
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) return <a key={`${key}${i}`} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1].replace(/`/g, '')}</a>;
    if (/^https?:\/\//.test(part)) return <a key={`${key}${i}`} href={part} target="_blank" rel="noopener noreferrer">{part.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}</a>;
    return <Fragment key={`${key}${i}`}>{part}</Fragment>;
  });
}

/** Release notes as readable text. `skipTitle` leaves out the first "What's changed" heading when the version is shown next to it. */
export function Changelog({ text, skipTitle }) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  let list = [];
  const flush = (k) => {
    if (list.length) out.push(<ul key={`u${k}`}>{list}</ul>);
    list = [];
  };
  lines.forEach((raw, i) => {
    const l = raw.trimEnd();
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    const li = l.match(/^\s*[-*]\s+(.*)$/);
    if (li) return void list.push(<li key={i}>{inline(li[1], i)}</li>);
    flush(i);
    if (h) {
      if (skipTitle && out.length === 0 && h[1].length <= 2) return;
      out.push(h[1].length <= 2 ? <h4 key={i}>{inline(h[2], i)}</h4> : <h5 key={i}>{inline(h[2], i)}</h5>);
    } else if (l.trim()) out.push(<p key={i}>{inline(l, i)}</p>);
  });
  flush('end');
  return <div className="changelog">{out.length ? out : <p className="faint">No notes for this version.</p>}</div>;
}
