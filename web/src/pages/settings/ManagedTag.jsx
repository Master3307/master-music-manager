import { useState } from 'react';
import { Check, Trash2, Tag } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post } from '../../lib/api.js';
import { fmtSize, plural } from '../../lib/util.js';
import { Modal, Spinner, Toggle, Notice, Loading, useConfirm } from '../../components/ui.jsx';
import { Section } from './Settings.jsx';

const bytes = (n) => (n < 1024 ? `${n} bytes` : fmtSize(n));

/**
 * The optional mark that says a song is looked after by Master Music Manager (one MANAGED_BY tag with a link,
 * how it came in and when it was edited). Off by default. Switching it on offers to mark the songs already
 * in the library, with what that would cost; switching it off offers to take the mark off every song.
 */
export function ManagedTag() {
  const { settings, saveSetting, afterJob, fail, toast } = useApp();
  const confirm = useConfirm();
  const on = settings?.library?.managedTag === true;
  const est = useLoad(() => get('managed-tag/estimate'), [on]);
  const [ask, setAsk] = useState(false); // the dialog for switching on
  const [busy, setBusy] = useState(null);
  const e = est.data;

  const finish = async (job, text) => {
    toast(text);
    const j = await afterJob(job);
    toast(j.status === 'done' ? `${plural(j.result?.changed || 0, 'song')} done${j.result?.failed ? `, ${j.result.failed} failed` : ''}` : j.error, { kind: j.status === 'done' ? 'ok' : 'error' });
    est.reload();
  };
  const turnOn = async (existing) => {
    setBusy(existing ? 'all' : 'new');
    try {
      if (existing) {
        const r = await post('managed-tag/apply');
        setAsk(false);
        await saveSetting('library', { managedTag: true });
        await finish(r.job, 'Marking the songs in the library…');
      } else {
        await saveSetting('library', { managedTag: true });
        setAsk(false);
        toast('New and edited songs will be marked', { kind: 'ok' });
      }
    } catch (x) {
      fail(x);
    }
    setBusy(null);
  };
  // Switching off: when songs carry the mark, ask whether to take it off them too.
  const [askOff, setAskOff] = useState(false);
  const turnOff = async (all) => {
    setBusy('off');
    try {
      if (all) await finish((await post('managed-tag/remove')).job, 'Taking the mark off every song…');
      else await saveSetting('library', { managedTag: false });
      setAskOff(false);
      est.reload();
    } catch (x) {
      fail(x);
    }
    setBusy(null);
  };
  const removeAll = async () => {
    if (!(await confirm({ title: 'Remove the mark from every song?', body: `The MANAGED_BY tag is taken out of ${plural(e.tagged, 'song')}. The rest of each file stays as it is. New and edited songs stop being marked too.`, danger: true, confirm: 'Remove it' }))) return;
    setBusy('remove');
    try {
      await finish((await post('managed-tag/remove')).job, 'Taking the mark off every song…');
    } catch (x) {
      fail(x);
    }
    setBusy(null);
  };

  return (
    <>
      <Section title="Mark songs as managed" description="Off unless you want it. One tag in the file, nothing in the audio, and it can be removed again from every song.">
        <Toggle checked={on} onChange={(v) => (v ? setAsk(true) : e?.tagged > 0 ? setAskOff(true) : turnOff(false))} disabled={busy === 'off'} label="Label songs as managed by Master Music Manager" description="Imported and edited songs get a MANAGED_BY tag with a link, how the song came in, and when it was last edited." />
        {on && e && (
          <div className="col" style={{ gap: 8 }}>
            <span className="muted">{plural(e.tagged, 'song')} of {e.songs.toLocaleString()} carry the mark.</span>
            <code className="mono selectable" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{e.sample}</code>
            <div className="row wrap">
              {e.untagged > 0 && <button className="btn" onClick={() => setAsk('rest')}><Tag /> Mark the other {e.untagged.toLocaleString()}</button>}
              {e.tagged > 0 && <button className="btn ghost danger" onClick={removeAll} disabled={busy === 'remove'}>{busy === 'remove' ? <Spinner size={14} /> : <Trash2 />} Remove from every song</button>}
            </div>
          </div>
        )}
      </Section>
      {askOff && (
        <Modal
          title="Stop marking songs?"
          icon={<Tag />}
          onClose={busy ? undefined : () => setAskOff(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setAskOff(false)} disabled={Boolean(busy)}>Keep it on</button>
              <span className="grow" />
              <button className="btn" onClick={() => turnOff(false)} disabled={Boolean(busy)}>Only stop marking new ones</button>
              <button className="btn danger solid" onClick={() => turnOff(true)} disabled={Boolean(busy)}>{busy === 'off' ? <Spinner size={14} /> : <Trash2 />} Also remove it from {e.tagged.toLocaleString()} songs</button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0 }}>{plural(e.tagged, 'song')} carry the MANAGED_BY tag now. You can leave it on them, or take it out of every file (the rest of each file stays as it is).</p>
        </Modal>
      )}
      {ask && (
        <Modal
          title={ask === 'rest' ? 'Mark the other songs' : 'Label songs as managed?'}
          icon={<Tag />}
          onClose={busy ? undefined : () => setAsk(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setAsk(false)} disabled={Boolean(busy)}>Cancel</button>
              <span className="grow" />
              {ask !== 'rest' && <button className="btn" onClick={() => turnOn(false)} disabled={Boolean(busy)}>{busy === 'new' ? <Spinner size={14} /> : null} Only new and edited songs</button>}
              <button className="btn primary" onClick={() => turnOn(true)} disabled={Boolean(busy) || !e}>{busy === 'all' ? <Spinner size={14} /> : <Check />} {e ? `Mark ${ask === 'rest' || e.tagged ? 'the other ' : 'all '}${e.untagged.toLocaleString()} songs` : 'Mark every song'}</button>
            </>
          }
        >
          {!e && <Loading rows={3} />}
          {e && (
            <>
              <p className="muted" style={{ margin: 0 }}>Every song gets one tag, written like this:</p>
              <code className="mono selectable" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{e.sample}</code>
              <div className="group">
                <div className="row" style={{ padding: '10px 14px' }}><b className="grow">Songs without the mark</b><span className="tabular">{e.untagged.toLocaleString()}</span></div>
                <div className="row" style={{ padding: '10px 14px' }}><b className="grow">Extra space it would take</b><span className="tabular">about {bytes(e.bytes)}</span></div>
                <div className="row" style={{ padding: '10px 14px' }}><b className="grow">Free space needed while it works</b><span className="tabular">{fmtSize(e.biggest * 1.1)} (the biggest song)</span></div>
              </div>
              <Notice>
                Each file is rewritten once, one after the other, and keeps its cover and tags. The modified time of every file changes, so a backup or sync tool may copy them all again. No restore copies are made. You can take the mark off every song again at any time.
              </Notice>
              <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>The command bar does it too: <span className="mono">&gt; watermark on</span> and <span className="mono">&gt; watermark off</span> work on the selection, or on everything.</p>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
