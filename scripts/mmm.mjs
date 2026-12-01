#!/usr/bin/env node
// mmm: Master Music Manager from the terminal. `mmm help` lists everything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
import { fetchReleases, installVersion, cmpVer, STEPS, run as runCmd, pnpmCmd } from '../server/src/updater.js';
import * as F from '../server/src/features.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
// Read .env like the server does.
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {}
const PORT = Number(env.MMM_PORT || 4545);
const DATA = env.MMM_DATA_DIR || (process.getuid?.() === 0 ? '/var/lib/master-music-manager' : path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'master-music-manager'));
const BASE = `http://127.0.0.1:${PORT}`;
const c = { dim: (s) => `\x1b[2m${s}\x1b[0m`, ok: (s) => `\x1b[32m${s}\x1b[0m`, bad: (s) => `\x1b[31m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m`, acc: (s) => `\x1b[35m${s}\x1b[0m` };
const [cmd = 'help', ...args] = process.argv.slice(2);
const flag = (f) => args.includes(f);

function token() {
  try {
    return fs.readFileSync(path.join(DATA, 'cli.token'), 'utf8').trim();
  } catch {
    return null;
  }
}
async function api(p, { method = 'GET', body } = {}) {
  const t = token();
  const r = await fetch(`${BASE}/api/${p}`, {
    method,
    headers: { 'X-MMM': '1', ...(t ? { 'X-MMM-CLI': t } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = r.headers.get('content-type') || '';
  const data = type.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data;
}
async function running() {
  try {
    return await api('health');
  } catch {
    return null;
  }
}
const systemd = () => {
  for (const [scope, file] of [['system', '/etc/systemd/system/master-music-manager.service'], ['user', path.join(os.homedir(), '.config/systemd/user/master-music-manager.service')]])
    if (fs.existsSync(file)) return scope;
  return null;
};
const sc = (scope, ...a) => spawnSync('systemctl', [...(scope === 'user' ? ['--user'] : []), ...a], { stdio: 'inherit' });

// ---- progress in the terminal ----
const TTY = process.stdout.isTTY;
/** "<--------        > 52%  Step 4 of 6 · Installing what it needs": redrawn in place on a terminal, one line per step otherwise. */
function makeBar() {
  let last = '';
  const width = Math.max(16, Math.min(36, (process.stdout.columns || 80) - 48));
  return {
    draw(pct, label) {
      const n = Math.max(0, Math.min(1, pct));
      const fill = Math.round(n * width);
      const line = `${c.dim('<')}${c.acc('-'.repeat(fill))}${' '.repeat(width - fill)}${c.dim('>')} ${String(Math.round(n * 100)).padStart(3)}%  ${label}`; // "<-------      > 52%"; the width follows the terminal
      if (TTY) process.stdout.write(`\r\x1b[2K${line}`);
      else if (label !== last) console.log(`${String(Math.round(n * 100)).padStart(3)}%  ${label}`);
      last = label;
    },
    done(msg) {
      if (TTY) process.stdout.write('\r\x1b[2K');
      if (msg) console.log(msg);
    },
    log(line) {
      if (TTY) process.stdout.write('\r\x1b[2K');
      console.log(c.dim(`  ${line}`));
    },
  };
}
async function ask(question) {
  if (!process.stdin.isTTY) return '';
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(question);
  rl.close();
  return a.trim();
}
const printNotes = (r) => console.log(r.notes.split('\n').filter((l) => l.trim() && !/^#{1,2}\s/.test(l)).map((l) => (/^###\s/.test(l) ? c.acc(`  ${l.replace(/^###\s+/, '')}`) : `  ${l.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*]/g, '')}`)).join('\n'));
async function waitJob(id) {
  let last = '';
  const bar = makeBar();
  for (;;) {
    const j = await api(`jobs/${id}?tail=20000`);
    const out = j.log.slice(last.length);
    if (j.kind === 'update') {
      for (const l of out.split('\n').filter(Boolean)) if (flag('-v')) bar.log(l);
      bar.draw(j.progress || 0, j.detail || 'Working');
    } else if (out) process.stdout.write(c.dim(out));
    last = j.log;
    if (!['queued', 'running'].includes(j.status)) {
      bar.done(j.status === 'done' ? c.ok('✓ done') : c.bad(`✗ ${j.status}: ${j.error || ''}`));
      return j;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
}
function lanIps() {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}

const commands = {
  async help() {
    console.log(`${c.b('Master Music Manager')} ${c.dim(`(${ROOT})`)}

  ${c.acc('mmm status')}            is it running, version, addresses
  ${c.acc('mmm start')}             start it (in this terminal, or the service)
  ${c.acc('mmm stop')} / ${c.acc('restart')}    stop / restart the service
  ${c.acc('mmm logs')} [-f]         show the log (-f keeps following)
  ${c.acc('mmm update')} [version]  install the newest version (or any other: it asks first), with a progress bar
  ${c.acc('mmm versions')} / ${c.acc('changelog')} [v]   every version / what changed in one
  ${c.acc('mmm proxy')} …           send downloads through a proxy (set / test / off / server / guide)
  ${c.acc('mmm features')} …        take features out (their code is deleted) or put them back: list / off / on / preset
  ${c.acc('mmm soundfont')}         download the free General MIDI soundfont (for MIDI files)
  ${c.acc('mmm pin')} [v] / ${c.acc('unpin')}  stay on a version (no update notices) / follow new ones again
  ${c.acc('mmm scan')} [--full]     read every library folder again
  ${c.acc('mmm jobs')}              what's running
  ${c.acc('mmm backup')} <file>     save settings, accounts, playlists… (no music)
  ${c.acc('mmm password')} <user>   set a new password for someone
  ${c.acc('mmm open-login')}        turn "require logging in" off (if you locked yourself out)
  ${c.acc('mmm setup-code')}        the code for creating the first admin through the internet
  ${c.acc('mmm doctor')}            check FFmpeg, spotDL, yt-dlp, permissions, port
  ${c.acc('mmm tools')} [update]    helper programs: what is installed, what has a newer version (update: install them)
  ${c.acc('mmm duplicates')} [--merge]  find duplicate songs in every library (--merge: merge the identical ones)
  ${c.acc('mmm service')} on|off    start with the computer (systemd)
  ${c.acc('mmm setup')}             the terminal setup (port, folders, service)
  ${c.acc('mmm plugin')}            install, connect and enable the Navidrome plugin on this machine
  ${c.acc('mmm version')}`);
  },
  async 'setup-code'() {
    try {
      console.log(`Setup code: ${c.b(fs.readFileSync(path.join(DATA, 'setup-code'), 'utf8').trim())}`);
      console.log(c.dim('Type it on the "Almost ready" page to create the admin account from anywhere.'));
    } catch {
      console.log('There is no setup code: the admin account already exists (or the app has not started yet).');
    }
  },
  async version() {
    console.log(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  },
  async status() {
    const h = await running();
    const s = systemd();
    console.log(`${h ? c.ok('● running') : c.bad('○ not running')}  ${h ? `version ${h.version}` : ''}  ${s ? c.dim(`(${s} service)`) : c.dim('(no service)')}`);
    console.log(`  data: ${DATA}`);
    for (const ip of ['localhost', ...lanIps()]) console.log(`  open: http://${ip}:${PORT}`);
    if (h) {
      const jobs = await api('jobs?limit=10').catch(() => []);
      const live = jobs.filter((j) => ['queued', 'running'].includes(j.status));
      if (live.length) console.log(`  busy: ${live.map((j) => j.title).join(', ')}`);
    }
  },
  async start() {
    const s = systemd();
    if (s && !flag('--here')) return sc(s, 'start', 'master-music-manager');
    const child = spawn(process.execPath, [path.join(ROOT, 'server/src/index.js')], { stdio: 'inherit', cwd: ROOT, env });
    child.on('exit', (code) => process.exit(code ?? 0));
  },
  async stop() {
    const s = systemd();
    if (s) return sc(s, 'stop', 'master-music-manager');
    console.log('No service is installed; stop it with Ctrl C where it runs.');
  },
  async restart() {
    const s = systemd();
    if (s) return sc(s, 'restart', 'master-music-manager');
    await api('restart', { method: 'POST' });
    console.log('Restarting…');
  },
  async logs() {
    const s = systemd();
    if (s) return spawnSync('journalctl', [...(s === 'user' ? ['--user'] : []), '-u', 'master-music-manager', flag('-f') ? '-f' : '-n200', '--no-pager'], { stdio: 'inherit' });
    spawnSync('tail', [flag('-f') ? '-f' : '-n200', path.join(DATA, 'logs/mmm.log')], { stdio: 'inherit' });
  },
  async update() {
    const want = args.find((a) => /^v?\d+\.\d+\.\d+$/.test(a))?.replace(/^v/, '');
    const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    if (env.MMM_DOCKER) throw new Error('This copy runs in a container: pull the image you want (docker compose pull) instead.');
    if (env.MMM_MANAGED && !env.MMM_ALLOW_INAPP_UPDATE) throw new Error(`This copy is looked after by ${env.MMM_MANAGED}: type “update” in the container's console.`);
    let list = [];
    try { list = await fetchReleases(); } catch (e) { if (!want) throw new Error(`Couldn't get the versions from GitHub: ${e.message}`); }
    const target = want || list[0]?.version;
    if (!target) throw new Error('No version found.');
    if (cmpVer(target, current) === 0) return console.log(c.ok(`✓ ${current} is installed already.`));
    const down = cmpVer(target, current) < 0;
    if (!flag('--yes') && !flag('-y')) {
      if (down) {
        console.log(c.bad(c.b(`Going back from ${current} to ${target} is riskier than updating.`)));
        console.log('  A newer version may have changed your database or settings in ways an older one cannot read.\n  A copy of your data is saved first, but things can still break.');
        if ((await ask(`Type ${c.b('yes')} to go back to ${target}: `)).toLowerCase() !== 'yes') return console.log('Nothing changed.');
      } else {
        console.log(`${c.b(`What is new since ${current}:`)}`);
        for (const r of list.filter((x) => cmpVer(x.version, current) > 0 && cmpVer(x.version, target) <= 0).slice(0, 5)) { console.log(c.acc(`\n${r.version}`)); printNotes(r); }
        console.log('');
        const a = await ask(`Install ${c.b(target)}? [Y/n] `);
        if (a && !/^y/i.test(a)) return console.log('Nothing changed.');
      }
    }
    const pin = flag('--pin');
    if (await running()) {
      const r = await api('update', { method: 'POST', body: { version: target, downgrade: down, pin, unpin: true } });
      const j = await waitJob(r.job);
      if (j.status === 'done') console.log(c.ok(`Restarting into ${target}… check with: mmm status`));
      return;
    }
    // Not running: do it here, with the same steps.
    const bar = makeBar();
    const r = await installVersion({
      root: ROOT,
      dataDir: DATA,
      version: target,
      backup: async () => {
        const db = path.join(DATA, 'mmm.sqlite');
        if (!fs.existsSync(db)) return null;
        const dir = path.join(DATA, 'backups');
        fs.mkdirSync(dir, { recursive: true });
        const dest = path.join(dir, `pre-update-${current}-${Date.now()}.sqlite`);
        fs.copyFileSync(db, dest); // the app is off: a plain copy is a safe copy
        return dest;
      },
      log: (l) => flag('-v') && bar.log(l), // the build's own chatter only with -v
      step: (n, label, f) => bar.draw(f, `Step ${n} of ${STEPS.length} · ${label}`),
    });
    bar.done(c.ok(`✓ ${r.from} → ${r.to}${r.backup ? c.dim(`  (data saved to ${r.backup})`) : ''}`));
    console.log(`Start it with: ${c.acc('mmm start')}`);
  },
  async soundfont() {
    const id = args.find((a) => !a.startsWith('-')) || 'generaluser';
    if (await running()) {
      const r = await api('midi/soundfonts/download', { method: 'POST', body: { id } });
      return waitJob(r.job);
    }
    // Not running: download here, into the same folder the app reads from.
    const midi = await import('../server/src/midi.js');
    const bar = makeBar();
    const r = await midi.downloadSoundfont(id, (f) => bar.draw(f, 'Downloading the soundfont'));
    bar.done(c.ok(`✓ ${r.file} (${Math.round(r.size / 1048576)} MB)`));
  },
  async proxy() {
    const sub = args[0] || 'status';
    const show = (cfg) => {
      console.log(cfg.proxies.length ? cfg.proxies.map((u, i) => `  ${i + 1}. ${u}`).join('\n') : '  (none: downloads connect directly)');
      console.log(c.dim(`  used for: ${cfg.tools.join(', ')} · ${cfg.mode === 'failover' ? 'the first one, the others if it is blocked' : 'taking turns'} · gentle mode ${cfg.gentle ? 'on' : 'off'}`));
    };
    if (sub === 'server') {
      // Make this machine a SOCKS5 proxy (for the one that runs the app to use).
      const r = spawnSync('bash', [path.join(ROOT, 'scripts/proxy-server.sh'), ...args.slice(1)], { stdio: 'inherit' });
      if (r.status) process.exit(r.status);
      return;
    }
    if (sub === 'vpn') {
      // Use a WireGuard VPN (Mullvad …) for downloads only: mmm proxy vpn --wg file.conf [--mullvad-socks]
      const r = spawnSync('bash', [path.join(ROOT, 'scripts/vpn-proxy.sh'), ...args.slice(1)], { stdio: 'inherit' });
      if (r.status) process.exit(r.status);
      return;
    }
    if (sub === 'guide') return console.log(fs.readFileSync(path.join(ROOT, 'docs/proxy.md'), 'utf8'));
    if (!(await running())) throw new Error('Start it first (mmm start): the proxies are kept in its settings.');
    const cur = await api('downloads/proxy');
    if (sub === 'status') return show(cur);
    if (sub === 'set') {
      const urls = args.slice(1).filter((a) => !a.startsWith('-'));
      if (!urls.length) throw new Error('Give it a proxy: mmm proxy set socks5://host:1080  (several are allowed)');
      const r = await api('downloads/proxy', { method: 'PUT', body: { proxies: urls, tools: cur.tools, mode: flag('--failover') ? 'failover' : cur.mode, gentle: flag('--gentle') || cur.gentle } });
      console.log(c.ok('✓ Saved')); return show(r);
    }
    if (sub === 'off') {
      await api('downloads/proxy', { method: 'PUT', body: { proxies: [], tools: cur.tools, mode: cur.mode, gentle: cur.gentle } });
      return console.log(c.ok('✓ Downloads connect directly again.'));
    }
    if (sub === 'test') {
      const r = await api('downloads/proxy/test', { method: 'POST', body: { index: Number(args[1] || 1) - 1 } });
      console.log(`${c.ok('✓')} ${r.proxy} answered in ${r.ms} ms. Sites see ${c.b(r.via)}${r.direct ? ` instead of ${r.direct}` : ''}${r.same ? c.bad('  (the same address: it changes nothing)') : ''}`);
      return;
    }
    throw new Error('mmm proxy [status | set <url…> [--gentle] [--failover] | off | test [n] | server [--port 1080] | vpn --wg <file> | guide]');
  },
  async features() {
    const sub = args[0] || 'list';
    const reg = F.readRegistry(ROOT);
    const state = F.readState(DATA);
    const ids = args.slice(1).filter((a) => !a.startsWith('-'));
    if (sub === 'list') {
      const rows = F.describe({ root: ROOT, dataDir: DATA });
      if (flag('--plain')) return console.log(rows.map((r) => `${r.id}\t${r.name}\t${r.on ? 'on' : 'off'}`).join('\n'));
      let g = '';
      for (const r of rows) {
        if (r.group !== g) console.log(`\n${c.b(r.group)}`);
        g = r.group;
        console.log(`  ${r.on ? c.ok('●') : c.dim('○')} ${r.id.padEnd(18)} ${r.name}${r.on ? '' : c.dim('  (removed)')}  ${c.dim(r.bytes ? `${(r.bytes / 1024).toFixed(0)} KB` : '')}`);
      }
      return console.log(c.dim('\nTake out: mmm features off <id…>   Put back: mmm features on <id…>   Choices: mmm features preset lean|everything'));
    }
    let change;
    if (sub === 'off') change = { disable: ids };
    else if (sub === 'on') change = { enable: ids };
    else if (sub === 'all') change = { enable: state.disabled };
    else if (sub === 'preset') {
      const want = F.presetIds(reg, ids[0] || '');
      if (!want) throw new Error(`Choices: ${Object.keys(F.PRESETS).join(', ')}`);
      change = { disable: want.filter((id) => !state.disabled.includes(id)), enable: state.disabled.filter((id) => !want.includes(id)) };
    } else throw new Error('mmm features [list | off <id…> | on <id…> | all | preset <name>] [--no-build]');
    const bad = [...(change.disable || []), ...(change.enable || [])].filter((id) => !reg.features.some((f) => f.id === id));
    if (bad.length) throw new Error(`No such feature: ${bad.join(', ')} (mmm features list)`);
    const plan = F.planChange(reg, state, change);
    if (!plan.goingOff.length && !plan.goingOn.length) return console.log('Nothing to change.');
    console.log(`${plan.goingOff.length ? `Taking out: ${plan.goingOff.join(', ')}. ` : ''}${plan.goingOn.length ? `Putting back: ${plan.goingOn.join(', ')}.` : ''}`);
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    const bar = makeBar();
    bar.draw(0.1, 'Fetching what comes back');
    await F.restoreFiles({ root: ROOT, ids: plan.goingOn, version });
    bar.draw(0.3, 'Taking out what goes');
    F.writeState(DATA, plan.state);
    F.applyState({ root: ROOT, dataDir: DATA });
    if (!flag('--no-build') && fs.existsSync(path.join(ROOT, 'node_modules/.bin/vite'))) {
      bar.draw(0.4, 'Building the web app without it');
      const [pm, pre] = await pnpmCmd(ROOT);
      await runCmd(pm, [...pre, 'build'], { cwd: ROOT });
    }
    bar.done(c.ok('✓ Done.') + ' Restart it to use the change: mmm restart');
  },
  async versions() {
    const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    for (const r of await fetchReleases()) console.log(`${r.version === current ? c.ok('●') : ' '} ${c.b(r.version.padEnd(8))} ${c.dim(String(r.date).slice(0, 10))}${r.version === current ? c.ok('  installed') : cmpVer(r.version, current) > 0 ? c.acc('  newer') : ''}`);
    console.log(c.dim('\nSee what changed: mmm changelog <version>   Install one: mmm update <version>'));
  },
  async changelog() {
    const list = await fetchReleases();
    const v = args.find((a) => /^v?\d+\.\d+\.\d+$/.test(a))?.replace(/^v/, '') || list[0]?.version;
    const r = list.find((x) => x.version === v);
    if (!r) throw new Error(`No release ${v}`);
    console.log(`${c.b(r.version)} ${c.dim(String(r.date).slice(0, 10))}`);
    printNotes(r);
    console.log(c.dim(`\n${r.url}`));
  },
  async pin() {
    const v = args.find((a) => /^v?\d+\.\d+\.\d+$/.test(a))?.replace(/^v/, '') || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    if (!(await running())) throw new Error('Start it first (mmm start): the choice is kept in its settings.');
    await api('update/pin', { method: 'POST', body: { version: v } });
    console.log(c.ok(`✓ Held at ${v}: no update notices. Lift it with: mmm unpin`));
  },
  async unpin() {
    if (!(await running())) throw new Error('Start it first (mmm start): the choice is kept in its settings.');
    await api('update/pin', { method: 'POST', body: { version: null } });
    console.log(c.ok('✓ Following new versions again.'));
  },
  async scan() {
    const profiles = await api('profiles');
    for (const p of profiles.filter((x) => x.localPath)) {
      console.log(c.b(`${p.name}: ${p.localPath}`));
      const r = await api(`p/${p.id}/scan`, { method: 'POST', body: { full: flag('--full') } });
      await waitJob(r.job);
    }
  },
  async jobs() {
    for (const j of await api('jobs?limit=20')) console.log(`${j.status.padEnd(9)} ${new Date(j.created_at).toLocaleString().padEnd(22)} ${j.title}`);
  },
  async backup() {
    const out = args[0] || `mmm-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const t = token();
    const r = await fetch(`${BASE}/api/backup/export`, { method: 'POST', headers: { 'X-MMM': '1', 'X-MMM-CLI': t, 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    console.log(c.ok(`Saved ${out}`));
  },
  async password() {
    const user = args[0];
    if (!user) throw new Error('Usage: mmm password <username>');
    const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout });
    const pw = await rl.question('New password (8+ characters): ');
    rl.close();
    if (pw.length < 8) throw new Error('Too short');
    process.env.MMM_DATA_DIR = DATA;
    const { db } = await import('../server/src/db.js');
    const { hashPassword } = await import('../server/src/lib/crypto.js');
    const r = db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(await hashPassword(pw), user);
    if (!r.changes) throw new Error(`No user called ${user}`);
    db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(user);
    console.log(c.ok(`New password set for ${user}.`));
  },
  async 'open-login'() {
    process.env.MMM_DATA_DIR = DATA;
    const settings = await import('../server/src/settings.js');
    settings.set('auth', { required: false });
    console.log(c.ok('Logging in is no longer required. Restart: mmm restart'));
  },
  async doctor() {
    const check = (name, ok, hint) => console.log(`${ok ? c.ok('✓') : c.bad('✗')} ${name}${ok ? '' : c.dim(`  → ${hint}`)}`);
    const has = (b) => {
      try {
        execFileSync('sh', ['-c', `command -v ${b}`], { stdio: 'pipe' });
        return true;
      } catch {
        return false;
      }
    };
    check(`Node ${process.version}`, Number(process.versions.node.split('.')[0]) >= 22, 'Node 22 or newer is needed');
    check('FFmpeg', has('ffmpeg') && has('ffprobe'), 'sudo apt install ffmpeg');
    check('yt-dlp (YouTube & co.)', has('yt-dlp') || fs.existsSync(path.join(DATA, 'bin/yt-dlp')), 'install it in the app: Add → Tools');
    check('spotDL (Spotify links)', has('spotdl'), 'pipx install spotdl');
    check('fpcalc (recognize songs)', has('fpcalc') || fs.existsSync(path.join(DATA, 'bin/fpcalc')), 'sudo apt install libchromaprint-tools');
    check('FluidSynth (play MIDI files)', has('fluidsynth'), 'sudo apt install fluidsynth fluid-soundfont-gm');
    check('bsdtar or 7z (archives)', has('bsdtar') || has('7z'), 'sudo apt install libarchive-tools');
    check('Web app built', fs.existsSync(path.join(ROOT, 'web/dist/index.html')), 'pnpm build');
    try {
      fs.accessSync(DATA, fs.constants.W_OK);
      check(`Data folder writable (${DATA})`, true);
    } catch {
      check(`Data folder writable (${DATA})`, false, `sudo chown -R ${os.userInfo().username} ${DATA}`);
    }
    const h = await running();
    check(`Running on port ${PORT}`, Boolean(h), 'mmm start');
  },
  async tools() {
    const names = { spotdl: 'spotDL', ytdlp: 'yt-dlp', ffmpeg: 'FFmpeg', fpcalc: 'Chromaprint (fpcalc)', shazamio: 'Shazam (unofficial)' };
    const [t, u] = await Promise.all([api('downloads/tools'), api('downloads/tools/updates').catch(() => ({ tools: {} }))]);
    if (u.offline) console.log(c.dim('Privacy mode is on: newer versions are not looked up.'));
    const old = [];
    for (const [k, v] of Object.entries(t)) {
      const up = u.tools?.[k];
      const state = !v.path ? c.bad('not installed') : up?.outdated ? c.acc(`newer: ${up.latest}`) : up?.error ? c.dim('couldn’t check') : up ? c.ok('up to date') : '';
      console.log(`${v.path ? c.ok('✓') : c.bad('✗')} ${(names[k] || k).padEnd(22)} ${String(v.version || '').padEnd(14)} ${state}`);
      if (up?.outdated) old.push(k);
    }
    if (args[0] === 'update') {
      if (!old.length) return console.log(c.ok('Nothing to update.'));
      for (const k of old) {
        console.log(c.b(`Updating ${names[k] || k}…`));
        await waitJob((await api(`downloads/tools/${k}/update`, { method: 'POST' })).job);
      }
    } else if (old.length) console.log(c.dim('Update them with: mmm tools update'));
  },
  async duplicates() {
    const merge = flag('--merge');
    for (const p of (await api('profiles')).filter((x) => x.localPath)) {
      console.log(c.b(`${p.name}`));
      if (flag('--scan')) await waitJob((await api(`p/${p.id}/duplicates/scan`, { method: 'POST', body: { autoMerge: false } })).job);
      const groups = await api(`p/${p.id}/duplicates`);
      const exact = groups.filter((g) => g.kind === 'exact');
      const likely = groups.length - exact.length;
      console.log(`  ${exact.length} identical, ${likely} that look alike`);
      for (const g of groups.slice(0, 15)) console.log(`  ${g.kind === 'exact' ? c.ok('=') : c.dim('≈')} ${g.tracks[0].artist} – ${g.tracks[0].title} ${c.dim(`(${g.tracks.length} copies, ${g.score}%)`)}`);
      if (groups.length > 15) console.log(c.dim(`  … and ${groups.length - 15} more`));
      if (merge) {
        for (const g of exact) await api(`p/${p.id}/merge`, { method: 'POST', body: { keep: g.keep, remove: g.tracks.filter((t) => t.id !== g.keep).map((t) => t.id), fillTags: true, confirm: true } });
        console.log(exact.length ? c.ok(`  Merged ${exact.length} identical groups; the other copies are in the trash and can be put back.`) : c.dim('  Nothing identical to merge.'));
      } else if (exact.length) console.log(c.dim('  Merge the identical ones with: mmm duplicates --merge'));
    }
  },
  async service() {
    const on = (args[0] || 'on') !== 'off';
    const system = process.getuid?.() === 0;
    const file = system ? '/etc/systemd/system/master-music-manager.service' : path.join(os.homedir(), '.config/systemd/user/master-music-manager.service');
    const scope = system ? 'system' : 'user';
    if (!on) {
      sc(scope, 'disable', '--now', 'master-music-manager');
      fs.rmSync(file, { force: true });
      sc(scope, 'daemon-reload');
      return console.log(c.ok('Removed the service.'));
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `[Unit]\nDescription=Master Music Manager\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nWorkingDirectory=${ROOT}\nEnvironment=NODE_ENV=production\nEnvironment=MMM_PORT=${PORT}\nEnvironment=MMM_DATA_DIR=${DATA}\nExecStart=${process.execPath} ${path.join(ROOT, 'server/src/index.js')}\nRestart=always\nRestartSec=3\n\n[Install]\nWantedBy=${system ? 'multi-user.target' : 'default.target'}\n`,
    );
    sc(scope, 'daemon-reload');
    sc(scope, 'enable', '--now', 'master-music-manager');
    if (!system) spawnSync('loginctl', ['enable-linger', os.userInfo().username], { stdio: 'ignore' });
    console.log(c.ok(`Installed and started (${scope} service).`));
  },
  async setup() {
    spawnSync(process.execPath, [path.join(ROOT, 'scripts/setup.mjs'), ...args], { stdio: 'inherit' });
  },
  async plugin() {
    // Same script as the one-line install on other machines; here it is
    // connected right away with a fresh secret and this machine's address.
    const pass = [...args];
    if (!pass.includes('--url') && !pass.includes('--secret') && !flag('--file-only')) {
      if (!(await running())) throw new Error('Master Music Manager is not running here. Start it first (mmm status), or use --file-only.');
      const { secret } = await api('plugin/secret', { method: 'POST' });
      pass.push('--url', `http://localhost:${PORT}`, '--secret', secret);
    }
    const r = spawnSync('bash', [path.join(ROOT, 'scripts/install-plugin.sh'), ...pass.filter((a) => a !== '--file-only')], { stdio: 'inherit' });
    if (r.status) process.exit(r.status);
  },
};

const fn = commands[cmd];
if (!fn) {
  console.error(c.bad(`Unknown command: ${cmd}`));
  await commands.help();
  process.exit(1);
}
try {
  await fn();
} catch (e) {
  console.error(c.bad(e.message.includes('fetch failed') ? `Master Music Manager is not running on port ${PORT} (mmm start)` : e.message));
  process.exit(1);
}
