import { test } from 'node:test';
import assert from 'node:assert/strict';
const { fmtT, parseT, parseHash, withHash, slug, canonicalPath } = await import('../web/src/lib/links.js');

test('times read and write the same way', () => {
  assert.equal(fmtT(83), '1:23');
  assert.equal(fmtT(3723), '1:02:03');
  assert.equal(fmtT(-5), '0:00');
  for (const [text, sec] of [['83', 83], ['1:23', 83], ['1:02:03', 3723], ['1m23s', 83], ['1h2m3s', 3723], ['2m', 120]]) assert.equal(parseT(text), sec, text);
  for (const bad of ['', 'abc', '1:', '1:2:3:4', '-3']) assert.equal(parseT(bad), null, bad);
});

test('the hash holds what is playing, how far in and the queue, and keeps other keys', () => {
  const h = withHash('', { now: 'l:42', t: 83, queue: 'Kd3x9QpV2m' });
  assert.equal(h, '#now=l:42&t=1:23&queue=Kd3x9QpV2m');
  const p = parseHash(h);
  assert.deepEqual([p.now, p.t, p.queue], ['l:42', 83, 'Kd3x9QpV2m']);
  assert.equal(withHash('#song=17&foo=bar', { now: 'x', t: 5 }), '#now=x&t=0:05&song=17&foo=bar');
  assert.equal(withHash('#now=x&t=1:00&queue=q&foo=bar', { now: null, queue: null }), '#foo=bar');
  assert.equal(withHash('#now=x', { now: null }), '');
});

test('a time without a song is dropped, and broken or hostile hashes are harmless', () => {
  assert.equal(withHash('', { t: 30 }), '');
  const broken = parseHash('#now=%E0%A4%A');
  assert.deepEqual([broken.now, broken.t, broken.queue, broken.song, Object.keys(broken.other)], [null, null, null, null, []]);
  assert.equal(parseHash('#now=' + 'a'.repeat(5000)).now.length, 200);
  assert.deepEqual(parseHash('#t=abc').t, null);
  const evil = parseHash('#__proto__=x&constructor=y&ok=1');
  assert.deepEqual(Object.keys(evil.other), ['ok']);
  assert.equal({}.x, undefined);
});

test('names become readable path endings', () => {
  assert.equal(slug('Modal Soul (Deluxe)'), 'modal-soul-deluxe');
  assert.equal(slug('Beyoncé – Halo'), 'beyonce-halo');
  assert.equal(slug('日本語 テスト'), '日本語-テスト');
  assert.equal(slug('!!!'), '');
  assert.equal(canonicalPath('/album/abc123', 'Modal Soul'), '/album/abc123/modal-soul');
  assert.equal(canonicalPath('/album/abc123/old-name', 'Modal Soul'), '/album/abc123/modal-soul');
  assert.equal(canonicalPath('/library', 'Modal Soul'), '/library');
  assert.equal(canonicalPath('/album/abc123', '???'), '/album/abc123');
});
