// The first thing the server loads: it takes the removed features' files off the computer (again, after an update, for instance)
// and then answers "is this feature here?" for the rest of start-up. See features.js and features/registry.json.
import { ROOT, DATA_DIR } from './config.js';
import * as F from './features.js';

// MMM_FEATURES_OFF=midi,terminal takes those out at start (containers, the Proxmox script); features.json keeps the choice from then on.
const applied = F.applyState({ root: ROOT, dataDir: DATA_DIR, off: String(process.env.MMM_FEATURES_OFF || '').split(/[\s,]+/).filter(Boolean) });
const off = new Set(applied.state.disabled);

/** Is this feature part of this install? */
export const has = (id) => !off.has(id);
/** Every feature that is here, for the page (ids). */
export const enabledIds = () => F.readRegistry(ROOT).features.map((f) => f.id).filter(has);
/** Import a module of a feature, or null when the feature was removed (its files are gone: nothing to import). */
export const load = (id, rel) => (has(id) ? import(rel) : Promise.resolve(null));
export const removedAtStart = applied.changed;
