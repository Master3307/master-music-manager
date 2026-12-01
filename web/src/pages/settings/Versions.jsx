import { useEffect, useState } from 'react';
import { Check, Download, History, Pin, PinOff, Undo2, ChevronRight } from 'lucide-react';
import { get, post } from '../../lib/api.js';
import { useApp } from '../../lib/app.jsx';
import { cx, date } from '../../lib/util.js';
import { Modal, Notice, Toggle, Spinner } from '../../components/ui.jsx';
import { Changelog } from '../../components/Changelog.jsx';

export const STEPS = ['Checking', 'Backing up your data', 'Downloading', 'Installing what it needs', 'Building the app', 'Restarting'];

/** The steps of an update or install: a bar and the list of steps, with the one in progress marked. Reloads the page once the new version is up. */
export function UpdateProgress({ jobId, target, onClose }) {
  const [job, setJob] = useState(null);
  const [phase, setPhase] = useState('running'); // running | restarting | failed
  const [log, setLog] = useState(false);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      while (!stop) {
        try {
          const j = await get(`jobs/${jobId}`, { tail: 20000 });
          if (stop) return;
          setJob(j);
          if (j.status === 'done') return setPhase('restarting');
          if (!['queued', 'running'].includes(j.status)) return setPhase('failed');
        } catch {
          // The app is restarting under us: that is the plan.
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    };
    tick();
    return () => { stop = true; };
  }, [jobId]);
  // After the install the app restarts: wait until it answers again with the new version, then load it.
  useEffect(() => {
    if (phase !== 'restarting') return undefined;
    let stop = false;
    let down = false;
    const poll = async () => {
      for (let i = 0; i < 180 && !stop; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try {
          const h = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.json());
          if (down || h.version === target) return void (window.location.href = window.location.pathname);
        } catch {
          down = true;
        }
      }
    };
    poll();
    return () => { stop = true; };
  }, [phase, target]);
  const n = Number(job?.detail?.match(/Step (\d+)/)?.[1] || (phase === 'restarting' ? 6 : 1));
  const pct = Math.round((phase === 'restarting' ? 1 : job?.progress || 0) * 100);
  return (
    <div className="upd-progress" role="status" aria-live="polite">
      <div className="row" style={{ gap: 10 }}>
        <b className="grow">{phase === 'failed' ? 'It did not work' : phase === 'restarting' ? `Starting ${target}…` : `Installing ${target}`}</b>
        <span className="tabular faint">{pct}%</span>
      </div>
      <div className={cx('bar', phase === 'restarting' && 'indet')} style={{ marginTop: 6 }}><i style={{ width: `${pct}%` }} /></div>
      <ol className="upd-steps">
        {STEPS.map((s, i) => {
          const state = phase === 'failed' && i + 1 === n ? 'bad' : i + 1 < n || (phase === 'restarting' && i + 1 < 6) ? 'done' : i + 1 === n ? 'now' : '';
          return (
            <li key={s} className={state}>
              <span className="dot">{state === 'done' ? <Check size={12} /> : state === 'now' ? <Spinner size={12} /> : state === 'bad' ? '!' : i + 1}</span>
              {s}
            </li>
          );
        })}
      </ol>
      {phase === 'failed' && <Notice kind="danger">{job?.error || 'Something went wrong.'} Your data is safe: a copy was saved before anything changed, and a git copy goes back to the version it was on.</Notice>}
      <button className="btn small ghost" onClick={() => setLog(!log)}>{log ? 'Hide the details' : 'Show the details'}</button>
      {log && <pre className="codeblock" style={{ maxHeight: 220 }}>{job?.log || '…'}</pre>}
      {phase === 'failed' && <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Close</button></div>}
      {phase === 'restarting' && <p className="faint" style={{ fontSize: 12.5, margin: 0 }}>The page reloads by itself when the new version is up.</p>}
    </div>
  );
}

/** Ask, with the right amount of warning, before installing a version. */
export function ConfirmInstall({ release, info, onClose, onStart }) {
  const { fail } = useApp();
  const down = release.relation === 'older';
  const [pin, setPin] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await post('update', { version: release.version, downgrade: down, pin, unpin: Boolean(info.pinned) });
      onStart(r.job, release.version);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={down ? `Go back to ${release.version}?` : `Install ${release.version}?`}
      icon={down ? <Undo2 /> : <Download />}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className={cx('btn', down ? 'danger solid' : 'primary')} disabled={busy || (down && !sure)} onClick={go}>{busy ? <Spinner size={14} /> : down ? <Undo2 /> : <Download />} {down ? `Go back to ${release.version}` : `Install ${release.version}`}</button>
        </>
      }
    >
      {down && (
        <Notice kind="warn">
          <b>Going back is riskier than updating.</b>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            <li>A newer version may have changed your database or settings in ways an older one can’t read.</li>
            <li>A copy of your data is saved first (in the <code>backups</code> folder of your data), so you can restore it, but things can still break.</li>
            <li>Features you use now may be missing, and the app restarts for a minute.</li>
          </ul>
          <label className="row" style={{ gap: 8, marginTop: 10 }}><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I understand and want to go back anyway</label>
        </Notice>
      )}
      {!down && <p style={{ margin: 0 }}>Takes a minute or two: your data is saved first, then it downloads, installs and restarts.</p>}
      <Toggle checked={pin} onChange={setPin} label={`Stay on ${release.version}`} description="No update notices, until you lift this here. Good for a setup that should not change." />
      {info.pinned && <small className="faint">This copy is held at {info.pinned} now; installing another version lifts that{pin ? ' and holds the new one' : ''}.</small>}
      <details className="details"><summary>What changed in {release.version}</summary><Changelog text={release.notes} skipTitle /></details>
    </Modal>
  );
}

/** Every version, with what changed in it; install or go back to any of them. */
export function VersionsDialog({ onClose, onStart }) {
  const { fail, toast } = useApp();
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [ask, setAsk] = useState(null);
  const load = (force) => get('versions', force ? { force: 1 } : undefined).then(setData).catch((e) => { fail(e); onClose(); });
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const pin = async (v) => { const r = await post('update/pin', { version: v }).catch(fail); if (r) { setData({ ...data, pinned: r.pinned }); toast(v ? `Held at ${v}: no update notices` : 'Following new versions again', { kind: 'ok' }); } };
  return (
    <>
      <Modal title="Versions" icon={<History />} size="wide" onClose={onClose}>
        {!data ? <div className="row" style={{ gap: 8 }}><Spinner size={16} /> Getting the list…</div> : (
          <>
            <div className="row wrap" style={{ gap: 10 }}>
              <span className="grow"><b>Installed: {data.current}</b>{data.pinned ? <span className="badge warn" style={{ marginLeft: 8 }}><Pin size={11} /> held at {data.pinned}</span> : null}</span>
              {data.pinned ? <button className="btn small" onClick={() => pin(null)}><PinOff /> Follow new versions again</button> : <button className="btn small" onClick={() => pin(data.current)}><Pin /> Stay on {data.current}</button>}
            </div>
            {!data.canInstall && <Notice kind="info">{data.why}</Notice>}
            {!data.releases.length && <Notice kind="warn">No list could be loaded (offline, or update checks are off in Privacy).</Notice>}
            <div className="col" style={{ gap: 6 }}>
              {data.releases.map((r) => (
                <div key={r.version} className={cx('panel', r.relation === 'current' && 'active')} style={{ padding: '8px 12px' }}>
                  <div className="row" style={{ gap: 10 }}>
                    <button className="btn icon small ghost" onClick={() => setOpen(open === r.version ? null : r.version)} aria-label={open === r.version ? 'Hide what changed' : 'Show what changed'} aria-expanded={open === r.version}><ChevronRight style={{ transform: open === r.version ? 'rotate(90deg)' : 'none' }} /></button>
                    <b>{r.version}</b>
                    {r.relation === 'current' && <span className="badge ok">installed</span>}
                    {r.relation === 'newer' && <span className="badge accent">newer</span>}
                    {data.pinned === r.version && <span className="badge warn"><Pin size={11} /> held</span>}
                    {r.prerelease && <span className="badge">pre-release</span>}
                    <span className="faint grow">{date(r.date)}</span>
                    {r.relation !== 'current' && <button className={cx('btn small', r.relation === 'older' && 'ghost')} disabled={!data.canInstall} onClick={() => setAsk(r)}>{r.relation === 'older' ? <><Undo2 /> Go back…</> : <><Download /> Install…</>}</button>}
                  </div>
                  {open === r.version && <div style={{ padding: '4px 8px 8px 40px' }}><Changelog text={r.notes} skipTitle /><a className="faint" href={r.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12.5 }}>Open on GitHub</a></div>}
                </div>
              ))}
            </div>
            {data.history?.length > 0 && <details className="details"><summary>Earlier changes of version here</summary><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{data.history.map((h) => <li key={h.at}>{date(h.at)}: {h.from} → {h.to}</li>)}</ul></details>}
          </>
        )}
      </Modal>
      {ask && <ConfirmInstall release={ask} info={data} onClose={() => setAsk(null)} onStart={(job, v) => { setAsk(null); onStart(job, v); onClose(); }} />}
    </>
  );
}
