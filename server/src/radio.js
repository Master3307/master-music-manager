// Internet radio through this server. The browser can't play most stations directly
// (mixed http/https, no CORS, .m3u/.pls playlists), so we fetch the stream, take out
// the "now playing" titles that stations weave into it (ICY), and pass on plain audio.
import http from 'node:http';
import https from 'node:https';
import { Transform } from 'node:stream';
import { json, httpError } from './lib/http.js';
import { checkUrl } from './lib/net.js';
import { requireUser } from './auth.js';

const meta = new Map(); // station address -> what it's playing right now
const TTL = 60_000;

/** Open a stream address (insecure parser: old Shoutcast servers answer "ICY 200 OK"). */
function open(raw, hops = 0) {
  return new Promise((resolve, reject) => {
    checkUrl(raw).then((u) => {
      const lib = u.protocol === 'https:' ? https : http;
      const req = lib.get(u, { headers: { 'Icy-MetaData': '1', 'User-Agent': 'MasterMusicManager', Accept: '*/*' }, insecureHTTPParser: true, timeout: 15000 }, (res) => {
        const loc = res.headers.location;
        if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
          res.resume();
          if (hops > 4) return reject(httpError(502, 'Too many redirects'));
          return open(new URL(loc, u).href, hops + 1).then(resolve, reject);
        }
        if (res.statusCode >= 400) {
          res.resume();
          return reject(httpError(502, `The station answered ${res.statusCode}`));
        }
        resolve({ res, req, url: u.href });
      });
      req.on('timeout', () => req.destroy(new Error('The station took too long to answer')));
      req.on('error', (e) => reject(httpError(502, `Can't reach the station: ${e.message}`)));
    }, reject);
  });
}

const isPlaylist = (url, type) => /\.(m3u|pls|asx)(\?|$)/i.test(url) || /mpegurl|scpls|x-pls/i.test(type || '') && !/mpegurl.*m3u8|apple/i.test(type || '');

/** First stream address inside an .m3u / .pls file. */
async function firstStream(res) {
  let text = '';
  for await (const c of res) {
    text += c;
    if (text.length > 65536) break;
  }
  const pls = text.match(/^File\d*=(https?:\/\/\S+)/im)?.[1];
  const m3u = text.split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\//i.test(l));
  return pls || m3u || null;
}

/** Takes the ICY title blocks out of the audio. */
function icyStrip(interval, onTitle) {
  let left = interval;
  let metaLeft = -1; // -1: expecting a length byte
  let metaBuf = Buffer.alloc(0);
  return new Transform({
    transform(chunk, _enc, cb) {
      const out = [];
      let i = 0;
      while (i < chunk.length) {
        if (metaLeft === -1 && left === 0) {
          metaLeft = chunk[i++] * 16;
          metaBuf = Buffer.alloc(0);
          if (metaLeft === 0) {
            metaLeft = -1;
            left = interval;
          }
        } else if (metaLeft > 0) {
          const take = Math.min(metaLeft, chunk.length - i);
          metaBuf = Buffer.concat([metaBuf, chunk.subarray(i, i + take)]);
          i += take;
          metaLeft -= take;
          if (metaLeft === 0) {
            const t = metaBuf.toString('utf8').match(/StreamTitle='(.*?)';/s)?.[1];
            if (t !== undefined) onTitle(t.trim());
            metaLeft = -1;
            left = interval;
          }
        } else {
          const take = Math.min(left, chunk.length - i);
          out.push(chunk.subarray(i, i + take));
          i += take;
          left -= take;
        }
      }
      cb(null, out.length ? Buffer.concat(out) : undefined);
    },
  });
}

export function register(app) {
  app.get('/api/radios/stream', requireUser, async (req, res, next) => {
    const key = String(req.query.url || '');
    try {
      let { res: up, req: upReq, url } = await open(key);
      if (isPlaylist(url, up.headers['content-type'])) {
        const next1 = await firstStream(up);
        upReq.destroy();
        if (!next1) throw httpError(502, 'That playlist has no stream address in it');
        ({ res: up, req: upReq, url } = await open(next1));
      }
      const type = String(up.headers['content-type'] || '').split(';')[0];
      if (/mpegurl|m3u8/i.test(type) || /\.m3u8(\?|$)/i.test(url)) {
        upReq.destroy();
        throw httpError(415, 'This station uses an HLS stream, which can’t be played here yet. Look for its .mp3 or .aac address.');
      }
      const h = up.headers;
      const m = { name: h['icy-name'] || null, genre: h['icy-genre'] || null, description: h['icy-description'] || null, bitrate: Number(h['icy-br']) || null, site: h['icy-url'] || null, title: null, at: Date.now() };
      meta.set(key, m);
      res.status(200).set({ 'Content-Type': /^(audio|application\/ogg)/i.test(type) ? type : 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const interval = Number(h['icy-metaint']) || 0;
      const body = interval ? up.pipe(icyStrip(interval, (t) => Object.assign(m, { title: t || null, at: Date.now() }))) : up;
      const stop = () => upReq.destroy();
      res.on('close', stop);
      body.on('error', stop);
      const keep = setInterval(() => (m.at = Date.now()), TTL / 3); // alive while someone listens
      res.on('close', () => clearInterval(keep));
      body.pipe(res);
    } catch (e) {
      next(e);
    }
  });

  // What a station is playing now (needs someone listening through the stream above).
  app.get(
    '/api/radios/now',
    requireUser,
    json((req) => {
      const m = meta.get(String(req.query.url || ''));
      if (!m || Date.now() - m.at > TTL * 5) return {};
      const { at, ...rest } = m;
      return rest;
    }),
  );
}
