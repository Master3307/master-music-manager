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
