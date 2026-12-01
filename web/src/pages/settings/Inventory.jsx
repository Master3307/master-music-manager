import { useState } from 'react';
import { Check, Circle, Download, Trash2, Copy, RefreshCw, Package } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post } from '../../lib/api.js';
import { fmtSize, copy, cx } from '../../lib/util.js';
import { Spinner, Loading, JobProgress, useConfirm } from '../../components/ui.jsx';

const OWN_INSTALL = new Set(['ytdlp', 'spotdl', 'shazamio']); // installed with the app's own buttons (Downloads → Tools)

/** Everything the project needs and depends on: what is installed, where, how big; install what is missing, remove what the app put here. */
export default function Inventory() {
  const { fail, toast } = useApp();
  const confirm = useConfirm();
  const { data, loading, reload } = useLoad(() => get('storage/inventory'), []);
  const [job, setJob] = useState(null); // { id, what }
  const [busy, setBusy] = useState(null);

  const install = async (r) => {
    setBusy(r.id);
    try {
      const res = OWN_INSTALL.has(r.id) ? await post(`downloads/tools/${r.id}/install`) : await post('storage/inventory/install', { id: r.id });
      setJob({ id: res.job, what: r.name });
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };
  const remove = async (r) => {
    if (!(await confirm({ title: `Remove ${r.name}?`, body: r.path ? `This deletes ${r.path}. You can install it again later.` : 'You can install it again later.', danger: true, confirm: 'Remove' }))) return;
    setBusy(r.id);
    try {
      await post('storage/inventory/remove', { id: r.id });
      toast(`${r.name} removed`, { kind: 'ok' });
      reload();
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };
  const groups = [...new Set((data?.rows || []).map((r) => r.group))];
  return (
    <section className="sgroup">
      <h3 className="row" style={{ gap: 8 }}><span className="grow">What it is made of</span><button className="btn icon small ghost" onClick={reload} aria-label="Check again" title="Check again">{loading ? <Spinner size={14} /> : <RefreshCw />}</button></h3>
      <div className="sgroup-body">
        {!data && <Loading rows={5} />}
        {data && (
          <>
            <p className="faint" style={{ margin: 0, fontSize: 13 }}>
              <Package size={13} style={{ verticalAlign: '-2px' }} /> {data.host}. The app itself (code and Node modules) takes {fmtSize(data.totals.app)}, its data {fmtSize(data.totals.data)}. Programs that came with the system are never removed from here.
              {!data.canInstallPackages && ' This server can’t install system packages itself, so missing ones show the command to run.'}
            </p>
            {job && <JobProgress job={{ id: job.id }} what={job.what} onDone={() => { setJob(null); reload(); }} />}
            {groups.map((g) => (
              <div key={g} className="inv-group">
                <div className="inv-head">{g}</div>
                {data.rows.filter((r) => r.group === g).map((r) => (
                  <div key={r.id} className={cx('inv-row', !r.installed && 'missing')}>
                    <span className={cx('inv-dot', r.installed ? 'ok' : r.required ? 'bad' : '')} aria-label={r.installed ? 'Installed' : 'Not installed'}>{r.installed ? <Check size={12} /> : <Circle size={10} />}</span>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <b>{r.name}</b>{r.version && <span className="faint mono" style={{ marginLeft: 8, fontSize: 12 }}>{r.version}</span>}{r.required && <span className="badge" style={{ marginLeft: 8 }}>needed</span>}
                      <small className="faint" style={{ display: 'block' }}>{r.for}{r.path ? <> · <span className="mono">{r.path}</span></> : ''}</small>
                      {!r.installed && r.how && !r.canInstall && <small className="inv-cmd"><code>{r.how}</code> <button className="btn icon small ghost" onClick={() => copy(r.how).then(() => toast('Command copied'))} aria-label="Copy the command"><Copy /></button></small>}
                      {r.removeNote && <small className="faint" style={{ display: 'block' }}>{r.removeNote}</small>}
                    </div>
                    {r.bytes != null && <span className="tabular faint" style={{ minWidth: 64, textAlign: 'right' }}>{fmtSize(r.bytes)}</span>}
                    {!r.installed && (r.canInstall || OWN_INSTALL.has(r.id)) && <button className="btn small" disabled={busy === r.id || Boolean(job)} onClick={() => install(r)}>{busy === r.id ? <Spinner size={13} /> : <Download />} Install</button>}
                    {r.canRemove && <button className="btn small ghost danger" disabled={busy === r.id} onClick={() => remove(r)}><Trash2 /> Remove</button>}
                  </div>
                ))}
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
