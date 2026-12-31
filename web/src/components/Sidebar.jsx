import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import {
  House, Music, Disc3, MicVocal, Tags, Heart, RadioTower, Folder, Network, ListMusic, Plus, ListChecks, Copy, FolderTree, FolderOutput, Trash2, Share2, ChartNoAxesColumn,
  ChartPie, Gift, History, ChevronRight, ChevronLeft, List, Wand2, PanelRight, Settings2,
} from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { get } from '../lib/api.js';
import { cx, fmtLong, playlistCover, plural, store } from '../lib/util.js';
import { useLayout } from '../lib/layout.js';
import { useMenus } from './menus.jsx';
import { Cover, Logo } from './ui.jsx';
import { useSections, Omnibar, ProfilePill, JobsButton, UserButton } from './Shell.jsx';

const ICONS = {
  '/': House, '/library': Music, '/albums': Disc3, '/artists': MicVocal, '/genres': Tags, '/favorites': Heart, '/radio': RadioTower, '/folders': Folder, '/everywhere': Network,
  '/add': Plus, '/inbox': ListChecks, '/duplicates': Copy, '/organize': FolderTree, '/export': FolderOutput, '/trash': Trash2, '/shares': Share2,
  '/stats': ChartNoAxesColumn, '/stats/library': ChartPie, '/wrapped': Gift, '/scrobbles': History,
};
// The pages behind an entry, where the address alone doesn't say it.
const INSIDE = { '/albums': /^\/album\//, '/artists': /^\/(artist\/|@)/, '/radio': /^\/radio\// };
const isAt = (to, path) => path === to || Boolean(INSIDE[to]?.test(path));

/** The same entries the phone has in its bar and tabs, sorted into groups: what you listen to, what you look after, and the numbers. */
function useGroups() {
  const by = Object.fromEntries(useSections().map((s) => [s.id, s.items]));
  const lib = by.library || [];
  const cut = lib.indexOf('|');
  const listen = (cut < 0 ? lib : lib.slice(0, cut)).filter(([to]) => to !== '/playlists');
  const tools = cut < 0 ? [] : lib.slice(cut + 1);
  const songs = tools.filter(([to]) => to === '/library');
  return {
    playlists: lib.some((t) => t[0] === '/playlists'),
    groups: [
      ['library', 'My Library', [...listen.slice(0, 1), ...songs, ...listen.slice(1)]],
      ['manage', 'Manage', [...(by.add || []), ...tools.filter(([to]) => to !== '/library'), ...(by.share || [])]],
      ['stats', 'Statistics', by.stats || []],
    ].filter(([, , items]) => items.length),
  };
}

function Group({ id, label, closed, toggle, tools, children }) {
  return (
    <section className={cx('sb-group', closed && 'closed')}>
      <div className="sb-head">
        <button className="sb-toggle" onClick={() => toggle(id)} aria-expanded={!closed} aria-controls={`sb-${id}`}><span>{label}</span><ChevronRight /></button>
        {tools}
      </div>
      <div className="sb-fold" id={`sb-${id}`} inert={closed}><div>{children}</div></div>
    </section>
  );
}

/** Every playlist you made or keep. Asks again when one is made, changed or deleted anywhere in the app. */
function Playlists({ closed, toggle }) {
  const { pid } = useApp();
  const menus = useMenus();
  const { data, reload } = useLoad(() => (pid ? get(`p/${pid}/playlists`) : null), [pid], 'playlists');
  useEffect(() => {
    const again = () => reload(true);
    window.addEventListener('mmm:playlists', again);
    return () => window.removeEventListener('mmm:playlists', again);
  }, [reload]);
  const list = (data || []).filter((p) => p.smart || !p.section || p.section === 'mine' || p.section === 'saved');
  return (
    <Group id="playlists" label="Playlists" closed={closed} toggle={toggle}
      tools={<>
        <Link className="sb-tool" to="/playlists?new=1" aria-label="New playlist" title="New playlist"><Plus /></Link>
        <NavLink className="sb-tool" to="/playlists" end aria-label="All playlists" title="All playlists"><List /></NavLink>
      </>}>
      {list.map((pl) => (
        <NavLink key={pl.id} className="sb-list" to={`/playlist/${encodeURIComponent(pl.id)}`} onContextMenu={(e) => menus.playlist(e, pl, { onChanged: () => reload(true) })}>
          <Cover src={playlistCover(pid, pl)} icon={pl.smart ? Wand2 : ListMusic} />
          <span><b>{pl.name}</b><small>{plural(pl.songCount || 0, 'song')}{pl.duration ? ` · ${fmtLong(pl.duration)}` : ''}</small></span>
        </NavLink>
      ))}
      {data && !list.length && <p className="sb-none">No playlists yet.</p>}
    </Group>
  );
}

function BackForward() {
  const nav = useNavigate();
  useLocation(); // drawn again after every step, so the arrows know whether there is somewhere to go
  const h = window.navigation; // (not in every browser: both arrows just stay on there)
  return (
    <div className="sb-steps">
      <button className="btn icon ghost" onClick={() => nav(-1)} disabled={h?.canGoBack === false} aria-label="Back" title="Back"><ChevronLeft /></button>
      <button className="btn icon ghost" onClick={() => nav(1)} disabled={h?.canGoForward === false} aria-label="Forward" title="Forward"><ChevronRight /></button>
    </div>
  );
}

/** Everything around the page on a wide screen: search, every page, the playlists, and the account. Phones have Topbar, Rail and SubNav. */
export function Sidebar({ inboxCount, deckOpen, toggleDeck }) {
  const { pathname } = useLocation();
  const { me, update } = useApp();
  const { nav: side } = useLayout();
  const { groups, playlists } = useGroups();
  const here = pathname.startsWith('/playlist/') ? 'playlists' : groups.find(([, , items]) => items.some(([to]) => isAt(to, pathname)))?.[0];
  const [closed, setClosed] = useState(() => store.get('nav.closed', ['stats']).filter((x) => x !== here));
  const toggle = (id) => {
    const next = closed.includes(id) ? closed.filter((x) => x !== id) : [...closed, id];
    setClosed(next);
    store.set('nav.closed', next);
  };
  // Arriving on a page opens its group, so you can always see where you are. (Not saved: it is not something you chose.)
  useEffect(() => setClosed((c) => (c.includes(here) ? c.filter((x) => x !== here) : c)), [here]);
  return (
    <nav className="rail sb" aria-label="Main">
      <div className="sb-top">
        <Link to="/" className="brand" aria-label="Home"><Logo size={26} /><span className="brand-name">{me?.demo ? 'Demo Music' : 'Master Music'}</span></Link>
        <BackForward />
      </div>
      <Omnibar />
      <div className="sb-scroll">
        {groups.map(([id, label, items]) => (
          <Group key={id} id={id} label={label} closed={closed.includes(id)} toggle={toggle}>
            {items.map(([to, name]) => {
              const I = ICONS[to] || Disc3;
              const on = isAt(to, pathname);
              return (
                <Link key={to} to={to} className={cx('sb-item', on && 'active')} aria-current={on ? 'page' : undefined}>
                  <I /><span>{name}</span>
                  {to === '/inbox' && inboxCount > 0 && <span className="badge" title={`${plural(inboxCount, 'song')} waiting for you to check`}>{inboxCount > 99 ? '99+' : inboxCount}</span>}
                </Link>
              );
            })}
          </Group>
        ))}
        {playlists && <Playlists closed={closed.includes('playlists')} toggle={toggle} />}
      </div>
      {update?.update && <Link className="sb-update" to="/settings/system">Version {update.latest.version} is out</Link>}
      <div className="sb-row">
        <Link to="/settings" className={cx('sb-item', pathname.startsWith('/settings') && 'active')} aria-current={pathname.startsWith('/settings') ? 'page' : undefined}><Settings2 /><span>Settings</span></Link>
        <JobsButton />
      </div>
      <div className="sb-foot">
        <UserButton />
        <ProfilePill />
        <button className={cx('btn icon ghost', deckOpen && 'on')} onClick={toggleDeck} aria-label={deckOpen ? 'Close the queue' : 'Open the queue and lyrics'} title={`${deckOpen ? 'Close' : 'Open'} the queue and lyrics (P)`}>
          <PanelRight style={side === 'right' ? { transform: 'scaleX(-1)' } : undefined} />
        </button>
      </div>
    </nav>
  );
}
