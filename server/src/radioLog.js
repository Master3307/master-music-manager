// What stations announce as "now playing", kept as a log: the raw text, and our guess of artist and title.
// Stations get these wrong now and then (ads, jingles, "Artist - Title" the other way round), so a guess is only a guess:
// anything taken from here is checked against the audio before it enters the library.
import { db } from './db.js';
import { cleanTitle } from './lib/names.js';

/** "Artist - Title" (the usual order). Without " - " there is only a title. */
export function parseAnnounced(raw) {
  const t = String(raw || '').replace(/\s+/g, ' ').trim();
  const i = t.search(/\s[-–—]\s/);
  if (i < 0) return { artist: null, title: cleanTitle(t) || t };
  return { artist: t.slice(0, i).trim(), title: cleanTitle(t.slice(i).replace(/^\s[-–—]\s/, '').trim()) };
}

const KEEP_ROWS = 50_000;
let writes = 0;
export function logTitle(stationUrl, stationName, raw, at = Date.now()) {
  const { artist, title } = parseAnnounced(raw);
  db.prepare('INSERT INTO radio_log (station_url, station_name, at, raw, artist, title) VALUES (?, ?, ?, ?, ?, ?)').run(stationUrl, stationName || null, at, raw, artist, title);
  if (++writes % 200 === 0) db.prepare('DELETE FROM radio_log WHERE id <= (SELECT MAX(id) FROM radio_log) - ?').run(KEEP_ROWS);
}

const FORMATS = [[/mpeg|mp3/i, 'MP3'], [/aac|mp4a/i, 'AAC'], [/flac/i, 'FLAC'], [/opus/i, 'Opus'], [/ogg|vorbis/i, 'Ogg']];
/** "MP3" from audio/mpeg and the like (what a station or the directory calls its format). */
export const formatName = (s) => FORMATS.find(([re]) => re.test(s || ''))?.[1] || null;

const STEPS = [32, 48, 56, 64, 96, 112, 128, 160, 192, 224, 256, 320];
/** A measured bit rate, snapped to the usual ones when it is close to one (streams carry a little overhead). */
export const snapKbps = (k) => STEPS.find((s) => Math.abs(k - s) / s < 0.08) || Math.round(k);

/** Remember what a station is, so the list can say so before it is played again. */
export function saveInfo(url, { format, kbps, genre }) {
  if (!format && !kbps && !genre) return;
  db.prepare('INSERT INTO radio_info (url, format, kbps, genre, seen_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET format = COALESCE(excluded.format, format), kbps = COALESCE(excluded.kbps, kbps), genre = COALESCE(excluded.genre, genre), seen_at = excluded.seen_at').run(url, format || null, kbps || null, genre || null, Date.now());
}
export const infoFor = (urls) => {
  const m = new Map();
  for (let i = 0; i < urls.length; i += 400) for (const r of db.prepare(`SELECT * FROM radio_info WHERE url IN (${urls.slice(i, i + 400).map(() => '?').join(',')})`).all(...urls.slice(i, i + 400))) m.set(r.url, { format: r.format, kbps: r.kbps, genre: r.genre });
  return m;
};
