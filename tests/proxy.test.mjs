import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-proxy-${process.pid}`;
const px = await import('../server/src/proxy.js');

test('proxy addresses are checked, and passwords are hidden from the page', () => {
  assert.equal(px.parse('socks5://u:p@10.0.0.2:1080/'), 'socks5://u:p@10.0.0.2:1080');
  assert.equal(px.parse(' http://proxy.local:8080 '), 'http://proxy.local:8080');
  for (const bad of ['', 'ftp://x', 'host:1080', 'socks5://', 'javascript:alert(1)']) assert.throws(() => px.parse(bad), bad);
  assert.equal(px.mask('socks5://user:secret@host:1080'), 'socks5://user:••••@host:1080');
  assert.equal(px.mask('socks5://host:1080'), 'socks5://host:1080');
});

test('what a block looks like', () => {
  for (const t of ['ERROR: HTTP Error 429: Too Many Requests', "Sign in to confirm you’re not a bot", 'HTTP Error 403: Forbidden', 'Our systems have detected unusual traffic']) assert.equal(px.blocked(t), true, t);
  for (const t of ['[download] 100% of 4.2MiB', 'Downloaded "A - B"']) assert.equal(px.blocked(t), false, t);
});

test('with no proxy set nothing changes; args and env follow the proxy', () => {
  assert.equal(px.pick('ytdlp'), null);
  assert.deepEqual(px.args('ytdlp', null), []);
  assert.deepEqual(px.args('spotdl', 'socks5://h:1'), ['--proxy', 'socks5://h:1']);
  assert.equal(px.env('socks5://h:1').ALL_PROXY, 'socks5://h:1');
  assert.deepEqual(px.env(null), {});
});
