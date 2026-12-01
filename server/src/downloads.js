// Getting music from the web. Spotify links go through spotDL (Spotify gives
// the metadata, YouTube Music / YouTube the audio, with the same strict matching
// the old spotify-dl script used); everything else through yt-dlp. Downloads
// land in the inbox so the metadata can be checked before importing.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { PATHS } from './config.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import { ingest, importItems, fromPage } from './inbox.js';
import { scanPage } from './scrape.js';
import { stash } from './uploads.js';
import { cleanTitle } from './lib/names.js';
import { safeFetch, checkUrl } from './lib/net.js';
import { httpError, json, str, bool } from './lib/http.js';
import { requireUser, requireAdmin } from './auth.js';
import { db, audit } from './db.js';
import * as cookies from './cookies.js';
import * as proxies from './proxy.js';
import { getProfile, canUse } from './services/index.js';

const BIN_DIR = path.join(PATHS.data, 'bin');
fs.mkdirSync(BIN_DIR, { recursive: true });
process.env.PATH = `${BIN_DIR}:${path.join(os.homedir(), '.local/bin')}:${process.env.PATH}`;

export const SOURCES = [
  // "audio link|Spotify link": the sound from the first, every tag and the cover from Spotify.
  { id: 'pair', label: 'YouTube + Spotify', match: /^\s*\S+\s*\|\s*\S*spotify\S*\s*$|^\s*\S*spotify\S*\s*\|\s*\S+\s*$/i, tool: 'spotdl', hint: 'Audio from the first link, names and cover from the Spotify one. Either order works.' },
  { id: 'spotify', label: 'Spotify', match: /open\.spotify\.com|spotify:|spotify\.link/i, tool: 'spotdl', hint: 'Track, album, playlist or artist link. Metadata from Spotify, audio from YouTube Music.' },
  { id: 'ytmusic', label: 'YouTube Music', match: /music\.youtube\.com/i, tool: 'yt-dlp', hint: 'Songs, albums and playlists.' },
  { id: 'youtube', label: 'YouTube', match: /youtube\.com|youtu\.be/i, tool: 'yt-dlp', hint: 'Videos and playlists. Music videos can become animated covers.' },
  { id: 'soundcloud', label: 'SoundCloud', match: /soundcloud\.com/i, tool: 'yt-dlp', hint: 'Tracks, sets and profiles.' },
  { id: 'bandcamp', label: 'Bandcamp', match: /bandcamp\.com/i, tool: 'yt-dlp', hint: 'Free / name-your-price streams in their stream quality.' },
  { id: 'deezer', label: 'Deezer', match: /deezer\.com|deezer\.page\.link/i, tool: 'spotdl', hint: 'Matched like Spotify links.' },
  { id: 'apple', label: 'Apple Music', match: /music\.apple\.com/i, tool: 'yt-dlp', hint: 'Matched on YouTube Music by name.' },
  { id: 'mixcloud', label: 'Mixcloud', match: /mixcloud\.com/i, tool: 'yt-dlp' },
  { id: 'audiomack', label: 'Audiomack', match: /audiomack\.com/i, tool: 'yt-dlp' },
  { id: 'vimeo', label: 'Vimeo', match: /vimeo\.com/i, tool: 'yt-dlp' },
  { id: 'tiktok', label: 'TikTok', match: /tiktok\.com/i, tool: 'yt-dlp' },
  { id: 'twitch', label: 'Twitch', match: /twitch\.tv/i, tool: 'yt-dlp' },
  { id: 'nicovideo', label: 'Niconico', match: /nicovideo\.jp/i, tool: 'yt-dlp' },
  { id: 'bilibili', label: 'Bilibili', match: /bilibili\.com/i, tool: 'yt-dlp' },
  { id: 'web', label: 'Any other site', match: /^https?:\/\//i, tool: 'yt-dlp', hint: 'yt-dlp knows about 1800 sites; plain file links work too.' },
  { id: 'search', label: 'Search by name', match: /.*/, tool: 'yt-dlp', hint: '"Artist - Title" is searched on YouTube Music.' },
];

export const detectSource = (input) => SOURCES.find((s) => s.match.test(String(input).trim())) || SOURCES.at(-1);

function which(bin) {
  // The name goes in as an argument, never into the shell's own text (it comes from a setting).
  return new Promise((resolve) => execFile('sh', ['-c', 'command -v -- "$1"', 'sh', String(bin)], (e, out) => resolve(e ? null : out.trim())));
}
async function version(bin, args = ['--version'], { first = false } = {}) {
  return new Promise((resolve) =>
    execFile(bin, args, { timeout: 20000 }, (e, out, err) => {
      const lines = (out || err || '').trim().split('\n');
      resolve(e ? null : first ? lines[0] : lines.at(-1));
    }),
  );
}

export async function tools() {
  const d = settings.get('downloads');
  const [spot, ytdlp, ffmpeg, fpcalc] = await Promise.all([which(d.spotdlBin), which(d.ytdlpBin), which('ffmpeg'), which('fpcalc')]);
  return {
    spotdl: { about: 'Downloads songs from Spotify links: it finds them on YouTube and tags them with Spotify’s details.', path: spot, version: spot ? await version(spot) : null, install: 'pipx install spotdl   (or: python3 -m pip install --user spotdl)' },
    ytdlp: { about: 'Downloads audio and video from YouTube, SoundCloud, Bandcamp and about 1800 other sites. Sites change often, so keep it updated.', path: ytdlp, version: ytdlp ? await version(ytdlp) : null, install: 'Installs the official single-file yt-dlp into the app folder' },
    ffmpeg: { about: 'Converts, trims, tags and measures audio and video. Almost everything here (importing, the audio editor, covers, playing MIDI) uses it.', path: ffmpeg, version: ffmpeg ? (await version('ffmpeg', ['-version'], { first: true }))?.match(/version (\S+)/)?.[1] || 'yes' : null, install: 'sudo apt install ffmpeg' },
    shazamio: { about: 'Optional. Recognizes a song by listening to it (an unofficial Shazam client; it can break when Shazam changes).', path: fs.existsSync(path.join(PATHS.data, 'venv-shazam/bin/python')) ? path.join(PATHS.data, 'venv-shazam') : null, version: null, install: 'Unofficial Shazam for recognizing songs (optional, may break)' },
    fpcalc: { about: 'Chromaprint: makes a sound fingerprint of a song, so it can be recognized (AcoustID) and duplicates found by sound.', path: fpcalc, version: fpcalc ? (await version('fpcalc', ['-version']))?.match(/\d+(\.\d+)+/)?.[0] || 'yes' : null, install: 'sudo apt install libchromaprint-tools (needed to recognize songs)' },
  };
}

/** yt-dlp metadata (info.json) → our tags. */
function metaFromInfo(info) {
  const artist = info.artist || info.artists?.join(' / ') || info.creator || (info.channel || info.uploader || '').replace(/\s*-\s*Topic$/i, '');
  let title = info.track || cleanTitle(info.title);
  let a = artist;
  if (!info.track && / [-–] /.test(title)) {
    const [x, ...rest] = title.split(/ [-–] /);
    a = x.trim();
    title = rest.join(' - ').trim();
  }
  return {
    title,
    artist: a,
    album: info.album || undefined,
    albumartist: info.album_artist || undefined,
    year: info.release_year || (info.upload_date ? Number(info.upload_date.slice(0, 4)) : undefined),
    track: info.track_number || info.playlist_index || undefined,
    genre: info.genre ? [info.genre] : undefined,
    comment: info.webpage_url,
    website: info.webpage_url,
  };
}

export function start({ input, profileId, autoImport, video, userId, extra = {} }) {
  const d = settings.get('downloads');
  const conv = settings.get('convert');
  const src = extra.source ? SOURCES.find((s) => s.id === extra.source) || detectSource(input) : detectSource(input);
  const work = path.join(PATHS.inbox, `dl-${Date.now()}`);
  fs.mkdirSync(work, { recursive: true });
  const title = `${src.label}: ${String(input).slice(0, 80)}`;
  return jobs.start(
    'download',
    title,
    async (ctx) => {
      ctx.log(`Source: ${src.label} (${src.tool})`);
      const env = { ...process.env, PYTHONUNBUFFERED: '1' };
      let seen = 0;
      // What people see while it runs: the step, which song, and progress over the whole job.
      const st = { total: 0, item: 1, pct: 0, name: '', failed: 0, phase: 'Looking up the link…' };
      const show = () => {
        const of = st.total > 1 ? `${st.item} of ${st.total}` : '';
        const what = [st.phase, of, st.name && `“${st.name.slice(0, 70)}”`, st.pct > 0 && st.pct < 100 ? `${Math.round(st.pct)}%` : ''].filter(Boolean).join(' · ');
        const extra = [seen && `${seen} done`, st.failed && `${st.failed} failed`].filter(Boolean).join(', ');
        const text = extra ? `${what} (${extra})` : what;
        const overall = st.total ? (st.item - 1 + st.pct / 100) / st.total : st.pct / 100;
        // One update, and only when something changed (yt-dlp prints many lines a second).
        if (text === st.lastText && Math.abs(overall - (st.lastP || 0)) < 0.01) return;
        st.lastText = text;
        st.lastP = overall;
        ctx.progress(Math.min(0.97, Math.max(0, overall)), text);
      };
      show();
      const ids = [];
      // Ingest files as soon as each one finishes, like spotify-dl's autosave.
      const pick = async () => {
        const files = (await fsp.readdir(work)).filter((f) => !/\.(part|ytdl|json|jpg|webp|png|temp|tmp|lrc)$/i.test(f) && !f.startsWith('.'));
        for (const f of files) {
          const full = path.join(work, f);
          const infoFile = full.replace(/\.[^.]+$/, '.info.json');
          let meta = {};
          if (fs.existsSync(infoFile)) {
            try {
              meta = metaFromInfo(JSON.parse(fs.readFileSync(infoFile, 'utf8')));
            } catch {}
          }
          const thumb = ['.jpg', '.webp', '.png'].map((e) => full.replace(/\.[^.]+$/, e)).find((x) => fs.existsSync(x));
          try {
            const id = await ingest(full, { source: src.id, sourceUrl: meta.website || input, name: f, jobId: ctx.id, profileId, userId, ctx, meta });
            if (thumb) {
              const { setCover } = await import('./inbox.js');
              setCover(id, fs.readFileSync(thumb), `image/${path.extname(thumb).slice(1).replace('jpg', 'jpeg')}`, src.id);
              fs.rmSync(thumb, { force: true });
            }
            fs.rmSync(infoFile, { force: true });
            ids.push(id);
            seen++;
            show();
          } catch (e) {
            ctx.log(`! ${f}: ${e.message}`);
            fs.rmSync(full, { force: true });
          }
        }
      };
      const watcher = setInterval(() => pick().catch(() => {}), 4000);
      const jar = cookies.open(); // a private copy of the YouTube cookies for this run
      try {
        if (src.tool === 'spotdl') {
          const fmt = ['mp3', 'flac', 'ogg', 'opus', 'm4a', 'wav'].includes(conv.format) ? conv.format : 'mp3';
          // spotDL wants "audio|spotify"; accept the other order too.
          let target = String(input).trim();
          if (src.id === 'pair') {
            const [x, y] = target.split('|').map((t) => t.trim());
            target = /spotify/i.test(x) ? `${y}|${x}` : `${x}|${y}`;
          }
          // Run inside the download folder with a plain file name: spotDL "cleans" every part
          // of an output path and drops leading dots, which turned our data folder
          // (".master-music-manager") into a new folder inside the music library.
          const base = (query, providers) => {
            const args = ['download', ...[].concat(query).map((q) => (String(q).startsWith('-') ? ` ${q}` : q)), '--output', '{artists} - {title}.{output-ext}', '--format', fmt, '--threads', String(proxies.gentle() ? 1 : d.threads || 2), '--audio', ...providers, '--search-query', d.searchQuery || '{artist} - {title}', '--print-errors'];
            if (fmt === 'mp3') args.push('--bitrate', conv.mp3Mode === 'cbr' ? `${conv.bitrate}k` : 'disable');
            if (!d.filterResults) args.push('--dont-filter-results');
            if (jar.file) args.push('--cookie-file', jar.file);
            if (d.extraArgs) args.push(...d.extraArgs.split(/\s+/).filter(Boolean));
            return args;
          };
          const failedTracks = new Set();
          const onData = (out) => {
            for (const line of String(out).split(/\r?\n/)) {
              // spotDL: "Found 12 songs", "Downloaded "Artist - Title"", "3/12 complete", errors.
              const found = line.match(/Found (\d+) songs?/i);
              if (found) Object.assign(st, { total: Number(found[1]), phase: 'Downloading' });
              const got = line.match(/Downloaded "([^"]+)"/i);
              if (got) Object.assign(st, { name: got[1], phase: 'Downloading', item: Math.min(st.item + 1, st.total || st.item + 1) });
              const m = line.match(/(\d+)\/(\d+)\s+complete/i);
              if (m) Object.assign(st, { item: Math.min(Number(m[1]) + 1, Number(m[2])), total: Number(m[2]), pct: 0 });
              // "MetadataError": the audio was saved, only spotDL's own tagging failed. We read and fix the tags
              // ourselves on import, so searching these again somewhere else would only download them twice.
              const bad = line.match(/(https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]+)\s+-\s+(\w*Error)/);
              if (bad && bad[2] !== 'MetadataError') failedTracks.add(bad[1]);
              if (/^(AudioProviderError|LookupError|DownloaderError)|No results found/i.test(line.trim())) st.failed++;
            }
            show();
          };
          const providers = String(d.providers || 'youtube-music youtube').split(/\s+/).filter(Boolean);
          let sproxy = proxies.pick('spotdl');
          const stried = [];
          for (;;) {
            let blockedNow = false;
            await ctx.run(d.spotdlBin || 'spotdl', [...base(target, providers), ...proxies.args('spotdl', sproxy)], { env: { ...env, ...proxies.env(sproxy) }, cwd: work, allowFail: true, onData: (o) => { if (proxies.blocked(o)) blockedNow = true; onData(o); } });
            if (!blockedNow || !sproxy || ids.length || stried.length >= 3) break;
            stried.push(sproxy);
            proxies.markBad(sproxy);
            const next = proxies.pick('spotdl', stried);
            if (!next) break;
            ctx.log(`Blocked through ${proxies.mask(sproxy)}; trying another proxy`);
            sproxy = next;
          }
          // Everything possible: songs that failed get one more try from other places.
          if (failedTracks.size) {
            const retry = [...failedTracks];
            const more = ['youtube', 'youtube-music', 'piped', 'soundcloud', 'bandcamp'].filter((p) => !providers.includes(p));
            ctx.log(`Trying the ${retry.length} that failed again, from ${more.join(', ')}…`);
            Object.assign(st, { phase: `Trying ${retry.length} again from other places`, pct: 0, name: '' });
            const failedBefore = st.failed;
            st.failed = 0;
            failedTracks.clear();
            await ctx.run(d.spotdlBin || 'spotdl', [...base(retry, more), ...proxies.args('spotdl', sproxy)], { env: { ...env, ...proxies.env(sproxy) }, cwd: work, allowFail: true, onData });
            // What still failed after the second try.
            st.failed = Math.min(failedBefore, failedTracks.size || st.failed);
          }
        } else {
          const isSearch = src.id === 'search' || src.id === 'apple';
          const target = isSearch ? `https://music.youtube.com/search?q=${encodeURIComponent(src.id === 'apple' ? await appleToQuery(input) : input)}` : String(input).trim();
          const wantVideo = video ?? (conv.animatedCovers && !isSearch); // any site that has the video, not only YouTube
          const args = [
            '--no-colors', '--newline', '--ignore-errors', '--no-overwrites', '--write-info-json', '--write-thumbnail', '--convert-thumbnails', 'jpg',
            '-o', path.join(work, '%(playlist_index&{} - |)s%(artist,uploader|Unknown)s - %(track,title)s [%(id)s].%(ext)s'),
            '-f', wantVideo ? 'bv*[height<=1080]+ba/b' : 'ba/b', '--merge-output-format', 'mkv',
          ];
          if (isSearch) args.push('--playlist-items', '1');
          if (jar.file) args.push('--cookies', jar.file);
          if (d.extraArgs) args.push(...d.extraArgs.split(/\s+/).filter(Boolean));
          args.push('--', target); // whatever was typed is an address to read, never an option
          // Through a proxy when one is set; if the site blocks us (429, "not a bot"), the next proxy gets a try.
          let proxy = proxies.pick('ytdlp');
          const tried = [];
          for (;;) {
            let blockedNow = false;
            await ctx.run(d.ytdlpBin || 'yt-dlp', [...proxies.args('ytdlp', proxy), ...args], {
            env: { ...env, ...proxies.env(proxy) },
            allowFail: true,
            onData: (s) => {
              if (proxies.blocked(s)) blockedNow = true;
              for (const line of s.split(/\r?\n/)) {
                const item = line.match(/Downloading item (\d+) of (\d+)/);
                if (item) Object.assign(st, { item: Number(item[1]), total: Number(item[2]), pct: 0, name: '', phase: 'Downloading' });
                const dest = line.match(/\[download\] Destination: (.+)$/);
                if (dest) Object.assign(st, { name: path.basename(dest[1]).replace(/ \[[\w-]{6,}\]\.[^.]+$/, '').replace(/\.[^.]+$/, ''), phase: 'Downloading' });
                const pct = line.match(/\[download\]\s+([\d.]+)%/);
                if (pct) Object.assign(st, { pct: Number(pct[1]), phase: 'Downloading' });
                if (/\[(ExtractAudio|Merger|FixupM4a|VideoConvertor|ThumbnailsConvertor)\]/.test(line)) Object.assign(st, { phase: 'Converting', pct: 0 });
                if (/^\[(youtube|soundcloud|bandcamp|generic|\w+)\]\s.*(Downloading (webpage|API JSON|playlist|tv client)|Extracting URL)/i.test(line) && st.pct === 0) st.phase = st.total ? st.phase : 'Looking up the link…';
                if (/^ERROR:/.test(line)) st.failed++;
              }
              show();
            },
          });
            if (!blockedNow || !proxy || ids.length || tried.length >= 3) break;
            tried.push(proxy);
            proxies.markBad(proxy);
            const next = proxies.pick('ytdlp', tried);
            if (!next) break;
            ctx.log(`Blocked through ${proxies.mask(proxy)}; trying another proxy`);
            proxy = next;
            st.failed = 0;
          }
        }
      } finally {
        jar.close();
        clearInterval(watcher);
      }
      Object.assign(st, { phase: 'Checking the files', pct: 0, name: '' });
      show();
      await pick();
      fs.rmSync(work, { recursive: true, force: true });
      // No downloader knew this page: look through it for audio and video it links to or embeds.
      if (!ids.length && src.id === 'web') {
        const found = await scanPage(String(input).trim()).catch(() => null);
        if (found) {
          ctx.log(`No downloader knew this page, so its own audio and video files were taken (${found.items.length} found)`);
          const res = await jobs.wait(fromPage(found, { url: String(input).trim(), profileId, userId }));
          if (res.status !== 'done') throw new Error(res.error || 'Nothing could be fetched from that page');
          return { count: found.items.length, failed: 0, waiting: true };
        }
      }
      if (!ids.length) throw new Error(st.failed ? `Nothing could be downloaded (${st.failed} failed). Open the details to see why.` : 'Nothing was downloaded. Open the details to see why.');
      audit(userId, 'download', { source: src.id, count: ids.length });
      if (autoImport ?? !d.reviewBeforeImport) {
        const p = getProfile(profileId);
        if (p?.local_path) {
          const imp = importItems(ids, { profileId, userId });
          ctx.log(`Importing straight away (job ${imp})`);
          ctx.detail(`Putting ${ids.length} ${ids.length === 1 ? 'song' : 'songs'} into your library…`);
          await jobs.wait(imp);
          return { items: ids, count: ids.length, failed: st.failed, imported: true };
        } else ctx.log('Waiting in the inbox: pick a library to import into.');
      } else ctx.log('Waiting in the inbox for you to check the details.');
      return { items: ids, count: ids.length, failed: st.failed, waiting: true };
    },
    { userId },
  );
}

async function appleToQuery(url) {
  // Apple Music pages carry the song in their title.
  try {
    const html = await fetch(url, { signal: AbortSignal.timeout(10000) }).then((r) => r.text());
    const t = html.match(/<title>(.*?)<\/title>/i)?.[1] || '';
    return t.replace(/ on Apple Music.*$/i, '').replace(/^(.*?) by (.*)$/, '$2 - $1').replace(/&amp;/g, '&');
  } catch {
    return url;
  }
}

async function installTool(name, ctx) {
  if (name === 'ytdlp') {
    const url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
    ctx.log(`Downloading ${url}`);
    const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const file = path.join(BIN_DIR, 'yt-dlp');
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()), { mode: 0o755 });
    settings.set('downloads', { ytdlpBin: file });
    ctx.log(`Installed to ${file}`);
    return { path: file };
  }
  if (name === 'spotdl') {
    for (const [bin, args] of [
      ['pipx', ['install', '--force', 'spotdl']],
      ['python3', ['-m', 'pip', 'install', '--user', '--upgrade', 'spotdl']],
      ['python3', ['-m', 'pip', 'install', '--user', '--upgrade', '--break-system-packages', 'spotdl']],
    ]) {
      try {
        await ctx.run(bin, args);
        const p = await which('spotdl');
        if (p) {
          settings.set('downloads', { spotdlBin: p });
          ctx.log('Fetching FFmpeg for spotDL if needed…');
          await ctx.run(p, ['--download-ffmpeg'], { allowFail: true });
          return { path: p };
        }
      } catch (e) {
        ctx.log(`${bin}: ${e.message}`);
      }
    }
    throw new Error('Could not install spotDL. Install pipx (sudo apt install pipx) and try again.');
  }
  if (name === 'shazamio') {
    // Its own virtual environment, so it never touches the system's Python.
    const venv = path.join(PATHS.data, 'venv-shazam');
    await ctx.run('python3', ['-m', 'venv', venv]);
    await ctx.run(path.join(venv, 'bin/pip'), ['install', '--upgrade', 'shazamio']);
    return { path: venv };
  }
  if (name === 'fpcalc') {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    const url = `https://github.com/acoustid/chromaprint/releases/download/v1.5.1/chromaprint-fpcalc-1.5.1-linux-${arch}.tar.gz`;
    ctx.log(`Downloading ${url}`);
    const tmp = path.join(PATHS.cache, 'fpcalc.tgz');
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    await ctx.run('tar', ['-xzf', tmp, '-C', PATHS.cache]);
    const dir = fs.readdirSync(PATHS.cache).find((d) => d.startsWith('chromaprint-fpcalc'));
    fs.copyFileSync(path.join(PATHS.cache, dir, 'fpcalc'), path.join(BIN_DIR, 'fpcalc'));
    fs.chmodSync(path.join(BIN_DIR, 'fpcalc'), 0o755);
    return { path: path.join(BIN_DIR, 'fpcalc') };
  }
  throw new Error('Unknown tool');
}

// ---- is there a newer version? (admins) ----
const versionOf = (s) => String(s || '').match(/\d+(\.\d+)+/)?.[0] || null;
const newer = (a, b) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const fetchJson = async (url) => (await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'MasterMusicManager' }, signal: AbortSignal.timeout(12000) })).json();
let updateCache = null;
const sh = (cmd, args) => new Promise((r) => execFile(cmd, args, { timeout: 20000 }, (e, out) => r(e ? '' : String(out))));
/** What the system's package manager has for a package (apt: Debian, Ubuntu, Proxmox), as of its last package-list refresh. */
async function systemPackage(pkg) {
  const out = await sh('apt-cache', ['policy', pkg]);
  const installed = out.match(/Installed:\s*(\S+)/)?.[1];
  const candidate = out.match(/Candidate:\s*(\S+)/)?.[1];
  if (!installed || installed === '(none)' || !candidate || candidate === '(none)') return null;
  return { installed, candidate, update: candidate !== installed, command: `sudo apt install --only-upgrade ${pkg}` };
}
const highest = (list) => list.reduce((a, b) => (!a || newer(b, a) ? b : a), null);

/** Installed against latest for the tools this app can update itself. FFmpeg and Chromaprint come from the system's package manager. */
export async function toolUpdates({ refresh = false } = {}) {
  if (!settings.online()) return { offline: true, tools: {} };
  if (updateCache && !refresh && Date.now() - updateCache.at < 6 * 3600_000) return updateCache.value;
  const t = await tools();
  const venvPy = path.join(PATHS.data, 'venv-shazam/bin/python');
  const checks = {
    ytdlp: { installed: versionOf(t.ytdlp.version), latest: async () => versionOf((await fetchJson('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest')).tag_name), url: 'https://github.com/yt-dlp/yt-dlp/releases' },
    spotdl: { installed: versionOf(t.spotdl.version), latest: async () => versionOf((await fetchJson('https://pypi.org/pypi/spotdl/json')).info?.version), url: 'https://pypi.org/project/spotdl/' },
    // These come from the system's packages, so the app can't update them itself: it says what the system offers and what upstream has.
    ffmpeg: {
      installed: versionOf(t.ffmpeg.version),
      latest: async () => highest((await fetchJson('https://api.github.com/repos/FFmpeg/FFmpeg/tags?per_page=100')).map((x) => x.name.match(/^n(\d+\.\d+(?:\.\d+)?)$/)?.[1]).filter(Boolean)),
      url: 'https://ffmpeg.org/download.html',
      pkg: 'ffmpeg',
    },
    fpcalc: {
      installed: versionOf(t.fpcalc.version),
      latest: async () => versionOf((await fetchJson('https://api.github.com/repos/acoustid/chromaprint/releases/latest')).tag_name),
      url: 'https://github.com/acoustid/chromaprint/releases',
      pkg: 'libchromaprint-tools',
    },
    shazamio: {
      installed: fs.existsSync(venvPy) ? versionOf(await new Promise((r) => execFile(venvPy, ['-m', 'pip', 'show', 'shazamio'], { timeout: 20000 }, (e, out) => r(e ? '' : out.match(/Version:\s*(\S+)/)?.[1])))) : null,
      latest: async () => versionOf((await fetchJson('https://pypi.org/pypi/shazamio/json')).info?.version),
      url: 'https://pypi.org/project/shazamio/',
    },
  };
  const out = {};
  await Promise.all(
    Object.entries(checks).map(async ([name, c]) => {
      if (!c.installed && !(name === 'shazamio' ? t.shazamio.path : t[name].path)) return; // not installed: nothing to update
      try {
        const latest = await c.latest();
        const system = c.pkg ? await systemPackage(c.pkg) : null;
        // For system packages "outdated" means: your system already offers a newer one (a command away), not just that upstream moved on.
        const outdated = c.pkg ? Boolean(system?.update) : Boolean(c.installed && latest && newer(latest, c.installed));
        out[name] = { installed: c.installed, latest, outdated, url: c.url, ...(c.pkg ? { system, upstreamNewer: Boolean(c.installed && latest && newer(latest, c.installed)) } : {}) };
      } catch (e) {
        out[name] = { installed: c.installed, error: 'Couldn’t reach the version server', url: c.url };
      }
    }),
  );
  const value = { checkedAt: Date.now(), tools: out };
  updateCache = { at: Date.now(), value };
  return value;
}

/** A video or GIF from a link (a file, a video site, or a page with a video on it), kept for choosing a clip from it. */
async function fetchClip(url, userId) {
  const dir = fs.mkdtempSync(path.join(PATHS.uploads, 'clip-'));
  const direct = /\.(mp4|m4v|webm|mkv|mov|gif|webp|avi)(\?|#|$)/i.test(url);
  let file = null;
  const grab = async (u) => {
    const r = await safeFetch(u, { maxBytes: 300 * 1024 * 1024, timeout: 300_000 }); // a few seconds are chosen from it, and it is held in memory
    file = path.join(dir, path.basename(r.name || 'clip.mp4').replace(/[^\w.-]+/g, '_'));
    fs.writeFileSync(file, r.body);
  };
  if (direct) await grab(url);
  else {
    const bin = settings.get('downloads').ytdlpBin || 'yt-dlp';
    await new Promise((res) => execFile(bin, [...proxies.args('ytdlp', proxies.pick('ytdlp')), '--no-playlist', '--no-warnings', '-f', 'bv*[height<=720]/b[height<=720]/b', '-o', path.join(dir, 'clip.%(ext)s'), url], { timeout: 300_000 }, () => res()));
    file = fs.readdirSync(dir).map((f) => path.join(dir, f)).find((f) => !/\.(part|ytdl|json)$/.test(f)) || null;
    if (!file) {
      // No downloader knows it: maybe the page has a video of its own.
      const found = await scanPage(url).catch(() => null);
      const v = found?.items.find((i) => i.kind === 'video');
      if (v) await grab(v.url);
    }
  }
  if (!file) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw httpError(422, 'No video could be found there');
  }
  return { uploadId: stash(file, { name: path.basename(file), userId }), name: path.basename(file) };
}

export function register(app) {
  app.post('/api/media/fetch-clip', requireUser, json(async (req) => {
    if (!settings.online()) throw httpError(403, 'Privacy mode is on: nothing is fetched from the internet');
    const url = str(req.body.url, 2000).trim();
    if (!/^https?:\/\//i.test(url)) throw httpError(400, 'Paste a link that starts with http');
    await checkUrl(url); // addresses inside the local network are refused, like everywhere else
    return fetchClip(url, req.user.id);
  }));
  app.get('/api/downloads/tools/updates', requireAdmin, json((req) => toolUpdates({ refresh: req.query.refresh === '1' })));
  app.get('/api/downloads/sources', requireUser, json(() => SOURCES.map(({ match: _m, ...s }) => s)));
  app.get('/api/downloads/tools', requireUser, json(() => tools()));
  app.post(
    '/api/downloads/detect',
    requireUser,
    json((req) => {
      const s = detectSource(req.body.input || '');
      return { id: s.id, label: s.label, tool: s.tool, hint: s.hint };
    }),
  );
  app.post(
    '/api/downloads',
    requireUser,
    json((req) => {
      if (!settings.online()) throw httpError(403, 'Privacy mode is on: downloading from the internet is off');
      const inputs = (Array.isArray(req.body.inputs) ? req.body.inputs : String(req.body.input || '').split(/\n+/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 200);
      if (!inputs.length) throw httpError(400, 'Paste a link or a song name');
      const profileId = str(req.body.profileId, 64) || null;
      if (profileId && !canUse(req.user, getProfile(profileId))) throw httpError(403, 'Not yours');
      const ids = inputs.map((input) => start({ input, profileId, autoImport: req.body.autoImport === undefined ? undefined : bool(req.body.autoImport), video: req.body.video === undefined ? undefined : bool(req.body.video), userId: req.user.id, extra: { source: req.body.source } }));
      return { jobs: ids };
    }),
  );
  app.post(
    '/api/downloads/tools/:name/install',
    requireAdmin,
    json((req) => {
      if (!settings.online()) throw httpError(403, 'Privacy mode is on');
      return { job: jobs.start('install', `Install ${req.params.name}`, (ctx) => installTool(req.params.name, ctx), { userId: req.user.id }) };
    }),
  );
  app.post(
    '/api/downloads/tools/:name/update',
    requireAdmin,
    json((req) => {
      const d = settings.get('downloads');
      const name = req.params.name;
      return {
        job: jobs.start('install', `Update ${name}`, async (ctx) => {
          if (name === 'ytdlp') {
            const r = await ctx.run(d.ytdlpBin || 'yt-dlp', ['-U'], { allowFail: true });
            if (r.code !== 0) return installTool('ytdlp', ctx);
            return {};
          }
          if (name === 'spotdl') return installTool('spotdl', ctx);
          if (name === 'shazamio') return installTool('shazamio', ctx);
          throw new Error('Unknown tool');
        }),
      };
    }),
  );
  void db;
}
