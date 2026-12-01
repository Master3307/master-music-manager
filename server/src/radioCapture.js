// "Mirroring" a song from a radio station: the audio comes from the hour the server keeps of the station (see radio.js),
// the artist and title are what the station announced. Neither can be trusted, so the clip goes to the Inbox like any
// other new song, and is listened to by the recognizer on the way (does the audio agree with the announced name?).
import fs from 'node:fs';
import path from 'node:path';
import { requireUser } from './auth.js';
import { httpError, json, str } from './lib/http.js';
import { PATHS } from './config.js';
import { db } from './db.js';
import * as jobs from './jobs.js';
import { tapOf } from './radio.js';
import { parseAnnounced } from './radioLog.js';
import { ingest } from './inbox.js';
import { recognize, tagsFrom } from './recognize.js';
import { run } from './media/ffmpeg.js';
import { profileOf } from './library/routes.js';

const MAX_CLIP_MS = 20 * 60_000;
const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const same = (a, b) => key(a).length > 1 && key(b).length > 1 && (key(a).includes(key(b)) || key(b).includes(key(a)));

/** Does what the audio sounds like agree with what the station said? */
export function verdict(announced, best) {
  if (!best) return 'not-found';
  if (!announced?.title) return 'unknown';
  const titleOk = same(announced.title, best.title);
  const artistOk = !announced.artist || !best.artist || same(announced.artist, best.artist) || same(best.artist, announced.artist.split(/[,&;]| feat\.?| ft\.?/i)[0]);
  return titleOk && artistOk ? 'agrees' : 'differs';
}

const tapFor = (url) => {
  const t = tapOf(url);
  if (!t || !t.type) throw httpError(409, 'Start the station first: its last hour is kept while somebody listens.');
  if (!t.shiftable) throw httpError(415, 'This station’s format (Ogg) can’t be cut yet. MP3 and AAC stations can.');
  return t;
};
const range = (q, tap) => {
  const from = Math.max(Number(q.from) || 0, tap.oldest());
  const to = Math.min(Number(q.to) || Date.now(), Date.now());
  if (!(to - from > 1000)) throw httpError(400, 'That is under a second of audio.');
  if (to - from > MAX_CLIP_MS) throw httpError(400, 'A capture can be 20 minutes at most.');
  return { from, to };
};

export function register(app) {
  // The station's log, newest first: each song with when it began and (if the next one has started) when it ended.
  app.get(
    '/api/radios/log',
    requireUser,
    json((req) => {
      const url = str(req.query.url, 2000);
      const tap = tapOf(url);
      const rows = db.prepare('SELECT * FROM radio_log WHERE station_url = ? ORDER BY at DESC LIMIT ?').all(url, Math.min(200, Number(req.query.limit) || 60));
      const oldest = tap?.type ? tap.oldest() : null;
      let nextAt = null;
      const songs = rows.map((r) => {
        const out = { id: r.id, at: r.at, until: nextAt, raw: r.raw, artist: r.artist, title: r.title, inBuffer: oldest != null && r.at >= oldest, partly: oldest != null && r.at < oldest && (nextAt ?? Date.now()) > oldest };
        nextAt = r.at;
        return out;
      });
      return { now: Date.now(), oldest, shiftable: Boolean(tap?.shiftable), station: rows[0]?.station_name || tap?.meta.name || null, songs };
    }),
  );

  // Everything logged, across stations (the history page).
  app.get(
    '/api/radios/history',
    requireUser,
    json((req) => {
      const q = `%${str(req.query.q, 100).trim().toLowerCase()}%`;
      return { songs: db.prepare('SELECT id, station_url AS url, station_name AS station, at, raw, artist, title FROM radio_log WHERE lower(raw) LIKE ? OR lower(station_name) LIKE ? ORDER BY at DESC LIMIT 500').all(q, q) };
    }),
  );

  // The audio between two moments, to listen to before keeping it.
  app.get('/api/radios/clip', requireUser, (req, res, next) => {
    try {
      const tap = tapFor(str(req.query.url, 2000));
      const { from, to } = range(req.query, tap);
      const buf = tap.cut(from, to);
      res.set({ 'Content-Type': tap.type.startsWith('audio/') ? tap.type : 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Clip-From': String(from), 'X-Clip-To': String(to) }).send(buf);
    } catch (e) {
      next(e);
    }
  });

  // Keep a clip: it goes to the Inbox. `to` empty = when the song that is playing now ends.
  app.post(
    '/api/p/:pid/radios/capture',
    requireUser,
    json((req) => {
      const p = profileOf(req, { local: false });
      const url = str(req.body.url, 2000);
      const station = str(req.body.station, 200) || 'a radio station';
      const announced = req.body.raw ? parseAnnounced(str(req.body.raw, 300)) : { artist: str(req.body.artist, 200) || null, title: str(req.body.title, 200) || null };
      const label = announced.title ? `${announced.artist ? `${announced.artist} – ` : ''}${announced.title}` : `a recording from ${station}`;
      const from = Number(req.body.from);
      const wait = !req.body.to; // the song is still playing
      tapFor(url);
      return {
        job: jobs.start(
          'radio-capture',
          `Capturing ${label}`,
          async (ctx) => {
            let to = Number(req.body.to);
            if (wait) {
              ctx.log(`Waiting for “${label}” to end…`);
              const deadline = Date.now() + 15 * 60_000;
              for (;;) {
                ctx.check();
                const t = tapOf(url);
                const ended = t?.titles.find((x) => x.at > from + 5000); // the next title: this song is over
                if (ended) {
                  to = ended.at;
                  break;
                }
                if (!t || Date.now() > deadline) {
                  to = Date.now();
                  break;
                }
                await new Promise((r) => setTimeout(r, 1000));
              }
            }
            const tap = tapFor(url);
            const { from: a, to: b } = range({ from, to }, tap);
            const buf = tap.cut(a, b);
            const dir = path.join(PATHS.inbox, `radio-${Date.now()}`);
            fs.mkdirSync(dir, { recursive: true });
            const ext = /aac|mp4/i.test(tap.type) ? 'm4a' : 'mp3';
            const raw = path.join(dir, `raw.${ext === 'm4a' ? 'aac' : 'mp3'}`);
            const file = path.join(dir, `clip.${ext}`);
            fs.writeFileSync(raw, buf);
            await run('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-c', 'copy', file]); // whole frames only, a proper file
            fs.rmSync(raw, { force: true });
            const when = new Date(b).toLocaleString('sv').slice(0, 16);
            const id = await ingest(file, {
              source: 'radio',
              name: `${announced.title ? `${announced.artist ? `${announced.artist} - ` : ''}${announced.title}` : `Recording from ${station} ${when}`}.${ext}`,
              profileId: p.id,
              userId: req.user.id,
              meta: { title: announced.title || undefined, artist: announced.artist || undefined, comment: `Recorded from ${station} on ${when}. The title is what the station announced.` },
              ctx,
            });
            // Listen to it: is it what the station said?
            let check = { status: 'unchecked' };
            try {
              ctx.progress(0.7, 'Checking what it really is');
              const r = await recognize(db.prepare('SELECT file FROM inbox WHERE id = ?').get(id).file);
              const best = r.candidates[0];
              if (!best && r.errors.length && r.errors.length >= r.providers.length) check = { status: 'unchecked', why: r.errors[0].error }; // no service could be asked: that is not "not found"
              else check = { status: verdict(announced, best), best: best && { artist: best.artist, title: best.title, album: best.album, score: best.score } };
              if (best) db.prepare("UPDATE inbox SET info = json_set(info, '$.suggestion', json(?)) WHERE id = ?").run(JSON.stringify({ ...best, tags: tagsFrom(best) }), id);
            } catch (e) {
              ctx.log(`Could not check it against the audio: ${e.message}`);
            }
            db.prepare("UPDATE inbox SET info = json_set(info, '$.radio', json(?)) WHERE id = ?").run(JSON.stringify({ station, announced: req.body.raw ? str(req.body.raw, 300) : label, check }), id);
            ctx.log(check.why ? `Not checked against the audio: ${check.why}` : check.status === 'agrees' ? '✓ The audio agrees with the station’s title.' : check.status === 'differs' ? `! The audio sounds like ${check.best.artist} – ${check.best.title}, not what the station said.` : 'It is in the inbox: check the details before you import it.');
            return { inbox: id, check: check.status };
          },
          { userId: req.user.id },
        ),
      };
    }),
  );
}
