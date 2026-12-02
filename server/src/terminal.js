// The `mmm` command line, in the browser (Settings → Terminal, admins only).
// Not a shell: the line is split into words and only the listed `mmm` commands run,
// each as its own process with no shell in between. Output streams back over a
// WebSocket as it appears, and a line typed while a command runs goes to its input
// (for questions like the new password).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { ROOT, PATHS } from './config.js';
import { audit } from './db.js';
import { requireAdmin } from './auth.js';

const MMM = path.join(ROOT, 'scripts/mmm.mjs');
let running = 0; // commands running right now, for all sockets: a handful is plenty
const MAX_RUNNING = 3;

// What can be run here, and why the others can't.
const ALLOWED = new Set(['help', 'status', 'logs', 'update', 'scan', 'jobs', 'backup', 'password', 'doctor', 'version', 'setup-code', 'restart', 'tools', 'duplicates']);
const BLOCKED = {
  start: 'It is running already; this page is served by it.',
  stop: 'That would switch it off, and nothing here could start it again. Use the terminal on the machine.',
  service: 'Changing the system service needs the terminal on the machine.',
  setup: 'The setup asks questions of a real terminal. Use the terminal on the machine.',
  plugin: 'Installing the plugin changes the machine around Navidrome. Use Settings → Navidrome plugin, or the terminal on the machine.',
  'open-login': 'You are logged in, so there is nothing to open.',
};

/** Words of a command line: spaces split, quotes keep words together, a backslash escapes. */
export function tokenize(line) {
  const out = [];
  let cur = '';
  let quote = null;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < line.length) cur += line[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      if (cur || started) out.push(cur);
      cur = '';
      started = false;
    } else cur += ch;
  }
  if (quote) throw new Error('A quote is not closed');
  if (cur || started) out.push(cur);
  return out;
}

/** What to run for a typed line, or why not. `mmm` in front is fine and optional. */
export function plan(line) {
  let words = tokenize(line.trim());
  if (words[0] === 'mmm') words = words.slice(1);
  if (!words.length) return { cmd: 'help', args: [] };
  const [cmd, ...args] = words;
  if (BLOCKED[cmd]) return { error: `“mmm ${cmd}” isn’t available here. ${BLOCKED[cmd]}` };
  if (!ALLOWED.has(cmd)) return { error: `Unknown command “${cmd}”. Type help to see what there is.` };
  // A backup written from here goes to the exports folder (it can be downloaded from Settings → Backup).
  if (cmd === 'backup') args[0] = path.join(PATHS.exports, path.basename(args[0] || `mmm-backup-${new Date().toISOString().slice(0, 10)}.json`));
  return { cmd, args };
}

export function register(app) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  app.get('/api/terminal', requireAdmin, (req, res) => {
    if (!req.wsHead) return res.status(426).json({ error: 'Use a WebSocket here' });
    const origin = req.get('origin');
    try {
      if (!origin || new URL(origin).host !== (req.get('x-forwarded-host') || req.get('host'))) return res.status(403).end();
    } catch {
      return res.status(403).end();
    }
    const user = req.user;
    res.detachSocket?.(req.socket);
    wss.handleUpgrade(req, req.socket, req.wsHead, (ws) => {
      const send = (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
      let child = null;
      ws.on('error', () => {}); // a bad frame or a broken socket closes this connection, never the server
      send({ t: 'hello' });
      const ping = setInterval(() => ws.readyState === 1 && ws.ping(), 20_000);
      const stop = () => {
        if (child) child.kill('SIGTERM');
      };
      ws.on('message', (raw) => {
        let m;
        try {
          m = JSON.parse(raw);
        } catch {
          return;
        }
        if (m.t === 'kill') return stop();
        if (m.t === 'input') return child?.stdin.writable && child.stdin.write(`${String(m.data).slice(0, 2000)}\n`);
        if (m.t !== 'run') return;
        if (child) return send({ t: 'error', message: 'Something is still running. Stop it first (Ctrl + C).' });
        let p;
        try {
          p = plan(String(m.line || '').slice(0, 2000));
        } catch (e) {
          return send({ t: 'error', message: e.message });
        }
        if (p.error) return send({ t: 'error', message: p.error });
        if (running >= MAX_RUNNING) return send({ t: 'error', message: 'Too many commands are running already. Wait for one to finish.' });
        audit(user.id, 'terminal.run', { cmd: p.cmd });
        send({ t: 'start', cmd: p.cmd });
        running++;
        child = spawn(process.execPath, [MMM, p.cmd, ...p.args], { cwd: ROOT, env: { ...process.env, FORCE_COLOR: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
        const cap = setTimeout(stop, 30 * 60_000); // nothing here is meant to run for hours
        for (const s of [child.stdout, child.stderr]) s.on('data', (d) => send({ t: 'out', d: d.toString('utf8') }));
        child.on('error', (e) => send({ t: 'error', message: e.message }));
        child.on('close', (code, signal) => {
          clearTimeout(cap);
          running--;
          child = null;
          send({ t: 'exit', code, signal });
        });
      });
      ws.on('close', () => {
        clearInterval(ping);
        stop();
      });
    });
  });
}
