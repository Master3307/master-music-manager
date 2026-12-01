// Installing a version of the app: the newest, an older one, or any other release. Used by the server (Settings → System) and by
// `mmm update` in a terminal, so both show the same steps. No imports from the rest of the app on purpose: it must work while the app is off.
//
// Steps (the bar follows them): 1 check · 2 back up the data · 3 download · 4 install what it needs · 5 build the web app · 6 restart (the caller).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as F from './features.js';

export const REPO = 'Master3307/master-music-manager';
export const STEPS = ['Checking', 'Backing up your data', 'Downloading', 'Installing what it needs', 'Building the app', 'Restarting'];

export const parseVer = (v) => String(v).replace(/^v/, '').split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
export function cmpVer(a, b) {
  const pa = parseVer(a);
  const pb = parseVer(b);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

/** Every release of the app (not the Navidrome plugin's), newest first: [{ version, tag, name, date, notes, url, prerelease }]. */
export async function fetchReleases({ prerelease = false } = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MasterMusicManager' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return (await r.json())
    .filter((x) => !x.draft && /^v\d+\.\d+\.\d+$/.test(x.tag_name) && (prerelease || !x.prerelease))
    .map((x) => ({ version: x.tag_name.slice(1), tag: x.tag_name, name: x.name, date: x.published_at, notes: x.body || '', url: x.html_url, prerelease: x.prerelease }))
    .sort((a, b) => cmpVer(b.version, a.version));
}

/** Where this copy came from: a git checkout (updated with git) or a plain folder (a downloaded archive). */
export const installKind = (root) => (fs.existsSync(path.join(root, '.git')) ? 'git' : 'archive');

/** Run a program, passing every line it prints to `onLine`. Resolves with the exit code's output; rejects on failure. */
export function run(cmd, args, { cwd, onLine, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, CI: '1', FORCE_COLOR: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let carry = '';
    const feed = (d) => {
      const text = carry + d.toString();
      const lines = text.split(/\r?\n|\r/);
      carry = lines.pop();
      for (const l of lines) {
        out += `${l}\n`;
        if (l.trim()) onLine?.(l);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (e) => reject(e.code === 'ENOENT' ? new Error(`${cmd} is not installed`) : e));
    child.on('close', (code) => {
      if (carry.trim()) onLine?.(carry);
      code === 0 ? resolve(out) : reject(Object.assign(new Error(`${cmd} ${args.join(' ')} failed (exit ${code})\n${out.split('\n').slice(-8).join('\n')}`), { code }));
    });
  });
}

const which = (bin) => new Promise((res) => run('sh', ['-c', `command -v ${bin}`]).then((o) => res(o.trim().split('\n')[0] || null), () => res(null)));

/** The package manager command: pnpm if it is there, else the one the project asks for through npx. */
export async function pnpmCmd(root) {
  const have = await which('pnpm');
  if (have) return [have, []];
  let want = 'pnpm';
  try {
    want = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).packageManager?.replace(/^pnpm@/, 'pnpm@').split('+')[0] || 'pnpm';
  } catch {}
  return ['npx', ['--yes', want.startsWith('pnpm@') ? want : 'pnpm']];
}

async function downloadArchive(root, tag, onLine, onProgress) {
  const url = `https://github.com/${REPO}/archive/refs/tags/${tag}.tar.gz`;
  onLine(`Downloading ${url}`);
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${tag}`);
  const total = Number(r.headers.get('content-length')) || 0;
  const tmp = path.join(os.tmpdir(), `mmm-${tag}-${process.pid}.tgz`);
  const out = fs.createWriteStream(tmp);
  let got = 0;
  for await (const chunk of r.body) {
    got += chunk.length;
    out.write(chunk);
    if (total) onProgress(got / total);
  }
  await new Promise((res) => out.end(res));
  await run('tar', ['-xzf', tmp, '-C', root, '--strip-components=1'], { onLine });
  fs.rmSync(tmp, { force: true });
}

/**
 * Put `version` in place of what is installed. Calls `step(n, label, fraction)` as it goes (fraction 0..1 of the whole job),
 * `log(line)` for details, and `backup()` (given by the caller: knows where the data is) before anything is changed.
 * If building fails, a git checkout goes back to the version it was on.
 */
export async function installVersion({ root, version, step = () => {}, log = () => {}, backup, dataDir }) {
  const tag = `v${String(version).replace(/^v/, '')}`;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`“${version}” is not a version number`);
  const kind = installKind(root);
  const from = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

  step(1, STEPS[0], 0.02);
  log(`Installed here: ${from} (${kind === 'git' ? 'a git copy' : 'a downloaded copy'}). Going to ${tag}.`);

  step(2, STEPS[1], 0.08);
  let saved = null;
  if (backup) {
    saved = await backup();
    log(saved ? `Your data was saved to ${saved}` : 'There was no database to save yet.');
  }

  step(3, `${STEPS[2]} ${tag}`, 0.15);
  let prev = null;
  if (kind === 'git') {
    prev = (await run('git', ['-C', root, 'rev-parse', 'HEAD'])).trim();
    // Files of features this install removed are put back for a moment, so that what git sees as "changed" is only what a person changed.
    if (dataDir) {
      const st = F.readState(dataDir);
      for (const f of F.readRegistry(root).features.filter((x) => st.disabled.includes(x.id))) for (const p of f.files || []) await run('git', ['-C', root, 'checkout', 'HEAD', '--', p]).catch(() => {});
    }
    if ((await run('git', ['-C', root, 'status', '--porcelain'])).trim()) {
      log('Local changes found; keeping them aside (git stash)');
      await run('git', ['-C', root, 'stash', 'push', '-u', '-m', `mmm-update-${Date.now()}`], { onLine: log });
    }
    try {
      await run('git', ['-C', root, 'fetch', '--force', `https://github.com/${REPO}.git`, `refs/tags/${tag}:refs/tags/${tag}`], { onLine: log });
      await run('git', ['-C', root, '-c', 'advice.detachedHead=false', 'checkout', '--detach', tag], { onLine: log });
      step(3, `${STEPS[2]} ${tag}`, 0.35);
    } catch (e) {
      log(`git couldn’t get ${tag} (${e.message.split('\n')[0]}); downloading it instead.`);
      await downloadArchive(root, tag, log, (f) => step(3, `${STEPS[2]} ${tag}`, 0.15 + f * 0.2));
    }
  } else {
    await downloadArchive(root, tag, log, (f) => step(3, `${STEPS[2]} ${tag}`, 0.15 + f * 0.2));
  }
  step(3, `${STEPS[2]} ${tag}`, 0.35);
  // What this install removed stays removed (and a feature the new version marks "off by default" starts out removed).
  if (dataDir) {
    const r = F.applyState({ root, dataDir, log });
    if (r.changed.length) log(`Left out, as chosen: ${r.changed.join(', ')}`);
  }

  const build = async () => {
    const [pm, pre] = await pnpmCmd(root);
    // pnpm prints "Packages: +189" and then "Progress: resolved 189, reused 0, downloaded 12, added 12": that is a real percentage.
    let total = 0;
    step(4, STEPS[3], 0.36);
    await run(pm, [...pre, 'install', '--frozen-lockfile', '--prod=false'], {
      cwd: root,
      onLine: (l) => {
        const t = l.match(/^Packages: \+(\d+)/);
        if (t) total = Number(t[1]);
        const a = l.match(/added (\d+)/);
        if (a && total) step(4, STEPS[3], 0.36 + Math.min(1, Number(a[1]) / total) * 0.44);
        else if (!/^Progress:/.test(l)) log(l);
      },
    });
    step(5, STEPS[4], 0.82);
    await run(pm, [...pre, 'build'], { cwd: root, onLine: log });
    step(5, STEPS[4], 0.97);
  };
  try {
    await build();
  } catch (e) {
    if (kind === 'git' && prev) {
      log(`That did not work (${e.message.split('\n')[0]}). Going back to ${from}…`);
      await run('git', ['-C', root, '-c', 'advice.detachedHead=false', 'checkout', '--detach', prev], { onLine: log }).catch(() => {});
      await build().catch(() => {});
    }
    throw e;
  }
  step(6, STEPS[5], 1);
  return { from, to: version.replace(/^v/, ''), backup: saved };
}
