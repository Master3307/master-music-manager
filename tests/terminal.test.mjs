import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const { tokenize, plan } = await import('../server/src/terminal.js');

test('splits a line into words, with quotes and escapes', () => {
  assert.deepEqual(tokenize('scan --full'), ['scan', '--full']);
  assert.deepEqual(tokenize(`password "Jane Doe"`), ['password', 'Jane Doe']);
  assert.deepEqual(tokenize(`a 'b c' d\\ e ""`), ['a', 'b c', 'd e', '']);
  assert.throws(() => tokenize('say "oops'));
});

test('mmm in front is optional; unknown and dangerous commands are refused with a reason', () => {
  assert.deepEqual(plan('mmm status'), { cmd: 'status', args: [] });
  assert.deepEqual(plan('status'), { cmd: 'status', args: [] });
  assert.deepEqual(plan('mmm'), { cmd: 'help', args: [] });
  assert.match(plan('stop').error, /switch it off/);
  assert.match(plan('rm -rf /').error, /Unknown command/);
  assert.match(plan('status; rm -rf /').error, /Unknown command/); // no shell, so ; means nothing
});

test('a backup from here always lands in the exports folder', () => {
  const p = plan('backup /etc/passwd');
  assert.ok(p.args[0].endsWith('/exports/passwd'));
  assert.ok(plan('backup ../../x.json').args[0].endsWith('/exports/x.json'));
});
