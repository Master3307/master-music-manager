// Shares: songs, albums, artists, playlists, radio stations or any selection.
// Same address scheme as Navidrome (/share/<10 char id>). Public, key-protected
// or private; downloads optional; expiry optional. Navidrome's own shares are
// listed next to ours, and can be created on Navidrome at the same time.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { db, now, audit } from './db.js';
import * as settings from './settings.js';
import * as lib from './library/index.js';
import { getProfile, canUse, forProfile, visibleProfiles } from './services/index.js';
import { requireUser } from './auth.js';
import { canSee } from './lib/playlistAccess.js';
import { httpError, json, str, bool, limiter } from './lib/http.js';
import { shortId, hashPassword, verifyPassword, sha256, safeEqual } from './lib/crypto.js';
import * as tags from './library/tags.js';
import * as midi from './midi.js';
import { ZipArchive } from 'archiver';
import { splitArtists } from './library/naming.js';
import { aboutByName } from './artists.js';
import { renderShare, renderArtist, renderGate, shell, esc, fmt } from './sharePage.js';

const keyLimit = limiter({ windowMs: 10 * 60_000, max: 30 });
function publicBase(req) {
  const pub = settings.get('public').url;
  return pub ? pub.replace(/\/$/, '') : `${req.protocol}://${req.get('host')}`;
}


/** Everything the page builders need about this share and this request. */
function pageCtx(req, s, ref) {
  const lc = settings.get('library');
  const split = (v) => splitArtists(v, lc);
  const names = [...new Set((ref.items || []).filter((i) => !i.radio).flatMap((i) => split(i.artist || '')))];
  return { site: settings.get('shares').siteName || 'Master Music Manager', url: `${publicBase(req)}/share/${s.id}`, base: `${publicBase(req)}/share/${s.id}`, accent: settings.get('appearance').accent || '#8b5cf6', names, split };
}

const artistCache = new Map(); // "profile|name" -> { at, albums }
/** What this site has by an artist, for the public artist page: albums (name, year, song count, a cover) from the library. */
async function albumsBy(p, name) {
  const key = `${p.id}|${name}`;
  const hit = artistCache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.albums;
  const lc = settings.get('library');
  const k = name.toLowerCase();
  const map = new Map();
  for (const t of p.local_path ? lib.all(p.id) : []) {
    const names = [...splitArtists(t.artist || '', lc, { noSplit: t.nosplit }), ...splitArtists(t.albumartist || '', lc, { noSplit: t.nosplit })];
    if (!names.some((x) => x.toLowerCase() === k) || !t.album) continue;
    const a = map.get(t.album) || { name: t.album, year: t.year || null, count: 0, cover: null };
    a.count++;
    if (!a.cover && t.cover) a.cover = `l:${t.id}`;
    map.set(t.album, a);
  }
  let albums = [...map.values()];
  if (!albums.length && p.url) {
    try {
      const r = await forProfile(p).search(name, 12);
      albums = r.albums.filter((al) => String(al.artist || '').toLowerCase().includes(k)).map((al) => ({ name: al.name, year: al.year || null, count: al.songCount || 0, cover: al.coverArt || null }));
    } catch {}
  }
  albums.sort((a, b) => (b.year || 0) - (a.year || 0) || a.name.localeCompare(b.name));
  albums = albums.slice(0, 40);
  artistCache.set(key, { at: Date.now(), albums });
  return albums;
}


/** Is this address only reachable inside a home network? (a share link to it would not open for anybody else) */
export function isLocalBase(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'localhost' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home') || h.endsWith('.internal') || !h.includes('.');
  } catch {
    return true;
  }
}

/** A share that exists on the music server (Navidrome), as one of ours: the same songs, played by this app. `localOf(songId)` finds a local copy. */
export function buildMirror(sh, localOf = () => null) {
  const songs = sh.songs || [];
  const items = songs.map((x) => ({ local: localOf(x.id)?.id ?? null, remote: x.id, title: x.title, artist: x.artist, album: x.album, duration: x.duration, cover: x.coverArt || null }));
  const albums = new Set(songs.map((x) => x.album).filter(Boolean));
  const kind = songs.length === 1 ? 'track' : albums.size === 1 ? 'album' : 'selection';
  const first = songs[0] || {};
  const title = sh.description || (kind === 'album' ? first.album : first.title) || 'Shared music';
  const subtitle = kind === 'track' ? first.artist || '' : kind === 'album' ? [first.artist, first.year].filter(Boolean).join(' · ') : '';
  const expires = Date.parse(sh.expires);
  return { kind, items, title, subtitle, cover: items.find((i) => i.cover)?.cover || null, expires: expires > Date.parse('2001-01-01') ? expires : null, created: Date.parse(sh.created) || null };
}

/** Bring the music server's own shares into the list as ours (they get a link of this app, which always works), and drop mirrors of shares deleted over there. */
async function mirrorRemote(user, errors) {
  for (const p of visibleProfiles(user).filter((x) => x.url && x.kind !== 'jellyfin')) {
    let list;
    try {
      list = await forProfile(p).shares();
    } catch (e) {
      errors.push({ profile: p.name, error: e.message, offline: e.offline });
      continue;
    }
    const have = db.prepare('SELECT id, remote_id, source FROM shares WHERE profile_id = ? AND remote_id IS NOT NULL').all(p.id);
    const byRemote = p.local_path ? new Map(lib.all(p.id).filter((t) => t.remoteId).map((t) => [t.remoteId, t])) : new Map();
    for (const sh of list) {
      if (have.some((h) => h.remote_id === sh.id)) continue;
      const m = buildMirror(sh, (id) => byRemote.get(id));
      if (!m.items.length) continue;
      let id = shortId(10);
      while (row(id)) id = shortId(10);
      db.prepare('INSERT INTO shares (id, name, description, kind, ref, profile_id, visibility, key_hash, allow_download, expires_at, remote_id, source, owner_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
        id, sh.description || null, null, m.kind, JSON.stringify({ title: m.title, subtitle: m.subtitle, cover: m.cover, items: m.items, remoteUrl: sh.url }), p.id, 'public', null, 0, m.expires, sh.id, 'navidrome', user.id, m.created || now(),
      );
    }
    for (const h of have) if (h.source === 'navidrome' && !list.some((sh) => sh.id === h.remote_id)) db.prepare('DELETE FROM shares WHERE id = ?').run(h.id);
  }
}

function row(id) {
  return db.prepare('SELECT * FROM shares WHERE id = ?').get(id);
}

function out(s, req) {
  const ref = JSON.parse(s.ref);
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    kind: s.kind,
    visibility: s.visibility,
    allowDownload: Boolean(s.allow_download),
    expiresAt: s.expires_at,
    views: s.views,
    lastVisited: s.last_visited,
    createdAt: s.created_at,
    profileId: s.profile_id,
    remoteId: s.remote_id,
    source: s.source,
    count: ref.items?.length || 0,
    title: ref.title,
    subtitle: ref.subtitle,
    url: `${publicBase(req)}/share/${s.id}`,
    cover: ref.cover || null,
    onServer: Boolean(s.remote_id), // also on the music server; its own link is never shown (it often does not work from outside)
  };
}

/** Resolve what is shared into a fixed list of items (a snapshot, like Navidrome). */
async function resolve(p, kind, refIn, user) {
  if (kind === 'theme') {
    const t = (settings.get('appearance').customThemes || []).find((x) => x.id === refIn.themeId);
    if (!t) throw httpError(404, 'No such theme');
    return { title: t.name, subtitle: 'Theme', cover: null, items: [], themeId: t.id };
  }
  const items = [];
  let title = refIn.title;
  let subtitle = '';
  let cover = null;
  const s = p.url ? forProfile(p) : null;
  const pushLocal = (t) => items.push({ local: t.id, remote: t.remoteId || null, title: t.title || t.filename, artist: t.artist, album: t.album, duration: t.duration, cover: t.cover ? `l:${t.id}` : null });
  const pushRemote = (x) => {
    const localTrack = p.local_path ? lib.all(p.id).find((t) => t.remoteId === x.id) : null;
    items.push({ local: localTrack?.id || null, remote: x.id, title: x.title, artist: x.artist, album: x.album, duration: x.duration, cover: x.coverArt || null });
  };
  if (kind === 'selection' || kind === 'track') {
    for (const id of refIn.ids || []) {
      const sid = String(id);
      if (sid.startsWith('l:') || /^\d+$/.test(sid)) {
        const t = lib.byId(p.id, sid.replace(/^l:/, ''));
        if (t) pushLocal(t);
      } else if (s) pushRemote(await s.song(sid));
    }
    if (kind === 'track' && items[0]) {
      title = title || items[0].title;
      subtitle = items[0].artist;
    }
  } else if (kind === 'album') {
    if (String(refIn.id).startsWith('la:')) {
      const [artist, album] = Buffer.from(refIn.id.slice(3), 'base64url').toString().split('|');
      lib.all(p.id).filter((t) => (t.albumartist || t.artist || '') === artist && (t.album || '') === album).sort((a, b) => (a.disc || 1) - (b.disc || 1) || (a.track || 0) - (b.track || 0)).forEach(pushLocal);
      title = title || album;
      subtitle = artist;
    } else {
      const a = await s.album(refIn.id);
      a.songs.forEach(pushRemote);
      title = title || a.name;
      subtitle = `${a.artist}${a.year ? ` · ${a.year}` : ''}`;
      cover = a.coverArt;
    }
  } else if (kind === 'playlist') {
    if (String(refIn.id).startsWith('lp:')) {
      const pl = db.prepare('SELECT * FROM local_playlists WHERE id = ?').get(refIn.id.slice(3));
      if (!pl || (user && !canSee(user, pl))) throw httpError(404, 'No such playlist');
      JSON.parse(pl.track_ids).map((id) => lib.byId(p.id, id)).filter(Boolean).forEach(pushLocal);
      title = title || pl.name;
    } else {
      const pl = await s.playlist(refIn.id);
      pl.songs.forEach(pushRemote);
      title = title || pl.name;
      subtitle = pl.comment || '';
      cover = pl.coverArt;
    }
  } else if (kind === 'artist') {
    if (String(refIn.id).startsWith('lr:')) {
      const name = Buffer.from(refIn.id.slice(3), 'base64url').toString();
      lib.all(p.id).filter((t) => (t.albumartist || t.artist) === name).sort((a, b) => String(a.album).localeCompare(String(b.album)) || (a.track || 0) - (b.track || 0)).forEach(pushLocal);
      title = title || name;
    } else {
      const a = await s.artist(refIn.id);
      title = title || a.name;
      cover = a.coverArt;
      for (const al of a.albums || []) {
        const full = await s.album(al.id);
        full.songs.forEach(pushRemote);
      }
      subtitle = `${a.albums?.length || 0} albums`;
    }
  } else if (kind === 'radio') {
    items.push({ radio: true, title: refIn.name, streamUrl: refIn.streamUrl, homepageUrl: refIn.homepageUrl });
    title = title || refIn.name;
    subtitle = 'Internet radio';
  } else throw httpError(400, 'Unknown share kind');
  if (!items.length) throw httpError(400, 'There is nothing to share here');
  return { title, subtitle, cover: cover || items.find((i) => i.cover)?.cover || null, items };
}

export function register(app) {
  app.get(
    '/api/shares',
    requireUser,
    json(async (req) => {
      const errors = [];
      await mirrorRemote(req.user, errors);
      const shares = db.prepare('SELECT * FROM shares ORDER BY created_at DESC').all().filter((s) => req.user.role === 'admin' || s.owner_id === req.user.id).map((s) => ({ ...out(s, req), profileName: getProfile(s.profile_id)?.name || null }));
      const pub = settings.get('public').url || '';
      return { shares, errors, publicUrl: pub || null, base: publicBase(req), local: isLocalBase(pub || publicBase(req)) };
    }),
  );

  app.post(
    '/api/shares',
    requireUser,
    json(async (req) => {
      const p = getProfile(req.body.profileId);
      if (!canUse(req.user, p)) throw httpError(403, 'Not yours');
      const kind = str(req.body.kind, 20);
      const snap = await resolve(p, kind, req.body.ref || {}, req.user);
      const d = settings.get('shares');
      const visibility = ['public', 'key', 'private'].includes(req.body.visibility) ? req.body.visibility : d.defaultVisibility;
      let keyHash = null;
      let key = null;
      if (visibility === 'key') {
        key = str(req.body.key, 200) || shortId(8);
        keyHash = await hashPassword(key);
      }
      let id = shortId(10);
      while (row(id)) id = shortId(10);
      const expires = req.body.expiresAt ? Number(req.body.expiresAt) : d.defaultExpiryDays ? now() + d.defaultExpiryDays * 86400e3 : null;
      let remoteId = null;
      let remoteUrl = null;
      // Also create it on Navidrome so it shows up there (songs / albums / playlists only).
      if (bool(req.body.alsoOnService) && p.kind !== 'jellyfin' && p.url && ['track', 'album', 'playlist', 'selection'].includes(kind)) {
        try {
          const ids = kind === 'album' || kind === 'playlist' ? [req.body.ref.id] : snap.items.map((i) => i.remote).filter(Boolean);
          const sh = await forProfile(p).createShare(ids, { description: str(req.body.name, 200) || snap.title, expires: expires || undefined });
          remoteId = sh?.id || null;
          remoteUrl = sh?.url || null;
        } catch (e) {
          snap.serviceError = e.message;
        }
      }
      db.prepare('INSERT INTO shares (id, name, description, kind, ref, profile_id, visibility, key_hash, allow_download, expires_at, remote_id, source, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id,
        str(req.body.name, 200) || null,
        str(req.body.description, 2000) || null,
        kind,
        JSON.stringify({ ...snap, remoteUrl, source: req.body.ref }),
        p.id,
        visibility,
        keyHash,
        bool(req.body.allowDownload ?? d.defaultDownload) ? 1 : 0,
        expires,
        remoteId,
        'mmm',
        req.user.id,
        now(),
      );
      audit(req.user.id, 'share.create', { id, kind, visibility });
      return { ...out(row(id), req), key, serviceError: snap.serviceError || null };
    }),
  );

  app.patch(
    '/api/shares/:id',
    requireUser,
    json(async (req) => {
      const s = row(req.params.id);
      if (!s) {
        // A Navidrome share: only its description and expiry can change.
        const p = getProfile(req.body.profileId);
        if (!canUse(req.user, p)) throw httpError(404, 'No such share');
        await forProfile(p).updateShare(req.params.id, { description: req.body.name, expires: req.body.expiresAt || undefined });
        return { ok: true };
      }
      if (req.user.role !== 'admin' && s.owner_id !== req.user.id) throw httpError(403, 'Not yours');
      const b = req.body;
      let keyHash = s.key_hash;
      let key = null;
      if (b.visibility === 'key' && (b.key || !s.key_hash)) {
        key = str(b.key, 200) || shortId(8);
        keyHash = await hashPassword(key);
      }
      db.prepare('UPDATE shares SET name = ?, description = ?, visibility = ?, key_hash = ?, allow_download = ?, expires_at = ? WHERE id = ?').run(
        b.name !== undefined ? str(b.name, 200) : s.name,
        b.description !== undefined ? str(b.description, 2000) : s.description,
        b.visibility || s.visibility,
        (b.visibility || s.visibility) === 'key' ? keyHash : null,
        b.allowDownload !== undefined ? (bool(b.allowDownload) ? 1 : 0) : s.allow_download,
        b.expiresAt !== undefined ? b.expiresAt || null : s.expires_at,
        s.id,
      );
      if (s.remote_id && b.name !== undefined) {
        try {
          await forProfile(getProfile(s.profile_id)).updateShare(s.remote_id, { description: b.name });
        } catch {}
      }
      return { ...out(row(s.id), req), key };
    }),
  );

  app.delete(
    '/api/shares/:id',
    requireUser,
    json(async (req) => {
      const s = row(req.params.id);
      if (!s) {
        const p = getProfile(req.query.profileId);
        if (!canUse(req.user, p)) throw httpError(404, 'No such share');
        await forProfile(p).deleteShare(req.params.id);
        return { ok: true };
      }
      if (req.user.role !== 'admin' && s.owner_id !== req.user.id) throw httpError(403, 'Not yours');
      if (s.remote_id && (bool(req.query.alsoOnService) || s.source === 'navidrome')) { // a mirror must go from the server too, or it would be brought in again
        try {
          await forProfile(getProfile(s.profile_id)).deleteShare(s.remote_id);
        } catch {}
      }
      db.prepare('DELETE FROM shares WHERE id = ?').run(s.id);
      audit(req.user.id, 'share.delete', { id: s.id });
      return { ok: true };
    }),
  );

  // ---- the public share page ----
  const access = async (req, res) => {
    const s = row(req.params.id);
    if (!s) return { error: 404 };
    if (s.expires_at && s.expires_at < now()) return { error: 410, s };
    if (s.visibility === 'private') {
      if (!req.user || req.user.anonymous || (req.user.role !== 'admin' && req.user.id !== s.owner_id)) return { error: 403, s };
      return { s };
    }
    if (s.visibility === 'key') {
      const cookie = req.cookies?.[`mmm_share_${s.id}`];
      if (cookie && safeEqual(cookie, sha256(`${s.id}:${s.key_hash}`))) return { s };
      const k = req.query.k || req.body?.k;
      if (k) {
        if (!keyLimit(`${req.ip}:${s.id}`)) return { error: 429, s };
        if (await verifyPassword(String(k), s.key_hash)) {
          res.cookie(`mmm_share_${s.id}`, sha256(`${s.id}:${s.key_hash}`), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 7 * 86400e3, path: `/share/${s.id}` });
          return { s };
        }
        return { error: 401, s, wrongKey: true };
      }
      return { error: 401, s };
    }
    return { s };
  };

  app.all('/share/:id', async (req, res, next) => {
    try {
      const a = await access(req, res);
      if (a.error) return res.status(a.error === 401 ? 200 : a.error).type('html').send(renderGate(a.s ? pageCtx(req, a.s, JSON.parse(a.s.ref)) : { site: settings.get('shares').siteName || 'Master Music Manager', url: `${publicBase(req)}${req.path}`, accent: settings.get('appearance').accent }, a));
      const s = a.s;
      db.prepare('UPDATE shares SET views = views + 1, last_visited = ? WHERE id = ?').run(now(), s.id);
      const ref = JSON.parse(s.ref);
      res.type('html').send(s.kind === 'theme' ? themePage(req, s) : renderShare(pageCtx(req, s, ref), s, ref));
    } catch (e) {
      next(e);
    }
  });

  // The page of one artist in a share: what this site knows about them (bio, albums), and their songs in this share to play.
  const artistOf = async (req, a) => {
    const ref = JSON.parse(a.s.ref);
    const ctx = pageCtx(req, a.s, ref);
    const i = Number(req.params.n);
    const name = ctx.names[i];
    if (!name) return null;
    const p = getProfile(a.s.profile_id);
    const indices = ref.items.map((it, n) => (!it.radio && ctx.split(it.artist || '').includes(name) ? n : -1)).filter((n) => n >= 0);
    return { ref, ctx, p, data: { index: i, name, indices, albums: await albumsBy(p, name), bio: aboutByName(name)?.about || null } };
  };
  app.get('/share/:id/artist/:n', async (req, res, next) => {
    try {
      const a = await access(req, res);
      if (a.error) return res.status(a.error === 401 ? 200 : a.error).type('html').send(renderGate(pageCtx(req, a.s || { id: req.params.id, ref: '{"items":[]}' }, a.s ? JSON.parse(a.s.ref) : { items: [] }), a));
      const x = await artistOf(req, a);
      if (!x) return res.redirect(`/share/${a.s.id}`);
      res.type('html').send(renderArtist(x.ctx, a.s, x.ref, x.data));
    } catch (e) {
      next(e);
    }
  });
  // An album cover of an artist page (the k-th album the page lists): only what that page shows can be asked for.
  app.get('/share/:id/art/:n/:k', async (req, res) => {
    const a = await access(req, res);
    if (a.error) return res.status(a.error === 401 ? 403 : a.error).end();
    const x = await artistOf(req, a);
    const cover = x?.data.albums[Number(req.params.k)]?.cover || x?.data.albums.find((al) => al.cover)?.cover;
    await sendCover(x?.p, cover, res);
  });

  // A shared theme: the CSS is served live, so the person who shared it updates it for everyone.
  app.get('/share/:id/theme.css', async (req, res) => {
    const a = await access(req, res);
    if (a.error) return res.status(a.error === 401 ? 403 : a.error).end();
    const ref = JSON.parse(a.s.ref);
    const t = (settings.get('appearance').customThemes || []).find((x) => x.id === ref.themeId);
    if (!t) return res.status(410).type('text/css').send('/* This theme was removed by its author. */');
    db.prepare('UPDATE shares SET views = views + 1, last_visited = ? WHERE id = ?').run(now(), a.s.id);
    res.set('Cache-Control', 'no-cache').set('Access-Control-Allow-Origin', '*').type('text/css').send(withUpdateUrl(t.css, `${publicBase(req)}/share/${a.s.id}/theme.css`));
  });

  app.get('/share/:id/cover.jpg', async (req, res) => {
    const a = await access(req, res);
    if (a.error) return res.status(a.error === 401 ? 403 : a.error).end();
    const ref = JSON.parse(a.s.ref);
    const n = req.query.n !== undefined ? Number(req.query.n) : null;
    const coverId = n !== null ? ref.items[n]?.cover : ref.cover;
    await sendCover(getProfile(a.s.profile_id), coverId, res);
  });

  app.get('/share/:id/stream/:n', async (req, res) => {
    const a = await access(req, res);
    if (a.error) return res.status(a.error === 401 ? 403 : a.error).end();
    const ref = JSON.parse(a.s.ref);
    const item = ref.items[Number(req.params.n)];
    if (!item || item.radio) return res.status(404).end();
    const p = getProfile(a.s.profile_id);
    await sendItem(p, item, req, res, { download: false });
  });

  app.get('/share/:id/download{/:n}', async (req, res) => {
    const a = await access(req, res);
    if (a.error) return res.status(a.error === 401 ? 403 : a.error).end();
    if (!a.s.allow_download) return res.status(403).send('Downloads are off for this share');
    const ref = JSON.parse(a.s.ref);
    const p = getProfile(a.s.profile_id);
    if (req.params.n !== undefined) {
      const item = ref.items[Number(req.params.n)];
      if (!item || item.radio) return res.status(404).end();
      return sendItem(p, item, req, res, { download: true });
    }
    // Everything as one zip (music is stored, not compressed: it would not shrink).
    res.attachment(`${(a.s.name || ref.title || 'share').replace(/[^\w .-]+/g, '_')}.zip`);
    const z = new ZipArchive({ store: true });
    z.pipe(res);
    for (const [i, item] of ref.items.entries()) {
      if (item.radio) continue;
      const t = item.local ? lib.byId(p.id, item.local) : null;
      if (t && p.local_path) {
        const abs = lib.absPath(p, t.path);
        if (fs.existsSync(abs)) {
          z.file(abs, { name: `${String(i + 1).padStart(2, '0')} - ${path.basename(abs)}` });
          continue;
        }
      }
      if (item.remote && p.url) {
        try {
          const r = await forProfile(p).c.raw('download', { id: item.remote });
          if (r.ok) z.append(Readable.fromWeb(r.body), { name: `${String(i + 1).padStart(2, '0')} - ${item.artist || ''} - ${item.title}.${(r.headers.get('content-type') || '').includes('flac') ? 'flac' : 'mp3'}` });
        } catch {}
      }
    }
    await z.finalize();
  });
}

async function sendItem(p, item, req, res, { download }) {
  const t = item.local && p.local_path ? lib.byId(p.id, item.local) : null;
  if (t) {
    const abs = lib.absPath(p, t.path);
    if (fs.existsSync(abs)) {
      if (download) res.attachment(path.basename(abs));
      return res.sendFile(download ? abs : await midi.playable(abs), { acceptRanges: true });
    }
  }
  if (item.remote && p.url) {
    try {
      const r = download ? await forProfile(p).c.raw('download', { id: item.remote }) : await forProfile(p).stream(item.remote, req.get('range'));
      res.status(r.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (r.headers.get(h)) res.set(h, r.headers.get(h));
      if (download) res.attachment(`${item.artist || ''} - ${item.title}`.replace(/[/\\?%*:|"<>]/g, '-'));
      return Readable.fromWeb(r.body).pipe(res);
    } catch {}
  }
  res.status(503).send('This song is not available right now');
}

async function sendCover(p, coverId, res) {
  if (!p || !coverId) return res.redirect('/share-placeholder.svg');
  try {
    if (String(coverId).startsWith('l:')) {
      const t = lib.byId(p.id, String(coverId).slice(2));
      const c = t && (await tags.readCover(lib.absPath(p, t.path)));
      if (c) return res.set('Cache-Control', 'public, max-age=3600').type(c.format).send(c.data);
    } else if (p.url) {
      const r = await forProfile(p).cover(coverId, 600);
      if (r.ok) return res.set('Cache-Control', 'public, max-age=3600').type(r.headers.get('content-type') || 'image/jpeg').send(Buffer.from(await r.arrayBuffer()));
    }
  } catch {}
  res.redirect('/share-placeholder.svg');
}

// ---- HTML: see sharePage.js ----
/** Make sure the theme's header points back here for updates. */
function withUpdateUrl(css, url) {
  const m = css.match(/\/\*\s*==MMMTheme==([\s\S]*?)==\/MMMTheme==\s*\*\//);
  if (!m) return `/* ==MMMTheme==\n@updateURL ${url}\n==/MMMTheme== */\n${css}`;
  if (/@updateURL/.test(m[1])) return css;
  return css.replace(m[0], m[0].replace('==/MMMTheme==', `@updateURL ${url}\n==/MMMTheme==`));
}

function themePage(req, s) {
  const ref = JSON.parse(s.ref);
  const t = (settings.get('appearance').customThemes || []).find((x) => x.id === ref.themeId);
  const base = `${publicBase(req)}/share/${s.id}`;
  const meta = {};
  const m = t?.css.match(/==MMMTheme==([\s\S]*?)==\/MMMTheme==/);
  if (m) for (const line of m[1].split('\n')) { const x = line.match(/@(\w+)\s+(.+)/); if (x) meta[x[1]] = x[2].trim(); }
  const name = meta.name || t?.name || 'Theme';
  return shell({ ...pageCtx(req, s, ref), copyButton: false }, {
    title: name,
    description: meta.description || 'A theme for Master Music Manager',
    body: `<main class="wrap"><header class="hero" style="grid-template-columns:1fr"><div class="info"><span class="kind">Theme for Master Music Manager</span><h1>${esc(name)}</h1>
<p class="facts">${[meta.author && `by ${esc(meta.author)}`, meta.version && `version ${esc(meta.version)}`, meta.license && esc(meta.license)].filter(Boolean).join(' · ')}</p>
${meta.description ? `<p class="desc">${esc(meta.description)}</p>` : ''}
<div class="actions"><a class="btn primary" href="${base}/theme.css" download="${esc(name)}.css">Download</a><button id="copy2" class="btn" type="button">Copy install link</button></div>
<p class="desc">In Master Music Manager: Settings → Look → Install a theme, and paste the install link. It updates by itself when ${meta.author ? esc(meta.author) : 'the author'} changes it.</p></div></header>
<pre style="margin-top:28px;padding:16px;border-radius:14px;background:var(--card);border:1px solid var(--line);overflow:auto;max-height:50vh;font:12px/1.5 ui-monospace,monospace">${esc(t?.css || '')}</pre></main>
<script>document.getElementById('copy2').onclick=async e=>{await navigator.clipboard.writeText(${JSON.stringify(`${base}/theme.css`)});e.target.textContent='Copied'}</script>`,
  });
}
