import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ErrorPage, codeOf } from '../components/ErrorPage.jsx';
import { Shuffle, Share2, Pencil, Folder, Radio as RadioIcon, Plus, Trash2, Heart, Play, ExternalLink, Disc3, Music2, Copy, Search, Wand2, History, Lock } from 'lucide-react';
import { useCanonicalPath } from '../lib/useLinks.js';
import { useApp, useLoad, cached, remember } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get, post, del, api } from '../lib/api.js';
import { ImageEditor } from '../components/ImageEditor.jsx';
import { coverUrl, fmtLong, plural, cx, isEnter, shuffled } from '../lib/util.js';
import { StationType } from '../components/StationType.jsx';
import { Cover, Empty, Notice, Spinner, Stars, Modal, Field, Tabs, useConfirm, Loading, HeroBg } from '../components/ui.jsx';
import { SongList, PlayAll, ShareDialog } from '../components/Songs.jsx';
import { ExternalLinks } from './Artist.jsx';
import { ArtistLinks } from '../components/Links.jsx';
import { AlbumTile, GenreTile } from './Home.jsx';
import { useMenus } from '../components/menus.jsx';

const SORTS = [
  ['alphabeticalByName', 'Name'],
  ['alphabeticalByArtist', 'Artist'],
  ['newest', 'Recently added'],
  ['recent', 'Recently played'],
  ['frequent', 'Most played'],
  ['byYear', 'Year'],
  ['starred', 'Favorites'],
  ['highest', 'Highest rated'],
  ['random', 'Random'],
];

export function Albums() {
  const { pid, caps, me } = useApp();
  const personal = Boolean(me?.perms?.includes('personal'));
  const [params, setParams] = useSearchParams();
  const type = params.get('type') || 'alphabeticalByName';
  const genre = params.get('genre') || '';
  const key = `albums ${pid} ${type} ${genre}`;
  const [list, setList] = useState(() => ({ key, ...cached(key) }));
  const { items = [], done = false } = list.key === key ? list : cached(key) || {};
  const [loading, setLoading] = useState(!items.length);
  const [error, setError] = useState(null);
  const asked = useRef(0); // only the newest request counts when the sorting changes quickly
  // 'first' page, 'more' of it, or 'again': as much as is already there, quietly.
  const load = async (what) => {
    const n = ++asked.current;
    const size = what === 'again' ? Math.max(120, items.length) : 120;
    setLoading(what !== 'again');
    try {
      const page = await get(`p/${pid}/albums`, { type, genre, size, offset: what === 'more' ? items.length : 0 });
      if (n !== asked.current) return;
      const next = { items: what === 'more' ? [...items, ...page] : page, done: page.length < size };
      remember(key, next);
      setList({ key, ...next });
    } catch (e) {
      if (n === asked.current && what !== 'again') setError(e);
    }
    if (n === asked.current) setLoading(false);
  };
  useEffect(() => {
    setError(null);
    // Seen before (Back, or a sorting used earlier): the list is there at once and only brought up to date. A random one stays as it was.
    if (!cached(key)) load('first');
    else if (type !== 'random' && items.length <= 500) load('again');
    else {
      asked.current++;
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">{genre || 'Albums'}</h1>
          {genre && <p className="page-sub"><Link to="/albums">All albums</Link></p>}
        </div>
        <select className="select" style={{ width: 200 }} value={type} onChange={(e) => setParams({ type: e.target.value, ...(genre ? { genre } : {}) })} aria-label="Sort">
          {SORTS.filter(([v]) => (caps.service && personal) || !['recent', 'frequent', 'starred'].includes(v)).filter(([v]) => v !== 'highest' || caps.ratedSort).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      {error && <Notice kind="danger">{error.message}</Notice>}
      <div className="grid">{items.map((a) => <AlbumTile key={a.id} a={a} pid={pid} />)}</div>
      {!items.length && !loading && !error && <Empty icon={Disc3} title="No albums here" />}
      {loading && <Loading kind="grid" />}
      {!done && !loading && items.length > 0 && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 24 }}>
          <button className="btn" onClick={() => load('more')}>Show more</button>
        </div>
      )}
    </>
  );
}

export function Album() {
  const { id } = useParams();
  const { pid, caps, fail, toast, has } = useApp();
  const nav = useNavigate();
  const p = usePlayer();
  const { data: a, loading, error } = useLoad(() => get(`p/${pid}/albums/${encodeURIComponent(id)}`), [pid, id], 'album');
  const [share, setShare] = useState(false);
  const [rating, setRating] = useState(0);
  const [starred, setStarred] = useState(false);
  useEffect(() => {
    setRating(a?.rating || 0);
    setStarred(Boolean(a?.starred));
  }, [a]);
  useCanonicalPath(a?.name);
  if (loading && !a) return <Loading kind="page" />;
  if (error) return <ErrorPage compact code={codeOf(error, true)} message={[400, 404, 422].includes(error.status) ? 'That album isn’t in this library any more.' : undefined} error={error.status >= 500 ? error : undefined} />;
  if (!a) return null;
  const songs = a.songs || [];
  const total = songs.reduce((x, s) => x + (s.duration || 0), 0);
  const localIds = songs.map((s) => s.localId || (String(s.id).startsWith('l:') ? String(s.id).slice(2) : null)).filter(Boolean);
  return (
    <>
      <header className="hero">
        <HeroBg src={a.coverArt ? coverUrl(pid, a.coverArt, 300) : null} />
        <Cover pid={pid} id={a.coverArt} size={600} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="kind">{a.releaseTypes?.[0] || (songs.length < 4 ? 'Single' : 'Album')}</div>
          <h1>{a.name}</h1>
          <div className="facts">
            <b><ArtistLinks song={a} /></b>
            {a.year ? <span>{a.year}</span> : null}
            <span>{plural(songs.length, 'song')}, {fmtLong(total)}</span>
            {a.genres?.length ? <span>{a.genres.join(', ')}</span> : null}
            {a.recordLabels?.length ? <span>{a.recordLabels.join(', ')}</span> : null}
          </div>
          <div className="hero-actions">
            <PlayAll songs={songs} pid={pid} />
            <button className="btn icon" onClick={() => p.playList(shuffled(songs), 0, pid)} aria-label="Shuffle"><Shuffle /></button>
            {has('shares') && <button className="btn icon" onClick={() => setShare(true)} aria-label="Share"><Share2 /></button>}
            {caps.files && localIds.length > 0 && (
              <button className="btn" onClick={() => nav(`/library?q=${encodeURIComponent(`album:"${a.name}"`)}&edit=all`)}><Pencil /> Edit</button>
            )}
            <span className="spacer" />
            {caps.ratings && (
              <Stars value={rating} onChange={(v) => { setRating(v); post(`p/${pid}/rate`, { id: a.id, rating: v }).catch(fail); }} />
            )}
            {caps.favorites && !String(a.id).startsWith('la:') && (
              <button className={cx('btn icon ghost', starred && 'on')} onClick={() => { setStarred(!starred); post(`p/${pid}/star`, { ids: [a.id], type: 'album', on: !starred }).then(() => toast(starred ? 'Removed from favorites' : 'Added to favorites'), fail); }} aria-label="Favorite">
                <Heart fill={starred ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>
        </div>
      </header>
      <section className="section" style={{ marginTop: 18 }}>
        <SongList songs={songs} pid={pid} numbered="track" showAlbum={false} showCover={false} onEdit={caps.files ? (ids) => nav(`/library?ids=${ids.join(',')}&edit=all`) : undefined} />
      </section>
      <section className="section">
        <ExternalLinks kind="album" name={a.name} artist={a.artist} mbid={a.musicBrainzId} />
      </section>
      {a.info?.notes && (
        <section className="section">
          <div className="section-head"><h2>About this album</h2></div>
          <div className="prose" dangerouslySetInnerHTML={{ __html: sanitize(a.info.notes) }} />
        </section>
      )}
      {share && <ShareDialog kind="album" refData={{ id: a.id }} title={a.name} pid={pid} onClose={() => setShare(false)} />}
    </>
  );
}

/** Service bios contain links; keep only plain text and <a href>. Parsed in a document that never loads or runs anything. */
export function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${String(html || '')}`, 'text/html');
  const d = doc.body;
  for (const el of [...d.querySelectorAll('script, style, iframe, object, embed, template')]) el.remove();
  for (const el of [...d.querySelectorAll('*')]) {
    if (el.tagName !== 'A') el.replaceWith(...el.childNodes);
    else {
      const href = (el.getAttribute('href') || '').trim();
      [...el.attributes].forEach((x) => el.removeAttribute(x.name));
      if (/^https?:\/\//i.test(href)) {
        el.setAttribute('href', href);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
  }
  return d.innerHTML;
}

export function Artists() {
  const { pid, caps } = useApp();
  const menus = useMenus();
  const { data, loading, error } = useLoad(() => get(`p/${pid}/artists`), [pid], 'artists');
  const [filter, setFilter] = useState('');
  const [by, setBy] = useState('name');
  const list = useMemo(() => {
    const l = (data || []).filter((a) => !filter || a.name.toLowerCase().includes(filter.toLowerCase()));
    return by === 'rating' ? l.filter((a) => a.rating > 0).sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name)) : l;
  }, [data, filter, by]);
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Artists</h1>
          {data && <p className="page-sub">{plural(data.length, 'artist')}</p>}
        </div>
        <input className="input" style={{ width: 240 }} placeholder="Filter artists" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {caps.ratedSort && <select className="select" style={{ width: 170 }} value={by} onChange={(e) => setBy(e.target.value)} aria-label="Order"><option value="name">A–Z</option><option value="rating">Highest rated</option></select>}
      </div>
      {loading && !data && <Loading kind="grid" />}
      {error && <Notice kind="danger">{error.message}</Notice>}
      <div className="grid">
        {list.slice(0, 600).map((a) => (
          <Link key={a.id} className="tile" to={`/artist/${encodeURIComponent(a.id)}`} style={{ alignItems: 'center', textAlign: 'center' }} onContextMenu={(e) => menus.artist(e, a)}>
            <Cover pid={pid} id={a.coverArt} round style={{ width: '100%' }} icon={Music2} />
            <span className="t ellipsis" style={{ maxWidth: '100%' }}>{a.name}</span>
            <span className="s">{[a.rating > 0 && `★ ${a.rating}`, a.albumCount ? plural(a.albumCount, 'album') : '', a.songCount ? plural(a.songCount, 'song') : ''].filter(Boolean).join(', ')}</span>
          </Link>
        ))}
      </div>
      {list.length > 600 && <p className="faint" style={{ textAlign: 'center' }}>Showing 600 of {list.length}. Type to narrow it down.</p>}
    </>
  );
}

export function Genres() {
  const { pid } = useApp();
  const { data, loading } = useLoad(() => get(`p/${pid}/genres`), [pid], 'genres');
  return (
    <>
      <div className="page-head"><h1 className="page-title">Genres</h1></div>
      {loading && !data && <Loading />}
      <div className="genre-grid">
        {(data || []).map((g, i) => (
          <GenreTile key={g.name} g={g} i={i} />
        ))}
      </div>
    </>
  );
}

export function Folders() {
  const { pid } = useApp();
  const [stack, setStack] = useState([{ id: null, name: 'Library' }]);
  const cur = stack.at(-1);
  const { data, loading, error } = useLoad(() => get(`p/${pid}/directory`, { id: cur.id }), [pid, cur.id], 'folder');
  const dirs = (data?.children || []).filter((c) => c.isDir);
  const songs = (data?.children || []).filter((c) => !c.isDir);
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">{cur.name}</h1>
          <p className="page-sub">
            {stack.map((s, i) => (
              <span key={i}>
                {i > 0 && ' / '}
                <a href="#" onClick={(e) => { e.preventDefault(); setStack(stack.slice(0, i + 1)); }}>{s.name}</a>
              </span>
            ))}
          </p>
        </div>
        {songs.length > 0 && <PlayAll songs={songs} pid={pid} />}
      </div>
      {loading && <Loading kind="grid" />}
      {error && <Notice kind="danger">{error.message}</Notice>}
      <div className="genre-grid">
        {dirs.map((d) => (
          <button key={d.id} className="genre" style={{ cursor: 'pointer', textAlign: 'left', '--g': 'var(--text-3)' }} onClick={() => setStack([...stack, { id: d.id, name: d.title }])}>
            <Folder size={16} style={{ marginRight: 10 }} />
            <span className="ellipsis">{d.title}</span>
          </button>
        ))}
      </div>
      {songs.length > 0 && <div className="section"><SongList songs={songs} pid={pid} /></div>}
    </>
  );
}

export function Favorites() {
  const { pid } = useApp();
  const [tab, setTab] = useState('songs');
  const { data, loading, error } = useLoad(() => get(`p/${pid}/starred`), [pid], 'starred');
  return (
    <>
      <div className="page-head">
        <h1 className="page-title grow">Favorites</h1>
        {data?.songs?.length > 0 && <PlayAll songs={data.songs} pid={pid} />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'songs', label: 'Songs', count: data?.songs?.length }, { id: 'albums', label: 'Albums', count: data?.albums?.length }, { id: 'artists', label: 'Artists', count: data?.artists?.length }]} />
      {loading && !data && <Loading kind="grid" />}
      {error && <Notice kind="danger">{error.message}</Notice>}
      {tab === 'songs' && data && (data.songs.length ? <SongList songs={data.songs} pid={pid} /> : <Empty icon={Heart} title="No favorite songs yet">Tap the heart in the player or a song’s menu.</Empty>)}
      {tab === 'albums' && data && <div className="grid">{data.albums.map((a) => <AlbumTile key={a.id} a={a} pid={pid} />)}</div>}
      {tab === 'artists' && data && (
        <div className="grid">
          {data.artists.map((a) => (
            <Link key={a.id} className="tile" to={`/artist/${encodeURIComponent(a.id)}`} style={{ alignItems: 'center' }}>
              <Cover pid={pid} id={a.coverArt} round style={{ width: '100%' }} />
              <span className="t">{a.name}</span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

export function Radio() {
  const { pid, fail, toast, afterJob, has, me, isAdmin } = useApp();
  const menus = useMenus();
  const p = usePlayer();
  const confirm = useConfirm();
  const [everyone, setEveryone] = useState(false); // an admin can look at every account's private stations
  const canAdd = Boolean(me?.perms?.includes('personal')); // a visitor can listen, but keeps no stations
  const { data: raw, loading, error, reload } = useLoad(() => get(`p/${pid}/radios`, everyone ? { all: 1 } : undefined), [pid, everyone], 'radio');
  const all = raw?.stations;
  const data = all?.filter((r) => r.section !== 'other');
  const others = (all || []).filter((r) => r.section === 'other');
  const [edit, setEdit] = useState(null);
  const { caps, profiles } = useApp();
  const copyFrom = async (direction) => {
    try {
      const r = await post(`p/${pid}/radios/copy`, { direction });
      toast(`${r.copied} stations copied`);
      reload();
    } catch (e) {
      fail(e);
    }
  };
  const [share, setShare] = useState(null);
  const [pic, setPic] = useState(null); // the picture editor, for a saved station
  const [imp, setImp] = useState(null);
  const [found, setFound] = useState(null); // results of the online lookup
  const [looking, setLooking] = useState(false);
  const [stationPic, setStationPic] = useState(null); // picture picked for the station being edited: { blob?, url? }
  const [v, setV] = useState(0); // bumps after a new picture so it shows right away
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoNote, setLogoNote] = useState('');
  const closeEdit = () => { setEdit(null); setStationPic(null); setFound(null); setLogoNote(''); };
  // A logo for the station being edited, looked for the way a person would (directory, website, usual icon addresses).
  const findLogo = async () => {
    setLogoBusy(true);
    setLogoNote('');
    try {
      const r = await post(`p/${pid}/radios/logo`, { name: edit.name, streamUrl: edit.streamUrl, homepageUrl: edit.homepageUrl });
      setStationPic({ blob: new Blob([Uint8Array.from(atob(r.image.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/png' }) });
      setLogoNote(r.source === 'generated' ? 'No logo found anywhere, so this is a tile with the name. You can pick your own picture.' : `Found: ${r.source}`);
    } catch (e) {
      fail(e);
    }
    setLogoBusy(false);
  };
  // Every station without a picture at once, as a background job.
  const [logos, setLogos] = useState(false);
  const findLogos = async (force) => {
    setLogos(true);
    try {
      const r = await post(`p/${pid}/radios/logos`, { force });
      if (!r.job) toast('Every station has a picture already');
      else {
        toast(`Looking for logos for ${r.total} ${r.total === 1 ? 'station' : 'stations'}…`);
        const j = await afterJob(r.job);
        toast(j.status === 'done' ? `${j.result.found} logos found${j.result.tiles?.length ? `, ${j.result.tiles.length} not found (add their picture by hand, or try again later)` : ''}` : j.error, { kind: j.status === 'done' ? 'ok' : 'error' });
        setV((x) => x + 1);
        reload();
      }
    } catch (e) {
      fail(e);
    }
    setLogos(false);
  };
  const lookUp = async () => {
    setLooking(true);
    try {
      setFound(await get('radios/lookup', { q: edit.name }));
    } catch (e) {
      fail(e);
    }
    setLooking(false);
  };
  const stationSong = (r) => ({ id: `radio:${r.id}`, title: r.name, artist: 'Internet radio', radio: r.streamUrl, coverArt: `radio:${r.id}` });
  const playing = p.current?.radio;
  const save = async () => {
    try {
      const r = await post(`p/${pid}/radios`, edit);
      if (stationPic) {
        // A new station has no id until it is saved; a server's station is found again by its address.
        const id = r.id || (await get(`p/${pid}/radios`)).stations.find((x) => x.streamUrl === edit.streamUrl)?.id;
        const blob = stationPic.blob || (await (await fetch(`/api/fetch-image?url=${encodeURIComponent(stationPic.url)}`)).blob());
        if (id) await api(`p/${pid}/image/radio/${encodeURIComponent(id)}`, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type } }).catch(() => toast('The station is saved, but its picture could not be', { kind: 'error' }));
        setV((x) => x + 1);
      }
      setEdit(null);
      setStationPic(null);
      setFound(null);
      reload();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Radio</h1>
          <p className="page-sub">Internet radio. Stations are kept on your server{raw?.canSaveOnServer ? '' : ' or here in the app'}, and can be shared like anything else.</p>
        </div>
        {raw?.canSaveOnServer && <button className="btn" onClick={() => copyFrom('fromServer')}>Keep a copy here</button>}
        {raw?.canSaveOnServer && data?.some((x) => x.local) && <button className="btn" onClick={() => copyFrom('toServer')}>Put mine on the server</button>}
        {has('radio-logos') && data?.length > 0 && (() => {
          const missing = data.filter((x) => !x.hasPicture).length;
          return missing > 0
            ? <button className="btn" onClick={() => findLogos(false)} disabled={logos} title="Looks for each station’s logo: the radio directory, the station’s website, the usual icon addresses"><Wand2 /> {logos ? 'Looking…' : `Find ${missing === 1 ? 'a logo' : `${missing} logos`}`}</button>
            : <button className="btn ghost" onClick={async () => { if (await confirm({ title: 'Look for every logo again?', body: 'Pictures you chose yourself are replaced too.', confirm: 'Look again' })) findLogos(true); }} disabled={logos}><Wand2 /> Redo logos</button>;
        })()}
        {has('radio-directory') && <Link className="btn" to="/radio/browse"><Search /> Browse stations</Link>}
        {has('radio-capture') && <Link className="btn" to="/radio/history"><History /> What was played</Link>}
        {isAdmin && <button className="btn" onClick={() => setImp({ url: '', text: '' })}>From a playlist</button>}
        {canAdd && <button className="btn primary" onClick={() => setEdit({ name: '', streamUrl: '', homepageUrl: '', visibility: isAdmin ? 'public' : 'private' })}><Plus /> Add a station</button>}
      </div>
      {error && <Notice kind="danger">{error.message}</Notice>}
      {raw?.error && <Notice kind="warn">The server’s stations can’t be loaded: {raw.error}</Notice>}
      {data && !data.length && <Empty icon={RadioIcon} title="No stations yet">Add one with its stream address (often ends in .mp3, .aac or .m3u8).</Empty>}
      {loading && !data && <div className="group" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="row" style={{ padding: '10px 16px' }}><div className="skeleton" style={{ width: 52, height: 52 }} /><div className="col grow" style={{ gap: 6 }}><div className="skeleton" style={{ height: 14, width: '40%' }} /><div className="skeleton" style={{ height: 11, width: '65%' }} /></div></div>)}</div>}
      <div className="group">
        {(data || []).map((r) => (
          <div
            key={r.id}
            className="row"
            style={{ padding: '10px 16px' }}
            onContextMenu={(e) =>
              menus.custom(e, r.name, [
                { label: 'Play', icon: Play, onClick: () => p.playList([stationSong(r)], 0, pid) },
                r.editable !== false && { label: 'Edit…', icon: Pencil, onClick: () => setEdit(r) },
                has('shares') && { label: 'Share…', icon: Share2, onClick: () => setShare(r) },
                r.homepageUrl && { label: 'Open the website', icon: ExternalLink, onClick: () => window.open(r.homepageUrl, '_blank', 'noopener') },
                { label: 'Copy the stream address', icon: Copy, onClick: () => navigator.clipboard.writeText(r.streamUrl).then(() => toast('Copied')) },
                r.editable !== false && 'sep',
                r.editable !== false && { label: 'Remove', icon: Trash2, danger: true, onClick: async () => { if (await confirm({ title: `Remove ${r.name}?`, danger: true, confirm: 'Remove' })) del(`p/${pid}/radios/${r.id}`).then(reload, fail); } },
              ])
            }
          >
            <button className="station-cover" onClick={() => p.playList([stationSong(r)], 0, pid)} aria-label={`Play ${r.name}`}>
              <Cover src={`/api/p/${pid}/image/radio/${encodeURIComponent(r.id)}?v=${v}&cover=${encodeURIComponent(r.coverArt || '')}`} icon={RadioIcon} size={96} />
              <span className="over"><Play fill="currentColor" /></span>
            </button>
            <div className="grow" style={{ minWidth: 0 }}>
              <b>{r.name}</b> {r.local && <span className="badge">{r.visibility === 'private' ? <><Lock size={11} /> only you</> : r.owner ? `by ${r.owner}` : 'in this app'}</span>} <StationType info={playing === r.streamUrl && p.current?.radioInfo?.format ? p.current.radioInfo : r.info} />
              {playing === r.streamUrl ? <div className="ellipsis" style={{ fontSize: 13, color: 'var(--accent)' }}>{p.playing ? 'Playing' : 'Paused'}{p.current?.radioInfo?.title ? `: ${p.current.radioInfo.title}` : ''}</div> : <div className="faint mono ellipsis" style={{ fontSize: 12 }}>{r.streamUrl}</div>}
            </div>
            {r.homepageUrl && <a className="btn icon ghost" href={r.homepageUrl} target="_blank" rel="noopener noreferrer" aria-label="Website"><ExternalLink /></a>}
            {playing === r.streamUrl && has('radio-capture') && <button className="btn small" onClick={() => window.dispatchEvent(new CustomEvent('mmm:capture'))} title="Keep a song from this station"><Disc3 /> Capture</button>}
            {has('shares') && <button className="btn icon ghost" onClick={() => setShare(r)} aria-label="Share"><Share2 /></button>}
            {r.editable !== false && <button className="btn icon ghost" onClick={() => setEdit(r)} aria-label="Edit" title="Edit, change the picture"><Pencil /></button>}
            {r.editable !== false && <button className="btn icon ghost danger" onClick={async () => { if (await confirm({ title: `Remove ${r.name}?`, danger: true, confirm: 'Remove' })) del(`p/${pid}/radios/${r.id}`).then(reload, fail); }} aria-label="Remove"><Trash2 /></button>}
          </div>
        ))}
      </div>
      {isAdmin && (
        <section className="section">
          <button className="btn small ghost" onClick={() => setEveryone((v) => !v)} aria-expanded={everyone}>{everyone ? 'Hide' : 'Show'} every account’s private stations</button>
          {everyone && <div className="group" style={{ marginTop: 10 }}>{others.map((r) => <div key={r.id} className="row" style={{ padding: '10px 16px' }}><div className="grow"><b>{r.name}</b> <span className="badge"><Lock size={11} /> {r.owner || 'someone'}</span><div className="faint mono ellipsis" style={{ fontSize: 12 }}>{r.streamUrl}</div></div></div>)}{!others.length && <p className="faint" style={{ padding: '10px 16px', margin: 0 }}>Nobody else has a private station.</p>}</div>}
        </section>
      )}
      {edit && (
        <Modal
          title={edit.id ? 'Edit station' : 'Add a station'}
          onClose={closeEdit}
          footer={<><button className="btn ghost" onClick={closeEdit}>Cancel</button><button className="btn primary" onClick={save} disabled={!edit.name || !edit.streamUrl}>Save</button></>}
        >
          <div className="station-edit">
            <button className="station-pic" onClick={() => setPic(edit.id ? edit : { name: edit.name || 'new station', draft: true })} aria-label="Change the picture" title="Change the picture">
              <Cover src={stationPic ? (stationPic.blob ? URL.createObjectURL(stationPic.blob) : `/api/fetch-image?url=${encodeURIComponent(stationPic.url)}`) : edit.id ? `/api/p/${pid}/image/radio/${encodeURIComponent(edit.id)}?v=${v}` : undefined} icon={RadioIcon} size={160} />
              <span className="over"><Pencil /> Picture</span>
            </button>
            <div className="col grow" style={{ gap: 12 }}>
              <Field label="Name">
                <div className="row">
                  <input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus onKeyDown={(e) => isEnter(e) && edit.name && !looking && lookUp()} />
                  <button className="btn" onClick={lookUp} disabled={!edit.name || looking} title="Find the address, website and logo online">{looking ? <Spinner size={14} /> : <Search />} Look up</button>
                </div>
              </Field>
              {has('radio-logos') && <div className="row wrap" style={{ gap: 10 }}>
                <button className="btn small" onClick={findLogo} disabled={!edit.name || !edit.streamUrl || logoBusy}>{logoBusy ? <Spinner size={13} /> : <Wand2 />} Find a logo</button>
                {logoNote && <small className="faint">{logoNote}</small>}
              </div>}
              <Field label="Stream address"><input className="input mono" value={edit.streamUrl} onChange={(e) => setEdit({ ...edit, streamUrl: e.target.value })} placeholder="https://…/stream.mp3" /></Field>
              {edit.local !== false && (isAdmin ? <div className="field"><span className="label">Who can see it</span><Segmented value={edit.visibility || 'public'} onChange={(v) => setEdit({ ...edit, visibility: v })} options={[{ value: 'private', label: 'Only me' }, { value: 'public', label: 'Everybody' }]} /></div> : <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>Stations you add are private: only you can see them.</p>)}
              <Field label="Website (optional)"><input className="input mono" value={edit.homepageUrl || ''} onChange={(e) => setEdit({ ...edit, homepageUrl: e.target.value })} /></Field>
            </div>
          </div>
          {looking && <div className="col" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 52, opacity: 1 - i * 0.2 }} />)}</div>}
          {found && !found.length && <p className="faint" style={{ margin: 0 }}>No station with that name. Try fewer words.</p>}
          {found?.length > 0 && (
            <div className="group">
              {found.map((x) => (
                <button key={x.streamUrl} className="choice" onClick={() => { setEdit({ ...edit, name: x.name, streamUrl: x.streamUrl, homepageUrl: x.homepageUrl }); if (x.cover) setStationPic({ url: x.cover }); setFound(null); }}>
                  {x.cover ? <img src={`/api/fetch-image?url=${encodeURIComponent(x.cover)}`} alt="" width={40} height={40} style={{ borderRadius: 6, objectFit: 'cover', background: 'var(--surface-2)' }} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} /> : <RadioIcon />}
                  <span className="grow" style={{ minWidth: 0 }}><b className="ellipsis" style={{ display: 'block' }}>{x.name}</b><small className="ellipsis" style={{ display: 'block' }}>{x.detail || x.streamUrl}</small></span>
                  <span className="faint" style={{ fontSize: 12.5 }}>Use</span>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
      {imp && (
        <Modal
          title="Add stations from a playlist"
          onClose={() => setImp(null)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setImp(null)}>Cancel</button>
              <button
                className="btn primary"
                disabled={!imp.url && !imp.text.trim()}
                onClick={async () => {
                  try {
                    const r = await post(`p/${pid}/radios/import`, imp);
                    toast(r.added ? `${r.added} stations added${r.found > r.added ? ` (${r.found - r.added} were already here)` : ''}` : 'Those stations are already here');
                    setImp(null);
                    reload();
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                Add the stations
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>Use an .m3u or .pls playlist of radio streams. Each entry becomes a station kept in this app.</p>
          <Field label="Address of the playlist"><input className="input mono" value={imp.url} onChange={(e) => setImp({ ...imp, url: e.target.value })} placeholder="https://…/stations.m3u" autoFocus /></Field>
          <Field label="…or paste its contents"><textarea className="textarea mono" rows={6} value={imp.text} onChange={(e) => setImp({ ...imp, text: e.target.value })} /></Field>
        </Modal>
      )}
      {pic && (
        <ImageEditor
          title={`Picture of ${pic.name}`}
          onClose={() => setPic(null)}
          onSave={async (blob) => {
            if (!pic.id) setStationPic({ blob }); // a station that isn't saved yet: it goes up with Save
            else {
              await api(`p/${pid}/image/radio/${encodeURIComponent(pic.id)}`, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type } });
              setV((x) => x + 1);
            }
            setPic(null);
          }}
        />
      )}
      {share && <ShareDialog kind="radio" refData={{ name: share.name, streamUrl: share.streamUrl, homepageUrl: share.homepageUrl }} title={share.name} pid={pid} onClose={() => setShare(null)} />}
    </>
  );
}
