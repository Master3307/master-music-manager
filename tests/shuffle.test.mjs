import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-sh-${process.pid}`;
const { shuffled } = await import('../server/src/lib/http.js');
const { isEnter } = await import('../web/src/lib/util.js');

test('a shuffle keeps every item, leaves the original alone, and is fair', () => {
  const src = [1, 2, 3, 4, 5];
  const out = shuffled(src);
  assert.deepEqual([...out].sort(), src);
  assert.deepEqual(src, [1, 2, 3, 4, 5]);
  // Each of 3 items should come first about a third of the time (the old sort(() => random - 0.5) trick is far from that).
  const first = [0, 0, 0];
  for (let i = 0; i < 12000; i++) first[shuffled([0, 1, 2])[0]]++;
  for (const n of first) assert.ok(n > 3600 && n < 4400, `uneven: ${first}`);
});

test('Enter while an IME is composing is not an Enter', () => {
  assert.equal(isEnter({ key: 'Enter', nativeEvent: { isComposing: false }, keyCode: 13 }), true);
  assert.equal(isEnter({ key: 'Enter', nativeEvent: { isComposing: true }, keyCode: 13 }), false);
  assert.equal(isEnter({ key: 'Enter', isComposing: false, keyCode: 229 }), false); // Safari ends composition before keydown
  assert.equal(isEnter({ key: 'a', nativeEvent: {} }), false);
});
