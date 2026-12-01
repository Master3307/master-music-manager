import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const m = await import('../server/src/managed.js');

test('the tag is one readable line with the link, where the song came from and when it was edited', () => {
  const v = m.forImport('youtube');
  assert.match(v, /^Master Music Manager \d+\.\d+\.\d+ · https:\/\/github\.com\/Master3307\/master-music-manager · imported from YouTube on \d{4}-\d\d-\d\d$/);
  assert.ok(m.isOurs(v) && !m.isOurs('Somebody else') && !m.isOurs(undefined));
  const e = m.afterEdit(v, Date.now());
  assert.match(e, /imported from YouTube on .* · edited \d{4}-\d\d-\d\d$/);
  assert.equal(m.parse(e).origin, m.parse(v).origin);
});

test('an edit of a song that was marked as existing keeps "in the library since"', () => {
  const v = m.forExisting(Date.parse('2024-03-02'));
  assert.match(v, /in the library since 2024-03-02$/);
  assert.match(m.afterEdit(v, 0), /in the library since 2024-03-02 · edited /);
  assert.match(m.afterEdit(undefined, Date.parse('2020-01-05')), /in the library since 2020-01-05 · edited /);
});

test('the estimate counts only songs without the mark, per file type', () => {
  const marked = { ext: 'mp3', size: 5e6, custom: { MANAGED_BY: m.forImport('upload') } };
  const e = m.estimate([marked, { ext: 'mp3', size: 4e6, custom: {} }, { ext: 'flac', size: 3e7 }]);
  assert.deepEqual([e.songs, e.tagged, e.untagged, e.biggest], [3, 1, 2, 3e7]);
  assert.ok(e.bytes > 250 && e.bytes < 600);
});
