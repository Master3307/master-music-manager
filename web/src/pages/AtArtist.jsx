import { useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useApp } from '../lib/app.jsx';
import { get } from '../lib/api.js';
import { Loading } from '../components/ui.jsx';
import { slug } from '../lib/links.js';

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** /@nujabes: an artist by name. Opens their page when there is one, otherwise a search for the name. */
export default function AtArtist() {
  const { pathname } = useLocation();
  const { pid } = useApp();
  const nav = useNavigate();
  let name = '';
  try {
    name = decodeURIComponent(pathname.slice(2)).replace(/[-_+]/g, ' ').trim();
  } catch {}
  useEffect(() => {
    if (!name) return;
    get(`p/${pid}/search`, { q: name })
      .then((r) => {
        // A library of plain files has no artist list: the artist is found through their songs.
        const viaSong = (r.songs || []).flatMap((x) => x.artists || []).find((a) => norm(a.name) === norm(name));
        const hit = (r.artists || []).find((a) => norm(a.name) === norm(name)) || viaSong || (r.artists || [])[0];
        nav(hit ? `/artist/${encodeURIComponent(hit.id)}/${slug(hit.name)}` : `/search?q=${encodeURIComponent(name)}`, { replace: true });
      })
      .catch(() => nav(`/search?q=${encodeURIComponent(name)}`, { replace: true }));
  }, [name, pid, nav]);
  return name ? <Loading kind="page" /> : <Navigate to="/" replace />;
}
