// Browsing the community radio directory (radio-browser.info): by country, genre and name, and by distance from you.
import { requireUser } from './auth.js';
import { httpError, json, str } from './lib/http.js';
import { safeFetch } from './lib/net.js';
import * as settings from './settings.js';

const API = 'https://all.api.radio-browser.info/json';

/** Great-circle distance in km. */
export function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Nearest or farthest first. Stations without a position are left out (they have no distance). */
export function byDistance(stations, lat, lon, farthest = false) {
  return stations
    .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon))
    .map((s) => ({ ...s, km: Math.round(km(lat, lon, s.lat, s.lon)) }))
    .sort((a, b) => (farthest ? b.km - a.km : a.km - b.km));
}

const ask = async (url) => {
  if (!settings.online() || settings.get('lookup').radioBrowser === false) throw httpError(403, 'Browsing stations is switched off (Settings → Lookups, or Privacy mode)');
  const r = await safeFetch(url, { maxBytes: 8 * 1024 * 1024, timeout: 15000, headers: { 'User-Agent': 'MasterMusicManager' } });
  return JSON.parse(r.body.toString('utf8'));
};
const memo = new Map();
const cached = async (key, fn) => {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < 3600e3) return hit.v;
  const v = await fn();
  memo.set(key, { at: Date.now(), v });
  return v;
};
const num = (v) => (v === '' || v == null ? NaN : Number(v));
const shape = (x) => ({
  name: String(x.name || '').trim(),
  streamUrl: x.url_resolved || x.url,
  homepageUrl: /^https?:\/\//.test(x.homepage || '') ? x.homepage : '',
  cover: /^https?:\/\//.test(x.favicon || '') ? x.favicon : '',
  country: x.country || '',
  tags: String(x.tags || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 4),
  codec: x.codec || '',
  bitrate: x.bitrate || 0,
  votes: x.votes || 0,
  lat: num(x.geo_lat),
  lon: num(x.geo_long),
});

export function register(app) {
  app.get('/api/radios/facets', requireUser, json(async () => cached('facets', async () => {
    const [countries, tags] = await Promise.all([ask(`${API}/countries?hidebroken=true&order=stationcount&reverse=true`), ask(`${API}/tags?hidebroken=true&order=stationcount&reverse=true&limit=80`)]);
    return { countries: countries.filter((c) => c.name && c.stationcount > 2).map((c) => ({ name: c.name, code: c.iso_3166_1, count: c.stationcount })), tags: tags.map((t) => ({ name: t.name, count: t.stationcount })) };
  })));

  // sort: popular (default) | nearest | farthest (these need lat and lon, and only list stations that know where they are)
  app.get(
    '/api/radios/browse',
    requireUser,
    json(async (req) => {
      const sort = str(req.query.sort, 12) || 'popular';
      const lat = num(req.query.lat);
      const lon = num(req.query.lon);
      const geo = sort === 'nearest' || sort === 'farthest';
      if (geo && !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw httpError(400, 'Allow your location (or pick a place) to sort by distance');
      const q = new URLSearchParams({ hidebroken: 'true', order: 'votes', reverse: 'true', limit: geo ? '1000' : '60', offset: String(Math.max(0, Number(req.query.offset) || 0)) });
      if (str(req.query.q, 100)) q.set('name', str(req.query.q, 100));
      if (str(req.query.country, 80)) {
        q.set('country', str(req.query.country, 80));
        q.set('countryExact', 'true');
      }
      if (str(req.query.tag, 60)) {
        q.set('tag', str(req.query.tag, 60));
        q.set('tagExact', 'true');
      }
      if (geo) q.set('has_geo_info', 'true');
      const list = (await ask(`${API}/stations/search?${q}`)).filter((x) => /^https?:\/\//.test(x.url_resolved || x.url || '')).map(shape);
      return { stations: (geo ? byDistance(list, lat, lon, sort === 'farthest') : list).slice(0, 100), sort };
    }),
  );
}
