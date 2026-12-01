import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmpVer, installKind } from '../server/src/updater.js';

test('versions compare as numbers, not text', () => {
  assert.ok(cmpVer('1.10.0', '1.9.9') > 0);
  assert.ok(cmpVer('v1.6.2', '1.6.3') < 0);
  assert.equal(cmpVer('2.0.0', 'v2.0.0'), 0);
  assert.deepEqual(['1.2.1', '1.10.0', '1.9.0'].sort((a, b) => cmpVer(b, a)), ['1.10.0', '1.9.0', '1.2.1']);
});

test('a folder with .git is a git copy, a plain folder is an archive', () => {
  assert.equal(installKind(new URL('..', import.meta.url).pathname), 'git');
  assert.equal(installKind('/tmp'), 'archive');
});
