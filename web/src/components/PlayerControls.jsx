import { useEffect, useRef, useState } from 'react';
import {
  Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Square, ListMusic, Mic2, Heart, Volume2, Volume1, VolumeX, SlidersHorizontal, Gauge, Ban, Bookmark,
  PanelRight, Maximize2, Disc3 } from 'lucide-react';
import { usePlayer, usePlayerClock, streamKey } from '../lib/player.jsx';
import { useApp } from '../lib/app.jsx';
import { usePlayerUi, showTab, useSidebar } from '../lib/playerUi.js';
import { DevicesButton } from './Devices.jsx';
import { get, post } from '../lib/api.js';
import { fmtTime, cx } from '../lib/util.js';
import { Range, Stars } from './ui.jsx';
import { Sprite } from './Sprite.jsx';
function VolumeIcon({ v, muted }) {
  if (muted || v === 0) return <VolumeX />;
  return v < 0.5 ? <Volume1 /> : <Volume2 />;
}

export function Volume() {
  const p = usePlayer();
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !p.extras.wheelVolume) return;
    const w = (e) => {
      e.preventDefault();
      p.setVolume(Math.min(1, Math.max(0, p.volume - Math.sign(e.deltaY) * 0.05)));
    };
    el.addEventListener('wheel', w, { passive: false });
    return () => el.removeEventListener('wheel', w);
  }, [p]);
  return (
    <div className="vol-row" ref={ref} title={`Volume ${Math.round(p.volume * 100)}%`}>
      <button className="btn icon small ghost" onClick={() => p.setMuted(!p.muted)} aria-label={p.muted ? 'Unmute' : 'Mute'}>
        <VolumeIcon v={p.volume} muted={p.muted} />
      </button>
      <Range value={p.muted ? 0 : p.volume} max={1} onChange={(v) => { p.setVolume(v); if (p.muted) p.setMuted(false); }} label="Volume" />
      <input
        className="pct-input"
        type="number"
        min={0}
        max={100}
        value={Math.round((p.muted ? 0 : p.volume) * 100)}
        aria-label="Volume in percent"
        title="Type an exact volume"
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (e.target.value === '' || Number.isNaN(n)) return;
          p.setVolume(Math.min(1, Math.max(0, n / 100)));
          if (p.muted) p.setMuted(false);
        }}
      />
      <span className="faint" style={{ fontSize: 11.5, marginLeft: -4 }}>%</span>
    </div>
  );
}

export function HeartButton() {
  const p = usePlayer();
  const { profiles, fail } = useApp();
  const cur = p.current;
  const prof = profiles.find((x) => x.id === cur?.pid);
  const [on, setOn] = useState(Boolean(cur?.starred));
  useEffect(() => {
    setOn(Boolean(cur?.starred));
    if (!cur?.pid || cur.station) return;
    let alive = true;
    get(`p/${cur.pid}/starred/${encodeURIComponent(cur.id)}`).then((r) => alive && setOn(r.starred), () => {});
    return () => { alive = false; };
    // The song, not its object: a remote player sends a fresh copy with every update, which made the heart blink.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.uid, cur?.starred]);
  if (!cur) return <button className="btn icon ghost" disabled aria-label="Add to favorites"><Heart /></button>;
  if (cur.station || !prof?.features?.favorites) return null;
  return (
    <button
      className={cx('btn icon ghost', on && 'on')}
      aria-label={on ? 'Remove from favorites' : 'Add to favorites'}
      onClick={async () => {
        setOn(!on);
        try {
          await post(`p/${cur.pid}/star`, { ids: [cur.id], on: !on });
        } catch (e) {
          setOn(on);
          fail(e);
        }
      }}
    >
      <Heart fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}


/** A station's position: the last hour of it can be gone back in; the right end is live. */
function LiveSeek({ thin }) {
  const p = usePlayer();
  const clock = usePlayerClock();
  const [drag, setDrag] = useState(null);
  const L = clock.live;
  const can = L.supported && L.window > 5;
  const behind = drag != null ? L.window - drag : L.behind;
  const bar = can
    ? <Range value={drag ?? clock.time} max={L.window} onChange={setDrag} onCommit={(v) => { p.seek(v); setDrag(null); }} label="Position in the last hour of this station; the right end is live" />
    : <span className="grow" style={{ pointerEvents: 'none', display: 'flex' }}><Range value={1} max={1} onChange={() => {}} label="Live" /></span>;
  if (thin) return <div className="seek thin">{bar}</div>;
  return (
    <div className="seek live">
      <span title="How far back you can go">{can ? `−${fmtTime(L.window)}` : ''}</span>
      {bar}
      {behind >= 3 ? <button type="button" className="live-tag back" onClick={L.goLive} title="Back to the live broadcast">−{fmtTime(behind)} · Live</button> : <span className="live-tag"><i /> LIVE</span>}
    </div>
  );
}

/** The song's position: times either side of a bar you can press or drag. `thin` is the bar alone, for along the edge. */
export function SeekBar({ thin }) {
  const p = usePlayer();
  const clock = usePlayerClock();
  const [drag, setDrag] = useState(null);
  if (clock.live) return <LiveSeek thin={thin} />;
  const d = clock.duration || p.current?.duration || 0;
  const bar = <Range value={drag ?? clock.time} max={d} onChange={setDrag} onCommit={(v) => { p.seek(v); setDrag(null); }} label="Position" />;
  if (thin) return <div className="seek thin">{bar}</div>;
  return (
    <div className="seek">
      <span>{fmtTime(drag ?? clock.time)}</span>
      {bar}
      <span>{fmtTime(d)}</span>
    </div>
  );
}

/** Played and total time as text. On its own, so the button row around it isn't drawn again with every tick. */
function TimeText() {
  const { time, duration } = usePlayerClock();
  const { current } = usePlayer();
  return <span className="pc-time tabular">{fmtTime(time)} / {fmtTime(duration || current?.duration || 0)}</span>;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

/** One button of the player by its name (see CONTROLS in lib/playerUi.js). Returns nothing when it doesn't apply to this song. */
export function Control({ id, onExtras, bar }) {
  const p = usePlayer();
  const { me, pid, has } = useApp();
  const ui = usePlayerUi();
  const side = useSidebar();
  const cur = p.current;
  const [rating, setRating] = useState(cur?.rating || 0);
  useEffect(() => setRating(cur?.rating || 0), [cur?.uid, cur?.rating]);
  const personal = Boolean(me?.perms?.includes('personal'));
  const btn = (label, icon, onClick, on, extra) => (
    <button className={cx('btn icon ghost pc', on && 'on', extra)} onClick={onClick} aria-label={label} title={label}>{icon}</button>
  );
  switch (id) {
    case 'shuffle': return btn('Shuffle', <Shuffle />, () => p.setShuffle(!p.shuffle), p.shuffle);
    case 'prev': return btn('Previous', <SkipBack fill="currentColor" />, p.prev);
    case 'play': return (
      <button className="btn icon play" onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Play'} disabled={!cur}>
        {p.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" style={{ marginLeft: 2 }} />}
      </button>
    );
    case 'next': return btn('Next', <SkipForward fill="currentColor" />, p.next);
    case 'repeat': return btn(`Repeat: ${p.repeat}`, p.repeat === 'one' ? <Repeat1 /> : <Repeat />, () => p.setRepeat(p.repeat === 'off' ? 'all' : p.repeat === 'all' ? 'one' : 'off'), p.repeat !== 'off');
    case 'capture': return cur?.radio && has('radio-capture') ? btn('Capture a song from this station…', <Disc3 />, () => window.dispatchEvent(new CustomEvent('mmm:capture'))) : null;
    case 'stop': return btn('Stop', <Square fill="currentColor" style={{ width: 15, height: 15 }} />, () => { p.pause(); if (!p.live) p.seek(0); });
    case 'queue': return btn('Queue', <ListMusic />, () => showTab('next', { fromBar: bar }), side.open && side.tab === 'next');
    case 'lyrics': return btn('Lyrics', <Mic2 />, () => showTab('lyrics', { fromBar: bar }), side.open && side.tab === 'lyrics');
    case 'devices': return <DevicesButton />;
    case 'heart': return <HeartButton />;
    case 'rating':
      if (!cur || cur.radio || !personal) return null;
      return (
        <span className="pc-rating">
          <Stars value={rating} size={14} onChange={(v) => { setRating(v); post(`p/${cur.pid || pid}/rate`, { id: streamKey(cur), rating: v }).catch(() => setRating(cur.rating || 0)); }} />
        </span>
      );
    case 'volume': return <Volume />;
    case 'mute': return btn(p.muted ? 'Unmute' : 'Mute', <VolumeIcon v={p.volume} muted={p.muted} />, () => p.setMuted(!p.muted), p.muted);
    case 'extras': return btn('Speed, equalizer, sleep timer and more', <SlidersHorizontal />, () => onExtras?.());
    case 'speed': return btn(`Speed ${p.extras.rate}×`, <Gauge />, () => p.setExtras({ rate: SPEEDS[(SPEEDS.indexOf(p.extras.rate) + 1) % SPEEDS.length] }), p.extras.rate !== 1);
    case 'trash': return cur && !cur.radio ? btn('Never play this song again', <Ban />, () => { p.setTrash({ ...p.trash, songs: [...new Set([...p.trash.songs, `${cur.title}|${cur.artist}`])] }); p.next(); }) : null;
    case 'bookmark': return cur ? btn('Bookmark this moment', <Bookmark />, () => p.setBookmarks([{ id: Date.now(), at: p.time, title: cur.title, artist: cur.artist, item: cur }, ...p.bookmarks])) : null;
    case 'fullscreen': return btn('Full screen', <Maximize2 />, () => window.dispatchEvent(new CustomEvent('mmm:fullplayer')));
    case 'time': return <TimeText />;
    case 'visualizer': return <Sprite id="bars" playing={p.playing} size="s" />;
    case 'sprite': return <Sprite id={ui.sprite} playing={p.playing} size={ui.spriteSize} />;
    default: return null;
  }
}

/** A row of buttons by name. */
export function ControlRow({ ids, onExtras, className, bar }) {
  return <div className={cx('pc-row', className)}>{ids.map((id) => <Control key={id} id={id} onExtras={onExtras} bar={bar} />)}</div>;
}
