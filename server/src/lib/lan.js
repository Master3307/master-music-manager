import os from 'node:os';
import { PORT } from '../config.js';

/** The addresses this machine can be reached at from the home network. */
export function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  return out;
}
