import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

// A real server, a real login, a real WebSocket: the live connection must survive whatever a client sends it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmm-ws-'));
const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/src/index.js'], { env: { ...process.env, MMM_PORT: String(port), MMM_HOST: '127.0.0.1', MMM_DATA_DIR: dir }, stdio: 'ignore' });
after(() => { server.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
const alive = () => fetch(`${base}/api/health`).then((r) => r.ok, () => false);
for (let i = 0; i < 100 && !(await alive()); i++) await new Promise((r) => setTimeout(r, 200));
const r = await fetch(`${base}/api/auth/setup-admin`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mmm': '1' }, body: JSON.stringify({ username: 'tester', password: 'a-long-password' }) });
const cookie = r.headers.get('set-cookie').split(';')[0];

const connect = () => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { cookie, origin: base } });
  ws.closeCode = null;
  ws.on('close', (c) => { ws.closeCode = c; });
  ws.on('open', () => setTimeout(() => resolve(ws), 100));
  ws.on('error', reject);
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('a queue-sized message (about 20 KB, a long queue) is fine: the connection stays open', async () => {
  const ws = await connect();
  const msg = JSON.stringify({ type: 'sync', data: { kind: 'state', state: { playing: false, queue: Array.from({ length: 120 }, (_, i) => ({ title: `Song number ${i}`, artist: 'Some Artist', album: 'Some Album', coverArt: `l:${i}` })) } } });
  assert.ok(msg.length > 8000, 'bigger than the old 4 KB limit');
  ws.send(msg);
  await wait(300);
  assert.equal(ws.readyState, WebSocket.OPEN);
  assert.ok(await alive());
  ws.close();
});
test('a frame that is far too big closes that connection and never the server', async () => {
  const ws = await connect();
  ws.send('x'.repeat(300 * 1024));
  await wait(500);
  assert.equal(ws.closeCode, 1009);
  assert.ok(await alive(), 'the server is still up');
});
test('a flood of messages is closed, and the server carries on', async () => {
  const ws = await connect();
  for (let i = 0; i < 500; i++) ws.send('{}');
  await wait(600);
  assert.equal(ws.closeCode, 1008);
  assert.ok(await alive());
});
