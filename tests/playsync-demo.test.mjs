import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-sync-demo-${process.pid}`;
process.env.MMM_DEMO = '1';
const { attach, accountKey } = await import('../server/src/playsync.js');

const window_ = (id) => {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.got = [];
  ws.send = (t) => ws.got.push(JSON.parse(t).data);
  ws.close = () => {};
  attach(ws, { id: 'demo-visitor', role: 'admin' }); // every visitor of the demo is this one account
  ws.emit('message', JSON.stringify({ type: 'sync', data: { kind: 'hello', id, name: id } }));
  return ws;
};

test('in the demo there is no account to sync: nothing is sent, nothing is shared or remembered', () => {
  assert.equal(accountKey({ id: 'demo-visitor', role: 'admin' }), null);
  const a = window_('a'), b = window_('b');
  a.emit('message', JSON.stringify({ type: 'sync', data: { kind: 'state', state: { playing: true, time: 5, index: 0, queue: [{ title: 'Private' }] } } }));
  b.emit('message', JSON.stringify({ type: 'sync', data: { kind: 'command', to: 'a', cmd: 'next' } }));
  assert.deepEqual([a.got.length, b.got.length], [0, 0], 'neither window hears anything, about itself or the other');
});
