// MMM_DEMO=1: a public demo that starts from a clean slate every time. This is the first thing the server loads, before the
// database is opened: the data folder and the demo library are emptied, and the library is copied again from the seed
// (see scripts/demo-seed.mjs). Because the server also exits by itself every few hours, and the service manager starts it
// again, "reset every few hours" is just "start".
//
// A wipe is dangerous, so it only happens in folders that were made for the demo: each must contain a file called ".demo".
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PATHS } from './config.js';

export const DEMO = process.env.MMM_DEMO === '1';
export const DEMO_LIBRARY = path.resolve(process.env.MMM_DEMO_LIBRARY || path.join(DATA_DIR, '..', 'library'));
export const DEMO_SEED = process.env.MMM_DEMO_SEED ? path.resolve(process.env.MMM_DEMO_SEED) : null;

function empty(dir) {
  for (const e of fs.readdirSync(dir)) if (e !== '.demo') fs.rmSync(path.join(dir, e), { recursive: true, force: true });
}

if (DEMO) {
  for (const dir of [DATA_DIR, DEMO_LIBRARY]) {
    if (!fs.existsSync(path.join(dir, '.demo'))) {
      console.error(`Demo mode wipes its data folder on every start, so ${dir} must be made for it: create the folder and put an empty file called .demo inside (the demo installer does this).`);
      process.exit(1);
    }
    empty(dir);
  }
  for (const dir of Object.values(PATHS)) if (!path.extname(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o750 }); // config.js made these before the wipe
  if (DEMO_SEED && fs.existsSync(path.join(DEMO_SEED, 'library'))) fs.cpSync(path.join(DEMO_SEED, 'library'), DEMO_LIBRARY, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'demo-started'), String(Date.now()));
}
