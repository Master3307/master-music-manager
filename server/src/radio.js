// Internet radio through this server. The browser can't play most stations directly
// (mixed http/https, no CORS, .m3u/.pls playlists), so we fetch the stream, take out
// the "now playing" titles that stations weave into it (ICY), and pass on plain audio.
import http from 'node:http';
import https from 'node:https';
import { Transform } from 'node:stream';
import { json, httpError } from './lib/http.js';
import { checkUrl, publicLookup } from './lib/net.js';
import { requireUser } from './auth.js';
import { logTitle, formatName, snapKbps, saveInfo } from './radioLog.js';

const meta = new Map(); // station address -> what it's playing right now
const TTL = 60_000;

/** Open a stream address (insecure parser: old Shoutcast servers answer "ICY 200 OK"). */
function open(raw, hops = 0) {
  return new Promise((resolve, reject) => {
    checkUrl(raw).then((u) => {
      const lib = u.protocol === 'https:' ? https : http;
      const req = lib.get(u, { headers: { 'Icy-MetaData': '1', 'User-Agent': 'MasterMusicManager', Accept: '*/*' }, insecureHTTPParser: true, lookup: publicLookup, timeout: 15000 }, (res) => {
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

/** Open a station for real: follow playlists, refuse HLS. Returns the response and what it says about itself. */
async function connect(key) {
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
  return { up, upReq, type };
}

// ---- time shift ----
// One connection per station, shared by everyone listening, and the last hour of it kept in memory. That is what lets
// the player go back: a listener can start from any point of the buffer and then carry on live. Only MP3 and AAC can
// be joined in the middle (their decoders find the next frame by themselves); Ogg needs its headers, so it stays live-only.
const MAX_TAPS = 6;
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_AGE = 60 * 60_000;
const GRACE = 10 * 60_000; // how long a station keeps recording after its last listener left (so a pause can be picked up again)
const SHIFTABLE = /^audio\/(mpeg|mp3|aac|aacp|x-aac|mp4a-latm)$/i;
const taps = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Tap {
  constructor(key, { offline = false } = {}) { // offline: no connection, for tests
    this.key = key;
    this.chunks = []; // { t, buf }; chunks[0] has sequence number `first`, the first `dropped` of them are already out of the window
    this.first = 0;
    this.dropped = 0;
    this.next = 0;
    this.bytes = 0;
    this.listeners = 0;
    this.waiters = new Set();
    this.stopped = false;
    this.type = null;
    this.meta = { name: null };
    this.startedAt = Date.now();
    this.titles = []; // [{ at, title }]: what the station announced, with the moment it did
    this.ready = new Promise((res, rej) => {
      this.resolveReady = res;
      this.rejectReady = rej;
    });
    if (!offline) this.loop();
  }

  get shiftable() {
    return SHIFTABLE.test(this.type || '');
  }

  /** Seconds that can be gone back (0 when nothing is buffered). */
  seconds() {
    const c = this.chunks[this.dropped];
    return c ? Math.round((Date.now() - c.t) / 1000) : 0;
  }

  push(buf) {
    const now = Date.now();
    this.chunks.push({ t: now, buf });
    this.next++;
    this.bytes += buf.length;
    this.meta.at = now; // alive while the station is being recorded
    while (this.chunks.length - this.dropped > 1 && (this.bytes > MAX_BYTES || now - this.chunks[this.dropped].t > MAX_AGE)) {
      this.bytes -= this.chunks[this.dropped].buf.length;
      this.chunks[this.dropped] = null;
      this.dropped++;
    }
    if (this.dropped >= 512) {
      this.chunks.splice(0, this.dropped);
      this.first += this.dropped;
      this.dropped = 0;
    }
    const w = [...this.waiters];
    this.waiters.clear();
    for (const f of w) f();
  }

  /** Where to start for someone who wants to hear `back` seconds ago: a sequence number. */
  startSeq(back) {
    if (back <= 0 || !this.shiftable) return this.next;
    const target = Date.now() - back * 1000;
    let lo = this.first + this.dropped;
    let hi = this.next;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.chunks[mid - this.first].t < target) lo = mid + 1;
      else hi = mid;
    }
    return lo; // the oldest chunk when `back` reaches past the buffer, the live edge when it is shorter than a chunk
  }

  async loop() {
    let first = true;
    let wait = 1000;
    while (!this.stopped) {
      try {
        const { up, upReq, type } = await connect(this.key);
        this.upReq = upReq;
        this.type = type;
        const h = up.headers;
        Object.assign(this.meta, { name: h['icy-name'] || null, genre: h['icy-genre'] || null, description: h['icy-description'] || null, bitrate: Number(h['icy-br']) || null, site: h['icy-url'] || null });
        meta.set(this.key, this.meta);
        if (first) {
          first = false;
          this.resolveReady();
        }
        wait = 1000;
        setTimeout(() => !this.stopped && saveInfo(this.key, this.info()), 15000);
        const interval = Number(h['icy-metaint']) || 0;
        const body = interval ? up.pipe(icyStrip(interval, (t) => this.announce(t))) : up;
        await new Promise((resolve) => {
          body.on('data', (b) => this.push(b));
          for (const ev of ['end', 'error', 'close']) body.on(ev, resolve);
        });
      } catch (e) {
        if (first) {
          this.rejectReady(e);
          this.stop();
          return;
        }
      }
      if (this.stopped) return;
      await sleep(wait); // the station dropped us: come back, the buffer keeps what it had
      wait = Math.min(wait * 2, 15000);
    }
  }

  /** The station says what it plays now. Remember the moment: a song starts when its title arrives. */
  announce(t) {
    const now = Date.now();
    Object.assign(this.meta, { title: t || null, at: now });
    if (!t || t === this.titles.at(-1)?.title) return;
    this.titles.push({ at: now, title: t });
    if (this.titles.length > 400) this.titles.shift();
    logTitle(this.key, this.meta.name, t, now);
  }

  /** The audio that arrived between two moments (milliseconds), as one buffer. */
  cut(from, to = Date.now()) {
    const out = [];
    for (let i = this.dropped; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      if (c.t >= to) break;
      if (c.t >= from) out.push(c.buf);
    }
    return Buffer.concat(out);
  }

  /** Format, quality and genre as far as known: what the station declares, else what the stream itself shows. */
  info() {
    const declared = Number(this.meta.bitrate) || 0;
    let kbps = declared || null;
    if (!kbps) {
      const now = Date.now();
      let first = null;
      let bytes = 0;
      for (let i = this.chunks.length - 1; i >= this.dropped; i--) {
        const c = this.chunks[i];
        if (now - c.t > 60_000) break;
        first = c;
        bytes += c.buf.length;
      }
      const secs = first ? (now - first.t) / 1000 : 0;
      if (secs >= 8) kbps = snapKbps((bytes * 8) / 1000 / secs);
    }
    return { format: formatName(this.type), kbps, genre: this.meta.genre || null };
  }

  /** The time of the oldest audio still held, or now when there is none. */
  oldest() {
    return this.chunks[this.dropped]?.t ?? Date.now();
  }

  attach() {
    this.listeners++;
    clearTimeout(this.idle);
  }

  detach() {
    if (--this.listeners > 0) return;
    this.idle = setTimeout(() => this.stop(), GRACE);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.idle);
    if (this.type) saveInfo(this.key, this.info());
    this.upReq?.destroy();
    this.chunks = [];
    if (taps.get(this.key) === this) taps.delete(this.key);
  }
}

export const tapOf = (key) => taps.get(key);
function tapFor(key) {
  let t = taps.get(key);
  if (t) return t;
  if (taps.size >= MAX_TAPS) {
    const idle = [...taps.values()].filter((x) => !x.listeners).sort((a, b) => (a.meta.at || 0) - (b.meta.at || 0))[0];
    if (!idle) throw httpError(503, `Only ${MAX_TAPS} stations can be played at once on this server`);
    idle.stop();
  }
  t = new Tap(key);
  taps.set(key, t);
  return t;
}

export function register(app) {
  // `back`: seconds to go back from the live edge (0 = live). The audio carries on live from there.
  app.get('/api/radios/stream', requireUser, async (req, res, next) => {
    const key = String(req.query.url || '');
    try {
      const tap = tapFor(key);
      await tap.ready;
      const back = Math.min(MAX_AGE / 1000, Math.max(0, Number(req.query.back) || 0));
      res.status(200).set({ 'Content-Type': /^(audio|application\/ogg)/i.test(tap.type) ? tap.type : 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      tap.attach();
      let seq = tap.startSeq(back);
      const pump = () => {
        if (res.destroyed || tap.stopped) return;
        while (seq < tap.next) {
          if (seq < tap.first + tap.dropped) seq = tap.first + tap.dropped; // fell out of the window (a very long pause): jump ahead
          const c = tap.chunks[seq - tap.first];
          seq++;
          if (c && !res.write(c.buf)) return void res.once('drain', pump);
        }
        tap.waiters.add(pump);
      };
      res.on('close', () => {
        tap.waiters.delete(pump);
        tap.detach();
      });
      pump();
    } catch (e) {
      next(e);
    }
  });

  // How far back a station can be taken right now (needs someone to have started it).
  app.get(
    '/api/radios/timeshift',
    requireUser,
    json((req) => {
      const t = taps.get(String(req.query.url || ''));
      return t?.type ? { supported: t.shiftable, seconds: t.shiftable ? t.seconds() : 0 } : { supported: false, seconds: 0 };
    }),
  );

  // What a station is playing now (needs someone listening through the stream above).
  app.get(
    '/api/radios/now',
    requireUser,
    json((req) => {
      const key = String(req.query.url || '');
      const m = meta.get(key);
      if (!m || Date.now() - m.at > TTL * 5) return {};
      const { at, ...rest } = m;
      return { ...rest, ...(taps.get(key)?.info() ?? {}), bitrate: undefined };
    }),
  );
}
