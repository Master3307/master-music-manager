import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { execFile, spawn } from 'node:child_process';
import { ZipArchive } from 'archiver';
import { PATHS, VERSION, REPO, REPO_URL, ROOT, PORT, DATA_DIR } from './config.js';
import { db, now, audit, tx } from './db.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import { log } from './lib/log.js';
import { httpError, json, str, bool, sendSse } from './lib/http.js';
import * as playsync from './playsync.js';
import { requireUser, requireAdmin } from './auth.js';
import { seal, unseal, passphraseKey, sha256, safeEqual, token } from './lib/crypto.js';
import { merge as mergeScrobbles } from './scrobbles.js';
import { aboutByName } from './artists.js';
import { THEMES } from './themes.js';
import { lanUrls } from './lib/lan.js';

import { WebSocketServer } from 'ws';
import { cmpVer, fetchReleases, installVersion, installKind, STEPS } from './updater.js';

/** What the Navidrome plugin last reported per user and player. */
export const PLUGIN_PLAYING = new Map();
import { take } from './uploads.js';

// ---- updates ----
const UPD_LOCK = { running: false };
const owner = () => ({ docker: Boolean(process.env.MMM_DOCKER), managed: process.env.MMM_MANAGED || null });
/** Can this copy install versions by itself? Not when a container image or the Proxmox helper script owns the updating. */
export function installPolicy() {
  const { docker, managed } = owner();
  if (process.env.MMM_ALLOW_INAPP_UPDATE) return { canInstall: true, why: null, mode: installKind(ROOT) };
  if (docker) return { canInstall: false, mode: 'docker', why: 'This copy runs in a container, so versions are changed by pulling another image: docker compose pull (or run the image tag you want).' };
  if (managed) return { canInstall: false, mode: managed, why: `This copy is looked after by ${managed === 'proxmox' ? 'the Proxmox helper script' : managed}: type “update” in the container’s console to update it.` };
  return { canInstall: true, why: null, mode: installKind(ROOT) };
}

let relCache = { at: 0, list: null };
/** The releases for the "choose a version" list, cached for a while (GitHub allows 60 unauthenticated calls an hour). */
export async function releases({ force = false } = {}) {
  if (!settings.online('updateCheck')) return [];
  if (!force && relCache.list && Date.now() - relCache.at < 3600_000) return relCache.list;
  relCache = { at: Date.now(), list: await fetchReleases({ prerelease: settings.get('updates').channel === 'beta' }) };
  return relCache.list;
}

export async function checkUpdate({ force = false } = {}) {
  const u = settings.get('updates');
  const policy = installPolicy();
  const base = { version: VERSION, pinned: u.pinned || null, canInstall: policy.canInstall, why: policy.why };
  if (!settings.online('updateCheck')) return { ...base, latest: null, disabled: true };
  const have = (latest) => {
    const newer = latest && cmpVer(latest.version, VERSION) > 0;
    return { ...base, latest, update: Boolean(newer && !u.pinned) }; // pinned: no update notices, the choice stays until it is lifted
  };
  if (!force && u.lastChecked && now() - u.lastChecked < 6 * 3600_000) return have(u.latest);
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MasterMusicManager' }, signal: AbortSignal.timeout(10_000) }).then((x) => x.json());
    const list = Array.isArray(r) ? r.filter((x) => !x.draft && (u.channel === 'beta' || !x.prerelease)) : [];
    // The highest version, not the newest release on the list (older versions can be released later, e.g. when tags are added afterwards).
    const newest = (re) => list.filter((x) => re.test(x.tag_name)).sort((a, b) => cmpVer(b.tag_name.replace(/^plugin-/, ''), a.tag_name.replace(/^plugin-/, '')))[0] || null;
    const app = newest(/^v\d/);
    const plugin = newest(/^plugin-v/);
    const latest = app ? { version: app.tag_name.replace(/^v/, ''), name: app.name, notes: app.body, url: app.html_url, date: app.published_at, plugin: plugin ? { version: plugin.tag_name.replace(/^plugin-v/, ''), url: plugin.html_url, notes: plugin.body } : null } : null;
    settings.set('updates', { lastChecked: now(), latest });
    return have(latest);
  } catch (e) {
    return { ...have(u.latest), error: e.message };
  }
}

/** A copy of the database before the version changes, so going back is possible. The newest five are kept. */
async function backupBeforeUpdate() {
  const dir = path.join(DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `pre-update-${VERSION}-${Date.now()}.sqlite`);
  await db.backup(dest);
  const old = fs.readdirSync(dir).filter((f) => f.startsWith('pre-update-')).sort().reverse().slice(5);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return dest;
}

function runUpdate({ version, pin }) {
  return async (ctx) => {
    UPD_LOCK.running = true;
    try {
      const r = await installVersion({
        root: ROOT,
        dataDir: DATA_DIR,
        version,
        backup: backupBeforeUpdate,
        log: (l) => ctx.log(l),
        step: (n, label, f) => ctx.progress(f, `Step ${n} of ${STEPS.length} · ${label}`),
      });
      const u = settings.get('updates');
      settings.set('updates', { pinned: pin ? version : null, history: [{ from: r.from, to: r.to, at: now(), backup: r.backup }, ...(u.history || [])].slice(0, 20) });
      ctx.log(`Installed ${r.to}. Restarting…`);
      setTimeout(() => restart(), 1500);
      return { restarting: true, from: r.from, to: r.to, backup: r.backup };
    } finally {
      UPD_LOCK.running = false;
    }
  };
}

function whichBin(b) {
  return new Promise((res) => execFile('sh', ['-c', `command -v ${b}`], (e, out) => res(e ? null : out.trim())));
}

/** Restart: under systemd (or any supervisor) exiting is enough; otherwise re-spawn ourselves. */
export function restart() {
  log.info('restarting');
  if (process.env.INVOCATION_ID || process.env.MMM_SUPERVISED) process.exit(0);
  const child = spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'ignore', cwd: process.cwd(), env: process.env });
  child.unref();
  setTimeout(() => process.exit(0), 300);
}

// ---- startup entry ----
export function unitFile({ user = os.userInfo().username, system = process.getuid?.() === 0 } = {}) {
  return `[Unit]
Description=Master Music Manager
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
${system ? `User=${user}\n` : ''}WorkingDirectory=${ROOT}
Environment=NODE_ENV=production
Environment=MMM_PORT=${PORT}
Environment=MMM_DATA_DIR=${DATA_DIR}
ExecStart=${process.execPath} ${path.join(ROOT, 'server/src/index.js')}
Restart=always
RestartSec=3

[Install]
WantedBy=${system ? 'multi-user.target' : 'default.target'}
`;
}

async function installStartup(ctx, enable) {
  const system = process.getuid?.() === 0;
  const file = system ? '/etc/systemd/system/master-music-manager.service' : path.join(os.homedir(), '.config/systemd/user/master-music-manager.service');
  const sc = system ? ['systemctl'] : ['systemctl', '--user'];
  if (!enable) {
    await ctx.run(sc[0], [...sc.slice(1), 'disable', 'master-music-manager'], { allowFail: true });
    fs.rmSync(file, { force: true });
    await ctx.run(sc[0], [...sc.slice(1), 'daemon-reload'], { allowFail: true });
    return { removed: file };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, unitFile({ system }));
  ctx.log(`Wrote ${file}`);
  await ctx.run(sc[0], [...sc.slice(1), 'daemon-reload']);
  await ctx.run(sc[0], [...sc.slice(1), 'enable', 'master-music-manager']);
  if (!system) {
    ctx.log('Letting it run without being logged in (loginctl enable-linger)');
    await ctx.run('loginctl', ['enable-linger', os.userInfo().username], { allowFail: true });
  }
  ctx.log('It starts with the computer now. It takes over from this process after the next restart.');
  return { file, system };
}

// ---- backup ----
const BACKUP_TABLES = ['settings', 'users', 'profiles', 'shares', 'scrobbles', 'local_playlists', 'artist_info', 'nodes', 'app_passwords', 'restore_points', 'sync_groups', 'taken_out'];

function exportBackup({ passphrase, includeSecrets }) {
  const data = {};
  for (const t of BACKUP_TABLES) data[t] = db.prepare(`SELECT * FROM ${t}`).all();
  // Sealed values are tied to this server's key; re-seal with the passphrase or drop them.
  const salt = crypto.randomBytes(16);
  const key = passphrase ? passphraseKey(passphrase, salt) : null;
  const reseal = (v) => (v && includeSecrets && key ? seal(unseal(v), key) : null);
  data.profiles = data.profiles.map((p) => ({ ...p, secret: reseal(p.secret) }));
  data.users = data.users.map((u) => ({ ...u, totp_secret: reseal(u.totp_secret) }));
  data.nodes = data.nodes.map((n) => ({ ...n, their_key: reseal(n.their_key) }));
  data.settings = data.settings.map((s) => {
    if (s.key !== 'auth' && s.key !== 'plugin' && s.key !== 'homelab') return s;
    const v = JSON.parse(s.value);
    if (s.key === 'homelab') return { ...s, value: JSON.stringify({ ...v, notify: { ...v.notify, url: '' }, metrics: { ...v.metrics, token: '' } }) }; // addresses with tokens in them stay on this machine
    if (s.key === 'auth' && v.discord?.clientSecret) v.discord.clientSecret = includeSecrets && key ? seal(v.discord.clientSecret, key) : '';
    if (s.key === 'plugin' && v.secret) v.secret = includeSecrets && key ? seal(v.secret, key) : '';
    return { ...s, value: JSON.stringify(v) };
  });
  data.restore_points = data.restore_points.map((r) => ({ ...r, file: null }));
  return { app: 'master-music-manager', version: VERSION, format: 1, created: now(), salt: key ? salt.toString('base64') : null, secrets: Boolean(includeSecrets && key), check: key ? seal('ok', key) : null, data };
}

function importBackup(b, { passphrase, mode = 'merge' }) {
  if (b.app !== 'master-music-manager') throw httpError(400, 'This is not a Master Music Manager backup');
  let key = null;
  if (b.secrets) {
    if (!passphrase) throw httpError(400, 'This backup has passwords inside. Enter its passphrase (or untick "restore passwords").');
    key = passphraseKey(passphrase, Buffer.from(b.salt, 'base64'));
    if (unseal(b.check, key) !== 'ok') throw httpError(400, 'Wrong passphrase');
  }
  const local = (v) => (v && key ? seal(unseal(v, key)) : null);
  const counts = {};
  tx(() => {
    for (const t of BACKUP_TABLES) {
      const rows = b.data?.[t];
      if (!Array.isArray(rows)) continue;
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      if (mode === 'replace' && t !== 'users') db.prepare(`DELETE FROM ${t}`).run();
      let n = 0;
      for (const raw of rows) {
        const r = { ...raw };
        if (t === 'profiles') r.secret = local(r.secret);
        if (t === 'users') r.totp_secret = local(r.totp_secret);
        if (t === 'nodes') r.their_key = local(r.their_key);
        if (t === 'restore_points') continue;
        if (t === 'settings' && (r.key === 'auth' || r.key === 'plugin')) {
          const v = JSON.parse(r.value);
          if (v.discord?.clientSecret) v.discord.clientSecret = key ? unseal(v.discord.clientSecret, key) || '' : '';
          if (v.secret) v.secret = key ? unseal(v.secret, key) || '' : '';
          r.value = JSON.stringify(v);
        }
        const keys = Object.keys(r).filter((k) => cols.includes(k)); // old/new versions: only shared columns
        if (!keys.length) continue;
        const verb = mode === 'replace' || t === 'settings' ? 'INSERT OR REPLACE' : 'INSERT OR IGNORE';
        const res = db.prepare(`${verb} INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => r[k]));
        n += res.changes;
      }
      counts[t] = n;
    }
  });
  return counts;
}

export function register(app) {
  app.get('/api/health', json(() => ({ ok: true, version: VERSION })));
  app.get(
    '/api/system',
    requireUser,
    json(async () => ({
      version: VERSION,
      repo: REPO_URL,
      node: process.version,
      platform: `${os.type()} ${os.release()} ${os.arch()}`,
      hostname: os.hostname(),
      uptime: process.uptime(),
      memory: process.memoryUsage().rss,
      dataDir: DATA_DIR,
      logDir: PATHS.logs,
      install: installKind(ROOT),
      supervised: Boolean(process.env.INVOCATION_ID || process.env.MMM_SUPERVISED),
      port: PORT,
      lanUrls: lanUrls(),
    })),
  );

  // ---- settings ----
  app.get(
    '/api/settings',
    requireUser,
    json((req) => {
      const s = settings.forClient();
      if (req.user.role === 'admin') return s;
      // Only what the interface needs; no keys, accounts or server details.
      return { appearance: s.appearance, player: s.player, shares: { siteName: s.shares.siteName }, setupDone: s.setupDone, public: s.public, privacy: { fullLocal: s.privacy.fullLocal } };
    }),
  );
  app.get('/api/settings/defaults', requireUser, json(() => settings.DEFAULTS));
  app.put(
    '/api/settings/:key',
    requireAdmin,
    json((req) => {
      const key = req.params.key;
      if (!(key in settings.DEFAULTS)) throw httpError(404, 'Unknown setting');
      const body = { ...req.body };
      if (key === 'auth' && body.discord?.clientSecret === '••••••') body.discord = { ...body.discord, clientSecret: settings.get('auth').discord.clientSecret };
      if (key === 'plugin' && body.secret === '••••••') delete body.secret;
      if (key === 'auth' && body.required && !db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) throw httpError(400, 'Create an admin account first, or you would lock yourself out');
      const v = settings.set(key, body);
      audit(req.user.id, 'settings', { key });
      return v;
    }),
  );
  app.get('/api/themes', requireUser, json(() => THEMES));
  // Fetch a theme from its address (install / update). Own servers on the LAN are fine here.
  app.get(
    '/api/themes/fetch',
    requireAdmin,
    json(async (req) => {
      const { safeFetch } = await import('./lib/net.js');
      const url = str(req.query.url, 2000);
      const r = await safeFetch(url, { maxBytes: 512 * 1024, allowPrivate: true, timeout: 15000 });
      const text = r.body.toString('utf8');
      if (/<html|<!doctype/i.test(text.slice(0, 200))) throw httpError(400, 'That address is a web page, not a CSS file');
      return { css: text, url: r.url };
    }),
  );

  // ---- jobs ----
  app.get('/api/jobs', requireUser, json((req) => jobs.list({ limit: Math.min(Number(req.query.limit) || 100, 500), kind: req.query.kind })));
  app.get('/api/jobs/:id', requireUser, json((req) => {
    const j = jobs.get(req.params.id);
    if (!j) throw httpError(404, 'That job is gone (finished and cleared, or from before a reset)');
    return { ...j, log: jobs.readLog(req.params.id, { tail: Number(req.query.tail) || 400_000 }) };
  }));
  app.get('/api/jobs/:id/log', requireUser, (req, res) => res.type('text/plain').attachment(`job-${req.params.id}.log`).send(jobs.readLog(req.params.id)));
  app.post('/api/jobs/:id/cancel', requireUser, json((req) => ({ ok: jobs.cancel(req.params.id) })));
  // Clearing the activity list: everyone's finished jobs for an admin, only your own for anybody else.
  app.delete('/api/jobs', requireUser, json((req) => ({ removed: jobs.clearFinished(req.user.role === 'admin' ? {} : { userId: req.user.id }) })));
  app.delete('/api/jobs/:id', requireUser, json((req) => {
    const j = jobs.get(req.params.id);
    if (j && req.user.role !== 'admin' && j.user_id !== req.user.id) throw httpError(403, 'That one isn’t yours');
    return { ok: jobs.remove(req.params.id) };
  }));
  // The same events over a WebSocket: browsers don't count an open WebSocket
  // as "the page is still loading" (they do for EventSource). index.js hands
  // upgrade requests to the app, so login and roles apply as for any route.
  // 256 KB: the biggest thing a window sends is the queue it is playing (playback sync). A bigger frame is refused, never fatal.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  app.get('/api/ws', requireUser, (req, res) => {
    if (!req.wsHead) return res.status(426).json({ error: 'Use a WebSocket here' });
    // Only our own pages may open it (no cross-site WebSocket hijacking).
    const origin = req.get('origin');
    try {
      if (!origin || new URL(origin).host !== (req.get('x-forwarded-host') || req.get('host'))) return res.status(403).end();
    } catch {
      return res.status(403).end();
    }
    res.detachSocket?.(req.socket);
    wss.handleUpgrade(req, req.socket, req.wsHead, (ws) => {
      const send = (type, data) => ws.readyState === 1 && ws.send(JSON.stringify({ type, data }));
      send('hello', { at: Date.now() }); // proves to the browser that messages get through
      // The demo's visitor has the admin role so every page shows, but must never see the server's log or other people's jobs.
      const admin = req.user?.role === 'admin' && process.env.MMM_DEMO !== '1';
      // Whose a job is never changes: ask the database once per job, not once per progress or log line.
      const owners = new Map();
      const mine = (id) => {
        if (admin) return true;
        if (!req.user?.id) return false;
        let yes = owners.get(id);
        if (yes === undefined) {
          yes = jobs.get(id)?.user_id === req.user.id;
          if (owners.size > 2000) owners.clear();
          owners.set(id, yes);
        }
        return yes;
      };
      // Admins see every job and the app log; an account only its own jobs; a visitor nothing.
      const offJobs = jobs.subscribe((e) => {
        if (e.type === 'job' ? mine(e.job?.id) : e.type === 'log' ? mine(e.id) : e.type === 'changed' ? Boolean(req.user) : admin) send(e.type, e);
      });
      const offLog = log.subscribe((e) => admin && e.level !== 'debug' && send('applog', e));
      // A connection that errors (a frame that is too big, a broken socket) is closed by the library: it must never take the server down.
      ws.on('error', () => {});
      // Nobody needs hundreds of messages in a few seconds: a flood is closed.
      let sent = 0;
      const window = setInterval(() => { sent = 0; }, 10_000);
      ws.on('message', () => { if (++sent > 400) ws.close(1008, 'Too many messages'); });
      playsync.attach(ws, req.user);
      const ping = setInterval(() => ws.readyState === 1 && ws.ping(), 25_000);
      ws.on('close', () => {
        clearInterval(ping);
        clearInterval(window);
        offJobs();
        offLog();
      });
    });
  });

  app.get('/api/events', requireUser, (req, res) => {
    const send = sendSse(res);
    const offJobs = jobs.subscribe((e) => send(e.type, e));
    const offLog = log.subscribe((e) => e.level !== 'debug' && send('applog', e));
    req.on('close', () => {
      offJobs();
      offLog();
    });
  });

  // ---- logs ----
  app.get(
    '/api/logs',
    requireAdmin,
    json(() => {
      const files = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const f = path.join(d, e.name);
          if (e.isDirectory()) walk(f);
          else {
            const st = fs.statSync(f);
            files.push({ name: path.relative(PATHS.logs, f), size: st.size, modified: st.mtimeMs });
          }
        }
      };
      walk(PATHS.logs);
      return { dir: PATHS.logs, files: files.sort((a, b) => b.modified - a.modified), recent: log.recent().slice(-500) };
    }),
  );
  app.get('/api/logs/file', requireAdmin, (req, res, next) => {
    const f = path.resolve(PATHS.logs, str(req.query.name, 500));
    if (!f.startsWith(PATHS.logs)) return next(httpError(400, 'Bad path'));
    if (!fs.existsSync(f)) return next(httpError(404, 'No such log'));
    if (bool(req.query.download)) res.attachment(path.basename(f));
    const tail = Number(req.query.tail) || 0;
    if (tail) {
      const st = fs.statSync(f);
      const fd = fs.openSync(f, 'r');
      const len = Math.min(tail, st.size);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      fs.closeSync(fd);
      return res.type('text/plain').send(buf.toString());
    }
    res.type('text/plain').sendFile(f);
  });
  app.get('/api/logs/export', requireAdmin, async (req, res) => {
    res.attachment(`mmm-logs-${new Date().toISOString().slice(0, 10)}.zip`);
    const z = new ZipArchive({ zlib: { level: 9 } });
    z.pipe(res);
    z.directory(PATHS.logs, 'logs');
    z.append(JSON.stringify({ version: VERSION, node: process.version, os: `${os.type()} ${os.release()}`, at: new Date().toISOString() }, null, 2), { name: 'about.json' });
    await z.finalize();
  });
  // Delete one log file (the running app log is emptied instead), or every log older than some days.
  app.delete('/api/logs/file', requireAdmin, json((req) => {
    const f = path.resolve(PATHS.logs, str(req.query.name, 500));
    if (!f.startsWith(PATHS.logs + path.sep)) throw httpError(400, 'Bad path');
    if (!fs.existsSync(f)) throw httpError(404, 'No such log');
    const size = fs.statSync(f).size;
    if (f === log.file) fs.truncateSync(f, 0);
    else fs.rmSync(f, { force: true });
    audit(req.user.id, 'logs.delete', { name: path.relative(PATHS.logs, f) });
    return { freed: size };
  }));
  app.delete('/api/logs', requireAdmin, json(() => {
    for (const f of fs.readdirSync(PATHS.jobs)) fs.rmSync(path.join(PATHS.jobs, f), { force: true });
    jobs.clearFinished();
    return { ok: true };
  }));
  app.get('/api/audit', requireAdmin, json((req) => db.prepare('SELECT a.*, u.username FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY ts DESC LIMIT ?').all(Math.min(Number(req.query.limit) || 300, 5000))));

  // ---- updates / restart / startup ----
  app.get('/api/update', requireUser, json((req) => checkUpdate({ force: bool(req.query.force) })));
  // Every release with what changed, to look at (and to choose from).
  app.get('/api/versions', requireUser, json(async (req) => {
    const policy = installPolicy();
    const list = await releases({ force: bool(req.query.force) }).catch((e) => { throw httpError(502, `Couldn’t get the list from GitHub: ${e.message}`); });
    const u = settings.get('updates');
    return { current: VERSION, pinned: u.pinned || null, history: u.history || [], ...policy, releases: list.map((r) => ({ ...r, relation: cmpVer(r.version, VERSION) > 0 ? 'newer' : cmpVer(r.version, VERSION) < 0 ? 'older' : 'current' })) };
  }));
  // Install a version (default: the newest). Going to an older one needs `downgrade: true`: the page asks first.
  app.post('/api/update', requireAdmin, json(async (req) => {
    const policy = installPolicy();
    if (!policy.canInstall) throw httpError(409, policy.why);
    if (UPD_LOCK.running) throw httpError(409, 'An update is already running');
    const u = settings.get('updates');
    const target = String(req.body.version || (await checkUpdate({ force: true })).latest?.version || '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(target)) throw httpError(400, 'Say which version');
    if (cmpVer(target, VERSION) === 0) throw httpError(400, `${VERSION} is what is installed already`);
    if (cmpVer(target, VERSION) < 0 && !bool(req.body.downgrade)) throw httpError(409, 'Going back to an older version needs your confirmation', { code: 'downgrade' });
    if (u.pinned && u.pinned !== target && !bool(req.body.unpin)) throw httpError(409, `This copy is held at ${u.pinned}. Lift that first, or choose to leave it.`, { code: 'pinned' });
    let known = await releases().catch(() => null);
    // The list is cached for an hour and a release may be newer than that: look again before saying it doesn't exist.
    if (known?.length && !known.some((r) => r.version === target)) known = await releases({ force: true }).catch(() => null);
    if (known?.length && !known.some((r) => r.version === target)) throw httpError(404, `There is no release ${target}`);
    audit(req.user.id, 'update.install', { from: VERSION, to: target, downgrade: cmpVer(target, VERSION) < 0, pin: bool(req.body.pin) });
    return { job: jobs.start('update', `${cmpVer(target, VERSION) < 0 ? 'Going back to' : 'Updating to'} ${target}`, runUpdate({ version: target, pin: bool(req.body.pin) }), { userId: req.user.id }), target };
  }));
  // Hold this copy at one version (no update notices), or let it follow the newest again.
  app.post('/api/update/pin', requireAdmin, json((req) => {
    const v = req.body.version ? String(req.body.version).replace(/^v/, '') : null;
    if (v && !/^\d+\.\d+\.\d+$/.test(v)) throw httpError(400, 'That is not a version number');
    settings.set('updates', { pinned: v });
    audit(req.user.id, 'update.pin', { version: v });
    return { pinned: v };
  }));
  app.post('/api/restart', requireAdmin, json((req) => {
    audit(req.user.id, 'restart');
    setTimeout(restart, 500);
    return { ok: true };
  }));
  app.get('/api/startup', requireAdmin, json(() => {
    const system = process.getuid?.() === 0;
    const file = system ? '/etc/systemd/system/master-music-manager.service' : path.join(os.homedir(), '.config/systemd/user/master-music-manager.service');
    return { installed: fs.existsSync(file), file, system, unit: unitFile({ system }), supervised: Boolean(process.env.INVOCATION_ID), platform: process.platform };
  }));
  app.post('/api/startup', requireAdmin, json((req) => {
    if (process.platform !== 'linux') throw httpError(400, 'Automatic startup entries are made for Linux (systemd). See the README for other systems.');
    return { job: jobs.start('system', bool(req.body.enable) ? 'Start with the computer' : 'Remove the startup entry', (ctx) => installStartup(ctx, bool(req.body.enable)), { userId: req.user.id }) };
  }));

  // ---- backup ----
  app.post('/api/backup/export', requireAdmin, json((req, res) => {
    const b = exportBackup({ passphrase: str(req.body.passphrase, 500), includeSecrets: bool(req.body.includeSecrets) });
    audit(req.user.id, 'backup.export', { secrets: b.secrets });
    res.attachment(`mmm-backup-${new Date().toISOString().slice(0, 10)}.json`).type('application/json').send(JSON.stringify(b));
  }));
  app.post(
    '/api/backup/import',
    requireAdmin,
    express.json({ limit: '200mb' }),
    json((req) => {
      let backup = req.body.backup;
      if (req.body.upload) {
        const u = take(String(req.body.upload), req.user.id);
        backup = JSON.parse(fs.readFileSync(u.file, 'utf8'));
        fs.rmSync(u.file, { force: true });
      }
      const counts = importBackup(backup, { passphrase: str(req.body.passphrase, 500), mode: req.body.mode === 'replace' ? 'replace' : 'merge' });
      audit(req.user.id, 'backup.import', counts);
      return { ok: true, counts, restartRecommended: true };
    }),
  );

  // ---- the Navidrome plugin ----
  const pluginAuth = (req, _res, next) => {
    const p = settings.get('plugin');
    const got = String(req.get('authorization') || '').replace(/^Bearer /, '');
    if (!p.secret || !safeEqual(sha256(got), sha256(p.secret))) return next(httpError(401, 'Wrong plugin secret'));
    settings.set('plugin', { lastSeen: now(), version: req.get('x-mmm-plugin') || p.version });
    next();
  };
  app.post('/api/plugin/secret', requireAdmin, json(() => {
    const secret = token(24);
    settings.set('plugin', { secret });
    return { secret };
  }));
  app.get('/api/plugin/status', requireUser, json(() => {
    const p = settings.get('plugin');
    return { configured: Boolean(p.secret), lastSeen: p.lastSeen, version: p.version, port: PORT };
  }));
  app.post('/api/plugin/scrobble', express.json({ limit: '2mb' }), pluginAuth, json((req) => {
    const b = req.body || {};
    const t = b.track || {};
    const profile = db.prepare("SELECT id FROM profiles WHERE kind = 'navidrome' AND owner_id IS NULL ORDER BY sort LIMIT 1").get();
    return mergeScrobbles([{ ts: b.timestamp, title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, duration: t.duration, mbid: t.mbzRecordingId }], { profileId: profile?.id, username: b.username, source: 'navidrome-plugin' });
  }));
  app.post('/api/plugin/history', express.json({ limit: '50mb' }), pluginAuth, json((req) => {
    const items = (req.body.items || []).map((i) => ({ ts: i.ts, title: i.title, artist: i.artist, album: i.album, duration: i.duration, mbid: i.mbid }));
    const profile = db.prepare("SELECT id FROM profiles WHERE kind = 'navidrome' AND owner_id IS NULL ORDER BY sort LIMIT 1").get();
    return mergeScrobbles(items, { profileId: profile?.id, username: req.body.username, source: 'navidrome-history' });
  }));
  const nowPlaying = PLUGIN_PLAYING;
  app.post('/api/plugin/playback', express.json(), pluginAuth, json((req) => {
    nowPlaying.set(`${req.body.username}:${req.body.playerId || ''}`, { ...req.body, at: now() });
    return { ok: true };
  }));
  app.get('/api/plugin/now-playing', requireUser, json(() => [...nowPlaying.values()].filter((x) => now() - x.at < 10 * 60_000 && x.state !== 'stopped')));
  app.get('/api/plugin/artist', pluginAuth, json((req) => aboutByName(str(req.query.name, 300)) || {}));
}
