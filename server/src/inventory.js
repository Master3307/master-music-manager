// "What is this project made of, and what is installed": the runtime, the programs it calls, the native modules, the
// soundfonts and the folders it keeps, each with a version, a place and a size. Admins can install the optional programs
// (where this server may install packages), and remove what the app itself put on this machine. Nothing is ever removed
// that came with the system or that the app did not add.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { PATHS, ROOT, VERSION } from './config.js';
import { audit } from './db.js';
import * as settings from './settings.js';
import * as jobs from './jobs.js';
import * as midi from './midi.js';
import { requireAdmin } from './auth.js';
import { httpError, json, str } from './lib/http.js';
import { sizeOf } from './storage.js';
import { installKind } from './updater.js';

const BIN_DIR = path.join(PATHS.data, 'bin');

const run = (cmd, args = [], timeout = 6000) =>
  new Promise((res) => execFile(cmd, args, { timeout, maxBuffer: 1024 * 1024 }, (e, out, err) => res(e ? null : `${out}${err}`.trim())));
const which = async (bin) => (bin ? (await run('sh', ['-c', `command -v ${JSON.stringify(bin)}`]))?.split('\n')[0] || null : null);
const first = (s, re) => s?.match(re)?.[1] || s?.match(re)?.[0] || null;

/** Packages (per package manager) behind each optional program. Only these can be installed from the page: nothing arbitrary. */
const PACKAGES = {
  fluidsynth: { apt: ['fluidsynth', 'fluid-soundfont-gm'], dnf: ['fluidsynth', 'fluid-soundfont-gm'], pacman: ['fluidsynth', 'soundfont-fluid'] },
  fpcalc: { apt: ['libchromaprint-tools'], dnf: ['chromaprint-tools'], pacman: ['chromaprint'] },
  archives: { apt: ['libarchive-tools', 'p7zip-full'], dnf: ['bsdtar', 'p7zip'], pacman: ['libarchive', '7zip'] },
  ffmpeg: { apt: ['ffmpeg'], dnf: ['ffmpeg'], pacman: ['ffmpeg'] },
};
const manager = async () => {
  for (const [bin, id] of [['apt-get', 'apt'], ['dnf', 'dnf'], ['pacman', 'pacman']]) if (await which(bin)) return id;
  return null;
};
const canInstallPackages = () => process.getuid?.() === 0 && !process.env.MMM_DOCKER;
const commandFor = (id, pm) => (pm && PACKAGES[id] ? { apt: 'sudo apt install', dnf: 'sudo dnf install', pacman: 'sudo pacman -S' }[pm] + ` ${PACKAGES[id][pm].join(' ')}` : null);

async function pkgSize(name) {
  try {
    return (await sizeOf(fs.realpathSync(path.join(ROOT, 'node_modules', name)))).bytes;
  } catch {
    return null;
  }
}
const pkgVersion = (name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
};

/** One row: { id, group, name, for, required, installed, version, path, bytes, how, canInstall, canRemove, removeNote } */
export async function inventory() {
  const d = settings.get('downloads');
  const pm = await manager();
  const rows = [];
  const add = (r) => rows.push({ required: false, canInstall: false, canRemove: false, ...r });
  const prog = async (id, { name, bins, args = ['-version'], re = /(\d+(?:\.\d+)+)/, why, group = 'Programs', required = false, pkg, remove }) => {
    let found = null;
    for (const b of [].concat(bins)) if ((found = await which(b))) break;
    const ver = found ? first(await run(found, args), re) : null;
    const bytes = found ? (() => { try { return fs.statSync(fs.realpathSync(found)).size; } catch { return null; } })() : null;
    const inData = found && path.resolve(found).startsWith(`${path.resolve(PATHS.data)}${path.sep}`);
    add({
      id, group, name, for: why, required, installed: Boolean(found), version: ver, path: found, bytes,
      how: !found && pkg ? commandFor(pkg, pm) : null,
      canInstall: !found && Boolean(pkg) && canInstallPackages() && Boolean(pm),
      canRemove: Boolean(found && inData && remove !== false),
      removeNote: found && !inData ? 'Installed by your system: remove it with your package manager.' : null,
    });
  };

  add({ id: 'app', group: 'Runtime', name: 'Master Music Manager', for: 'This app', required: true, installed: true, version: VERSION, path: ROOT, bytes: null, how: `${installKind(ROOT)} copy` });
  add({ id: 'node', group: 'Runtime', name: 'Node.js', for: 'Runs the server (22 or newer)', required: true, installed: true, version: process.versions.node, path: process.execPath, bytes: null });
  await prog('git', { name: 'git', bins: 'git', args: ['--version'], why: 'Updating a git copy', group: 'Runtime' });
  await prog('pnpm', { name: 'pnpm', bins: 'pnpm', args: ['--version'], why: 'Installing and building when updating', group: 'Runtime' });
  await prog('ffmpeg', { name: 'FFmpeg', bins: 'ffmpeg', args: ['-version'], re: /version (\S+)/, why: 'Reading, converting and editing audio', required: true, pkg: 'ffmpeg' });
  await prog('ffprobe', { name: 'FFprobe', bins: 'ffprobe', args: ['-version'], re: /version (\S+)/, why: 'Looking inside audio files', required: true, pkg: 'ffmpeg' });
  await prog('fluidsynth', { name: 'FluidSynth', bins: 'fluidsynth', args: ['--version'], re: /version (\S+)/i, why: 'Playing MIDI files', pkg: 'fluidsynth' });
  await prog('fpcalc', { name: 'Chromaprint (fpcalc)', bins: [d.fpcalcBin, path.join(BIN_DIR, 'fpcalc'), 'fpcalc'].filter(Boolean), why: 'Recognising songs from their sound', pkg: 'fpcalc' });
  await prog('7z', { name: '7-Zip', bins: ['7z', '7zz', '7za'], args: [], re: /(\d+\.\d+)/, why: 'Opening 7z and rar archives', pkg: 'archives', remove: false });
  await prog('bsdtar', { name: 'bsdtar (libarchive)', bins: 'bsdtar', args: ['--version'], re: /bsdtar (\S+)/, why: 'Opening more archive types', pkg: 'archives', remove: false });
  await prog('ytdlp', { name: 'yt-dlp', bins: [d.ytdlpBin, path.join(BIN_DIR, 'yt-dlp'), 'yt-dlp'].filter(Boolean), args: ['--version'], why: 'Downloading from YouTube and about 1800 sites', group: 'Downloaders' });
  await prog('spotdl', { name: 'spotDL', bins: [d.spotdlBin, 'spotdl'].filter(Boolean), args: ['--version'], why: 'Downloading from Spotify links', group: 'Downloaders' });
  const sh = path.join(PATHS.data, 'venv-shazam');
  add({ id: 'shazamio', group: 'Downloaders', name: 'Shazam (unofficial)', for: 'A second way to recognise songs', installed: fs.existsSync(path.join(sh, 'bin/python')), version: null, path: fs.existsSync(sh) ? sh : null, bytes: fs.existsSync(sh) ? (await sizeOf(sh)).bytes : null, canRemove: fs.existsSync(sh) });
  for (const s of midi.soundfonts()) add({ id: `sf:${s.kind}:${s.file}`, group: 'Soundfonts', name: s.name, for: s.kind === 'included' ? 'Came with this computer' : 'Added for everybody to use', installed: true, version: null, path: s.path, bytes: s.size, canRemove: s.kind === 'custom', removeNote: s.kind === 'included' ? 'Part of a system package.' : null });
  for (const d2 of midi.downloadable()) if (!d2.installed) add({ id: `sfget:${d2.id}`, group: 'Soundfonts', name: d2.name, for: d2.note, installed: false, version: null, path: null, bytes: d2.size, canInstall: true });
  for (const name of ['better-sqlite3', 'sharp', 'music-metadata', 'express', 'ws', 'archiver', 'tar', 'yauzl', 'otpauth', 'midi-file']) {
    add({ id: `npm:${name}`, group: 'Node modules', name, for: { 'better-sqlite3': 'The database', sharp: 'Pictures (logos, covers)', 'music-metadata': 'Reading tags', express: 'The web server', ws: 'Live updates', archiver: 'Zip and tar files', tar: 'Reading tar files', yauzl: 'Reading zip files', otpauth: 'Two-step login', 'midi-file': 'MIDI files' }[name], required: true, installed: Boolean(pkgVersion(name)), version: pkgVersion(name), path: null, bytes: await pkgSize(name) });
  }
  const [mods, dist] = await Promise.all([sizeOf(path.join(ROOT, 'node_modules')), sizeOf(path.join(ROOT, 'web/dist'))]);
  const [dataSize] = await Promise.all([sizeOf(PATHS.data)]);
  return {
    pm, canInstallPackages: canInstallPackages(), host: `${os.type()} ${os.release()} (${os.arch()})`,
    totals: { app: mods.bytes + dist.bytes, modules: mods.bytes, web: dist.bytes, data: dataSize.bytes },
    rows,
  };
}

// What can be installed or removed from the page.
async function installPackages(id, ctx) {
  const pm = await manager();
  const list = PACKAGES[id]?.[pm];
  if (!list) throw new Error('This system has no package manager the app knows (apt, dnf, pacman).');
  const cmd = { apt: ['apt-get', ['install', '-y', ...list]], dnf: ['dnf', ['install', '-y', ...list]], pacman: ['pacman', ['-S', '--noconfirm', '--needed', ...list]] }[pm];
  ctx.progress(0.1, `Installing ${list.join(', ')}`);
  if (pm === 'apt') await ctx.run('apt-get', ['update'], { allowFail: true });
  ctx.progress(0.3, `Installing ${list.join(', ')}`);
  await ctx.run(cmd[0], cmd[1]);
  return { installed: list };
}

export function register(app) {
  app.get('/api/storage/inventory', requireAdmin, json(() => inventory()));

  app.post('/api/storage/inventory/install', requireAdmin, json(async (req) => {
    const id = str(req.body.id, 40);
    audit(req.user.id, 'inventory.install', { id });
    if (id.startsWith('sfget:')) return { job: jobs.start('system', 'Downloading a soundfont', async (ctx) => midi.downloadSoundfont(id.slice(6), (f) => ctx.progress(f, `${Math.round(f * 100)}%`)), { userId: req.user.id }) };
    const key = { fluidsynth: 'fluidsynth', fpcalc: 'fpcalc', ffmpeg: 'ffmpeg', ffprobe: 'ffmpeg', '7z': 'archives', bsdtar: 'archives' }[id];
    if (!key) throw httpError(400, 'This one is installed from Downloads → Tools (yt-dlp, spotDL) or with its own button');
    if (!canInstallPackages()) throw httpError(409, `This server can't install packages itself. Run: ${commandFor(key, await manager()) || 'install it with your package manager'}`);
    return { job: jobs.start('install', `Installing ${key}`, (ctx) => installPackages(key, ctx), { userId: req.user.id }) };
  }));

  app.post('/api/storage/inventory/remove', requireAdmin, json(async (req) => {
    const id = str(req.body.id, 80);
    audit(req.user.id, 'inventory.remove', { id });
    if (id.startsWith('sf:custom:')) {
      midi.removeSoundfont(id.slice('sf:custom:'.length));
      return { ok: true };
    }
    const inData = (f) => f && path.resolve(f).startsWith(`${path.resolve(PATHS.data)}${path.sep}`);
    const d = settings.get('downloads');
    const target = { ytdlp: d.ytdlpBin, fpcalc: path.join(BIN_DIR, 'fpcalc'), shazamio: path.join(PATHS.data, 'venv-shazam') }[id];
    if (id === 'spotdl') {
      if (!(await run('pipx', ['uninstall', 'spotdl'], 30000))) throw httpError(409, 'spotDL was not installed with pipx here. Remove it the way it was installed (pip uninstall spotdl).');
      settings.set('downloads', { spotdlBin: '' });
      return { ok: true };
    }
    if (!target || !inData(target) || !fs.existsSync(target)) throw httpError(409, 'That was not put here by the app, so it is left alone. Remove it with your package manager.');
    await fsp.rm(target, { recursive: true, force: true });
    if (id === 'ytdlp') settings.set('downloads', { ytdlpBin: '' });
    return { ok: true };
  }));
}
