// Sending the downloaders (yt-dlp, spotDL) through a proxy. Sites rate-limit and flag a server's address when it asks for a lot
// ("HTTP 429", "Sign in to confirm you're not a bot"); an address at home, a VPN or a proxy list spreads that out. One or more
// proxies can be set; when a download is blocked it is tried again through the next one. Credentials in a proxy address are kept
// sealed (like the YouTube cookies) and are never sent back to the page.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { PATHS } from './config.js';
import { seal, unseal } from './lib/crypto.js';
import { requireAdmin } from './auth.js';
import { httpError, json, str, bool } from './lib/http.js';
import { audit } from './db.js';

const FILE = path.join(PATHS.data, 'download-proxies.json');
const SCHEMES = /^(https?|socks4a?|socks5h?):\/\//i;
const DEFAULT = { proxies: [], tools: ['ytdlp', 'spotdl'], mode: 'rotate', gentle: false };

function read() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { ...DEFAULT, ...j, proxies: (j.proxies || []).map((p) => unseal(p)).filter(Boolean) };
  } catch {
    return { ...DEFAULT };
  }
}
function write(c) {
  fs.writeFileSync(FILE, JSON.stringify({ ...c, proxies: c.proxies.map((p) => seal(p)) }), { mode: 0o600 });
}

/** "socks5://user:secret@host:1080" -> "socks5://user:••••@host:1080" (what the page may see). */
export const mask = (u) => String(u).replace(/(\/\/[^:/@]+):[^@]*@/, '$1:••••@');
/** A proxy address checked: only the schemes the downloaders understand, and a host. */
export function parse(line) {
  const t = String(line).trim();
  if (!SCHEMES.test(t)) throw httpError(400, `“${mask(t)}” must start with http://, https://, socks4://, socks5:// or socks5h://`);
  try {
    const u = new URL(t);
    if (!u.hostname) throw new Error('no host');
    return u.href.replace(/\/$/, '');
  } catch {
    throw httpError(400, `“${mask(t)}” is not a proxy address (like socks5://192.168.1.20:1080)`);
  }
}

const cooldown = new Map(); // proxy -> until (ms): one that just got us blocked rests a while
export const markBad = (url) => cooldown.set(url, Date.now() + 10 * 60_000);
const healthy = (u) => (cooldown.get(u) || 0) < Date.now();

/** The proxy for a run of `tool`, or null for a direct connection. `avoid` are the ones that just failed. */
export function pick(tool, avoid = []) {
  const c = read();
  if (!c.proxies.length || !c.tools.includes(tool)) return null;
  const ok = c.proxies.filter((p) => !avoid.includes(p) && healthy(p));
  const pool = ok.length ? ok : c.proxies.filter((p) => !avoid.includes(p));
  if (!pool.length) return null;
  return c.mode === 'failover' ? pool[0] : pool[Math.floor(Math.random() * pool.length)];
}

export const gentle = () => read().gentle;

/** Extra command-line arguments for a tool: the proxy, and pauses between requests in gentle mode. */
export function args(tool, proxy) {
  const out = [];
  if (proxy) out.push('--proxy', proxy);
  if (gentle() && tool === 'ytdlp') out.push('--sleep-interval', '2', '--max-sleep-interval', '6', '--sleep-requests', '1');
  return out;
}
/** Environment for the tool: the libraries underneath (requests, curl) honour these even where a flag is missing. */
export const env = (proxy) => (proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, all_proxy: proxy } : {});

/** Does this output say the site refused us because of how much or from where we asked? */
export const blocked = (text) => /HTTP Error 429|Too Many Requests|Sign in to confirm (you.re|you are) not a bot|HTTP Error 403|rate.?limit|captcha|unusual traffic|temporarily blocked|Please log in or sign up to view/i.test(String(text));

const curl = (args, t = 20000) =>
  new Promise((res, rej) => execFile('curl', ['-sS', '-m', String(t / 1000 - 2), ...args], { timeout: t }, (e, out, err) => (e ? rej(new Error(String(err || e.message).trim().split('\n').pop())) : res(String(out).trim()))));

/** What address a site would see: through this proxy, and without it. */
export async function test(proxy) {
  const t0 = Date.now();
  const via = await curl(['-x', proxy, 'https://api.ipify.org']);
  const ms = Date.now() - t0;
  const direct = await curl(['https://api.ipify.org']).catch(() => null);
  return { via, direct, ms, same: via === direct };
}

export function register(app) {
  const view = () => {
    const c = read();
    return { proxies: c.proxies.map(mask), tools: c.tools, mode: c.mode, gentle: c.gentle, resting: c.proxies.filter((p) => !healthy(p)).map(mask) };
  };
  app.get('/api/downloads/proxy', requireAdmin, json(() => view()));
  app.put('/api/downloads/proxy', requireAdmin, json((req) => {
    const old = read();
    const byMask = new Map(old.proxies.map((p) => [mask(p), p]));
    const lines = (Array.isArray(req.body.proxies) ? req.body.proxies : String(req.body.proxies || '').split(/\n+/)).map((l) => String(l).trim()).filter(Boolean).slice(0, 20);
    // A line the page got back masked ("user:••••@host") means "keep the one I have".
    const proxies = lines.map((l) => byMask.get(l) || parse(l));
    const tools = (Array.isArray(req.body.tools) ? req.body.tools : DEFAULT.tools).filter((t) => ['ytdlp', 'spotdl'].includes(t));
    const mode = req.body.mode === 'failover' ? 'failover' : 'rotate';
    write({ proxies, tools, mode, gentle: bool(req.body.gentle) });
    audit(req.user.id, 'downloads.proxy', { count: proxies.length, mode, gentle: bool(req.body.gentle) });
    return view();
  }));
  app.post('/api/downloads/proxy/test', requireAdmin, json(async (req) => {
    const c = read();
    const asked = str(req.body.proxy, 500);
    const url = asked ? c.proxies.find((p) => mask(p) === asked) || parse(asked) : c.proxies[Number(req.body.index) || 0];
    if (!url) throw httpError(400, 'Add a proxy first');
    try {
      return { proxy: mask(url), ...(await test(url)) };
    } catch (e) {
      throw httpError(502, `The proxy did not answer: ${e.message}`);
    }
  }));
}
