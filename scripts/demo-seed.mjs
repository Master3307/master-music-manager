#!/usr/bin/env node
// Builds what the public demo starts from: node scripts/demo-seed.mjs <folder>
// Downloads the free-licensed music once (Kevin MacLeod, incompetech.com, CC BY 4.0) into <folder>/raw, then (re)builds
// <folder>/library from demo/catalog.json with ffmpeg: tags, embedded covers, lyrics, and a few songs that are missing
// data on purpose. <folder>/trashed holds files the demo puts into the trash when it starts.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = path.join(ROOT, 'demo');
const cat = JSON.parse(fs.readFileSync(path.join(DEMO, 'catalog.json'), 'utf8'));
const out = path.resolve(process.argv[2] || 'demo-seed');
const raw = path.join(out, 'raw');
fs.mkdirSync(raw, { recursive: true });

const names = new Set([...cat.tracks.map((t) => t.src), ...cat.unsorted.map((t) => t.from), ...cat.trashed.map((t) => t.from)]);
for (const t of names) {
  const file = path.join(raw, `${t}.mp3`);
  if (fs.existsSync(file) && fs.statSync(file).size > 100_000) continue;
  let res;
  for (let i = 0; i < 3 && !res?.ok; i++) res = await fetch(`https://incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(t)}.mp3`, { signal: AbortSignal.timeout(180_000) }).catch(() => null); // a slow first address is retried
  if (!res?.ok) { console.error(`${t}: HTTP ${res?.status ?? 'no answer'}, skipped`); continue; }
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log(`✓ ${t}`);
}

const lrc = (name) => (name ? fs.readFileSync(path.join(DEMO, 'lyrics', `${name}.lrc`), 'utf8') : '');
const plain = (text) => text.replace(/^\[[^\]]*\]/gm, '').trim();
const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
const meta = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '').flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);

fs.rmSync(path.join(out, 'library'), { recursive: true, force: true });
fs.rmSync(path.join(out, 'trashed'), { recursive: true, force: true });
const lib = path.join(out, 'library');
for (const t of cat.tracks) {
  const src = path.join(raw, `${t.src}.mp3`);
  if (!fs.existsSync(src)) continue;
  const dir = path.join(lib, cat.artist, t.album);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${String(t.n).padStart(2, '0')} ${t.src}.mp3`);
  const text = lrc(t.lyrics);
  ff(['-i', src, '-i', path.join(DEMO, 'covers', `${t.cover}.jpg`), '-map', '0:a', '-map', '1', '-c', 'copy', '-id3v2_version', '3', '-map_metadata', '-1',
    ...meta({ title: t.src.replace('Local Forecast - Elevator', 'Local Forecast (Elevator)'), artist: cat.artist, album_artist: cat.artist, album: t.album, track: `${t.n}/${cat.tracks.filter((x) => x.album === t.album).length}`, disc: '1/1', date: t.year, genre: t.genre, lyrics: plain(text) }),
    '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', file]);
  if (text) fs.writeFileSync(file.replace(/\.mp3$/, '.lrc'), text);
}
// Songs with missing tags, if the catalog lists any (none for now: the demo has nothing that looks broken).
const unsorted = path.join(lib, 'Unsorted');
if (cat.unsorted.length) fs.mkdirSync(unsorted, { recursive: true });
for (const u of cat.unsorted) {
  const src = path.join(raw, `${u.from}.mp3`);
  if (fs.existsSync(src)) ff(['-ss', '20', '-t', '40', '-i', src, '-map', '0:a', '-c', 'copy', '-map_metadata', '-1', '-write_id3v1', '0', '-write_id3v2', '0', ...(Object.keys(u.tags).length ? ['-id3v2_version', '3', '-write_id3v2', '1', ...meta(u.tags)] : []), path.join(unsorted, u.file)]);
}
const trashed = path.join(out, 'trashed');
fs.mkdirSync(trashed, { recursive: true });
for (const u of cat.trashed) {
  const src = path.join(raw, `${u.from}.mp3`);
  if (fs.existsSync(src)) ff(['-ss', '5', '-t', '25', '-i', src, '-map', '0:a', '-c', 'copy', '-map_metadata', '-1', '-id3v2_version', '3', ...meta(u.tags), path.join(trashed, u.file)]);
}
fs.writeFileSync(path.join(lib, 'CREDITS.txt'), 'Music by Kevin MacLeod (incompetech.com), licensed under Creative Commons: By Attribution 4.0 License, http://creativecommons.org/licenses/by/4.0/\n');
fs.writeFileSync(path.join(out, '.demo'), '');
console.log(`Seed ready in ${out}`);
