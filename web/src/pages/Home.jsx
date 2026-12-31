import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Play, WifiOff, FolderPlus, ImageOff, Tags, Copy, Download, Library, Settings2 } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get } from '../lib/api.js';
import { Cover, Notice, Empty, Loading } from '../components/ui.jsx';
import { plural, fmtLong } from '../lib/util.js';
import { useMenus } from '../components/menus.jsx';
import { Row } from '../components/Carousel.jsx';
import { usePins } from '../lib/pins.js';
import { useHome, WIDGETS } from '../lib/homeLayout.js';
import { HomeCustomize } from '../components/HomeCustomize.jsx';
import { Widget } from './homeWidgets.jsx';
import { resolvePin } from '../lib/quickplay.js';
import { useCtxMenu } from '../components/ui.jsx';
import { Shuffle, Clock, Heart, History, Tags as TagIcon, User, ListMusic, Disc3 as DiscIcon, Filter, X as XIcon } from 'lucide-react';

const PIN_ICON = { shuffle: Shuffle, recent: Clock, favorites: Heart, forgotten: History, genre: TagIcon, artist: User, playlist: ListMusic, album: DiscIcon, filter: Filter };

export function QuickPlay() {
  const { pid, caps, fail, me } = useApp();
  const personal = Boolean(me?.perms?.includes('personal')); // a visitor has no favorites or listening history of their own
  const p = usePlayer();
  const pins = usePins();
  const open = useCtxMenu();
  const [busy, setBusy] = useState(null);
  const list = pins.list.filter((x) => (x.type !== 'favorites' || caps.favorites || caps.files) && (personal || !['favorites', 'forgotten'].includes(x.type)));
  const go = async (pin, i, mode) => {
    setBusy(i);
    try {
      const songs = await resolvePin(pin, pid, caps);
      if (!songs.length) throw new Error('Nothing to play there yet');
      if (mode === 'next') p.addToQueue(songs, pid, { nextUp: true });
      else if (mode === 'queue') p.addToQueue(songs, pid);
      else p.playList(songs, 0, pid);
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };
  return (
    <section className="section">
      <div className="section-head"><h2>Quick play</h2><span className="faint" style={{ fontSize: 12.5 }}>Right-click an artist, album, playlist or genre → Pin to Quick play</span></div>
      <div className="quick">
        {list.map((pin, i) => {
          const I = PIN_ICON[pin.type] || Shuffle;
          return (
            <button
              key={`${pin.type}-${pin.id || pin.name}`}
              className="quick-btn"
              onClick={() => go(pin, i)}
              onContextMenu={(e) =>
                open(e, [
                  { heading: pin.name },
                  { label: 'Play', icon: Shuffle, onClick: () => go(pin, i) },
                  { label: 'Play next', icon: Clock, onClick: () => go(pin, i, 'next') },
                  { label: 'Add to the queue', icon: ListMusic, onClick: () => go(pin, i, 'queue') },
                  'sep',
                  i > 0 && { label: 'Move left', onClick: () => pins.move(i, i - 1) },
                  { label: 'Remove from Quick play', icon: XIcon, danger: true, onClick: () => pins.remove(i) },
                  { label: 'Reset Quick play', onClick: pins.reset },
                ])
              }
            >
              {pin.cover ? <img src={`/api/p/${pid}/cover/${encodeURIComponent(pin.cover)}?size=120`} alt="" /> : <span className="qi"><I /></span>}
              <span className="ellipsis">{pin.name}</span>
              {busy === i && <span className="spinner" style={{ marginLeft: 'auto' }} />}
            </button>
          );
        })}
      </div>
    </section>
  );
}


export const GENRE_COLORS = ['#8b5cf6', '#22c55e', '#f97316', '#06b6d4', '#ec4899', '#eab308', '#3b82f6', '#ef4444', '#14b8a6', '#a855f7'];

/** The round play button on a cover. */
export function PlayAlbum({ a, pid }) {
  const p = usePlayer();
  const { fail } = useApp();
  return (
    <button className="play-fab" aria-label={`Play ${a.name}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); get(`p/${pid}/albums/${encodeURIComponent(a.id)}`).then((full) => p.playList(full.songs, 0, pid), fail); }}>
      <Play size={20} fill="currentColor" />
    </button>
  );
}

/** A genre: press it for its albums, or its play button for a shuffle of it. */
export function GenreTile({ g, i }) {
  const { pid, caps, fail } = useApp();
  const p = usePlayer();
  const menus = useMenus();
  const play = () => resolvePin({ type: 'genre', name: g.name }, pid, caps).then((songs) => songs.length && p.playList(songs, 0, pid), fail);
  return (
    <div className="genre" style={{ '--g': GENRE_COLORS[i % GENRE_COLORS.length] }} onContextMenu={(e) => menus.genre(e, g)}>
      <Link className="ellipsis" to={`/albums?genre=${encodeURIComponent(g.name)}`}>{g.name}</Link>
      <small>{g.songCount}</small>
      <button className="play-fab" onClick={play} aria-label={`Play ${g.name}`}><Play size={14} fill="currentColor" /></button>
    </div>
  );
}

export function AlbumTile({ a, pid }) {
  const nav = useNavigate();
  const menus = useMenus();
  return (
    <div className="tile" onContextMenu={(e) => menus.album(e, a)} onClick={() => nav(`/album/${encodeURIComponent(a.id)}`)} role="link" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`/album/${encodeURIComponent(a.id)}`)}>
      <div className="tile-art">
        <Cover pid={pid} id={a.coverArt} size={300} />
        <PlayAlbum a={a} pid={pid} />
      </div>
      <span className="t ellipsis">{a.name}</span>
      <span className="s ellipsis">{[a.artist, a.year, a.rating > 0 && `★ ${a.rating}`].filter(Boolean).join(', ')}</span>
    </div>
  );
}

export function Shelf({ title, items, pid, more }) {
  if (!items?.length) return null;
  return (
    <Row title={title} more={more} count={items.length}>{items.map((a) => <AlbumTile key={a.id} a={a} pid={pid} />)}</Row>
  );
}

export function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Late night listening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function Home() {
  const { pid, profile, caps, me, isAdmin } = useApp();
  const personal = Boolean(me?.perms?.includes('personal'));
  const layout = useHome(me?.user);
  // The random albums stay the same until the app is opened again: a new mix on every return would swap them while you reach for one.
  // shortcut: one deleted meanwhile is still among them, drop it here if that ever bothers.
  const { data, loading, error } = useLoad((had) => (pid ? get(`p/${pid}/home`).then((d) => (had?.random?.length ? { ...d, random: had.random } : d)) : null), [pid], 'home');
  const stats = useLoad(() => (pid && caps.files ? get(`p/${pid}/stats`) : null), [pid, caps.files], 'library-stats');
  const [editing, setEditing] = useState(false);
  if (!profile)
    return (
      <Empty icon={Library} title="No library yet" action={isAdmin && <Link className="btn primary" to="/settings/profiles?add=1">Add your music</Link>}>
        Connect a Navidrome, Jellyfin or OpenSubsonic server, or point to a folder with music.
      </Empty>
    );
  const ctx = { pid, profile, caps, me, data, library: stats.data, personal };
  // What is on, for this person: a visitor has no listening of their own; folder-only features need files.
  const list = layout.widgets.filter((w) => w.on && (!WIDGETS[w.id].needs || (WIDGETS[w.id].needs === 'personal' ? personal : caps.files)));
  return (
    <div className={layout.compact ? 'home compact' : 'home'}>
      {caps.offline && (
        <Notice kind="warn" icon={WifiOff}>
          <b>{profile.name} can’t be reached.</b> {caps.files ? 'You’re seeing your local files; they still play and can be edited.' : 'Link its music folder to keep working while it’s down.'}
        </Notice>
      )}
      {loading && !data && <div style={{ marginTop: 24 }}><Loading kind="grid" rows={6} /></div>}
      {error && <Notice kind="danger">{error.message}</Notice>}
      <div className="home-grid">
        {list.map((w) => (
          <div key={w.id} className={`home-w ${w.size === 'half' ? 'half' : 'full'}`}>
            <Widget id={w.id} layout={layout} ctx={ctx} />
          </div>
        ))}
      </div>
      {!list.length && <Empty icon={Library} title="Your Home is empty">Add something with Customize.</Empty>}
      <div className="home-foot"><button className="btn ghost" onClick={() => setEditing(true)}><Settings2 /> Customize Home</button></div>
      {editing && <HomeCustomize layout={layout} personal={personal} files={caps.files} onClose={() => setEditing(false)} />}
    </div>
  );
}
