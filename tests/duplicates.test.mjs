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
