import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { writeMidi } from 'midi-file';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-midi-${process.pid}`;
const midi = await import('../server/src/midi.js');

const song = () => {
  const ev = [{ deltaTime: 0, type: 'trackName', text: 'Tune' }, { deltaTime: 0, type: 'setTempo', microsecondsPerBeat: 500000 }];
  for (const n of [60, 64, 67]) ev.push({ deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: n, velocity: 90 }, { deltaTime: 480, type: 'noteOff', channel: 0, noteNumber: n, velocity: 0 });
  ev.push({ deltaTime: 0, type: 'endOfTrack' });
  return Buffer.from(writeMidi({ header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks: [ev] }));
};

test('a MIDI file reports its length, notes and title', () => {
  const a = midi.analyse(song());
  assert.equal(a.duration, 1.5);
  assert.equal(a.notes, 3);
  assert.equal(a.tags.title, 'Tune');
  assert.equal(a.tempo, 120);
});

test('edits: delete, move, add, transpose and tempo all land in the new file', () => {
  const out = midi.edit(song(), [{ type: 'deleteNote', id: '0:0' }, { type: 'editNote', id: '0:1', note: 70 }, { type: 'addNote', track: 0, note: 50, tick: 0, duration: 960 }, { type: 'transpose', semitones: 2 }, { type: 'tempo', scale: 2 }]);
  const n = midi.notesOf(out).notes.map((x) => [x.note, x.tick, x.duration]);
  assert.deepEqual(new Set(n.map((x) => x[0])), new Set([52, 72, 69]));
  assert.equal(midi.analyse(out).tempo, 240);
  assert.throws(() => midi.edit(song(), [{ type: 'deleteNote', id: '0:9' }]), /No note/);
  assert.throws(() => midi.edit(song(), [{ type: 'tempo', scale: 0 }]), /between/);
});

test('same music gives the same fingerprint, whatever the tags say', () => {
  fs.mkdirSync(process.env.MMM_DATA_DIR, { recursive: true });
  const a = `${process.env.MMM_DATA_DIR}/a.mid`;
  const b = `${process.env.MMM_DATA_DIR}/b.mid`;
  fs.writeFileSync(a, song());
  fs.writeFileSync(b, song());
  midi.writeTags(b, { tags: { title: 'Other', artist: 'Someone' } });
  assert.equal(midi.contentHash(a), midi.contentHash(b));
  assert.equal(midi.read(b).tags.artist, 'Someone');
  fs.writeFileSync(b, midi.edit(song(), [{ type: 'transpose', semitones: 1 }]));
  assert.notEqual(midi.contentHash(a), midi.contentHash(b));
});

test('only real soundfonts with safe names are accepted', () => {
  assert.ok(midi.isSoundfont(Buffer.from('RIFF\0\0\0\0sfbk')));
  assert.ok(!midi.isSoundfont(Buffer.from('RIFF\0\0\0\0WAVE')));
  assert.throws(() => midi.customPath('../x.sf2'), /Soundfont names/);
  assert.throws(() => midi.customPath('x.exe'), /Soundfont names/);
  assert.ok(midi.customPath('My Font (2).sf2').endsWith('My Font (2).sf2'));
});

test('lyrics and comments are kept in the file; a cover is refused', () => {
  const f = `${process.env.MMM_DATA_DIR}/t.mid`;
  fs.writeFileSync(f, song());
  midi.writeTags(f, { tags: {}, lyrics: [{ text: 'la la' }], comments: [{ text: 'hello' }] });
  const t = midi.read(f).tags;
  assert.equal(t.lyrics, 'la la');
  assert.equal(t.comment, 'hello');
  assert.throws(() => midi.writeTags(f, { tags: {}, cover: { data: Buffer.alloc(3) } }), /cover/);
  assert.ok(!fs.readdirSync(process.env.MMM_DATA_DIR).some((n) => n.endsWith('.tmp')), 'no leftover temp file');
});

test('the render cache drops what is over the size limit, oldest first, and what is too old', () => {
  const dir = `${process.env.MMM_DATA_DIR}/cache/midi`;
  const mk = (name, daysAgo) => {
    fs.writeFileSync(`${dir}/${name}.flac`, Buffer.alloc(1000));
    const t = new Date(Date.now() - daysAgo * 86400e3);
    fs.utimesSync(`${dir}/${name}.flac`, t, t);
  };
  mk('old', 40);
  mk('a', 3);
  mk('b', 2);
  mk('c', 1);
  midi.pruneCache(2500);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.flac')).sort(), ['b.flac', 'c.flac']);
});
