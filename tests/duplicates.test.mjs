import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const { missingFrom, quality, similarity } = await import('../server/src/library/duplicates.js');

test('a merge only brings in what the kept copy lacks', () => {
  const keep = { title: 'Feather', artist: 'Nujabes', album: '', year: null, genre: [], path: 'a.mp3' };
  const old = { title: 'Feather (old tags)', artist: 'Someone', album: 'Modal Soul', year: 2005, genre: ['Hip-Hop'], path: 'b.mp3', bitrate: 128 };
  assert.deepEqual(missingFrom(keep, [old]), { album: 'Modal Soul', year: 2005, genre: ['Hip-Hop'] });
});

test('lossless and higher bitrate win; a remix is not a duplicate', () => {
  assert.ok(quality({ lossless: true, filename: 'a.flac' }) > quality({ bitrate: 320, filename: 'a.mp3' }));
  assert.ok(quality({ bitrate: 320, filename: 'a.mp3' }) > quality({ bitrate: 128, filename: 'a.mp3' }));
  assert.ok(similarity({ title: 'Song', artist: 'A', duration: 200 }, { title: 'Song (Remix)', artist: 'A', duration: 200 }).score < 75);
  assert.ok(similarity({ title: 'Song', artist: 'A', duration: 200 }, { title: 'Song', artist: 'A', duration: 201 }).score >= 75);
});

const { pickDuplicate } = await import('../server/src/library/duplicates.js');
const song = (o) => ({ id: 1, title: 'Feather', artist: 'Nujabes', album: 'Modal Soul', duration: 204, ...o });

test('an incoming song matches the library copy of the same song', () => {
  const hit = pickDuplicate([song({})], { title: 'Feather', artist: 'Nujabes', album: 'Modal Soul' }, 204);
  assert.equal(hit.track.id, 1);
});

test('a copy that was merged away (no longer in the library) never matches again', () => {
  const trashed = song({ id: 1 });
  const kept = song({ id: 2 });
  const exists = (c) => c.id !== 1;
  assert.equal(pickDuplicate([trashed, kept], { title: 'Feather', artist: 'Nujabes' }, 204, { exists }).track.id, 2);
  assert.equal(pickDuplicate([trashed], { title: 'Feather', artist: 'Nujabes' }, 204, { exists }), null);
});

test('the same song on a different album is a different release, not a duplicate', () => {
  const hits = pickDuplicate([song({ album: 'Modal Soul' })], { title: 'Feather', artist: 'Nujabes', album: 'Greatest Hits' }, 204);
  assert.equal(hits, null);
  // A guessed album (empty) does not count against it, and a remix or another length still isn't a duplicate.
  assert.ok(pickDuplicate([song({})], { title: 'Feather', artist: 'Nujabes', album: '' }, 204));
  assert.equal(pickDuplicate([song({})], { title: 'Feather (Remix)', artist: 'Nujabes' }, 204), null);
  assert.equal(pickDuplicate([song({})], { title: 'Feather', artist: 'Nujabes' }, 420), null);
});
