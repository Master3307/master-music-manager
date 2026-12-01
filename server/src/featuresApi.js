// Settings → Features: what this install is made of, and taking features out (their code is deleted from the computer and the
// web app is built again without them) or putting them back (fetched again from the repo). The list is features/registry.json,
// what an install has removed is features.json in its data folder; both are handled by features.js.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, VERSION } from './config.js';
import * as F from './features.js';
import { enabledIds } from './featureLoader.js';
import { run, pnpmCmd } from './updater.js';
import * as jobs from './jobs.js';
import { audit } from './db.js';
import { requireUser, requireAdmin } from './auth.js';
import { httpError, json } from './lib/http.js';
import { restart } from './system.js';

let busy = false;
const canBuild = () => fs.existsSync(path.join(ROOT, 'node_modules/.bin/vite')) && fs.existsSync(path.join(ROOT, 'web/vite.config.js'));

/** The change itself, as a job with steps: restore what comes back, take out what goes, build the web app again, restart. */
async function applyChange(ctx, { disable, enable }) {
  busy = true;
  const reg = F.readRegistry(ROOT);
  const before = F.readState(DATA_DIR);
  const plan = F.planChange(reg, before, { disable, enable });
  const log = (l) => ctx.log(l);
  try {
    ctx.progress(0.05, 'Step 1 of 4 · Checking');
    ctx.log(`Taking out: ${plan.goingOff.join(', ') || 'nothing'}. Putting back: ${plan.goingOn.join(', ') || 'nothing'}.`);
    ctx.progress(0.1, 'Step 2 of 4 · Fetching what comes back');
    await F.restoreFiles({ root: ROOT, ids: plan.goingOn, version: VERSION, log });
    ctx.progress(0.25, 'Step 3 of 4 · Taking out what goes');
    F.writeState(DATA_DIR, plan.state);
    F.applyState({ root: ROOT, dataDir: DATA_DIR, log });
    if (canBuild()) {
      ctx.progress(0.35, 'Step 4 of 4 · Building the web app without it');
      const [pm, pre] = await pnpmCmd(ROOT);
      await run(pm, [...pre, 'build'], { cwd: ROOT, onLine: log });
    } else ctx.log('The web app cannot be built here (no build tools), so its code stays in the bundle; the features are off anyway.');
    ctx.progress(1, 'Restarting');
    setTimeout(() => restart(), 1500);
    return { restarting: true, removed: plan.goingOff, restored: plan.goingOn };
  } catch (e) {
    // Put everything back the way it was: a half-removed feature is worse than one that stayed.
    ctx.log(`That did not work (${e.message.split('\n')[0]}). Going back…`);
    try {
      F.writeState(DATA_DIR, before);
      await F.restoreFiles({ root: ROOT, ids: plan.goingOff, version: VERSION, log });
    } catch (e2) {
      ctx.log(`Going back failed too: ${e2.message}`);
    }
    throw e;
  } finally {
    busy = false;
  }
}

export function register(app) {
  // Which features are here (for the page: it hides what is not).
  app.get('/api/features', requireUser, json(() => ({ enabled: enabledIds() })));

  app.get('/api/features/manage', requireAdmin, json(() => {
    const reg = F.readRegistry(ROOT);
    return {
      features: F.describe({ root: ROOT, dataDir: DATA_DIR }),
      presets: Object.entries(F.PRESETS).map(([id, p]) => ({ id, name: p.name, description: p.description, disable: F.presetIds(reg, id) })),
      canBuild: canBuild(),
      version: VERSION,
    };
  }));

  app.post('/api/features/apply', requireAdmin, json((req) => {
    if (busy) throw httpError(409, 'A change is already running');
    const reg = F.readRegistry(ROOT);
    const known = new Set(reg.features.map((f) => f.id));
    const ids = (v) => (Array.isArray(v) ? v : []).map(String).filter((id) => known.has(id));
    let disable = ids(req.body.disable);
    let enable = ids(req.body.enable);
    if (req.body.preset) {
      const want = F.presetIds(reg, String(req.body.preset));
      if (!want) throw httpError(400, 'No such preset');
      const state = F.readState(DATA_DIR);
      disable = want.filter((id) => !state.disabled.includes(id));
      enable = state.disabled.filter((id) => !want.includes(id));
    }
    if (!disable.length && !enable.length) throw httpError(400, 'Nothing to change');
    audit(req.user.id, 'features.apply', { disable, enable });
    return { job: jobs.start('system', 'Changing the features', (ctx) => applyChange(ctx, { disable, enable }), { userId: req.user.id }) };
  }));
}
