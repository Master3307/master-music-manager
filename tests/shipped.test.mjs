import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRegistry } from '../server/src/features.js';

// The npm package and the container hold only part of the repo. The server has to start, and draw its error page, from exactly
// those files; in the repo itself a missing one is never noticed.
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lastStage = fs.readFileSync('Dockerfile', 'utf8').split(/^FROM /m).at(-1);
const copied = [...lastStage.matchAll(/^COPY (?!--)(.+) \S+$/gm)].flatMap((m) => m[1].split(' '));
// Both always ship with every feature in place, so a copy that had some taken out (check-features.mjs) says nothing about them.
const complete = readRegistry(process.cwd()).features.every((f) => (f.server || []).every((x) => fs.existsSync(x)));

for (const [name, files] of [['npm package', ['package.json', ...pkg.files]], ['container', copied]]) {
  test(`the ${name} has every file the server needs`, { skip: !complete }, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmm-shipped-'));
    const app = path.join(dir, 'app');
    for (const f of files) if (fs.existsSync(f)) fs.cpSync(f, path.join(app, f), { recursive: true }); // web/dist only exists after a build
    fs.symlinkSync(path.resolve('node_modules'), path.join(app, 'node_modules'));
    const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
    const env = { ...process.env, MMM_DEMO: '', MMM_PORT: String(port), MMM_HOST: '127.0.0.1', MMM_DATA_DIR: path.join(dir, 'data') };
    const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: app, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    server.stderr.on('data', (d) => { err += d; });
    t.after(() => { server.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

    let up = false;
    for (let i = 0; i < 100 && !up && server.exitCode === null; i++) {
      up = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false);
      if (!up) await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(up, `the server did not start:\n${err}`);
    // The error page reads its stylesheet only when it is drawn, so a missing one shows up here and not at the start.
    const page = "import('./server/src/lib/errorPage.js').then((m) => console.log(m.errorPageHtml(404)))";
    assert.match(execFileSync(process.execPath, ['-e', page], { cwd: app, env, encoding: 'utf8' }), /err-code/);
  });
}
