import { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Link } from 'react-router';
import { Inbox as InboxIcon, Check, Trash2, Play, Pause, Image, CircleAlert, Film, Search, Copy, Music2, ListChecks, Zap, Merge, Eraser } from 'lucide-react';
import { useApp, useLoad, useLive } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get, post, patch, del, api } from '../lib/api.js';
import { fmtTime, fmtSize, cx, plural, ago } from '../lib/util.js';
import { Empty, Spinner, Modal, Field, Segmented, Toggle, useConfirm } from '../components/ui.jsx';
import { ImageEditor } from '../components/ImageEditor.jsx';
import { DetailsFinder } from '../components/DetailsFinder.jsx';
import { AnimatedCoverEditor } from '../components/AnimatedCover.jsx';
import { useMenus } from '../components/menus.jsx';

const FIELDS = [['title', 'Title', 'half'], ['artist', 'Artist', 'half'], ['album', 'Album', 'wide'], ['track', '#', 'num'], ['year', 'Year', 'year'], ['genre', 'Genre', 'mid']];
const show = (v) => (Array.isArray(v) ? v.join('; ') : v ?? '');
// What still needs a person to look at it before it goes into the library.
const needsLook = (i) => i.status === 'failed' || Boolean(i.duplicateOf) || !i.meta.tags.title || !i.meta.tags.artist;

export function InboxPanel({ embedded }) {
  const { profiles, pid, settings, saveSetting, fail, toast, afterJob } = useApp();
  const { jobs } = useLive();
  const confirm = useConfirm();
  const menus = useMenus();
  const player = usePlayer();
  const finished = Object.values(jobs).filter((j) => j.status === 'done' && ['ingest', 'download', 'import'].includes(j.kind)).length;
  const [target, setTarget] = useState(pid);
  const { data, loading, reload, setData } = useLoad(() => get('inbox', { profile: target }), [finished, target]);
  const [sel, setSel] = useState(new Set());
  const [dup, setDup] = useState({}); // id -> what to do with this one if it's already in the library
  const [playing, setPlaying] = useState(null);
  const [cover, setCover] = useState(null);
  const [loop, setLoop] = useState(null); // the song whose animated cover is being chosen
  const [find, setFind] = useState(null); // one song
  const [walk, setWalk] = useState(null); // { ids, at }: one after another
  const [bulk, setBulk] = useState(null);
  const [askMisc, setAskMisc] = useState(null);
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(null);
  const [v, setV] = useState(0);
  const all = useMemo(() => (data || []).filter((i) => i.status !== 'imported'), [data]);
  const attention = all.filter(needsLook);
  const dupes = all.filter((i) => i.existing);
  const policy = settings?.library?.onDuplicate || 'merge';
  const items = filter === 'look' ? attention : filter === 'dupes' ? dupes : all;
  const minScore = settings?.lookup?.autoFillScore ?? 85;
  const confident = all.filter((i) => i.info.suggestion && i.info.suggestion.score >= minScore);
  const scroller = useRef(null);
  const virt = useVirtualizer({ count: items.length, getScrollElement: () => scroller.current, estimateSize: () => 170, overscan: 6, getItemKey: (i) => items[i].id });
  const libs = profiles.filter((p) => p.localPath);
  const audioRef = useMemo(() => new Audio(), []);

  const saveField = async (it, key, value) => {
    const val = key === 'genre' ? value.split(/\s*;\s*/).filter(Boolean) : ['track', 'year'].includes(key) ? (value ? Number(value) : null) : value;
    setData((d) => d.map((x) => (x.id === it.id ? { ...x, meta: { ...x.meta, tags: { ...x.meta.tags, [key]: val } } } : x)));
    await patch(`inbox/${it.id}`, { tags: { [key]: val } }).catch(fail);
  };
  const play = (it) => {
    if (playing === it.id) {
      audioRef.pause();
      setPlaying(null);
      return;
    }
    player.pause(); // one thing at a time
    audioRef.src = `/api/inbox/${it.id}/file`;
    audioRef.play();
    audioRef.onended = () => setPlaying(null);
    setPlaying(it.id);
  };
  // The copy already in the library, for comparing by ear with the one waiting here.
  const hearLibrary = (e) => {
    audioRef.pause();
    setPlaying(null);
    player.playList([{ id: `l:${e.id}`, localId: e.id, title: e.title, artist: e.artist, duration: e.duration, coverArt: `l:${e.id}` }], 0, target);
  };
  const useSuggestion = async (it) => {
    const g = it.info.suggestion;
    await patch(`inbox/${it.id}`, { tags: g.tags });
    if (g.cover) await api(`inbox/${it.id}/cover`, { method: 'PUT', query: { url: g.cover } }).catch(() => {});
  };
  const fillConfident = async () => {
    setBusy(`Filling in ${plural(confident.length, 'song')}…`);
    let n = 0;
    for (const it of confident) {
      try {
        await useSuggestion(it);
        n++;
      } catch (e) {
        fail(e);
        break;
      }
    }
    setBusy(null);
    setV((x) => x + 1);
    reload();
    toast(`${plural(n, 'song')} filled in from matches of ${minScore}% or better`);
  };
  const tidy = async () => {
    try {
      const r = await post('inbox/tidy', sel.size ? { ids: [...sel] } : {});
      toast(r.changed ? `Tidied the names of ${plural(r.changed, 'song')}` : 'The names already look tidy', { kind: 'ok' });
      setV((x) => x + 1);
      reload();
    } catch (e) {
      fail(e);
    }
  };
  const doImport = async (ids, misc) => {
    const list = all.filter((i) => ids.includes(i.id));
    const unknown = list.filter((i) => !i.meta.tags.title && !i.meta.tags.artist).length;
    if (unknown && misc === undefined && settings?.library?.misc?.enabled == null) return setAskMisc({ ids, unknown });
    try {
      const overrides = Object.fromEntries(ids.filter((id) => dup[id]).map((id) => [id, { dup: dup[id] }]));
      const r = await post('inbox/import', { ids, profileId: target, misc, overrides });
      setSel(new Set());
      setBusy(`Importing ${plural(ids.length, 'song')}…`);
      afterJob(r.job).then((j) => {
        setBusy(null);
        if (j.status !== 'done') return toast(j.error, { kind: 'error' });
        const { imported, merged = [], skipped = [] } = j.result;
        const added = imported.length - merged.length - skipped.length;
        toast([added && `${plural(added, 'song')} added`, merged.length && `${merged.length} merged with copies you already had`, skipped.length && `${skipped.length} skipped (already there)`, imported.length < ids.length && `${ids.length - imported.length} failed`].filter(Boolean).join(' · ') || 'Nothing to import', { kind: imported.length < ids.length ? 'error' : 'ok' });
        reload();
      });
    } catch (e) {
      fail(e);
    }
  };
  const remove = async (ids) => {
    if (!(await confirm({ title: `Throw away ${plural(ids.length, 'item')}?`, body: 'They are deleted from here. Your library is not touched.', danger: true, confirm: 'Throw away' }))) return;
    await post('inbox/clear', { ids }).catch(fail);
    setSel(new Set());
    reload();
  };
  const everything = sel.size === items.length && items.length > 0;
  const startWalk = (list) => list.length && setWalk({ ids: list.map((i) => i.id), at: 0 });
  const walking = walk && all.find((i) => i.id === walk.ids[walk.at]);
  const nextInWalk = () => setWalk((w) => (w.at + 1 < w.ids.length ? { ...w, at: w.at + 1 } : null));

  return (
    <>
      <div className="page-head" style={embedded ? { marginTop: 0 } : undefined}>
        <div className="grow">
          {embedded ? <h2 className="step-title">Check and import</h2> : <h1 className="page-title">Check and import</h1>}
          <p className="page-sub">{all.length ? 'Fix names and covers where they look wrong, then import. Nothing reaches your library until you do.' : 'Songs you add wait here so you can check them first.'}</p>
        </div>
      </div>
      {loading && !data && <div className="ib-list" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="ib-row"><div className="skeleton" style={{ width: 64, height: 64 }} /><div className="col grow" style={{ gap: 8 }}><div className="skeleton" style={{ height: 34 }} /><div className="skeleton" style={{ height: 34, width: '70%' }} /></div></div>)}</div>}
      {data && !all.length && (embedded ? <p className="faint">Nothing is waiting right now.</p> : <Empty icon={InboxIcon} title="Nothing waiting" action={<Link className="btn primary" to="/add">Add music</Link>}>Downloads and uploads show up here.</Empty>)}
      {all.length > 0 && (
        <>
          <div className="ib-bar">
            <div className="row wrap" style={{ gap: 10 }}>
              <Segmented value={filter} onChange={setFilter} options={[{ value: 'all', label: `All ${all.length}` }, { value: 'look', label: `Needs a look ${attention.length}` }, ...(dupes.length ? [{ value: 'dupes', label: `Already in library ${dupes.length}` }] : [])]} />
              <span className="grow" />
              <select className="select" style={{ width: 200 }} value={target || ''} onChange={(e) => setTarget(e.target.value)} aria-label="Import into">
                {libs.map((p) => <option key={p.id} value={p.id}>Into {p.name}</option>)}
              </select>
              <button className="btn primary" onClick={() => doImport(sel.size ? [...sel] : all.map((i) => i.id))} disabled={!libs.length || Boolean(busy)}>{busy?.startsWith('Importing') ? <Spinner size={14} /> : <Check />} Import {sel.size ? plural(sel.size, 'song') : `all ${all.length}`}</button>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {confident.length > 0 && <button className="btn small" onClick={fillConfident} disabled={Boolean(busy)} title={`Uses the online match for every song that has one of ${minScore}% or better`}><Zap /> Fill {plural(confident.length, 'confident match', 'confident matches')}</button>}
              <button className="btn small" onClick={tidy} title="Takes “[Monstercat Release]”, video ids and a repeated “Artist - ” out of the titles, and fixes artists taken from a playlist or channel"><Eraser /> Tidy names</button>
              {attention.length > 0 && <button className="btn small" onClick={() => startWalk(attention)}><ListChecks /> Go through the {attention.length} that need a look</button>}
              <span className="grow" />
              <label className="row" style={{ gap: 6, fontSize: 13 }}><input type="checkbox" checked={everything} onChange={() => setSel(everything ? new Set() : new Set(items.map((i) => i.id)))} /> Select all</label>
              {sel.size > 0 && (
                <>
                  <button className="btn small" onClick={() => startWalk(all.filter((i) => sel.has(i.id)))}><Search /> Find details</button>
                  <button className="btn small" onClick={() => setBulk({})}>Set for {sel.size}</button>
                  <button className="btn small ghost danger" onClick={() => remove([...sel])}><Trash2 /> Throw away</button>
                </>
              )}
            </div>
            {dupes.length > 0 && (
              <div className="dup-bar">
                <Merge />
                <span className="grow"><b>{plural(dupes.length, 'song')}</b> {dupes.length === 1 ? 'is' : 'are'} already in your library. When that happens:</span>
                <select className="select" value={policy} onChange={(e) => saveSetting('library', { onDuplicate: e.target.value })} aria-label="When a song is already in the library">
                  <option value="merge">Merge: keep the better copy, fill in what it lacks</option>
                  <option value="skip">Skip: leave my library as it is</option>
                  <option value="keepBoth">Keep both</option>
                </select>
              </div>
            )}
            {busy && <div className="faint row" style={{ fontSize: 13, gap: 8 }}><Spinner size={14} /> {busy}</div>}
          </div>
          {!items.length && <p className="faint" style={{ marginTop: 20 }}>Nothing here needs a look.</p>}
          {items.length > 0 && (
            <div ref={scroller} className="ib-list ib-scroll" style={{ height: Math.min(items.length * 170, 4000) }}>
              <div style={{ position: 'relative', height: virt.getTotalSize() }}>
                {virt.getVirtualItems().map(({ index, start }) => {
                  const it = items[index];
                  const t = it.meta.tags;
                  const plan = it.info.plan || {};
                  const g = it.info.suggestion;
                  return (
                    <div
                      key={it.id}
                      ref={virt.measureElement}
                      data-index={index}
                      className={cx('ib-row', sel.has(it.id) && 'sel')}
                      style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${start}px)` }}
                      onContextMenu={(e) => { if (e.target.closest('input')) return; menus.custom(e, t.title || it.name, [
                        { label: playing === it.id ? 'Stop listening' : 'Listen', icon: playing === it.id ? Pause : Play, onClick: () => play(it) },
                        { label: 'Change the cover…', icon: Image, onClick: () => setCover(it) },
                        { label: 'Fill in details…', icon: Search, onClick: () => setFind(it) },
                        { label: 'Animated cover…', icon: Film, onClick: () => setLoop(it) },
                        sel.size > 1 && sel.has(it.id) && { label: `Set for ${sel.size} selected…`, onClick: () => setBulk({}) },
                        'sep',
                        { label: 'Import', icon: Check, onClick: () => doImport(sel.has(it.id) && sel.size > 1 ? [...sel] : [it.id]) },
                        { label: sel.has(it.id) && sel.size > 1 ? `Throw away ${sel.size}` : 'Throw away', icon: Trash2, danger: true, onClick: () => remove(sel.has(it.id) && sel.size > 1 ? [...sel] : [it.id]) },
                      ]); }}
                    >
                      <input className="ib-check" type="checkbox" checked={sel.has(it.id)} onChange={() => { const n = new Set(sel); n.has(it.id) ? n.delete(it.id) : n.add(it.id); setSel(n); }} aria-label={`Select ${t.title || it.name}`} />
                      <button className="ib-cover" onClick={() => setCover(it)} title="Change the cover" aria-label="Change the cover">
                        <img src={`/api/inbox/${it.id}/cover?v=${v}`} alt="" onError={(e) => (e.currentTarget.style.display = 'none')} />
                        <Music2 className="ph" />
                        {it.info.video && <Film className="vid" size={14} />}
                      </button>
                      <div className="ib-fields">
                        {FIELDS.map(([k, label, w]) => (
                          <label key={k} className={cx('ib-field', w)}>
                            <span>{label}</span>
                            <input className="input" defaultValue={show(t[k])} key={`${it.id}-${v}-${show(t[k])}`} onBlur={(e) => e.target.value !== String(show(t[k])) && saveField(it, k, e.target.value)} placeholder={k === 'album' ? t.title || '' : ''} />
                          </label>
                        ))}
                      </div>
                      <div className="ib-side">
                        <div className="row" style={{ gap: 2, justifyContent: 'flex-end' }}>
                          <button className="btn icon small ghost" onClick={() => play(it)} aria-label={playing === it.id ? 'Pause' : 'Listen'} title="Listen">{playing === it.id ? <Pause /> : <Play />}</button>
                          <button className="btn icon small ghost" onClick={() => setFind(it)} aria-label="Fill in details" title="Fill in details"><Search /></button>
                          <button className="btn icon small ghost" onClick={() => doImport([it.id])} aria-label="Import this one" title="Import this one"><Check /></button>
                          <button className="btn icon small ghost" onClick={() => remove([it.id])} aria-label="Throw away" title="Throw away"><Trash2 /></button>
                        </div>
                      </div>
                      <div className="ib-meta">
                        <span className={cx('badge', plan.action === 'keep' ? '' : 'accent')}>{plan.action === 'keep' ? 'kept as is' : plan.format?.toUpperCase() || '?'}</span>
                        {(it.info.video || it.meta.canvas?.custom) && !it.meta.canvas?.off ? <button className="badge accent ib-badge" onClick={() => setLoop(it)} title="Choose which part loops, or change it"><Film size={11} /> animated cover</button> : <button className="badge ib-badge" onClick={() => setLoop(it)} title="Add a looping video to the cover"><Film size={11} /> add animated cover</button>}
                        {it.duplicateOf && <span className="badge warn" title="A song with the same name and length is already in the library"><Copy size={11} /> maybe a duplicate</span>}
                        {it.status === 'failed' && <span className="badge danger" title={it.info.error}><CircleAlert size={11} /> failed</span>}
                        <span className="faint ellipsis" title={it.name}>{it.source} · {it.name} · {fmtTime(it.info.duration)} · {fmtSize(it.size)}</span>
                        {it.info.radio && <RadioNote r={it.info.radio} />}
                        {g && g.score >= 55 && (
                          <button className="chip ib-suggest" title="Found online. Use these details and the cover." onClick={async () => { await useSuggestion(it).catch(fail); setV((x) => x + 1); reload(); }}>
                            <Zap /> <b>{g.score}%</b> {g.artist} – {g.title}{g.album ? ` (${g.album})` : ''}
                          </button>
                        )}
                      </div>
                      {it.existing && <DupNotice item={it} choice={dup[it.id] || policy} onChoose={(c) => setDup({ ...dup, [it.id]: c })} hearing={playing === it.id} onHearNew={() => play(it)} onHearLibrary={() => hearLibrary(it.existing)} />}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
      {cover && (
        <ImageEditor
          title={`Cover for ${cover.meta.tags.title || cover.name}`}
          allowAnimated={false}
          initialUrl={`/api/inbox/${cover.id}/cover`}
          onClose={() => setCover(null)}
          onSave={async (blob) => {
            await api(`inbox/${cover.id}/cover`, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type } });
            setCover(null);
            setV((x) => x + 1);
          }}
        />
      )}
      {loop && <AnimatedCoverEditor item={loop} onClose={() => setLoop(null)} onChanged={reload} />}
      {find && <DetailsFinder item={find} onClose={() => setFind(null)} onSaved={() => { setV((x) => x + 1); reload(); }} />}
      {walking && (
        <DetailsFinder
          key={walking.id}
          item={walking}
          autoRun
          queue={{ at: walk.at + 1, of: walk.ids.length }}
          onSkip={nextInWalk}
          onClose={() => setWalk(null)}
          onSaved={() => { setV((x) => x + 1); reload(); nextInWalk(); }}
        />
      )}
      {bulk && (
        <Modal title={`Set for ${plural(sel.size, 'song')}`} onClose={() => setBulk(null)} footer={<><button className="btn ghost" onClick={() => setBulk(null)}>Cancel</button><button className="btn primary" onClick={async () => { const tags = Object.fromEntries(Object.entries(bulk).filter(([, x]) => x !== '')); if (tags.genre) tags.genre = tags.genre.split(/\s*;\s*/); await post('inbox/bulk', { ids: [...sel], tags }).catch(fail); setBulk(null); reload(); }}>Apply</button></>}>
          <p className="muted" style={{ margin: 0 }}>Empty fields stay as they are.</p>
          <div className="fields two">{['artist', 'album', 'albumartist', 'year', 'genre'].map((k) => <Field key={k} label={k}><input className="input" value={bulk[k] || ''} onChange={(e) => setBulk({ ...bulk, [k]: e.target.value })} /></Field>)}</div>
        </Modal>
      )}
      {askMisc && (
        <Modal title="Some songs have no artist or title" onClose={() => setAskMisc(null)}>
          <p className="muted" style={{ margin: 0 }}>{plural(askMisc.unknown, 'song')} couldn’t be named. Where should they go?</p>
          <div className="group">
            <button className="choice" onClick={async () => { await saveSetting('library', { misc: { ...settings.library.misc, enabled: true } }); setAskMisc(null); doImport(askMisc.ids, true); }}><InboxIcon /><span><b>Into a “!Misc” folder</b><small>Easy to find and sort out later.</small></span></button>
            <button className="choice" onClick={async () => { await saveSetting('library', { misc: { ...settings.library.misc, enabled: false } }); setAskMisc(null); doImport(askMisc.ids, false); }}><Check /><span><b>Named after the file</b><small>Filed like every other song, using the file name as the title.</small></span></button>
          </div>
          <p className="faint" style={{ fontSize: 12.5, margin: 0 }}>Your answer is remembered (Settings → Library).</p>
        </Modal>
      )}
    </>
  );
}

const VERDICT = { new: 'This copy is better, so it replaces yours.', existing: 'Yours is better, so yours stays.', same: 'Both are about the same.' };
const quality = (x) => [x.ext?.toUpperCase(), x.lossless ? 'lossless' : x.bitrate && `${x.bitrate}k`, x.duration && fmtTime(x.duration)].filter(Boolean).join(' · ');

/** The song is already in the library: what is there, which copy is better, and what will happen. */
function DupNotice({ item, choice, onChoose, hearing, onHearNew, onHearLibrary }) {
  const e = item.existing;
  const what = { merge: VERDICT[e.better], skip: 'Nothing is imported. Your library stays as it is.', keepBoth: 'Both are kept. Delete one later under Library → Duplicates.' }[choice];
  return (
    <div className="ib-dup">
      <div className="ib-dup-head">
        <Merge />
        <span className="grow" style={{ minWidth: 0 }}>
          <b>Already in your library</b>: <span className="ellipsis">{e.artist} – {e.title}</span>
          <small>In your library: {quality(e)} · This one: {quality({ ext: item.info.plan?.format || item.name.split('.').pop(), bitrate: item.info.audio?.bitrate, duration: item.info.duration })}{` · ${e.score}% alike`}</small>
        </span>
        <Segmented value={choice} onChange={onChoose} options={[{ value: 'merge', label: 'Merge' }, { value: 'skip', label: 'Skip' }, { value: 'keepBoth', label: 'Keep both' }]} />
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn small" onClick={onHearLibrary}><Play /> Hear yours</button>
        <button className="btn small" onClick={onHearNew}>{hearing ? <Pause /> : <Play />} {hearing ? 'Pause' : 'Hear this one'}</button>
        <small className="faint grow">{what}{choice === 'merge' && e.better === 'new' ? ' The old copy goes to the trash and can be restored.' : ''}</small>
      </div>
    </div>
  );
}

export { Segmented, Toggle, ago, del };

/** A song captured from the radio: its title is only what the station said, so say whether the audio agrees. */
function RadioNote({ r }) {
  const c = r.check || {};
  const text = c.status === 'agrees' ? `The audio agrees with the station’s title.`
    : c.status === 'differs' ? `The station said “${r.announced}”, but the audio sounds like ${c.best.artist} – ${c.best.title} (${c.best.score}%). Check before importing.`
    : c.status === 'not-found' ? `From ${r.station}. The title is the station’s guess and the audio was not recognised: listen and check it.`
    : `From ${r.station}. The title is the station’s guess and could not be checked against the audio${c.why ? ` (${c.why})` : ''}.`;
  return <span className={cx('badge', c.status === 'agrees' ? 'ok' : 'warn')} style={{ whiteSpace: 'normal', height: 'auto', padding: '3px 8px' }}>{text}</span>;
}

export default function Inbox() {
  return <InboxPanel />;
}
