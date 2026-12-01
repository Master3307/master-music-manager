// MIDI files as first-class songs. A .mid has no sound of its own, so it is played by rendering it with FluidSynth
// and a soundfont; the rendered audio is cached and is what the player streams and what song recognition listens to.
// Tags live inside the file (track name, copyright and "mmm:key=value" text events), so they survive moves and copies.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseMidi, writeMidi } from 'midi-file';
import { PATHS } from './config.js';
import { httpError } from './lib/http.js';
import { open as openUrl } from './lib/net.js';

const exec = promisify(execFile);
export const MIDI_EXT = new Set(['mid', 'midi', 'kar']);
export const isMidi = (file) => MIDI_EXT.has(path.extname(file).slice(1).toLowerCase());

const CUSTOM = path.join(PATHS.data, 'soundfonts');
const CACHE = path.join(PATHS.cache, 'midi');
const SYSTEM = [process.env.MMM_SOUNDFONTS_DIR, '/usr/share/soundfonts', '/usr/share/sounds/sf2', '/usr/share/sounds/sf3', '/usr/local/share/soundfonts'].filter(Boolean);
const SF_EXT = /\.(sf2|sf3)$/i;
fs.mkdirSync(CUSTOM, { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });

/** Write to a side file and rename it over the original, so a crash never leaves half a file. */
export function writeAtomic(file, buf) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}

// ---------- reading ----------
const text = (e) => (typeof e.text === 'string' ? e.text.replace(/\0+$/, '').trim() : '');

/** Everything the app needs from the bytes: length, tracks (name, instrument, notes) and the tags written into it. */
export function analyse(buf) {
  const m = parseMidi(buf);
  const tpb = m.header.ticksPerBeat || 480;
  // One tempo map for the whole file (format 1 keeps it in track 0, but any track may carry it).
  const tempos = [{ tick: 0, us: 500000 }];
  m.tracks.forEach((tr) => {
    let t = 0;
    for (const e of tr) {
      t += e.deltaTime;
      if (e.type === 'setTempo') tempos.push({ tick: t, us: e.microsecondsPerBeat });
    }
  });
  tempos.sort((a, b) => a.tick - b.tick);
  const seconds = (tick) => {
    let s = 0;
    let last = 0;
    let us = 500000;
    for (const t of tempos) {
      if (t.tick > tick) break;
      s += ((t.tick - last) * us) / tpb / 1e6;
      last = t.tick;
      us = t.us;
    }
    return s + ((tick - last) * us) / tpb / 1e6;
  };
  const tags = {};
  const tracks = [];
  let end = 0;
  m.tracks.forEach((tr, i) => {
    let t = 0;
    const info = { index: i, name: '', programs: new Set(), channels: new Set(), notes: 0, lowest: 127, highest: 0 };
    for (const e of tr) {
      t += e.deltaTime;
      if (e.type === 'trackName') info.name ||= text(e);
      else if (e.type === 'copyrightNotice' && i === 0) tags.copyright = text(e);
      else if (e.type === 'text' && /^mmm:[a-z_]+=/.test(text(e))) {
        const [k, ...v] = text(e).slice(4).split('=');
        tags[k] = v.join('=');
      } else if (e.type === 'programChange') info.programs.add(e.programNumber);
      else if (e.type === 'noteOn' && e.velocity > 0) {
        info.notes++;
        info.channels.add(e.channel);
        info.lowest = Math.min(info.lowest, e.noteNumber);
        info.highest = Math.max(info.highest, e.noteNumber);
      }
    }
    end = Math.max(end, t);
    tracks.push({ ...info, programs: [...info.programs], channels: [...info.channels] });
  });
  const title = m.tracks[0]?.find((e) => e.type === 'trackName');
  if (title && !tags.title) tags.title = text(title);
  return { tags, duration: seconds(end), tracks, format: m.header.format, ticksPerBeat: tpb, notes: tracks.reduce((n, t) => n + t.notes, 0), tempo: Math.round(60e6 / tempos.filter((t) => t.tick === 0).at(-1).us) }; // the last tempo set at the start wins, like in a player
}

/** What tags.read returns for any other format, so a MIDI file is indexed like a song. */
export function read(file) {
  const a = analyse(fs.readFileSync(file));
  const tags = { genre: 'MIDI', ...a.tags };
  if (!a.tags.title) delete tags.title;
  return {
    tags,
    custom: {},
    lyrics: [],
    comments: [],
    pictures: [],
    hasCover: false,
    info: { duration: a.duration, bitrate: null, sampleRate: null, channels: null, bits: null, codec: 'MIDI', container: 'MIDI', lossless: false, tagTypes: ['MIDI'] },
  };
}

/** Write tags into the file itself: title as the track name, the rest as text events at the start of track 0. */
export function writeTags(file, edit) {
  if (edit.cover) throw httpError(400, 'A MIDI file cannot hold a cover picture');
  // Lyrics and comments are kept as text too (custom tags have no place in a MIDI file and are left out).
  edit = { ...edit, tags: { ...edit.tags } };
  if (edit.lyrics) edit.tags.lyrics = edit.lyrics.map((l) => l.text).filter(Boolean).join('\n');
  if (edit.comments) edit.tags.comment = edit.comments.map((c) => c.text).filter(Boolean).join('\n');
  const m = parseMidi(fs.readFileSync(file));
  const t0 = (m.tracks[0] ||= [{ deltaTime: 0, type: 'endOfTrack' }]);
  const keep = t0.filter((e) => !(e.type === 'text' && /^mmm:[a-z_]+=/.test(text(e))));
  const put = [];
  for (const [k, v] of Object.entries(edit.tags || {})) {
    const val = Array.isArray(v) ? v.join('; ') : v == null ? '' : String(v);
    if (k === 'title') {
      const i = keep.findIndex((e) => e.type === 'trackName');
      if (i >= 0) keep.splice(i, 1);
      if (val) put.unshift({ deltaTime: 0, type: 'trackName', text: val });
    } else if (/^[a-z_]+$/.test(k) && val && k !== 'genre') put.push({ deltaTime: 0, type: 'text', text: `mmm:${k}=${val}` });
    else if (k === 'genre' && val && val !== 'MIDI') put.push({ deltaTime: 0, type: 'text', text: `mmm:genre=${val}` });
  }
  // Keep tags the edit does not mention.
  const old = analyse(fs.readFileSync(file)).tags;
  for (const [k, v] of Object.entries(old)) if (!['title', 'copyright'].includes(k) && !(k in (edit.tags || {}))) put.push({ deltaTime: 0, type: 'text', text: `mmm:${k}=${v}` });
  m.tracks[0] = [...put, ...keep];
  writeAtomic(file, Buffer.from(writeMidi(m)));
  return { method: 'midi' };
}

/** Same music, same hash: the notes and controls only, so tags and text don't matter (used to find duplicates). */
export function contentHash(file) {
  const m = parseMidi(fs.readFileSync(file));
  const h = crypto.createHash('md5');
  h.update(`${m.header.ticksPerBeat}`);
  for (const tr of m.tracks) for (const e of tr) if (!['text', 'trackName', 'copyrightNotice', 'lyrics', 'marker', 'cuePoint', 'instrumentName', 'endOfTrack'].includes(e.type)) h.update(JSON.stringify(e));
  return h.digest('hex');
}

// ---------- editing ----------
/** The notes for the piano roll, in ticks. A note's id is "track:n" (n-th note-on of that track), stable until it is edited. */
export function notesOf(buf) {
  const m = parseMidi(buf);
  const notes = [];
  const programs = {};
  m.tracks.forEach((tr, ti) => {
    let t = 0;
    let n = 0;
    const open = new Map();
    for (const e of tr) {
      t += e.deltaTime;
      if (e.type === 'programChange') programs[`${ti}:${e.channel}`] ??= e.programNumber;
      else if (e.type === 'noteOn' && e.velocity > 0) {
        const note = { id: `${ti}:${n++}`, track: ti, channel: e.channel, note: e.noteNumber, tick: t, duration: 0, velocity: e.velocity };
        const k = `${e.channel}:${e.noteNumber}`;
        (open.get(k) || open.set(k, []).get(k)).push(note);
        notes.push(note);
      } else if (e.type === 'noteOff' || e.type === 'noteOn') {
        const note = open.get(`${e.channel}:${e.noteNumber}`)?.shift();
        if (note) note.duration = Math.max(1, t - note.tick);
      }
    }
  });
  for (const n of notes) if (!n.duration) n.duration = 1;
  return { notes, programs, ticksPerBeat: m.header.ticksPerBeat || 480 };
}

/** Apply edits and return the new file. ops: addNote, editNote, deleteNote, transpose, tempo, program, removeTrack. */
export function edit(buf, ops) {
  const m = parseMidi(buf);
  // Work on absolute ticks, with the notes of each track as objects that can be changed.
  const tracks = m.tracks.map((tr) => {
    let t = 0;
    let n = 0;
    const open = new Map();
    const evs = [];
    for (const e of tr) {
      t += e.deltaTime;
      if (e.type === 'endOfTrack') continue;
      if (e.type === 'noteOn' && e.velocity > 0) {
        const note = { kind: 'note', id: n++, channel: e.channel, note: e.noteNumber, tick: t, duration: 1, velocity: e.velocity };
        (open.get(`${e.channel}:${e.noteNumber}`) || open.set(`${e.channel}:${e.noteNumber}`, []).get(`${e.channel}:${e.noteNumber}`)).push(note);
        evs.push(note);
      } else if (e.type === 'noteOff' || e.type === 'noteOn') {
        const note = open.get(`${e.channel}:${e.noteNumber}`)?.shift();
        if (note) note.duration = Math.max(1, t - note.tick);
      } else evs.push({ kind: 'event', tick: t, e });
    }
    return evs;
  });
  const dead = new Set();
  for (const op of ops) {
    if (op.type === 'addNote') {
      const tr = tracks[op.track] ?? (tracks[op.track] = []);
      tr.push({ kind: 'note', id: -1, channel: op.channel ?? 0, note: clamp(op.note, 0, 127), tick: Math.max(0, op.tick | 0), duration: Math.max(1, op.duration | 0), velocity: clamp(op.velocity ?? 90, 1, 127) });
    } else if (op.type === 'editNote' || op.type === 'deleteNote') {
      const [ti, id] = String(op.id).split(':').map(Number);
      const n = tracks[ti]?.find((x) => x.kind === 'note' && x.id === id);
      if (!n) throw httpError(400, `No note ${op.id}`);
      if (op.type === 'deleteNote') n.gone = true;
      else for (const k of ['note', 'tick', 'duration', 'velocity']) if (op[k] != null) n[k] = clamp(Math.round(op[k]), k === 'duration' ? 1 : 0, k === 'note' ? 127 : k === 'velocity' ? 127 : 1e9);
    } else if (op.type === 'transpose') {
      for (const [ti, tr] of tracks.entries()) if (op.track == null || op.track === ti) for (const n of tr) if (n.kind === 'note' && n.channel !== 9) n.note = clamp(n.note + (op.semitones | 0), 0, 127);
    } else if (op.type === 'tempo') {
      const k = Number(op.scale);
      if (!(k > 0.1 && k < 10)) throw httpError(400, 'Tempo change must be between 0.1 and 10 times');
      for (const tr of tracks) for (const e of tr) if (e.kind === 'event' && e.e.type === 'setTempo') e.e = { ...e.e, microsecondsPerBeat: Math.round(e.e.microsecondsPerBeat / k) };
      if (!tracks.some((tr) => tr.some((e) => e.kind === 'event' && e.e.type === 'setTempo'))) (tracks[0] ||= []).unshift({ kind: 'event', tick: 0, e: { type: 'setTempo', microsecondsPerBeat: Math.round(500000 / k) } });
    } else if (op.type === 'program') {
      const tr = tracks[op.track];
      if (!tr) throw httpError(400, 'No such track');
      const ch = op.channel ?? 0;
      for (let i = tr.length - 1; i >= 0; i--) if (tr[i].kind === 'event' && tr[i].e.type === 'programChange' && tr[i].e.channel === ch && tr[i].tick === 0) tr.splice(i, 1);
      tr.unshift({ kind: 'event', tick: 0, e: { type: 'programChange', channel: ch, programNumber: clamp(op.program, 0, 127) } });
    } else if (op.type === 'removeTrack') dead.add(op.track);
    else throw httpError(400, `Unknown change: ${op.type}`);
  }
  const rebuilt = tracks
    .map((tr, i) => (dead.has(i) ? null : tr))
    .filter(Boolean)
    .map((tr) => {
      const flat = [];
      for (const x of tr) {
        if (x.kind === 'event') flat.push({ tick: x.tick, order: x.e.type === 'trackName' || x.e.type === 'setTempo' ? 0 : 1, e: x.e });
        else if (!x.gone) {
          flat.push({ tick: x.tick, order: 2, e: { type: 'noteOn', channel: x.channel, noteNumber: x.note, velocity: x.velocity } });
          flat.push({ tick: x.tick + x.duration, order: -1, e: { type: 'noteOff', channel: x.channel, noteNumber: x.note, velocity: 0 } });
        }
      }
      flat.sort((a, b) => a.tick - b.tick || a.order - b.order);
      let last = 0;
      const out = flat.map((f) => {
        const d = { ...f.e, deltaTime: f.tick - last };
        last = f.tick;
        return d;
      });
      out.push({ deltaTime: 0, type: 'endOfTrack' });
      return out;
    });
  return Buffer.from(writeMidi({ header: { ...m.header, numTracks: rebuilt.length }, tracks: rebuilt }));
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v) || 0));

// ---------- soundfonts ----------
/** Included (found on this computer) and custom (uploaded by an admin, for everyone) soundfonts. */
export function soundfonts() {
  const out = [];
  const add = (dir, kind) => {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => SF_EXT.test(n));
    } catch {}
    for (const n of names) {
      const full = path.join(dir, n);
      if (kind === 'included' && out.some((s) => s.name === n)) continue;
      out.push({ id: `${kind}:${n}`, name: n.replace(SF_EXT, ''), file: n, kind, size: fs.statSync(full).size, path: full });
    }
  };
  for (const d of SYSTEM) add(d, 'included');
  add(CUSTOM, 'custom');
  return out;
}
export const soundfontList = () => soundfonts().map(({ path: _p, ...s }) => s);
export function soundfont(id) {
  const all = soundfonts();
  return all.find((s) => s.id === id) || all.find((s) => /GM/i.test(s.name)) || all[0] || null;
}
const SAFE_NAME = /^[\w][\w .()-]{0,100}\.(sf2|sf3)$/i;
/** A soundfont is a RIFF file of type "sfbk". Checked on the file's first bytes, never on its name. */
export function isSoundfont(head) {
  return head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'sfbk';
}
export function customPath(name) {
  if (!SAFE_NAME.test(name)) throw httpError(400, 'Soundfont names are letters, digits, spaces and . _ - ( ) and end in .sf2 or .sf3');
  return path.join(CUSTOM, name);
}
export function removeSoundfont(name) {
  const p = customPath(name);
  if (!fs.existsSync(p)) throw httpError(404, 'No such soundfont');
  fs.rmSync(p);
}

// ---------- getting a soundfont ----------
/** Soundfonts that can be downloaded with a click: free to use and share (see each licence). */
export const DOWNLOADABLE = [
  { id: 'generaluser', name: 'GeneralUser GS', file: 'GeneralUser-GS.sf2', size: 32319396, url: 'https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/GeneralUser-GS.sf2', note: 'A small, good General MIDI soundfont by S. Christian Collins. Free for any use.' },
];
export const downloadable = () => DOWNLOADABLE.map(({ url: _u, ...d }) => ({ ...d, installed: soundfonts().some((x) => x.file === d.file) }));

/** Download one of DOWNLOADABLE into the soundfonts folder (checked to be a soundfont before it is kept). `onProgress(0..1)`. */
export async function downloadSoundfont(id, onProgress = () => {}) {
  const d = DOWNLOADABLE.find((x) => x.id === id);
  if (!d) throw httpError(404, 'No such soundfont to download');
  const dest = customPath(d.file);
  const tmp = `${dest}.part`;
  let url = d.url;
  let res;
  for (let hop = 0; hop < 5; hop++) {
    res = await openUrl(url, { timeout: 30000 });
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, url).href;
      continue;
    }
    break;
  }
  if (res.statusCode !== 200) {
    res.destroy();
    throw httpError(502, `The download site answered ${res.statusCode}`);
  }
  const total = Number(res.headers['content-length']) || d.size;
  let got = 0;
  let head = Buffer.alloc(0);
  const out = fs.createWriteStream(tmp);
  try {
    for await (const chunk of res) {
      if (head.length < 12) head = Buffer.concat([head, chunk]).subarray(0, 12);
      got += chunk.length;
      if (got > 600 * 1024 * 1024) throw httpError(413, 'That is bigger than a soundfont can be');
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      onProgress(Math.min(1, got / total));
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    if (!isSoundfont(head)) throw httpError(502, 'What came back is not a soundfont');
    fs.renameSync(tmp, dest);
  } catch (e) {
    out.destroy();
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return { file: d.file, size: got };
}

// ---------- rendering ----------
const inflight = new Map();
// At most two renders at once: each one is a CPU-heavy FluidSynth run.
const waiting = [];
let running = 0;
const slot = () => (running < 2 ? (running++, Promise.resolve()) : new Promise((r) => waiting.push(r)));
const release = () => (waiting.length ? waiting.shift()() : running--);

/** Keep the render cache bounded: nothing older than 30 days, and no more than 2 GB (oldest go first). */
export function pruneCache(maxBytes = 2 * 1024 ** 3, maxAgeMs = 30 * 86400e3) {
  const files = fs.readdirSync(CACHE).filter((n) => n.endsWith('.m4a') && !n.endsWith('.part.m4a')).map((n) => ({ f: path.join(CACHE, n), ...fs.statSync(path.join(CACHE, n)) })).sort((a, b) => a.atimeMs - b.atimeMs);
  let total = files.reduce((n, x) => n + x.size, 0);
  for (const x of files) if (total > maxBytes || Date.now() - x.atimeMs > maxAgeMs) {
    fs.rmSync(x.f, { force: true });
    total -= x.size;
  }
}

/** The rendered audio of a MIDI file for a soundfont: a cached AAC file (about a fifth the size of FLAC and playable in every browser). */
export async function render(file, sfId) {
  const sf = soundfont(sfId);
  if (!sf) throw httpError(424, 'There is no soundfont. Install one (for example fluid-soundfont) or ask an admin to upload one in Settings → MIDI.');
  const st = fs.statSync(file);
  const key = crypto.createHash('sha256').update(`${file}|${st.size}|${st.mtimeMs}|${sf.id}|${sf.size}`).digest('hex').slice(0, 32);
  const out = path.join(CACHE, `${key}.m4a`);
  if (fs.existsSync(out)) {
    fs.utimesSync(out, new Date(), fs.statSync(out).mtime); // "last used", for the pruning
    return out;
  }
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    await slot();
    const tmp = `${out}.${process.pid}.wav`;
    try {
      await exec('fluidsynth', ['-ni', '-q', '-g', '0.8', '-r', '44100', '-F', tmp, sf.path, file], { timeout: 180000 });
      await exec('ffmpeg', ['-v', 'error', '-y', '-i', tmp, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', `${out}.part.m4a`], { timeout: 180000 });
      fs.renameSync(`${out}.part.m4a`, out);
      try {
        pruneCache();
      } catch {}
      return out;
    } catch (e) {
      throw e.code === 'ENOENT' ? httpError(424, 'FluidSynth is not installed, so MIDI files cannot be played. Install it (for example: pacman -S fluidsynth).') : httpError(500, `Could not render the MIDI file: ${String(e.stderr || e.message).slice(0, 200)}`);
    } finally {
      fs.rmSync(tmp, { force: true });
      release();
    }
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}
/** The file to give anything that needs to hear it (the player, recognition): the render for MIDI, else the file itself. */
export const playable = (file, sfId) => (isMidi(file) ? render(file, sfId) : file);
