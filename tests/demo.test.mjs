import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-demo-${process.pid}`;
const { allowed, makeLimiter } = await import('../server/src/demo.js');

test('the demo allows listening and organising, and refuses what touches the machine', () => {
  for (const [m, p] of [['GET', '/api/p/x/tracks'], ['GET', '/api/p/x/radios'], ['GET', '/api/shares'], ['GET', '/api/fetch-image'], ['POST', '/api/details-from'], ['GET', '/api/p/x/tracks/1/stream'], ['POST', '/api/p/x/playlists'], ['POST', '/api/uploads'], ['GET', '/share/abc'], ['GET', '/assets/app.js']]) assert.ok(allowed(m, p), `${m} ${p}`);
  for (const [m, p] of [['GET', '/api/users'], ['GET', '/api/logs'], ['GET', '/api/terminal'], ['GET', '/api/storage'], ['POST', '/api/settings'], ['PUT', '/api/system/update'], ['POST', '/api/auth/users'], ['POST', '/api/p/x/radios'], ['GET', '/api/nodes/x/anything'], ['POST', '/api/downloads/start'], ['POST', '/api/backup/run']]) assert.ok(!allowed(m, p), `${m} ${p}`);
});

test('a limiter lets the allowed number through per window, per address, and then lets go again', () => {
  let t = 0;
  const l = makeLimiter(3, 1000, () => t);
  assert.ok([1, 2, 3].every(() => l.hit('a').ok));
  const r = l.hit('a');
  assert.ok(!r.ok && r.retryAfter >= 1);
  assert.ok(l.hit('b').ok, 'another address is unaffected');
  t = 1001;
  assert.ok(l.hit('a').ok);
});
