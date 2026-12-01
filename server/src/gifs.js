// Small pictures for the player bar (a dancing cat, a GIF you like). Each person has their own: only they can see,
// list or delete them. What is accepted is decided by the file's first bytes, never by its name or the type sent.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { PATHS } from './config.js';
import { httpError, json, str } from './lib/http.js';
import { requireUser } from './auth.js';
import { audit } from './db.js';

const DIR = path.join(PATHS.data, 'player-gifs');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PER_USER = 20;
const TYPES = { 'image/gif': 'gif', 'image/webp': 'webp', 'image/png': 'png' };

/** The picture type from the first bytes: gif, webp or png (animated ones included), else null. */
export function sniffPicture(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  return null;
}

const userDir = (u) => path.join(DIR, String(u.id).replace(/[^\w-]/g, '_'));
const real = (req) => {
  if (!req.user?.id || req.user.anonymous) throw httpError(401, 'Log in to keep your own pictures');
  return req.user;
};
const nameOf = (s) => str(s, 80).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'picture';
/** Files of one person: [{ id, name, type, size }]. The file is "<id>.<ext>", the name lives beside it. */
function list(u) {
  const d = userDir(u);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => /^[0-9a-f]{16}\.(gif|webp|png)$/.test(f)).map((f) => {
    const id = f.split('.')[0];
    let name = 'picture';
    try {
      name = fs.readFileSync(path.join(d, `${id}.name`), 'utf8');
    } catch {}
    return { id, name, type: f.split('.')[1], size: fs.statSync(path.join(d, f)).size, at: fs.statSync(path.join(d, f)).mtimeMs };
  }).sort((a, b) => b.at - a.at);
}

export function register(app) {
  app.get('/api/player-gifs', requireUser, json((req) => list(real(req)).map(({ at, ...x }) => x)));
  app.put('/api/player-gifs', requireUser, express.raw({ type: ['image/*', 'application/octet-stream'], limit: MAX_BYTES + 1024 }), json((req) => {
    const u = real(req);
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) throw httpError(400, 'No picture in that request');
    if (buf.length > MAX_BYTES) throw httpError(413, 'Pictures can be up to 2 MB');
    const type = sniffPicture(buf);
    if (!type) throw httpError(400, 'Only GIF, WebP and PNG pictures work here');
    if (list(u).length >= MAX_PER_USER) throw httpError(409, `You can keep ${MAX_PER_USER} pictures. Delete one first.`);
    const id = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(userDir(u), { recursive: true, mode: 0o750 });
    fs.writeFileSync(path.join(userDir(u), `${id}.${TYPES[type]}`), buf);
    fs.writeFileSync(path.join(userDir(u), `${id}.name`), nameOf(req.query.name));
    audit(u.id, 'player-gif.add', { id });
    return { id, name: nameOf(req.query.name), type: TYPES[type], size: buf.length };
  }));
  app.get('/api/player-gifs/:id', requireUser, (req, res, next) => {
    try {
      const u = real(req);
      const f = list(u).find((x) => x.id === req.params.id);
      if (!f) throw httpError(404, 'No such picture');
      res.set({ 'Cache-Control': 'private, max-age=86400', 'Content-Type': `image/${f.type}`, 'Content-Disposition': 'inline' }).sendFile(path.join(userDir(u), `${f.id}.${f.type}`));
    } catch (e) {
      next(e);
    }
  });
  app.delete('/api/player-gifs/:id', requireUser, json((req) => {
    const u = real(req);
    const f = list(u).find((x) => x.id === req.params.id);
    if (!f) throw httpError(404, 'No such picture');
    fs.rmSync(path.join(userDir(u), `${f.id}.${f.type}`), { force: true });
    fs.rmSync(path.join(userDir(u), `${f.id}.name`), { force: true });
    return { ok: true };
  }));
}
