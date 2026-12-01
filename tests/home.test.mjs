import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } };
const { WIDGETS, PRESETS, defaultLayout, presetLayout, opt, setHome } = await import('../web/src/lib/homeLayout.js');

test('the default home is the classic one, and every other widget is there but switched off', () => {
  const l = defaultLayout();
  assert.deepEqual(l.widgets.filter((w) => w.on).map((w) => w.id), PRESETS.classic.widgets);
  assert.equal(l.widgets.length, Object.keys(WIDGETS).length);
});
test('every preset names real widgets only, and puts them first, in order', () => {
  for (const [key, p] of Object.entries(PRESETS)) {
    assert.ok(p.widgets.every((id) => id in WIDGETS), key);
    assert.deepEqual(presetLayout(key).widgets.filter((w) => w.on).map((w) => w.id), p.widgets, key);
  }
});
test('a saved layout from another version keeps its order, drops widgets that are gone and adds new ones switched off', () => {
  setHome({ widgets: [{ id: 'recent', on: true }, { id: 'gone-widget', on: true }, { id: 'hero', on: true }, { id: 'recent', on: true }] }, { sync: false });
  const l = defaultLayout(); // (setHome stored the merged result; read it back through the same path)
  const saved = JSON.parse(localStorage.getItem('mmm.home'));
  assert.deepEqual(saved.widgets.slice(0, 2).map((w) => w.id), ['recent', 'hero']);
  assert.ok(!saved.widgets.some((w) => w.id === 'gone-widget'));
  assert.equal(saved.widgets.length, l.widgets.length);
  assert.equal(saved.widgets.find((w) => w.id === 'stat-hours').on, false);
});
test('options fall back to their defaults, and half width only where a widget allows it', () => {
  const l = defaultLayout();
  assert.equal(opt(l, 'recent', 'count'), 12);
  assert.equal(opt(l, 'hero', 'summary'), true);
  assert.equal(opt({ ...l, opts: { recent: { count: 6 } } }, 'recent', 'count'), 6);
  setHome({ widgets: [{ id: 'recent', on: true, size: 'half' }, { id: 'clock', on: true, size: 'half' }] }, { sync: false });
  const s = JSON.parse(localStorage.getItem('mmm.home')).widgets;
  assert.equal(s.find((w) => w.id === 'recent').size, 'full');
  assert.equal(s.find((w) => w.id === 'clock').size, 'half');
});
