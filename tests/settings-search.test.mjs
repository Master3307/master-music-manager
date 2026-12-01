import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchSettings, INDEX, PAGES } from '../web/src/lib/settingsIndex.js';

const top = (q, o) => searchSettings(q, o)[0]?.label;

test('finds a setting by its name and by other words for it', () => {
  assert.equal(top('dark mode'), 'Light or dark');
  assert.equal(top('2fa'), 'Two-step login');
  assert.equal(top('authenticator'), 'Two-step login');
  assert.ok(searchSettings('feat').slice(0, 3).some((r) => r.label === 'Split artists automatically'));
  assert.equal(top('cookies'), 'YouTube cookies');
  assert.equal(top('restore'), 'Restore a backup');
});

test('every word has to fit, typos in long words still land, and nothing matches nonsense', () => {
  assert.equal(searchSettings('dark zebra').length, 0);
  assert.equal(searchSettings('').length, 0);
  assert.equal(top('visualiser'), 'Visualizer');
});

test('people without admin rights only find their own pages', () => {
  assert.ok(searchSettings('backup', { admin: true }).length > 0);
  assert.ok(searchSettings('backup', { admin: false }).every((r) => ['look', 'player', 'account'].includes(r.page)));
});

test('every entry points at a real page', () => {
  for (const e of INDEX) assert.ok(PAGES[e.page], `${e.label}: no page ${e.page}`);
});
