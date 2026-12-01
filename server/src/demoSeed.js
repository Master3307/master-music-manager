// The mock history of the public demo account (called from demo.js after the library was scanned): favourites, playlists,
// listens, radio stations, a few items in the trash, shares that really open, and a custom theme to play with.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, now } from './db.js';
import * as settings from './settings.js';
import * as lib from './library/index.js';
import { DEMO_LIBRARY, DEMO_SEED } from './demoPrepare.js';
import { CATALOG, SEED_KEY } from './demo.js';
import { log } from './lib/log.js';

const DAY = 86400_000;
const THEME_CSS = `/* ==MMMTheme==
@name        Demo sunset
@author      Master Music Manager
@version     1.0.0
@description A warm example theme. Change the colours below and watch the app follow.
@base        midnight
==/MMMTheme== */
:root {
  --bg: #1a1020;
  --surface: #26172e;
  --surface-2: #311e3b;
  --line: #4a2f58;
  --text: #fff2e8;
  --text-2: #e6c9c0;
  --text-3: #b98f9a;
  --accent: #ff7a59;
  --accent-ink: #2b0f08;
}
.rail { background: linear-gradient(180deg, #2a1432, #1a1020); }
.btn.primary { box-shadow: 0 6px 20px #ff7a5955; }
`;

export async function seedMock({ profile, userId, username, port }) {
  const pid = profile.id;
  // 1. Things that went to the trash: files are copied in, read, and trashed the way the app does it.
  const tdir = DEMO_SEED && path.join(DEMO_SEED, 'trashed');
  if (tdir && fs.existsSync(tdir)) {
    const hold = path.join(DEMO_LIBRARY, '.to-trash');
    fs.cpSync(tdir, hold, { recursive: true });
    const jobs = await import('./jobs.js');
    await jobs.wait(lib.scan(profile, {}));
    for (const t of lib.all(pid).filter((x) => x.path.startsWith('.to-trash/'))) lib.trash(profile, t, userId);
    fs.rmSync(hold, { recursive: true, force: true });
  }
  // When things arrived: albums over the last weeks, the unsorted clips yesterday, a few hours apart inside an album.
  const addedAt = db.prepare('UPDATE tracks SET added_at = ? WHERE id = ?');
  for (const t of lib.all(pid)) {
    const days = CATALOG.addedDaysAgo[t.path.startsWith('Unsorted/') ? 'Unsorted' : t.album] ?? 30;
    addedAt.run(now() - days * DAY + (t.track || 0) * 3600_000, t.id);
  }
  lib.invalidate(pid);
  const tracks = lib.all(pid);
  const find = (src) => tracks.find((t) => t.path.endsWith(`${src}.mp3`));
  const ids = (names) => (names === 'all' ? tracks.filter((t) => !t.path.startsWith('Unsorted/')) : names.map(find).filter(Boolean)).map((t) => t.id);

  // 2. Favourites, ratings, play counts.
  const ann = db.prepare('INSERT OR REPLACE INTO local_annotations (profile_id, user_key, track_path, starred, rating, play_count, last_played) VALUES (?, ?, ?, ?, ?, ?, ?)');
  // 3. Listens over the last six weeks, more of some songs than others.
  const weights = new Map([['Carefree', 9], ['Sneaky Snitch', 8], ['Wallpaper', 6], ['Newer Wave', 5], ['Investigations', 4], ['Local Forecast - Elevator', 3], ['Fluffing a Duck', 3], ['Monkeys Spinning Monkeys', 2]]);
  const ins = db.prepare("INSERT OR IGNORE INTO scrobbles (profile_id, username, user_id, ts, title, artist, album, album_artist, duration, player, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Master Music Manager', 'mmm-player')");
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const counts = new Map();
  const last = new Map();
  for (const [name, w] of weights) {
    const t = find(name);
    if (!t) continue;
    for (let i = 0; i < w * 3; i++) {
      // Some songs were last played months ago: they are what "Not played in a while" offers.
      const ago = CATALOG.notPlayedLately.includes(name) ? (65 + Math.floor(rnd() * 60)) * DAY + Math.floor(rnd() * 3600_000) : Math.floor(rnd() * 42 * DAY) + Math.floor(rnd() * 3600_000);
      const ts = Math.floor((now() - ago) / 1000);
      ins.run(pid, username, userId, ts, t.title, t.artist, t.album, t.albumartist || t.artist, t.duration, ...[]);
      counts.set(t.path, (counts.get(t.path) || 0) + 1);
      last.set(t.path, Math.max(last.get(t.path) || 0, ts * 1000));
    }
  }
  const fav = new Set(CATALOG.favorites.map((n) => find(n)?.path));
  for (const t of tracks) if (counts.has(t.path) || fav.has(t.path)) ann.run(pid, userId, t.path, fav.has(t.path) ? 1 : 0, fav.has(t.path) ? 5 : null, counts.get(t.path) || 0, last.get(t.path) || null);

  // 4. Playlists.
  const mk = db.prepare('INSERT INTO local_playlists (id, profile_id, name, comment, track_ids, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const made = {};
  CATALOG.playlists.forEach((pl, i) => {
    const id = crypto.randomUUID();
    made[pl.name] = id;
    mk.run(id, pid, pl.name, pl.comment || null, JSON.stringify(ids(pl.songs)), userId, now() - (20 - i * 6) * DAY, now() - (3 + i) * DAY);
  });

  // 5. Radio stations, and what they played while somebody listened.
  const radio = db.prepare('INSERT INTO local_radios (id, profile_id, name, stream_url, homepage_url, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  CATALOG.radios.forEach((r, i) => radio.run(crypto.randomUUID(), pid, r.name, r.streamUrl, r.homepageUrl, now() - (30 - i) * DAY));
  const rl = db.prepare('INSERT INTO radio_log (station_url, station_name, at, raw, artist, title) VALUES (?, ?, ?, ?, ?, ?)');
  const played = [['Boards of Canada', 'Roygbiv'], ['Tycho', 'A Walk'], ['Bonobo', 'Kerala'], ['Khruangbin', 'Maria También'], ['Air', 'La Femme d\'Argent']];
  played.forEach(([artist, title], i) => rl.run(CATALOG.radios[i % 2].streamUrl, CATALOG.radios[i % 2].name, now() - (i * 3 + 1) * 3600_000, `${artist} - ${title}`, artist, title));

  // 6. Shares, made the way the app makes them, so the links really open.
  const post = async (url, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MMM': '1', 'x-demo-seed': SEED_KEY }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  for (const s of CATALOG.shares) {
    const ref = s.kind === 'album' ? { id: `la:${Buffer.from(`${CATALOG.artist}|${s.album}`).toString('base64url')}` } : s.kind === 'playlist' ? { id: `lp:${made[s.playlist]}` } : { ids: ids([s.song]) };
    await post('/api/shares', { profileId: pid, kind: s.kind, ref, name: s.name, description: s.description, visibility: 'public', allowDownload: false }).catch((e) => log.warn(`demo share: ${e.message}`));
  }
  db.prepare("UPDATE shares SET views = ABS(RANDOM()) % 40 + 3, last_visited = ?, created_at = ? - (ABS(RANDOM()) % 20 + 2) * 86400000 WHERE source = 'mmm'").run(now() - 2 * 3600_000, now());

  // 7. A theme to preview and play with (not switched on).
  const a = settings.get('appearance');
  settings.set('appearance', { customThemes: [{ id: CATALOG.theme.id, name: CATALOG.theme.name, base: 'midnight', css: THEME_CSS, source: 'demo' }, ...(a.customThemes || []).filter((t) => t.id !== CATALOG.theme.id)] });
}
