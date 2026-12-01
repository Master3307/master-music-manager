// Finding a logo for an internet radio station, the way a person would: ask the radio directory, then look at
// the station's own website, then the usual icon addresses, and only then settle for a small icon or a tile
// with the station's name on it. The result is always a 512×512 PNG, so the picture can go straight on the station.
//
// Order (the first good picture wins):
//  1 radio-browser.info: by exact name, then by stream address
//  2 radio-browser.info by the first words of the name, trusted only when it streams from the same host
//  3 the station's website (or the homepage its stream announces): manifest icons (largest first),
//    apple-touch-icon, icon links, og:image / twitter:image; also the main domain of each site
//  4 well-known icon addresses on those hosts
//  5 favicon services, accepted only at 96 px or more (below that they return a grey placeholder)
//  6 a small real logo (24–95 px) enlarged without blurring on a coloured tile
//  7 a coloured tile with the station's name (colour from the name, so it stays the same)
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import sharp from 'sharp';
import { safeFetch, open } from './lib/net.js';

const RB = 'https://de1.api.radio-browser.info/json/stations';
const UA = 'Mozilla/5.0 MasterMusicManager';
const FONT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/DejaVuSans-Bold.ttf');
const GENERIC_HOST = /(stream|icecast|shoutcast|cdn|akamai|cloudfront|zeno|radio\.co$|radiohost|laut\.fm|lstn|ice|cast|host|server)/;
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&#x2F;|&#47;/g, '/').replace(/&quot;/g, '"').trim();
const host = (u) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};
// shortcut: the last two labels, so "radio.example.co.uk" gives "co.uk"; harmless here (that site just isn't found), fix with a public-suffix list if it matters.
const root = (h) => (isIp(h) ? '' : h.split('.').slice(-2).join('.'));
const isIp = (h) => /^[\d.]+$/.test(h) || h.includes(':');
const abs = (base, ref) => {
  try {
    const u = new URL(decode(ref), base);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};
const get = (url, max = 10 * 1024 * 1024) => safeFetch(url, { maxBytes: max, timeout: 9000, headers: { 'User-Agent': UA, Accept: '*/*' } });
const json = async (url) => JSON.parse((await get(url, 4 * 1024 * 1024)).body.toString('utf8'));
const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]{0,2000})"|'([^']{0,2000})'|([^\\s"'>]{1,2000}))`, 'i'))?.slice(1).find(Boolean);

/** The picture addresses a page announces: manifest, touch icons, site icons, social images (absolute addresses). */
export function pictureLinks(source, pageUrl) {
  const html = source.replace(/[\r\n]+/g, ' ');
  const manifests = [];
  const touch = [];
  const icons = [];
  const og = [];
  // Tag by tag in one pass (a page made to be slow can't make this slow).
  for (let i = html.indexOf('<'); i !== -1; ) {
    const j = html.indexOf('>', i);
    if (j === -1) break;
    const tag = html.slice(html.lastIndexOf('<', j), j + 1);
    if (tag.length < 2500 && /^<(link|meta)\b/i.test(tag)) {
      const rel = (attr(tag, 'rel') || '').toLowerCase();
      const prop = (attr(tag, 'property') || attr(tag, 'name') || '').toLowerCase();
      if (rel.includes('manifest')) manifests.push(abs(pageUrl, attr(tag, 'href')));
      else if (rel.includes('apple-touch-icon')) touch.push(abs(pageUrl, attr(tag, 'href')));
      else if (/(^| )icon( |$)/.test(rel)) icons.push(abs(pageUrl, attr(tag, 'href')));
      else if (['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image'].includes(prop)) og.push(abs(pageUrl, attr(tag, 'content')));
    }
    i = html.indexOf('<', j);
  }
  return { manifests, touch, icons, og };
}

/** The website's own pictures: [{ from, url }] in the order worth trying. */
async function fromSite(site) {
  let page;
  try {
    page = await get(site, 3 * 1024 * 1024);
  } catch {
    return [];
  }
  const { manifests, touch, icons, og } = pictureLinks(page.body.toString('utf8'), page.url);
  const out = [];
  for (const m of manifests.filter(Boolean).slice(0, 2)) {
    try {
      const mf = await json(m);
      const sizeOf = (x) => Number(String(x.sizes || '0').split(' ')[0].split('x')[0]) || 0;
      for (const ic of (mf.icons || []).sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, 4)) out.push({ from: 'manifest', url: abs(m, ic.src) });
    } catch {}
  }
  for (const [from, list] of [['apple-touch-icon', touch], ['site icon', icons], ['og:image', og]]) for (const url of list.slice(0, 3)) out.push({ from, url });
  return out.filter((x) => x.url);
}

/** Every place to look, lazily: later ones are only fetched when the earlier ones gave nothing. */
async function* candidates({ name, streamUrl, homepageUrl }) {
  const shost = host(streamUrl);
  const rb = async (q) => {
    try {
      return (await json(`${RB}/${q}`)).filter((s) => s.favicon);
    } catch {
      return [];
    }
  };
  for (const s of await rb(`search?name=${encodeURIComponent(name)}&nameExact=true&limit=5`)) yield { from: 'radio-browser', url: s.favicon };
  for (const s of await rb(`byurl?url=${encodeURIComponent(streamUrl)}`)) yield { from: 'radio-browser', url: s.favicon };
  const short = name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').slice(0, 3).join(' ');
  if (short && shost) {
    for (const s of await rb(`search?name=${encodeURIComponent(short)}&limit=25&order=votes&reverse=true`)) if ([s.url, s.url_resolved].some((u) => host(u) === shost)) yield { from: 'radio-browser (same stream)', url: s.favicon };
  }
  // Websites: the homepage, or the one the stream announces.
  const sites = [];
  if (homepageUrl) sites.push(homepageUrl);
  else {
    try {
      const r = await open(streamUrl, { timeout: 4000, headers: { 'Icy-MetaData': '1' } }); // headers only: the stream itself is never read
      const icy = r.headers['icy-url'];
      r.destroy();
      if (icy) sites.push(/^https?:\/\//i.test(icy) ? icy : `https://${icy}`);
    } catch {}
  }
  for (const s of [...sites]) if (root(host(s))) sites.push(`https://${root(host(s))}`);
  const sroot = root(shost);
  if (!sites.length && sroot && !GENERIC_HOST.test(sroot)) sites.push(`https://${sroot}`); // the stream server's own domain: only as a last resort
  const uniq = [...new Set(sites)];
  for (const site of uniq) for (const c of await fromSite(site)) yield c;
  const hosts = [...new Set(uniq.map(host).filter(Boolean))];
  for (const h of hosts) for (const f of ['apple-touch-icon.png', 'apple-touch-icon-precomposed.png', 'android-chrome-512x512.png', 'android-chrome-192x192.png', 'favicon-196x196.png', 'favicon.png', 'favicon.ico']) yield { from: 'well-known path', url: `https://${h}/${f}` };
  for (const h of hosts) {
    yield { from: 'favicon service', url: `https://www.google.com/s2/favicons?domain=${h}&sz=256` };
    yield { from: 'favicon service', url: `https://icons.duckduckgo.com/ip3/${h}.ico` };
  }
}

/** An .ico as a picture: its largest frame (PNG inside, or via FFmpeg for the old bitmap kind). */
async function icoToPng(buf) {
  const n = buf.readUInt16LE(4);
  let best = { i: 0, size: 0 };
  for (let i = 0; i < n; i++) {
    const w = buf[6 + i * 16] || 256;
    if (w > best.size) best = { i, size: w, off: buf.readUInt32LE(6 + i * 16 + 12), len: buf.readUInt32LE(6 + i * 16 + 8) };
  }
  const frame = buf.subarray(best.off, best.off + best.len);
  if (frame.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return frame;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmm-ico-'));
  try {
    fs.writeFileSync(path.join(dir, 'in.ico'), buf);
    await new Promise((res, rej) => execFile('ffmpeg', ['-v', 'error', '-y', '-i', path.join(dir, 'in.ico'), '-map', `0:v:${best.i}`, '-frames:v', '1', path.join(dir, 'out.png')], { timeout: 15000 }, (e) => (e ? rej(e) : res())));
    return fs.readFileSync(path.join(dir, 'out.png'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A downloaded file as { buf, w, h } (the smaller side is `m`), or null when it isn't a usable logo. */
export async function readLogo(raw) {
  try {
    let buf = raw;
    const isSvg = raw.subarray(0, 1024).toString('utf8').includes('<svg');
    if (!isSvg && raw.readUInt16LE(0) === 0 && raw.readUInt16LE(2) === 1) buf = await icoToPng(raw);
    const img = sharp(buf, isSvg ? { density: 600 } : {});
    const meta = await img.metadata();
    const m = Math.min(meta.width || 0, meta.height || 0);
    if (!m) return null;
    if (Math.max(meta.width, meta.height) / m > 2.5) return null; // a banner, not a logo
    return { buf: isSvg ? await img.resize({ width: 900, height: 900, fit: 'inside' }).png().toBuffer() : buf, m: isSvg ? 900 : m, w: meta.width, h: meta.height };
  } catch {
    return null;
  }
}

const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
/** The coloured tile for a name: same name, same colours. */
function tile(name) {
  const hue = parseInt(crypto.createHash('md5').update(name).digest('hex').slice(0, 4), 16) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,40%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},65%,16%)"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/></svg>`;
  return sharp(Buffer.from(svg));
}

/**
 * The picture for a station: { png, source } with a 512×512 PNG. Never fails: the last resort is the name tile.
 * `onTry(from, url)` is told about each address looked at (for a job's log).
 */
export async function findCover({ name, streamUrl, homepageUrl }, { onTry, seconds = 45 } = {}) {
  const until = Date.now() + seconds * 1000;
  let small = null;
  for await (const c of candidates({ name, streamUrl, homepageUrl })) {
    if (Date.now() > until) break;
    onTry?.(c.from, c.url);
    let file;
    try {
      file = await get(c.url);
    } catch {
      continue; // an error answer is never a picture (services send a placeholder with 404)
    }
    const logo = await readLogo(file.body);
    if (!logo) continue;
    if (logo.m >= 96) {
      const inner = await sharp(logo.buf).resize(448, 448, { fit: 'inside', background: CLEAR }).png().toBuffer();
      return { png: await sharp({ create: { width: 512, height: 512, channels: 4, background: CLEAR } }).composite([{ input: inner, gravity: 'center' }]).png().toBuffer(), source: c.from };
    }
    // Small images from favicon services are nearly always placeholders: only real sources may be enlarged.
    if (c.from !== 'favicon service' && logo.m >= 24 && (!small || logo.m > small.m)) small = { ...logo, from: c.from };
  }
  if (small) {
    const k = Math.max(1, Math.floor(288 / small.m));
    const big = await sharp(small.buf).resize(small.w * k, small.h * k, { kernel: 'nearest' }).png().toBuffer();
    return { png: await tile(name).composite([{ input: big, gravity: 'center' }]).png().toBuffer(), source: `${small.from} (small, enlarged)` };
  }
  // The name on a coloured tile. Pango markup: the text is escaped, the font file comes with the app.
  const label = name.replace(/^@+/, '').slice(0, 60).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const text = await sharp({ text: { text: `<span foreground="white">${label}</span>`, rgba: true, width: 440, height: 440, align: 'centre', font: 'DejaVu Sans Bold 56', fontfile: FONT } }).png().toBuffer();
  return { png: await tile(name).composite([{ input: text, gravity: 'center' }]).png().toBuffer(), source: 'generated' };
}
