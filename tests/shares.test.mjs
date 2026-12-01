import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-shares-${process.pid}`;
const { buildMirror, isLocalBase } = await import('../server/src/shares.js');
const { renderShare, renderGate, esc } = await import('../server/src/sharePage.js');

const song = (id, o = {}) => ({ id, title: `T${id}`, artist: 'Nujabes', album: 'Modal Soul', year: 2005, duration: 100, coverArt: `c${id}`, ...o });

test('a share from the music server becomes one of ours: same songs, our own kind and title', () => {
  const one = buildMirror({ id: 'x', description: '', songs: [song(1)], expires: '0001-01-01T00:00:00Z', created: '2026-01-02T10:00:00Z' });
  assert.equal(one.kind, 'track');
  assert.equal(one.title, 'T1');
  assert.equal(one.expires, null); // Navidrome's "never" is a zero date
  const album = buildMirror({ id: 'y', description: 'My faves', songs: [song(1), song(2)] });
  assert.equal(album.kind, 'album');
  assert.equal(album.title, 'My faves');
  assert.equal(album.subtitle, 'Nujabes · 2005');
  const mixed = buildMirror({ id: 'z', songs: [song(1), song(2, { album: 'Other' })] }, (id) => (String(id) === '2' ? { id: 42 } : null));
  assert.equal(mixed.kind, 'selection');
  assert.deepEqual(mixed.items.map((i) => i.local), [null, 42]);
  assert.equal(mixed.cover, 'c1');
  const gone = buildMirror({ id: 'w', songs: [song(1)], expires: '2031-06-01T00:00:00Z' });
  assert.equal(gone.expires, Date.parse('2031-06-01T00:00:00Z'));
});

test('addresses that only work at home are recognised', () => {
  for (const u of ['http://localhost:4545', 'http://127.0.0.1:4545', 'http://192.168.1.5', 'http://10.0.0.2:8080', 'http://172.20.1.1', 'http://nas.local', 'http://music', 'not a url']) assert.equal(isLocalBase(u), true, u);
  for (const u of ['https://music.example.com', 'https://example.org/app', 'http://203.0.113.9']) assert.equal(isLocalBase(u), false, u);
});

test('the share page escapes what people typed, links artists, and starts the volume at 25%', () => {
  const ctx = { site: 'My <Site>', url: 'https://x/share/abc', base: 'https://x/share/abc', accent: '#8b5cf6', names: ['AC/DC', 'Nujabes'], split: (v) => String(v).split(', ') };
  const ref = { title: '<img src=x onerror=alert(1)>', subtitle: '', items: [{ title: '"><script>x</script>', artist: 'Nujabes', album: 'A', duration: 61, cover: 'c' }] };
  const html = renderShare(ctx, { id: 'abc', kind: 'track', name: null, description: null, visibility: 'public', allow_download: 1, expires_at: null }, ref);
  assert.ok(!html.includes('<script>x</script>') && !html.includes('<img src=x'), 'user text is escaped');
  assert.ok(html.includes('href="https://x/share/abc/artist/1"'), 'the artist is a link to the artist page');
  assert.ok(html.includes('0.25'), 'volume starts at a quarter');
  assert.ok(html.includes('/download/0'), 'downloads are offered when allowed');
  assert.ok(renderGate(ctx, { error: 401 }).includes('type="password"'));
  assert.equal(esc(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});
