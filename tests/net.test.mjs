import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { safeFetch, open } from '../server/src/lib/net.js';

test('addresses in the local network are refused, by name and by number', async () => {
  await assert.rejects(safeFetch('http://127.0.0.1:1/'), /local network/);
  await assert.rejects(safeFetch('http://localhost:1/'), /local network|Can't find/);
});

test('with the local network allowed it reads a body, follows a redirect, and stops at the size cap', async () => {
  const srv = http.createServer((q, r) => (q.url === '/go' ? (r.writeHead(302, { location: '/big' }), r.end()) : r.end(q.url === '/big' ? 'x'.repeat(5000) : 'hi')));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  assert.equal((await safeFetch(`${base}/`, { allowPrivate: true })).body.toString(), 'hi');
  assert.equal((await safeFetch(`${base}/go`, { allowPrivate: true })).body.length, 5000);
  await assert.rejects(safeFetch(`${base}/big`, { allowPrivate: true, maxBytes: 100 }), /too big/);
  const r = await open(base, { allowPrivate: true });
  assert.equal(r.statusCode, 200);
  r.destroy();
  srv.close();
});
