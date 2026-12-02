// Browsing and playing. With a service, data comes from it (play counts, stars,
// playlists). Without one, the local index answers the same questions. Playback
// prefers the service's stream (so it counts like any client); when it's down,
// the linked local file plays instead, then another linked instance.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import { PATHS } from '../config.js';
import { db, now, audit } from '../db.js';
import * as settings from '../settings.js';
import * as lib from '../library/index.js';
import { getProfile, canUse, forProfile, svc, status, features } from '../services/index.js';
import { requireUser } from '../auth.js';
import { isOwner, isAdmin, canSee, canEdit, visibilityOf, canUseServerPlaylist } from '../lib/playlistAccess.js';
import { httpError, json, str, bool, shuffled } from '../lib/http.js';
import { sha256, uuid } from '../lib/crypto.js';
import * as tags from '../library/tags.js';
import { compile } from '../library/query.js';
import { splitArtists } from '../library/naming.js';
import { streamStarted } from '../lib/disk.js';
import { markPlaying } from '../integration.js';
import { log } from '../lib/log.js';
import { safeFetch } from '../lib/net.js';
import { findCover } from '../radioCovers.js';
import { infoFor, saveInfo, formatName } from '../radioLog.js';
import * as jobs from '../jobs.js';
import * as midi from '../midi.js';

function prof(req) {
  const p = getProfile(req.params.pid);
  if (!p) throw httpError(404, 'No such profile');
  if (!canUse(req.user, p)) throw httpError(403, 'Not yours');
  return p;
}
const hasService = (p) => Boolean(p.url && p.kind !== 'local');

function playlistRow(req) {
  const pl = db.prepare('SELECT * FROM local_playlists WHERE id = ?').get(req.params.id.slice(3));
  if (!pl || !canSee(req.user, pl)) throw httpError(404, 'No such playlist'); // a private one is not even said to exist
  return pl;
}
const starCache = new Map(); // profile id -> { at, ids }: the favorite songs on the music server, for 30 seconds
async function serviceUp(p) {
  if (!hasService(p)) return false;
  return (await status(p)).online;
}

// ---- local fallbacks (same shapes as the service) ----
const enc = (s) => Buffer.from(String(s), 'utf8').toString('base64url');
const dec = (s) => Buffer.from(String(s), 'base64url').toString('utf8');
function localSong(t, a) {
  return {
    starred: a?.starred ? new Date(a.starred).toISOString() : null,
    rating: a?.rating || 0,
    playCount: a?.play_count || 0,
    id: `l:${t.id}`,
    localId: t.id,
    remoteId: t.remoteId,
    title: t.title || t.filename,
    artist: t.artist,
    artists: splitArtists(t.artist || '', settings.get('library'), { noSplit: t.nosplit }).map((name) => ({ id: `lr:${enc(name)}`, name })),
    artistId: t.artist ? `lr:${enc(splitArtists(t.artist, settings.get('library'), { noSplit: t.nosplit })[0] || t.artist)}` : undefined,
    album: t.album,
    albumId: `la:${enc(`${t.albumartist || t.artist || ''}|${t.album || ''}`)}`,
    albumArtist: t.albumartist,
    track: t.track,
    disc: t.disc,
    year: t.year,
    genre: t.genre?.[0],
    genres: t.genre || [],
    duration: t.duration,
    bitRate: t.bitrate,
    size: t.size,
    suffix: t.ext,
    path: t.path,
    coverArt: t.cover ? `l:${t.id}` : null,
    created: t.added,
    local: true,
  };
}
function localAlbums(p) {
  const map = new Map();
  for (const t of lib.all(p.id)) {
    const k = `${t.albumartist || t.artist || ''}|${t.album || ''}`;
    if (!map.has(k)) map.set(k, { id: `la:${enc(k)}`, name: t.album || 'Unknown Album', artist: t.albumartist || t.artist, year: t.year, genre: t.genre?.[0], songCount: 0, duration: 0, coverArt: null, created: t.added, local: true });
    const a = map.get(k);
    a.songCount++;
    a.duration += t.duration || 0;
    if (!a.coverArt && t.cover) a.coverArt = `l:${t.id}`;
    if (t.added > a.created) a.created = t.added;
  }
  return [...map.values()];
}

export function register(app) {
  // Home: a bit of everything, like a music app's start page.
  app.get(
    '/api/p/:pid/home',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const up = await serviceUp(p);
      if (up) {
        const s = forProfile(p);
        const safe = (f) => f().catch(() => []);
        const [recent, newest, frequent, random, genres, playlists] = await Promise.all([
          safe(() => s.albums({ type: 'recent', size: 20 })),
          safe(() => s.albums({ type: 'newest', size: 20 })),
          safe(() => s.albums({ type: 'frequent', size: 20 })),
          safe(() => s.albums({ type: 'random', size: 12 })),
          safe(() => s.genres()),
          safe(() => s.playlists()),
        ]);
        return { source: 'service', recent, newest, frequent, random, genres: genres.sort((a, b) => b.songCount - a.songCount).slice(0, 18), playlists: playlists.slice(0, 12) };
      }
      if (!p.local_path) return { source: 'offline', offline: hasService(p), recent: [], newest: [], frequent: [], random: [], genres: [], playlists: [] };
      const albums = localAlbums(p);
      const genres = new Map();
      for (const t of lib.all(p.id)) for (const g of t.genre || []) genres.set(g, (genres.get(g) || 0) + 1);
      return {
        source: 'local',
        offline: hasService(p),
        newest: albums.slice().sort((a, b) => b.created - a.created).slice(0, 20),
        random: shuffled(albums).slice(0, 12),
        recent: [],
        frequent: [],
        genres: [...genres].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([name, songCount]) => ({ name, songCount })),
        playlists: localPlaylists(p),
      };
    }),
  );

  app.get(
    '/api/p/:pid/albums',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const q = { type: str(req.query.type, 40) || 'alphabeticalByName', size: Math.min(Number(req.query.size) || 60, 500), offset: Number(req.query.offset) || 0, genre: req.query.genre, fromYear: req.query.fromYear, toYear: req.query.toYear };
      if (await serviceUp(p)) return svc(() => forProfile(p).albums(q));
      const stars = ratingsOf(p, req, 'la:');
      let list = localAlbums(p).map((a) => ({ ...a, rating: stars.get(a.id) || 0 }));
      if (q.genre) list = list.filter((a) => a.genre === q.genre);
      if (q.type === 'highest') list = list.filter((a) => a.rating > 0); // only what you rated, best first
      const by = { highest: (a, b) => b.rating - a.rating || String(a.name).localeCompare(String(b.name)), newest: (a, b) => b.created - a.created, alphabeticalByArtist: (a, b) => String(a.artist).localeCompare(String(b.artist)), byYear: (a, b) => (b.year || 0) - (a.year || 0) }[q.type] || ((a, b) => String(a.name).localeCompare(String(b.name)));
      return (q.type === 'random' ? shuffled(list) : list.sort(by)).slice(q.offset, q.offset + q.size);
    }),
  );

  app.get(
    '/api/p/:pid/albums/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (req.params.id.startsWith('la:')) {
        const [artist, album] = dec(req.params.id.slice(3)).split('|');
        const songs = lib.all(p.id).filter((t) => (t.albumartist || t.artist || '') === artist && (t.album || '') === album).sort((a, b) => (a.disc || 1) - (b.disc || 1) || (a.track || 0) - (b.track || 0));
        const a = localAlbums(p).find((x) => x.id === req.params.id);
        return { ...a, rating: ann(p, req, { path: req.params.id }).rating || 0, songs: songs.map(localSong) };
      }
      return svc(() => forProfile(p).album(req.params.id)).then((a) => withLocal(p, a));
    }),
  );

  app.get(
    '/api/p/:pid/artists',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (await serviceUp(p)) return svc(() => forProfile(p).artists());
      // Every artist of every song, also the featured ones.
      const lc = settings.get('library');
      const map = new Map();
      for (const t of lib.all(p.id)) {
        const names = new Set([...splitArtists(t.artist || '', lc, { noSplit: t.nosplit }), ...splitArtists(t.albumartist || '', lc, { noSplit: t.nosplit })]);
        if (!names.size) names.add('Unknown Artist');
        for (const name of names) {
          const k = name.toLowerCase();
          if (!map.has(k)) map.set(k, { id: `lr:${enc(name)}`, name, albumCount: new Set(), songCount: 0, coverArt: null, local: true });
          const a = map.get(k);
          a.songCount++;
          if (t.album) a.albumCount.add(t.album);
          if (!a.coverArt && t.cover) a.coverArt = `l:${t.id}`;
        }
      }
      const stars = ratingsOf(p, req, 'lr:');
      return [...map.values()].map((a) => ({ ...a, albumCount: a.albumCount.size, rating: stars.get(a.id) || 0 })).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    }),
  );

  app.get(
    '/api/p/:pid/artists/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (req.params.id.startsWith('lr:')) {
        const name = dec(req.params.id.slice(3));
        const lc = settings.get('library');
        const k = name.toLowerCase();
        const has = (v, t) => splitArtists(v || '', lc, { noSplit: t.nosplit }).some((x) => x.toLowerCase() === k);
        const songs = lib.all(p.id).filter((t) => has(t.artist, t) || has(t.albumartist, t));
        const own = localAlbums(p).filter((a) => splitArtists(a.artist || '', lc).some((x) => x.toLowerCase() === k));
        const ownIds = new Set(own.map((a) => a.id));
        const appears = [...new Map(songs.map((t) => [`${t.albumartist || t.artist || ''}|${t.album || ''}`, t])).values()].map((t) => localAlbums(p).find((a) => a.id === `la:${enc(`${t.albumartist || t.artist || ''}|${t.album || ''}`)}`)).filter((a) => a && !ownIds.has(a.id));
        const annMap = new Map(db.prepare('SELECT * FROM local_annotations WHERE profile_id = ? AND user_key = ?').all(p.id, userKey(req)).map((a) => [a.track_path, a]));
        const sorted = songs.slice().sort((a, b) => (annMap.get(b.path)?.play_count || 0) - (annMap.get(a.path)?.play_count || 0) || String(a.album).localeCompare(String(b.album)) || (a.track || 0) - (b.track || 0));
        return { id: req.params.id, name, rating: ann(p, req, { path: req.params.id }).rating || 0, albums: own, appearsOn: appears, top: sorted.map((t) => localSong(t, annMap.get(t.path))), songCount: songs.length, info: null, local: true };
      }
      return svc(() => forProfile(p).artist(req.params.id));
    }),
  );

  app.get(
    '/api/p/:pid/genres',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (await serviceUp(p)) return svc(() => forProfile(p).genres());
      const m = new Map();
      for (const t of lib.all(p.id)) for (const g of t.genre || []) m.set(g, (m.get(g) || 0) + 1);
      return [...m].map(([name, songCount]) => ({ name, songCount })).sort((a, b) => b.songCount - a.songCount);
    }),
  );

  app.get(
    '/api/p/:pid/search',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const q = str(req.query.q, 300);
      if (!q) return { songs: [], albums: [], artists: [] };
      if (await serviceUp(p)) return svc(() => forProfile(p).search(q, 20));
      const { list } = lib.query(p.id, { q, limit: 40 });
      return { songs: list.map(localSong), albums: localAlbums(p).filter((a) => String(a.name).toLowerCase().includes(q.toLowerCase())).slice(0, 20), artists: [] };
    }),
  );

  app.get(
    '/api/p/:pid/random',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const n = Math.min(Number(req.query.size) || 50, 500);
      if (await serviceUp(p)) return svc(() => forProfile(p).random(n, req.query.genre));
      return shuffled(lib.all(p.id)).slice(0, n).map(localSong);
    }),
  );

  // Service-only views. Offline → 503 with a clear message.
  const only = (name, fn) =>
    json(async (req) => {
      const p = prof(req);
      if (!hasService(p)) throw httpError(400, `${name} needs a music service on this profile`, { needsService: true });
      return svc(() => fn(forProfile(p), req, p));
    });
  app.get(
    '/api/p/:pid/starred',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const local = p.local_path
        ? db
            .prepare('SELECT * FROM local_annotations WHERE profile_id = ? AND user_key = ? AND starred IS NOT NULL ORDER BY starred DESC')
            .all(p.id, userKey(req))
            .map((a) => {
              const t = lib.all(p.id).find((x) => x.path === a.track_path);
              return t ? localSong(t, a) : null;
            })
            .filter(Boolean)
        : [];
      if (hasService(p) && (await serviceUp(p))) {
        const r = await svc(() => forProfile(p).starred());
        const seen = new Set(r.songs.map((x) => x.id));
        return { ...r, songs: [...r.songs, ...local.filter((x) => !x.remoteId || !seen.has(x.remoteId))] };
      }
      return { songs: local, albums: [], artists: [], local: true };
    }),
  );
  app.post(
    '/api/p/:pid/star',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const ids = [].concat(req.body.ids || []);
      const on = req.body.on !== false;
      const remote = [];
      for (const id of ids) {
        if (isLocalId(id)) {
          const t = lib.byId(p.id, String(id).replace(/^l:/, ''));
          if (!t) continue;
          if (t.remoteId && hasService(p)) remote.push(t.remoteId);
          else setAnn(p, req, t, { starred: on ? Date.now() : null });
        } else remote.push(id);
      }
      if (remote.length) await svc(() => forProfile(p).star(remote, req.body.type, on));
      starCache.delete(p.id);
      return { ok: true };
    }),
  );
  // Is this song a favorite? The music server is the truth (songs matched to it carry their own `l:` id, which knows nothing of its stars).
  app.get(
    '/api/p/:pid/starred/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const id = String(req.params.id);
      const t = isLocalId(id) ? lib.byId(p.id, id.replace(/^l:/, '')) : null;
      const remote = t ? t.remoteId : id;
      if (!remote || !hasService(p) || !(await serviceUp(p))) return { starred: Boolean(t && ann(p, req, t).starred) };
      let c = starCache.get(p.id);
      if (!c || Date.now() - c.at > 30_000) {
        c = { at: Date.now(), ids: new Set((await svc(() => forProfile(p).starred())).songs.map((x) => x.id)) };
        starCache.set(p.id, c);
      }
      return { starred: c.ids.has(remote) };
    }),
  );
  app.post(
    '/api/p/:pid/rate',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const id = String(req.body.id);
      const rating = Math.max(0, Math.min(5, Number(req.body.rating) || 0));
      if (/^l[ar]:/.test(id)) {
        setAnn(p, req, { path: id }, { rating });
        return { ok: true };
      }
      if (isLocalId(id)) {
        const t = lib.byId(p.id, id.replace(/^l:/, ''));
        if (t?.remoteId && hasService(p)) await svc(() => forProfile(p).rate(t.remoteId, rating));
        else if (t) setAnn(p, req, t, { rating });
        return { ok: true };
      }
      await svc(() => forProfile(p).rate(id, rating));
      return { ok: true };
    }),
  );
  app.get('/api/p/:pid/songs/:id', requireUser, only('Songs', (s, req) => s.song(req.params.id)));
  app.get('/api/p/:pid/similar/:id', requireUser, only('Similar songs', (s, req) => s.similar(req.params.id, 40)));
  app.get('/api/p/:pid/now-playing', requireUser, only('Now playing', (s) => s.nowPlaying()));
  app.get('/api/p/:pid/folders', requireUser, only('Folders', (s) => s.folders()));
  app.get('/api/p/:pid/directory', requireUser, only('Folders', (s, req) => s.directory(req.query.id || null)));
  // Radio: the server's stations, plus stations kept here (for folder libraries, or copied).
  app.get(
    '/api/p/:pid/radios',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const { stations, error } = await loadStations(p, req.user, { everyone: req.query.all === '1' && isAdmin(req.user) });
      return { stations, error, canSaveOnServer: hasService(p) && p.kind !== 'jellyfin' };
    }),
  );
  // A logo for one station (looked for the way a person would), to look at before keeping it.
  app.post(
    '/api/p/:pid/radios/logo',
    requireUser,
    json(async (req) => {
      if (!settings.online()) throw httpError(403, 'Privacy mode is on: logos are looked up online');
      const b = req.body;
      if (!str(b.name, 200) || !/^https?:\/\//.test(b.streamUrl || '')) throw httpError(400, 'Give the station a name and a stream address');
      const r = await findCover({ name: str(b.name, 200), streamUrl: str(b.streamUrl, 1000), homepageUrl: /^https?:\/\//.test(b.homepageUrl || '') ? str(b.homepageUrl, 1000) : '' });
      return { source: r.source, image: `data:image/png;base64,${r.png.toString('base64')}` };
    }),
  );
  // Logos for every station that has none (or all of them with force), kept here and, for Navidrome's own stations, on Navidrome.
  app.post(
    '/api/p/:pid/radios/logos',
    requireUser,
    json(async (req) => {
      if (!settings.online()) throw httpError(403, 'Privacy mode is on: logos are looked up online');
      const p = prof(req);
      const force = bool(req.body.force);
      const { stations } = await loadStations(p, req.user);
      const todo = stations.filter((x) => force || !x.hasPicture);
      if (!todo.length) return { job: null, total: 0 };
      const job = jobs.start(
        'radio-logos',
        `Finding logos for ${todo.length} ${todo.length === 1 ? 'station' : 'stations'}`,
        async (ctx) => {
          const found = [];
          const tiles = [];
          let i = 0;
          for (const st of todo) {
            ctx.check();
            ctx.progress(i++ / todo.length, st.name);
            try {
              const r = await findCover({ name: st.name, streamUrl: st.streamUrl, homepageUrl: st.homepageUrl }, { onTry: (from, url) => ctx.log(`  ${from}: ${url}`) });
              // A name tile is not a find: keeping it would hide the station from the next search (a network hiccup would tile everything for good).
              if (r.source === 'generated') {
                tiles.push(st.name);
                ctx.log(`– ${st.name}: no logo found, left without a picture`);
                continue;
              }
              const saved = await storePicture(p, 'radio', st.id, r.png, 'image/png');
              ctx.log(`✓ ${st.name}  ← ${r.source}${saved.note ? ` (${saved.note})` : ''}`);
              found.push(st.name);
            } catch (e) {
              ctx.log(`✗ ${st.name}: ${e.message}`);
            }
          }
          return { total: todo.length, found: found.length, tiles };
        },
        { userId: req.user.id },
      );
      return { job, total: todo.length };
    }),
  );
  // Find a station by name in the community directory (radio-browser.info): address, website and logo.
  app.get(
    '/api/radios/lookup',
    requireUser,
    json(async (req) => {
      const q = str(req.query.q, 100).trim();
      if (!q) throw httpError(400, 'Type a station name');
      if (!settings.online() || settings.get('lookup').radioBrowser === false) throw httpError(403, 'Looking up stations is switched off (Settings → Lookups, or Privacy mode)');
      const r = await safeFetch(`https://all.api.radio-browser.info/json/stations/search?name=${encodeURIComponent(q)}&limit=12&hidebroken=true&order=votes&reverse=true`, { maxBytes: 2 * 1024 * 1024, timeout: 12000, headers: { Accept: 'application/json', 'User-Agent': 'MasterMusicManager' } });
      return JSON.parse(r.body.toString())
        .filter((x) => /^https?:\/\//.test(x.url_resolved || x.url || ''))
        .map((x) => ({ name: x.name.trim(), streamUrl: x.url_resolved || x.url, homepageUrl: /^https?:\/\//.test(x.homepage || '') ? x.homepage : '', cover: /^https?:\/\//.test(x.favicon || '') ? x.favicon : '', detail: [x.country, x.codec, x.bitrate ? `${x.bitrate} kbps` : '', x.tags?.split(',').slice(0, 3).join(', ')].filter(Boolean).join(' · ') }));
    }),
  );
  app.post(
    '/api/p/:pid/radios',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const b = req.body;
      if (!str(b.name, 200) || !/^https?:\/\//.test(b.streamUrl || '')) throw httpError(400, 'Give the station a name and a stream address (http…)');
      // What the directory knows about it (format, bit rate, genre) is kept until the station has been heard for real.
      if (b.hint && typeof b.hint === 'object' && !infoFor([str(b.streamUrl, 1000)]).size) saveInfo(str(b.streamUrl, 1000), { format: formatName(str(b.hint.format, 20)), kbps: Math.round(Number(b.hint.kbps)) || null, genre: str(b.hint.genre, 100) || null });
      // Only admins keep stations on the music server or share them; everybody else's are private and their own.
      const adminOnly = !isAdmin(req.user);
      if (adminOnly && !req.user?.id) throw httpError(403, 'Log in to keep stations');
      if (String(b.id || '').startsWith('lr-') || b.local || adminOnly || !hasService(p) || p.kind === 'jellyfin') {
        if (b.id) {
          const row = db.prepare('SELECT * FROM local_radios WHERE id = ?').get(String(b.id).slice(3));
          if (!row || !canSee(req.user, row)) throw httpError(404, 'No such station');
          if (!canEdit(req.user, row)) throw httpError(403, 'This station is not yours');
          db.prepare('UPDATE local_radios SET name = ?, stream_url = ?, homepage_url = ?, visibility = ? WHERE id = ?').run(str(b.name, 200), str(b.streamUrl, 1000), str(b.homepageUrl, 1000) || null, adminOnly ? row.visibility : b.visibility ? visibilityOf(b.visibility) : row.visibility, row.id);
        } else {
          const id = uuid();
          db.prepare('INSERT INTO local_radios (id, profile_id, name, stream_url, homepage_url, created_at, owner_id, visibility) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, p.id, str(b.name, 200), str(b.streamUrl, 1000), str(b.homepageUrl, 1000) || null, now(), req.user.id ?? null, adminOnly ? 'private' : b.visibility === 'private' ? 'private' : 'public');
          return { ok: true, id: `lr-${id}` };
        }
        return { ok: true, id: b.id };
      }
      await svc(() => forProfile(p).saveRadio(b));
      return { ok: true };
    }),
  );
  app.delete(
    '/api/p/:pid/radios/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (req.params.id.startsWith('lr-')) {
        const row = db.prepare('SELECT * FROM local_radios WHERE id = ?').get(req.params.id.slice(3));
        if (!row || !canSee(req.user, row)) throw httpError(404, 'No such station');
        if (!canEdit(req.user, row)) throw httpError(403, 'This station is not yours');
        db.prepare('DELETE FROM local_radios WHERE id = ?').run(row.id);
      } else if (!isAdmin(req.user)) throw httpError(403, 'Only admins change the music server’s stations');
      else await svc(() => forProfile(p).deleteRadio(req.params.id));
      return { ok: true };
    }),
  );
  // Make stations from a playlist file (.m3u / .pls): an address, or the text itself.
  app.post(
    '/api/p/:pid/radios/import',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      let text = String(req.body.text || '');
      if (!text.trim() && req.body.url) text = (await safeFetch(String(req.body.url), { maxBytes: 2 * 1024 * 1024 })).body.toString('utf8');
      const found = [];
      let name = null;
      const pls = {};
      for (const raw of text.split(/\r?\n/)) {
        const l = raw.trim();
        const inf = l.match(/^#EXTINF:[^,]*,(.*)$/i);
        const f = l.match(/^(File|Title)(\d+)=(.*)$/i);
        if (inf) name = inf[1].trim();
        else if (f) (pls[f[2]] ||= {})[f[1].toLowerCase()] = f[3].trim();
        else if (/^https?:\/\//i.test(l)) {
          found.push({ name: name || new URL(l).hostname, streamUrl: l });
          name = null;
        }
      }
      for (const e of Object.values(pls)) if (/^https?:\/\//i.test(e.file || '')) found.push({ name: e.title || new URL(e.file).hostname, streamUrl: e.file });
      if (!found.length) throw httpError(400, 'No stream addresses found in that playlist');
      let added = 0;
      for (const r of found.slice(0, 500)) {
        if (db.prepare('SELECT 1 FROM local_radios WHERE profile_id = ? AND stream_url = ?').get(p.id, r.streamUrl)) continue;
        db.prepare('INSERT INTO local_radios (id, profile_id, name, stream_url, homepage_url, created_at) VALUES (?, ?, ?, ?, NULL, ?)').run(uuid(), p.id, str(r.name, 200), str(r.streamUrl, 1000), now());
        added++;
      }
      return { found: found.length, added };
    }),
  );
  // Copy stations between this app and the server, or from another library.
  app.post(
    '/api/p/:pid/radios/copy',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const from = req.body.fromProfile ? getProfile(req.body.fromProfile) : p;
      if (!canUse(req.user, from)) throw httpError(403, 'Not yours');
      const list = req.body.direction === 'toServer' ? db.prepare('SELECT * FROM local_radios WHERE profile_id = ?').all(p.id).map((r) => ({ name: r.name, streamUrl: r.stream_url, homepageUrl: r.homepage_url })) : await svc(() => forProfile(from).radios());
      let n = 0;
      for (const r of list) {
        if (req.body.direction === 'toServer') await svc(() => forProfile(p).saveRadio(r));
        else if (!db.prepare('SELECT 1 FROM local_radios WHERE profile_id = ? AND stream_url = ?').get(p.id, r.streamUrl)) db.prepare('INSERT INTO local_radios (id, profile_id, name, stream_url, homepage_url, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(uuid(), p.id, r.name, r.streamUrl, r.homepageUrl || null, now());
        else continue;
        n++;
      }
      return { copied: n };
    }),
  );
  app.get('/api/p/:pid/queue', requireUser, only('Play queue', (s) => s.queue()));
  app.post('/api/p/:pid/queue', requireUser, only('Play queue', (s, req) => s.saveQueue(req.body.ids || [], req.body.current, req.body.position).then(() => ({ ok: true }))));
  app.post(
    '/api/p/:pid/service-scan',
    requireUser,
    only('Rescanning', async (s, req, p) => {
      const r = await s.scan(bool(req.body.full));
      audit(req.user.id, 'service.scan', { profile: p.id, full: bool(req.body.full) });
      return r || { scanning: true };
    }),
  );
  app.get('/api/p/:pid/service-scan', requireUser, only('Rescanning', (s) => s.scanStatus()));

  app.get(
    '/api/p/:pid/lyrics/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const id = req.params.id;
      if (id.startsWith('l:')) {
        const t = lib.byId(p.id, id.slice(2));
        if (!t) throw httpError(404, 'Track not found');
        const data = await tags.read(lib.absPath(p, t.path));
        const lrc = lib.absPath(p, t.path).replace(/\.[^.]+$/, '.lrc');
        const out = data.lyrics.map((l) => ({ lang: l.language || 'xxx', synced: l.synced, lines: l.synced ? l.syncText.map((s) => ({ start: s.timestamp, value: s.text })) : l.text.split('\n').map((value) => ({ value })) }));
        if (fs.existsSync(lrc)) out.unshift(parseLrc(fs.readFileSync(lrc, 'utf8')));
        return out;
      }
      if (!(await serviceUp(p))) return [];
      return svc(async () => {
        const s = forProfile(p);
        const song = await s.song(id);
        return s.lyrics(song);
      });
    }),
  );

  // ---- playlists ----
  app.get(
    '/api/p/:pid/playlists',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const local = localPlaylists(p, req.user, { all: req.query.all === '1' && isAdmin(req.user) });
      if (!hasService(p)) return local;
      try {
        const remote = await forProfile(p).playlists();
        let smart = new Map();
        if (p.kind === 'navidrome') {
          try {
            const native = await forProfile(p).c.native('playlist', { query: { _start: 0, _end: 1000 } });
            smart = new Map((native || []).filter((x) => x.rules).map((x) => [x.id, { rules: x.rules, path: x.path, sync: x.sync }]));
          } catch {}
        }
        // A music server login shared by everybody here would show everybody's playlists: only the public ones (and the admin's own view) get through.
        return [...remote.filter((x) => canUseServerPlaylist(p, req.user, x)).map((x) => ({ ...x, smart: smart.get(x.id) || null, visibility: x.public ? 'public' : 'private', section: x.owner && p.username && x.owner !== p.username ? 'public' : 'mine' })), ...local];
      } catch (e) {
        if (e.offline) return local.length ? local : Promise.reject(httpError(503, e.message, { offline: true }));
        throw e;
      }
    }),
  );
  app.get(
    '/api/p/:pid/playlists/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (req.params.id.startsWith('lp:')) {
        const pl = playlistRow(req);
        const songs = JSON.parse(pl.track_ids).map((id) => lib.byId(p.id, id)).filter(Boolean).map(localSong);
        return { id: req.params.id, name: pl.name, comment: pl.comment, visibility: pl.visibility, mine: isOwner(req.user, pl), editable: canEdit(req.user, pl), songs, songCount: songs.length, duration: songs.reduce((a, s) => a + (s.duration || 0), 0), local: true };
      }
      return svc(() => forProfile(p).playlist(req.params.id)).then((pl) => { if (!canUseServerPlaylist(p, req.user, pl)) throw httpError(404, 'No such playlist'); return pl; }).then((pl) => withLocal(p, withExtras(p, { ...pl, visibility: pl.public ? 'public' : 'private', editable: !pl.owner || !p.username || pl.owner === p.username || isAdmin(req.user) })));
    }),
  );
  app.post(
    '/api/p/:pid/playlists',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const name = str(req.body.name, 200).trim() || 'New playlist';
      const ids = req.body.songIds || [];
      if (!hasService(p) || req.body.local || (req.user.role !== 'admin' && !p.owner_id)) {
        const id = uuid();
        db.prepare('INSERT INTO local_playlists (id, profile_id, name, comment, track_ids, owner_id, created_at, updated_at, visibility) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, p.id, name, str(req.body.comment, 2000), JSON.stringify(ids.map((x) => Number(String(x).replace(/^l:/, '')))), req.user.id, now(), now(), visibilityOf(req.body.visibility));
        return { id: `lp:${id}`, name };
      }
      const remoteIds = toRemote(p, ids);
      const extras = ids.map((x) => localOnly(p, x)).filter(Boolean);
      return svc(async () => {
        const made = await forProfile(p).createPlaylist(name, remoteIds);
        if (req.body.visibility === 'public') await forProfile(p).updatePlaylist(made.id, { public: true }); // the server's own public flag is the visibility
        if (extras.length) addExtras(p, made.id, extras, remoteIds.length);
        return made;
      });
    }),
  );
  app.patch(
    '/api/p/:pid/playlists/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const b = req.body;
      if (req.params.id.startsWith('lp:')) {
        const pl = playlistRow(req);
        if (!canEdit(req.user, pl)) throw httpError(403, 'This playlist is not yours');
        let ids = JSON.parse(pl.track_ids);
        if (b.songIds) ids = b.songIds.map((x) => Number(String(x).replace(/^l:/, '')));
        if (b.add) ids.push(...b.add.map((x) => Number(String(x).replace(/^l:/, ''))));
        if (b.removeIndexes) ids = ids.filter((_, i) => !b.removeIndexes.includes(i));
        db.prepare('UPDATE local_playlists SET name = COALESCE(?, name), comment = COALESCE(?, comment), visibility = COALESCE(?, visibility), track_ids = ?, updated_at = ? WHERE id = ?').run(b.name ?? null, b.comment ?? null, b.visibility ? visibilityOf(b.visibility) : null, JSON.stringify(ids), now(), pl.id);
        return { ok: true };
      }
      if (!p.owner_id && !isAdmin(req.user)) throw httpError(403, 'Only admins change the music server’s playlists');
      const s = forProfile(p);
      return svc(async () => {
        const id = req.params.id;
        const extras = extraRows(p, id);
        if (b.songIds) {
          // The new order: the server gets its own songs in that order, our extras keep their places in it.
          const ids = b.songIds;
          const mine = ids.map((x, i) => [localOnly(p, x), i]).filter(([t]) => t);
          db.prepare('DELETE FROM playlist_extras WHERE profile_id = ? AND playlist_id = ?').run(p.id, id);
          for (const [t, i] of mine) addExtras(p, id, [t], i);
          await s.replacePlaylist(id, toRemote(p, ids.filter((x) => !localOnly(p, x))));
        }
        const newExtras = (b.add || []).map((x) => localOnly(p, x)).filter(Boolean);
        let remoteRemove = b.removeIndexes || [];
        if (remoteRemove.length && extras.length) {
          // Indexes count the whole list: the ones that are our extras are removed here, the others are shifted to the server's numbering.
          const at = new Set(extras.map((e) => e.pos));
          const gone = new Set(remoteRemove);
          for (const e of extras) if (gone.has(e.pos)) db.prepare('DELETE FROM playlist_extras WHERE profile_id = ? AND playlist_id = ? AND track_path = ?').run(p.id, id, e.track_path);
          remoteRemove = remoteRemove.filter((i) => !at.has(i)).map((i) => i - extras.filter((e) => e.pos < i).length);
          for (const e of extras) if (!gone.has(e.pos)) db.prepare('UPDATE playlist_extras SET pos = ? WHERE profile_id = ? AND playlist_id = ? AND track_path = ?').run(e.pos - [...gone].filter((i) => i < e.pos).length, p.id, id, e.track_path);
        }
        const isPublic = b.visibility ? b.visibility === 'public' : b.public; // the server's public flag is the visibility
        await s.updatePlaylist(id, { name: b.name, comment: b.comment, public: isPublic, add: toRemote(p, (b.add || []).filter((x) => !localOnly(p, x))), removeIndexes: remoteRemove });
        if (newExtras.length) addExtras(p, id, newExtras, (await s.playlist(id)).songCount + extras.length);
        return { ok: true };
      });
    }),
  );
  app.delete(
    '/api/p/:pid/playlists/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (req.params.id.startsWith('lp:')) {
        const pl = playlistRow(req);
        if (!canEdit(req.user, pl)) throw httpError(403, 'This playlist is not yours');
        db.prepare('DELETE FROM local_playlists WHERE id = ?').run(pl.id);
        db.prepare('DELETE FROM playlist_follows WHERE playlist_id = ?').run(pl.id);
        return { ok: true };
      }
      if (!p.owner_id && !isAdmin(req.user)) throw httpError(403, 'Only admins change the music server’s playlists');
      db.prepare('DELETE FROM playlist_extras WHERE profile_id = ? AND playlist_id = ?').run(p.id, req.params.id);
      return svc(() => forProfile(p).deletePlaylist(req.params.id).then(() => ({ ok: true })));
    }),
  );

  // Save a public playlist to your own library (and take it out again). The playlist itself stays where it is.
  app.post('/api/p/:pid/playlists/:id/follow', requireUser, json((req) => {
    prof(req);
    if (!req.user?.id) throw httpError(403, 'Log in to save playlists to your library');
    const pl = playlistRow(req);
    if (pl.visibility !== 'public') throw httpError(403, 'Only public playlists can be saved');
    if (!isOwner(req.user, pl)) db.prepare('INSERT OR IGNORE INTO playlist_follows (user_id, playlist_id, created_at) VALUES (?, ?, ?)').run(req.user.id, pl.id, now());
    return { ok: true };
  }));
  app.delete('/api/p/:pid/playlists/:id/follow', requireUser, json((req) => {
    prof(req);
    db.prepare('DELETE FROM playlist_follows WHERE user_id = ? AND playlist_id = ?').run(req.user?.id ?? '', req.params.id.slice(3));
    return { ok: true };
  }));

  // ---- smart playlists (Navidrome .nsp files) ----
  app.get('/api/smart/fields', requireUser, json(() => SMART_FIELDS));
  app.post(
    '/api/p/:pid/smart/preview',
    requireUser,
    json((req) => {
      const p = prof(req);
      if (!p.local_path) return { approximate: true, tracks: [], total: 0, note: 'Link a folder to preview here. The playlist still works on the server.' };
      const { test, approximate } = compileNsp(req.body.rules || {});
      let list = lib.all(p.id).filter(test);
      const rules = req.body.rules || {};
      if (rules.sort) {
        const k = NSP_TO_LOCAL[rules.sort.replace(/^[-+]/, '')] || rules.sort;
        const desc = rules.order === 'desc' || rules.sort.startsWith('-');
        list = list.sort((a, b) => (String(a[k] ?? '').localeCompare(String(b[k] ?? ''), undefined, { numeric: true }) * (desc ? -1 : 1)));
      }
      if (rules.limit) list = list.slice(0, Number(rules.limit));
      return { approximate, total: list.length, tracks: list.slice(0, 300).map(localSong) };
    }),
  );
  app.post(
    '/api/p/:pid/smart',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const name = str(req.body.name, 200).trim();
      if (!name) throw httpError(400, 'Give the playlist a name');
      // A smart playlist made inside Navidrome itself (no file): edit it there.
      if (req.body.nativeId && p.kind === 'navidrome') {
        const c = forProfile(p).c;
        const cur = await c.native(`playlist/${encodeURIComponent(req.body.nativeId)}`);
        const { sort, order, limit, all, any } = req.body.rules || {};
        await c.native(`playlist/${encodeURIComponent(req.body.nativeId)}`, { method: 'PUT', body: { ...cur, name, comment: str(req.body.comment, 1000) || '', rules: { ...(all ? { all } : {}), ...(any ? { any } : {}), sort, order, limit } } });
        audit(req.user.id, 'smart.save', { name, native: req.body.nativeId });
        return { ok: true, nativeId: req.body.nativeId };
      }
      if (!p.local_path) throw httpError(400, 'Smart playlists are files in your music folder. Link the folder first.');
      const rules = { name, comment: str(req.body.comment, 1000) || undefined, ...(req.body.rules || {}) };
      const folder = req.body.path ? path.dirname(lib.absPath(p, req.body.path)) : lib.absPath(p, settings.get('library').playlistsFolder || 'Playlists');
      fs.mkdirSync(folder, { recursive: true });
      const file = req.body.path ? lib.absPath(p, req.body.path) : path.join(folder, `${name.replace(/[/\\?%*:|"<>]/g, '-')}.nsp`);
      fs.writeFileSync(file, `${JSON.stringify(rules, null, 2)}\n`);
      audit(req.user.id, 'smart.save', { name, file: path.relative(p.local_path, file) });
      if (hasService(p)) forProfile(p).scan(false).catch(() => {});
      return { ok: true, path: path.relative(p.local_path, file) };
    }),
  );
  app.get(
    '/api/p/:pid/smart',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const out = [];
      if (!p.local_path) return nativeSmart(p, out);
      const walk = (d, depth) => {
        if (depth > 4) return;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name.startsWith('.')) continue;
          const f = path.join(d, e.name);
          if (e.isDirectory()) walk(f, depth + 1);
          else if (e.name.endsWith('.nsp')) {
            try {
              out.push({ path: path.relative(p.local_path, f), rules: JSON.parse(fs.readFileSync(f, 'utf8')) });
            } catch (err) {
              out.push({ path: path.relative(p.local_path, f), error: err.message });
            }
          }
        }
      };
      walk(p.local_path, 0);
      return nativeSmart(p, out);
    }),
  );
  app.delete(
    '/api/p/:pid/smart',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      if (req.query.nativeId && p.kind === 'navidrome') {
        await forProfile(p).c.native(`playlist/${encodeURIComponent(String(req.query.nativeId))}`, { method: 'DELETE' });
        return { ok: true };
      }
      const f = lib.absPath(p, str(req.query.path, 1000));
      if (!f.endsWith('.nsp')) throw httpError(400, 'Not a smart playlist');
      fs.rmSync(f, { force: true });
      if (hasService(p)) forProfile(p).scan(false).catch(() => {});
      return { ok: true };
    }),
  );

  // ---- streaming ----
  app.get('/api/p/:pid/stream/:key', requireUser, async (req, res, next) => {
    // Library reads step back while this plays.
    const done = streamStarted();
    res.on('close', done);
    try {
      const p = prof(req);
      await stream(p, req.params.key, req, res);
    } catch (e) {
      next(e);
    }
  });

  app.post(
    '/api/p/:pid/scrobble',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const { key, submission = true, time } = req.body;
      const t = key?.startsWith('l:') ? lib.byId(p.id, key.slice(2)) : null;
      const remote = key?.startsWith('l:') ? t?.remoteId : key;
      let sent = false;
      if (remote && hasService(p) && settings.get('player').scrobble) {
        try {
          await forProfile(p).scrobble(remote, { submission, time: time || Date.now() });
          sent = true;
        } catch (e) {
          log.debug(`scrobble to ${p.name} failed: ${e.message}`);
        }
      }
      if (!submission) {
        const song = req.body.song || {};
        markPlaying({ user: req.user.displayName || req.user.username || 'Guest', player: str(req.body.player, 80) || 'Master Music Manager', title: t?.title || str(song.title, 300), artist: t?.artist || str(song.artist, 300), album: t?.album || str(song.album, 300), duration: t?.duration || Number(song.duration) || null, cover: t?.cover ? `${p.id}|l:${t.id}` : null });
      }
      if (submission && t) setAnn(p, req, t, { play_count: (ann(p, req, t).play_count || 0) + 1, last_played: Date.now() });
      if (submission) {
        const song = req.body.song || {};
        db.prepare('INSERT OR IGNORE INTO scrobbles (profile_id, username, user_id, ts, title, artist, album, album_artist, duration, remote_id, player, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          p.id,
          p.username || req.user.username,
          req.user.id || null,
          Math.floor((time || Date.now()) / 1000),
          song.title || t?.title,
          song.artist || t?.artist,
          song.album || t?.album,
          song.albumArtist || t?.albumartist,
          song.duration || t?.duration,
          remote || null,
          'Master Music Manager',
          sent ? 'mmm-player' : 'mmm-player-local',
        );
      }
      return { ok: true, sent };
    }),
  );

  // ---- covers (cached a day on disk) ----
  app.get('/api/p/:pid/cover/:id', requireUser, async (req, res, next) => {
    try {
      const p = prof(req);
      await cover(p, req.params.id, Number(req.query.size) || 0, res);
    } catch (e) {
      next(e);
    }
  });

  // ---- playlist / artist / radio pictures: any image, GIFs and animated WebP stay animated ----
  const customFile = customFileFor;
  app.put(
    '/api/p/:pid/image/:kind/:id',
    requireUser,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '30mb' }),
    json(async (req) => {
      const p = prof(req);
      const kind = req.params.kind;
      if (!['playlist', 'artist', 'radio'].includes(kind)) throw httpError(400, 'Unknown picture kind');
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw httpError(400, 'Send an image');
      const r = await storePicture(p, kind, req.params.id, req.body, req.get('content-type') || '');
      const { synced, note, animated } = r;
      audit(req.user.id, 'image.set', { kind, id: req.params.id, synced });
      return { ok: true, synced, note, animated };
    }),
  );
  app.delete(
    '/api/p/:pid/image/:kind/:id',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const f = customFile(p, req.params.kind, req.params.id);
      for (const e of ['gif', 'webp', 'png', 'jpg']) fs.rmSync(`${f.base}.${e}`, { force: true });
      if (p.kind === 'navidrome' && !/^(lp:|lr:|lr-)/.test(String(req.params.id))) await forProfile(p).c.nativeImage(`${req.params.kind}/${req.params.id}`, null, null, { remove: true }).catch(() => null);
      return { ok: true };
    }),
  );
  app.get('/api/p/:pid/image/:kind/:id', requireUser, async (req, res, next) => {
    try {
      const p = prof(req);
      const own = customFile(p, req.params.kind, req.params.id).find();
      if (own) return res.set('Cache-Control', 'private, max-age=300').sendFile(own);
      // The service's own picture, at full size so animations survive.
      const coverId = req.query.cover || (req.params.kind === 'playlist' ? `pl-${req.params.id}` : req.params.kind === 'artist' ? `ar-${req.params.id}` : null);
      if (!coverId || !hasService(p)) return res.status(404).end();
      await cover(p, String(coverId), 0, res);
    } catch (e) {
      next(e);
    }
  });

  app.get(
    '/api/p/:pid/features',
    requireUser,
    json(async (req) => {
      const p = prof(req);
      const st = await status(p);
      return { ...features(p, st), status: st, local: Boolean(p.local_path) };
    }),
  );
}


/** Every station of a library (the server's, then those kept here) and whether it has a picture. */
async function loadStations(p, user, { everyone = false } = {}) {
  const hasOwn = (id) => Boolean(customFileFor(p, 'radio', id).find());
  // Public stations are everybody's; a private one is its owner's (an admin can look at everybody's on purpose).
  const local = db.prepare('SELECT r.*, u.display_name AS owner_name, u.username AS owner_username FROM local_radios r LEFT JOIN users u ON u.id = r.owner_id WHERE r.profile_id = ? OR r.profile_id IS NULL ORDER BY r.name').all(p.id)
    .filter((r) => canSee(user, r) && (everyone || r.visibility !== 'private' || isOwner(user, r) || (isAdmin(user) && !r.owner_id)))
    .map((r) => ({ id: `lr-${r.id}`, name: r.name, streamUrl: r.stream_url, homepageUrl: r.homepage_url, local: true, visibility: r.visibility, section: isOwner(user, r) || (!r.owner_id && isAdmin(user)) ? 'mine' : r.visibility === 'public' ? 'public' : 'other', owner: isOwner(user, r) ? null : r.owner_name || r.owner_username || null, editable: canEdit(user, r) }));
  let remote = [];
  let error = null;
  if (hasService(p) && p.kind !== 'jellyfin') {
    try {
      remote = await forProfile(p).radios();
    } catch (e) {
      error = e.message;
    }
  }
  const all = [...remote, ...local];
  const info = infoFor(all.map((r) => r.streamUrl));
  return { stations: all.map((r) => ({ ...r, hasPicture: Boolean(r.coverArt) || hasOwn(r.id), info: info.get(r.streamUrl) || null })), error };
}

/** Where a picture of this kind is kept in the app's own folder. */
function customFileFor(p, kind, id) {
  const dir = path.join(PATHS.covers, 'custom', p.id);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `${kind}-${sha256(String(id)).slice(0, 24)}`);
  return { base, find: () => ['gif', 'webp', 'png', 'jpg'].map((e) => `${base}.${e}`).find((f) => fs.existsSync(f)) };
}
/** Keep a picture for a playlist, artist or station: here, and on Navidrome too when it is one of its own. */
async function storePicture(p, kind, id, buf, type) {
  const ext = /gif/.test(type) ? 'gif' : /webp/.test(type) ? 'webp' : /png/.test(type) ? 'png' : 'jpg';
  const f = customFileFor(p, kind, id);
  for (const e of ['gif', 'webp', 'png', 'jpg']) fs.rmSync(`${f.base}.${e}`, { force: true });
  fs.writeFileSync(`${f.base}.${ext}`, buf);
  const mine = /^(lp:|lr:|lr-)/.test(String(id)); // kept in this app only
  let synced = false;
  let note = null;
  if (p.kind === 'navidrome' && !mine) {
    try {
      await forProfile(p).c.nativeImage(`${kind}/${id}`, buf, type);
      synced = true;
    } catch (e) {
      note = e.message;
    }
  } else if (hasService(p) && !mine) note = `${p.kindLabel || p.kind} can't store this picture; it shows in Master Music Manager only.`;
  return { synced, note, animated: ext === 'gif' || ext === 'webp' };
}

// Favorites, ratings and play counts for folder libraries (kept per person).
/** This person's ratings of local albums ('la:') or artists ('lr:'): Map(id → stars). */
function ratingsOf(p, req, prefix) {
  return new Map(db.prepare('SELECT track_path, rating FROM local_annotations WHERE profile_id = ? AND user_key = ? AND rating > 0 AND track_path LIKE ?').all(p.id, userKey(req), `${prefix}%`).map((r) => [r.track_path, r.rating]));
}
const userKey = (req) => (req.user && !req.user.anonymous ? req.user.id : '');
function ann(p, req, track) {
  return db.prepare('SELECT * FROM local_annotations WHERE profile_id = ? AND user_key = ? AND track_path = ?').get(p.id, userKey(req), track.path) || {};
}
function setAnn(p, req, track, patch) {
  const cur = ann(p, req, track);
  const next = { starred: cur.starred ?? null, rating: cur.rating ?? null, play_count: cur.play_count ?? 0, last_played: cur.last_played ?? null, ...patch };
  db.prepare('INSERT INTO local_annotations (profile_id, user_key, track_path, starred, rating, play_count, last_played) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(profile_id, user_key, track_path) DO UPDATE SET starred = excluded.starred, rating = excluded.rating, play_count = excluded.play_count, last_played = excluded.last_played').run(
    p.id, userKey(req), track.path, next.starred, next.rating, next.play_count, next.last_played,
  );
}
const isLocalId = (id) => String(id).startsWith('l:') || /^\d+$/.test(String(id));

/** The local playlists this person may see. `section`: mine · saved (public ones from others they added) · public (others', to discover) · other (an admin looking at everybody's). */
function localPlaylists(p, user, { all = false } = {}) {
  return db
    .prepare('SELECT pl.*, u.display_name AS owner_name, u.username AS owner_username, (f.user_id IS NOT NULL) AS saved FROM local_playlists pl LEFT JOIN users u ON u.id = pl.owner_id LEFT JOIN playlist_follows f ON f.playlist_id = pl.id AND f.user_id = ? WHERE pl.profile_id = ? ORDER BY pl.name')
    .all(user?.id ?? '', p.id)
    .filter((x) => canSee(user, x) && (all || x.visibility === 'public' || isOwner(user, x) || (isAdmin(user) && !x.owner_id)))
    .map((x) => {
      const ids = JSON.parse(x.track_ids);
      const first = ids.map((id) => lib.byId(p.id, id)).find((t) => t?.cover);
      const mine = isOwner(user, x) || (!x.owner_id && isAdmin(user));
      const section = mine ? 'mine' : x.saved && x.visibility === 'public' ? 'saved' : x.visibility === 'public' ? 'public' : 'other';
      return { id: `lp:${x.id}`, name: x.name, comment: x.comment, songCount: ids.length, coverArt: first ? `l:${first.id}` : null, local: true, changed: x.updated_at, visibility: x.visibility, section, owner: mine ? null : x.owner_name || x.owner_username || null, editable: canEdit(user, x) };
    });
}

/** Add our local id to every service song we also have on disk. */
function withLocal(p, obj) {
  if (!obj?.songs || !p.local_path) return obj;
  const byRemote = new Map(lib.all(p.id).filter((t) => t.remoteId).map((t) => [t.remoteId, t.id]));
  return { ...obj, songs: obj.songs.map((s) => ({ ...s, localId: byRemote.get(s.id) || null })) };
}

function toRemote(p, ids) {
  return (ids || [])
    .map((id) => {
      const s = String(id);
      if (s.startsWith('l:')) return lib.byId(p.id, s.slice(2))?.remoteId;
      return s;
    })
    .filter(Boolean);
}

/** Songs of ours the music server cannot put in a playlist (MIDI files, files it has not read yet): they are kept next to the playlist here. */
const localOnly = (p, id) => {
  const s = String(id);
  const t = s.startsWith('l:') ? lib.byId(p.id, s.slice(2)) : null;
  return t && !t.remoteId ? t : null;
};
const extraRows = (p, plId) => db.prepare('SELECT * FROM playlist_extras WHERE profile_id = ? AND playlist_id = ? ORDER BY pos, added_at').all(p.id, plId);
/** The playlist as the person sees it: the server's songs with our extras put back where they were placed. */
function withExtras(p, pl) {
  const rows = extraRows(p, pl.id);
  if (!rows.length || !pl.songs) return pl;
  const byPath = new Map(lib.all(p.id).map((t) => [t.path, t]));
  const songs = pl.songs.slice();
  for (const r of rows) {
    const t = byPath.get(r.track_path);
    if (t) songs.splice(Math.min(r.pos, songs.length), 0, localSong(t));
  }
  return { ...pl, songs, songCount: songs.length, duration: songs.reduce((a, x) => a + (x.duration || 0), 0) };
}
function addExtras(p, plId, tracks, startAt) {
  const ins = db.prepare('INSERT OR IGNORE INTO playlist_extras (profile_id, playlist_id, track_path, pos, added_at) VALUES (?, ?, ?, ?, ?)');
  tracks.forEach((t, i) => ins.run(p.id, plId, t.path, startAt + i, now()));
}

async function pipeResponse(r, req, res) {
  res.status(r.status);
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) {
    const v = r.headers.get(h);
    if (v) res.set(h, v);
  }
  res.set('Cache-Control', 'private, max-age=3600');
  if (!r.body) return res.end();
  const body = Readable.fromWeb(r.body);
  req.on('close', () => body.destroy());
  body.pipe(res);
}

async function stream(p, key, req, res) {
  const range = req.get('range');
  let local = null;
  let remote = null;
  if (key.startsWith('l:')) {
    local = lib.byId(p.id, key.slice(2));
    remote = local?.remoteId;
  } else {
    remote = key;
    if (p.local_path) local = lib.all(p.id).find((t) => t.remoteId === key);
  }
  const prefer = req.query.source || 'auto';
  const params = req.query.format ? { format: String(req.query.format), maxBitRate: req.query.maxBitRate } : {};
  if (prefer !== 'local' && remote && hasService(p) && (await serviceUp(p))) {
    try {
      const r = await forProfile(p).stream(remote, range, params);
      if (r.ok || r.status === 206) return pipeResponse(r, req, res);
    } catch (e) {
      log.debug(`service stream failed, trying local: ${e.message}`);
    }
  }
  if (local) {
    const abs = lib.absPath(p, local.path);
    // A rendered MIDI changes when the file is edited, under the same address: always ask whether it is still current (the file's date answers cheaply).
    if (fs.existsSync(abs)) return res.sendFile(await midi.playable(abs, req.query.sf), { acceptRanges: true, headers: { 'Cache-Control': midi.isMidi(abs) ? 'private, no-cache' : 'private, max-age=3600', 'X-MMM-Source': 'local' } });
  }
  // Another linked instance that has exactly this audio.
  try {
    const fed = await import('../federation.js');
    const hash = local ? db.prepare('SELECT audio_hash FROM tracks WHERE id = ?').get(local.id)?.audio_hash : null;
    if (hash && (await fed.streamFromPeers(hash, req, res))) return;
  } catch (e) {
    log.debug(`peer stream failed: ${e.message}`);
  }
  throw httpError(hasService(p) ? 503 : 404, hasService(p) ? `${p.name} can't be reached and no copy of this song is available elsewhere` : 'This song is not available anywhere right now');
}

async function cover(p, id, size, res) {
  const dir = path.join(PATHS.covers, p.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sha256(`${id}:${size}`).slice(0, 32)}`);
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < 86400e3) {
      const meta = fs.existsSync(`${file}.type`) ? fs.readFileSync(`${file}.type`, 'utf8') : 'image/jpeg';
      return res.set('Cache-Control', 'private, max-age=86400').type(meta).sendFile(file);
    }
  } catch {}
  if (id.startsWith('l:')) {
    const t = lib.byId(p.id, id.slice(2));
    if (!t) return res.status(404).end();
    const c = await tags.readCover(lib.absPath(p, t.path)).catch(() => null);
    if (!c) return res.status(404).end();
    return res.set('Cache-Control', 'private, max-age=3600').type(c.format).send(c.data);
  }
  if (!hasService(p)) return res.status(404).end();
  try {
    const r = await forProfile(p).cover(id, size || undefined);
    if (!r.ok) return res.status(r.status === 404 ? 404 : 502).end();
    const buf = Buffer.from(await r.arrayBuffer());
    const type = r.headers.get('content-type') || 'image/jpeg';
    fs.writeFileSync(file, buf);
    fs.writeFileSync(`${file}.type`, type);
    res.set('Cache-Control', 'private, max-age=86400').type(type).send(buf);
  } catch {
    // Offline: an older cached copy is better than nothing.
    if (fs.existsSync(file)) return res.type(fs.existsSync(`${file}.type`) ? fs.readFileSync(`${file}.type`, 'utf8') : 'image/jpeg').sendFile(file);
    res.status(503).end();
  }
}

function parseLrc(text) {
  const lines = [];
  let offset = 0;
  for (const raw of text.split(/\r?\n/)) {
    const off = raw.match(/^\[offset:([+-]?\d+)\]/i);
    if (off) offset = Number(off[1]);
    const times = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const value = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of times) lines.push({ start: Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000), value });
  }
  lines.sort((a, b) => a.start - b.start);
  return { lang: 'xxx', synced: lines.length > 0, offset, lines, source: 'lrc' };
}

/** Smart playlists that live in Navidrome (made in its own app) and have no .nsp file here. */
async function nativeSmart(p, files) {
  if (p.kind !== 'navidrome' || !hasService(p)) return files;
  try {
    const known = new Set(files.map((f) => path.basename(f.path)));
    const list = (await forProfile(p).c.native('playlist', { query: { _start: 0, _end: 1000 } })) || [];
    for (const x of list) {
      if (!x.rules || (x.path && known.has(path.basename(x.path)))) continue;
      files.push({ path: null, nativeId: x.id, native: true, rules: { name: x.name, comment: x.comment, ...x.rules } });
    }
  } catch {}
  return files;
}

// ---- Navidrome smart playlist rules ----
export const SMART_FIELDS = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'album', label: 'Album', type: 'text' },
  { key: 'artist', label: 'Artist', type: 'text' },
  { key: 'albumartist', label: 'Album artist', type: 'text' },
  { key: 'genre', label: 'Genre', type: 'text' },
  { key: 'year', label: 'Year', type: 'number' },
  { key: 'tracknumber', label: 'Track number', type: 'number' },
  { key: 'discnumber', label: 'Disc number', type: 'number' },
  { key: 'duration', label: 'Length (seconds)', type: 'number' },
  { key: 'bitrate', label: 'Bitrate', type: 'number' },
  { key: 'bitdepth', label: 'Bit depth', type: 'number' },
  { key: 'bpm', label: 'BPM', type: 'number' },
  { key: 'channels', label: 'Channels', type: 'number' },
  { key: 'size', label: 'File size', type: 'number' },
  { key: 'filetype', label: 'File type', type: 'text' },
  { key: 'filepath', label: 'File path', type: 'text' },
  { key: 'comment', label: 'Comment', type: 'text' },
  { key: 'lyrics', label: 'Lyrics', type: 'text' },
  { key: 'mood', label: 'Mood', type: 'text' },
  { key: 'compilation', label: 'Compilation', type: 'bool' },
  { key: 'hascoverart', label: 'Has cover', type: 'bool' },
  { key: 'dateadded', label: 'Date added', type: 'date' },
  { key: 'datemodified', label: 'Date modified', type: 'date' },
  { key: 'loved', label: 'Loved (starred)', type: 'bool', service: true },
  { key: 'dateloved', label: 'Date loved', type: 'date', service: true },
  { key: 'playcount', label: 'Play count', type: 'number', service: true },
  { key: 'lastplayed', label: 'Last played', type: 'date', service: true },
  { key: 'rating', label: 'Rating', type: 'number', service: true },
  { key: 'albumrating', label: 'Album rating', type: 'number', service: true },
  { key: 'albumloved', label: 'Album loved', type: 'bool', service: true },
  { key: 'artistloved', label: 'Artist loved', type: 'bool', service: true },
  { key: 'catalognumber', label: 'Catalog number', type: 'text' },
  { key: 'releasetype', label: 'Release type', type: 'text' },
  { key: 'recordlabel', label: 'Record label', type: 'text' },
  { key: 'sorttitle', label: 'Sort title', type: 'text' },
  { key: 'discsubtitle', label: 'Disc subtitle', type: 'text' },
  { key: 'library_id', label: 'Library ID', type: 'number' },
];
export const SMART_OPERATORS = {
  text: ['is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith'],
  number: ['is', 'isNot', 'gt', 'lt', 'inTheRange'],
  date: ['before', 'after', 'inTheLast', 'notInTheLast', 'inTheRange'],
  bool: ['is', 'isNot'],
};
const NSP_TO_LOCAL = { tracknumber: 'track', discnumber: 'disc', filetype: 'ext', filepath: 'path', hascoverart: 'cover', dateadded: 'added', datemodified: 'modified', bitdepth: 'bits', recordlabel: 'label', sorttitle: 'titlesort' };

function compileNsp(rules) {
  let approximate = false;
  const node = (n) => {
    if (n.all) {
      const parts = n.all.map(node);
      return (t) => parts.every((p) => p(t));
    }
    if (n.any) {
      const parts = n.any.map(node);
      return (t) => parts.some((p) => p(t));
    }
    const [op, cond] = Object.entries(n)[0] || [];
    if (!op) return () => true;
    const [field, value] = Object.entries(cond || {})[0] || [];
    const def = SMART_FIELDS.find((f) => f.key === field);
    if (!def || def.service || op === 'inPlaylist' || op === 'notInPlaylist') {
      approximate = true;
      return () => true;
    }
    const k = NSP_TO_LOCAL[field] || field;
    const get = (t) => {
      const v = t[k];
      return Array.isArray(v) ? v.join(' ') : v;
    };
    const low = (v) => String(v ?? '').toLowerCase();
    const day = 86400e3;
    switch (op) {
      case 'is':
        return (t) => (def.type === 'bool' ? Boolean(get(t)) === Boolean(value) : low(get(t)) === low(value));
      case 'isNot':
        return (t) => (def.type === 'bool' ? Boolean(get(t)) !== Boolean(value) : low(get(t)) !== low(value));
      case 'contains':
        return (t) => low(get(t)).includes(low(value));
      case 'notContains':
        return (t) => !low(get(t)).includes(low(value));
      case 'startsWith':
        return (t) => low(get(t)).startsWith(low(value));
      case 'endsWith':
        return (t) => low(get(t)).endsWith(low(value));
      case 'gt':
        return (t) => Number(get(t)) > Number(value);
      case 'lt':
        return (t) => Number(get(t)) < Number(value);
      case 'inTheRange':
        return (t) => {
          const v = def.type === 'date' ? Number(get(t)) : Number(get(t));
          const [a, b] = def.type === 'date' ? value.map((x) => Date.parse(x)) : value.map(Number);
          return v >= a && v <= b;
        };
      case 'before':
        return (t) => Number(get(t)) < Date.parse(value);
      case 'after':
        return (t) => Number(get(t)) > Date.parse(value);
      case 'inTheLast':
        return (t) => Number(get(t)) > Date.now() - Number(value) * day;
      case 'notInTheLast':
        return (t) => !(Number(get(t)) > Date.now() - Number(value) * day);
      default:
        approximate = true;
        return () => true;
    }
  };
  const test = node({ all: rules.all, any: rules.any, ...(rules.all || rules.any ? {} : { all: [] }) });
  return { test, approximate };
}
export { compile };
