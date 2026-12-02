import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate, Link } from 'react-router';
import { useApp } from './lib/app.jsx';
import { usePlayer } from './lib/player.jsx';
import { Topbar, Rail, SubNav, Toasts, useInboxCount } from './components/Shell.jsx';
import { Deck, Capsule, ExtrasSheet } from './components/Deck.jsx';
import { FullPlayer } from './components/FullPlayer.jsx';
import { MiniPlayer } from './components/MiniPlayer.jsx';
import { CaptureDialog } from './components/CaptureDialog.jsx';
import { useSidebar, setSidebar, usePlayerUi } from './lib/playerUi.js';
import { AddressSync } from './components/AddressSync.jsx';
import { ErrorPage } from './components/ErrorPage.jsx';
import { TourOffer } from './components/Tour.jsx';
import { Spinner, JobDock } from './components/ui.jsx';
import { store, cx } from './lib/util.js';
import { get } from './lib/api.js';
import { useMenus } from './components/menus.jsx';
import DemoNotice from './components/DemoNotice.jsx';
import { ConnectedBar } from './components/Devices.jsx';
import { Shortcuts } from './components/Shortcuts.jsx';
import { useLayout } from './lib/layout.js';

const page = (f) => lazy(f);
const Login = page(() => import('./pages/Login.jsx'));
const Setup = page(() => import('./pages/Setup.jsx'));
const Home = page(() => import('./pages/Home.jsx'));
const SearchPage = page(() => import('./pages/Search.jsx'));
const Albums = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Albums })));
const Album = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Album })));
const Artists = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Artists })));
const Artist = page(() => import('./pages/Artist.jsx'));
const AtArtist = page(() => import('./pages/AtArtist.jsx'));
const Genres = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Genres })));
const Folders = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Folders })));
const Favorites = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Favorites })));
const Radio = page(() => import('./pages/Browse.jsx').then((m) => ({ default: m.Radio })));
const Playlists = page(() => import('./pages/Playlists.jsx').then((m) => ({ default: m.Playlists })));
const Playlist = page(() => import('./pages/Playlists.jsx').then((m) => ({ default: m.Playlist })));
const Library = page(() => import('./pages/Library.jsx'));
const RadioHistory = page(() => import('./pages/RadioHistory.jsx'));
const RadioBrowse = page(() => import('./pages/RadioBrowse.jsx'));
const MidiEditor = page(() => import('./pages/MidiEditor.jsx'));
const Duplicates = page(() => import('./pages/Duplicates.jsx'));
const Organize = page(() => import('./pages/Tools.jsx').then((m) => ({ default: m.Organize })));
const ExportPage = page(() => import('./pages/Tools.jsx').then((m) => ({ default: m.Export })));
const Trash = page(() => import('./pages/Tools.jsx').then((m) => ({ default: m.Trash })));
const Add = page(() => import('./pages/Add.jsx'));
const InboxPage = page(() => import('./pages/Inbox.jsx'));
const Stats = page(() => import('./pages/Stats.jsx').then((m) => ({ default: m.Listening })));
const LibraryStats = page(() => import('./pages/Stats.jsx').then((m) => ({ default: m.LibraryStats })));
const Wrapped = page(() => import('./pages/Wrapped.jsx'));
const Scrobbles = page(() => import('./pages/Scrobbles.jsx'));
const Shares = page(() => import('./pages/Shares.jsx'));
const Everywhere = page(() => import('./pages/Everywhere.jsx'));
const Settings = page(() => import('./pages/settings/Settings.jsx'));

function Loading() {
  return (
    <div className="deck-idle" style={{ minHeight: 240 }}>
      <Spinner />
    </div>
  );
}

function Shell() {
  const { pathname } = useLocation();
  const { has } = useApp();
  const p = usePlayer();
  const side = useSidebar(); // the sidebar: separate from the bar along the bottom
  const ui = usePlayerUi();
  const deck = side.open;
  const setDeck = (v) => setSidebar((s) => ({ open: typeof v === 'function' ? v(s.open) : v, withBar: false })); // the buttons at the top and on a phone open the whole player
  const [extras, setExtras] = useState(false);
  const [full, setFull] = useState(false);
  const [capture, setCapture] = useState(false);
  useEffect(() => {
    const open = () => setFull(true);
    const cap = () => setCapture(true);
    window.addEventListener('mmm:fullplayer', open);
    window.addEventListener('mmm:capture', cap);
    return () => {
      window.removeEventListener('mmm:fullplayer', open);
      window.removeEventListener('mmm:capture', cap);
    };
  }, []);
  const inbox = useInboxCount();
  const layout = useLayout();
  const menus = useMenus();
  // App shortcut "Shuffle everything" (long-press the app icon): /?do=shuffle.
  const { pid, toast } = useApp();
  const nav = useNavigate();
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get('do') !== 'shuffle' || !pid) return;
    nav('/', { replace: true });
    get(`p/${pid}/random`, { size: 300 })
      .then((songs) => {
        p.playList(songs, 0, pid);
        // Browsers may want a tap before sound starts.
        setTimeout(() => !p.audio?.paused || toast('Shuffled. Press play to start.'), 1200);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'p' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !e.ctrlKey && !e.metaKey) setSidebar((x) => (x.open ? { open: false, withBar: false } : { open: true, withBar: matchMedia('(min-width: 821px)').matches && ui.keepBar }));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const lastPath = useRef(pathname);
  useEffect(() => {
    const was = lastPath.current;
    lastPath.current = pathname;
    const content = document.querySelector('.content');
    // Between two settings pages only the page next to the side list starts at its top: the list (and the search above it) stays where it is.
    if (/^\/settings\//.test(was) && /^\/settings\//.test(pathname)) {
      const top = document.querySelector('.settings')?.offsetTop ?? 0;
      if (content && content.scrollTop > top) content.scrollTo(0, top);
      return;
    }
    content?.scrollTo(0, 0);
  }, [pathname]);
  const small = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 820px)').matches;
  const withBar = !small && deck && side.withBar; // opened from Queue or Lyrics in the bar: only that tab, and the bar stays
  const showBar = !small && (!deck || withBar) && p.current;
  return (
    <div className={cx('app', !deck && 'deck-closed', showBar && 'has-bar')} data-nav={layout.nav} data-deck={layout.deck} style={{ '--deck': `${ui.sideWidth}px` }}>
      <div className="ambient" aria-hidden="true" />
      <Topbar deckOpen={deck} toggleDeck={() => setSidebar((x) => (x.open ? { open: false, withBar: false } : { open: true, withBar: !small && ui.keepBar }))} />
      <Rail inboxCount={inbox} />
      <main className="main">
        <SubNav />
        <DemoNotice />
        <ConnectedBar />
        {inbox > 0 && !/^\/(add|inbox)/.test(pathname) && (
          <div className="waiting-bar">
            <span className="grow"><b>{inbox} {inbox === 1 ? 'song is' : 'songs are'} waiting</b> for you to check before they go into your library.</span>
            <Link className="btn small primary" to="/add#review">Check and import</Link>
          </div>
        )}
        <div className="content" id="content" onContextMenu={(e) => !e.defaultPrevented && menus.background(e)}>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/albums" element={<Albums />} />
              <Route path="/album/:id/:slug?" element={<Album />} />
              <Route path="/artists" element={<Artists />} />
              <Route path="/artist/:id/:slug?" element={<Artist />} />
              <Route path="/genres" element={<Genres />} />
              <Route path="/folders" element={<Folders />} />
              <Route path="/favorites" element={<Favorites />} />
              <Route path="/radio" element={<Radio />} />
              {has('radio-directory') && <Route path="/radio/browse" element={<RadioBrowse />} />}
              {has('radio-capture') && <Route path="/radio/history" element={<RadioHistory />} />}
              <Route path="/playlists" element={<Playlists />} />
              <Route path="/playlist/:id/:slug?" element={<Playlist />} />
              <Route path="/smart" element={<Navigate to="/playlists" replace />} />
              <Route path="/library" element={<Library />} />
              {has('midi') && <Route path="/midi/:id" element={<MidiEditor />} />}
              <Route path="/duplicates" element={<Duplicates />} />
              <Route path="/organize" element={<Organize />} />
              <Route path="/export" element={<ExportPage />} />
              <Route path="/trash" element={<Trash />} />
              <Route path="/add" element={<Add />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/stats" element={<Stats />} />
              <Route path="/stats/library" element={<LibraryStats />} />
              <Route path="/wrapped" element={<Wrapped />} />
              <Route path="/scrobbles" element={<Scrobbles />} />
              {has('shares') && <Route path="/shares" element={<Shares />} />}
              <Route path="/everywhere" element={<Everywhere />} />
              <Route path="/settings/*" element={<Settings />} />
              <Route path="*" element={<Unknown />} />
            </Routes>
          </Suspense>
        </div>
      </main>
      {deck && <Deck onClose={() => setDeck(false)} compact={withBar} />}
      {/* One player at a time: the bar, or (while the sidebar is open) the sidebar. */}
      {small ? p.current && !deck && <Capsule onOpen={() => (ui.phoneOpens === 'full' ? setFull(true) : setDeck(true))} /> : (!deck || withBar) && <MiniPlayer onExtras={() => setExtras(true)} />}
      {extras && <ExtrasSheet onClose={() => setExtras(false)} />}
      {full && <FullPlayer onClose={() => setFull(false)} />}
      {capture && has('radio-capture') && p.current?.radio && <CaptureDialog station={{ url: p.current.radio, name: p.current.station }} onClose={() => setCapture(false)} />}
      <AddressSync />
      <Toasts />
      <TourOffer />
      <Shortcuts />
      <JobDock />
    </div>
  );
}

/** An address that isn't a page. /@name is an artist; anything else goes home. */
function Unknown() {
  const { pathname } = useLocation();
  return pathname.startsWith('/@') ? <AtArtist /> : <ErrorPage code={404} />;
}

/** The server can't be reached: the error page, and a quiet retry every few seconds. */
function Offline({ error }) {
  useEffect(() => {
    const t = setInterval(() => fetch('/api/health').then((r) => r.ok && window.location.reload()).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, []);
  return <ErrorPage code={error.status && error.status >= 500 ? error.status : 'offline'} error={error.status ? error : undefined} />;
}

export default function App() {
  const { ready, bootError, me, settings, profiles } = useApp();
  const { pathname } = useLocation();
  if (!ready) return <div className="center-page"><Spinner size={26} /></div>;
  // The server didn't answer at the very start: say so, and keep trying.
  if (bootError && !me) return <Offline error={bootError} />;
  const signedIn = me?.user || me?.guest;
  if (!signedIn && pathname !== '/login') return <Navigate to="/login" replace />;
  const needsSetup = signedIn && (!settings?.setupDone || (!profiles.length && pathname !== '/setup'));
  return (
    <Suspense fallback={<div className="center-page"><Spinner size={26} /></div>}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/setup" element={<Setup />} />
        <Route path="*" element={needsSetup && !pathname.startsWith('/settings') ? <Navigate to="/setup" replace /> : <Shell />} />
      </Routes>
    </Suspense>
  );
}
