import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArtistLinks, AlbumLink } from './Links.jsx';
import { AddToPlaylist } from './Songs.jsx';
import {
  Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Volume2, Volume1, VolumeX, Heart, Maximize2, Minimize2, SlidersHorizontal, X, Trash2, GripVertical,
  Wifi, HardDrive, Network, Moon, Bookmark, Gauge, Ban, Timer, Music2, ListMusic, ChevronDown,
} from 'lucide-react';
import { usePlayer, usePlayerClock, EQ_FREQS, EQ_PRESETS } from '../lib/player.jsx';
import { useApp } from '../lib/app.jsx';
import { get, post } from '../lib/api.js';
import { fmtTime, fmtLong, plural, cx, coverUrl } from '../lib/util.js';
import { CanvasCover, Cover, Range, Modal, Toggle, Segmented, Field, Empty } from './ui.jsx';
import { useMenus } from './menus.jsx';
import { StationType } from './StationType.jsx';
import { SeekBar, ControlRow } from './PlayerControls.jsx';
import { usePlayerUi, useSidebar, setSidebar, setPlayerUi, MIN_SIDE, MAX_SIDE, DEFAULT as PLAYER_DEFAULT } from '../lib/playerUi.js';
import { useSmall } from '../lib/useMedia.js';
import { useLayout } from '../lib/layout.js';
import { useBackToClose, swipeDownToClose } from '../lib/useBack.js';

export function Transport({ compact }) {
  const p = usePlayer();
  return (
    <div className="transport">
      {!compact && <SeekBar />}
      <div className="ctl">
        <button className={cx('btn icon', p.shuffle && 'on')} onClick={() => p.setShuffle(!p.shuffle)} aria-label="Shuffle" title={p.extras.trueShuffle ? 'True shuffle' : 'Shuffle'}>
          <Shuffle />
        </button>
        <button className="btn icon" onClick={p.prev} aria-label="Previous">
          <SkipBack fill="currentColor" />
        </button>
        <button className="btn icon play" onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Play'} disabled={!p.current}>
          {p.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>
        <button className="btn icon" onClick={p.next} aria-label="Next">
          <SkipForward fill="currentColor" />
        </button>
        <button className={cx('btn icon', p.repeat !== 'off' && 'on')} onClick={() => p.setRepeat(p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off')} aria-label={`Repeat: ${p.repeat}`}>
          {p.repeat === 'one' ? <Repeat1 /> : <Repeat />}
        </button>
      </div>
    </div>
  );
}

function SourceLine() {
  const p = usePlayer();
  usePlayerClock(); // the sleep timer counts down
  const { profiles } = useApp();
  const prof = profiles.find((x) => x.id === p.current?.pid);
  const [src, setSrc] = useState(null);
  useEffect(() => {
    // Ask which copy actually plays (service, local file, another instance).
    if (!p.audio || !p.current) return;
    const check = () => setSrc(prof?.features?.service && prof?.status?.online ? 'service' : 'local');
    check();
  }, [p.current, prof, p.audio]);
  if (!p.current) return null;
  const I = src === 'service' ? Wifi : src === 'node' ? Network : HardDrive;
  return (
    <div className="deck-src">
      <I /> {src === 'service' ? `Streaming from ${prof?.name}` : `Playing the local file${prof ? ` · ${prof.name}` : ''}`}
      {p.extras.rate !== 1 && <span className="badge">{p.extras.rate}×</span>}
      {p.extras.sleepAt && <span className="badge"><Moon size={11} /> {Math.max(1, Math.round((p.extras.sleepAt - Date.now()) / 60000))} min</span>}
    </div>
  );
}

// ---- lyrics ----
const NO_LYRICS = { lines: [] };
const seenLyrics = new Map(); // address -> lyrics, so going back a song (or opening the big player) shows them at once

/** The lyrics of a song: null while they load, no lines when it has none. */
export function useLyrics(cur) {
  const url = cur && !cur.radio ? `p/${cur.pid}/lyrics/${encodeURIComponent(cur.localId ? `l:${cur.localId}` : cur.id)}` : null;
  const [got, setGot] = useState(null);
  useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    const done = (lyr) => {
      seenLyrics.set(url, lyr);
      if (seenLyrics.size > 40) seenLyrics.delete(seenLyrics.keys().next().value);
      if (alive) setGot({ url, lyr });
    };
    get(url)
      .then((list) => {
        // Servers name the text "value", our own files "text": accept both.
        const l = list.find((x) => x.synced) || list[0] || NO_LYRICS;
        done({ ...l, lines: (l.lines || []).map((x) => ({ ...x, text: x.text ?? x.value ?? '' })) });
      })
      .catch(() => alive && setGot({ url, lyr: seenLyrics.get(url) || NO_LYRICS }));
    return () => { alive = false; };
  }, [url]);
  if (cur && !url) return NO_LYRICS;
  return got?.url === url ? got?.lyr ?? null : seenLyrics.get(url) || null;
}

/** Scrolls `el` to the middle of the box it scrolls in, and only that box: scrollIntoView moves every parent, the page included. */
export function centre(el, smooth = true) {
  let box = el?.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box || box === document.body || box === document.documentElement) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  const calm = !smooth || matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.scrollTo({ top: box.scrollTop + (r.top - b.top) - (b.height - r.height) / 2, behavior: calm ? 'auto' : 'smooth' });
}

export function LyricsView({ big }) {
  const p = usePlayer();
  const lyr = useLyrics(p.current);
  const [offset, setOffset] = useState(0);
  const box = useRef(null);
  const reading = useRef(0); // until when the person reads on their own: the lyrics don't pull them back meanwhile
  const placed = useRef(null);
  const { time } = usePlayerClock();
  const ms = time * 1000 + offset + (lyr?.offset || 0);
  const synced = lyr?.synced;
  const lines = lyr?.lines || [];
  const nowIdx = synced ? lines.findLastIndex((l) => (l.start ?? 0) <= ms) : -1;
  useEffect(() => {
    const el = box.current?.querySelector('p.now');
    if (!el || Date.now() < reading.current) return;
    centre(el, placed.current === lyr); // the first line is simply there; after that the lyrics glide along
    placed.current = lyr;
  }, [nowIdx, lyr]);
  const read = () => { reading.current = Date.now() + 6000; };
  if (!p.current) return <Empty icon={Music2}>Play a song to see its lyrics here.</Empty>;
  if (!lyr) return <div className="deck-idle"><span className="spinner late" /></div>;
  if (!lines.length) return <Empty icon={Music2} title="No lyrics yet">Add them in the song’s editor (Lyrics tab), or look them up there with one click.</Empty>;
  return (
    <div className={cx(big ? 'lyrics-view' : 'deck-lyrics', !synced && 'plain')} ref={box} onWheel={read} onTouchMove={read}>
      {synced && (
        <div className="lyrics-delay">
          <span className="faint" style={{ fontSize: 12 }}>Delay</span>
          <button className="btn small ghost" onClick={() => setOffset((o) => o - 250)} aria-label="Earlier">−</button>
          <span className="tabular faint" style={{ fontSize: 12, width: 52, textAlign: 'center' }}>{offset > 0 ? '+' : ''}{(offset / 1000).toFixed(2)} s</span>
          <button className="btn small ghost" onClick={() => setOffset((o) => o + 250)} aria-label="Later">+</button>
        </div>
      )}
      {lines.map((l, i) => (
        <p key={i} className={cx(synced && (i === nowIdx ? 'now' : i < nowIdx ? 'past' : ''))} onClick={() => synced && l.start != null && p.seek(l.start / 1000)}>
          {l.words?.length && i === nowIdx
            ? l.words.map((w, j) => (
                <span key={j} className={cx('w', w.start <= ms && 'sung')}>
                  {w.text}
                </span>
              ))
            : l.text || '♪'}
        </p>
      ))}
    </div>
  );
}

// ---- visualizer ----
export function Visualizer({ style: kind = 'bars' }) {
  const { ensureAnalyser } = usePlayer();
  const canvas = useRef(null);
  const { settings } = useApp();
  useEffect(() => {
    if (settings?.player?.visualizer === false) return;
    const an = ensureAnalyser();
    if (!an || !canvas.current) return;
    const c = canvas.current;
    const g = c.getContext('2d');
    const freq = new Uint8Array(an.frequencyBinCount);
    const wave = new Uint8Array(an.fftSize);
    let raf;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#8b5cf6';
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = devicePixelRatio || 1;
      const w = Math.round(c.clientWidth * dpr);
      const h = Math.round(c.clientHeight * dpr);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } // (setting a size, even the same one, throws the picture away)
      g.clearRect(0, 0, w, h);
      if (kind === 'wave') {
        an.getByteTimeDomainData(wave);
        g.lineWidth = 2 * dpr;
        g.strokeStyle = accent;
        g.beginPath();
        for (let i = 0; i < wave.length; i += 4) {
          const x = (i / wave.length) * w;
          const y = (wave[i] / 255) * h;
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        }
        g.stroke();
        return;
      }
      an.getByteFrequencyData(freq);
      const bars = 48;
      const bw = w / bars;
      const grad = g.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, accent);
      grad.addColorStop(1, `${accent}33`);
      g.fillStyle = grad;
      for (let i = 0; i < bars; i++) {
        // Log spacing so the bass doesn't fill the whole width.
        const idx = Math.floor((Math.exp((i / bars) * Math.log(freq.length * 0.7)) - 1));
        const v = freq[Math.min(freq.length - 1, idx)] / 255;
        const bh = Math.max(2 * dpr, v ** 1.4 * h * 0.92);
        g.beginPath();
        g.roundRect(i * bw + bw * 0.18, h - bh, bw * 0.64, bh, 3 * dpr);
        g.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [ensureAnalyser, kind, settings?.player?.visualizer]);
  if (settings?.player?.visualizer === false) return <Empty>The visualizer is off (Settings → Player).</Empty>;
  return (
    <div className="viz">
      <canvas ref={canvas} aria-hidden="true" />
    </div>
  );
}

/** Lyrics with the visualizer moving softly behind them (Settings → Player → Show them together). */
function LyricsStage({ big }) {
  // The visualizer stays where it is; only the lyrics scroll (they have their own scroll area).
  return (
    <div className="lyrics-stage">
      <div className="lyrics-stage-viz" aria-hidden="true"><Visualizer /></div>
      <div className="lyrics-stage-scroll"><LyricsView big={big} /></div>
    </div>
  );
}

// ---- up next ----
export function UpNext() {
  const p = usePlayer();
  const menus = useMenus();
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [saveAs, setSaveAs] = useState(false);
  const ref = useRef(null);
  const moved = useRef(false);
  useEffect(() => {
    // Only the list itself scrolls (scrollIntoView would move every parent, a full-screen player included).
    const el = ref.current?.querySelector('.current');
    const box = el?.closest('.queue-list, .deck-body, .fp-queue');
    if (!box) return;
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) centre(el, moved.current);
    moved.current = true;
  }, [p.index]);
  if (!p.queue.length) return <Empty icon={ListMusic} title="Nothing queued">Play an album, a playlist or any song and it lands here.</Empty>;
  return (
    <div ref={ref}>
      <div className="queue-head">
        <span className="faint grow">{plural(p.queue.length, 'song')}, {fmtLong(p.queue.reduce((a, q) => a + (q.duration || 0), 0))}</span>
        <button className="btn small ghost" onClick={() => setSaveAs(true)}>Save as playlist</button>
        <button className="btn small ghost" onClick={p.clear}>Clear</button>
      </div>
      {saveAs && <AddToPlaylist songs={p.queue.filter((q) => !q.radio)} pid={p.current?.pid} onClose={() => setSaveAs(false)} />}
      {p.queue.map((q, i) => (
        <div
          key={q.uid}
          className={cx('qitem', i === p.index && 'current', drag === i && 'dragging', over === i && 'over')}
          draggable
          onDragStart={() => setDrag(i)}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(i);
          }}
          onDragEnd={() => {
            if (drag != null && over != null && drag !== over) p.move(drag, over);
            setDrag(null);
            setOver(null);
          }}
          onDoubleClick={() => p.jump(i)}
          onContextMenu={(e) => menus.queueItem(e, q, i)}
          onClick={(e) => e.detail === 1 && window.matchMedia('(pointer: coarse)').matches && p.jump(i)}
        >
          <span className="n">{i === p.index ? <Volume2 aria-label="Playing" /> : i + 1}</span>
          <Cover pid={q.pid} id={q.coverArt} size={80} />
          <div className="ellipsis">
            <b>{q.title}</b>
            <small>{q.artist}</small>
          </div>
          <span className="len">{q.duration ? fmtTime(q.duration) : ''}</span>
          <button className="btn icon small ghost" onClick={(e) => { e.stopPropagation(); p.removeAt(i); }} aria-label="Remove from the queue">
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The queue with the lyrics of the song under it. Both always have the same room, so nothing moves when the song changes. */
function QueueAndLyrics() {
  const { queueLyrics: on } = usePlayerUi();
  return (
    <div className="queue-split">
      <div className="queue-list"><UpNext /></div>
      <div className={cx('queue-lyrics', !on && 'shut')}>
        <button className="queue-lyrics-head" onClick={() => setPlayerUi({ queueLyrics: !on })} aria-expanded={on}><span>Lyrics</span><ChevronDown /></button>
        {on && <div className="queue-lyrics-body"><LyricsView /></div>}
      </div>
    </div>
  );
}

// ---- extras (Spicetify-style) ----
export function ExtrasSheet({ onClose }) {
  const p = usePlayer();
  const e = p.extras;
  const { time } = usePlayerClock();
  const set = p.setExtras;
  const [sleep, setSleep] = useState(30);
  return (
    <Modal title="Player extras" onClose={onClose} size="wide" icon={<SlidersHorizontal />}>
      <div className="fields two">
        <div className="panel">
          <h3>Speed</h3>
          <div className="row" style={{ marginTop: 10 }}>
            <Gauge size={18} className="faint" />
            <Range value={e.rate} max={2} step={0.05} onChange={(v) => set({ rate: Math.max(0.5, Math.round(v * 20) / 20) })} label="Speed" />
            <b className="tabular" style={{ width: 44 }}>{e.rate.toFixed(2)}×</b>
          </div>
          <div className="chips" style={{ marginTop: 10 }}>
            {[0.75, 0.9, 1, 1.1, 1.25, 1.5].map((r) => (
              <button key={r} className={cx('chip', e.rate === r && 'active')} onClick={() => set({ rate: r })}>{r}×</button>
            ))}
          </div>
          <div style={{ marginTop: 10 }}>
            <Toggle checked={e.keepPitch} onChange={(v) => set({ keepPitch: v })} label="Keep the pitch" description="Off gives the “nightcore / slowed” tape effect." />
          </div>
        </div>
        <div className="panel">
          <h3>Sleep timer</h3>
          <p className="muted" style={{ margin: '4px 0 10px' }}>{e.sleepAt ? `Stops in ${Math.max(1, Math.round((e.sleepAt - Date.now()) / 60000))} minutes.` : e.sleepAfterSong ? 'Stops after this song.' : 'Off'}</p>
          <div className="row wrap">
            {[15, 30, 45, 60, 90].map((m) => (
              <button key={m} className={cx('chip', sleep === m && 'active')} onClick={() => setSleep(m)}>{m} min</button>
            ))}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn small primary" onClick={() => set({ sleepAt: Date.now() + sleep * 60000, sleepAfterSong: false })}><Timer /> Start</button>
            <button className="btn small" onClick={() => set({ sleepAfterSong: true, sleepAt: null })}><Moon /> After this song</button>
            {(e.sleepAt || e.sleepAfterSong) && <button className="btn small ghost" onClick={() => set({ sleepAt: null, sleepAfterSong: false })}>Cancel</button>}
          </div>
        </div>
        <div className="panel">
          <h3>A–B loop</h3>
          <p className="muted" style={{ margin: '4px 0 10px' }}>Repeat a part of the song, e.g. to learn it.</p>
          <div className="row wrap">
            <button className="btn small" onClick={() => set({ loop: { a: p.time, b: e.loop?.b > p.time ? e.loop.b : p.time + 10 } })}>Set A ({fmtTime(e.loop?.a ?? time)})</button>
            <button className="btn small" onClick={() => set({ loop: { a: e.loop?.a ?? 0, b: p.time } })}>Set B ({fmtTime(e.loop?.b ?? time)})</button>
            {e.loop && <button className="btn small ghost" onClick={() => set({ loop: null })}>Stop looping</button>}
          </div>
        </div>
        <div className="panel">
          <h3>Skipping</h3>
          <div className="fields two" style={{ marginTop: 10 }}>
            <Field label="Skip the first" hint="seconds of every song">
              <input className="input" type="number" min={0} max={120} value={e.skipIntro} onChange={(x) => set({ skipIntro: Number(x.target.value) || 0 })} />
            </Field>
            <Field label="Skip the last" hint="seconds of every song">
              <input className="input" type="number" min={0} max={120} value={e.skipOutro} onChange={(x) => set({ skipOutro: Number(x.target.value) || 0 })} />
            </Field>
          </div>
          <Toggle checked={e.trueShuffle} onChange={(v) => set({ trueShuffle: v })} label="True shuffle" description="Every song once before anything repeats." />
          <Toggle checked={e.trashBin} onChange={(v) => set({ trashBin: v })} label="Skip songs and artists in the trash bin" description={`${p.trash.songs.length} songs, ${p.trash.artists.length} artists. Add them from the deck’s menu.`} />
        </div>
        <div className="panel" style={{ gridColumn: '1 / -1' }}>
          <div className="row">
            <h3 className="grow">Equalizer</h3>
            <Toggle checked={e.eqOn} onChange={(v) => set({ eqOn: v })} label="" />
          </div>
          <div className="chips" style={{ margin: '8px 0 14px' }}>
            {Object.entries(EQ_PRESETS).map(([name, bands]) => (
              <button key={name} className={cx('chip', JSON.stringify(bands) === JSON.stringify(e.eq) && 'active')} onClick={() => set({ eq: bands, eqOn: true })}>{name}</button>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 6, opacity: e.eqOn ? 1 : 0.45 }}>
            {EQ_FREQS.map((f, i) => (
              <div key={f} className="col" style={{ alignItems: 'center', gap: 4 }}>
                <input type="range" min={-12} max={12} step={0.5} value={e.eq[i]} onChange={(x) => set({ eq: e.eq.map((v, j) => (j === i ? Number(x.target.value) : v)), eqOn: true })} style={{ writingMode: 'vertical-lr', direction: 'rtl', height: 110, accentColor: 'var(--accent)' }} aria-label={`${f} Hz`} />
                <span className="faint tabular" style={{ fontSize: 11 }}>{f >= 1000 ? `${f / 1000}k` : f}</span>
              </div>
            ))}
          </div>
          <div className="fields two" style={{ marginTop: 12 }}>
            <Toggle checked={e.leveller} onChange={(v) => set({ leveller: v })} label="Even out loudness" description="Quiet and loud songs end up closer together." />
            <Toggle checked={e.mono} onChange={(v) => set({ mono: v })} label="Mono" description="For one earbud, or speakers far apart." />
          </div>
        </div>
        <div className="panel">
          <h3>Crossfade</h3>
          <div className="row" style={{ marginTop: 10 }}>
            <Range value={e.crossfade} max={12} step={1} onChange={(v) => set({ crossfade: Math.round(v) })} label="Crossfade" />
            <b className="tabular" style={{ width: 40 }}>{e.crossfade ? `${e.crossfade} s` : 'Off'}</b>
          </div>
        </div>
        <div className="panel">
          <h3>Controls</h3>
          <Toggle checked={e.wheelVolume} onChange={(v) => set({ wheelVolume: v })} label="Scroll to change the volume" />
          <p className="faint" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
            Keys: <span className="kbd">Space</span> play/pause · <span className="kbd">Shift ←/→</span> previous/next · <span className="kbd">Alt ←/→</span> 10 s · <span className="kbd">M</span> mute · <span className="kbd">Ctrl K</span> search
          </p>
        </div>
      </div>
    </Modal>
  );
}

function Bookmarks() {
  const p = usePlayer();
  const mine = p.bookmarks.filter((b) => !p.current || b.title === p.current.title);
  return (
    <div style={{ padding: 12 }}>
      <button
        className="btn small"
        disabled={!p.current}
        onClick={() => p.setBookmarks([{ id: Date.now(), at: p.time, title: p.current.title, artist: p.current.artist, item: p.current }, ...p.bookmarks])}
      >
        <Bookmark /> Bookmark this moment
      </button>
      {!mine.length && <p className="faint" style={{ fontSize: 13 }}>Save a moment of a song to jump back to it later.</p>}
      {mine.map((b) => (
        <div key={b.id} className="qitem" style={{ gridTemplateColumns: '50px minmax(0,1fr) auto' }} onClick={() => (p.current?.title === b.title ? p.seek(b.at) : (p.playList([b.item], 0, b.item.pid), setTimeout(() => p.seek(b.at), 800)))}>
          <span className="badge">{fmtTime(b.at)}</span>
          <div className="ellipsis">
            <b>{b.title}</b>
            <small>{b.artist}</small>
          </div>
          <button className="btn icon small ghost" onClick={(e) => { e.stopPropagation(); p.setBookmarks(p.bookmarks.filter((x) => x.id !== b.id)); }} aria-label="Remove bookmark">
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The sidebar's edge: drag it (or use the arrow keys) to change the width; a double click puts it back. Desktop only. */
function ResizeHandle() {
  const ui = usePlayerUi();
  const layout = useLayout();
  const toward = layout.deck === 'left' ? 1 : -1; // dragging away from the page makes it wider
  const start = useRef(null);
  const clamp = (w) => Math.round(Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.min(w, window.innerWidth * 0.6))));
  const live = (w) => document.querySelector('.app')?.style.setProperty('--deck', `${w}px`);
  return (
    <div
      className="deck-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width. Drag, or use the left and right arrow keys; double click to reset."
      aria-valuenow={ui.sideWidth}
      aria-valuemin={MIN_SIDE}
      aria-valuemax={MAX_SIDE}
      tabIndex={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, w: ui.sideWidth, now: ui.sideWidth }; document.body.classList.add('resizing'); }}
      onPointerMove={(e) => { const s = start.current; if (!s) return; s.now = clamp(s.w + toward * (e.clientX - s.x)); live(s.now); }}
      onPointerUp={() => { if (start.current) setPlayerUi({ sideWidth: start.current.now }); start.current = null; document.body.classList.remove('resizing'); }}
      onPointerCancel={() => { start.current = null; document.body.classList.remove('resizing'); live(ui.sideWidth); }}
      onKeyDown={(e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); setPlayerUi({ sideWidth: clamp(ui.sideWidth + (e.key === 'ArrowRight' ? 1 : -1) * -toward * 16) }); }}
      onDoubleClick={() => setPlayerUi({ sideWidth: PLAYER_DEFAULT.sideWidth })}
    />
  );
}

/** The line between the player and the tabs under it: drag to give one more room (arrow keys too; double click for as tall as needed). */
function SplitHandle({ aside }) {
  const ui = usePlayerUi();
  const start = useRef(null);
  const clamp = (h) => Math.round(Math.max(150, Math.min(h, (aside.current?.clientHeight || 800) - 150)));
  const live = (h) => aside.current?.style.setProperty('--deck-top', h ? `${h}px` : 'none');
  return (
    <div
      className="deck-split"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Height of the player. Drag, or use the up and down arrow keys; double click to reset."
      tabIndex={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const top = aside.current?.querySelector('.deck-top'); start.current = { y: e.clientY, h: top?.getBoundingClientRect().height || 300, now: ui.splitTop }; document.body.classList.add('resizing-v'); }}
      onPointerMove={(e) => { const s = start.current; if (!s) return; s.now = clamp(s.h + (e.clientY - s.y)); live(s.now); }}
      onPointerUp={() => { if (start.current) setPlayerUi({ splitTop: start.current.now }); start.current = null; document.body.classList.remove('resizing-v'); }}
      onPointerCancel={() => { start.current = null; document.body.classList.remove('resizing-v'); live(ui.splitTop); }}
      onKeyDown={(e) => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); const top = aside.current?.querySelector('.deck-top'); const h = ui.splitTop || top?.getBoundingClientRect().height || 300; setPlayerUi({ splitTop: clamp(h + (e.key === 'ArrowDown' ? 24 : -24)) }); }}
      onDoubleClick={() => setPlayerUi({ splitTop: 0 })}
    />
  );
}

export function Deck({ onClose, compact }) {
  const p = usePlayer();
  const menus = useMenus();
  const { settings } = useApp();
  const ui = usePlayerUi();
  const side = useSidebar();
  const together = settings?.player?.mergeLyricsViz === true;
  const tab = together && side.tab === 'viz' ? 'lyrics' : side.tab;
  const setTab = (t) => setSidebar({ tab: t });
  const [extras, setExtras] = useState(false);
  const full = () => window.dispatchEvent(new CustomEvent('mmm:fullplayer'));
  const cur = p.current;
  // On a phone the player covers the screen: a bar with a close button that is always there, and a swipe down to leave.
  const aside = useRef(null);
  const phone = useSmall();
  useBackToClose(phone && !compact, onClose);
  return (
    <aside ref={aside} style={ui.splitTop && !compact ? { '--deck-top': `${ui.splitTop}px` } : undefined} className={cx('deck', compact && 'compact')} aria-label={compact ? 'Queue and lyrics' : 'Player'} {...swipeDownToClose(onClose, '.deck-bar, .deck-art, .deck-meta')}>
      <ResizeHandle />
      {!compact && (<>
      <div className="deck-bar">
        <button className="btn icon ghost" onClick={onClose} aria-label="Close the player"><ChevronDown /></button>
        <span className="deck-grab" aria-hidden="true" />
        <b className="grow">Now playing</b>
        {cur && <button className="btn icon ghost" onClick={full} aria-label="Big player"><Maximize2 /></button>}
        <button className="btn icon ghost" onClick={() => setExtras(true)} aria-label="Player extras"><SlidersHorizontal /></button>
      </div>
      <div className="deck-top">
        <div className="deck-art" onClick={() => cur && full()} onContextMenu={(e) => menus.nowPlaying(e, { onFull: full, onHide: onClose })}>
          {cur ? <CanvasCover pid={cur.pid} localId={cur.localId} coverArt={cur.coverArt} /> : <div className="cover" style={{ width: '100%', height: '100%' }}><div className="ph"><Music2 /></div></div>}
          <div className="deck-tools">
            <button className="btn icon small" onClick={(e) => { e.stopPropagation(); full(); }} aria-label="Full screen"><Maximize2 /></button>
          </div>
        </div>
        <div className="deck-meta">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="t ellipsis" title={cur?.title}>{cur?.title || 'Nothing playing'}</div>
            <div className="a ellipsis">
              {cur?.artist && !cur.radio ? <ArtistLinks song={cur} /> : <span className="muted">{cur?.artist || 'Pick something to play'}</span>}
              {cur?.album && !cur.radio && <> · <AlbumLink song={cur} /></>}
            </div>
            {cur?.radio && <StationType info={cur.radioInfo} />}
            <SourceLine />
          </div>
        </div>
        {p.error && (
          <div className="notice danger" style={{ fontSize: 12.5, padding: '8px 10px' }}>
            <span className="grow">{p.error}</span>
            {p.skipIn != null && <button className="btn small" onClick={p.cancelSkip}>Stay</button>}
          </div>
        )}
        <SeekBar />
        <div className="transport">
          {ui.expanded.rows.map((ids, i) => ids.length > 0 && <ControlRow key={i} ids={ids} onExtras={() => setExtras(true)} className="ctl" />)}
        </div>
      </div>
      <SplitHandle aside={aside} />
      </>)}
      <div className="deck-tabs" role="tablist">
        {[['next', 'Queue'], ['lyrics', 'Lyrics'], ...(together ? [] : [['viz', 'Visualizer']]), ['marks', 'Bookmarks']].map(([id, label]) => (
          <button key={id} className={cx(tab === id && 'active')} onClick={() => setTab(id)} role="tab" aria-selected={tab === id}>
            {label}
          </button>
        ))}
        {compact && cur && <button className="btn icon ghost small deck-big" onClick={() => setSidebar({ withBar: false })} aria-label="Show the whole player here" title="Show the whole player here"><Maximize2 /></button>}
        {compact && <button className="btn icon ghost small deck-close" onClick={onClose} aria-label="Close the sidebar"><X /></button>}
      </div>
      <div className="deck-body">
        {tab === 'next' && (compact ? <QueueAndLyrics /> : <UpNext />)}
        {tab === 'lyrics' && (together ? <LyricsStage /> : <LyricsView />)}
        {tab === 'viz' && <Visualizer />}
        {tab === 'marks' && <Bookmarks />}
      </div>
      {extras && <ExtrasSheet onClose={() => setExtras(false)} />}
    </aside>
  );
}

export function Capsule({ onOpen }) {
  const p = usePlayer();
  const menus = useMenus();
  const bar = useRef(null);
  const up = useRef(null);
  const clock = usePlayerClock();
  const [drag, setDrag] = useState(null); // 0..1 while dragging the progress bar
  const cur = p.current;
  useEffect(() => {
    document.documentElement.toggleAttribute('data-capsule', Boolean(cur));
    return () => document.documentElement.removeAttribute('data-capsule');
  }, [cur]);
  if (!cur) return null;
  const d = clock.duration || cur.duration || 0;
  const at = (e) => {
    const r = bar.current.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const shown = drag ?? (d ? clock.time / d : 0);
  return (
    <div className="capsule" role="region" aria-label="Now playing" onContextMenu={(e) => menus.nowPlaying(e, { onFull: onOpen })}
      onTouchStart={(e) => { up.current = e.target.closest('.btn, .prog') ? null : e.touches[0].clientY; }} onTouchEnd={(e) => { if (up.current != null && up.current - e.changedTouches[0].clientY > 40) onOpen(); up.current = null; }}>
      <button className="capsule-open" onClick={onOpen} aria-label="Open the player"><Cover pid={cur.pid} id={cur.coverArt} size={120} round /></button>
      {/* One tap on the song opens the player (the buttons beside it just do their job); a swipe up works too. */}
      <div className="meta" onClick={onOpen}>
        <b>{cur.title}</b>
        <small>{cur.artist}</small>
      </div>
      <span className="time tabular">{fmtTime(drag != null ? drag * d : clock.time)} / {fmtTime(d)}</span>
      <button className="btn icon" onClick={p.prev} aria-label="Previous"><SkipBack fill="currentColor" /></button>
      <button className="btn icon play" onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Play'}>{p.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button>
      <button className="btn icon" onClick={p.next} aria-label="Next"><SkipForward fill="currentColor" /></button>
      <button className="btn icon max-sm" onClick={onOpen} aria-label="Big player" title="Big player"><Maximize2 /></button>
      <div
        ref={bar}
        className="prog"
        role="slider"
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={Math.round(d)}
        aria-valuenow={Math.round(clock.time)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') p.seek(Math.min(d, p.time + 5));
          if (e.key === 'ArrowLeft') p.seek(Math.max(0, p.time - 5));
        }}
        onPointerDown={(e) => {
          if (!d || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(at(e));
        }}
        onPointerMove={(e) => drag != null && setDrag(at(e))}
        onPointerUp={(e) => {
          if (drag == null) return;
          p.seek(at(e) * d);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        <i style={{ width: `${shown * 100}%` }} />
      </div>
    </div>
  );
}

export { Trash2, GripVertical };
