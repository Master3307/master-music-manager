#!/usr/bin/env node
// Proof that the feature system holds: in a copy of this repo, take EVERY feature out, build the web app, start the server,
// run the tests that are left; then put everything back and check that each file is exactly as it was.
//   node scripts/check-features.mjs            (also: pnpm test:features, and in CI)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as F from '../server/src/features.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sh = (cwd, cmd, args, o = {}) => execFileSync(cmd, args, { cwd, stdio: o.quiet === false ? 'inherit' : 'pipe', encoding: 'utf8', ...o });
const ok = (m) => console.log(`  \x1b[32m✓\x1b[0m ${m}`);
const fail = (m) => { console.error(`  \x1b[31m✗ ${m}\x1b[0m`); process.exit(1); };
const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mmm-features-'));
const copy = path.join(tmp, 'app');
const data = path.join(tmp, 'data');
try {
  console.log('Copying the repo…');
  const files = sh(ROOT, 'git', ['ls-files', '-co', '--exclude-standard']).split('\n').filter(Boolean).filter((f) => fs.existsSync(path.join(ROOT, f)));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(copy, f));
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(copy, 'node_modules'));
  sh(copy, 'git', ['init', '-q']);
  sh(copy, 'git', ['add', '-A']);
  sh(copy, 'git', ['-c', 'user.email=x@x', '-c', 'user.name=x', 'commit', '-qm', 'base']);
  const before = new Map(files.map((f) => [f, hash(path.join(copy, f))]));

  const reg = F.readRegistry(copy);
  if (!reg.features.length) fail('features/registry.json has no features');
  for (const f of reg.features) {
    for (const p of f.files) if (!fs.existsSync(path.join(copy, p))) fail(`${f.id}: ${p} is listed but does not exist`);
    for (const [p, stub] of Object.entries(f.stubs || {})) {
      if (!f.files.includes(p)) fail(`${f.id}: stub for ${p}, which is not one of its files`);
      if (!fs.existsSync(path.join(copy, stub))) fail(`${f.id}: stub ${stub} is missing`);
    }
    for (const m of f.server || []) if (!f.files.includes(m)) fail(`${f.id}: server module ${m} is not one of its files`);
  }
  ok(`registry: ${reg.features.length} features, every listed file and stub exists`);

  // 1. everything out
  F.writeState(data, { schema: 1, disabled: reg.features.map((f) => f.id), seen: reg.features.map((f) => f.id), removed: {}, history: [] });
  const r = F.applyState({ root: copy, dataDir: data });
  if (r.changed.length !== reg.features.length) fail(`only ${r.changed.length} of ${reg.features.length} features lost files`);
  for (const f of reg.features) for (const p of f.files) {
    const exists = fs.existsSync(path.join(copy, p));
    if (f.stubs?.[p] ? !exists || hash(path.join(copy, p)) !== hash(path.join(copy, f.stubs[p])) : exists) fail(`${f.id}: ${p} should be ${f.stubs?.[p] ? 'a stand-in' : 'gone'}`);
  }
  ok('every feature removed: files gone, stand-ins in place');
  const again = F.applyState({ root: copy, dataDir: data });
  if (again.changed.length) fail('removing twice changed something');
  ok('removing again changes nothing');

  // 2. it still builds and runs
  sh(copy, process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'web/vite.config.js'], { env: { ...process.env, NODE_ENV: 'production' } });
  ok('the web app builds without them');
  const port = 4800 + Math.floor(Math.random() * 100);
  const child = spawn(process.execPath, ['server/src/index.js'], { cwd: copy, env: { ...process.env, MMM_DATA_DIR: data, MMM_PORT: String(port), MMM_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await new Promise((res) => setTimeout(res, 500));
    up = await fetch(`http://127.0.0.1:${port}/api/health`).then((x) => x.ok, () => false);
    if (child.exitCode !== null) break;
  }
  if (!up) fail(`the server did not start without the features:\n${out.split('\n').slice(-15).join('\n')}`);
  const page = await fetch(`http://127.0.0.1:${port}/`).then((x) => x.text());
  if (!/<div id="root"/.test(page)) fail('the web app is not served');
  for (const gone of ['/share/nope', '/api/midi/soundfonts', '/api/radios/browse', '/api/storage/inventory']) {
    const s = await fetch(`http://127.0.0.1:${port}${gone}`).then((x) => x.status);
    if (s >= 500) fail(`${gone} answered ${s} without its feature`);
  }
  child.kill();
  ok('the server starts and answers without them');

  // 3. the tests that are left
  const tests = fs.readdirSync(path.join(copy, 'tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => `tests/${f}`);
  sh(copy, process.execPath, ['--test', ...tests], { env: { ...process.env, MMM_DATA_DIR: path.join(tmp, 'tdata') } });
  ok(`${tests.length} tests still pass`);

  // 4. everything back, exactly as it was
  const st = F.readState(data);
  await F.restoreFiles({ root: copy, ids: reg.features.map((f) => f.id) });
  F.writeState(data, { ...st, disabled: [] });
  F.applyState({ root: copy, dataDir: data });
  for (const [f, h] of before) {
    const p = path.join(copy, f);
    if (!fs.existsSync(p) || hash(p) !== h) fail(`${f} is not as it was after putting everything back`);
  }
  ok('everything put back: every file is exactly as before');

  // 5. a new feature that is off by default starts out removed
  const reg2 = { ...reg, features: [...reg.features, { id: 'future', name: 'Future', group: 'Test', default: false, files: ['features/future.txt'] }] };
  const rec = F.reconcile(reg2, { disabled: [], seen: reg.features.map((f) => f.id) });
  if (!rec.state.disabled.includes('future')) fail('a default:false feature did not start out removed');
  const rec2 = F.reconcile(reg2, { disabled: [], seen: [...reg.features.map((f) => f.id), 'future'] });
  if (rec2.state.disabled.includes('future')) fail('a feature that was switched on again was switched off by an update');
  ok('default:false features start out removed, and a choice survives updates');
  console.log('\n\x1b[32mAll good.\x1b[0m');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
