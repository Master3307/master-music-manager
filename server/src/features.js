// Features that can be taken out of an install. The list (the index) is features/registry.json in the repo; what an install
// has removed is features.json in its data folder, which updates never touch. Taking a feature out deletes its files from the
// computer (a few of them are replaced by tiny stand-ins from features/stubs, so the rest of the app still starts), and
// putting it back fetches them again from the repo. Nothing in here imports the rest of the app: it also runs while the
// app is off (mmm features), and during an update.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const REPO = 'Master3307/master-music-manager';
const STATE_FILE = 'features.json';

export const readRegistry = (root) => {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(root, 'features/registry.json'), 'utf8'));
    return { schema: r.schema || 1, features: r.features || [] };
  } catch {
    return { schema: 1, features: [] };
  }
};
export const readState = (dataDir) => {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dataDir, STATE_FILE), 'utf8'));
    return { schema: 1, disabled: [], seen: [], removed: {}, history: [], ...s };
  } catch {
    return { schema: 1, disabled: [], seen: [], removed: {}, history: [] };
  }
};
export const writeState = (dataDir, s) => {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = path.join(dataDir, `${STATE_FILE}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ ...s, history: (s.history || []).slice(-50) }, null, 2));
  fs.renameSync(tmp, path.join(dataDir, STATE_FILE));
};

const byId = (reg) => new Map(reg.features.map((f) => [f.id, f]));

/**
 * What a new look at the registry changes in the state: a feature this install has never seen is on, unless the registry says it is
 * off by default (then it starts out removed). `seen` is what keeps a feature you switched on again from being switched off again.
 */
export function reconcile(reg, state) {
  const next = { ...state, disabled: [...state.disabled], seen: [...state.seen] };
  let changed = false;
  for (const f of reg.features) {
    if (next.seen.includes(f.id)) continue;
    next.seen.push(f.id);
    if (f.default === false && !next.disabled.includes(f.id)) next.disabled.push(f.id);
    changed = true;
  }
  return { state: next, changed };
}

/** Everything that has to go with `ids` when disabling (what needs them), or come with them when enabling (what they need). */
export function closure(reg, ids, mode) {
  const map = byId(reg);
  const out = new Set();
  const visit = (id) => {
    if (out.has(id) || !map.has(id)) return;
    out.add(id);
    for (const f of reg.features) {
      if (mode === 'disable' && (f.requires || []).includes(id)) visit(f.id);
    }
    if (mode === 'enable') for (const r of map.get(id).requires || []) visit(r);
  };
  ids.forEach(visit);
  return [...out];
}

const abs = (root, p) => path.join(root, p);
const sameFile = (a, b) => {
  try {
    return fs.readFileSync(a, 'utf8') === fs.readFileSync(b, 'utf8');
  } catch {
    return false;
  }
};

/** Is this feature's code on the computer? (Not true when its files are gone or replaced by stand-ins.) */
export function isPresent(root, f) {
  return (f.files || []).some((p) => fs.existsSync(abs(root, p)) && !(f.stubs?.[p] && sameFile(abs(root, p), abs(root, f.stubs[p]))));
}

export function bytesOf(root, f) {
  let n = 0;
  for (const p of f.files || []) {
    try {
      if (!(f.stubs?.[p] && sameFile(abs(root, p), abs(root, f.stubs[p])))) n += fs.statSync(abs(root, p)).size;
    } catch {}
  }
  return n;
}

function pruneEmpty(root, p) {
  let d = path.dirname(abs(root, p));
  while (d.startsWith(path.resolve(root) + path.sep)) {
    try {
      if (fs.readdirSync(d).length) break;
      fs.rmdirSync(d);
    } catch {
      break;
    }
    d = path.dirname(d);
  }
}

/** Take the files of the disabled features off the computer (idempotent). Returns the ids that actually lost files. */
export function applyState({ root, dataDir, log = () => {}, off = [] }) {
  const reg = readRegistry(root);
  if (!reg.features.length) return { changed: [], state: readState(dataDir) };
  const rec = reconcile(reg, readState(dataDir));
  let state = rec.state;
  // Asked for from outside (MMM_FEATURES_OFF, the installer's --without): those are out as well, and stay out.
  const known = new Set(reg.features.map((f) => f.id));
  for (const id of off) if (known.has(id) && !state.disabled.includes(id)) state = { ...state, disabled: [...state.disabled, id] };
  const map = byId(reg);
  // A feature whose files are all gone (deleted by hand, or a data folder moved to another copy of the app) cannot run: it counts as removed.
  for (const f of reg.features) if ((f.files || []).length && !state.disabled.includes(f.id) && !isPresent(root, f)) state = { ...state, disabled: [...state.disabled, f.id] };
  // What needs a disabled feature is disabled too (an update may have added such a feature).
  const all = closure(reg, state.disabled, 'disable');
  if (all.length !== state.disabled.length) state = { ...state, disabled: all };
  const changed = [];
  for (const id of state.disabled) {
    const f = map.get(id);
    if (!f) continue;
    const bytes = bytesOf(root, f);
    let touched = false;
    for (const p of f.files || []) {
      const file = abs(root, p);
      const stub = f.stubs?.[p];
      if (stub) {
        if (!sameFile(file, abs(root, stub))) {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.copyFileSync(abs(root, stub), file);
          touched = true;
        }
      } else if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
        pruneEmpty(root, p);
        touched = true;
      }
    }
    if (touched) {
      changed.push(id);
      state.removed = { ...state.removed, [id]: bytes || state.removed?.[id] || 0 };
      log(`Removed ${f.name}`);
    }
  }
  if (rec.changed || changed.length || state.disabled.length !== readState(dataDir).disabled.length || state.disabled.some((id) => !readState(dataDir).disabled.includes(id))) writeState(dataDir, state);
  return { changed, state };
}

const git = (root, ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Put the files of features back: from the git copy when there is one, else from the repo on GitHub (the installed version's tag, or master). */
export async function restoreFiles({ root, ids, version, log = () => {} }) {
  const reg = readRegistry(root);
  const map = byId(reg);
  const useGit = fs.existsSync(path.join(root, '.git'));
  const tag = version && version !== 'dev' ? `v${String(version).replace(/^v/, '')}` : 'master';
  for (const id of ids) {
    const f = map.get(id);
    if (!f) continue;
    log(`Putting back ${f.name}`);
    for (const p of f.files || []) {
      let ok = false;
      if (useGit) {
        try {
          git(root, 'checkout', 'HEAD', '--', p);
          ok = true;
        } catch {}
      }
      if (!ok) {
        const url = `https://raw.githubusercontent.com/${REPO}/${tag}/${p}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`Could not get ${p} (${r.status}) from ${url}`);
        fs.mkdirSync(path.dirname(abs(root, p)), { recursive: true });
        fs.writeFileSync(abs(root, p), Buffer.from(await r.arrayBuffer()));
      }
    }
  }
}

/** The state after switching: `disable` and `enable` are closed over what needs what. Nothing is touched on disk yet. */
export function planChange(reg, state, { disable = [], enable = [] }) {
  const off = new Set(state.disabled);
  const goingOn = closure(reg, enable, 'enable');
  const goingOff = closure(reg, disable, 'disable').filter((id) => !goingOn.includes(id));
  goingOn.forEach((id) => off.delete(id));
  goingOff.forEach((id) => off.add(id));
  return { state: { ...state, disabled: [...off], history: [...(state.history || []), ...goingOff.map((id) => ({ id, action: 'removed', at: Date.now() })), ...goingOn.map((id) => ({ id, action: 'restored', at: Date.now() }))] }, goingOn, goingOff };
}

/** The list for the page: every feature with whether it is on, what it needs, and how much space it takes (or took). */
export function describe({ root, dataDir }) {
  const reg = readRegistry(root);
  const state = readState(dataDir);
  return reg.features.map((f) => {
    const on = !state.disabled.includes(f.id);
    return { id: f.id, name: f.name, group: f.group, description: f.description, default: f.default !== false, since: f.since || null, requires: f.requires || [], on, bytes: on ? bytesOf(root, f) : state.removed?.[f.id] || 0, files: (f.files || []).length };
  });
}

/** Ready-made choices: all on (the default), or a lean set. */
export const PRESETS = {
  everything: { name: 'Everything', description: 'Every feature (the default).', disable: [] },
  lean: { name: 'Lean', description: 'The library, player, importing and editing. No sharing, radio extras, MIDI, linked instances, terminal or file sharing.', groups: ['Sharing', 'Radio', 'Server tools', 'Music extras'] },
};
export function presetIds(reg, name) {
  const p = PRESETS[name];
  if (!p) return null;
  if (p.disable) return p.disable;
  return reg.features.filter((f) => p.groups.includes(f.group)).map((f) => f.id);
}
