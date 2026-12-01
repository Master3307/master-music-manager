import { useState } from 'react';
import { RefreshCw, Trash2, Eraser, Check } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post } from '../../lib/api.js';
import { fmtSize } from '../../lib/util.js';
import { Field, Toggle, Spinner, Loading, useConfirm, Notice } from '../../components/ui.jsx';
import { Section, useSection } from './Settings.jsx';
import Inventory from './Inventory.jsx';

const DAYS = [[0, 'Never'], [7, '7 days'], [30, '30 days'], [90, '3 months'], [180, '6 months'], [365, 'A year']];
const AGES = [[0, 'Everything'], [7, 'Older than a week'], [30, 'Older than 30 days'], [90, 'Older than 3 months']];
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
const TONES = ['var(--accent)', '#6ea8ff', 'var(--ok)', 'var(--warn)', '#c084fc', '#f2617a', '#5eead4', 'var(--text-3)', 'var(--text-2)'];

/** Disk space: what is used where, what can be cleaned out, and how long things are kept. */
export default function Storage() {
  const { fail, toast } = useApp();
  const confirm = useConfirm();
  const { data, loading, reload } = useLoad(() => get('storage'), []);
  const [busy, setBusy] = useState(null);
  const [age, setAge] = useState({});
  const [st, setSt] = useSection('storage');
  const [cv, setCv] = useSection('convert');

  const clean = async (what, extra = {}, { title, body, danger } = {}) => {
    if (title && !(await confirm({ title, body, danger, confirm: 'Delete' }))) return;
    setBusy(what + (extra.profileId || ''));
    try {
      const r = await post('storage/clean', { what, ...extra });
      toast(r.freed ? `Freed ${fmtSize(r.freed)}` : r.removed ? `Removed ${r.removed}` : 'Nothing to remove', { kind: 'ok' });
      reload();
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };
  const tidy = async () => {
    setBusy('tidy');
    try {
      const r = await post('storage/tidy');
      const freed = Object.values(r).reduce((a, x) => a + (x?.freed || 0), 0);
      toast(freed ? `Freed ${fmtSize(freed)}` : 'Already tidy', { kind: 'ok' });
      reload();
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };

  const areas = data?.areas || [];
  const mine = areas.reduce((a, x) => a + x.bytes, 0);
  const disk = data?.disk;
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Storage</h1>
          <p className="page-sub">Where the disk space goes, what can be cleaned out safely, and how long things are kept. Your music files are never touched here.</p>
        </div>
        <button className="btn ghost" onClick={reload} aria-label="Measure again" title="Measure again">{loading ? <Spinner size={14} /> : <RefreshCw />}</button>
      </div>
      {!data && <Loading rows={6} />}
      {data && (
        <>
          <section className="sgroup">
            <h3>This server</h3>
            <div className="sgroup-body">
              <div className="storage-disk">
                {disk ? (
                  <>
                    <div className="row"><b className="grow">{fmtSize(disk.total - disk.free)} used of {fmtSize(disk.total)}</b><span className="faint">{fmtSize(disk.free)} free</span></div>
                    <div className="storage-bar" role="img" aria-label={`${fmtSize(mine)} is Master Music Manager’s own data`}>
                      <i style={{ width: `${pct(mine, disk.total)}%`, background: 'var(--accent)' }} />
                    </div>
                    <small className="faint">{fmtSize(mine)} of it is Master Music Manager’s own data, in <span className="mono">{data.dataDir}</span>.</small>
                    {disk.free / disk.total < 0.1 && <Notice kind="warn">The disk is almost full. Clean out something below, or free up space elsewhere.</Notice>}
                  </>
                ) : <span className="faint">The disk size isn’t available here.</span>}
              </div>
            </div>
          </section>

          <section className="sgroup">
            <h3>What it keeps</h3>
            <div className="sgroup-body">
              <div className="storage-bar tall" role="img" aria-label="Share of each kind of data">
                {areas.filter((a) => a.bytes > 0).map((a, i) => <i key={a.id} title={`${a.label}: ${fmtSize(a.bytes)}`} style={{ width: `${pct(a.bytes, mine)}%`, background: TONES[areas.indexOf(a) % TONES.length] }} />)}
              </div>
              {areas.map((a, i) => (
                <div key={a.id} className="storage-row">
                  <span className="storage-dot" style={{ background: TONES[i % TONES.length] }} aria-hidden="true" />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <b>{a.label}</b>
                    <small className="faint" style={{ display: 'block' }}>{a.note}</small>
                  </div>
                  <span className="tabular" style={{ minWidth: 70, textAlign: 'right' }}>{fmtSize(a.bytes)}</span>
                  {a.clean && (
                    <span className="storage-act">
                      {a.clean.days !== undefined && (
                        <select className="select" value={age[a.id] ?? a.clean.days} onChange={(e) => setAge({ ...age, [a.id]: Number(e.target.value) })} aria-label={`Which ${a.label.toLowerCase()} to delete`}>
                          {AGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      )}
                      <button className="btn small" disabled={!a.bytes || busy === a.id} onClick={() => clean(a.id, { days: a.clean.days === undefined ? 0 : age[a.id] ?? a.clean.days }, a.clean.danger ? { title: `Delete from the trash?`, body: 'These songs are gone for good afterwards.', danger: true } : a.id === 'restore' ? { title: 'Delete restore points?', body: 'Edits older than this can’t be undone any more.' } : undefined)}>
                        {busy === a.id ? <Spinner size={13} /> : <Eraser />} {a.clean.days === undefined ? a.clean.label : 'Delete'}
                      </button>
                    </span>
                  )}
                  {a.link && <a className="btn small ghost" href={a.link}>Open</a>}
                </div>
              ))}
            </div>
          </section>

          {data.libraries.length > 0 && (
            <section className="sgroup">
              <h3>Libraries</h3>
              <div className="sgroup-body">
                {data.libraries.map((l) => (
                  <div key={l.id} className="storage-row" style={{ alignItems: 'flex-start' }}>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <b>{l.name}</b>
                      <small className="faint mono ellipsis" style={{ display: 'block' }}>{l.path}</small>
                      {l.disk && <div className="storage-bar slim" aria-hidden="true"><i style={{ width: `${pct(l.disk.total - l.disk.free, l.disk.total)}%`, background: 'var(--accent)' }} /></div>}
                      {l.disk && <small className="faint">{fmtSize(l.disk.free)} free on this disk</small>}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="tabular">{fmtSize(l.bytes)}</div>
                      <small className="faint">{l.songs.toLocaleString()} songs</small>
                    </div>
                    {l.originals > 0 && (
                      <button className="btn small" disabled={busy === `originals${l.id}`} onClick={() => clean('originals', { profileId: l.id }, { title: 'Delete the originals?', body: `${fmtSize(l.originals)} of files from before they were converted. The converted songs stay; the originals can’t be brought back.`, danger: true })}>
                        {busy === `originals${l.id}` ? <Spinner size={13} /> : <Trash2 />} Originals {fmtSize(l.originals)}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <Inventory />

      <Section title="Tidy up by itself" description="Runs a few times a day. “Never” keeps everything until you delete it here. Restore points always keep the last five per song.">
        <Field label="Delete logs after"><select className="select" value={st.logDays} onChange={(e) => setSt({ logDays: Number(e.target.value) })}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Delete finished exports after"><select className="select" value={st.exportDays} onChange={(e) => setSt({ exportDays: Number(e.target.value) })}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Empty the trash after" hint="Songs taken out of the library can be put back until then."><select className="select" value={st.trashDays} onChange={(e) => setSt({ trashDays: Number(e.target.value) })}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Delete restore points after"><select className="select" value={st.restorePointDays} onChange={(e) => setSt({ restorePointDays: Number(e.target.value) })}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <div><button className="btn" onClick={tidy} disabled={busy === 'tidy'}>{busy === 'tidy' ? <Spinner size={14} /> : <Check />} Tidy up now (with the saved settings)</button></div>
      </Section>

      <Section title="Space used by imports" description="More options for formats and downloads are under Import & formats.">
        <Field label="Keep the original after converting a song">
          <select className="select" value={cv.keepOriginal} onChange={(e) => setCv({ keepOriginal: e.target.value })}>
            <option value="never">No: only the converted song is kept (saves the most space)</option>
            <option value="folder">Yes, in a folder inside the library</option>
            <option value="inbox">Yes, next to the other data of this app</option>
          </select>
        </Field>
        <Toggle checked={cv.keepLossless} onChange={(v) => setCv({ keepLossless: v })} label="Keep lossless files lossless" description="Off: FLAC and WAV become the chosen format, which is much smaller." />
        <Toggle checked={cv.animatedCovers} onChange={(v) => setCv({ animatedCovers: v })} label="Make animated covers from videos" description="Each one is a few hundred KB next to the song." />
      </Section>
    </>
  );
}
