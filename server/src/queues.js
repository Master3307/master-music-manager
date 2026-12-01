// The play queue, kept on the server for the person who made it (Settings are not involved).
// A link can carry its id (…#queue=Kd3x9QpV2m) so another tab or device of the SAME person picks the queue up.
// The id is random and unguessable, and on top of that every read and write checks that it belongs to the
// logged-in user: somebody else's link opens nothing. Only a handful of plain fields are kept per song,
// whatever the browser sends.
import crypto from 'node:crypto';
import { db, now } from './db.js';
import { httpError, json } from './lib/http.js';
import { requireUser } from './auth.js';
import { getProfile, canUse } from './services/index.js';

const MAX_ITEMS = 500; // a queue is a listening session, not the library
const MAX_PER_USER = 20;
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined);
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Only what a queue entry needs, cut to size. Anything else the browser sent is dropped. */
export function sanitizeItem(s) {
  if (!s || typeof s !== 'object') return null;
  const id = text(String(s.id ?? ''), 200);
  if (!id) return null;
  const radio = typeof s.radio === 'string' && /^https?:\/\//i.test(s.radio) ? s.radio.slice(0, 1000) : null;
  return clean({ id, pid: text(s.pid, 64), localId: num(s.localId), title: text(s.title, 300) || 'Untitled', artist: text(s.artist, 300), album: text(s.album, 300), albumId: text(String(s.albumId ?? ''), 200) || undefined, artistId: text(String(s.artistId ?? ''), 200) || undefined, duration: num(s.duration), coverArt: text(s.coverArt, 200), radio: radio || undefined });
}
export const sanitize = (items, index) => {
  const list = (Array.isArray(items) ? items : []).map(sanitizeItem).filter(Boolean);
  const i = Math.max(0, Math.min(Math.floor(Number(index)) || 0, list.length - 1));
  // Too long: keep a window around the song being played.
  if (list.length <= MAX_ITEMS) return { items: list, index: i };
  const from = Math.max(0, Math.min(i - 50, list.length - MAX_ITEMS));
  return { items: list.slice(from, from + MAX_ITEMS), index: i - from };
};

const realUser = (req) => {
  if (!req.user?.id || req.user.anonymous || req.apiKey) throw httpError(401, 'Log in to keep a queue on the server');
  return req.user;
};
const mine = (req) => {
  const u = realUser(req);
  const row = db.prepare('SELECT * FROM play_queues WHERE id = ? AND user_id = ?').get(String(req.params.id).slice(0, 40), u.id);
  if (!row) throw httpError(404, 'No such queue'); // the same answer whether it doesn't exist or belongs to someone else
  return row;
};

export function register(app) {
  app.post('/api/queue', requireUser, json((req) => {
    const u = realUser(req);
    const { items, index } = sanitize(req.body.items, req.body.index);
    const id = crypto.randomBytes(9).toString('base64url'); // 72 random bits
    db.prepare('INSERT INTO play_queues (id, user_id, items, idx, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, u.id, JSON.stringify(items), index, now());
    // Few per person: the oldest go.
    for (const r of db.prepare('SELECT id FROM play_queues WHERE user_id = ? ORDER BY updated_at DESC LIMIT -1 OFFSET ?').all(u.id, MAX_PER_USER)) db.prepare('DELETE FROM play_queues WHERE id = ?').run(r.id);
    return { id };
  }));
  app.put('/api/queue/:id', requireUser, json((req) => {
    const row = mine(req);
    const { items, index } = sanitize(req.body.items, req.body.index);
    db.prepare('UPDATE play_queues SET items = ?, idx = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(items), index, now(), row.id);
    return { ok: true };
  }));
  app.get('/api/queue/:id', requireUser, json((req) => {
    const row = mine(req);
    // Songs of libraries this person may not use any more are left out.
    const items = JSON.parse(row.items).filter((s) => !s.pid || canUse(req.user, getProfile(s.pid)));
    return { id: row.id, items, index: Math.min(row.idx, Math.max(0, items.length - 1)), updatedAt: row.updated_at };
  }));
  app.delete('/api/queue/:id', requireUser, json((req) => {
    db.prepare('DELETE FROM play_queues WHERE id = ?').run(mine(req).id);
    return { ok: true };
  }));
}
