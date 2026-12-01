// Where the disk space goes, what can be cleaned up, and the tidy-up that runs by itself
// (Settings → Storage). Music files are never touched here; only what Master Music Manager keeps for itself.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PATHS } from './config.js';
import { db, audit } from './db.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import * as lib from './library/index.js';
import { log } from './lib/log.js';
import { httpError, json, str } from './lib/http.js';
import { requireAdmin } from './auth.js';
import { getProfile } from './services/index.js';

/** Bytes and number of files under a path (a file counts as itself). */
export async function sizeOf(p) {
  let bytes = 0;
  let files = 0;
  const walk = async (d) => {
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) await walk(f);
      else {
        try {
          bytes += (await fsp.lstat(f)).size;
          files++;
        } catch {}
      }
    }
  };
  try {
    const st = await fsp.lstat(p);
    if (st.isDirectory()) await walk(p);
    else {
      bytes = st.size;
      files = 1;
    }
  } catch {}
  return { bytes, files };
}

const DAY = 86400e3;

/** Is `dir` strictly inside `root`? (A folder setting like "../" must never point a delete outside the library.) */
export const isInside = (dir, root) => path.resolve(dir).startsWith(path.resolve(root) + path.sep);
/** Something is running that may be using the cache or writing a log. */
const busy = () => jobs.list({ limit: 100 }).some((j) => ['queued', 'running'].includes(j.status));
const old = async (dir, cutoff, { keep = () => false } = {}) => {
  let freed = 0;
  let removed = 0;
  const walk = async (d) => {
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) await walk(f);
      else if (!keep(f)) {
        try {
          const st = await fsp.stat(f);
          if (st.mtimeMs < cutoff) {
            await fsp.rm(f, { force: true });
            freed += st.size;
            removed++;
          }
        } catch {}
      }
    }
  };
  await walk(dir);
  return { freed, removed };
};

const emptyDir = async (dir) => {
  const before = await sizeOf(dir);
  for (const e of await fsp.readdir(dir).catch(() => [])) await fsp.rm(path.join(dir, e), { recursive: true, force: true });
  return { freed: before.bytes, removed: before.files };
};

/** Every tidy-up there is: what it does to what, with the number of days it works on when it has one. */
const CLEAN = {
  cache: async () => emptyDir(PATHS.cache), // waveforms, thumbnails, partial downloads: made again when needed
  uploads: async () => old(PATHS.uploads, Date.now() - DAY), // parts of uploads that never finished
  exports: async (days) => old(PATHS.exports, Date.now() - days * DAY),
  logs: async (days) => {
    const cutoff = Date.now() - days * DAY;
    const before = await sizeOf(PATHS.logs);
    jobs.clearFinished({ before: days ? cutoff : Date.now() });
    const r = await old(PATHS.logs, days ? cutoff : Date.now(), { keep: (f) => f === log.file });
    if (!days) fs.truncateSync(log.file, 0);
    const after = await sizeOf(PATHS.logs);
    return { freed: Math.max(r.freed, before.bytes - after.bytes), removed: r.removed };
  },
  jobs: async () => ({ removed: jobs.clearFinished(), freed: 0 }),
  restore: async (days) => {
    const rows = db.prepare('SELECT id, size FROM restore_points WHERE created_at < ?').all(Date.now() - days * DAY);
    for (const r of rows) lib.deleteRestorePoint(r.id);
    return { removed: rows.length, freed: rows.reduce((a, r) => a + (r.size || 0), 0) };
  },
  trash: async (days) => {
    const before = await sizeOf(PATHS.trash);
    const removed = lib.emptyTrash(days);
    return { removed, freed: before.bytes - (await sizeOf(PATHS.trash)).bytes };
  },
};

const BACKUPS = path.join(PATHS.data, 'backups');
/** The copies of the database taken before a version change: the newest two stay. */
CLEAN.backups = async () => {
  let freed = 0;
  let removed = 0;
  const files = (await fsp.readdir(BACKUPS).catch(() => [])).filter((f) => f.startsWith('pre-update-')).sort().reverse().slice(2);
  for (const f of files) {
    const st = await fsp.stat(path.join(BACKUPS, f)).catch(() => null);
    await fsp.rm(path.join(BACKUPS, f), { force: true });
    freed += st?.size || 0;
    removed++;
  }
  return { freed, removed };
};

/** The overview: the disk, every area with its size, and the libraries. */
export async function overview() {
  const st = (() => {
    try {
      const s = fs.statfsSync(PATHS.data);
      return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
    } catch {
      return null;
    }
  })();
  const dbBytes = (await Promise.all([PATHS.db, `${PATHS.db}-wal`, `${PATHS.db}-shm`].map((f) => sizeOf(f)))).reduce((a, x) => a + x.bytes, 0);
  const [cache, uploads, inbox, restore, trash, logs, exportsDir, covers] = await Promise.all([PATHS.cache, PATHS.uploads, PATHS.inbox, PATHS.restore, PATHS.trash, PATHS.logs, PATHS.exports, PATHS.covers].map(sizeOf));
  const jobsInfo = db.prepare("SELECT COUNT(*) n, SUM(status IN ('done','failed','cancelled')) finished FROM jobs").get();
  const rp = db.prepare('SELECT COUNT(*) n FROM restore_points').get().n;
  const areas = [
    { id: 'cache', label: 'Cache', note: 'Waveforms, thumbnails and unfinished downloads. Made again when needed.', ...cache, clean: { label: 'Empty the cache' } },
    { id: 'uploads', label: 'Unfinished uploads', note: 'Parts of uploads that were cut off.', ...uploads, clean: { label: 'Remove leftovers' } },
    { id: 'exports', label: 'Exports and backups', note: 'Finished exports waiting to be downloaded.', ...exportsDir, clean: { label: 'Delete', days: 0 } },
    { id: 'logs', label: 'Logs', note: `The app log and the log of every job. ${jobsInfo.finished || 0} finished jobs are remembered.`, ...logs, clean: { label: 'Delete', days: 30 } },
    { id: 'restore', label: 'Restore points', note: `${rp} ${rp === 1 ? 'copy' : 'copies'} of songs from before an edit, so a change can be undone.`, ...restore, clean: { label: 'Delete older ones', days: 30 } },
    { id: 'trash', label: 'Trash', note: 'Songs taken out of the library. They can be put back from Library → Trash.', ...trash, clean: { label: 'Delete', days: 30, danger: true } },
    { id: 'inbox', label: 'Waiting to be imported', note: 'Songs in Check & import. Import or throw them away there.', ...inbox, link: '/add' },
    { id: 'covers', label: 'Pictures', note: 'Pictures you set for playlists, stations and profiles. They can’t be made again.', ...covers },
    { id: 'backups', label: 'Update backups', note: 'A copy of the database from before each version change, so going back is possible. The newest two stay when you clean.', ...(await sizeOf(BACKUPS)), clean: { label: 'Keep the newest two' } },
    { id: 'database', label: 'Database', note: 'Settings, accounts, listens and the library index. Needed.', bytes: dbBytes, files: 1 },
  ];
  const libraries = [];
  for (const p of db.prepare('SELECT * FROM profiles WHERE local_path IS NOT NULL').all()) {
    const songs = lib.all(p.id);
    const orig = await sizeOf(path.join(p.local_path, settings.get('convert').originalsFolder || '.originals'));
    let disk = null;
    try {
      const s = fs.statfsSync(p.local_path);
      disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
    } catch {}
    libraries.push({ id: p.id, name: p.name, path: p.local_path, songs: songs.length, bytes: songs.reduce((a, t) => a + (t.size || 0), 0), originals: orig.bytes, disk });
  }
  return { disk: st, dataDir: PATHS.data, areas, libraries, jobs: { total: jobsInfo.n, finished: jobsInfo.finished || 0 } };
}

/** The tidy-up that runs by itself, as the Storage settings say. */
export async function housekeeping() {
  const s = settings.get('storage');
  const done = {};
  try {
    if (s.logDays > 0) done.logs = await CLEAN.logs(s.logDays);
    if (s.exportDays > 0) done.exports = await CLEAN.exports(s.exportDays);
    if (s.trashDays > 0) done.trash = await CLEAN.trash(s.trashDays);
    if (s.restorePointDays > 0) done.restore = await CLEAN.restore(s.restorePointDays);
    done.uploads = await CLEAN.uploads();
    const freed = Object.values(done).reduce((a, r) => a + (r?.freed || 0), 0);
    if (freed) log.info(`Tidy-up freed ${(freed / 1048576).toFixed(1)} MB`);
  } catch (e) {
    log.warn('Tidy-up failed:', e.message);
  }
  return done;
}

export function register(app) {
  app.get('/api/storage', requireAdmin, json(() => overview()));
  app.post(
    '/api/storage/clean',
    requireAdmin,
    json(async (req) => {
      const what = str(req.body.what, 30);
      const days = Math.max(0, Number(req.body.days) || 0);
      let r;
      if (what === 'originals') {
        // The copies of files from before they were converted (Settings → Import & formats → Originals).
        const p = getProfile(str(req.body.profileId, 64));
        if (!p?.local_path) throw httpError(404, 'No such library');
        const dir = path.resolve(p.local_path, settings.get('convert').originalsFolder || '.originals');
        // Only a folder inside the library: a setting like "../" must never point this at anything else.
        if (!isInside(dir, p.local_path)) throw httpError(400, 'The originals folder is not inside the library');
        const before = await sizeOf(dir);
        await fsp.rm(dir, { recursive: true, force: true });
        r = { freed: before.bytes, removed: before.files };
      } else if (CLEAN[what]) {
        // The cache holds downloads in progress and every running job writes a log: wait until they are done.
        if ((what === 'cache' || (what === 'logs' && !days)) && busy()) throw httpError(409, 'Something is running right now (see Activity). Try again when it has finished.');
        r = await CLEAN[what](days);
      } else throw httpError(400, 'Unknown tidy-up');
      audit(req.user.id, 'storage.clean', { what, days, freed: r.freed });
      return r;
    }),
  );
  app.post('/api/storage/tidy', requireAdmin, json(async (req) => {
    audit(req.user.id, 'storage.tidy');
    return housekeeping();
  }));
  // Once a while, and a little after start.
  setTimeout(() => housekeeping(), 60_000).unref();
  setInterval(() => housekeeping(), 6 * 3600_000).unref();
}
