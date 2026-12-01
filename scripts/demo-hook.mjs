#!/usr/bin/env node
// Receives GitHub's push webhook for the demo and updates it: node scripts/demo-hook.mjs (env: MMM_HOOK_SECRET, MMM_HOOK_PORT=9000)
// Only a correctly signed push to master runs anything, and what runs is fixed (scripts/demo-update.sh), never taken from the request.
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SECRET = process.env.MMM_HOOK_SECRET || '';
const UPDATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo-update.sh');
if (!SECRET) { console.error('MMM_HOOK_SECRET is not set'); process.exit(1); }
let running = false, again = false;
function update() {
  if (running) return void (again = true); // pushes that come while one runs are folded into one more run
  running = true;
  spawn('bash', [UPDATE], { stdio: 'inherit' }).on('exit', () => { running = false; if (again) { again = false; update(); } });
}
http.createServer((req, res) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > 2_000_000) req.destroy(); else chunks.push(c); });
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const want = `sha256=${crypto.createHmac('sha256', SECRET).update(body).digest('hex')}`;
    const got = String(req.headers['x-hub-signature-256'] || '');
    if (req.method !== 'POST' || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return res.writeHead(401).end('no');
    let ref;
    try { ref = JSON.parse(body.toString() || '{}').ref; } catch {} // signed but not JSON: nothing to do
    if (req.headers['x-github-event'] === 'push' && ref === 'refs/heads/master') update();
    res.writeHead(202).end('ok');
  });
}).listen(Number(process.env.MMM_HOOK_PORT || 9000), '127.0.0.1');
