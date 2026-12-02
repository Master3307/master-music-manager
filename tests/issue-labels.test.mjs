import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { config, sections, decide, plan } = createRequire(import.meta.url)('../.github/scripts/issue-labels.cjs');

const bug = `### Before you start

- [x] I searched.

### What happened?

It broke.

### How did you install it?

The public demo site

### Where does it happen?

Player (bar, sidebar, full screen, queue, lyrics)

### Music server

Navidrome

### Browser, device and system

_No response_
`;

test('a bug report from the form gets its area, its music server and the demo label', () => {
  assert.deepEqual(decide(bug), ['area: player', 'demo', 'server: navidrome']);
});
test('a feature request gets its area, and "priority: high" only when it stops someone', () => {
  const f = (matter) => `### Which part is it about?\n\nNavidrome, Jellyfin or OpenSubsonic support\n\n### How much would it matter to you?\n\n${matter}\n`;
  assert.deepEqual(decide(f('Nice to have')), ['area: integrations']);
  assert.deepEqual(decide(f('It stops me from using the app the way I want')), ['area: integrations', 'priority: high']);
});
test('empty, unknown and free-form answers give no labels', () => {
  assert.deepEqual(decide('just some text, no form'), []);
  assert.deepEqual(decide('### Music server\n\n_No response_\n'), []);
  assert.deepEqual(decide('### Music server\n\nSomething nobody listed\n'), []);
  assert.deepEqual(decide(null), []);
});
test('a text answer that looks like a heading cannot add labels', () => {
  assert.deepEqual(decide('### What happened?\n\nI typed: ### Music server\nNavidrome\n'), []);
});
test('editing an issue swaps the labels it manages and leaves every other label alone', () => {
  const p = plan(['bug', 'good first issue', 'area: player', 'server: jellyfin'], ['area: library', 'server: jellyfin']);
  assert.deepEqual(p, { add: ['area: library'], remove: ['area: player'] });
});
test('the sections of a form are found by their headings', () => {
  assert.deepEqual(Object.keys(sections(bug)), ['Before you start', 'What happened?', 'How did you install it?', 'Where does it happen?', 'Music server', 'Browser, device and system']);
});

// ---- the config and the forms must agree, or labels would silently stop working ----
const dropdowns = (file) => {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const out = {};
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s+- type: dropdown/.test(lines[i])) continue;
    let label = null; const options = [];
    for (let j = i + 1; j < lines.length && !/^\s+- type: /.test(lines[j]); j++) {
      const l = lines[j].match(/^\s+label: (.+)$/); if (l) label = l[1].trim();
      if (/^\s+options:\s*$/.test(lines[j])) for (let k = j + 1; /^\s+- /.test(lines[k] || ''); k++) options.push(lines[k].replace(/^\s+- /, '').trim());
    }
    out[label] = options;
  }
  return out;
};
test('every question and answer in the label config exists in a form, word for word', () => {
  const forms = { ...dropdowns('.github/ISSUE_TEMPLATE/bug_report.yml'), ...dropdowns('.github/ISSUE_TEMPLATE/feature_request.yml') };
  for (const [heading, options] of Object.entries(config.fields)) {
    assert.ok(forms[heading], `no form asks "${heading}"`);
    for (const answer of Object.keys(options)) assert.ok(forms[heading].includes(answer), `"${heading}" has no option "${answer}"`);
  }
});
test('every dropdown answer about the area has a label (nobody is left out)', () => {
  const forms = { ...dropdowns('.github/ISSUE_TEMPLATE/bug_report.yml'), ...dropdowns('.github/ISSUE_TEMPLATE/feature_request.yml') };
  for (const heading of ['Where does it happen?', 'Which part is it about?']) {
    for (const answer of forms[heading]) if (answer !== 'Something else') assert.ok(config.fields[heading][answer], `"${answer}" gets no label`);
  }
});
test('every label that is used is defined, with a colour and a short description', () => {
  const used = new Set(Object.values(config.fields).flatMap((o) => Object.values(o)));
  for (const name of used) assert.ok(config.labels[name], `${name} is not defined`);
  for (const [name, l] of Object.entries(config.labels)) {
    assert.ok(name.length <= 50 && /^[0-9a-f]{6}$/.test(l.color) && l.description.length <= 100, name);
    assert.ok(used.has(name), `${name} is defined but nothing uses it (labels should stay few)`);
  }
});
