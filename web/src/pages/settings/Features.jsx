import { useEffect, useMemo, useState } from 'react';
import { Blocks, Check, Trash2, Undo2, TriangleAlert } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post } from '../../lib/api.js';
import { fmtSize, cx } from '../../lib/util.js';
import { Notice, Spinner, Loading, Modal } from '../../components/ui.jsx';

/** After the change the app builds again and restarts: follow the job, wait until it answers, then load it. */
function ChangeProgress({ jobId, onFailed }) {
  const [job, setJob] = useState(null);
  const [phase, setPhase] = useState('running');
  useEffect(() => {
    let stop = false;
    (async () => {
      while (!stop) {
        try {
          const j = await get(`jobs/${jobId}`, { tail: 20000 });
          if (stop) return;
          setJob(j);
          if (j.status === 'done') return setPhase('restarting');
          if (!['queued', 'running'].includes(j.status)) return setPhase('failed');
        } catch {
          /* restarting: expected */
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
    return () => { stop = true; };
  }, [jobId]);
  useEffect(() => {
    if (phase !== 'restarting') return undefined;
    let stop = false;
    let down = false;
    (async () => {
      for (let i = 0; i < 180 && !stop; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try {
          await fetch('/api/health', { cache: 'no-store' }).then((r) => r.json());
          if (down) return void (window.location.href = window.location.pathname);
        } catch {
          down = true;
        }
      }
    })();
    return () => { stop = true; };
  }, [phase]);
  const pct = Math.round((phase === 'restarting' ? 1 : job?.progress || 0) * 100);
  return (
    <div className="upd-progress" role="status" aria-live="polite">
      <div className="row"><b className="grow">{phase === 'failed' ? 'It did not work' : phase === 'restarting' ? 'Starting again…' : (job?.detail || 'Working')}</b><span className="tabular faint">{pct}%</span></div>
      <div className={cx('bar', phase === 'restarting' && 'indet')}><i style={{ width: `${pct}%` }} /></div>
      {phase === 'failed' && <Notice kind="danger">{job?.error || 'Something went wrong.'} Everything was put back the way it was.</Notice>}
      {phase !== 'failed' && <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>The web app is built again without what you took out, so this takes a minute or two. The page reloads when it is done.</p>}
      <pre className="codeblock" style={{ maxHeight: 160 }}>{job?.log || '…'}</pre>
      {phase === 'failed' && <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onFailed}>Close</button></div>}
    </div>
  );
}

/** Take features out of this install (their code is deleted from the computer) or put them back (fetched again from the repo). */
export default function Features() {
  const { fail } = useApp();
  const { data } = useLoad(() => get('features/manage'), []);
  const [want, setWant] = useState(null); // id -> on
  const [ask, setAsk] = useState(false);
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setWant(Object.fromEntries(data.features.map((f) => [f.id, f.on]))); }, [data]);
  const groups = useMemo(() => [...new Set((data?.features || []).map((f) => f.group))], [data]);
  if (!data || !want) return <Loading rows={6} />;
  const byId = Object.fromEntries(data.features.map((f) => [f.id, f]));
  const toggle = (f) => {
    const next = { ...want, [f.id]: !want[f.id] };
    // what needs a feature goes with it, and what a feature needs comes with it
    if (!next[f.id]) data.features.filter((x) => x.requires.includes(f.id)).forEach((x) => { next[x.id] = false; });
    else f.requires.forEach((r) => { next[r] = true; });
    setWant(next);
  };
  const disable = data.features.filter((f) => f.on && !want[f.id]);
  const enable = data.features.filter((f) => !f.on && want[f.id]);
  const dirty = disable.length + enable.length > 0;
  const preset = (p) => setWant(Object.fromEntries(data.features.map((f) => [f.id, !p.disable.includes(f.id)])));
  const go = async () => {
    setBusy(true);
    try {
      const r = await post('features/apply', { disable: disable.map((f) => f.id), enable: enable.map((f) => f.id) });
      setJob(r.job);
      setAsk(false);
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const freed = disable.reduce((a, f) => a + f.bytes, 0);
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Features</h1>
          <p className="page-sub">Everything is on by default. Switch off what you don’t want to see: its code is deleted from this computer and doesn’t run at all, as if it never existed. You can put any of it back later, and it stays gone through updates.</p>
        </div>
      </div>
      {job ? <ChangeProgress jobId={job} onFailed={() => setJob(null)} /> : (
        <>
          <div className="row wrap" style={{ gap: 8, margin: '4px 0 14px' }}>
            <span className="faint">Quick choices:</span>
            {data.presets.map((p) => <button key={p.id} className="btn small" title={p.description} onClick={() => preset(p)}>{p.name}</button>)}
          </div>
          {groups.map((g) => (
            <section key={g} className="sgroup">
              <h3>{g}</h3>
              <div className="sgroup-body">
                {data.features.filter((f) => f.group === g).map((f) => (
                  <label key={f.id} className={cx('feat-row', !want[f.id] && 'off')}>
                    <input type="checkbox" checked={want[f.id]} onChange={() => toggle(f)} aria-label={f.name} />
                    <span className="grow" style={{ minWidth: 0 }}>
                      <b>{f.name}</b>
                      {!f.on && <span className="badge" style={{ marginLeft: 8 }}>removed</span>}
                      {f.on !== want[f.id] && <span className={cx('badge', want[f.id] ? 'ok' : 'warn')} style={{ marginLeft: 8 }}>{want[f.id] ? 'will be put back' : 'will be removed'}</span>}
                      <small className="faint" style={{ display: 'block' }}>{f.description}{f.requires.length ? ` Needs ${f.requires.map((r) => byId[r]?.name || r).join(', ')}.` : ''}</small>
                    </span>
                    <span className="tabular faint" style={{ minWidth: 70, textAlign: 'right' }}>{f.bytes ? fmtSize(f.bytes) : ''}</span>
                  </label>
                ))}
              </div>
            </section>
          ))}
          {!data.canBuild && <Notice kind="info">This install can’t build the web app (no build tools, like in the container image). Features are still removed from the server and hidden from the page; the unused web code stays in the downloaded bundle.</Notice>}
          <div className="feat-bar">
            <span className="grow">{dirty ? <>{disable.length > 0 && <b>Remove {disable.length}{freed ? ` (frees ${fmtSize(freed)})` : ''}</b>}{disable.length > 0 && enable.length > 0 && ' · '}{enable.length > 0 && <b>Put back {enable.length}</b>}</> : <span className="faint">No changes</span>}</span>
            {dirty && <button className="btn ghost" onClick={() => setWant(Object.fromEntries(data.features.map((f) => [f.id, f.on])))}>Reset</button>}
            <button className="btn primary" disabled={!dirty} onClick={() => setAsk(true)}><Blocks /> Apply…</button>
          </div>
        </>
      )}
      {ask && (
        <Modal
          title="Change the features?"
          icon={<Blocks />}
          onClose={() => setAsk(false)}
          footer={<><button className="btn ghost" onClick={() => setAsk(false)}>Cancel</button><button className={cx('btn', disable.length ? 'danger solid' : 'primary')} disabled={busy} onClick={go}>{busy ? <Spinner size={14} /> : <Check />} Apply</button></>}
        >
          {disable.length > 0 && (
            <Notice kind="warn">
              <b><Trash2 size={14} style={{ verticalAlign: '-2px' }} /> These are deleted from this computer{freed ? ` (${fmtSize(freed)})` : ''}:</b>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{disable.map((f) => <li key={f.id}>{f.name}</li>)}</ul>
              <p style={{ margin: '8px 0 0' }}>Your music, settings and accounts are not touched. Settings that belong to a removed feature are kept in case you put it back.</p>
            </Notice>
          )}
          {enable.length > 0 && <Notice kind="info"><b><Undo2 size={14} style={{ verticalAlign: '-2px' }} /> These are downloaded again from the repo:</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{enable.map((f) => <li key={f.id}>{f.name}</li>)}</ul></Notice>}
          <p className="muted" style={{ margin: 0 }}><TriangleAlert size={14} style={{ verticalAlign: '-2px' }} /> The app builds again and restarts: about one to two minutes, and anything running stops.</p>
        </Modal>
      )}
    </>
  );
}
