// MIDI endpoints: the soundfonts (everyone lists and picks; only an admin uploads or removes) and the editor.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { requireUser } from './auth.js';
import { httpError, json } from './lib/http.js';
import { audit } from './db.js';
import * as jobs from './jobs.js';
import * as lib from './library/index.js';
import { profileOf } from './library/routes.js';
import * as midi from './midi.js';

const MAX_SF = 600 * 1024 * 1024;

export function register(app) {
  app.get('/api/midi/soundfonts', requireUser, json(async () => ({ soundfonts: midi.soundfontList(), downloadable: midi.downloadable(), default: midi.soundfont()?.id || null, player: await available('fluidsynth') })));

  // The body is streamed to a file (soundfonts are big), the size capped and the first bytes checked before it is kept.
  app.put('/api/midi/soundfonts', requireUser, (req, res, next) => {
    let target;
    try {
      target = midi.customPath(String(req.query.name || ''));
    } catch (e) {
      return next(e);
    }
    const tmp = `${target}.part`;
    const out = fs.createWriteStream(tmp);
    let size = 0;
    let head = Buffer.alloc(0);
    const fail = (e) => {
      out.destroy();
      fs.rmSync(tmp, { force: true });
      next(e);
    };
    req.on('data', (c) => {
      size += c.length;
      if (head.length < 12) head = Buffer.concat([head, c]).subarray(0, 12);
      if (size > MAX_SF) {
        req.destroy();
        fail(httpError(413, 'A soundfont can be 600 MB at most'));
      }
    });
    req.on('error', fail);
    req.pipe(out);
    out.on('finish', () => {
      if (!midi.isSoundfont(head)) return fail(httpError(400, 'That is not a soundfont (.sf2 / .sf3)'));
      fs.renameSync(tmp, target);
      audit(req.user.id, 'midi.soundfont.add', { name: path.basename(target), size });
      res.json({ ok: true, soundfonts: midi.soundfontList() });
    });
  });
  // A free soundfont from the internet, with a progress bar (admins).
  app.post(
    '/api/midi/soundfonts/download',
    requireUser,
    json((req) => {
      const d = midi.DOWNLOADABLE.find((x) => x.id === String(req.body.id));
      if (!d) throw httpError(404, 'No such soundfont to download');
      audit(req.user.id, 'midi.soundfont.download', { id: d.id });
      return { job: jobs.start('system', `Downloading the ${d.name} soundfont`, async (ctx) => {
        ctx.log(`Downloading ${d.name} (${Math.round(d.size / 1048576)} MB)…`);
        const r = await midi.downloadSoundfont(d.id, (f) => ctx.progress(f, `${Math.round(f * 100)}%`));
        ctx.log(`Saved as ${r.file}`);
        return r;
      }, { userId: req.user.id }) };
    }),
  );
  app.delete(
    '/api/midi/soundfonts/:name',
    requireUser,
    json(async (req) => {
      midi.removeSoundfont(req.params.name);
      audit(req.user.id, 'midi.soundfont.remove', { name: req.params.name });
      return { ok: true, soundfonts: midi.soundfontList() };
    }),
  );

  const track = (req) => {
    const p = profileOf(req);
    const t = lib.byId(p.id, req.params.id);
    if (!t || !midi.isMidi(t.path)) throw httpError(404, 'Not a MIDI song');
    return { p, t, abs: lib.absPath(p, t.path) };
  };
  // What the editor needs: tracks, notes (in ticks), instruments.
  app.get(
    '/api/p/:pid/midi/:id',
    requireUser,
    json(async (req) => {
      const { abs } = track(req);
      const buf = fs.readFileSync(abs);
      const a = midi.analyse(buf);
      return { ...a, ...midi.notesOf(buf) };
    }),
  );
  // Changes to the file. `copy` keeps the original and adds the result next to it; otherwise the file is replaced
  // (with a restore point, so Undo is in the song's history).
  app.post(
    '/api/p/:pid/midi/:id/edit',
    requireUser,
    json(async (req) => {
      const { p, t, abs } = track(req);
      const ops = req.body.ops;
      if (!Array.isArray(ops) || !ops.length || ops.length > 20000) throw httpError(400, 'Send the changes to make');
      const out = midi.edit(fs.readFileSync(abs), ops);
      if (req.body.copy) {
        const ext = path.extname(abs);
        let dest = abs.replace(new RegExp(`${ext}$`), ` (edit)${ext}`);
        for (let i = 2; fs.existsSync(dest); i++) dest = abs.replace(new RegExp(`${ext}$`), ` (edit ${i})${ext}`);
        midi.writeAtomic(dest, out);
        const fresh = await lib.rescanFile(p, path.relative(p.local_path, dest));
        audit(req.user.id, 'midi.edit', { path: t.path, copy: true });
        return { ok: true, track: fresh };
      }
      lib.createRestorePoint(p, t, 'Before MIDI edit');
      midi.writeAtomic(abs, out);
      const fresh = await lib.rescanFile(p, t.path);
      audit(req.user.id, 'midi.edit', { path: t.path, ops: ops.length });
      return { ok: true, track: fresh };
    }),
  );
}

const available = (bin) => new Promise((r) => execFile(bin, ['--version'], { timeout: 3000 }, (e) => r(!e)));
