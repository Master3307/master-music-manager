import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const { sanitize, sanitizeItem } = await import('../server/src/queues.js');
const { isInside } = await import('../server/src/storage.js');

test('a saved queue keeps only plain fields, cut to size', () => {
  const s = sanitizeItem({ id: 'l:1', title: 'x'.repeat(1000), artist: 'A', evil: '<script>', pid: 'p', duration: '12', radio: 'javascript:alert(1)', coverArt: 5 });
  assert.equal(s.title.length, 300);
  assert.equal(s.evil, undefined);
  assert.equal(s.radio, undefined); // only http(s) streams
  assert.equal(s.duration, 12);
  assert.equal(sanitizeItem(null), null);
  assert.equal(sanitizeItem({ title: 'no id' }), null);
});

test('a long queue is cut to a window around the song being played', () => {
  const items = Array.from({ length: 2000 }, (_, i) => ({ id: `l:${i}`, title: String(i) }));
  const { items: kept, index } = sanitize(items, 1500);
  assert.equal(kept.length, 500);
  assert.equal(kept[index].id, 'l:1500');
  assert.deepEqual(sanitize('nope', 5), { items: [], index: 0 });
});

test('a delete can never point outside the library', () => {
  assert.ok(isInside('/music/.originals', '/music'));
  assert.ok(!isInside('/music', '/music'));
  assert.ok(!isInside('/music/../etc', '/music'));
  assert.ok(!isInside('/musical/.originals', '/music'));
});
