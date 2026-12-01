// Fetching addresses people type in (cover URLs, direct downloads): public
// addresses only (no SSRF into the LAN), checked redirects, size and time caps.
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

export function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
  return v === '::1' || v === '::' || /^f[cd]/.test(v) || v.startsWith('fe80') || v.startsWith('ff');
}

export async function checkUrl(raw, { allowPrivate = false } = {}) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw Object.assign(new Error('That is not a valid address'), { status: 400 });
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw Object.assign(new Error('Only http and https addresses work'), { status: 400 });
  if (allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((x) => x.address);
  if (!ips.length) throw Object.assign(new Error(`Can't find ${host}`), { status: 400 });
  if (ips.some(isPrivate)) throw Object.assign(new Error('Addresses in your local network are blocked here'), { status: 400 });
  return u;
}

/** A lookup that refuses private addresses at the moment of connecting, so a host that changes its answer between our check and the connection (DNS rebinding) is still blocked. */
export const publicLookup = (hostname, opts, cb) =>
  dns.lookup(hostname, opts).then(
    (r) => {
      const list = Array.isArray(r) ? r : [r];
      const ok = list.filter((x) => !isPrivate(x.address));
      if (!ok.length) return cb(Object.assign(new Error('Addresses in your local network are blocked here'), { status: 400 }));
      return opts.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
    },
    (e) => cb(e),
  );

/** Start a GET and resolve with the response as soon as its headers are in (the body is the caller's to read or destroy). No redirects are followed. */
export async function open(raw, { timeout = 30000, allowPrivate = false, headers = {} } = {}) {
  const u = await checkUrl(raw, { allowPrivate });
  const lib = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(u, { method: 'GET', timeout, lookup: allowPrivate ? undefined : publicLookup, headers: { 'User-Agent': 'MasterMusicManager', 'Accept-Encoding': 'identity', ...headers } }, resolve);
    req.on('timeout', () => req.destroy(Object.assign(new Error('The address took too long to answer'), { status: 504 })));
    req.on('error', reject);
    req.end();
  });
}

export async function safeFetch(raw, { maxBytes = 50 * 1024 * 1024, timeout = 30000, allowPrivate = false, headers = {} } = {}) {
  let url = raw;
  for (let hop = 0; hop < 5; hop++) {
    const r = await open(url, { timeout, allowPrivate, headers });
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      r.destroy();
      url = new URL(r.headers.location, url).href;
      continue;
    }
    if (r.statusCode < 200 || r.statusCode >= 300) {
      r.destroy();
      throw Object.assign(new Error(`The address answered ${r.statusCode}`), { status: 502 });
    }
    if (Number(r.headers['content-length'] || 0) > maxBytes) {
      r.destroy();
      throw Object.assign(new Error('The file is too big'), { status: 413 });
    }
    const chunks = [];
    let size = 0;
    const deadline = Date.now() + timeout;
    for await (const c of r) {
      size += c.length;
      if (size > maxBytes) {
        r.destroy();
        throw Object.assign(new Error('The file is too big'), { status: 413 });
      }
      if (Date.now() > deadline) {
        r.destroy();
        throw Object.assign(new Error('The address took too long to send the file'), { status: 504 });
      }
      chunks.push(c);
    }
    return { body: Buffer.concat(chunks), type: r.headers['content-type']?.split(';')[0], url, name: nameFrom(r.headers, url) };
  }
  throw Object.assign(new Error('Too many redirects'), { status: 400 });
}

function nameFrom(headers, url) {
  const cd = headers['content-disposition'] || '';
  const m = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  if (m) return decodeURIComponent(m[1] || m[2]);
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || 'download');
  } catch {
    return 'download';
  }
}
