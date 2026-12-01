import { test } from 'node:test';
import assert from 'node:assert/strict';
const { findMedia } = await import('../server/src/scrape.js');

test('finds audio, video and archives a page links to or embeds', () => {
  const html = '<title>My band</title><audio src="/a/one.mp3"></audio><video><source src="clip.mp4?x=1"></video><a href="https://cdn.x.com/dl/album.zip">dl</a><a href="/about">about</a><meta property="og:audio" content="https://x.com/og.ogg"><script>var f={"file":"https:\\/\\/s.x.com\\/t2.flac"}</script>';
  const { title, items } = findMedia(html, 'https://x.com/page/');
  assert.equal(title, 'My band');
  assert.deepEqual(items.map((i) => [i.kind, i.url]), [
    ['audio', 'https://x.com/a/one.mp3'],
    ['video', 'https://x.com/page/clip.mp4?x=1'],
    ['archive', 'https://cdn.x.com/dl/album.zip'],
    ['audio', 'https://x.com/og.ogg'],
    ['audio', 'https://s.x.com/t2.flac'],
  ]);
});

test('a page without media gives an empty list, and repeats are dropped', () => {
  assert.equal(findMedia('<p>hello</p><a href="/x">x</a>', 'https://x.com/').items.length, 0);
  assert.equal(findMedia('<a href="a.mp3">1</a><a href="a.mp3">2</a>', 'https://x.com/').items.length, 1);
});

test('a hostile page cannot make the scan slow', () => {
  const evil = '<a '.repeat(1_500_000) + '<meta property="og:audio" ' + 'x'.repeat(2_000_000);
  const t = Date.now();
  findMedia(evil, 'https://x.com/');
  assert.ok(Date.now() - t < 3000, `took ${Date.now() - t} ms`);
});
