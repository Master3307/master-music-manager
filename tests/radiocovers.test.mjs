import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const { findCover } = await import('../server/src/radioCovers.js');

test('a station nobody can find a logo for still gets a 512 x 512 picture with its name, the same every time', async () => {
  // Addresses that can't be reached (the local network is refused), so every lookup fails and the name tile is used.
  const a = await findCover({ name: 'Test FM <&> 1', streamUrl: 'http://127.0.0.1:9/live', homepageUrl: 'http://10.0.0.1/' }, { seconds: 5 });
  assert.equal(a.source, 'generated');
  const m = await sharp(a.png).metadata();
  assert.deepEqual([m.width, m.height, m.format], [512, 512, 'png']);
  const b = await findCover({ name: 'Test FM <&> 1', streamUrl: 'http://127.0.0.1:9/live', homepageUrl: 'http://10.0.0.1/' }, { seconds: 5 });
  assert.equal(Buffer.compare(a.png, b.png), 0);
  const c = await findCover({ name: 'Another station', streamUrl: 'http://127.0.0.1:9/live' }, { seconds: 5 });
  assert.notEqual(Buffer.compare(a.png, c.png), 0);
});

const { pictureLinks, readLogo } = await import('../server/src/radioCovers.js');

test('a page announces its pictures in the usual places, all made absolute', () => {
  const html = `<html><head>
    <link rel="manifest" href="/site.webmanifest">
    <link rel="apple-touch-icon" sizes="180x180" href="img/touch.png">
    <link rel="shortcut icon" href='//cdn.example.org/fav.ico'>
    <meta property="og:image" content="https://example.org/share.jpg?a=1&amp;b=2">
    <meta name="twitter:image" content="/tw.png">
    <link rel="stylesheet" href="/x.css">
  </head></html>`;
  const r = pictureLinks(html, 'https://example.org/radio/');
  assert.deepEqual(r.manifests, ['https://example.org/site.webmanifest']);
  assert.deepEqual(r.touch, ['https://example.org/radio/img/touch.png']);
  assert.deepEqual(r.icons, ['https://cdn.example.org/fav.ico']);
  assert.deepEqual(r.og, ['https://example.org/share.jpg?a=1&b=2', 'https://example.org/tw.png']);
});

test('a wide banner is not taken for a logo, a square one is', async () => {
  const png = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#c33' } }).png().toBuffer();
  assert.equal(await readLogo(await png(600, 200)), null);
  assert.equal((await readLogo(await png(120, 120))).m, 120);
  assert.equal(await readLogo(Buffer.from('<html>not a picture</html>')), null);
});
