import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-sync-${process.pid}`;
const { attach, accountKey } = await import('../server/src/playsync.js');

// A fake WebSocket: what the server sends is collected, what a window "says" is emitted to the server.
const window_ = (user, id, name) => {
  const ws = new EventEmitter();
  ws.readyState = 1;
  ws.got = [];
  ws.send = (t) => ws.got.push(JSON.parse(t).data);
  ws.close = () => { ws.readyState = 3; ws.emit('close'); };
  attach(ws, user);
  const say = (data) => ws.emit('message', JSON.stringify({ type: 'sync', data }));
  say({ kind: 'hello', id, name });
  return { ws, say, kinds: () => ws.got.map((g) => g.kind), last: (k) => ws.got.findLast((g) => g.kind === k) };
};
const ann = { id: 'ann', role: 'user' }, bob = { id: 'bob', role: 'user' };

test('a new window is told who is playing what, and the others hear it arrived', () => {
  const a = window_(ann, 'a1', 'Laptop');
  a.say({ kind: 'state', state: { playing: true, time: 30, index: 0, queue: [{ title: 'Song' }] } });
  const b = window_(ann, 'a2', 'Phone');
  assert.equal(b.last('hello').active, 'a1');
  assert.equal(b.last('hello').state.queue[0].title, 'Song');
  assert.deepEqual(a.last('devices').devices.map((d) => d.name), ['Laptop', 'Phone']);
});
test('a command reaches the window it is for, and nobody else', () => {
  const a = window_(ann, 'c1', 'Laptop'), b = window_(ann, 'c2', 'Phone'), other = window_(bob, 'x1', 'Bob');
  b.say({ kind: 'command', to: 'c1', cmd: 'next' });
  assert.equal(a.last('command').cmd, 'next');
  assert.ok(!b.kinds().includes('command') && !other.kinds().includes('command'));
});
test('playing on a second window releases the first; transfer moves playback with its state', () => {
  const a = window_(ann, 'd1', 'Laptop'), b = window_(ann, 'd2', 'Phone');
  a.say({ kind: 'state', state: { playing: true, time: 10, index: 0, queue: [{ title: 'S' }] } });
  b.say({ kind: 'transfer', to: 'd2', state: { playing: true, time: 55, index: 0, queue: [{ title: 'S' }] } });
  assert.equal(b.last('takeover').state.time, 55);
  assert.equal(a.last('release').to, 'd2');
  assert.equal(b.last('devices').active, 'd2');
});
test('accounts never see each other; a visitor takes no part', () => {
  const a = window_(ann, 'e1', 'Laptop');
  a.say({ kind: 'state', state: { playing: true, time: 1, index: 0, queue: [{ title: 'Private' }] } });
  const carls = window_({ id: 'carl', role: 'user' }, 'e2', 'Carl');
  assert.equal(carls.last('hello').active, null);
  assert.deepEqual(carls.last('hello').devices.map((d) => d.name), ['Carl']);
  assert.equal(accountKey({ id: null, role: 'guest', anonymous: true, guest: true }), null);
});
test('a window that is not playing does not push the playing one off, and closing the active one frees the slot', () => {
  const a = window_(ann, 'f1', 'Laptop'), b = window_(ann, 'f2', 'Phone');
  a.say({ kind: 'state', state: { playing: true, time: 5, index: 0, queue: [{ title: 'S' }] } });
  b.say({ kind: 'state', state: { playing: false, time: 0, index: 0, queue: [{ title: 'Old queue' }] } });
  assert.equal(b.last('devices').active, 'f1');
  a.ws.close();
  assert.equal(b.last('devices').active, null);
});
