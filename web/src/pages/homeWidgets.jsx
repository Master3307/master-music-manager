import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Play, Shuffle, RefreshCw, Radio as RadioIcon, ListMusic, Globe } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get } from '../lib/api.js';
import { Cover } from '../components/ui.jsx';
import { plural, fmtLong } from '../lib/util.js';
import { resolvePin } from '../lib/quickplay.js';
import { opt } from '../lib/homeLayout.js';
import { playlistCover } from './Playlists.jsx';
import { Ranking } from './Stats.jsx';
import { Shelf, QuickPlay, greeting, GENRE_COLORS } from './Home.jsx';

// Several stat widgets with the same period share one request.
const statCache = new Map();
function useStats(period, pid) {
  const key = `${pid}:${period}`;
  return useLoad(() => {
    const hit = statCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.promise;
    const promise = get('stats/listening', { period, profile: pid, limit: 10 });
    statCache.set(key, { at: Date.now(), promise });
    promise.catch(() => statCache.delete(key));
    return promise;
  }, [key]);
}

const Head = ({ title, more, note }) => <div className="section-head"><h2>{title}</h2>{note && <small className="faint">{note}</small>}{more && <Link className="more" to={more}>See all</Link>}</div>;
const periodLabel = (p) => ({ week: 'this week', month: 'this month', year: 'this year', all: 'of all time' })[p] || p;

/** Songs as rows you press to play (all of the list plays on from there). */
function SongRows({ songs, pid }) {
  const p = usePlayer();
  if (!songs?.length) return <p className="faint" style={{ margin: 0 }}>Nothing here yet.</p>;
  return (
    <div className="songrows">
      {songs.map((s, i) => (
        <button key={s.id || i} className="songrow" onClick={() => p.playList(songs, i, pid)} aria-label={`Play ${s.title}`}>
          <Cover pid={s.pid || pid} id={s.coverArt} size={80} />
          <span className="grow ellipsis"><b>{s.title}</b><small className="faint"> · {s.artist}</small></span>
          <Play size={16} fill="currentColor" />
        </button>
      ))}
    </div>
  );
}

function Hero({ layout, ctx }) {
  const { me, pid, profile } = ctx;
  const p = usePlayer();
  const custom = opt(layout, 'hero', 'title');
  const s = ctx.library;
  return (
    <div className="page-head">
      <div className="grow">
        <h1 className="page-title">{custom || `${greeting()}${me?.user?.displayName ? `, ${me.user.displayName}` : ''}.`}</h1>
        {opt(layout, 'hero', 'summary') && <p className="page-sub">{s ? `${plural(s.tracks, 'song')} by ${plural(s.artists, 'artist')}, ${fmtLong(s.duration)} of music.` : profile.name}</p>}
      </div>
      {opt(layout, 'hero', 'shuffle') && <button className="btn" onClick={async () => p.playList(await get(`p/${pid}/random`, { size: 100 }), 0, pid)}><Play /> Shuffle everything</button>}
    </div>
  );
}

function Clock({ layout }) {
  const [now, setNow] = useState(() => new Date());
  const seconds = opt(layout, 'clock', 'seconds');
  useEffect(() => { const t = setInterval(() => setNow(new Date()), seconds ? 1000 : 15_000); return () => clearInterval(t); }, [seconds]);
  return (
    <section className="section home-clock" aria-label="Clock">
      <div className="time tabular">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : null), hour12: opt(layout, 'clock', 'hour12') })}</div>
      <div className="faint">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    </section>
  );
}

function Note({ layout }) {
  const title = opt(layout, 'note', 'title');
  const text = opt(layout, 'note', 'text');
  return (
    <section className="section">
      {title && <Head title={title} />}
      <div className="panel home-note">{text ? text.split('\n').map((l, i) => <p key={i} style={{ margin: '0 0 6px' }}>{l}</p>) : <p className="faint" style={{ margin: 0 }}>Write something here: Customize → Note.</p>}</div>
    </section>
  );
}

function Links({ layout }) {
  const items = String(opt(layout, 'links', 'items') || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter(([n, to]) => n && to?.startsWith('/'));
  return (
    <section className="section">
      <Head title="Shortcuts" />
      <div className="chips">{items.map(([n, to]) => <Link key={n + to} className="chip" to={to}>{n}</Link>)}{!items.length && <span className="faint">Add some: Customize → Shortcuts.</span>}</div>
    </section>
  );
}

function Care({ ctx }) {
  const nav = useNavigate();
  const s = ctx.library;
  if (!s || !(s.noCover > 0 || s.noGenre > 0)) return null;
  return (
    <section className="section">
      <Head title="Could use some care" />
      <div className="chips">
        {s.noCover > 0 && <button className="chip" onClick={() => nav('/library?q=-has:cover')}>{plural(s.noCover, 'song')} without a cover</button>}
        {s.noGenre > 0 && <button className="chip" onClick={() => nav('/library?q=missing:genre')}>{plural(s.noGenre, 'song')} without a genre</button>}
        {s.noAlbum > 0 && <button className="chip" onClick={() => nav('/library?q=missing:album')}>{plural(s.noAlbum, 'song')} without an album</button>}
        <button className="chip" onClick={() => nav('/duplicates')}>Look for duplicates</button>
      </div>
    </section>
  );
}

function Genres({ layout, ctx }) {
  const g = ctx.data?.genres;
  if (!g?.length) return null;
  return (
    <section className="section">
      <Head title="Genres" more="/genres" />
      <div className="genre-grid">{g.slice(0, opt(layout, 'genres', 'count')).map((x, i) => <Link key={x.name} className="genre" style={{ '--g': GENRE_COLORS[i % GENRE_COLORS.length] }} to={`/albums?genre=${encodeURIComponent(x.name)}`}><span className="ellipsis">{x.name}</span><small>{x.songCount}</small></Link>)}</div>
    </section>
  );
}

function Decades() {
  const now = new Date().getFullYear();
  const decades = [];
  for (let d = Math.floor(now / 10) * 10; d >= 1950; d -= 10) decades.push(d);
  return (
    <section className="section">
      <Head title="By decade" />
      <div className="genre-grid">{decades.map((d, i) => <Link key={d} className="genre" style={{ '--g': GENRE_COLORS[(i + 3) % GENRE_COLORS.length] }} to={`/library?q=${encodeURIComponent(`year:${d}..${d + 9}`)}`}><span>{d}s</span></Link>)}</div>
    </section>
  );
}

function Surprise({ layout, ctx }) {
  const n = opt(layout, 'surprise', 'count');
  const { data, reload } = useLoad(() => get(`p/${ctx.pid}/random`, { size: n }), [ctx.pid, n]);
  return (
    <section className="section">
      <div className="section-head"><h2>Surprise me</h2><button className="more btn small ghost" onClick={reload}><RefreshCw size={14} /> Roll again</button></div>
      <SongRows songs={data} pid={ctx.pid} />
    </section>
  );
}

function PinSongs({ layout, ctx, id, type, title }) {
  const n = opt(layout, id, 'count');
  const { data } = useLoad(() => resolvePin({ type }, ctx.pid, ctx.caps).then((x) => x.slice(0, n)), [ctx.pid, n, type]);
  if (data && !data.length) return null;
  return <section className="section"><Head title={title} /><SongRows songs={data} pid={ctx.pid} /></section>;
}

function Playlists({ layout, ctx }) {
  const n = opt(layout, 'playlists', 'count');
  const { data } = useLoad(() => get(`p/${ctx.pid}/playlists`), [ctx.pid]);
  const order = { mine: 0, saved: 1, public: 2 };
  const list = (data || []).filter((x) => !x.smart && (x.section ?? 'mine') in order).sort((a, b) => order[a.section ?? 'mine'] - order[b.section ?? 'mine']).slice(0, n);
  if (!list.length) return null;
  return (
    <section className="section">
      <Head title="Playlists" more="/playlists" />
      <div className="shelf">{list.map((pl) => <Link key={pl.id} className="tile" to={`/playlist/${encodeURIComponent(pl.id)}`}><Cover src={playlistCover(ctx.pid, pl)} icon={ListMusic} /><span className="t ellipsis">{pl.name}</span><span className="s">{pl.section === 'public' && <Globe size={11} />} {plural(pl.songCount || 0, 'song')}{pl.owner ? ` · ${pl.owner}` : ''}</span></Link>)}</div>
    </section>
  );
}

function Radio({ layout, ctx }) {
  const n = opt(layout, 'radio', 'count');
  const p = usePlayer();
  const { data } = useLoad(() => get(`p/${ctx.pid}/radios`), [ctx.pid]);
  const list = (data?.stations || []).filter((r) => r.section !== 'other').slice(0, n);
  if (!list.length) return null;
  const song = (r) => ({ id: `radio:${r.id}`, title: r.name, artist: 'Internet radio', radio: r.streamUrl, coverArt: `radio:${r.id}` });
  return (
    <section className="section">
      <Head title="Radio stations" more="/radio" />
      <div className="shelf">{list.map((r) => <button key={r.id} className="tile" onClick={() => p.playList([song(r)], 0, ctx.pid)} aria-label={`Play ${r.name}`}><Cover src={`/api/p/${ctx.pid}/image/radio/${encodeURIComponent(r.id)}?cover=${encodeURIComponent(r.coverArt || '')}`} icon={RadioIcon} /><span className="t ellipsis">{r.name}</span><span className="s">Live</span></button>)}</div>
    </section>
  );
}

function StatBox({ layout, ctx, id, children }) {
  const period = opt(layout, id, 'period');
  const { data: s, loading } = useStats(period, ctx.pid);
  if (loading && !s) return <section className="section"><div className="panel"><div className="skeleton" style={{ height: 90 }} /></div></section>;
  if (!s || !s.plays) return <section className="section"><Head title={WIDGET_TITLE[id]} note={periodLabel(period)} /><p className="faint" style={{ margin: 0 }}>No listens {periodLabel(period)} yet. <Link to="/scrobbles">Import your history</Link>.</p></section>;
  return <section className="section"><Head title={WIDGET_TITLE[id]} note={periodLabel(period)} more="/stats" />{children(s, period)}</section>;
}
const WIDGET_TITLE = { 'stat-summary': 'Your listening', 'stat-artists': 'Top artists', 'stat-tracks': 'Top songs', 'stat-hours': 'When you listen' };

/** What a widget draws. Returns null for ones that do not apply. */
export function Widget({ id, layout, ctx }) {
  const d = ctx.data;
  const shelf = (title, items, type) => <Shelf title={title} items={items?.slice(0, opt(layout, id, 'count'))} pid={ctx.pid} more={`/albums?type=${type}`} />;
  switch (id) {
    case 'hero': return <Hero layout={layout} ctx={ctx} />;
    case 'clock': return <Clock layout={layout} />;
    case 'quick': return <QuickPlay />;
    case 'note': return <Note layout={layout} />;
    case 'links': return <Links layout={layout} />;
    case 'care': return <Care ctx={ctx} />;
    case 'recent': return d ? shelf('Recently played', d.recent, 'recent') : null;
    case 'newest': return d ? shelf('New in your library', d.newest, 'newest') : null;
    case 'frequent': return d ? shelf('You play these a lot', d.frequent, 'frequent') : null;
    case 'random': return d ? shelf('Something different', d.random, 'random') : null;
    case 'genres': return <Genres layout={layout} ctx={ctx} />;
    case 'decades': return <Decades />;
    case 'surprise': return <Surprise layout={layout} ctx={ctx} />;
    case 'forgotten': return <PinSongs layout={layout} ctx={ctx} id="forgotten" type="forgotten" title="Loved but forgotten" />;
    case 'favorites': return <PinSongs layout={layout} ctx={ctx} id="favorites" type="favorites" title="Your favorites" />;
    case 'playlists': return <Playlists layout={layout} ctx={ctx} />;
    case 'radio': return <Radio layout={layout} ctx={ctx} />;
    case 'stat-summary': return (
      <StatBox layout={layout} ctx={ctx} id={id}>{(s) => (
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <div className="kpi"><b>{s.plays.toLocaleString()}</b><span>listens</span></div>
          <div className="kpi"><b>{fmtLong(s.seconds)}</b><span>of music</span></div>
          <div className="kpi"><b>{s.uniqueArtists.toLocaleString()}</b><span>artists</span></div>
          <div className="kpi"><b>{s.streak.current || s.streak.best} days</b><span>{s.streak.current ? 'streak now' : 'best streak'}</span></div>
        </div>
      )}</StatBox>
    );
    case 'stat-artists': return <StatBox layout={layout} ctx={ctx} id={id}>{(s) => <Ranking items={s.topArtists} max={opt(layout, id, 'count')} render={{ title: (x) => x.name }} />}</StatBox>;
    case 'stat-tracks': return <StatBox layout={layout} ctx={ctx} id={id}>{(s) => <Ranking items={s.topTracks} max={opt(layout, id, 'count')} render={{ title: (x) => x.title, sub: (x) => x.artist }} />}</StatBox>;
    case 'stat-hours': return (
      <StatBox layout={layout} ctx={ctx} id={id}>{(s) => {
        const hours = Array.from({ length: 24 }, (_, h) => s.heatmap.reduce((a, row) => a + (row[h] || 0), 0));
        const max = Math.max(1, ...hours);
        return <div className="panel hours" role="img" aria-label={`Most listening around ${s.peakHour}:00`}>{hours.map((v, h) => <i key={h} title={`${h}:00 · ${v} listens`} style={{ height: `${8 + (v / max) * 92}%`, opacity: v ? 1 : 0.25 }} />)}</div>;
      }}</StatBox>
    );
    default: return null;
  }
}
