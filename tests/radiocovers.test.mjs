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
