// The public demo (MMM_DEMO=1; see docs/demo.md). One shared "demo" account that anybody gets without logging in, a library of
// free-licensed music, and walls: a default-deny list of what can be changed, harsh per-address rate limits, a hard cap on the
// disk the demo may use, files that are cleaned out within minutes, and a full reset every few hours. Everything here only
// exists to make a public instance harmless; none of it runs unless MMM_DEMO=1.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, PATHS, ROOT, PORT } from './config.js';
import { DEMO, DEMO_LIBRARY } from './demoPrepare.js';
import { db, now, audit } from './db.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import * as lib from './library/index.js';
import { log } from './lib/log.js';
import { sizeOf } from './storage.js';

export { DEMO };
const num = (v, d) => (Number(v) > 0 ? Number(v) : d);
export const LIMITS = {
  resetHours: num(process.env.MMM_DEMO_RESET_HOURS, 3),
  capBytes: num(process.env.MMM_DEMO_MAX_MB, 690) * 1024 * 1024, // the most the demo may ever use: data folder and library together
  fileBytes: 25 * 1024 * 1024, // one upload
  ttlMs: num(process.env.MMM_DEMO_TTL_MIN, 20) * 60_000, // how long uploads, exports and the inbox are kept
};
const STARTED = Date.now();
export const resetAt = () => STARTED + LIMITS.resetHours * 3600_000;

export const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'demo/catalog.json'), 'utf8'));
export const SEED_KEY = crypto.randomBytes(16).toString('hex'); // lets the demo's own start-up requests through the walls
const DEMO_FILES = path.join(ROOT, 'demo');
const asDataUrl = (name) => `data:image/jpeg;base64,${fs.readFileSync(path.join(DEMO_FILES, 'covers', `${name}.jpg`)).toString('base64')}`;
const stations = new Set(CATALOG.radios.map((r) => r.streamUrl));

/** The songs in "Unsorted" are answered from the catalog (instant, always the same); any other song goes to the real lookup. */
async function lookup(req) {
  const lib = await import('./library/index.js');
  const t = req.body?.track?.id ? lib.byId(req.body.track.pid, req.body.track.id) : null;
  const base = (t?.filename || t?.path || '').split('/').pop().toLowerCase();
  const hit = CATALOG.unsorted.find((u) => u.file.toLowerCase() === base);
  if (!hit) return null; // anything else is looked up for real (rate limited)
  const fields = { ...hit.answer, year: Number(hit.answer.year), track: Number(hit.answer.track) };
  const text = fs.existsSync(path.join(DEMO_FILES, 'lyrics', `${hit.lyrics}.lrc`)) ? fs.readFileSync(path.join(DEMO_FILES, 'lyrics', `${hit.lyrics}.lrc`), 'utf8') : null;
  return {
    fields,
    from: Object.fromEntries(Object.keys(fields).map((k) => [k, 'Demo catalog'])),
    conflicts: [],
    covers: [{ url: asDataUrl(hit.cover), from: 'Demo catalog' }],
    custom: {},
    lyrics: text ? { provider: 'Demo catalog', score: 100, synced: true, text } : null,
    current: Object.fromEntries(Object.keys(fields).map((k) => [k, t?.[k] ?? null])),
    link: null,
    sources: [{ label: 'Demo catalog', url: null, auto: true, fields: Object.keys(fields).length }],
    errors: [],
  };
}

// ---------- what may be changed ----------
const NO = { error: 'This is not available in the public demo.', demo: true };
// Reading is default-deny too: only what the interface needs to browse, play and look at the mock account.
const GET_OK = /^\/api\/(p\/|demo|health|events|ws|jobs|settings$|shares$|library\/fields$|profiles$|nodes(\/states)?$|auth\/(me|config)|themes|features$|queue|stats|scrobbles$|lyrics|smart|editor|export|inbox|uploads|trash|player-gifs|fetch-image|recognize\/providers|managed-tag|account\/prefs|midi\/soundfonts|radios\/stream)/;
// Changing is only allowed here (everything else is refused).
const WRITE_OK = [
  /^\/api\/auth\/logout$/,
  /^\/api\/account\/prefs$/,
  /^\/api\/uploads(\/|$)/,
  /^\/api\/inbox(\/|$)/,
  /^\/api\/export(\/|$)/,
  /^\/api\/trash(\/|$)/,
  /^\/api\/queue(\/|$)/,
  /^\/api\/shares(\/|$)/,
  /^\/api\/jobs(\/|$)/,
  /^\/api\/lyrics\/parse$/,
  /^\/api\/editor\//,
  /^\/api\/details-from$/,
  /^\/api\/p\/[^/]+\//,
];
// Even inside a library: no fetching of addresses, no stations.
const P_DENIED = /^\/api\/p\/[^/]+\/(radios(\/|$)|service-scan|image\/radio|tracks\/[^/]+\/(replace-audio|canvas)|taken-out\/back)(\/|$)/;

/** May this request be made in the demo? (method, path) */
export function allowed(method, p) {
  if (!p.startsWith('/api/')) return true; // the web app, and the public share pages
  if (method === 'GET' || method === 'HEAD') return GET_OK.test(p) && !/^\/api\/p\/[^/]+\/(service-scan|folders|directory)(\/|$)/.test(p);
  if (P_DENIED.test(p)) return false;
  return WRITE_OK.some((re) => re.test(p));
}

// ---------- rate limits ----------
/** A sliding window per key: `hit(key)` is false when the limit for the window is used up. */
export function makeLimiter(limit, windowMs, clock = Date.now) {
  const seen = new Map();
  return {
    hit(key) {
      const t = clock();
      const list = (seen.get(key) || []).filter((x) => t - x < windowMs);
      if (list.length >= limit) {
        seen.set(key, list);
        return { ok: false, retryAfter: Math.ceil((windowMs - (t - list[0])) / 1000) };
      }
      list.push(t);
      seen.set(key, list);
      return { ok: true };
    },
    sweep() {
      const t = clock();
      for (const [k, l] of seen) if (!l.some((x) => t - x < windowMs)) seen.delete(k);
    },
  };
}
const api = makeLimiter(150, 60_000); // any request to the API
const media = makeLimiter(500, 60_000); // covers and songs (a page loads dozens)
const heavy = makeLimiter(10, 60_000); // anything that makes the server work: uploads, edits, exports, rendering
const heavyHour = makeLimiter(90, 3600_000);
const shareMake = makeLimiter(8, 3600_000);
// Looking things up online uses other people's free services: few per visitor, and a ceiling for everybody together.
const lookupMin = makeLimiter(6, 60_000);
const lookupHour = makeLimiter(40, 3600_000);
const lookupAll = makeLimiter(500, 3600_000);
setInterval(() => [api, media, heavy, heavyHour, shareMake, lookupMin, lookupHour, lookupAll].forEach((l) => l.sweep()), 120_000).unref();

const isLoopback = (a) => /^(::1|127\.|::ffff:127\.)/.test(String(a || ''));
/** The visitor's address: behind the Cloudflare tunnel (from this machine) it is in a header, else it is the connection. */
export function clientIp(req) {
  const peer = req.socket?.remoteAddress;
  const cf = req.get?.('cf-connecting-ip');
  return String((isLoopback(peer) && cf) || req.ip || peer || 'unknown');
}
const HEAVY = /^\/api\/(uploads|inbox|export|editor)(\/|$)|\/(edit\/(apply|preview)|waveform|midi|merge|compare|rescan|duplicates\/scan|managed-tag)(\/|$)/;
const MEDIA = /\/(stream|cover|canvas|image|file)(\/|$)|^\/share\/[^/]+\/(stream|cover\.jpg|art|download)/;

let visitor = null; // the shared demo account, set once it exists

// ---------- the disk ----------
let usage = { at: 0, bytes: 0 };
export async function used({ fresh = false } = {}) {
  if (!fresh && Date.now() - usage.at < 8000) return usage.bytes;
  const [a, b] = await Promise.all([sizeOf(DATA_DIR), sizeOf(DEMO_LIBRARY)]);
  usage = { at: Date.now(), bytes: a.bytes + b.bytes };
  return usage.bytes;
}

/** The wall, in front of every request. */
export function guard(req, res, next) {
  if (!DEMO) return next();
  res.set('X-Demo', '1');
  const p = req.path;
  // Everybody is the demo visitor (no login, no session to pile up).
  if (visitor && (!req.user || req.user.anonymous || req.user.guest)) req.user = visitor;
  if (req.get('x-demo-seed') === SEED_KEY && isLoopback(req.socket?.remoteAddress)) return next();
  if ((req.method === 'POST' && p === '/api/details-from') || p === '/api/fetch-image') {
    const ipL = clientIp(req);
    const r = [lookupMin.hit(ipL), lookupHour.hit(ipL), lookupAll.hit('all')].find((x) => !x.ok);
    if (r) return res.set('Retry-After', String(r.retryAfter)).status(429).json({ error: `The demo shares its lookups with everybody and this one is used up for now. Try again in ${Math.ceil(r.retryAfter / 60)} min.`, demo: true });
    if (p === '/api/fetch-image') return next(); // an address given by the lookup's own cover picks; the server refuses private addresses
    // No pasted links and no listening to the song: the search by title and artist only.
    req.body = { query: String(req.body?.query || '').slice(0, 120), track: req.body?.track, inbox: req.body?.inbox, urls: [], recognize: false };
    return lookup(req).then((c) => (c ? res.json(c) : next()), (e) => res.status(500).json({ error: e.message }));
  }
  if (p === '/api/radios/stream' && !stations.has(String(req.query.url || ''))) return res.status(403).json(NO);
  if (!allowed(req.method, p)) return res.status(403).json(NO);
  const ip = clientIp(req);
  const slow = (r) => res.set('Retry-After', String(r.retryAfter)).status(429).json({ error: `Slow down: the demo is shared by everybody. Try again in ${r.retryAfter} s.`, demo: true });
  if (MEDIA.test(p)) {
    const r = media.hit(ip);
    if (!r.ok) return slow(r);
    return next();
  }
  if (p.startsWith('/api/')) {
    let r = api.hit(ip);
    if (!r.ok) return slow(r);
    const writes = !['GET', 'HEAD'].includes(req.method);
    if (HEAVY.test(p) && (writes || /waveform|midi/.test(p))) {
      r = heavy.hit(ip);
      if (!r.ok) return slow(r);
      r = heavyHour.hit(ip);
      if (!r.ok) return slow(r);
      if (usage.bytes > LIMITS.capBytes * 0.95) return res.status(507).json({ error: 'The demo is full. It is wiped and starts fresh soon.', demo: true });
    }
    if (req.method === 'POST' && p === '/api/shares') {
      r = shareMake.hit(ip);
      if (!r.ok) return slow(r);
    }
    // Starting an upload: how big, and is there room?
    if (req.method === 'POST' && p === '/api/uploads') {
      const size = Number(req.body?.size);
      if (size > LIMITS.fileBytes) return res.status(413).json({ error: `Files can be ${Math.round(LIMITS.fileBytes / 1048576)} MB at most in the demo.`, demo: true });
      if (usage.bytes + (size || 0) > LIMITS.capBytes * 0.9) return res.status(507).json({ error: 'The demo is full. It is wiped and starts fresh soon.', demo: true });
    }
  }
  next();
}

// ---------- tidying: short-lived files, and the hard cap ----------
async function removeOlder(dir, ms) {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(f);
        try { if (!fs.readdirSync(f).length && Date.now() - fs.statSync(f).mtimeMs > ms) fs.rmdirSync(f); } catch {}
      } else if (Date.now() - fs.statSync(f).mtimeMs > ms) { fs.rmSync(f, { force: true }); n++; }
    }
  };
  try { walk(dir); } catch {}
  return n;
}
/** Files that visitors made (not the seed) in the library, newest first. */
function visitorFiles() {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name !== '.demo') {
        const st = fs.statSync(f);
        if (st.mtimeMs > STARTED) out.push({ f, t: st.mtimeMs, size: st.size });
      }
    }
  };
  try { walk(DEMO_LIBRARY); } catch {}
  return out.sort((a, b) => b.t - a.t);
}
export async function janitor() {
  await removeOlder(PATHS.exports, LIMITS.ttlMs);
  await removeOlder(PATHS.uploads, LIMITS.ttlMs);
  await removeOlder(PATHS.inbox, LIMITS.ttlMs);
  await removeOlder(PATHS.cache, 10 * 60_000);
  db.prepare("DELETE FROM inbox WHERE created_at < ?").run(Date.now() - LIMITS.ttlMs); // the files went above; rows would point at nothing
  let bytes = await used({ fresh: true });
  if (bytes > LIMITS.capBytes * 0.95) {
    // Over the line: clear everything short-lived at once, then what visitors added (newest first), until there is room.
    for (const d of [PATHS.exports, PATHS.uploads, PATHS.inbox, PATHS.cache]) await removeOlder(d, 0);
    bytes = await used({ fresh: true });
    for (const v of visitorFiles()) {
      if (bytes <= LIMITS.capBytes * 0.85) break;
      fs.rmSync(v.f, { force: true });
      bytes -= v.size;
    }
    log.warn(`The demo was over its ${Math.round(LIMITS.capBytes / 1048576)} MB limit: tidied to ${Math.round(bytes / 1048576)} MB`);
  }
}

// ---------- the account and the library ----------
function loadVisitor() {
  const u = db.prepare("SELECT * FROM users WHERE username = 'demo'").get();
  visitor = { id: u.id, username: 'demo', displayName: u.display_name, role: u.role, provider: 'local', prefs: JSON.parse(u.prefs || '{}'), extraPerms: JSON.parse(u.perms || '[]'), hasPassword: false, totp: false };
}
async function seedAccount() {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return loadVisitor();
  const unusable = () => crypto.randomBytes(32).toString('hex');
  const { hashPassword } = await import('./lib/crypto.js');
  const admin = crypto.randomUUID();
  // An owner nobody can log in as (a long random password nobody sees), so the app never offers its first-run setup.
  db.prepare("INSERT INTO users (id, username, display_name, password_hash, role, provider, created_at) VALUES (?, 'owner', 'Owner', ?, 'admin', 'local', ?)").run(admin, await hashPassword(unusable()), now());
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO users (id, username, display_name, password_hash, role, provider, perms, created_at) VALUES (?, 'demo', 'Demo visitor', ?, 'admin', 'local', ?, ?)").run(id, await hashPassword(unusable()), '[]', now()); // admin so every page shows; the walls above are what holds
  const pid = crypto.randomUUID();
  db.prepare("INSERT INTO profiles (id, name, kind, local_path, options, owner_id, created_at, sort) VALUES (?, 'Demo library', 'local', ?, '{}', NULL, ?, 1)").run(pid, DEMO_LIBRARY, now());
  settings.set('setupDone', true);
  settings.set('auth', { required: false, guestAccess: 'listen' });
  settings.set('privacy', { fullLocal: false, updateCheck: false, musicbrainz: true, coverSearch: true, lyrics: true, lastfm: false }); // keyless lookups only (MusicBrainz, Deezer, Apple Music, lyrics), rate limited
  settings.set('shares', { siteName: 'Demo Master Music Manager' });
  if (process.env.MMM_DEMO_URL) settings.set('public', { url: process.env.MMM_DEMO_URL });
  const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(pid);
  await jobs.wait(lib.scan(profile, { full: true }));
  loadVisitor();
  const { seedMock } = await import('./demoSeed.js');
  await seedMock({ profile, userId: visitor.id, username: 'demo', port: PORT });
  const songs = db.prepare('SELECT COUNT(*) n FROM tracks WHERE profile_id = ?').get(pid).n;
  audit(admin, 'demo.seed', { songs });
  log.info(`Demo ready: ${songs} songs, resets at ${new Date(resetAt()).toISOString()}`);
}

export function register(app) {
  app.get('/api/demo', async (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ demo: DEMO, resetAt: DEMO ? resetAt() : null, resetHours: LIMITS.resetHours, maxMb: Math.round(LIMITS.capBytes / 1048576), usedMb: DEMO ? Math.round((await used()) / 1048576) : 0, ttlMin: Math.round(LIMITS.ttlMs / 60000) });
  });
}

/** After the server is up: make the account and library, and start the clocks (tidying, and the reset). */
export async function start() {
  if (!DEMO) return;
  await seedAccount();
  await used({ fresh: true });
  setInterval(() => janitor().catch((e) => log.warn(`demo tidy-up: ${e.message}`)), 30_000).unref();
  // The end of this run: the service manager starts the server again, which starts from the seed.
  const wait = Math.max(5000, resetAt() - Date.now());
  setTimeout(() => {
    log.info('Demo reset: starting again from the seed');
    process.exit(0);
  }, wait).unref();
  // (unref: the HTTP server keeps the process alive.)
}

