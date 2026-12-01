import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-homelab-${process.pid}`;
const settings = await import('../server/src/settings.js');
const { notify, backupNow, register } = await import('../server/src/homelab.js');
const jobs = await import('../server/src/jobs.js');

const got = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got.push({ path: req.url, title: req.headers.title, body: b }); res.end('ok'); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/t`;
test.after(() => srv.close());

test('ntfy gets the title as a header and the text as the body', async () => {
  settings.set('homelab', { notify: { kind: 'ntfy', url, on: { jobFailed: true } } });
  assert.equal(await notify('jobFailed', 'Failed: a download', 'because'), true);
  assert.deepEqual([got.at(-1).title, got.at(-1).body], ['Failed: a download', 'because']);
});
test('Discord and plain webhooks get JSON', async () => {
  settings.set('homelab', { notify: { kind: 'discord', url, on: { jobFailed: true } } });
  await notify('jobFailed', 'T', 'B');
  assert.match(JSON.parse(got.at(-1).body).content, /\*\*T\*\*\nB/);
  settings.set('homelab', { notify: { kind: 'webhook', url, on: { jobFailed: true } } });
  await notify('jobFailed', 'T', 'B');
  assert.equal(JSON.parse(got.at(-1).body).event, 'jobFailed');
});
test('events that are switched off send nothing, and so does an empty address', async () => {
  const n = got.length;
  settings.set('homelab', { notify: { kind: 'ntfy', url, on: { jobFailed: false } } });
  assert.equal(await notify('jobFailed', 'x'), false);
  settings.set('homelab', { notify: { kind: 'ntfy', url: '', on: { jobFailed: true } } });
  assert.equal(await notify('jobFailed', 'x'), false);
  assert.equal(got.length, n);
});
test('backups keep only the newest few', async () => {
  settings.set('homelab', { backup: { enabled: true, everyHours: 24, keep: 2 } });
  const fs = await import('node:fs');
  for (let i = 0; i < 4; i++) { await backupNow(); await new Promise((r) => setTimeout(r, 15)); }
  const { DATA_DIR } = await import('../server/src/config.js');
  assert.equal(fs.readdirSync(`${DATA_DIR}/backups`).filter((f) => f.startsWith('scheduled-')).length, 2);
});

test('eighty failed jobs in a row send one message, not eighty', async () => {
  settings.set('homelab', { notify: { kind: 'ntfy', url, on: { jobFailed: true } } });
  register({ get() {}, post() {} }); // only the job listener matters here
  const n = got.length;
  for (let i = 0; i < 80; i++) jobs.announce({ type: 'job', job: { status: 'failed', kind: 'download', title: `Song ${i}`, error: 'gone' } });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.length - n, 1);
  assert.equal(got.at(-1).title, 'Failed: Song 0');
});
