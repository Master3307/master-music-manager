import { useEffect, useRef, useState } from 'react';
import { Clock, X, Filter, User, Disc3, Music2, Terminal as TerminalIcon, Search, CornerDownLeft } from 'lucide-react';
import { get } from '../lib/api.js';
import { store, cx } from '../lib/util.js';
import { Cover } from './ui.jsx';

// Things that can go in front of a colon or comparison in the search box.
const FILTERS = [
  ['artist:', 'songs by an artist'], ['album:', 'songs from an album'], ['title:', 'by title'], ['genre:', 'by genre'],
  ['year>2010', 'newer than a year'], ['year<2000', 'older than a year'], ['bitrate<192', 'low quality'], ['has:cover', 'with a cover'], ['-has:cover', 'without a cover'],
  ['missing:album', 'missing a tag'], ['ext:flac', 'by file type'], ['filename:*remix*', 'by file name'],
];
const COMMANDS = [
  ['help', 'everything a command can do'], ['replace artist " & " " / "', 'swap text in a tag'], ['set genre = Phonk where artist:kordhell', 'set a tag for some songs'],
  ['tidy', 'clean up titles and albums (video ids, release tags)'], ['watermark on', 'mark songs as managed (a MANAGED_BY tag)'], ['watermark off', 'take the mark off again'], ['case title title', 'Capitalize Each Word'], ['parse "{track} - {title}"', 'tags from file names'], ['organize', 'move files into their folders'],
];
const MAX_RECENT = 6;
const recents = () => store.get('recentSearches', []);
export function rememberSearch(q) {
  const t = q.trim();
  if (t.length < 2 || t.startsWith('>')) return;
  store.set('recentSearches', [t, ...recents().filter((x) => x !== t)].slice(0, MAX_RECENT));
}

/** What to offer for the text in the search box. Returns { items, loading }: items are { group, kind, label, sub?, cover?, to?, fill?, remove? }. */
export function useSuggestions(q, { pid, onLibrary, enabled }) {
  const [found, setFound] = useState(null);
  const [recent, setRecent] = useState(recents);
  const seq = useRef(0);
  const text = q.trim();
  const token = q.match(/(?:^|\s)(-?[\w]+[:=<>~]?"?[^\s"]*)$/)?.[1] || ''; // the word being typed
  const valueOf = token.match(/^(artist|album):"?(.*)$/i);
  const term = q.startsWith('>') ? '' : valueOf ? valueOf[2] : onLibrary ? '' : text;

  useEffect(() => {
    setFound(null);
    if (!enabled || term.length < 2) return undefined;
    const mine = ++seq.current;
    const t = setTimeout(() => {
      get(`p/${pid}/search`, { q: term }).then((r) => mine === seq.current && setFound(r)).catch(() => mine === seq.current && setFound(null));
    }, 180);
    return () => clearTimeout(t);
  }, [term, pid, enabled]);
  useEffect(() => { if (enabled) setRecent(recents()); }, [enabled]);

  const items = [];
  if (!enabled) return { items, loading: false };
  if (q.startsWith('>')) {
    const w = q.slice(1).trim().toLowerCase();
    for (const [c, d] of COMMANDS) if (!w || c.startsWith(w) || c.includes(w)) items.push({ group: 'Commands', kind: 'cmd', label: c, sub: d, fill: `> ${c}` });
    return { items: items.slice(0, 6), loading: false };
  }
  if (!text) {
    for (const r of recent) items.push({ group: 'Recent', kind: 'recent', label: r, fill: r, go: true, remove: () => { store.set('recentSearches', recents().filter((x) => x !== r)); setRecent(recents()); } });
    for (const [f, d] of FILTERS.slice(0, 6)) items.push({ group: 'Narrow it down', kind: 'filter', label: f, sub: d, fill: f });
    return { items, loading: false };
  }
  // The word being typed starts a filter: offer to finish it.
  if (token && !/[\s]/.test(token) && !valueOf) {
    const w = token.toLowerCase();
    for (const [f, d] of FILTERS) if (f.toLowerCase().startsWith(w) && f.toLowerCase() !== w) items.push({ group: 'Filters', kind: 'filter', label: f, sub: d, replace: token, fill: f });
  }
  if (valueOf) {
    for (const a of found?.artists?.slice(0, 4) || []) if (valueOf[1].toLowerCase() === 'artist') items.push({ group: 'Artists', kind: 'artist', label: a.name, cover: a.coverArt || a.id, replace: token, fill: `artist:"${a.name}"`, go: true });
    for (const a of found?.albums?.slice(0, 4) || []) if (valueOf[1].toLowerCase() === 'album') items.push({ group: 'Albums', kind: 'album', label: a.name, sub: a.artist, cover: a.coverArt, replace: token, fill: `album:"${a.name}"`, go: true });
  } else if (!onLibrary) {
    for (const a of found?.artists?.slice(0, 3) || []) items.push({ group: 'Artists', kind: 'artist', label: a.name, cover: a.coverArt || a.id, to: `/artist/${encodeURIComponent(a.id)}` });
    for (const a of found?.albums?.slice(0, 3) || []) items.push({ group: 'Albums', kind: 'album', label: a.name, sub: [a.artist, a.year].filter(Boolean).join(' · '), cover: a.coverArt, to: `/album/${encodeURIComponent(a.id)}` });
    for (const s of found?.songs?.slice(0, 4) || []) items.push({ group: 'Songs', kind: 'song', label: s.title, sub: [s.artist, s.album].filter(Boolean).join(' · '), cover: s.coverArt, to: s.albumId ? `/album/${encodeURIComponent(s.albumId)}` : `/search?q=${encodeURIComponent(`${s.artist} ${s.title}`)}` });
  }
  return { items, loading: term.length >= 2 && !found };
}

const ICONS = { recent: Clock, filter: Filter, artist: User, album: Disc3, song: Music2, cmd: TerminalIcon };

/** The list under the search box. `at` is the highlighted row; picking is done by the parent (mouse or Enter). */
export function SuggestList({ items, loading, at, setAt, onPick, query, pid }) {
  if (!items.length && !loading) return null;
  let last = null;
  return (
    <div className="suggest" role="listbox" id="suggest-list">
      {items.map((it, i) => {
        const Icon = ICONS[it.kind] || Search;
        const head = it.group !== last ? <div className="suggest-head" role="presentation">{it.group}</div> : null;
        last = it.group;
        return (
          <div key={`${it.kind}-${it.label}-${i}`}>
            {head}
            <div role="option" aria-selected={i === at} className={cx('suggest-row', i === at && 'on')} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); onPick(it); }}>
              {it.cover ? <Cover pid={pid} id={it.cover} size={80} className="suggest-cover" round={it.kind === 'artist'} /> : <Icon className="suggest-icon" />}
              <span className="grow" style={{ minWidth: 0 }}>
                <span className={cx('ellipsis', (it.kind === 'filter' || it.kind === 'cmd') && 'mono')} style={{ display: 'block' }}>{it.label}</span>
                {it.sub && <small className="ellipsis" style={{ display: 'block' }}>{it.sub}</small>}
              </span>
              {it.remove && <button className="btn icon small ghost" aria-label={`Forget “${it.label}”`} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); it.remove(); }}><X /></button>}
              {i === at && !it.remove && <CornerDownLeft size={14} className="faint" />}
            </div>
          </div>
        );
      })}
      {loading && <div className="suggest-head">Looking for “{query.trim()}”…</div>}
    </div>
  );
}
