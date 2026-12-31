import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Minimize2, Maximize, Settings2, ListMusic, Mic2, AudioLines, X } from 'lucide-react';
import { usePlayer, usePlayerClock } from '../lib/player.jsx';
import { usePlayerUi, setPlayerUi, DEFAULT as PLAYER_DEFAULT } from '../lib/playerUi.js';
import { coverUrl, cx } from '../lib/util.js';
import { CanvasCover, Segmented, Toggle } from './ui.jsx';
import { Transport, UpNext, Visualizer, useLyrics, centre } from './Deck.jsx';
import { ControlRow } from './PlayerControls.jsx';
import { useSmall } from '../lib/useMedia.js';
import { useBackToClose, swipeDownToClose } from '../lib/useBack.js';

const SIZES = { s: 'clamp(18px, 2.2vw, 28px)', m: 'clamp(22px, 3vw, 40px)', l: 'clamp(28px, 4vw, 54px)', xl: 'clamp(34px, 5.2vw, 72px)' };

/** The lyrics: they scroll (synced or not), follow the song, and the scroll bar is only there while you use it. */
function FpLyrics({ lyr, p, f, scrollRef, near }) {
  const lines = lyr?.lines || [];
  const synced = Boolean(lyr?.synced);
  const { time, duration } = usePlayerClock();
  const ms = time * 1000 + (lyr?.offset || 0);
  const nowIdx = synced ? lines.findLastIndex((l) => (l.start ?? 0) <= ms) : -1;
  const manualUntil = useRef(0); // after the person scrolls by hand, the lyrics stop following for a while
  const [scrolling, setScrolling] = useState(false);
  const idle = useRef(null);
  const programmatic = useRef(false);
  const mark = () => { manualUntil.current = Date.now() + 8000; setScrolling(true); clearTimeout(idle.current); idle.current = setTimeout(() => setScrolling(false), 1200); };
  // Synced lyrics: the line being sung stays in the middle.
  useEffect(() => {
    if (!synced || Date.now() < manualUntil.current) return;
    const el = scrollRef.current?.querySelector('p.now');
    if (el) { programmatic.current = true; centre(el); setTimeout(() => { programmatic.current = false; }, 900); }
  }, [nowIdx, synced]);
  // Lyrics without times: scroll by how far the song has come (a reading speed), unless the person is reading on their own.
  useEffect(() => {
    const el = scrollRef.current;
    if (synced || !f.autoScroll || !el || Date.now() < manualUntil.current) return;
    const d = duration || p.current?.duration || 0;
    if (!d) return;
    const target = (time / d) * Math.max(0, el.scrollHeight - el.clientHeight);
    programmatic.current = true;
    el.scrollTo({ top: target, behavior: 'smooth' });
    setTimeout(() => { programmatic.current = false; }, 400);
  }, [Math.floor(time / 2), synced]);
  return (
    <div ref={scrollRef} className={cx('fp-scroll', (near || scrolling) && 'show')} onWheel={mark} onTouchMove={mark} onPointerDown={mark} tabIndex={0} aria-label="Lyrics">
      <div className={cx('fp-lyrics', synced ? 'synced' : 'plain')} style={{ '--fp-lyr': SIZES[f.lyricsSize], textAlign: f.lyricsAlign }}>
        {lines.map((l, i) => (
          <p key={i} className={cx(synced && (i === nowIdx ? 'now' : i < nowIdx ? 'past' : ''))} onClick={() => synced && l.start != null && p.seek(l.start / 1000)}>
            {l.words?.length && i === nowIdx ? l.words.map((w, j) => <span key={j} className={cx('w', w.start <= ms && 'sung')}>{w.text}</span>) : l.text || '♪'}
          </p>
        ))}
      </div>
    </div>
  );
}

/** What comes next, for the last 20 seconds of a song. */
function NextUp() {
  const p = usePlayer();
  const { time, duration } = usePlayerClock();
  const left = (duration || p.current?.duration || 0) - time;
  const next = p.queue[p.index + 1];
  if (!next || left <= 0 || left >= 20) return null;
  return <div className="fp-next"><small>Next</small><b className="ellipsis">{next.title}</b><span className="ellipsis">{next.artist}</span></div>;
}

/** Everything about the full-screen player that can be changed. */
function Options({ f, set, onClose }) {
  const seg = (key, options) => <Segmented value={f[key]} onChange={(v) => set({ [key]: v })} options={options.map(([value, label]) => ({ value, label }))} />;
  const row = (label, node) => <div className="fp-opt"><span>{label}</span>{node}</div>;
  return (
    <div className="fp-settings" role="dialog" aria-label="Full screen settings">
      <div className="row" style={{ marginBottom: 6 }}><b className="grow">Full screen</b><button className="btn icon ghost small" onClick={onClose} aria-label="Close the settings"><X /></button></div>
      {row('Layout', seg('layout', [['split', 'Side by side'], ['center', 'Centered'], ['lyrics', 'Lyrics'], ['cover', 'Cover']]))}
      {row('Background', seg('background', [['blur', 'Blurred cover'], ['colors', 'Colours'], ['dark', 'Dark'], ['bars', 'Bars']]))}
      {row('Cover size', seg('cover', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]))}
      <Toggle checked={f.lyrics} onChange={(v) => set({ lyrics: v })} label="Show lyrics" description="Hidden by itself when a song has none." />
      {f.lyrics && row('Lyrics size', seg('lyricsSize', [['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']]))}
      {f.lyrics && row('Lyrics alignment', seg('lyricsAlign', [['left', 'Left'], ['center', 'Centered']]))}
      {f.lyrics && <Toggle checked={f.autoScroll} onChange={(v) => set({ autoScroll: v })} label="Scroll lyrics without times along with the song" />}
      <Toggle checked={f.queueOnHover} onChange={(v) => set({ queueOnHover: v })} label="Show the queue when the mouse is at the right edge" />
      <Toggle checked={f.nextUp} onChange={(v) => set({ nextUp: v })} label="Show what comes next, shortly before the song ends" />
      <Toggle checked={f.clock} onChange={(v) => set({ clock: v })} label="Show the clock" />
      {row('Hide the buttons after', <select className="select" value={f.hideAfter} onChange={(e) => set({ hideAfter: Number(e.target.value) })} aria-label="Hide the buttons after">{[[0, 'Never (always shown)'], [2, '2 seconds'], [3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>)}
      {row('Dim the screen after', <select className="select" value={f.dimAfter} onChange={(e) => set({ dimAfter: Number(e.target.value) })} aria-label="Dim the screen after">{[[0, 'Never'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>)}
      <Toggle checked={f.drift} onChange={(v) => set({ drift: v })} label="Move the picture slowly" description="Protects TV screens from burn-in." />
      <Toggle checked={f.keepAwake} onChange={(v) => set({ keepAwake: v })} label="Keep the screen on while this is open" />
      <button className="btn small ghost" onClick={() => set(PLAYER_DEFAULT.full)}>Reset these</button>
    </div>
  );
}

/**
 * The song on the whole screen, made for leaving on a TV: the buttons, the tabs and the queue appear when the mouse (or a finger, or a key)
 * is near them and go away by themselves, the lyrics scroll, and the screen can dim, drift and stay awake.
 */
export function FullPlayer({ onClose }) {
  const p = usePlayer();
  const ui = usePlayerUi();
  const f = ui.full;
  const set = (patch) => setPlayerUi({ full: { ...f, ...patch } });
  const cur = p.current;
  const lyr = useLyrics(cur);
  const hasLyrics = f.lyrics && Boolean(lyr?.lines?.length);
  const [tab, setTab] = useState(null); // null: what the layout shows; 'queue' | 'bars': pinned from the top bar
  const [near, setNear] = useState({ top: false, bottom: false, right: false, bar: false });
  const [woke, setWoke] = useState(false); // a key or a tap: the buttons show for a moment
  const [idleCursor, setIdleCursor] = useState(false);
  const [dim, setDim] = useState(false);
  const [options, setOptions] = useState(false);
  const [hint, setHint] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const scrollRef = useRef(null);
  const enteredFull = useRef(false); // we put the browser itself in full screen: leaving that leaves the player too
  const wokeTimer = useRef(null);
  const cursorTimer = useRef(null);
  const dimTimer = useRef(null);
  const phone = useSmall();
  useBackToClose(phone, onClose);

  const wake = () => {
    setWoke(true);
    clearTimeout(wokeTimer.current);
    if (f.hideAfter > 0) wokeTimer.current = setTimeout(() => setWoke(false), f.hideAfter * 1000);
    setDim(false);
    clearTimeout(dimTimer.current);
    if (f.dimAfter > 0) dimTimer.current = setTimeout(() => setDim(true), f.dimAfter * 60_000);
  };
  useEffect(() => { wake(); return () => { clearTimeout(wokeTimer.current); clearTimeout(dimTimer.current); clearTimeout(cursorTimer.current); }; }, [f.hideAfter, f.dimAfter]);
  const onMove = (e) => {
    const W = innerWidth, H = innerHeight;
    const rect = scrollRef.current?.getBoundingClientRect();
    const next = { top: e.clientY < 110, bottom: e.clientY > H - 220, right: e.clientX > W - 150, bar: Boolean(rect && e.clientX > rect.right - 70 && e.clientX <= rect.right + 20 && e.clientY > rect.top && e.clientY < rect.bottom) };
    setNear((n) => (n.top === next.top && n.bottom === next.bottom && n.right === next.right && n.bar === next.bar ? n : next));
    setIdleCursor(false);
    clearTimeout(cursorTimer.current);
    cursorTimer.current = setTimeout(() => setIdleCursor(true), 2500);
    if (dim) wake();
    else { clearTimeout(dimTimer.current); if (f.dimAfter > 0) dimTimer.current = setTimeout(() => setDim(true), f.dimAfter * 60_000); }
  };
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') { if (options) setOptions(false); else onClose(); return; } // (the browser handles Escape itself in its own full screen: the change closes us too)
      if (!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'f') { e.preventDefault(); toggleFull(); }
        else if (e.key === 'q') { e.preventDefault(); setTab((t) => (t === 'queue' ? null : 'queue')); }
      }
      wake();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, options, f.hideAfter, f.dimAfter]);
  // Keep the screen on (a TV, a tablet on a stand).
  useEffect(() => {
    if (!f.keepAwake || !navigator.wakeLock) return undefined;
    let lock = null;
    const ask = () => navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});
    ask();
    const vis = () => document.visibilityState === 'visible' && ask();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release?.().catch(() => {}); };
  }, [f.keepAwake]);
  useEffect(() => {
    const changed = () => { if (!document.fullscreenElement && enteredFull.current) { enteredFull.current = false; onClose(); } };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      enteredFull.current = false;
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); // never leave the page stuck in full screen
    };
  }, []);
  useEffect(() => { if (!f.clock) return undefined; const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, [f.clock]);
  // "No lyrics" is said once, quietly, when the song starts: not left on the screen.
  useEffect(() => {
    setHint(false);
    if (lyr && !lyr.lines?.length && f.lyrics) { setHint(true); const t = setTimeout(() => setHint(false), 4000); return () => clearTimeout(t); }
    return undefined;
  }, [cur?.uid, Boolean(lyr), lyr?.lines?.length]);

  if (!cur) return null;
  const showControls = near.bottom || woke || f.hideAfter === 0 || options;
  const showTop = near.top || woke || f.hideAfter === 0 || options;
  const layout = f.layout === 'lyrics' && !hasLyrics ? 'cover' : f.layout;
  const queueOpen = tab === 'queue' || (f.queueOnHover && near.right);
  const bg = f.background;
  const toggleFull = () => { if (document.fullscreenElement) { enteredFull.current = false; document.exitFullscreen?.(); } else document.documentElement.requestFullscreen?.().then(() => { enteredFull.current = true; }).catch(() => {}); };
  // A portal: the sidebar has a backdrop blur, which would trap position: fixed inside it.
  return createPortal(
    <div className={cx('fullplayer fp', `fp-${layout}`, `fp-cover-${f.cover}`, hasLyrics && layout !== 'cover' && 'has-lyrics', queueOpen && 'queue-open', idleCursor && !options && 'idle-cursor', dim && 'dim', f.drift && 'drift')}
      role="dialog" aria-label="Now playing" onScroll={(e) => { const el = e.currentTarget; if (el.scrollLeft || el.scrollTop) el.scrollTo(0, 0); }} onPointerMove={onMove} onPointerDown={wake} onTouchStart={wake} {...swipeDownToClose(onClose, '.fp-cover-wrap, .fp-top')}>
      <div className={cx('fp-bg', bg)} style={bg === 'blur' || bg === 'colors' ? { backgroundImage: `url(${coverUrl(cur.pid, cur.coverArt, 300)})` } : undefined} />
      {bg === 'bars' && <div className="fp-bars" aria-hidden="true"><Visualizer /></div>}
      {tab === 'bars' && bg !== 'bars' && <div className="fp-bars on-top" aria-hidden="true"><Visualizer /></div>}

      <button className="fp-exit" onClick={onClose} aria-label="Close the big player" title="Close (Esc)">{phone ? <ChevronDown /> : <Minimize2 />}</button>
      <div className={cx('fp-top', showTop && 'show')}>
        <div className="grow" />
        <Segmented value={tab || 'main'} onChange={(v) => setTab(v === 'main' ? null : v)} options={[{ value: 'main', label: <><Mic2 size={14} /> Now</> }, { value: 'queue', label: <><ListMusic size={14} /> Queue</> }, { value: 'bars', label: <><AudioLines size={14} /> Bars</> }]} />
        <div className="grow" />
        <button className="btn icon ghost" onClick={() => setOptions((o) => !o)} aria-label="Full screen settings" aria-expanded={options}><Settings2 /></button>
        {document.documentElement.requestFullscreen && <button className="btn icon ghost" onClick={toggleFull} aria-label="The whole screen"><Maximize /></button>}
      </div>
      {options && <Options f={f} set={set} onClose={() => setOptions(false)} />}

      {f.clock && <div className="fp-clock tabular">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>}

      <div className="fp-main">
        <div className="fp-cover-wrap">
          <div className="fp-cover"><CanvasCover pid={cur.pid} localId={cur.localId} coverArt={cur.coverArt} /></div>
          <div className="fp-meta">
            <h1>{cur.title}</h1>
            <p>{cur.artist}{cur.album && !cur.radio ? ` — ${cur.album}` : ''}</p>
            {hint && <small className="fp-hint">No lyrics for this song</small>}
          </div>
        </div>
        {hasLyrics && layout !== 'cover' && <FpLyrics lyr={lyr} p={p} f={f} scrollRef={scrollRef} near={near.bar} />}
      </div>

      {f.nextUp && <NextUp />}
      <aside className={cx('fp-queue', queueOpen && 'open')} aria-label="Queue" aria-hidden={!queueOpen}><UpNext /></aside>

      <div className={cx('fp-controls', showControls && 'show')}>
        <Transport />
        <ControlRow ids={['heart', 'rating', 'devices', 'volume']} className="fp-extra" />
      </div>
    </div>,
    document.body,
  );
}
