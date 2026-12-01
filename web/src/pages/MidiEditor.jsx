import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Undo2, Redo2, Save, Copy, Play, Trash2, ArrowUp, ArrowDown, ChevronsUp, ChevronsDown, Eye, EyeOff } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { usePlayer } from '../lib/player.jsx';
import { get, post } from '../lib/api.js';
import { cx, fmtTime } from '../lib/util.js';
import { Loading, Notice, useConfirm } from '../components/ui.jsx';

const GM = 'Acoustic Grand Piano,Bright Acoustic Piano,Electric Grand Piano,Honky-tonk Piano,Electric Piano 1,Electric Piano 2,Harpsichord,Clavinet,Celesta,Glockenspiel,Music Box,Vibraphone,Marimba,Xylophone,Tubular Bells,Dulcimer,Drawbar Organ,Percussive Organ,Rock Organ,Church Organ,Reed Organ,Accordion,Harmonica,Tango Accordion,Nylon Guitar,Steel Guitar,Jazz Guitar,Clean Guitar,Muted Guitar,Overdriven Guitar,Distortion Guitar,Guitar Harmonics,Acoustic Bass,Finger Bass,Pick Bass,Fretless Bass,Slap Bass 1,Slap Bass 2,Synth Bass 1,Synth Bass 2,Violin,Viola,Cello,Contrabass,Tremolo Strings,Pizzicato Strings,Orchestral Harp,Timpani,String Ensemble 1,String Ensemble 2,Synth Strings 1,Synth Strings 2,Choir Aahs,Voice Oohs,Synth Voice,Orchestra Hit,Trumpet,Trombone,Tuba,Muted Trumpet,French Horn,Brass Section,Synth Brass 1,Synth Brass 2,Soprano Sax,Alto Sax,Tenor Sax,Baritone Sax,Oboe,English Horn,Bassoon,Clarinet,Piccolo,Flute,Recorder,Pan Flute,Blown Bottle,Shakuhachi,Whistle,Ocarina,Square Lead,Sawtooth Lead,Calliope Lead,Chiff Lead,Charang Lead,Voice Lead,Fifths Lead,Bass + Lead,New Age Pad,Warm Pad,Polysynth Pad,Choir Pad,Bowed Pad,Metallic Pad,Halo Pad,Sweep Pad,Rain,Soundtrack,Crystal,Atmosphere,Brightness,Goblins,Echoes,Sci-fi,Sitar,Banjo,Shamisen,Koto,Kalimba,Bagpipe,Fiddle,Shanai,Tinkle Bell,Agogo,Steel Drums,Woodblock,Taiko Drum,Melodic Tom,Synth Drum,Reverse Cymbal,Guitar Fret Noise,Breath Noise,Seashore,Bird Tweet,Telephone Ring,Helicopter,Applause,Gunshot'.split(',');
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const ROW = 12; // pixels per semitone
const KEYS = 46; // width of the piano keys on the left
const hue = (t) => (t * 67 + 200) % 360;
const GRIDS = [['1 beat', 1], ['1/2', 2], ['1/4', 4], ['1/8', 8]];
let uid = 0;

/** A piano roll: draw, move, resize and delete notes; change instruments; transpose; change tempo. */
export default function MidiEditor() {
  const { id } = useParams();
  const { pid, fail, toast } = useApp();
  const nav = useNavigate();
  const pl = usePlayer();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useLoad(() => get(`p/${pid}/midi/${id}`), [pid, id]);
  const [notes, setNotes] = useState(null);
  const [hist, setHist] = useState({ past: [], future: [] });
  const [sel, setSel] = useState(new Set());
  const [grid, setGrid] = useState(2);
  const [track, setTrack] = useState(0);
  const [hidden, setHidden] = useState(new Set());
  const [removed, setRemoved] = useState(new Set());
  const [programs, setPrograms] = useState({});
  const [tempo, setTempo] = useState(1);
  const [zoom, setZoom] = useState(60); // pixels per beat
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const cv = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    if (!data) return;
    setNotes(data.notes.map((n) => ({ ...n, key: uid++ })));
    setPrograms(data.programs);
    setHist({ past: [], future: [] });
    setSel(new Set());
    setRemoved(new Set());
    setHidden(new Set());
    setTempo(1);
    setTrack(0);
    // Open at the notes, not at empty space.
    requestAnimationFrame(() => {
      const hi = Math.max(...data.notes.map((n) => n.note), 72);
      if (box.current) box.current.scrollTop = (127 - hi) * ROW - 20;
    });
  }, [data]);

  const tpb = data?.ticksPerBeat || 480;
  const step = tpb / grid;
  const end = useMemo(() => Math.max(tpb * 16, ...(notes || []).map((n) => n.tick + n.duration)) + tpb * 4, [notes, tpb]);
  const w = (end / tpb) * zoom;
  const dirty = Boolean(hist.past.length || removed.size || tempo !== 1 || Object.keys(programs).some((k) => programs[k] !== data?.programs[k]));

  // History: every change goes through commit, so Undo is one step back.
  const commit = useCallback((next) => {
    setHist((h) => ({ past: [...h.past.slice(-100), notes], future: [] }));
    setNotes(next);
  }, [notes]);
  const undo = () => hist.past.length && (setHist({ past: hist.past.slice(0, -1), future: [notes, ...hist.future] }), setNotes(hist.past.at(-1)));
  const redo = () => hist.future.length && (setHist({ past: [...hist.past, notes], future: hist.future.slice(1) }), setNotes(hist.future[0]));

  // ---- drawing ----
  const draw = useCallback(() => {
    const c = cv.current;
    const b = box.current;
    if (!c || !b || !notes) return;
    const dpr = window.devicePixelRatio || 1;
    const vw = b.clientWidth;
    const vh = b.clientHeight;
    if (c.width !== vw * dpr || c.height !== vh * dpr) {
      c.width = vw * dpr;
      c.height = vh * dpr;
    }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const col = (n, d) => css.getPropertyValue(n).trim() || d;
    const line = col('--line', '#333');
    const fg = col('--fg', '#ddd');
    g.clearRect(0, 0, vw, vh);
    const sx = b.scrollLeft;
    const sy = b.scrollTop;
    // rows
    for (let n = 0; n < 128; n++) {
      const y = (127 - n) * ROW - sy;
      if (y < -ROW || y > vh) continue;
      g.fillStyle = BLACK.has(n % 12) ? 'rgba(128,128,128,.10)' : 'rgba(128,128,128,.03)';
      g.fillRect(KEYS, y, vw - KEYS, ROW);
      if (n % 12 === 0) {
        g.fillStyle = line;
        g.fillRect(KEYS, y + ROW - 1, vw - KEYS, 1);
      }
    }
    // beats and bars
    const first = Math.floor(sx / zoom);
    for (let beat = first; beat <= first + (vw - KEYS) / zoom + 1; beat++) {
      const x = KEYS + beat * zoom - sx;
      g.fillStyle = beat % 4 === 0 ? 'rgba(128,128,128,.45)' : 'rgba(128,128,128,.2)';
      g.fillRect(x, 0, 1, vh);
      if (beat % 4 === 0) {
        g.fillStyle = fg;
        g.globalAlpha = 0.6;
        g.font = '10px system-ui';
        g.fillText(String(beat / 4 + 1), x + 3, 10);
        g.globalAlpha = 1;
      }
    }
    // notes
    for (const n of notes) {
      if (hidden.has(n.track) || removed.has(n.track)) continue;
      const x = KEYS + (n.tick / tpb) * zoom - sx;
      const nw = Math.max(3, (n.duration / tpb) * zoom - 1);
      const y = (127 - n.note) * ROW - sy;
      if (x + nw < KEYS || x > vw || y < -ROW || y > vh) continue;
      const on = sel.has(n.key);
      g.fillStyle = `hsl(${hue(n.track)} ${on ? 90 : 60}% ${on ? 62 : 48}% / ${0.45 + (n.velocity / 127) * 0.55})`;
      g.fillRect(Math.max(x, KEYS), y + 1, nw - Math.max(0, KEYS - x), ROW - 2);
      if (on) {
        g.strokeStyle = fg;
        g.strokeRect(Math.max(x, KEYS) + 0.5, y + 1.5, nw - 1 - Math.max(0, KEYS - x), ROW - 3);
      }
    }
    // piano keys
    for (let n = 0; n < 128; n++) {
      const y = (127 - n) * ROW - sy;
      if (y < -ROW || y > vh) continue;
      g.fillStyle = BLACK.has(n % 12) ? '#222' : '#e8e8e8';
      g.fillRect(0, y, KEYS - 1, ROW - 1);
      if (n % 12 === 0) {
        g.fillStyle = '#555';
        g.font = '9px system-ui';
        g.fillText(`C${n / 12 - 1}`, 4, y + ROW - 3);
      }
    }
  }, [notes, sel, hidden, removed, zoom, tpb]);
  useEffect(() => {
    draw();
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [draw]);

  // ---- pointer ----
  const at = (e) => {
    const r = box.current.getBoundingClientRect();
    const x = e.clientX - r.left + box.current.scrollLeft - KEYS;
    const y = e.clientY - r.top + box.current.scrollTop;
    return { tick: (x / zoom) * tpb, note: 127 - Math.floor(y / ROW), inside: x >= 0 };
  };
  const hit = (p) => [...notes].reverse().find((n) => !hidden.has(n.track) && !removed.has(n.track) && n.note === p.note && p.tick >= n.tick && p.tick <= n.tick + n.duration);
  const down = (e) => {
    if (e.button !== 0) return;
    const p = at(e);
    if (!p.inside || p.note < 0 || p.note > 127) return;
    let n = hit(p);
    if (n) {
      const resize = p.tick > n.tick + n.duration - Math.min(n.duration / 2, (8 / zoom) * tpb);
      const keys = e.shiftKey ? new Set([...sel, n.key]) : sel.has(n.key) ? sel : new Set([n.key]);
      setSel(keys);
      drag.current = { mode: resize ? 'resize' : 'move', start: p, base: notes, keys, moved: false };
    } else {
      n = { key: uid++, id: null, track, channel: data.tracks[track]?.channels[0] ?? 0, note: p.note, tick: Math.max(0, Math.floor(p.tick / step) * step), duration: step, velocity: 90 };
      const next = [...notes, n];
      commit(next);
      setSel(new Set([n.key]));
      drag.current = { mode: 'resize', start: p, base: next, keys: new Set([n.key]), moved: false, fresh: true };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    const dt = Math.round((p.tick - d.start.tick) / step) * step;
    const dn = p.note - d.start.note;
    if (!dt && !dn && !d.moved) return;
    d.moved = true;
    setNotes(d.base.map((n) => (!d.keys.has(n.key) ? n : d.mode === 'move' ? { ...n, tick: Math.max(0, n.tick + dt), note: Math.min(127, Math.max(0, n.note + dn)) } : { ...n, duration: Math.max(step, n.duration + dt) })));
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved && !d.fresh) setHist((h) => ({ past: [...h.past.slice(-100), d.base], future: [] }));
  };

  const changeSel = (fn) => sel.size && commit(notes.map((n) => (sel.has(n.key) ? fn(n) : n)));
  const remove = () => sel.size && (commit(notes.filter((n) => !sel.has(n.key))), setSel(new Set()));
  const shift = (semi) => { const f = (n) => ({ ...n, note: Math.min(127, Math.max(0, n.note + semi)) }); sel.size ? changeSel(f) : commit(notes.map((n) => (n.channel === 9 ? n : f(n)))); };
  useEffect(() => {
    const k = (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); setSel(new Set(notes.map((n) => n.key))); }
      else if (e.key === 'ArrowUp' && sel.size) { e.preventDefault(); changeSel((n) => ({ ...n, note: Math.min(127, n.note + 1) })); }
      else if (e.key === 'ArrowDown' && sel.size) { e.preventDefault(); changeSel((n) => ({ ...n, note: Math.max(0, n.note - 1) })); }
      else if (e.key === 'ArrowRight' && sel.size) { e.preventDefault(); changeSel((n) => ({ ...n, tick: n.tick + step })); }
      else if (e.key === 'ArrowLeft' && sel.size) { e.preventDefault(); changeSel((n) => ({ ...n, tick: Math.max(0, n.tick - step) })); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // ---- saving ----
  const ops = () => {
    const orig = new Map(data.notes.map((n) => [n.id, n]));
    const out = [];
    const live = new Map(notes.filter((n) => n.id).map((n) => [n.id, n]));
    // Shifting the whole piece moves every note by the same amount: send that as ONE change, not one per note.
    const deltas = new Map();
    for (const [oid, o] of orig) if (live.has(oid) && o.channel !== 9) deltas.set(live.get(oid).note - o.note, (deltas.get(live.get(oid).note - o.note) || 0) + 1);
    const [shiftBy] = [...deltas].sort((a, b) => b[1] - a[1])[0] || [0];
    const whole = shiftBy !== 0 && deltas.get(shiftBy) > orig.size / 2 ? shiftBy : 0;
    if (whole) out.push({ type: 'transpose', semitones: whole });
    for (const [oid] of orig) if (!live.has(oid) && !removed.has(orig.get(oid).track)) out.push({ type: 'deleteNote', id: oid });
    for (const n of notes) {
      if (removed.has(n.track)) continue;
      if (!n.id) out.push({ type: 'addNote', track: n.track, channel: n.channel, note: n.note, tick: n.tick, duration: n.duration, velocity: n.velocity });
      else {
        const o = orig.get(n.id);
        const was = o.channel === 9 ? o.note : Math.min(127, Math.max(0, o.note + whole)); // where the whole-piece shift already put it
        if (was !== n.note || o.tick !== n.tick || o.duration !== n.duration || o.velocity !== n.velocity) out.push({ type: 'editNote', id: n.id, note: n.note, tick: n.tick, duration: n.duration, velocity: n.velocity });
      }
    }
    for (const [k, v] of Object.entries(programs)) if (v !== data.programs[k]) { const [t, c] = k.split(':').map(Number); if (!removed.has(t)) out.push({ type: 'program', track: t, channel: c, program: v }); }
    for (const t of removed) out.push({ type: 'removeTrack', track: t });
    if (tempo !== 1) out.push({ type: 'tempo', scale: tempo });
    return out;
  };
  const save = async (copy) => {
    const o = ops();
    if (!o.length) return toast('Nothing changed');
    setBusy(true);
    try {
      const r = await post(`p/${pid}/midi/${id}/edit`, { ops: o, copy });
      toast(copy ? 'Saved as a copy next to the original' : 'Saved (the old version is in the song’s history)', { kind: 'ok' });
      if (copy) nav(`/midi/${r.track.id}`, { replace: true });
      else reload();
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const preview = () => pl.playList([{ id: `l:${id}`, localId: Number(id), title: data.tags.title || 'MIDI' }], 0, pid);

  if (loading) return <Loading kind="page" />;
  if (error || !data) return <Notice kind="warn">{error?.message || 'Could not open this MIDI file.'}</Notice>;
  const sec = (t) => fmtTime(((t / tpb) * 60) / (data.tempo * tempo));
  return (
    <div className="col" style={{ gap: 12 }}>
      <div>
        <h1 className="page-title">{data.tags.title || 'MIDI editor'}</h1>
        <p className="muted" style={{ margin: 0 }}>{data.notes.length} notes · {data.tracks.length} tracks · {Math.round(data.tempo * tempo)} BPM · about {sec(end - tpb * 4)}</p>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn small" onClick={undo} disabled={!hist.past.length}><Undo2 /> Undo</button>
        <button className="btn small" onClick={redo} disabled={!hist.future.length}><Redo2 /> Redo</button>
        <span className="faint">Grid</span>
        <select className="select" value={grid} onChange={(e) => setGrid(Number(e.target.value))}>{GRIDS.map(([l, v]) => <option key={v} value={v}>{l}</option>)}</select>
        <span className="faint">Zoom</span>
        <input type="range" min="20" max="200" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        <span className="spacer" />
        <button className="btn small" onClick={() => shift(1)} title={sel.size ? 'Selected notes up a semitone' : 'Everything up a semitone'}><ArrowUp /> Semitone</button>
        <button className="btn small" onClick={() => shift(-1)}><ArrowDown /> Semitone</button>
        <button className="btn small" onClick={() => shift(12)}><ChevronsUp /> Octave</button>
        <button className="btn small" onClick={() => shift(-12)}><ChevronsDown /> Octave</button>
        <label className="row" style={{ gap: 6 }}>Tempo <select className="select" value={tempo} onChange={(e) => setTempo(Number(e.target.value))}>{[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map((v) => <option key={v} value={v}>×{v}</option>)}</select></label>
        {sel.size > 0 && <><label className="row" style={{ gap: 6 }}>Loudness <input type="range" min="1" max="127" value={[...notes].find((n) => sel.has(n.key))?.velocity || 90} onChange={(e) => changeSel((n) => ({ ...n, velocity: Number(e.target.value) }))} /></label><button className="btn small danger" onClick={remove}><Trash2 /> Delete {sel.size}</button></>}
      </div>
      <div ref={box} onScroll={draw} style={{ position: 'relative', height: 'min(58vh, 640px)', overflow: 'auto', border: '1px solid var(--line)', borderRadius: 12, touchAction: 'none' }}>
        <div style={{ width: w + KEYS, height: 128 * ROW }} />
        <canvas ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} style={{ position: 'sticky', top: 0, left: 0, marginTop: '-100%', display: 'block', width: '100%', height: '100%', cursor: 'crosshair' }} aria-label="Piano roll. Click empty space to add a note, drag a note to move it, drag its right end to resize it, Delete removes the selected notes." />
      </div>
      <div className="col" style={{ gap: 6 }}>
        {data.tracks.map((t, i) => !removed.has(i) && (
          <div key={i} className={cx('panel row', track === i && 'active')} style={{ gap: 10, padding: '6px 10px', opacity: hidden.has(i) ? 0.5 : 1 }}>
            <input type="radio" name="trk" checked={track === i} onChange={() => setTrack(i)} aria-label={`Draw on track ${i + 1}`} />
            <span style={{ width: 10, height: 10, borderRadius: 3, background: `hsl(${hue(i)} 60% 48%)` }} />
            <b className="grow ellipsis">{t.name || `Track ${i + 1}`} <small className="faint">{t.notes} notes{t.channels[0] === 9 ? ' · drums' : ''}</small></b>
            {t.channels.length > 0 && t.channels[0] !== 9 && (
              <select className="select" value={programs[`${i}:${t.channels[0]}`] ?? 0} onChange={(e) => setPrograms({ ...programs, [`${i}:${t.channels[0]}`]: Number(e.target.value) })} aria-label="Instrument">
                {GM.map((g, n) => <option key={g} value={n}>{n + 1}. {g}</option>)}
              </select>
            )}
            <button className="btn icon small ghost" onClick={() => setHidden((h) => { const n = new Set(h); n.has(i) ? n.delete(i) : n.add(i); return n; })} aria-label={hidden.has(i) ? 'Show track' : 'Hide track'}>{hidden.has(i) ? <EyeOff /> : <Eye />}</button>
            <button className="btn icon small ghost" onClick={async () => { if (await confirm({ title: `Remove “${t.name || `Track ${i + 1}`}”?`, body: 'Its notes go when you save.', confirm: 'Remove', danger: true })) setRemoved(new Set([...removed, i])); }} aria-label="Remove track"><Trash2 /></button>
          </div>
        ))}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn" onClick={preview}><Play /> Play the saved version</button>
        <span className="spacer" />
        <button className="btn" disabled={!dirty || busy} onClick={() => save(true)}><Copy /> Save as copy</button>
        <button className="btn primary" disabled={!dirty || busy} onClick={() => save(false)}><Save /> Save</button>
      </div>
    </div>
  );
}
