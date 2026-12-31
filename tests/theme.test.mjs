// Every built-in theme has to be readable, whichever accent the person picks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES } from '../server/src/themes.js';
import { themeVars, contrast } from '../web/src/lib/theme.js';

test('small text and accent text read on every surface of every theme', () => {
  for (const th of THEMES)
    for (const mode of ['dark', 'light'].filter((m) => th[m]))
      for (const accent of [undefined, '#8b5cf6', '#ffe066', '#10204a']) {
        const v = themeVars(th.id, mode, accent, THEMES);
        for (const name of ['--text', '--text-2', '--text-3', '--accent-text'])
          for (const back of ['--bg', '--bg-2', '--surface']) assert.ok(contrast(v[name], v[back]) >= 4.5, `${th.id} ${mode}: ${name} on ${back} (${accent || 'own accent'})`);
        assert.ok(contrast(v['--accent-ink'], v['--accent']) >= 4, `${th.id}: text on the accent ${v['--accent']}`);
      }
});

test('the default accent keeps its white text', () => assert.equal(themeVars('midnight', 'dark', '#8b5cf6', THEMES)['--accent-ink'], '#ffffff'));
