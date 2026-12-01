import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const { sniffPicture } = await import('../server/src/gifs.js');

test('pictures are recognised by their first bytes, not by what the upload says it is', () => {
  const pad = Buffer.alloc(16);
  assert.equal(sniffPicture(Buffer.concat([Buffer.from('GIF89a'), pad])), 'image/gif');
  assert.equal(sniffPicture(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), pad])), 'image/webp');
  assert.equal(sniffPicture(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pad])), 'image/png');
  assert.equal(sniffPicture(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(sniffPicture(Buffer.from('<html><script>alert(1)</script></html>')), null);
  assert.equal(sniffPicture(Buffer.alloc(3)), null);
});
