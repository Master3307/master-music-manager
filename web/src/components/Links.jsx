import { Link } from 'react-router';
import { useApp } from '../lib/app.jsx';

// The same id the server makes for an artist found in the local files.
const localArtist = (name) => `lr:${btoa(unescape(encodeURIComponent(name))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

const stop = (e) => e.stopPropagation(); // a row's own click (select, play) must not fire too

/** "A, B" where each artist opens their page; falls back to a search when the server gave no ids. */
export function ArtistLinks({ song, className }) {
  const { caps } = useApp();
  // No list from the server: split only on separators that are never part of a name.
  const split = (song?.artist || '').split(/\s*(?:;| \/ | feat\.? | ft\.? )\s*/i).filter(Boolean);
  const list = song?.artists?.length ? song.artists : split.length > 1 ? split.map((name) => ({ name })) : song?.artist ? [{ id: song.artistId, name: song.artist }] : [];
  if (!list.length) return null;
  return (
    <span className={className}>
      {list.map((a, i) => (
        <span key={`${a.id}-${i}`}>
          {i > 0 && ', '}
          <Link className="ent-link" to={a.id || caps.files ? `/artist/${encodeURIComponent(a.id || localArtist(a.name))}` : `/search?q=${encodeURIComponent(a.name)}`} onClick={stop} onDoubleClick={stop}>
            {a.name}
          </Link>
        </span>
      ))}
    </span>
  );
}

export function AlbumLink({ song, className }) {
  if (!song?.album) return null;
  return (
    <Link className={`ent-link ${className || ''}`} to={song.albumId ? `/album/${encodeURIComponent(song.albumId)}` : `/search?q=${encodeURIComponent(song.album)}`} onClick={stop} onDoubleClick={stop}>
      {song.album}
    </Link>
  );
}
