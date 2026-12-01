import { useEffect, useMemo, useState } from 'react';
import { Merge, CircleAlert, Play, Pause } from 'lucide-react';
import { useApp } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get, post } from '../lib/api.js';
import { fmtTime, fmtSize, cx, plural } from '../lib/util.js';
import { Modal, Notice, Toggle, Empty } from './ui.jsx';
import { DetailsFinder } from './DetailsFinder.jsx';

/** Merge any songs into one; you pick which copy stays (the best one is suggested). */
export function MergeDialog({ tracks, onClose, onDone }) {
  const { pid, fail, toast } = useApp();
  const p = usePlayer();
  const best = useMemo(() => tracks.slice().sort((a, b) => (b.lossless - a.lossless) || (b.bitrate || 0) - (a.bitrate || 0) || (b.cover - a.cover))[0], [tracks]);
  const [keep, setKeep] = useState(best.id);
  const [fill, setFill] = useState(true);
  const [checks, setChecks] = useState(null);
  const others = tracks.filter((t) => t.id !== keep);
  useEffect(() => {
    setChecks(null);
    Promise.all(others.map((o) => post(`p/${pid}/compare`, { ids: [keep, o.id] }).then((r) => ({ id: o.id, ...r })))).then(setChecks).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keep]);
  const low = checks?.filter((c) => c.score < 75) || [];
  const go = async () => {
    try {
      await post(`p/${pid}/merge`, { keep, remove: others.map((o) => o.id), fillTags: fill, confirm: true });
      toast(`Merged into one; ${plural(others.length, 'copy', 'copies')} went to the trash`);
      onDone?.();
      onClose();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Modal
      title={`Merge ${tracks.length} songs into one`}
      icon={<Merge />}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span className="grow"><Toggle checked={fill} onChange={setFill} label="Copy missing details to the one I keep" /></span>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className={cx('btn', low.length ? 'danger solid' : 'primary')} onClick={go}>{low.length ? 'Merge anyway' : 'Merge'}</button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>Choose the copy that stays. The others go to the trash (you can put them back).</p>
      {tracks.map((t) => {
        const c = checks?.find((x) => x.id === t.id);
        const now = p.current?.localId === t.id;
        return (
          <label key={t.id} className={cx('choice', keep === t.id && 'active')} style={{ alignItems: 'center' }}>
            <input type="radio" checked={keep === t.id} onChange={() => setKeep(t.id)} />
            <button type="button" className="btn icon small" onClick={(e) => { e.preventDefault(); now ? p.toggle() : p.playList([{ id: `l:${t.id}`, localId: t.id, title: t.title, artist: t.artist }], 0, pid); }} aria-label="Listen">{now && p.playing ? <Pause /> : <Play />}</button>
            <span className="grow" style={{ minWidth: 0 }}>
              <b className="ellipsis" style={{ display: 'block' }}>{t.title || t.filename} <span className="faint" style={{ fontWeight: 400 }}>· {t.artist}</span></b>
              <small className="mono ellipsis" style={{ display: 'block' }}>{t.path}</small>
            </span>
            <span className="badge">{(t.ext || '').toUpperCase()} {t.lossless ? 'lossless' : t.bitrate ? `${t.bitrate}k` : ''}</span>
            <span className="faint tabular">{fmtTime(t.duration)} · {fmtSize(t.size)}</span>
            {t.id === best.id && <span className="badge ok">best</span>}
            {c && t.id !== keep && <span className={cx('badge', c.score >= 75 ? 'ok' : c.score >= 45 ? 'warn' : 'danger')}>{c.score}% alike</span>}
          </label>
        );
      })}
      {low.length > 0 && (
        <Notice kind="warn">
          <b>Some of these may not be the same song:</b>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {[...new Set(low.flatMap((c) => c.notes.filter((n) => n.ok === false).map((n) => n.text)))].map((t) => <li key={t}>{t}</li>)}
          </ul>
        </Notice>
      )}
    </Modal>
  );
}

/** Walks through the songs that lack details, one finder after the other. */
export function FillMissing({ query, onClose, onDone }) {
  const { pid, fail } = useApp();
  const [list, setList] = useState(null);
  const [i, setI] = useState(0);
  const [done, setDone] = useState(0);
  useEffect(() => {
    get(`p/${pid}/tracks`, { q: query || '(missing:artist OR missing:album OR missing:year OR missing:genre OR -has:cover)', limit: 500 }).then((r) => setList(r.tracks)).catch((e) => { fail(e); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const t = list?.[i];
  const finish = () => { if (done) onDone?.(); onClose(); };
  if (t) return <DetailsFinder key={t.id} track={t} pid={pid} autoRun queue={{ at: i + 1, of: list.length }} onSkip={() => setI(i + 1)} onSaved={() => { setDone((d) => d + 1); setI(i + 1); }} onClose={finish} />;
  return (
    <Modal title="Fill in missing details" onClose={finish}>
      {!list && <div aria-busy="true" className="col">{[0, 1, 2].map((n) => <div key={n} className="skeleton" style={{ height: 38 }} />)}</div>}
      {list && !list.length && <Empty title="Nothing is missing">Every song has an artist, album, year, genre and cover.</Empty>}
      {list && list.length > 0 && <Empty title="All done" action={<button className="btn primary" onClick={finish}>Close</button>}>{plural(done, 'song')} updated.</Empty>}
    </Modal>
  );
}

export { CircleAlert };
