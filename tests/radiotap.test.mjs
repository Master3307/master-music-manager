import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-tap-${process.pid}`;
const { Tap } = await import('../server/src/radio.js');

const withClock = (fn) => {
  const real = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    return fn((ms) => (now += ms));
  } finally {
    Date.now = real;
  }
};

test('going back starts at the right chunk, and a short or huge step lands at the live edge or the oldest', () =>
  withClock((tick) => {
    const t = new Tap('x', { offline: true });
    t.type = 'audio/mpeg';
    for (let i = 0; i < 100; i++) {
      t.push(Buffer.from([i]));
      tick(1000); // one chunk a second
    }
    assert.equal(t.seconds(), 100);
    assert.equal(t.startSeq(0), t.next); // live
    assert.equal(t.chunks[t.startSeq(30) - t.first].buf[0], 70); // 30 s ago
    assert.equal(t.startSeq(5000), 0); // further back than we have: the oldest
    assert.equal(t.startSeq(0.2), t.next); // less than a chunk: live
  }));

test('the buffer forgets what is older than an hour but sequence numbers stay valid', () =>
  withClock((tick) => {
    const t = new Tap('x', { offline: true });
    t.type = 'audio/aac';
    for (let i = 0; i < 4000; i++) {
      t.push(Buffer.from([i % 256]));
      tick(1000); // 4000 s: over an hour
    }
    const oldest = t.first + t.dropped;
    assert.ok(t.seconds() <= 3600 + 1 && t.seconds() > 3500, `kept ${t.seconds()} s`);
    assert.equal(t.chunks[oldest - t.first].buf[0], oldest % 256, 'the chunk at a sequence number is still that chunk after trimming');
    assert.equal(t.next, 4000);
    assert.ok(t.chunks.filter(Boolean).length <= 3601, 'old chunks were released');
  }));

test('only MP3 and AAC can be joined in the middle; Ogg stays live', () => {
  const t = new Tap('x', { offline: true });
  t.type = 'audio/ogg';
  assert.equal(t.shiftable, false);
  t.push(Buffer.from('a'));
  assert.equal(t.startSeq(60), t.next);
  t.type = 'audio/mpeg';
  assert.equal(t.shiftable, true);
});
