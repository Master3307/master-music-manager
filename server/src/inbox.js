// The inbox: everything new (uploads, downloads, archives, other instances)
// lands here first, with metadata the user can check and edit. Importing
// converts it as the settings say, tags it, and files it into the library.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { PATHS } from './config.js';
import { db, now, audit } from './db.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import * as ff from './media/ffmpeg.js';
import * as tags from './library/tags.js';
import { MIDI_EXT } from './midi.js';
import * as lib from './library/index.js';
import { targetPath, normalizeArtistTags, splitArtists } from './library/naming.js';
import { uuid } from './lib/crypto.js';
import { httpError, json, str, bool } from './lib/http.js';
import { requireUser } from './auth.js';
import { take, PLAYABLE } from './uploads.js';
import { getProfile, canUse } from './services/index.js';
import { safeFetch } from './lib/net.js';
import { log } from './lib/log.js';
import * as dupes from './library/duplicates.js';
import { scanPage } from './scrape.js';
import { cleanTitle, tidyTags } from './lib/names.js';
import * as managed from './managed.js';

const ARCHIVE = /\.(zip|rar|7z|tar|tgz|tbz2?|txz|tar\.(gz|bz2|xz|zst|lz4)|gz|bz2|xz|zst|iso|cab|lzh|arj|cpio|jar|apk)$/i;
const MEDIA = new Set([...lib.MEDIA_EXT, ...lib.VIDEO_EXT, ...MIDI_EXT, 'amr', '3ga', 'au', 'ra', 'ac3', 'dts', 'm4r', 'weba', 'spx']);
const IMAGE = /\.(jpe?g|png|webp|gif)$/i;

function itemDir(id) {
  const d = path.join(PATHS.inbox, id);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function publicItem(r) {
  const meta = JSON.parse(r.meta || '{}');
  const info = JSON.parse(r.info || '{}');
  return {
    id: r.id,
    jobId: r.job_id,
    source: r.source,
    sourceUrl: r.source_url,
    name: r.original_name,
    status: r.status,
    profileId: r.profile_id,
    duplicateOf: r.duplicate_of,
    meta: { ...meta, cover: meta.cover ? { format: meta.cover.format, from: meta.cover.from } : null, canvas: meta.canvas ? { start: meta.canvas.start, length: meta.canvas.length, off: Boolean(meta.canvas.off), custom: Boolean(meta.canvas.file) } : null },
    info,
    createdAt: r.created_at,
    size: fileSize(r.file),
  };
}
const fileSize = (f) => {
  try {
    return fs.statSync(f).size;
  } catch {
    return null;
  }
};

/** Guess "Artist - Title" from a file name when there are no tags. */
export function guessFromName(name) {
  let base = cleanTitle(name.replace(/\.[^.]+$/, '').replace(/_/g, ' '));
  const num = base.match(/^(\d{1,3})[\s.\-_]+(.*)$/);
  let track;
  if (num) {
    track = Number(num[1]);
    base = num[2];
  }
  let parts = base.split(/\s+[-–—]\s+/);
  // "Playlist - [Group] - Artist - Title": a part that is only a bracketed tag is a label, not a name.
  const tagged = parts.some((p) => /^\[[^\]]*\]$/.test(p));
  parts = parts.filter((p) => !/^\[[^\]]*\]$/.test(p));
  if (parts.length >= 3 && (tagged || num)) return { artist: parts.at(-2).trim(), title: parts.at(-1).trim(), track };
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim(), track };
  return { title: base.trim(), track };
}

/** Read whatever we can about a media file and create an inbox entry. */
export async function ingest(file, { source, sourceUrl, name, jobId, profileId, meta: extra = {}, userId, ctx } = {}) {
  const id = uuid();
  const dir = itemDir(id);
  const dest = path.join(dir, `original${path.extname(name || file).toLowerCase() || ''}`);
  await fsp.rename(file, dest).catch(async () => {
    await fsp.copyFile(file, dest);
    await fsp.rm(file, { force: true });
  });
  let info;
  try {
    info = await ff.probe(dest);
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`${name}: not a media file (${e.message.split('|')[0]})`);
  }
  if (!info.audio) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`${name}: no sound in this file`);
  }
  let read = { tags: {}, custom: {}, lyrics: [], hasCover: info.hasCover };
  try {
    read = await tags.read(dest, { covers: true });
  } catch {
    // Videos and odd containers: ffprobe's tags.
    const t = Object.fromEntries(Object.entries(info.tags || {}).map(([k, v]) => [k.toLowerCase(), v]));
    read.tags = { title: t.title, artist: t.artist || t.album_artist, album: t.album, albumartist: t.album_artist, genre: t.genre ? [t.genre] : undefined, year: Number.parseInt(t.date || t.year, 10) || undefined, comment: t.comment || t.description, track: Number.parseInt(t.track, 10) || undefined };
  }
  const guess = guessFromName(name || path.basename(file));
  const lc = settings.get('library');
  const m = Object.fromEntries(Object.entries({ ...guess, ...stripEmpty(read.tags), ...stripEmpty(extra) }).filter(([, v]) => v !== undefined && v !== ''));
  if (!m.title) m.title = guess.title;
  Object.assign(m, tidyTags(m, source)); // names as they should read, whatever the video called them
  if (!m.album && m.albumFolder) m.album = m.albumFolder;
  if (!m.artist && m.artistFolder) m.artist = m.artistFolder;
  delete m.albumFolder;
  delete m.artistFolder;
  Object.assign(m, normalizeArtistTags(m, lc));
  if (!m.album && m.title) m.albumGuess = true;
  const plan = ff.plan(info, { ...settings.get('convert'), ext: path.extname(dest).slice(1) });
  if (!m.website && /^https?:\/\//.test(sourceUrl || '')) m.website = sourceUrl; // where it came from stays with the file
  const meta = { tags: m, custom: read.custom || {}, lyrics: read.lyrics || [], cover: null };
  if (extra.coverUrl) meta.coverUrl = extra.coverUrl;
  const dup = profileId ? findDuplicate(profileId, m, info.duration) : null;
  db.prepare('INSERT INTO inbox (id, job_id, source, source_url, file, original_name, meta, info, profile_id, status, duplicate_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id,
    jobId || null,
    source,
    sourceUrl || null,
    dest,
    name || path.basename(file),
    JSON.stringify(meta),
    JSON.stringify({ ...info, plan, embeddedCover: Boolean(read.hasCover), video: Boolean(info.video) }),
    profileId || null,
    'pending',
    dup?.id ?? null,
    now(),
  );
  ctx?.log(`+ ${name}  →  ${m.artist || '?'} – ${m.title || '?'}${dup ? '  (maybe already in the library)' : ''}`);
  if (extra.coverUrl) fetchCover(id, extra.coverUrl).catch(() => {});
  // Names guessed from a video title or file name: look up the real details in the background.
  if (['youtube', 'ytmusic', 'search', 'web', 'upload', 'folder', 'archive', 'soundcloud', 'tiktok'].includes(source) && (!read.tags?.album || !read.tags?.artist)) {
    import('./lookup.js').then((l) => l.suggestFor(id)).catch(() => {});
  }
  return id;
}

const stripEmpty = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));

function findDuplicate(profileId, m, duration) {
  const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const title = key(m.title);
  if (!title) return null;
  const artist = key(splitArtists(m.artist || '', settings.get('library'))[0]);
  return lib.all(profileId).find((t) => key(t.title) === title && (!artist || key(t.artist).includes(artist)) && (!duration || !t.duration || Math.abs(t.duration - duration) < 3)) || null;
}

/** Is this song already in the library? (Names, artist and length, like the Duplicates page; see pickDuplicate.) */
function findExisting(profileId, t, duration, { index } = {}) {
  const title = dupes.key(t.title);
  if (!title) return null;
  const pool = index ? index.get(title) || [] : lib.all(profileId).filter((x) => dupes.key(x.title) === title);
  return dupes.pickDuplicate(pool, { ...t, album: t.albumGuess ? '' : t.album }, duration, { exists: (c) => Boolean(lib.byId(profileId, c.id)) });
}
const titleIndex = (profileId) => {
  const m = new Map();
  for (const t of lib.all(profileId)) {
    const k = dupes.key(t.title);
    if (k) (m.get(k) || m.set(k, []).get(k)).push(t);
  }
  return m;
};
const LOSSLESS_CODECS = new Set(['flac', 'alac', 'wav', 'pcm_s16le', 'pcm_s24le', 'aiff', 'ape', 'wavpack', 'tta']);
/** What the new copy would be worth next to the one in the library. */
function newQuality(item, t) {
  const codec = item.info.audio?.codec;
  const lossless = LOSSLESS_CODECS.has(codec) || item.info.plan?.format === 'flac';
  return dupes.quality({ lossless, bitrate: item.info.audio?.bitrate || item.info.bitrate, cover: Boolean(item.meta.cover || item.info.embeddedCover), filename: item.name, ...t });
}
const describeExisting = (c) => ({ id: c.id, title: c.title, artist: c.artist, album: c.album, duration: c.duration, bitrate: c.bitrate, ext: c.ext, lossless: c.lossless, size: c.size, path: c.path });

async function fetchCover(id, url) {
  const r = await safeFetch(url, { maxBytes: 20 * 1024 * 1024 });
  setCover(id, r.body, r.type, 'url');
}

// Reading a cover means parsing the whole song (or running FFmpeg for a video).
// Do it once per song, keep the result next to it, and never more than two at
// a time: a list of 2000 songs must not make 2000 reads at once.
let coverSlots = 2;
const coverQueue = [];
const coverSlot = () =>
  coverSlots > 0
    ? (coverSlots--, Promise.resolve())
    : new Promise((r) => coverQueue.push(r));
const freeCoverSlot = () => (coverQueue.length ? coverQueue.shift()() : coverSlots++);
const coverReads = new Map();
async function embeddedCover(row) {
  const dir = path.dirname(row.file);
  for (const ext of ['jpg', 'png', 'webp', 'gif']) if (fs.existsSync(path.join(dir, `embedded.${ext}`))) return path.join(dir, `embedded.${ext}`);
  if (fs.existsSync(path.join(dir, 'embedded.none'))) return null;
  if (coverReads.has(row.id)) return coverReads.get(row.id);
  const work = (async () => {
    await coverSlot();
    try {
      let data = null;
      let ext = 'jpg';
      const c = await tags.readCover(row.file).catch(() => null);
      if (c) {
        data = c.data;
        ext = /png/.test(c.format) ? 'png' : /webp/.test(c.format) ? 'webp' : /gif/.test(c.format) ? 'gif' : 'jpg';
      } else if (JSON.parse(row.info).video) data = await ff.stillFrame(row.file).catch(() => null);
      if (!fs.existsSync(dir)) return null; // thrown away meanwhile
      if (!data) {
        fs.writeFileSync(path.join(dir, 'embedded.none'), '');
        return null;
      }
      const file = path.join(dir, `embedded.${ext}`);
      fs.writeFileSync(file, data);
      return file;
    } finally {
      freeCoverSlot();
      coverReads.delete(row.id);
    }
  })();
  coverReads.set(row.id, work);
  return work;
}

export function setCover(id, data, format, from = 'upload') {
  const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(id);
  if (!row) throw httpError(404, 'Not in the inbox');
  const ext = /png/.test(format) ? 'png' : /webp/.test(format) ? 'webp' : /gif/.test(format) ? 'gif' : 'jpg';
  const file = path.join(path.dirname(row.file), `cover.${ext}`);
  fs.writeFileSync(file, data);
  const meta = JSON.parse(row.meta);
  meta.cover = { file, format: format || `image/${ext}`, from };
  db.prepare('UPDATE inbox SET meta = ? WHERE id = ?').run(JSON.stringify(meta), id);
}

// ---- archives ----
async function extract(archive, into, ctx) {
  fs.mkdirSync(into, { recursive: true });
  const tries = [
    ['bsdtar', ['-xf', archive, '-C', into]],
    ['7z', ['x', '-y', `-o${into}`, archive]],
    ['unzip', ['-o', '-q', archive, '-d', into]],
  ];
  for (const [bin, args] of tries) {
    try {
      await ctx.run(bin, args, { quiet: true });
      return true;
    } catch (e) {
      ctx.log(`  ${bin}: ${e.message.split('\n')[0]}`);
    }
  }
  // Plain .gz / .xz of a single file.
  if (/\.(gz|xz|bz2|zst)$/i.test(archive) && !/\.tar\./i.test(archive)) {
    const out = path.join(into, path.basename(archive).replace(/\.(gz|xz|bz2|zst)$/i, ''));
    const tool = { gz: 'gzip', xz: 'xz', bz2: 'bzip2', zst: 'zstd' }[archive.split('.').pop().toLowerCase()];
    try {
      await ctx.run('sh', ['-c', `${tool} -dc "$1" > "$2"`, 'sh', archive, out], { quiet: true });
      return true;
    } catch {}
  }
  return false;
}

/** Walk an extracted folder; extract nested archives too (4 levels). */
async function collect(dir, depth, ctx, found) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '__MACOSX') continue;
      await collect(full, depth, ctx, found);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).slice(1).toLowerCase();
      if (ARCHIVE.test(e.name) && depth < 4) {
        ctx.log(`  nested archive: ${path.relative(found.root, full)}`);
        const sub = `${full}.d`;
        if (await extract(full, sub, ctx)) await collect(sub, depth + 1, ctx, found);
      } else if (MEDIA.has(ext)) found.media.push(full);
      else if (IMAGE.test(e.name)) found.images.push(full);
    }
  }
}

/** Handle a finished upload or download: one media file, or an archive full of them. */
export async function receive(file, { name, relativePath, source = 'upload', sourceUrl, profileId, userId, meta } = {}) {
  const label = relativePath || name;
  return jobs.start(
    'ingest',
    `Reading ${label}`,
    async (ctx) => {
      const ids = [];
      const errors = [];
      if (ARCHIVE.test(name)) {
        const work = path.join(PATHS.inbox, `x-${ctx.id}`);
        ctx.log(`Unpacking ${name}…`);
        if (!(await extract(file, work, ctx))) throw new Error('Could not unpack this archive (install bsdtar or 7z for more formats)');
        fs.rmSync(file, { force: true });
        const found = { root: work, media: [], images: [] };
        await collect(work, 0, ctx, found);
        ctx.log(`${found.media.length} media files, ${found.images.length} pictures`);
        let i = 0;
        for (const f of found.media) {
          ctx.check();
          const rel = path.relative(work, f);
          try {
            const id = await ingest(f, { source: 'archive', name: path.basename(f), jobId: ctx.id, profileId, userId, ctx, meta: albumHint(rel) });
            // A cover.jpg / folder.jpg next to the file becomes its cover.
            const pic = found.images.find((p) => path.dirname(p) === path.dirname(f) && /^(cover|folder|front|album)/i.test(path.basename(p))) || found.images.find((p) => path.dirname(p) === path.dirname(f));
            if (pic) setCover(id, fs.readFileSync(pic), `image/${path.extname(pic).slice(1).replace('jpg', 'jpeg')}`, 'archive');
            ids.push(id);
          } catch (e) {
            errors.push(e.message);
            ctx.log(`! ${e.message}`);
          }
          ctx.progress(++i / found.media.length, `${i} / ${found.media.length}`);
        }
        fs.rmSync(work, { recursive: true, force: true });
      } else {
        try {
          ids.push(await ingest(file, { source, sourceUrl, name, jobId: ctx.id, profileId, userId, ctx, meta: { ...albumHint(relativePath), ...(meta || {}) } }));
        } catch (e) {
          errors.push(e.message);
          throw e;
        }
      }
      return { items: ids, errors };
    },
    { userId },
  );
}

/** "Artist/Album/01 Song.flac" in a folder upload or archive says something about album and artist. */
function albumHint(rel) {
  if (!rel) return {};
  const parts = rel.split('/').filter(Boolean);
  if (parts.length < 2) return {};
  const folder = parts.at(-2).replace(/^\d{4}\s*[-–]\s*/, '');
  return { album: undefined, albumFolder: folder, artistFolder: parts.length > 2 ? parts.at(-3) : undefined };
}

// ---- importing ----
export function importItems(ids, { profileId, userId, overrides = {}, misc } = {}) {
  const profile = getProfile(profileId);
  if (!profile?.local_path) throw httpError(400, 'Pick a profile with a linked folder to import into');
  return jobs.start(
    'import',
    `Importing ${ids.length} ${ids.length === 1 ? 'file' : 'files'} into ${profile.name}`,
    async (ctx) => {
      const done = [];
      const merged = [];
      const skipped = [];
      const index = titleIndex(profile.id); // songs added earlier in this same import count too
      let i = 0;
      for (const id of ids) {
        ctx.check();
        const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(id);
        if (!row || row.status === 'imported') continue;
        try {
          db.prepare("UPDATE inbox SET status = 'importing' WHERE id = ?").run(id);
          const t = await importOne(row, profile, { ...overrides[id], misc }, ctx, (p) => ctx.progress((i + p) / ids.length), { userId, index });
          db.prepare("UPDATE inbox SET status = 'imported' WHERE id = ?").run(id);
          fs.rmSync(path.dirname(row.file), { recursive: true, force: true });
          db.prepare('DELETE FROM inbox WHERE id = ?').run(id);
          // Songs added earlier in this same import count as "already there" for the ones after them.
          if (t?.id && (!t.outcome || t.kept === 'new') && dupes.key(t.title)) (index.get(dupes.key(t.title)) || index.set(dupes.key(t.title), []).get(dupes.key(t.title))).push(t);
          if (t?.outcome === 'skipped') skipped.push({ id, title: t.title, artist: t.artist });
          else if (t?.outcome === 'merged') merged.push({ id, title: t.title, artist: t.artist, kept: t.kept });
          done.push({ id, track: t?.id, path: t?.path });
        } catch (e) {
          db.prepare("UPDATE inbox SET status = 'failed', info = json_set(info, '$.error', ?) WHERE id = ?").run(e.message, id);
          ctx.log(`✗ ${row.original_name}: ${e.message}`);
        }
        ctx.progress(++i / ids.length, `${i} / ${ids.length}`);
      }
      lib.touchService(profile);
      audit(userId, 'inbox.import', { profile: profile.id, count: done.length });
      return { imported: done, merged, skipped };
    },
    { userId },
  );
}

async function importOne(row, profile, override, ctx, onProgress, { userId, index } = {}) {
  const conv = settings.get('convert');
  const lc = settings.get('library');
  const meta = JSON.parse(row.meta);
  const info = JSON.parse(row.info);
  const t = { ...meta.tags, ...(override?.tags || {}) };
  delete t.albumGuess;
  delete t.albumFolder;
  delete t.artistFolder;
  const format = override?.format || conv.format;
  const plan = ff.plan(info, { ...conv, format, ext: path.extname(row.file).slice(1) });
  if (plan.action === 'reject') throw new Error(plan.reason);
  ctx.log(`▸ ${row.original_name}: ${plan.reason}`);
  const work = path.dirname(row.file);
  let out = row.file;
  if (plan.action === 'convert' || plan.action === 'remux') {
    out = path.join(work, `converted.${ff.FORMATS[plan.format].ext}`);
    await ff.convert(row.file, out, plan.format, { ...conv, info, remux: plan.action === 'remux', normalize: conv.normalize, onProgress: (p) => onProgress(p * 0.8) }, ctx);
  }
  // Cover: chosen picture > embedded > a frame of the video.
  let cover;
  if (meta.cover?.file && fs.existsSync(meta.cover.file)) cover = { data: fs.readFileSync(meta.cover.file), format: meta.cover.format };
  else if (!info.embeddedCover && info.video) {
    const still = await ff.stillFrame(row.file).catch(() => null);
    if (still) cover = { data: still, format: 'image/jpeg' };
  }
  const noSplit = override?.noSplit ?? meta.noSplit;
  const fixes = normalizeArtistTags(t, lc, { noSplit });
  Object.assign(t, fixes);
  const noAlbum = !t.album;
  if (noAlbum && t.title) t.album = t.title; // singles: album = title
  const edit = { tags: t, custom: { ...meta.custom, ...(managed.enabled() ? { [managed.TAG]: managed.forImport(row.source) } : {}) }, lyrics: meta.lyrics?.length ? meta.lyrics : undefined, cover };
  if (!edit.lyrics) delete edit.lyrics;
  await tags.write(out, edit);
  // Already in the library? Decide before anything is copied.
  const policy = override?.dup || lc.onDuplicate || 'merge';
  let mergeInto = null;
  if (policy !== 'keepBoth') {
    const hit = findExisting(profile.id, noAlbum ? { ...t, albumGuess: true } : t, info.duration, { index });
    if (hit) {
      const existing = hit.track;
      if (policy === 'skip') {
        ctx.log(`  already in your library as ${existing.path}, skipped`);
        return { outcome: 'skipped', title: t.title, artist: t.artist, ...existing };
      }
      if (newQuality({ info, meta, name: row.original_name }, t) <= dupes.quality(existing)) {
        // The copy in the library is as good or better: it only gets what it lacks (details, a cover).
        const filled = await dupes.fillFrom(profile, existing, [t], { userId, label: 'Before filling in from an import' });
        if (cover && !existing.cover) await lib.applyEdit(profile, lib.byId(profile.id, existing.id), { cover, label: 'Before adding a cover' }, { organize: false, userId });
        ctx.log(`  already in your library as ${existing.path}: kept that copy${filled.length ? `, filled in ${filled.join(', ')}` : ''}`);
        return { outcome: 'merged', title: t.title, artist: t.artist, kept: 'library', ...existing };
      }
      // The new copy is better: it goes in with whatever the old one knew that it doesn't, and the old one goes to the trash.
      if (noAlbum) delete t.album; // the copy in the library knows the real album
      const fill = dupes.missingFrom(t, [existing]);
      if (noAlbum && !fill.album && t.title) fill.album = t.title;
      if (Object.keys(fill).length) {
        await tags.write(out, { tags: fill });
        Object.assign(t, fill);
      }
      mergeInto = existing;
    }
  }
  // Where it goes.
  const unknown = !t.title && !t.artist;
  const useMisc = unknown && (override?.misc ?? lc.misc.enabled);
  const ext = path.extname(out).slice(1).toLowerCase();
  let rel = targetPath({ ...t, ext, filename: row.original_name, nosplit: noSplit }, lc, { misc: useMisc });
  let dest = lib.absPath(profile, rel);
  if (fs.existsSync(dest)) {
    const same = (await lib.hashFile(dest)) === (await lib.hashFile(out));
    if (same) {
      ctx.log(`  identical file already at ${rel}, skipped`);
      return lib.all(profile.id).find((x) => x.path === rel);
    }
    for (let n = 2; fs.existsSync(dest); n++) {
      rel = rel.replace(/( \(\d+\))?(\.[^.]+)$/, ` (${n})$2`);
      dest = lib.absPath(profile, rel);
    }
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await fsp.copyFile(out, dest);
  ctx.log(`  → ${rel}`);
  // Originals.
  if (out !== row.file && conv.keepOriginal === 'folder') {
    const orig = lib.absPath(profile, path.join(conv.originalsFolder || '.originals', rel.replace(/\.[^.]+$/, path.extname(row.file))));
    fs.mkdirSync(path.dirname(orig), { recursive: true });
    await fsp.copyFile(row.file, orig);
    ctx.log(`  original kept at ${path.relative(profile.local_path, orig)}`);
  } else if (out !== row.file && conv.keepOriginal === 'inbox') {
    const keep = path.join(PATHS.inbox, 'originals', rel.replace(/\.[^.]+$/, path.extname(row.file)));
    fs.mkdirSync(path.dirname(keep), { recursive: true });
    await fsp.copyFile(row.file, keep);
  }
  // Animated cover: from the music video, or from the clip somebody chose for it.
  const cv = meta.canvas;
  const clip = cv?.file && fs.existsSync(cv.file) ? cv.file : info.video ? row.file : null;
  if (clip && !cv?.off && conv.animatedCovers && (override?.animated ?? true)) {
    try {
      const canvasDir = path.join(path.dirname(dest), '.canvas', path.basename(dest).replace(/\.[^.]+$/, ''));
      const r = await ff.animatedCover(clip, canvasDir, { seconds: cv?.length || conv.canvasSeconds || 8, start: cv?.start ?? override?.canvasStart, ctx, allowGif: true });
      if (r) ctx.log(`  animated cover made (${r.length.toFixed(1)} s from ${r.from.toFixed(1)} s)`);
    } catch (e) {
      ctx.log(`  no animated cover: ${e.message.split('|')[0]}`);
    }
  }
  onProgress(1);
  const track = await lib.rescanFile(profile, rel);
  if (noSplit) db.prepare('UPDATE tracks SET no_split = 1 WHERE id = ?').run(track.id);
  if (mergeInto && lib.byId(profile.id, mergeInto.id)) {
    await dupes.merge(profile, { keep: track.id, remove: [mergeInto.id], userId });
    ctx.log(`  better than ${mergeInto.path}: that copy went to the trash (Library → Trash)`);
    // It was filed as "Song (2)" because the old copy was still there; now the plain name is free.
    let kept = track;
    const plain = track.path.replace(/ \(\d+\)(\.[^.]+)$/, '$1');
    if (plain !== track.path && !fs.existsSync(lib.absPath(profile, plain))) kept = await lib.rescanFile(profile, lib.moveFile(profile, track.path, plain), { oldRel: track.path });
    return { ...kept, outcome: 'merged', kept: 'new', title: t.title, artist: t.artist };
  }
  return track;
}

/**
 * Take the audio and video files a web page links to or embeds (see scrape.js) into the inbox.
 * `found` is what scanPage returned. Files are fetched one after the other.
 */
export function fromPage(found, { url, profileId, userId }) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  return jobs.start(
    'ingest',
    `Reading ${host}`,
    async (ctx) => {
      const items = found.items.slice(0, 40);
      ctx.log(`Found ${items.length} ${items.length === 1 ? 'file' : 'files'} on the page`);
      let count = 0;
      for (const [i, it] of items.entries()) {
        ctx.check();
        ctx.progress(i / items.length, `${it.name} (${i + 1} of ${items.length})`);
        try {
          const r = await safeFetch(it.url, { maxBytes: 300 * 1024 ** 2, timeout: 600_000 }); // held in memory while it arrives: music, not a film
          const tmp = path.join(PATHS.uploads, uuid());
          fs.writeFileSync(tmp, r.body);
          await jobs.wait(await receive(tmp, { name: r.name || it.name, source: 'page', sourceUrl: url, profileId, userId }));
          count++;
        } catch (e) {
          ctx.log(`✗ ${it.name}: ${e.message}`);
        }
      }
      if (!count) throw new Error('None of the files on that page could be fetched. Open the details to see why.');
      return { count };
    },
    { userId },
  );
}

export function register(app) {
  app.post(
    '/api/uploads/:id/finish',
    requireUser,
    json((req) => {
      const u = take(req.params.id, req.user.id);
      const profileId = str(req.body.profileId, 64) || null;
      return { job: receive(u.file, { name: u.name, relativePath: u.relativePath, profileId, userId: req.user.id }) };
    }),
  );

  app.get(
    '/api/inbox',
    requireUser,
    json((req) => {
      const items = db.prepare('SELECT * FROM inbox ORDER BY created_at DESC LIMIT 2000').all().map(publicItem);
      // With a target library, say which songs are already in it (and which copy is better).
      const profile = req.query.profile ? getProfile(String(req.query.profile)) : null;
      if (!profile?.local_path || !canUse(req.user, profile)) return items;
      const index = titleIndex(profile.id);
      return items.map((it) => {
        if (it.status === 'imported' || !it.meta.tags.title) return it;
        const hit = findExisting(profile.id, it.meta.tags, it.info.duration, { index });
        if (!hit) return it;
        const mine = newQuality(it, it.meta.tags);
        const theirs = dupes.quality(hit.track);
        return { ...it, existing: { ...describeExisting(hit.track), score: hit.score, better: Math.abs(mine - theirs) < 15 ? 'same' : mine > theirs ? 'new' : 'existing' } };
      });
    }),
  );

  app.patch(
    '/api/inbox/:id',
    requireUser,
    json((req) => {
      const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
      if (!row) throw httpError(404, 'Not in the inbox');
      const meta = JSON.parse(row.meta);
      if (req.body.tags) meta.tags = { ...meta.tags, ...req.body.tags };
      if (req.body.custom) meta.custom = { ...meta.custom, ...req.body.custom };
      if (req.body.lyrics) meta.lyrics = req.body.lyrics;
      if (req.body.noSplit !== undefined) meta.noSplit = bool(req.body.noSplit);
      db.prepare('UPDATE inbox SET meta = ?, profile_id = COALESCE(?, profile_id) WHERE id = ?').run(JSON.stringify(meta), req.body.profileId || null, row.id);
      return publicItem(db.prepare('SELECT * FROM inbox WHERE id = ?').get(row.id));
    }),
  );

  // The animated cover of a waiting song: which part of its video to use, a different clip, or none.
  app.put(
    '/api/inbox/:id/canvas',
    requireUser,
    json((req) => {
      const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
      if (!row) throw httpError(404, 'Not in the inbox');
      const meta = JSON.parse(row.meta);
      const cv = { ...(meta.canvas || {}) };
      if (req.body.off !== undefined) cv.off = bool(req.body.off);
      if (req.body.start !== undefined) cv.start = Math.max(0, Number(req.body.start) || 0);
      if (req.body.length !== undefined) cv.length = Math.min(12, Math.max(2, Number(req.body.length) || 8));
      if (req.body.uploadId) {
        const up = take(str(req.body.uploadId, 64), req.user.id);
        const ext = path.extname(up.name).slice(1).toLowerCase();
        const file = path.join(path.dirname(row.file), `canvas-source.${PLAYABLE.has(ext) ? ext : 'mp4'}`);
        fs.renameSync(up.file, file);
        if (path.basename(path.dirname(up.file)).startsWith('clip-')) fs.rmSync(path.dirname(up.file), { recursive: true, force: true });
        cv.file = file;
        cv.off = false;
      }
      meta.canvas = cv;
      db.prepare('UPDATE inbox SET meta = ? WHERE id = ?').run(JSON.stringify(meta), row.id);
      return publicItem(db.prepare('SELECT * FROM inbox WHERE id = ?').get(row.id));
    }),
  );
  // The video a waiting song carries (or the clip chosen for it), to pick the part to use.
  app.get('/api/inbox/:id/video', requireUser, (req, res, next) => {
    const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
    if (!row) return next(httpError(404, 'Not in the inbox'));
    const cv = JSON.parse(row.meta).canvas;
    const f = cv?.file && fs.existsSync(cv.file) ? cv.file : JSON.parse(row.info).video ? row.file : null;
    if (!f) return next(httpError(404, 'No video'));
    const ext = path.extname(f).slice(1).toLowerCase();
    res.type(PLAYABLE.has(ext) ? ext : 'application/octet-stream').sendFile(f, { acceptRanges: true, headers: { 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' } });
  });

  // Tidy the names of songs that are already waiting (the same clean-up new ones get): ids, or all of them.
  app.post(
    '/api/inbox/tidy',
    requireUser,
    json((req) => {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : null;
      let changed = 0;
      for (const row of db.prepare("SELECT * FROM inbox WHERE status IN ('pending','failed')").all()) {
        if (ids && !ids.includes(row.id)) continue;
        const meta = JSON.parse(row.meta);
        const patch = tidyTags(meta.tags || {}, row.source);
        if (!Object.keys(patch).length) continue;
        meta.tags = { ...meta.tags, ...patch };
        db.prepare('UPDATE inbox SET meta = ? WHERE id = ?').run(JSON.stringify(meta), row.id);
        changed++;
      }
      return { changed };
    }),
  );

  // Same edit for many inbox items at once.
  app.post(
    '/api/inbox/bulk',
    requireUser,
    json((req) => {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
      for (const id of ids) {
        const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(id);
        if (!row) continue;
        const meta = JSON.parse(row.meta);
        meta.tags = { ...meta.tags, ...(req.body.tags || {}) };
        db.prepare('UPDATE inbox SET meta = ? WHERE id = ?').run(JSON.stringify(meta), id);
      }
      return { ok: true, count: ids.length };
    }),
  );

  app.put(
    '/api/inbox/:id/cover',
    requireUser,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '25mb' }),
    json(async (req) => {
      if (Buffer.isBuffer(req.body) && req.body.length) setCover(req.params.id, req.body, req.get('content-type'));
      else if (req.query.url) await fetchCover(req.params.id, String(req.query.url));
      else if (req.query.frame !== undefined) {
        const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
        const still = await ff.stillFrame(row.file, { at: Number(req.query.frame) || undefined });
        if (!still) throw httpError(400, 'No picture in this file');
        setCover(req.params.id, still, 'image/jpeg', 'video');
      } else throw httpError(400, 'Send an image, ?url= or ?frame=');
      return { ok: true };
    }),
  );

  app.get('/api/inbox/:id/cover', requireUser, async (req, res, next) => {
    try {
      const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
      if (!row) return res.status(404).end();
      const meta = JSON.parse(row.meta);
      // The address carries ?v=…, so the browser may keep the picture.
      res.set('Cache-Control', 'private, max-age=86400');
      if (meta.cover?.file && fs.existsSync(meta.cover.file)) return res.sendFile(meta.cover.file);
      const found = await embeddedCover(row);
      if (found) return res.sendFile(found);
      res.status(404).end();
    } catch (e) {
      next(e);
    }
  });

  app.get('/api/inbox/:id/file', requireUser, (req, res) => {
    const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).end();
    res.sendFile(row.file, { acceptRanges: true });
  });

  app.post(
    '/api/inbox/import',
    requireUser,
    json((req) => {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : db.prepare("SELECT id FROM inbox WHERE status IN ('pending','failed')").all().map((r) => r.id);
      if (!ids.length) throw httpError(400, 'Nothing to import');
      const p = getProfile(req.body.profileId);
      if (!canUse(req.user, p)) throw httpError(403, 'Not yours');
      // Remember the !Misc answer the first time the user gives it.
      if (req.body.misc !== undefined && settings.get('library').misc.enabled === null) settings.set('library', { misc: { ...settings.get('library').misc, enabled: bool(req.body.misc) } });
      return { job: importItems(ids, { profileId: p.id, userId: req.user.id, overrides: req.body.overrides || {}, misc: req.body.misc === undefined ? undefined : bool(req.body.misc) }) };
    }),
  );

  app.delete(
    '/api/inbox/:id',
    requireUser,
    json((req) => {
      const row = db.prepare('SELECT * FROM inbox WHERE id = ?').get(req.params.id);
      if (row) fs.rmSync(path.dirname(row.file), { recursive: true, force: true });
      db.prepare('DELETE FROM inbox WHERE id = ?').run(req.params.id);
      return { ok: true };
    }),
  );
  app.post(
    '/api/inbox/clear',
    requireUser,
    json((req) => {
      const rows = Array.isArray(req.body.ids) ? req.body.ids.map((id) => db.prepare('SELECT * FROM inbox WHERE id = ?').get(id)).filter(Boolean) : db.prepare('SELECT * FROM inbox').all();
      for (const r of rows) {
        fs.rmSync(path.dirname(r.file), { recursive: true, force: true });
        db.prepare('DELETE FROM inbox WHERE id = ?').run(r.id);
      }
      return { removed: rows.length };
    }),
  );

  // Import from a direct link (a file or an archive on the web).
  app.post(
    '/api/inbox/from-url',
    requireUser,
    json(async (req) => {
      if (!settings.online()) throw httpError(403, 'Privacy mode is on: downloads from the internet are off');
      const url = str(req.body.url, 2000);
      const r = await safeFetch(url, { maxBytes: 2 * 1024 ** 3, timeout: 600_000 });
      // A web page, not a file: look through it for audio and video instead of refusing it.
      if (/html/i.test(r.type || '')) {
        const found = await scanPage(r.url, r.body.toString('utf8'));
        return { job: fromPage(found, { url: r.url, profileId: req.body.profileId, userId: req.user.id }), found: found.items.length };
      }
      const tmp = path.join(PATHS.uploads, uuid());
      fs.writeFileSync(tmp, r.body);
      return { job: receive(tmp, { name: r.name, source: 'url', sourceUrl: url, profileId: req.body.profileId, userId: req.user.id }) };
    }),
  );
  log.info('inbox ready');
}
