import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-rb-${process.pid}`;
const { km, byDistance } = await import('../server/src/radioBrowse.js');

test('distance between known cities is about right', () => {
  assert.ok(Math.abs(km(52.52, 13.405, 48.857, 2.352) - 878) < 10); // Berlin to Paris
  assert.equal(Math.round(km(10, 10, 10, 10)), 0);
});

test('nearest and farthest order, and stations without a position are left out', () => {
  const s = [{ name: 'Paris', lat: 48.857, lon: 2.352 }, { name: 'Tokyo', lat: 35.68, lon: 139.69 }, { name: 'Nowhere', lat: NaN, lon: NaN }, { name: 'Munich', lat: 48.137, lon: 11.575 }];
  assert.deepEqual(byDistance(s, 52.52, 13.405).map((x) => x.name), ['Munich', 'Paris', 'Tokyo']);
  assert.deepEqual(byDistance(s, 52.52, 13.405, true).map((x) => x.name), ['Tokyo', 'Paris', 'Munich']);
});
