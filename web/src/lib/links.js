// How the address bar says where you are. One scheme, so a link can be read before it is opened:
//
//   /album/abc123/modal-soul         the PATH is the place: a page, or one thing with a readable name after its id
//   /library?q=artist:nujabes        the ? is how the page looks: what it is filtered or sorted by
//   /@nujabes                        the @ is an artist: it finds them and takes you to their page
//   …#now=l:42&t=1:23&queue=Kd3x9Q   the # is what is going on in the page, and is never sent to the server:
//                                    now = the song playing, t = how far in, queue = your saved play queue
//                                    song = a song to scroll to and highlight
// Plain functions only, so they can be tested without a browser.

/** 83 → "1:23", 3723 → "1:02:03". */
export function fmtT(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** "83", "1:23", "1:02:03", "1m23s", "1h2m3s" → seconds, or null when it isn't a time. */
export function parseT(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.floor(Number(t));
  if (/^\d+(:\d{1,2}){1,2}$/.test(t)) return t.split(':').reduce((a, x) => a * 60 + Number(x), 0);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m && (m[1] || m[2] || m[3]) ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : null;
}

const KEYS = ['now', 't', 'queue', 'song'];
// Colons and @ stay readable in the address bar.
const enc = (v) => encodeURIComponent(v).replace(/%3A/gi, ':').replace(/%40/g, '@');

/** "#now=l:42&t=1:23&queue=Kd3x" → { now, t (seconds), queue, song, other }. Unknown keys are kept in `other`. */
export function parseHash(hash) {
  const out = { now: null, t: null, queue: null, song: null, other: Object.create(null) }; // no prototype: keys from a link can't reach Object's own
  for (const part of String(hash || '').replace(/^#/, '').split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    let v = i < 0 ? '' : part.slice(i + 1);
    try {
      v = decodeURIComponent(v);
    } catch {
      continue; // a broken % sequence is just ignored
    }
    if (k === 't') out.t = parseT(v);
    else if (KEYS.includes(k)) out[k] = v.slice(0, 200) || null;
    else if (!['__proto__', 'constructor', 'prototype'].includes(k)) out.other[k.slice(0, 40)] = v.slice(0, 200);
  }
  return out;
}

/** The hash with these keys set (null or '' removes one); keys that aren't ours stay as they are. */
export function withHash(hash, patch) {
  const cur = parseHash(hash);
  const next = { ...cur, ...patch };
  const parts = [];
  if (next.now) parts.push(`now=${enc(next.now)}`);
  if (next.now && next.t != null && next.t !== '') parts.push(`t=${typeof next.t === 'number' ? fmtT(next.t) : next.t}`);
  if (next.queue) parts.push(`queue=${enc(next.queue)}`);
  if (next.song) parts.push(`song=${enc(next.song)}`);
  for (const [k, v] of Object.entries(cur.other)) parts.push(v ? `${enc(k)}=${enc(v)}` : enc(k));
  return parts.length ? `#${parts.join('&')}` : '';
}

/** "Modal Soul (Deluxe)" → "modal-soul-deluxe". */
export function slug(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

/** /album/abc → /album/abc/modal-soul (and a renamed one gets its new name). Anything that isn't /kind/id[/slug] is left alone. */
export function canonicalPath(pathname, name) {
  const parts = pathname.split('/');
  const s = slug(name);
  if (!s || parts.length < 3 || parts.length > 4 || parts[0] !== '' || !parts[2]) return pathname;
  return `/${parts[1]}/${parts[2]}/${s}`;
}
