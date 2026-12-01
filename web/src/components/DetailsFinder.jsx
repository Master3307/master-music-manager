import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Upload, FileAudio, Check, CircleAlert, ChevronDown, Link2, Fingerprint, SkipForward } from 'lucide-react';
import { useApp } from '../lib/app.jsx';
import { api, post, put, patch, uploadFile } from '../lib/api.js';
import { cx, plural, fmtTime, isEnter } from '../lib/util.js';
import { Modal, Spinner, Notice, Toggle, Field } from './ui.jsx';

const GROUPS = [
  ['The song', ['title', 'artist', 'artists', 'album', 'albumartist', 'genre', 'year', 'date', 'track', 'tracktotal', 'disc', 'disctotal']],
  ['People', ['composer', 'lyricist', 'writer', 'producer', 'engineer', 'mixer', 'remixer', 'arranger', 'conductor', 'djmixer', 'work']],
  ['Release', ['label', 'catalognumber', 'barcode', 'isrc', 'originaldate', 'originalyear', 'releasetype', 'releasestatus', 'releasecountry', 'media', 'language', 'script']],
  ['Sound', ['bpm', 'key']],
  ['Sorting & ids', ['artistsort', 'albumartistsort', 'musicbrainz_trackid', 'musicbrainz_releasetrackid', 'musicbrainz_albumid', 'musicbrainz_releasegroupid', 'musicbrainz_artistid', 'musicbrainz_albumartistid', 'musicbrainz_workid']],
];
const LABELS = {
  title: 'Title', artist: 'Artist', artists: 'Every artist', album: 'Album', albumartist: 'Album artist', genre: 'Genre', year: 'Year', date: 'Release date', track: 'Track', tracktotal: 'Tracks on the album', disc: 'Disc', disctotal: 'Discs',
  composer: 'Composer', lyricist: 'Lyricist', writer: 'Writer', producer: 'Producer', engineer: 'Engineer', mixer: 'Mixer', remixer: 'Remixer', arranger: 'Arranger', conductor: 'Conductor', djmixer: 'DJ mixer', work: 'Work',
  label: 'Label', catalognumber: 'Catalog number', barcode: 'Barcode', isrc: 'ISRC', originaldate: 'First released', originalyear: 'First year', releasetype: 'Release type', releasestatus: 'Release status', releasecountry: 'Country', media: 'Media', language: 'Language', script: 'Script',
  bpm: 'BPM', key: 'Key', artistsort: 'Artist (for sorting)', albumartistsort: 'Album artist (for sorting)',
  musicbrainz_trackid: 'MusicBrainz recording', musicbrainz_releasetrackid: 'MusicBrainz track', musicbrainz_albumid: 'MusicBrainz release', musicbrainz_releasegroupid: 'MusicBrainz release group', musicbrainz_artistid: 'MusicBrainz artist', musicbrainz_albumartistid: 'MusicBrainz album artist', musicbrainz_workid: 'MusicBrainz work',
};
const show = (v) => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v));
const same = (a, b) => show(a).toLowerCase().trim() === show(b).toLowerCase().trim();
const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
const STATUS = { new: 'new', changed: 'changes', adds: 'adds', same: 'same' };
// Lists (labels, ISRCs, people, genres …) are added to, never cut down.
const LISTS = new Set(['genre', 'artists', 'composer', 'lyricist', 'writer', 'producer', 'engineer', 'mixer', 'remixer', 'arranger', 'conductor', 'djmixer', 'label', 'isrc', 'releasetype', 'musicbrainz_artistid', 'musicbrainz_albumartistid']);
const asList = (v) => (Array.isArray(v) ? v : empty(v) ? [] : String(v).split(/\s*;\s*/));
function withCurrent(k, found, now) {
  if (!LISTS.has(k) || empty(now)) return found;
  const out = [...asList(now)];
  for (const v of asList(found)) if (!out.some((x) => same(x, v))) out.push(v);
  return out;
}

/** One cover to choose from: the picture, where it is from, and its size in pixels. */
function CoverPick({ src, label, on, now, onClick, title, hideOnError }) {
  const [px, setPx] = useState('');
  return (
    <button className={cx('cover-pick', now && 'now', on && 'on')} onClick={onClick} title={title}>
      <img src={src} alt="" onLoad={(e) => setPx(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} onError={(e) => hideOnError && (e.currentTarget.parentElement.style.display = 'none')} />
      <small>{label}</small>
      {px && <small className="cover-px">{px}</small>}
    </button>
  );
}

/**
 * One place to fill a song in, wherever it is: in the library (`track` + `pid`)
 * or still waiting in Check & import (`item`). Searches by name, optionally
 * from links, a file, or by listening to the song itself; shows what was found
 * next to what is there now. Nothing is saved until you press Use.
 *
 * `queue` ({ at, of }) + `onSkip` turn it into one step of a walk through many songs;
 * `autoRun` starts looking at once.
 */
export function DetailsFinder({ track, item, pid, onClose, onSaved, queue, onSkip, autoRun, startWithListening }) {
  const { fail, settings } = useApp();
  const tags = item ? item.meta.tags : track;
  const duration = item ? item.info.duration : track.duration;
  const name = tags.title || (item ? item.name : track.filename) || 'this song';
  const hadLyrics = item ? Boolean(item.meta.lyrics?.length) : Boolean(track.haslyrics);
  const hasCover = item ? Boolean(item.meta.cover || item.info.embeddedCover) : Boolean(track.cover);
  const [q, setQ] = useState({ artist: tags.artist || '', title: tags.title || '', album: tags.album || '' });
  const [links, setLinks] = useState('');
  const [file, setFile] = useState(null);
  const [drag, setDrag] = useState(false);
  const [listen, setListen] = useState(startWithListening ?? Boolean(settings?.lookup?.recognize));
  const [busy, setBusy] = useState(null);
  const [res, setRes] = useState(null);
  const [pick, setPick] = useState({}); // field -> chosen value
  const [on, setOn] = useState({}); // field -> use it
  const [cover, setCover] = useState(null);
  const [useLyrics, setUseLyrics] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [more, setMore] = useState(false);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const input = useRef(null);

  const look = async () => {
    try {
      let uploadId;
      if (file) {
        setBusy('Reading your file…');
        uploadId = await uploadFile(file);
      }
      setBusy('Looking it up…');
      const r = await post('details-from', {
        urls: links.split(/\s+/).filter(Boolean),
        uploadId,
        query: q,
        recognize: listen,
        ...(item ? { inbox: item.id } : { track: { pid, id: track.id } }),
      });
      setRes(r);
      const fields = Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, withCurrent(k, v, r.current?.[k])]));
      setPick(fields);
      // Ticked: what's new or different. Untouched: what already matches.
      setOn(Object.fromEntries(Object.keys(fields).map((k) => [k, !same(fields[k], r.current?.[k])])));
      setCover(hasCover ? null : r.covers?.[0]?.url || null);
      // Found lyrics are ticked, unless that would replace lyrics the song has with plain ones.
      setUseLyrics(Boolean(r.lyrics) && (!hadLyrics || Boolean(r.lyrics.synced)));
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };
  useEffect(() => {
    if (autoRun) look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conflicts = useMemo(() => Object.fromEntries((res?.conflicts || []).map((c) => [c.field, c.options])), [res]);
  // How each found value compares with what the song has now.
  const status = (k) => (empty(res?.current?.[k]) ? 'new' : same(res.current[k], pick[k]) ? 'same' : LISTS.has(k) ? 'adds' : 'changed');
  const counts = { new: 0, changed: 0, adds: 0, same: 0 };
  for (const k of Object.keys(res?.fields || {})) counts[status(k)]++;
  const withLink = res?.link && empty(tags.website);
  const count = Object.values(on).filter(Boolean).length + (cover ? 1 : 0) + (useLyrics ? 1 : 0);

  const apply = async () => {
    setBusy('Saving…');
    try {
      const picked = Object.fromEntries(Object.entries(pick).filter(([k]) => on[k]));
      if (withLink && (count || Object.keys(picked).length)) picked.website = res.link;
      const custom = res.custom && Object.keys(res.custom).length && on.__performers !== false ? res.custom : undefined;
      const coverBlob = cover ? (cover.startsWith('data:') ? await (await fetch(cover)).blob() : null) : null;
      if (item) {
        if (Object.keys(picked).length || custom) await patch(`inbox/${item.id}`, { tags: picked });
        if (useLyrics && res.lyrics) await patch(`inbox/${item.id}`, { lyrics: [{ language: 'eng', text: res.lyrics.text }] });
        if (cover) await (coverBlob ? api(`inbox/${item.id}/cover`, { method: 'PUT', body: coverBlob, headers: { 'Content-Type': coverBlob.type } }) : api(`inbox/${item.id}/cover`, { method: 'PUT', query: { url: cover } }));
      } else {
        if (Object.keys(picked).length || custom) await patch(`p/${pid}/tracks/${track.id}`, { tags: picked, custom });
        if (cover) await (coverBlob ? api(`p/${pid}/tracks/${track.id}/cover`, { method: 'PUT', body: coverBlob, headers: { 'Content-Type': coverBlob.type } }) : api(`p/${pid}/tracks/${track.id}/cover`, { method: 'PUT', query: { url: cover } }));
        if (useLyrics && res.lyrics) await put(`p/${pid}/tracks/${track.id}/lyrics`, { text: res.lyrics.text });
      }
      onSaved?.();
      onClose();
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };

  const finder = (
    <>
      <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Field label="Artist"><input className="input" value={q.artist} onChange={(e) => setQ({ ...q, artist: e.target.value })} /></Field>
        <Field label="Title"><input className="input" value={q.title} onChange={(e) => setQ({ ...q, title: e.target.value })} onKeyDown={(e) => isEnter(e) && !busy && look()} /></Field>
        <Field label="Album" hint="Optional"><input className="input" value={q.album} onChange={(e) => setQ({ ...q, album: e.target.value })} /></Field>
      </div>
      <details className="details" open={Boolean(links || file)}>
        <summary><ChevronDown /> Have a link or a file? ({duration ? `${fmtTime(duration)} long` : 'optional'})</summary>
        <div className="col" style={{ marginTop: 10 }}>
          <textarea className="textarea mono" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder={'Spotify, YouTube, Deezer, Apple Music, MusicBrainz, Bandcamp, SoundCloud …'} spellCheck={false} />
          <div className={cx('drop-zone', drag && 'over', file && 'has')} style={{ minHeight: 56 }} onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); }} role="button" tabIndex={0}>
            {file ? <FileAudio /> : <Upload />}
            <span>{file ? <><b>{file.name}</b> (only its tags are used)</> : <>Take the details from a file: drop it here or <u>pick one</u></>}</span>
            <input ref={input} type="file" accept="audio/*,video/*" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
        </div>
      </details>
      <Toggle checked={listen} onChange={setListen} label="Also listen to the song" description="Sends a short clip to the recognition services you turned on (Settings → Lookups). Best when the name is wrong or unknown." />
    </>
  );

  const loading = busy && !res;
  return (
    <Modal
      size="wide"
      title={queue ? `Fill in details · ${queue.at} of ${queue.of}` : 'Fill in details'}
      subtitle={name}
      onClose={busy ? undefined : onClose}
      footer={
        res ? (
          <>
            <button className="btn ghost" onClick={() => setRes(null)} disabled={Boolean(busy)}>Search again</button>
            <span className="grow" />
            {onSkip && <button className="btn ghost" onClick={onSkip} disabled={Boolean(busy)}><SkipForward /> Skip</button>}
            <button className="btn primary" onClick={apply} disabled={!count || Boolean(busy)}>{busy ? <Spinner size={14} /> : <Check />} Use {count ? plural(count, 'detail') : 'them'}</button>
          </>
        ) : (
          <>
            {onSkip ? <button className="btn ghost" onClick={onSkip} disabled={Boolean(busy)}><SkipForward /> Skip</button> : <button className="btn ghost" onClick={onClose} disabled={Boolean(busy)}>Cancel</button>}
            <button className="btn primary" onClick={look} disabled={Boolean(busy) || !(q.title || links.trim() || file)}>{busy ? <Spinner size={14} /> : listen && !q.title ? <Fingerprint /> : <Search />} {links.trim() || file ? 'Look these up' : 'Find details'}</button>
          </>
        )
      }
    >
      {!res && !loading && finder}
      {loading && (
        <div className="col" style={{ gap: 10 }} aria-busy="true">
          <div className="row"><Spinner size={16} /> <span className="muted">{busy}</span></div>
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton" style={{ height: 38, opacity: 1 - i * 0.15 }} />)}
        </div>
      )}
      {res && (
        <>
          <div className="chips">
            {res.sources.map((s) => <span key={s.label} className="chip" title={s.url || ''}><Check /> {s.label}</span>)}
          </div>
          {res.errors?.map((e) => <div key={e.url} className="faint row" style={{ fontSize: 12.5, gap: 6 }}><CircleAlert size={14} /> {e.url}: {e.message}</div>)}
          {!Object.keys(res.fields).length && <Notice kind="warn">Nothing was found. Check the title and artist, add a link, or turn on “Also listen to the song”.</Notice>}
          {Object.keys(res.fields).length > 0 && (
            <div className="compare-summary">
              <span><b className="st st-new">{counts.new}</b> new</span>
              <span><b className="st st-changed">{counts.changed}</b> different</span>
              {counts.adds > 0 && <span><b className="st st-adds">{counts.adds}</b> add to a list</span>}
              <span><b className="st st-same">{counts.same}</b> same</span>
              <span className="grow" />
              <label className="row" style={{ gap: 6, fontSize: 13 }}><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Only what changes</label>
            </div>
          )}
          {res.covers?.length > 0 && (
            <div className="col" style={{ gap: 6 }}>
              <b style={{ fontSize: 13 }}>Cover{hasCover ? '' : ' (it has none yet)'}</b>
              <div className="row wrap" style={{ gap: 8 }}>
                {hasCover && <CoverPick src={item ? `/api/inbox/${item.id}/cover` : `/api/p/${pid}/tracks/${track.id}/cover`} label="Keep current" now on={!cover} onClick={() => setCover(null)} title="Keep the cover it has" />}
                {res.covers.map((c) => (
                  <CoverPick key={c.url} src={c.url.startsWith('data:') ? c.url : `/api/fetch-image?url=${encodeURIComponent(c.url)}`} label={c.from} on={cover === c.url} onClick={() => setCover(cover === c.url ? null : c.url)} title={c.from} hideOnError />
                ))}
              </div>
            </div>
          )}
          {GROUPS.map(([gname, keys], gi) => {
            const here = keys.filter((k) => k in res.fields && (!onlyChanges || status(k) !== 'same'));
            if (!here.length || (gi === 4 && !more)) return gi === 4 && here.length ? <button key={gname} className="btn small ghost" onClick={() => setMore(true)}><ChevronDown /> {gname} ({here.length})</button> : null;
            return (
              <div key={gname} className="detail-group">
                <div className="detail-group-head"><span /><span>{gname}</span><span>Now</span><span>Found</span><span /></div>
                {here.map((k) => (
                  <label key={k} className={cx('detail-row', !on[k] && 'off')}>
                    <input type="checkbox" checked={Boolean(on[k])} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} />
                    <span className="detail-name">{LABELS[k] || k}</span>
                    <span className={cx('detail-now', empty(res.current?.[k]) && 'none', k.startsWith('musicbrainz') && 'mono')}>{empty(res.current?.[k]) ? 'empty' : show(res.current[k])}</span>
                    <span className="detail-value">
                      {conflicts[k] ? (
                        <span className="row wrap" style={{ gap: 4 }}>
                          {conflicts[k].map((o) => (
                            <button key={show(o.value)} type="button" className={cx('chip', same(pick[k], o.value) && 'active')} onClick={(e) => { e.preventDefault(); setPick({ ...pick, [k]: o.value }); setOn({ ...on, [k]: true }); }} title={o.from.join(', ')}>{show(o.value)}</button>
                          ))}
                        </span>
                      ) : (
                        <span className={k.startsWith('musicbrainz') ? 'mono' : ''}>{show(pick[k])}</span>
                      )}
                    </span>
                    <span className="detail-status"><span className={`st st-${status(k)}`}>{STATUS[status(k)]}</span><small className="faint">{(res.from?.[k] || []).join(', ')}</small></span>
                  </label>
                ))}
              </div>
            );
          })}
          {onlyChanges && Object.keys(res.fields).length > 0 && counts.new + counts.changed + counts.adds === 0 && <Notice>Everything found is already the same. Untick “Only what changes” to see it all.</Notice>}
          {res.custom?.PERFORMER && <div className="faint" style={{ fontSize: 12.5 }}>Performers: {res.custom.PERFORMER} (saved too)</div>}
          {withLink && <div className="faint row" style={{ fontSize: 12.5, gap: 6 }}><Link2 size={14} /> <span className="ellipsis">Source link saved with the song: {res.link}</span></div>}
          {res.lyrics && (
            <div className="panel col" style={{ gap: 8 }}>
              <div className="row">
                <label className="row grow" style={{ gap: 8 }}><input type="checkbox" checked={useLyrics} onChange={(e) => setUseLyrics(e.target.checked)} /> <b>Lyrics</b> <span className="faint" style={{ fontSize: 12.5 }}>{res.lyrics.synced ? 'synced' : 'plain'} · {res.lyrics.provider} · {res.lyrics.score}% · now: {hadLyrics ? 'has lyrics, these would replace them' : 'none'}</span></label>
                <button className="btn small ghost" onClick={() => setShowLyrics(!showLyrics)}>{showLyrics ? 'Hide' : 'Read first'}</button>
              </div>
              {showLyrics && <pre className="lyrics-preview">{res.lyrics.text}</pre>}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
