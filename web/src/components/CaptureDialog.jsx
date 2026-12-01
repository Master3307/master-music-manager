import { useEffect, useRef, useState } from 'react';
import { Disc3, Play, Pause, Scissors, Clock, Download, Mic } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { get, post } from '../lib/api.js';
import { cx, fmtTime, ago } from '../lib/util.js';
import { Modal, Notice, Field, Range, Spinner } from './ui.jsx';

const split = (raw) => {
  const m = String(raw || '').match(/^(.*?)\s[-–—]\s(.*)$/);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: String(raw || '').trim() };
};
const PAD = 30_000; // how much around a song can be taken in when cropping

/** Peaks (0..1) of an audio file, for drawing. */
async function peaksOf(buf, n = 700) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const ch = audio.getChannelData(0);
    const per = Math.max(1, Math.floor(ch.length / n));
    const out = [];
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let j = i * per; j < Math.min(ch.length, (i + 1) * per); j += 4) m = Math.max(m, Math.abs(ch[j]));
      out.push(m);
    }
    return { peaks: out, duration: audio.duration };
  } finally {
    ctx.close();
  }
}

/** Listen to a part of what the station played, move its start and end, and keep it. */
function Clip({ station, from, to, lo, hi, announced, onDone }) {
  const { fail, toast, afterJob, pid } = useApp();
  const [clip, setClip] = useState(null); // { url, peaks, duration }
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);
  const [tags, setTags] = useState(() => split(announced));
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(false);
  const audio = useRef(null);
  const cv = useRef(null);
  const span = hi - lo;

  useEffect(() => {
    let dead = false;
    let url;
    (async () => {
      try {
        const r = await fetch(`/api/radios/clip?${new URLSearchParams({ url: station.url, from: lo, to: hi })}`, { credentials: 'same-origin' });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not get the audio');
        const buf = await r.arrayBuffer();
        const { peaks, duration } = await peaksOf(buf);
        url = URL.createObjectURL(new Blob([buf], { type: r.headers.get('content-type') || 'audio/mpeg' }));
        if (dead) return;
        setClip({ url, peaks, duration });
        setA(Math.max(0, ((from - lo) / span) * duration));
        setB(Math.min(duration, ((to - lo) / span) * duration));
      } catch (e) {
        if (!dead) fail(e);
      }
    })();
    return () => {
      dead = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station.url, lo, hi]);

  useEffect(() => {
    const c = cv.current;
    if (!c || !clip) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr;
    c.height = c.clientHeight * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const w = c.clientWidth;
    const h = c.clientHeight;
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--accent').trim() || '#8b5cf6';
    clip.peaks.forEach((p, i) => {
      const x = (i / clip.peaks.length) * w;
      const t = (i / clip.peaks.length) * clip.duration;
      g.fillStyle = t >= a && t <= b ? accent : 'rgba(128,128,128,.35)';
      const ph = Math.max(1, p * h * 0.95);
      g.fillRect(x, (h - ph) / 2, Math.max(1, w / clip.peaks.length - 0.5), ph);
    });
  }, [clip, a, b]);

  const play = () => {
    const el = audio.current;
    if (!el) return;
    if (on) return el.pause();
    el.currentTime = a;
    el.play();
  };
  const ms = (s) => Math.round(lo + (s / clip.duration) * span);
  const keep = async () => {
    setBusy(true);
    try {
      const r = await post(`p/${pid}/radios/capture`, { url: station.url, station: station.name, from: ms(a), to: ms(b), title: tags.title, artist: tags.artist });
      toast('Captured: it will be in the Inbox in a moment, to check before it is imported.', { kind: 'ok' });
      afterJob(r.job).catch(() => {});
      onDone();
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  if (!clip) return <div className="row" style={{ gap: 8, padding: 16 }}><Spinner size={16} /> Getting the audio…</div>;
  const nudge = (set, v, d) => set(Math.min(clip.duration, Math.max(0, v + d)));
  return (
    <div className="col" style={{ gap: 10 }}>
      <canvas ref={cv} style={{ width: '100%', height: 90, borderRadius: 10, background: 'var(--surface-2)' }} aria-label="Waveform of the clip; the coloured part is what will be kept" />
      <audio ref={audio} src={clip.url} onPlay={() => setOn(true)} onPause={() => setOn(false)} onTimeUpdate={(e) => e.currentTarget.currentTime >= b && e.currentTarget.pause()} />
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn small" onClick={play}>{on ? <Pause /> : <Play />} {on ? 'Stop' : 'Listen to the part'}</button>
        <span className="faint tabular">Keeps {fmtTime(Math.max(0, b - a))}</span>
      </div>
      <div className="col" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 8 }}><span style={{ width: 48 }}>Start</span><Range value={a} max={clip.duration} onChange={(v) => setA(Math.min(v, b - 1))} label="Start of the part" /><button className="btn icon small ghost" onClick={() => nudge(setA, a, -1)} aria-label="Start one second earlier">−1s</button><button className="btn icon small ghost" onClick={() => nudge(setA, a, 1)} aria-label="Start one second later">+1s</button></div>
        <div className="row" style={{ gap: 8 }}><span style={{ width: 48 }}>End</span><Range value={b} max={clip.duration} onChange={(v) => setB(Math.max(v, a + 1))} label="End of the part" /><button className="btn icon small ghost" onClick={() => nudge(setB, b, -1)} aria-label="End one second earlier">−1s</button><button className="btn icon small ghost" onClick={() => nudge(setB, b, 1)} aria-label="End one second later">+1s</button></div>
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <Field label="Artist (the station’s guess)"><input className="input" value={tags.artist} onChange={(e) => setTags({ ...tags, artist: e.target.value })} /></Field>
        <Field label="Title (the station’s guess)"><input className="input" value={tags.title} onChange={(e) => setTags({ ...tags, title: e.target.value })} /></Field>
      </div>
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={onDone}>Back</button>
        <button className="btn primary" onClick={keep} disabled={busy || b - a < 2}><Download /> Capture to the Inbox</button>
      </div>
    </div>
  );
}

/** Keep a song from the radio: what the station announced, the audio it played, and a way to crop it. */
export function CaptureDialog({ station, onClose }) {
  const { fail, toast, afterJob, pid } = useApp();
  const { data, reload } = useLoad(() => get('radios/log', { url: station.url }), [station.url]);
  const [clip, setClip] = useState(null);
  useEffect(() => {
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const songs = data?.songs || [];
  const now = songs[0] && !songs[0].until ? songs[0] : null;
  const earlier = songs.filter((s) => s.until);

  const open = (s) => {
    const end = s.until || data.now;
    setClip({ from: s.at, to: end, lo: Math.max(data.oldest ?? s.at, s.at - PAD), hi: Math.min(data.now, end + PAD), announced: s.raw });
  };
  const whenEnds = async (s) => {
    try {
      const r = await post(`p/${pid}/radios/capture`, { url: station.url, station: station.name, raw: s.raw, from: s.at });
      toast('Waiting for the song to end, then it goes to the Inbox.', { kind: 'ok' });
      afterJob(r.job).catch(() => {});
      onClose();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Modal title={`Capture from ${station.name || 'the radio'}`} icon={<Disc3 />} size="wide" onClose={onClose}>
      <Notice kind="info">The station’s title can be wrong, and so can where a song starts. Everything captured goes to the Inbox, where its audio is listened to and compared with the title before you import it. The server keeps about the last hour of a station while somebody listens.</Notice>
      {data && !data.shiftable && <Notice kind="warn">This station’s format can’t be cut. MP3 and AAC stations can.</Notice>}
      {clip ? <Clip station={station} {...clip} onDone={() => setClip(null)} /> : (
        <div className="col" style={{ gap: 14 }}>
          {now && (
            <div className="panel row" style={{ gap: 10, padding: '10px 14px' }}>
              <span className="live-tag"><i /> NOW</span>
              <b className="grow ellipsis">{now.raw}</b>
              <button className="btn small" onClick={() => open(now)} disabled={!data.shiftable}><Scissors /> So far…</button>
              <button className="btn small primary" onClick={() => whenEnds(now)} disabled={!data.shiftable}><Clock /> When it ends</button>
            </div>
          )}
          <div className="col" style={{ gap: 6 }}>
            <b>Earlier</b>
            {!earlier.length && <span className="faint">Nothing yet: songs appear here as the station announces them.</span>}
            {earlier.map((s) => (
              <div key={s.id} className={cx('panel row', !s.inBuffer && !s.partly && 'faint')} style={{ gap: 10, padding: '8px 14px' }}>
                <span className="faint tabular" style={{ width: 64 }}>{ago(s.at)}</span>
                <span className="grow ellipsis" title={s.raw}>{s.raw}</span>
                <span className="faint tabular">{fmtTime((s.until - s.at) / 1000)}</span>
                <button className="btn small" onClick={() => open(s)} disabled={!s.inBuffer && !s.partly} title={s.inBuffer || s.partly ? 'Listen, crop and capture' : 'No longer kept on the server'}><Scissors /> {s.partly ? 'Part of it…' : 'Capture…'}</button>
              </div>
            ))}
          </div>
          <div className="panel row" style={{ gap: 10, padding: '10px 14px' }}>
            <Mic />
            <span className="grow"><b>Record by hand</b> <small className="faint">for when the titles are missing or wrong: pick any part of the last hour</small></span>
            <button className="btn small" disabled={!data?.shiftable} onClick={() => setClip({ from: Math.max(data.oldest, data.now - 90_000), to: data.now, lo: Math.max(data.oldest, data.now - 20 * 60_000), hi: data.now, announced: '' })}><Scissors /> Choose…</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
