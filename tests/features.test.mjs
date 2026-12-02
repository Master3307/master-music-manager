import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as F from '../server/src/features.js';

const make = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mmm-ft-'));
  const data = path.join(root, 'data');
  const w = (p, c) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), c); };
  w('a.js', 'real a'); w('b.js', 'real b'); w('sub/c.js', 'real c'); w('stubs/a.js', '// stand-in');
  const features = [
    { id: 'alpha', name: 'Alpha', group: 'G', files: ['a.js', 'sub/c.js'], stubs: { 'a.js': 'stubs/a.js' } },
    { id: 'beta', name: 'Beta', group: 'G', files: ['b.js'], requires: ['alpha'] },
    { id: 'gamma', name: 'Gamma', group: 'H', default: false, files: [] },
  ];
  w('features/registry.json', JSON.stringify({ schema: 1, features }));
  return { root, data, reg: { schema: 1, features } };
};

test('what needs a feature goes with it, and what it needs comes with it', () => {
  const { reg } = make();
  assert.deepEqual(F.closure(reg, ['alpha'], 'disable').sort(), ['alpha', 'beta']);
  assert.deepEqual(F.closure(reg, ['beta'], 'enable').sort(), ['alpha', 'beta']);
  assert.deepEqual(F.closure(reg, ['beta'], 'disable'), ['beta']);
});

test('removing deletes the files, stands in a stub where asked, and does nothing the second time', () => {
  const { root, data } = make();
  F.writeState(data, { disabled: ['alpha'], seen: ['alpha', 'beta', 'gamma'], removed: {}, history: [] });
  const r = F.applyState({ root, dataDir: data });
  assert.deepEqual(r.changed.sort(), ['alpha', 'beta']); // beta needs alpha
  assert.equal(fs.readFileSync(path.join(root, 'a.js'), 'utf8'), '// stand-in');
  assert.ok(!fs.existsSync(path.join(root, 'sub/c.js')) && !fs.existsSync(path.join(root, 'sub')), 'file and its empty folder are gone');
  assert.ok(!fs.existsSync(path.join(root, 'b.js')));
  assert.deepEqual(F.applyState({ root, dataDir: data }).changed, []);
  assert.ok(F.readState(data).removed.alpha > 0, 'the size it freed is remembered');
});

test('a feature that is off by default starts out removed, once; a later choice to keep it holds', () => {
  const { root, data } = make();
  let r = F.applyState({ root, dataDir: data });
  assert.deepEqual(F.readState(data).disabled, ['gamma']);
  assert.deepEqual(F.readState(data).seen.sort(), ['alpha', 'beta', 'gamma']);
  const s = F.readState(data);
  F.writeState(data, { ...s, disabled: [] }); // the person switched it on
  r = F.applyState({ root, dataDir: data });
  assert.deepEqual(F.readState(data).disabled, [], 'an update does not switch it off again');
});

test('features asked for from outside (MMM_FEATURES_OFF) are taken out and stay out', () => {
  const { root, data } = make();
  F.applyState({ root, dataDir: data, off: ['beta', 'nonsense'] });
  assert.deepEqual(F.readState(data).disabled.sort(), ['beta', 'gamma']);
  assert.ok(!fs.existsSync(path.join(root, 'b.js')));
  F.applyState({ root, dataDir: data }); // next start without the variable
  assert.ok(F.readState(data).disabled.includes('beta'));
});

test('planChange: switching a feature off also switches off what needs it, and enabling wins over disabling', () => {
  const { reg } = make();
  const p = F.planChange(reg, { disabled: [], history: [] }, { disable: ['alpha'] });
  assert.deepEqual(p.goingOff.sort(), ['alpha', 'beta']);
  const q = F.planChange(reg, { disabled: ['alpha', 'beta'], history: [] }, { enable: ['beta'] });
  assert.deepEqual(q.state.disabled, []);
  assert.deepEqual(q.goingOn.sort(), ['alpha', 'beta']);
});

test('the lean preset takes out the groups it names', () => {
  const reg = { features: [{ id: 'x', group: 'Sharing' }, { id: 'y', group: 'Music' }, { id: 'z', group: 'Radio' }] };
  assert.deepEqual(F.presetIds(reg, 'lean'), ['x', 'z']);
  assert.deepEqual(F.presetIds(reg, 'everything'), []);
  assert.equal(F.presetIds(reg, 'nope'), null);
});

test('a feature whose files are gone counts as removed, even when nothing was ever saved about it', () => {
  const { root, data } = make();
  fs.rmSync(path.join(root, 'a.js')); fs.rmSync(path.join(root, 'sub'), { recursive: true }); // deleted by hand: no features.json knows
  const r = F.applyState({ root, dataDir: data });
  assert.ok(F.readState(data).disabled.includes('alpha'), 'alpha is recorded as removed');
  assert.ok(F.readState(data).disabled.includes('beta'), 'and so is what needs it');
  assert.equal(fs.readFileSync(path.join(root, 'a.js'), 'utf8'), '// stand-in', 'the stand-in is put where other code imports it');
  assert.deepEqual(F.applyState({ root, dataDir: data }).changed, [], 'and the second start changes nothing');
  assert.ok(r.state.disabled.includes('alpha'));
});
