// "Is there music on this page?" A quick look through a web page for audio and
// video it links to or embeds, for when no downloader knows the site.
// Nothing is run and no script is executed: only the page's own HTML is read.
import { safeFetch } from './lib/net.js';

const AUDIO = 'mp3|flac|wav|ogg|oga|opus|m4a|aac|wma|aiff?|alac|weba';
const VIDEO = 'mp4|m4v|webm|mkv|mov|avi|wmv|flv';
const ARCHIVE = 'zip|rar|7z|tar|tgz';
const KIND = new RegExp(`\\.(?:(${AUDIO})|(${VIDEO})|(${ARCHIVE}))(?:[?#].*)?$`, 'i');

const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&#x2F;|&#47;/g, '/').replace(/&quot;/g, '"').replace(/\\\//g, '/').trim();
const kindOf = (u) => {
  const m = new URL(u).pathname.match(KIND) || u.match(KIND);
  return m ? (m[1] ? 'audio' : m[2] ? 'video' : 'archive') : null;
};

/** Audio, video and archives found in `html`, in page order, without repeats. */
export function findMedia(html, baseUrl, { limit = 60 } = {}) {
  const found = new Map();
  const add = (raw, hint) => {
    if (!raw || found.size >= limit) return;
    let u;
    try {
      u = new URL(decode(raw), baseUrl).href;
    } catch {
      return;
    }
    if (!/^https?:/i.test(u) || found.has(u)) return;
    const kind = hint || kindOf(u);
    if (!kind) return;
    found.set(u, { url: u, kind, name: decodeURIComponent(new URL(u).pathname.split('/').filter(Boolean).pop() || 'file') });
  };
  // Tag by tag, in one pass (a page made to be slow can't make this slow): <audio>, <video>, <source>, <embed>, <a>,
  // and the Open Graph / Twitter meta tags.
  const attr = (tag, names) => tag.match(new RegExp(`\\b(?:${names})\\s*=\\s*["']([^"']{1,2000})["']`, 'i'))?.[1];
  for (let i = html.indexOf('<'); i !== -1; ) {
    const j = html.indexOf('>', i);
    if (j === -1) break;
    const tag = html.slice(html.lastIndexOf('<', j), j + 1);
    if (tag.length < 3000) {
      const name = tag.match(/^<(\w+)/)?.[1]?.toLowerCase();
      if (['audio', 'video', 'source', 'embed', 'a'].includes(name)) {
        const src = attr(tag, 'src|href|data-src|data-url');
        if (src) add(src, name === 'audio' ? 'audio' : name === 'video' ? 'video' : null);
      } else if (name === 'meta' && /(?:property|name)\s*=\s*["'](?:og:audio|og:video|twitter:player:stream)/i.test(tag)) add(attr(tag, 'content'));
    }
    i = html.indexOf('<', j);
  }
  // Schema.org / player JSON in the page.
  for (const m of html.matchAll(/"(?:contentUrl|contentURL|audioUrl|file|src|url)"\s*:\s*"([^"]{1,2000})"/g)) add(m[1]);
  // Anything that looks like a media address in the page's scripts.
  for (const m of html.matchAll(new RegExp(`https?:\\\\?/\\\\?/[^\\s"'<>)\\\\]+\\.(?:${AUDIO}|${VIDEO}|${ARCHIVE})(?:\\?[^\\s"'<>)\\\\]*)?`, 'gi'))) add(m[0]);
  const title = decode(html.match(/<meta\b[^>]{0,500}?property=["']og:title["'][^>]{0,500}?content=["']([^"']{0,300})["']/i)?.[1] || html.match(/<title[^>]{0,200}>([^<]{0,300})<\/title>/i)?.[1] || '');
  return { title, items: [...found.values()] };
}

/** Fetch a page and look through it. Throws when it is not a page or has nothing. */
export async function scanPage(url, body) {
  let html = body;
  let finalUrl = url;
  if (html == null) {
    const r = await safeFetch(url, { maxBytes: 6 * 1024 * 1024, timeout: 20000, headers: { Accept: 'text/html,*/*' } });
    html = r.body.toString('utf8');
    finalUrl = r.url;
  }
  const r = findMedia(html, finalUrl);
  if (!r.items.length) throw Object.assign(new Error('There is no audio or video on that page (only what it links to or embeds in its own HTML can be found; pages that load music with scripts after opening can’t be read).'), { status: 422 });
  return r;
}
