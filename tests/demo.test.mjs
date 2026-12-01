import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const base = `${process.env.TMPDIR || '/tmp'}/mmm-test-demo-${process.pid}`;
// Demo mode wipes its folders at start, and only folders marked with .demo: make two throwaway ones.
for (const d of ['data', 'library']) { fs.mkdirSync(`${base}/${d}`, { recursive: true }); fs.writeFileSync(`${base}/${d}/.demo`, ''); }
Object.assign(process.env, { MMM_DEMO: '1', MMM_DATA_DIR: `${base}/data`, MMM_DEMO_LIBRARY: `${base}/library` });
const { allowed, makeLimiter, clientIp, guard } = await import('../server/src/demo.js');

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

const call = (method, path, { body, query, headers = {}, peer = '127.0.0.1' } = {}) => {
  const req = { method, path, body, query: query || {}, ip: peer, socket: { remoteAddress: peer }, get: (h) => headers[h.toLowerCase()] };
  const res = { code: 200, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  let passed = false;
  guard(req, res, () => { passed = true; });
  return { req, res, passed };
};

test('a visitor address is believed from Cloudflare only when the connection is from this machine; IPv6 counts by /64', () => {
  const r = (peer, cf, ip) => ({ socket: { remoteAddress: peer }, ip: ip || peer, get: (h) => (h === 'cf-connecting-ip' ? cf : undefined) });
  assert.equal(clientIp(r('127.0.0.1', '203.0.113.9')), '203.0.113.9');
  assert.equal(clientIp(r('198.51.100.7', '203.0.113.9')), '198.51.100.7', 'a forged header from outside is ignored');
  assert.equal(clientIp(r('127.0.0.1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd')), clientIp(r('127.0.0.1', '2001:db8:1:2:1:2:3:4')), 'one /64 is one visitor');
  assert.notEqual(clientIp(r('127.0.0.1', '2001:db8:1:3::1')), clientIp(r('127.0.0.1', '2001:db8:1:2::1')));
});

test('a lookup keeps the typed title and artist, loses pasted links, and the cover fetcher only knows cover sources', () => {
  const { req, passed } = call('POST', '/api/details-from', { body: { query: { title: 'Carefree', artist: 'Kevin', album: 'x'.repeat(500) }, urls: ['http://evil.example'], recognize: true, track: { pid: 'p', id: 1 } }, headers: { 'cf-connecting-ip': '203.0.113.50' } });
  assert.ok(passed);
  assert.deepEqual([req.body.query.title, req.body.query.artist, req.body.query.album.length, req.body.urls, req.body.recognize], ['Carefree', 'Kevin', 120, [], true]);
  const img = (url) => call('GET', '/api/fetch-image', { query: { url }, headers: { 'cf-connecting-ip': '203.0.113.51' } });
  assert.ok(img('https://coverartarchive.org/release/x/front').passed);
  assert.equal(img('https://evil.example/a.svg').res.code, 403);
  assert.equal(img('https://coverartarchive.org.evil.example/a.jpg').res.code, 403, 'a look-alike host is not a cover source');
});

test('songs are limited harder than covers, and heavy work has a ceiling for everybody together', () => {
  const h = { 'cf-connecting-ip': '203.0.113.60' };
  const codes = Array.from({ length: 70 }, () => call('GET', '/api/p/x/tracks/1/stream', { headers: h }).res.code);
  assert.ok(codes.slice(0, 60).every((c) => c === 200) && codes.slice(60).every((c) => c === 429), 'audio stops at 60 a minute');
  assert.equal(call('GET', '/api/p/x/tracks/1/cover', { headers: h }).res.code, 200, 'covers are not held back by it');
});
