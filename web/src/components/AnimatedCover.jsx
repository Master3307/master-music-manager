import { useEffect, useRef, useState } from 'react';
import { FileVideo, Link2, Film, Trash2, ChevronLeft, Check, Play, Pause } from 'lucide-react';
import { useApp } from '../lib/app.jsx';
import { del, post, put, uploadFile, api } from '../lib/api.js';
import { fmtTime, isEnter } from '../lib/util.js';
import { Modal, Spinner, Notice, Field } from './ui.jsx';

const isPicture = (name = '') => /\.(gif|webp|apng)$/i.test(name);

/**
 * Make, change or remove an animated cover. Pick where the picture comes from (a video or GIF on this
 * device, a link, or the song's own video) and which few seconds loop. It is saved on the song
 * (`track` + `pid`) or on a song waiting in Check & import (`item`).
 */
export function AnimatedCoverEditor({ pid, track, item, onClose, onChanged }) {
  const { fail, toast } = useApp();
  const [step, setStep] = useState('source');
  const [src, setSrc] = useState(null); // { url, file?, uploadId?, picture? }
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(null);
  const input = useRef(null);
  const hasOwn = Boolean(item && (item.info.video || item.meta.canvas?.custom));
  const has = item ? Boolean(item.info.video || item.meta.canvas?.custom) && !item.meta.canvas?.off : Boolean(track?.canvas);
  const target = item ? `inbox/${item.id}/canvas` : `p/${pid}/tracks/${track.id}/canvas`;

  useEffect(() => () => src?.file && URL.revokeObjectURL(src.url), [src]);
  const chooseFile = (file) => file && (setSrc({ url: URL.createObjectURL(file), file, picture: isPicture(file.name) }), setStep('trim'));
  const fetchLink = async () => {
    setBusy('Fetching the video…');
    try {
      const r = await post('media/fetch-clip', { url: link.trim() });
      setSrc({ url: `/api/uploads/${r.uploadId}/file`, uploadId: r.uploadId, picture: isPicture(r.name) });
      setStep('trim');
    } catch (e) {
      fail(e);
    }
    setBusy(null);
  };
  const save = async ({ start, length }) => {
    setBusy(src?.file ? 'Uploading…' : 'Making the loop…');
    try {
      let uploadId = src?.uploadId;
      if (src?.file) uploadId = await uploadFile(src.file);
      // A song's own video needs no upload: only the part to use.
      await put(target, { uploadId, start: src?.picture ? undefined : start, length });
      toast(item ? 'The animated cover is set. It is made when you import.' : 'Animated cover saved', { kind: 'ok' });
      onChanged?.();
      onClose();
    } catch (e) {
      fail(e);
      setBusy(null);
    }
  };
  const remove = async () => {
    setBusy('Removing…');
    try {
      if (item) await put(target, { off: true });
      else await del(target);
      onChanged?.();
      onClose();
    } catch (e) {
      fail(e);
      setBusy(null);
    }
  };

  if (step === 'trim') {
    return <Trim title={track?.title || item?.meta.tags.title || 'Animated cover'} src={src} initial={item?.meta.canvas} busy={busy} onBack={() => setStep('source')} onClose={onClose} onSave={save} />;
  }
  return (
    <Modal title="Animated cover" subtitle={track?.title || item?.meta.tags.title || item?.name} icon={<Film />} onClose={busy ? undefined : onClose}>
      <p className="muted" style={{ margin: 0 }}>A few seconds of video that loop on the cover in the player and on share pages. It is stored next to the song; the song file itself is not changed.</p>
      <div className="group">
        {hasOwn && !item.meta.canvas?.custom && <button className="choice" onClick={() => { setSrc({ url: `/api/inbox/${item.id}/video` }); setStep('trim'); }}><Film /><span><b>Choose the part of its own video</b><small>This song came with a video.</small></span></button>}
        <button className="choice" onClick={() => input.current.click()}><FileVideo /><span><b>A video or GIF from this device</b><small>MP4, WebM, MKV, MOV, GIF …</small></span></button>
        <div className="choice" style={{ cursor: 'default' }}>
          <Link2 />
          <span className="grow" style={{ minWidth: 0 }}>
            <b>From a link</b>
            <small>YouTube, Vimeo, TikTok and many more, a video file, or a web page with a video on it.</small>
            <span className="row" style={{ marginTop: 8 }}>
              <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" onKeyDown={(e) => isEnter(e) && link.trim() && !busy && fetchLink()} aria-label="Link to a video" />
              <button className="btn primary" onClick={fetchLink} disabled={!link.trim() || Boolean(busy)}>{busy ? <Spinner size={14} /> : 'Fetch'}</button>
            </span>
          </span>
        </div>
        {has && <button className="choice" onClick={remove} disabled={Boolean(busy)}><Trash2 style={{ color: 'var(--danger)' }} /><span><b>Remove the animated cover</b><small>The normal cover stays.</small></span></button>}
      </div>
      {busy && <Notice icon={Spinner}>{busy}</Notice>}
      <input ref={input} type="file" accept="video/*,image/gif,image/webp" hidden onChange={(e) => { chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
    </Modal>
  );
}

/** Pick the few seconds that loop, with a square preview of exactly what the cover will show. */
function Trim({ title, src, initial, busy, onBack, onClose, onSave }) {
  const vid = useRef(null);
  const [dur, setDur] = useState(0);
  const [len, setLen] = useState(initial?.length || 8);
  const [start, setStart] = useState(initial?.start ?? null);
  const [playing, setPlaying] = useState(true);
  const maxLen = Math.max(2, Math.min(12, dur || 12));
  const effLen = Math.min(len, maxLen);
  const from = start ?? Math.max(0, Math.min((dur || 0) * 0.3, (dur || 0) - effLen - 1));
  const tick = () => {
    const v = vid.current;
    if (v && (v.currentTime >= from + effLen || v.currentTime < from - 0.4)) v.currentTime = from;
  };
  useEffect(() => {
    const v = vid.current;
    if (v && dur) {
      v.currentTime = from;
      v.play().catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, effLen, dur]);
  return (
    <Modal
      title="Choose the loop"
      subtitle={title}
      icon={<Film />}
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onBack} disabled={Boolean(busy)}><ChevronLeft /> Back</button>
          <span className="grow" />
          <button className="btn primary" onClick={() => onSave({ start: from, length: effLen })} disabled={Boolean(busy) || (!src.picture && !dur)}>{busy ? <Spinner size={14} /> : <Check />} {busy || 'Use this clip'}</button>
        </>
      }
    >
      <div className="canvas-trim">
        <div className="canvas-preview" onClick={() => { const v = vid.current; if (!v) return; v.paused ? v.play() : v.pause(); }}>
          {src.picture ? (
            <img src={src.url} alt="" />
          ) : (
            <video ref={vid} src={src.url} muted loop={false} playsInline autoPlay onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} onTimeUpdate={tick} onEnded={() => { vid.current.currentTime = from; vid.current.play(); }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => {}} />
          )}
          {!src.picture && <span className="canvas-state">{playing ? <Pause /> : <Play />}</span>}
        </div>
        <div className="col grow" style={{ gap: 14, minWidth: 0 }}>
          {src.picture ? (
            <Notice>This is a moving picture, so it plays as it is (cropped to a square).</Notice>
          ) : !dur ? (
            <div className="row"><Spinner size={14} /> <span className="faint">Loading the video…</span></div>
          ) : (
            <>
              <Field label={`Starts at ${fmtTime(from)}`}>
                <input className="range" type="range" min={0} max={Math.max(0, dur - effLen)} step={0.1} value={from} style={{ '--p': `${(from / Math.max(0.1, dur - effLen)) * 100}%` }} onChange={(e) => setStart(Number(e.target.value))} aria-label="Where the loop starts" />
              </Field>
              <Field label={`Loops for ${effLen} seconds`} hint="The end fades into the start, so it doesn’t jump.">
                <input className="range" type="range" min={2} max={maxLen} step={1} value={effLen} style={{ '--p': `${((effLen - 2) / Math.max(1, maxLen - 2)) * 100}%` }} onChange={(e) => setLen(Number(e.target.value))} aria-label="How long the loop is" />
              </Field>
              <small className="faint">The video is {fmtTime(dur)} long. The square shows what the cover will look like: the middle of the picture.</small>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
