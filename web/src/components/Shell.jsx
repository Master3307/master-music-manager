import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router';
import {
  Disc3,
  Library,
  Download,
  BarChart3,
  Share2,
  Settings,
  Search,
  Terminal,
  Wifi,
  WifiOff,
  HardDrive,
  ChevronDown,
  Check,
  Activity,
  X,
  Loader2,
  CircleAlert,
  LogOut,
  User,
  KeyRound,
  Sun,
  Moon,
  Monitor,
  Network,
  Plus,
  Smartphone,
} from 'lucide-react';
import { useApp, useLive } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { post, get } from '../lib/api.js';
import { cx, ago, store, isEnter } from '../lib/util.js';
import { Logo, Menu, MenuItem, MenuSep, JobDetails, Progress, Spinner, GithubIcon, Modal } from './ui.jsx';
import { useInstall } from '../lib/install.js';
import { useLayout } from '../lib/layout.js';
import { useSuggestions, SuggestList, rememberSearch } from './Suggest.jsx';

export const SECTIONS = [
  // Listening and looking after the library are one place: browse first, the tools for the files after a divider.
  { id: 'library', label: 'Library', icon: Library, to: '/', match: /^\/($|listen|albums|artists|genres|playlists|radio|favorites|folders|album\/|artist\/|playlist\/|everywhere|library|duplicates|organize|export|trash)/,
    tabs: (c) => [['/', 'Home'], ['/albums', 'Albums'], ['/artists', 'Artists'], ['/genres', 'Genres'], ['/playlists', 'Playlists'], ['/favorites', 'Favorites'], ['/radio', 'Radio'], c.service && ['/folders', 'Folders'], c.nodes && ['/everywhere', 'Everywhere'],
      c.tools && '|', c.tools && ['/library', 'Songs'], c.tools && c.files && ['/duplicates', 'Duplicates'], c.tools && c.files && ['/organize', 'Organize'], c.tools && ['/export', 'Export'], c.tools && c.files && ['/trash', 'Trash']] },
  { id: 'add', label: 'Add', icon: Download, to: '/add', match: /^\/(add|inbox)/, badge: 'inbox',
    tabs: () => [['/add', 'Add music'], ['/inbox', 'Check & import']] },
  { id: 'stats', label: 'Stats', icon: BarChart3, to: '/stats', match: /^\/(stats|wrapped|scrobbles)/,
    tabs: () => [['/stats', 'Listening'], ['/stats/library', 'Library'], ['/wrapped', 'Wrapped'], ['/scrobbles', 'Scrobbles']] },
  { id: 'share', label: 'Share', icon: Share2, to: '/shares', match: /^\/shares/, tabs: () => [] },
];

/** The sections this person can see, each with its pages (`items`: [address, name], or '|' for a divider). */
export function useSections() {
  const { settings, can, caps, has } = useApp();
  const simple = settings?.appearance?.simple;
  const { hide } = useLayout();
  const c = { ...caps, tools: can('manage') && !simple && !hide.includes('library'), nodes: store.get('hasNodes', false) };
  const show = (s) => {
    if (hide.includes(s.id)) return false;
    if (s.id === 'share' && !has('shares')) return false;
    if (s.id === 'add') return can('manage');
    if (s.id === 'stats') return !simple && can('personal');
    if (s.id === 'share') return can('share') && !simple;
    return true;
  };
  // Hiding the library tools leaves the listening pages.
  return SECTIONS.filter((s) => s.id === 'library' || show(s)).map((s) => ({ ...s, shown: show(s), items: (s.id === 'share' ? [['/shares', 'Shares']] : s.tabs(c)).filter((t) => t && (t === '|' || !hide.includes(t[0]))) }));
}

/** Phones: the bar along the bottom. */
export function Rail({ inboxCount }) {
  const { pathname } = useLocation();
  return (
    <nav className="rail" aria-label="Sections">
      {useSections().filter((s) => s.shown).map((s) => (
        <NavLink key={s.id} to={s.to} className={() => cx(s.match.test(pathname) && 'active')} end={s.to === '/'}>
          <s.icon />
          <span>{s.label}</span>
          {s.badge === 'inbox' && inboxCount > 0 && <span className="badge">{inboxCount > 99 ? '99+' : inboxCount}</span>}
        </NavLink>
      ))}
    </nav>
  );
}

/** Phones: the pages of the open section, as a row of tabs. */
export function SubNav() {
  const { pathname } = useLocation();
  const { caps, settings, can } = useApp();
  // On a phone the tab row scrolls: keep the open tab in view.
  useEffect(() => {
    document.querySelector('.subnav a.active')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [pathname]);
  const { hide } = useLayout();
  const sec = SECTIONS.find((s) => s.match.test(pathname));
  if (!sec) return null;
  const tools = can('manage') && !settings?.appearance?.simple && !hide.includes('library');
  const tabs = sec.tabs({ ...caps, tools, nodes: store.get('hasNodes', false) }).filter((t) => t && (t === '|' || !hide.includes(t[0])));
  if (tabs.length < 2) return null;
  return (
    <div className="subnav">
      {tabs.map((t, i) => t === '|' ? <span key={`sep${i}`} className="subnav-sep" aria-hidden="true" /> : (
        <NavLink key={t[0]} to={t[0]} end className={({ isActive }) => cx(isActive && 'active')}>
          {t[1]}
        </NavLink>
      ))}
    </div>
  );
}

/** Search + command line in one: plain words search, "/" filters, ">" runs a command on the library. */
export function Omnibar() {
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const [q, setQ] = useState(() => new URLSearchParams(search).get('q') || '');
  const ref = useRef(null);
  const onLibrary = pathname.startsWith('/library');
  // The box always shows what the address says (coming from a link, pressing back, clearing a filter).
  const urlQ = new URLSearchParams(search).get('q') || '';
  useEffect(() => {
    if (!q.startsWith('>')) setQ(onLibrary || pathname === '/search' ? urlQ : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlQ, pathname]);
  const liveTimer = useRef(null);
  // On the track table the box filters as you type; elsewhere Enter searches.
  const change = (v) => {
    setQ(v);
    if (!onLibrary || v.startsWith('>')) return;
    clearTimeout(liveTimer.current);
    liveTimer.current = setTimeout(() => nav(`/library${v ? `?q=${encodeURIComponent(v)}` : ''}`, { replace: true }), 250);
  };
  useEffect(() => {
    const k = (e) => {
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName))) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const isCmd = q.startsWith('>');
  const { pid } = useApp();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const { items, loading } = useSuggestions(q, { pid, onLibrary, enabled: open });
  useEffect(() => setAt(-1), [q]);
  const runSearch = (v) => {
    if (v.startsWith('>')) nav(`/library?cmd=${encodeURIComponent(v.slice(1).trim())}`);
    else {
      rememberSearch(v);
      if (/[:=<>~]/.test(v) || pathname.startsWith('/library')) nav(`/library?q=${encodeURIComponent(v)}`);
      else nav(`/search?q=${encodeURIComponent(v)}`);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    setOpen(false);
    runSearch(q);
  };
  // A suggestion: go there, finish what is being typed, or search for it.
  const pick = (it) => {
    if (it.to) {
      setOpen(false);
      setQ('');
      return nav(it.to);
    }
    const next = it.replace ? q.slice(0, q.length - it.replace.length) + it.fill : it.kind === 'filter' && q.trim() ? `${q.trimEnd()} ${it.fill}` : it.fill;
    setQ(next);
    if (it.go) { setOpen(false); runSearch(next); change(next); }
    else { change(next); ref.current?.focus(); }
  };
  const onKey = (e) => {
    if (e.key === 'Escape') return setOpen(false);
    if (!open || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => (a + 1) % items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => (a <= 0 ? items.length - 1 : a - 1)); }
    else if (isEnter(e) && at >= 0) { e.preventDefault(); pick(items[at]); }
    else if (e.key === 'Tab' && !e.shiftKey && items[0] && (items[0].kind === 'filter' || items[0].kind === 'cmd')) { e.preventDefault(); pick(items[at >= 0 ? at : 0]); }
  };
  return (
    <form className="searchbar" onSubmit={submit} role="search">
      {isCmd ? <Terminal /> : <Search />}
      <input
        ref={ref}
        className={cx('input', isCmd && 'mono')}
        value={q}
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls="suggest-list"
        aria-autocomplete="list"
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKey}
        onChange={(e) => { setOpen(true); change(e.target.value); }}
        placeholder={onLibrary ? 'Filter songs' : 'Search'}
        aria-label="Search or command"
        spellCheck={false}
      />
      <span className="hint-keys">
        <span className="kbd">Ctrl K</span>
      </span>
      {open && <SuggestList items={items} loading={loading} at={at} setAt={setAt} onPick={pick} query={q} pid={pid} />}
    </form>
  );
}

/** Where a menu under (or, near the bottom of the screen, above) this button goes. */
const under = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: r.right, y: r.bottom + 6, top: r.top - 6 }; };

export function ProfilePill() {
  const { profiles, profile, setPid, isAdmin, me } = useApp();
  const demo = Boolean(me?.demo);
  const [m, setM] = useState(null);
  const nav = useNavigate();
  if (!profile) return isAdmin ? <Link className="btn small" to="/settings/profiles"><Plus /> Add a library</Link> : null;
  const st = profile.status;
  const dot = !profile.features?.service ? <HardDrive size={15} className="faint" /> : st?.online ? <span className="dot ok" /> : st ? <span className="dot off" /> : <span className="dot" />;
  return (
    <>
      <button className="profile-pill" onClick={(e) => setM(under(e))} title={st?.online === false ? `${profile.name} can't be reached: ${st.error}` : profile.name}>
        {dot}
        <span className="ellipsis">{profile.name}</span>
        <ChevronDown size={15} className="faint" />
      </button>
      {m && (
        <Menu at={m} align="right" onClose={() => setM(null)}>
          <div className="menu-label">Libraries</div>
          {profiles.map((p) => (
            <MenuItem key={p.id} icon={p.id === profile.id ? Check : p.features?.service ? (p.status?.online === false ? WifiOff : Wifi) : HardDrive} onClick={() => setPid(p.id)} hint={p.status?.online === false ? 'offline' : p.kindLabel}>
              {p.name}
            </MenuItem>
          ))}
          {isAdmin && (
            <>
              <MenuSep />
              <MenuItem icon={Plus} disabled={demo} hint={demo ? 'not in the demo' : undefined} onClick={() => nav('/settings/profiles?add=1')}>
                Add a library or server
              </MenuItem>
              <MenuItem icon={Network} disabled={demo} hint={demo ? 'not in the demo' : undefined} onClick={() => nav('/settings/instances')}>
                Linked instances
              </MenuItem>
            </>
          )}
        </Menu>
      )}
    </>
  );
}

export function JobsButton() {
  const { clearActivity, fail } = useApp();
  const { jobs, tasks } = useLive();
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const list = useMemo(() => [...Object.values(jobs), ...tasks].sort((a, b) => b.created_at - a.created_at), [jobs, tasks]);
  const running = list.filter((j) => ['queued', 'running'].includes(j.status));
  const recentFail = list.find((j) => j.status === 'failed' && Date.now() - j.finished_at < 60_000);
  useEffect(() => {
    if (!open) return;
    const k = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);
  // The busiest running job, for the line under the top bar and the label.
  const lead = running.find((j) => j.status === 'running') || running[0];
  const pct = lead?.progress ? Math.round(lead.progress * 100) : null;
  return (
    <>
      {lead && (
        <>
          <div className={cx('activity-line', pct == null && 'indeterminate')} style={pct != null ? { '--p': `${pct}%` } : undefined} aria-hidden="true" />
          <button className="activity-label hide-sm" onClick={() => setOpen((o) => !o)} title="See what's running">
            <span className="ellipsis">{lead.title}</span>
            <span className="faint">{lead.detail || (pct != null ? `${pct}%` : lead.status === 'queued' ? 'waiting' : 'working')}{running.length > 1 ? ` · and ${running.length - 1} more` : ''}</span>
          </button>
        </>
      )}
      <button ref={button} className={cx('btn icon ghost activity-btn', running.length && 'on')} onClick={() => setOpen((o) => !o)} aria-label={running.length ? `Activity: ${running.length} running` : 'Activity'} title="Activity">
        {running.length ? <Loader2 className="spin" style={{ animation: 'spin 1s linear infinite' }} /> : recentFail ? <CircleAlert style={{ color: 'var(--danger)' }} /> : <Activity />}
        {running.length > 0 && <span className="activity-count">{running.length}</span>}
      </button>
      {open && createPortal(
        <div className="jobs-tray" role="dialog" aria-label="Activity" style={trayAt(button.current)}>
          <div className="row" style={{ padding: '6px 8px 8px' }}>
            <b className="grow">Activity</b>
            {list.some((j) => !['queued', 'running'].includes(j.status)) && <button className="btn small ghost" onClick={() => clearActivity().catch(fail)}>Clear</button>}
            <Link className="btn small ghost" to="/settings/logs" onClick={() => setOpen(false)}>
              Logs
            </Link>
            <button className="btn icon small ghost" onClick={() => setOpen(false)} aria-label="Close">
              <X />
            </button>
          </div>
          {!list.length && <p className="faint" style={{ padding: '0 10px 10px', margin: 0 }}>Nothing here. Scans, downloads and imports show up while they run and stay until you clear them.</p>}
          {list.slice(0, 30).map((j) => (
            <JobRow key={j.id} job={j} onDismiss={['queued', 'running'].includes(j.status) ? undefined : () => clearActivity(j).catch(fail)} />
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/** The activity list opens next to its button: below it at the top of the screen (phones), above it at the bottom of the sidebar. */
function trayAt(el) {
  const r = el?.getBoundingClientRect();
  if (!r || r.top < innerHeight / 2) return undefined;
  return { top: 'auto', right: 'auto', left: Math.max(12, Math.min(r.left - 120, innerWidth - 392)), bottom: innerHeight - r.top + 10 };
}

export function JobRow({ job: j, onDismiss }) {
  const live = ['queued', 'running'].includes(j.status);
  return (
    <div className="job">
      <div className="job-top">
        {live ? <Spinner size={15} /> : j.status === 'done' ? <Check size={16} style={{ color: 'var(--ok)' }} /> : <CircleAlert size={16} style={{ color: j.status === 'failed' ? 'var(--danger)' : 'var(--text-3)' }} />}
        <div className="grow">
          <div className="job-title ellipsis">{j.title}</div>
          <div className="job-detail ellipsis">{j.status === 'failed' ? j.error : j.status === 'cancelled' ? 'Cancelled' : live ? j.detail || (j.status === 'queued' ? 'Waiting…' : 'Working…') : `Finished ${ago(j.finished_at)}`}</div>
        </div>
        {live && !j.task && (
          <button className="btn small ghost" onClick={() => post(`jobs/${j.id}/cancel`)}>
            Stop
          </button>
        )}
        {onDismiss && <button className="btn icon small ghost" onClick={onDismiss} aria-label="Remove from the list" title="Remove from the list"><X /></button>}
      </div>
      {live && <Progress value={j.progress} indeterminate={!j.progress} />}
      {!j.task && <JobDetails jobId={j.id} live={live} />}
    </div>
  );
}

export function UserButton() {
  const { me, settings, saveSetting, isAdmin, listenOnly } = useApp();
  const [m, setM] = useState(null);
  const nav = useNavigate();
  const inst = useInstall();
  const [iosHelp, setIosHelp] = useState(false);
  if (listenOnly) return <Link className="btn small primary" to="/login">Log in</Link>;
  const mode = settings?.appearance?.mode;
  const name = me?.user?.displayName || 'Guest';
  return (
    <>
      <button className="avatar" onClick={(e) => setM(under(e))} aria-label="Account">
        {me?.user?.avatar ? <img src={me.user.avatar} alt="" /> : name[0]?.toUpperCase()}
      </button>
      {m && (
        <Menu at={m} align="right" onClose={() => setM(null)}>
          <div className="um">
            <div className="um-head">
              <span className="avatar big" aria-hidden="true">{me?.user?.avatar ? <img src={me.user.avatar} alt="" /> : name[0]?.toUpperCase()}</span>
              <div className="grow" style={{ minWidth: 0 }}>
                <b className="ellipsis" style={{ display: 'block' }}>{name}</b>
                <small className="faint ellipsis" style={{ display: 'block' }}>{me?.user ? `${me.user.username}${me.user.role ? ` · ${me.user.role}` : ''}` : 'Logins are off'}</small>
              </div>
              <button className="btn icon ghost" onClick={() => { setM(null); nav('/settings'); }} aria-label="Settings" title="Settings"><Settings /></button>
            </div>
            {!me?.user && <button className="btn primary um-login" onClick={() => nav('/login')}><KeyRound /> Log in</button>}
            <div className="um-theme" role="radiogroup" aria-label="Colours">
              {[['light', Sun, 'Light'], ['dark', Moon, 'Dark'], ['system', Monitor, 'Auto']].map(([v, I, label]) => (
                <button key={v} role="radio" aria-checked={mode === v} className={cx(mode === v && 'on')} onClick={() => saveSetting('appearance', { mode: v })}><I /> {label}</button>
              ))}
            </div>
            <button className="um-switch" role="switch" aria-checked={Boolean(settings?.appearance?.simple)} onClick={() => saveSetting('appearance', { simple: !settings?.appearance?.simple })}>
              <Disc3 />
              <span className="grow"><b>Simple player</b><small>Hide the library tools</small></span>
              <i className="um-track" aria-hidden="true" />
            </button>
          </div>
          <MenuSep />
          <MenuItem icon={User} onClick={() => nav('/settings/account')}>Account & security</MenuItem>
          {(inst.can || inst.ios) && <MenuItem icon={Smartphone} onClick={() => (inst.can ? inst.install() : setIosHelp(true))}>Install as an app</MenuItem>}
          <MenuSep />
          <div className="um-links">
            <a href="https://github.com/Master3307/master-music-manager" target="_blank" rel="noopener noreferrer"><GithubIcon /> Source code</a>
            <a href="https://home.master3307.org" target="_blank" rel="noopener noreferrer"><Disc3 /> Made by MrKoby07</a>
          </div>
          {me?.user && (
            <MenuItem icon={LogOut} danger onClick={async () => { await post('auth/logout'); location.href = '/login'; }}>Log out</MenuItem>
          )}
        </Menu>
      )}
      {iosHelp && (
        <Modal title="Put it on your home screen" icon={<Smartphone />} onClose={() => setIosHelp(false)} footer={<button className="btn primary" onClick={() => setIosHelp(false)}>Got it</button>}>
          <ol className="muted" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9 }}>
            <li>Tap the <b>Share</b> button in Safari (the square with the arrow).</li>
            <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          </ol>
          <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>It then opens like an app: full screen, its own icon, and the lock screen controls for music.</p>
        </Modal>
      )}
    </>
  );
}

/** Phones: the bar along the top. */
export function Topbar() {
  const { me } = useApp();
  return (
    <header className="topbar">
      <Link to="/" className="brand" aria-label="Home">
        <Logo />
        <span className="brand-name">
          {me?.demo ? 'Demo Master Music' : 'Master Music'}
          <small>Manager</small>
        </span>
      </Link>
      <Omnibar />
      <div className="top-right">
        <ProfilePill />
        <JobsButton />
        <UserButton />
      </div>
    </header>
  );
}

export function Toasts() {
  const { toasts } = useLive();
  // On <body>, like dialogs: inside the app they'd sit under any open dialog.
  return createPortal(
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.kind)}>
          {t.kind === 'error' ? <CircleAlert /> : <Check />}
          <span>{t.msg}</span>
          {t.action && (
            <button className="btn small" onClick={t.action.run}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function useInboxCount() {
  const { jobs } = useLive();
  const [n, setN] = useState(0);
  const finished = Object.values(jobs).filter((j) => j.status === 'done').length;
  useEffect(() => {
    get('inbox')
      .then((l) => setN(l.filter((i) => i.status !== 'imported').length))
      .catch(() => {});
  }, [finished]);
  return n;
}

export function usePlayerNow() {
  return usePlayer();
}
