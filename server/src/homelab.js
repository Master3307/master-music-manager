// For home servers: scheduled copies of the database, messages when something needs you, and a metrics page for Prometheus.
// Switched on in Settings → Homelab; nothing here runs until then.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import { DATA_DIR, VERSION } from './config.js';
import { db, now, audit } from './db.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import { log } from './lib/log.js';
import { httpError, json } from './lib/http.js';
import { requireAdmin } from './auth.js';
import { cmpVer } from './updater.js';
import { isPrivate } from './lib/net.js';

const DIR = path.join(DATA_DIR, 'backups');
const cfg = () => settings.get('homelab');
const scheduled = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.startsWith('scheduled-')).sort() : []);

// ---------- messages ----------
/** One message to the place chosen in settings (ntfy, Discord or a plain webhook). Never throws: a broken target must not break the app. */
export async function notify(event, title, body = '') {
  const n = cfg().notify;
  if (!n.url || (event !== 'test' && !n.on[event])) return false;
  let u;
  try {
    u = new URL(n.url);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
  } catch {
    return false;
  }
  // Privacy mode keeps messages on your own network.
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!settings.online() && !(net.isIP(host) ? isPrivate(host) : /\.(local|lan|home|internal)$|^[^.]+$/.test(host))) return false;
  const text = body ? `${title}\n${body}` : title;
  const req = n.kind === 'discord'
    ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: `**${title}**${body ? `\n${body}` : ''}`.slice(0, 1900) }) }
    : n.kind === 'webhook'
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'master-music-manager', event, title, body, at: new Date().toISOString() }) }
      : { headers: { Title: title.replace(/[^\x20-\x7e]/g, '?'), Tags: 'musical_note' }, body: body || title }; // ntfy
  try {
    const r = await fetch(u, { method: 'POST', ...req, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) log.warn(`notification: ${u.host} answered ${r.status}`);
    return r.ok;
  } catch (e) {
    log.warn(`notification: ${e.message}`);
    return false;
  }
}

// ---------- backups ----------
export async function backupNow({ reason = 'schedule' } = {}) {
  fs.mkdirSync(DIR, { recursive: true });
  const dest = path.join(DIR, `scheduled-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  try {
    await db.backup(dest);
    for (const f of scheduled().slice(0, -Math.max(1, cfg().backup.keep))) fs.rmSync(path.join(DIR, f), { force: true });
    const mb = (fs.statSync(dest).size / 1048576).toFixed(1);
    await notify('backupDone', 'Backup made', `${path.basename(dest)} (${mb} MB)`);
    return dest;
  } catch (e) {
    fs.rmSync(dest, { force: true });
    await notify('backupFailed', 'Backup failed', e.message);
    throw e;
  }
}
const lastBackup = () => { const f = scheduled().at(-1); return f ? fs.statSync(path.join(DIR, f)).mtimeMs : 0; };

async function tick() {
  const c = cfg();
  if (c.backup.enabled && now() - lastBackup() >= Math.max(1, c.backup.everyHours) * 3600_000) await backupNow().catch((e) => log.warn(`scheduled backup: ${e.message}`));
  const latest = settings.get('updates').latest?.version;
  if (latest && cmpVer(latest, VERSION) > 0 && c.lastNotifiedVersion !== latest && !settings.get('updates').pinned) {
    settings.set('homelab', { lastNotifiedVersion: latest });
    await notify('updateAvailable', `Master Music Manager ${latest} is out`, `You have ${VERSION}. Settings → System & updates.`);
  }
}

// ---------- metrics ----------
function metrics() {
  const one = (sql) => db.prepare(sql).get();
  const lines = [];
  const g = (name, help, value, labels = '') => lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name}${labels} ${value}`);
  g('mmm_info', 'Version of the running app', 1, `{version="${VERSION}"}`);
  g('mmm_uptime_seconds', 'Seconds since the app started', Math.round(process.uptime()));
  g('mmm_tracks', 'Songs in the libraries on this machine', one('SELECT COUNT(*) n FROM tracks').n);
  g('mmm_library_bytes', 'Size of those songs', one('SELECT COALESCE(SUM(size),0) n FROM tracks').n);
  g('mmm_users', 'Accounts', one('SELECT COUNT(*) n FROM users').n);
  g('mmm_shares', 'Share links', one('SELECT COUNT(*) n FROM shares').n);
  g('mmm_scrobbles', 'Listens recorded', one('SELECT COUNT(*) n FROM scrobbles').n);
  lines.push('# HELP mmm_jobs Jobs by state', '# TYPE mmm_jobs gauge');
  for (const r of db.prepare('SELECT status, COUNT(*) n FROM jobs GROUP BY status').all()) lines.push(`mmm_jobs{status="${r.status}"} ${r.n}`);
  g('mmm_last_backup_timestamp_seconds', 'When the last scheduled backup was made (0 = none)', Math.round(lastBackup() / 1000));
  g('mmm_database_bytes', 'Size of the database file', fs.statSync(path.join(DATA_DIR, 'mmm.sqlite')).size);
  g('mmm_load1', 'Machine load, one minute', os.loadavg()[0].toFixed(2));
  return `${lines.join('\n')}\n`;
}
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function register(app) {
  app.get('/api/metrics', (req, res, next) => {
    const m = cfg().metrics;
    const got = String(req.get('authorization') || '').replace(/^Bearer /, '') || String(req.query.token || '');
    if (!m.enabled || !m.token || !same(got, m.token)) return next(httpError(m.enabled ? 401 : 404, 'Not available'));
    res.type('text/plain; version=0.0.4').send(metrics());
  });
  app.get('/api/homelab', requireAdmin, json(() => ({ backups: scheduled().reverse().map((f) => ({ file: f, size: fs.statSync(path.join(DIR, f)).size, at: fs.statSync(path.join(DIR, f)).mtimeMs })), dir: DIR })));
  app.post('/api/homelab/backup', requireAdmin, json(async (req) => { const f = await backupNow({ reason: 'manual' }); audit(req.user.id, 'backup.scheduled-now', {}); return { file: path.basename(f) }; }));
  app.post('/api/homelab/test', requireAdmin, json(async () => {
    if (!(await notify('test', 'Test from Master Music Manager', 'If you can read this, messages work.'))) throw httpError(400, 'It did not arrive. Check the address (and that this machine can reach it).');
    return { ok: true };
  }));
  app.post('/api/homelab/token', requireAdmin, json(() => ({ token: settings.set('homelab', { metrics: { ...cfg().metrics, token: crypto.randomBytes(24).toString('base64url') } }).metrics.token })));
  // A big import can fail 80 songs in seconds: the first one is sent at once, the rest as one summary a minute later.
  let lastSent = 0;
  let held = 0;
  jobs.subscribe((e) => {
    if (e.type !== 'job' || e.job?.status !== 'failed' || e.job.kind === 'scan') return;
    if (Date.now() - lastSent > 60_000) {
      lastSent = Date.now();
      notify('jobFailed', `Failed: ${e.job.title}`, String(e.job.error || '').slice(0, 300));
    } else if (!held++) {
      setTimeout(() => { notify('jobFailed', `${held} more jobs failed`, 'Look at Activity in the app.'); held = 0; lastSent = Date.now(); }, 60_000).unref();
    }
  });
  setTimeout(() => tick().catch(() => {}), 60_000).unref();
  setInterval(() => tick().catch(() => {}), 10 * 60_000).unref();
}
