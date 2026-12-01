import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-cap-${process.pid}`;
const { verdict } = await import('../server/src/radioCapture.js');
const { parseAnnounced } = await import('../server/src/radioLog.js');

test('announced titles are split into artist and title, and tidied', () => {
  assert.deepEqual(parseAnnounced('Snap! - Do You See The Light'), { artist: 'Snap!', title: 'Do You See The Light' });
  assert.deepEqual(parseAnnounced('Just A Jingle'), { artist: null, title: 'Just A Jingle' });
  assert.equal(parseAnnounced('A - B - C').title, 'B - C');
  assert.deepEqual(parseAnnounced(''), { artist: null, title: '' });
});

test('the recognizer is compared with what the station said', () => {
  const said = { artist: 'Snap!', title: 'Do You See The Light' };
  assert.equal(verdict(said, { artist: 'Snap!', title: 'Do You See the Light (Looking for Mary)' }), 'agrees');
  assert.equal(verdict(said, { artist: 'Snap', title: 'Do You See The Light' }), 'agrees');
  assert.equal(verdict(said, { artist: 'Haddaway', title: 'What Is Love' }), 'differs');
  assert.equal(verdict(said, { artist: 'Snap!', title: 'Rhythm Is A Dancer' }), 'differs');
  assert.equal(verdict(said, null), 'not-found');
  assert.equal(verdict({ artist: null, title: null }, { artist: 'X', title: 'Y' }), 'unknown');
  assert.equal(verdict({ artist: 'Alpha feat. Beta', title: 'Tune' }, { artist: 'Alpha', title: 'Tune' }), 'agrees');
});
