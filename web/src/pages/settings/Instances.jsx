import { useState } from 'react';
import QRCode from 'qrcode';
import { KeyRound, ShieldCheck, Plus, Trash2, Monitor, Network, RefreshCw, Copy, Download, Upload, FolderOpen, ExternalLink, Power, Rocket, Puzzle, Check, Terminal, History, Pin, PinOff } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post, put, del, patch, api, download, uploadFile } from '../../lib/api.js';
import { ago, copy, cx, fmtSize, date } from '../../lib/util.js';
import { Field, Toggle, Notice, Segmented, Modal, Spinner, CopyField, JobDetails, useConfirm, Empty } from '../../components/ui.jsx';
import { Section, useSection } from './Settings.jsx';
import { ImageEditor } from '../../components/ImageEditor.jsx';


export function Instances() {
  const { fail, toast, afterJob } = useApp();
  const confirm = useConfirm();
  const { data, reload } = useLoad(() => get('nodes'), []);
  const states = useLoad(() => get('nodes/states'), []);
  const [code, setCode] = useState(null);
  const [join, setJoin] = useState('');
  const [joining, setJoining] = useState(false);
  const make = async () => setCode(await post('nodes/code', {}).catch(fail));
  const doJoin = async () => {
    setJoining(true);
    try {
      const n = await post('nodes/join', { code: join, modes: { catalog: true, stream: true } });
      toast(`Linked with ${n.name}`);
      setJoin('');
      reload();
    } catch (e) {
      fail(e);
    }
    setJoining(false);
  };
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Linked instances</h1>
          <p className="page-sub">Link Master Music Manager on other machines (your server and your PC, say). They share song lists, play each other’s songs, can back each other up, and keep working when one is off.</p>
        </div>
        <button className="btn" onClick={async () => { const r = await post('nodes/sync'); toast('Syncing…'); afterJob(r.job).then(reload); }}><RefreshCw /> Sync now</button>
      </div>
      {data?.self && (
        <Section title={`This one: ${data.self.name}`}>
          <div className="faint" style={{ fontSize: 13 }}>
            On your network: {data.self.lanUrls.map((u) => <span key={u} className="mono" style={{ marginRight: 10 }}>{u}</span>)}<br />
            Public: {data.self.publicUrl ? <span className="mono">{data.self.publicUrl}</span> : 'not set (Settings → General)'}
          </div>
        </Section>
      )}
      <div className="fields two">
        <Section title="Link another one to this" description="1. Make a code here. 2. Paste it on the other machine under “Join”. It works for 30 minutes, once.">
          {!code ? <button className="btn primary" onClick={make}><Network /> Make a code</button> : (
            <>
              <CopyField value={code.code} />
              <span className="faint" style={{ fontSize: 12.5 }}>It contains {code.urls.local ? <span className="mono">{code.urls.local}</span> : 'no LAN address'} and {code.urls.public ? <span className="mono">{code.urls.public}</span> : 'no public address'}. The other side tries the LAN address first.</span>
            </>
          )}
        </Section>
        <Section title="Join another one" description="Paste the code you made on the other machine.">
          <textarea className="textarea mono" rows={3} value={join} onChange={(e) => setJoin(e.target.value)} placeholder="mmm1.…" />
          <div><button className="btn primary" onClick={doJoin} disabled={!join.trim() || joining}>{joining ? <Spinner size={14} /> : <Check />} Link</button></div>
        </Section>
      </div>
      {(data?.nodes || []).map((n) => (
        <div key={n.id} className="panel">
          <div className="row">
            <span className={cx('dot', n.online ? 'ok' : 'off')} />
            <b className="grow">{n.name}</b>
            <span className="faint" style={{ fontSize: 12.5 }}>{n.online ? `online via ${n.lastUrl === n.localUrl ? 'your network' : 'the internet'}` : n.lastError ? `offline: ${n.lastError}` : 'not seen yet'} · {n.tracks} songs · seen {ago(n.lastSeen)}</span>
            <button className="btn icon small ghost danger" aria-label="Unlink" onClick={async () => { if (await confirm({ title: `Unlink ${n.name}?`, body: 'Both sides forget each other. No songs are deleted.', danger: true, confirm: 'Unlink' })) del(`nodes/${n.id}`).then(reload, fail); }}><Trash2 /></button>
          </div>
          <div className="fields two" style={{ marginTop: 12 }}>
            <Field label="Address on your network"><input className="input mono" defaultValue={n.localUrl || ''} onBlur={(e) => e.target.value !== (n.localUrl || '') && patch(`nodes/${n.id}`, { localUrl: e.target.value }).then(reload, fail)} /></Field>
            <Field label="Public address"><input className="input mono" defaultValue={n.publicUrl || ''} onBlur={(e) => e.target.value !== (n.publicUrl || '') && patch(`nodes/${n.id}`, { publicUrl: e.target.value }).then(reload, fail)} /></Field>
          </div>
          <div className="fields two" style={{ marginTop: 8 }}>
            {MODES.map(([k, l, d]) => (
              <Toggle key={k} checked={n.modes[k] !== false && (n.modes[k] || ['catalog', 'stream', 'serve', 'acceptFiles', 'allowRemove'].includes(k))} onChange={(v) => patch(`nodes/${n.id}`, { modes: { [k]: v } }).then(reload, fail)} label={l} description={d} />
            ))}
          </div>
        </div>
      ))}
      {states.data?.length > 0 && (
        <Section title="Instances that use this one as their host" description="Their last known state, kept here even while they’re off.">
          {states.data.map((s) => (
            <div key={s.id} className="row"><b className="grow">{s.name}</b><span className="faint" style={{ fontSize: 12.5 }}>version {s.version} · last report {ago(s.at)} · {s.stats?.reduce((a, x) => a + x.tracks, 0) || 0} songs</span></div>
          ))}
        </Section>
      )}
    </>
  );
}

