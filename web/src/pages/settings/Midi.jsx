import { useRef, useState } from 'react';
import { Upload, Trash2, Check, CloudDownload } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post, api, del } from '../../lib/api.js';
import { fmtSize, cx, store } from '../../lib/util.js';
import { Notice, JobProgress } from '../../components/ui.jsx';
import { Section } from './Settings.jsx';

/** Soundfonts: the ones that came with the computer and the ones an admin uploaded (everyone can use both). */
export default function MidiSettings() {
  const { isAdmin, fail, toast } = useApp();
  const { data, reload } = useLoad(() => get('midi/soundfonts'), []);
  const [pick, setPick] = useState(() => store.get('soundfont', null));
  const [busy, setBusy] = useState(false);
  const file = useRef(null);
  const [job, setJob] = useState(null);
  const getFont = async (id) => { try { setJob((await post('midi/soundfonts/download', { id })).job); } catch (e) { fail(e); } };
  const chosen = data?.soundfonts.find((s) => s.id === pick)?.id || data?.default;
  const choose = (id) => { setPick(id); store.set('soundfont', id); toast('MIDI files now sound like this on this device', { kind: 'ok' }); };
  const upload = async (f) => {
    if (!f) return;
    setBusy(true);
    try {
      await api(`midi/soundfonts?name=${encodeURIComponent(f.name)}`, { method: 'PUT', body: f, headers: { 'Content-Type': 'application/octet-stream' } });
      reload();
      toast('Soundfont added for everyone', { kind: 'ok' });
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const remove = async (s) => { await del(`midi/soundfonts/${encodeURIComponent(s.file)}`).catch(fail); if (pick === s.id) choose(null); reload(); };
  return (
    <>
      {data && !data.player && <Notice kind="warn">FluidSynth is not installed on the server, so MIDI files can be edited and tagged but not played. Install it (for example <code>pacman -S fluidsynth</code>).</Notice>}
      {data && !data.soundfonts.length && <Notice kind="warn">There is no soundfont yet. {isAdmin ? 'Upload an .sf2 or .sf3 file below.' : 'Ask an admin to upload one.'}</Notice>}
      <Section title="Sound of MIDI files" description="A MIDI file only holds the notes; the soundfont is the set of instruments that plays them. Your choice is kept on this device.">
        <div className="col" style={{ gap: 8 }}>
          {data?.soundfonts.map((s) => (
            <label key={s.id} className={cx('choice', chosen === s.id && 'active')} style={{ alignItems: 'center' }}>
              <input type="radio" name="sf" checked={chosen === s.id} onChange={() => choose(s.id)} />
              <span className="grow"><b>{s.name}</b> <small className="faint">{s.kind === 'included' ? 'included' : 'uploaded'} · {fmtSize(s.size)}</small></span>
              {chosen === s.id && <Check size={16} />}
              {isAdmin && s.kind === 'custom' && <button type="button" className="btn icon small ghost" onClick={(e) => { e.preventDefault(); remove(s); }} aria-label={`Remove ${s.name}`}><Trash2 /></button>}
            </label>
          ))}
        </div>
      </Section>
      {isAdmin && data?.downloadable?.length > 0 && (
        <Section title="Get a free soundfont" description="Downloaded from the internet into this server, and then everybody can pick it.">
          <div className="col" style={{ gap: 8 }}>
            {data.downloadable.map((d) => (
              <div key={d.id} className="panel row" style={{ gap: 12, padding: '10px 14px' }}>
                <span className="grow"><b>{d.name}</b> <small className="faint">{fmtSize(d.size)}</small><br /><small className="muted">{d.note}</small></span>
                {d.installed ? <span className="badge ok"><Check size={12} /> installed</span> : <button className="btn" disabled={Boolean(job)} onClick={() => getFont(d.id)}><CloudDownload /> Download</button>}
              </div>
            ))}
            {job && <JobProgress job={{ id: job }} what="the soundfont" onDone={() => { setJob(null); reload(); }} />}
          </div>
        </Section>
      )}
      {isAdmin && (
        <Section title="Add a soundfont" description="Only admins can add them. Everyone who uses this server can pick them. .sf2 and .sf3 files, up to 600 MB.">
          <input ref={file} type="file" accept=".sf2,.sf3" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          <button className="btn" disabled={busy} onClick={() => file.current.click()}><Upload /> {busy ? 'Uploading…' : 'Upload a soundfont'}</button>
        </Section>
      )}
    </>
  );
}
