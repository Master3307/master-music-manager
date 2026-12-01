import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Play, Plus, Check, LocateFixed, Radio as RadioIcon } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get, post } from '../lib/api.js';
import { cx, store } from '../lib/util.js';
import { StationType } from '../components/StationType.jsx';
import { Loading, Notice, Spinner, Empty, Cover } from '../components/ui.jsx';

const SORTS = [['popular', 'Most popular'], ['nearest', 'Nearest to me'], ['farthest', 'Farthest from me']];

/** Find stations in the community directory: by name, country and genre, or by how far away they are. */
export default function RadioBrowse() {
  const { pid, fail, toast } = useApp();
  const pl = usePlayer();
  const facets = useLoad(() => get('radios/facets'), []);
  const mine = useLoad(() => get(`p/${pid}/radios`), [pid]);
  const [f, setF] = useState({ q: '', country: '', tag: '', sort: 'popular' });
  const [here, setHere] = useState(() => store.get('geo', null)); // kept on this device only, never sent anywhere but our own server
  const [locating, setLocating] = useState(false);
  const [res, setRes] = useState({ loading: true, stations: [], error: null });
  const [added, setAdded] = useState(new Set());
  const geo = f.sort !== 'popular';

  useEffect(() => {
    if (geo && !here) return setRes({ loading: false, stations: [], error: null });
    setRes((r) => ({ ...r, loading: true }));
    const t = setTimeout(() => {
      get('radios/browse', { ...f, ...(geo ? { lat: here.lat, lon: here.lon } : {}) })
        .then((d) => setRes({ loading: false, stations: d.stations, error: null }))
        .catch((e) => setRes({ loading: false, stations: [], error: e.message }));
    }, 250);
    return () => clearTimeout(t);
  }, [f, here, geo]);

  const locate = () => {
    if (!navigator.geolocation) return fail(new Error('This browser cannot tell where you are'));
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const h = { lat: Math.round(p.coords.latitude * 100) / 100, lon: Math.round(p.coords.longitude * 100) / 100 }; // about 1 km: enough
        store.set('geo', h);
        setHere(h);
        setLocating(false);
      },
      () => {
        setLocating(false);
        fail(new Error('Your location was not shared. Allow it in the browser, or sort by popularity.'));
      },
      { timeout: 15000, maximumAge: 3600e3 },
    );
  };
  const pick = (sort) => {
    setF({ ...f, sort });
    if (sort !== 'popular' && !here) locate();
  };
  const known = new Set((mine.data?.stations || []).map((s) => s.streamUrl));
  const song = (s) => ({ id: `radio:${s.streamUrl}`, title: s.name, artist: 'Internet radio', radio: s.streamUrl });
  const add = async (s) => {
    try {
      await post(`p/${pid}/radios`, { name: s.name.slice(0, 200), streamUrl: s.streamUrl, homepageUrl: s.homepageUrl, hint: { format: s.codec, kbps: s.bitrate, genre: s.tags.join(', ') } });
      setAdded(new Set([...added, s.streamUrl]));
      toast(`${s.name} is in your stations. “Find logos” on the Radio page adds its picture.`, { kind: 'ok' });
      mine.reload();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className="col" style={{ gap: 14 }}>
      <div>
        <h1 className="page-title">Find radio stations</h1>
        <p className="muted" style={{ margin: 0 }}>Stations from the community directory radio-browser.info. <Link to="/radio">Back to my stations</Link></p>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" style={{ flex: '1 1 200px', width: 'auto' }} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Station name" aria-label="Station name" />
        <select className="select" style={{ width: 220 }} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} aria-label="Country">
          <option value="">Every country</option>
          {facets.data?.countries.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.count})</option>)}
        </select>
        <select className="select" style={{ width: 170 }} value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })} aria-label="Genre">
          <option value="">Every genre</option>
          {facets.data?.tags.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
        </select>
        <select className="select" style={{ width: 180 }} value={f.sort} onChange={(e) => pick(e.target.value)} aria-label="Order">
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {geo && <button className="btn small" onClick={locate} disabled={locating}>{locating ? <Spinner size={13} /> : <LocateFixed />} {here ? 'Update my location' : 'Use my location'}</button>}
      </div>
      {geo && !here && <Notice kind="info">Sorting by distance needs to know roughly where you are. Your browser will ask; the place stays on this device (rounded to about 1 km) and is only used to measure distances.</Notice>}
      {geo && here && <small className="faint">Only stations that list where they broadcast from can be measured, so this is a part of the directory, not all of it.</small>}
      {res.error && <Notice kind="warn">{res.error}</Notice>}
      {res.loading ? <Loading rows={6} /> : !res.stations.length && !res.error && !(geo && !here) ? <Empty icon={RadioIcon} title="No stations found">Try another country, genre or name.</Empty> : (
        <div className="col" style={{ gap: 6 }}>
          {res.stations.map((s) => {
            const have = known.has(s.streamUrl) || added.has(s.streamUrl);
            const now = pl.current?.radio === s.streamUrl;
            return (
              <div key={s.streamUrl} className={cx('panel row', now && 'active')} style={{ gap: 12, padding: '8px 12px' }}>
                <span style={{ width: 48, height: 48, flex: 'none', borderRadius: 8, overflow: 'hidden', display: 'block' }}><Cover src={s.cover ? `/api/fetch-image?url=${encodeURIComponent(s.cover)}` : null} icon={RadioIcon} size={96} /></span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <b className="ellipsis" style={{ display: 'block' }}>{s.name}</b>
                  <small className="faint ellipsis" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{s.country}<StationType info={{ format: s.codec, kbps: s.bitrate, genre: s.tags.join(', ') }} /></small>
                </span>
                {s.km != null && <span className="badge">{s.km.toLocaleString()} km</span>}
                <button className="btn icon small" onClick={() => (now ? pl.toggle() : pl.playList([song(s)], 0, pid))} aria-label={`Play ${s.name}`}><Play /></button>
                <button className="btn small" disabled={have} onClick={() => add(s)}>{have ? <><Check /> In my stations</> : <><Plus /> Add</>}</button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
