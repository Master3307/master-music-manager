#!/usr/bin/env node
// Fetches the free-licensed music the public demo starts from: node scripts/demo-seed.mjs <folder>
// Kevin MacLeod (incompetech.com), CC BY 4.0. The credits go next to the files (CREDITS.txt) and in the demo's notice.
import fs from 'node:fs';
import path from 'node:path';

const TRACKS = ['Carefree', 'Sneaky Snitch', 'Monkeys Spinning Monkeys', 'Fluffing a Duck', 'Wallpaper', 'Local Forecast - Elevator', 'Investigations', 'Newer Wave'];
const out = path.resolve(process.argv[2] || 'demo-seed');
const dir = path.join(out, 'library', 'Kevin MacLeod', 'Royalty Free Collection');
fs.mkdirSync(dir, { recursive: true });
for (const t of TRACKS) {
  const file = path.join(dir, `${t}.mp3`);
  if (fs.existsSync(file) && fs.statSync(file).size > 100_000) continue;
  let res;
  for (let i = 0; i < 3 && !res; i++) res = await fetch(`https://incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(t)}.mp3`, { signal: AbortSignal.timeout(120_000) }).catch(() => null); // a slow first address is retried
  if (!res?.ok) { console.error(`${t}: HTTP ${res?.status ?? 'no answer'}, skipped`); continue; }
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log(`✓ ${t}`);
}
fs.writeFileSync(path.join(out, 'library', 'CREDITS.txt'), `Music by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 License, http://creativecommons.org/licenses/by/4.0/\n`);
fs.writeFileSync(path.join(out, '.demo'), '');
