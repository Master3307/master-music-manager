#!/usr/bin/env node
// Release notes for a version tag: what changed since the version before it, grouped, and the usual GitHub
// "Full Changelog" comparison link. Used by the release workflow, and handy by hand:
//   node scripts/changelog.mjs v1.6.2            (the version before it is found by itself)
//   node scripts/changelog.mjs v1.6.2 v1.6.0     (or named)
import { execFileSync } from 'node:child_process';

const REPO = 'Master3307/master-music-manager';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const semver = (t) => t.replace(/^v/, '').split('.').map(Number);
const cmp = (a, b) => { const x = semver(a); const y = semver(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+$/.test(tag || '')) { console.error('usage: changelog.mjs v1.2.3 [previous-tag]'); process.exit(2); }
const tags = git('tag', '-l', 'v[0-9]*.[0-9]*.[0-9]*').split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t)).sort(cmp);
const prev = process.argv[3] || tags[tags.indexOf(tag) - 1] || null;

// Release-bump commits are noise; the plugin has its own releases.
const range = prev ? `${prev}..${tag}` : tag;
const log = git('log', '--no-merges', '--pretty=%h%x09%s', range, '--', '.', ':!plugin').split('\n').filter(Boolean).map((l) => { const [h, ...s] = l.split('\t'); return { h, s: s.join('\t') }; }).filter((c) => !/^chore: release \d/.test(c.s));

const SECTIONS = [['feat', 'New'], ['fix', 'Fixed'], ['docs', 'Documentation'], ['other', 'Other changes']];
const groups = Object.fromEntries(SECTIONS.map(([k]) => [k, []]));
for (const c of log) {
  const m = c.s.match(/^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/);
  const type = m && ['feat', 'fix', 'docs'].includes(m[1]) ? m[1] : 'other';
  const text = m ? `${m[2] ? `**${m[2]}:** ` : ''}${m[4]}` : c.s;
  groups[type].push(`- ${text} ([\`${c.h}\`](https://github.com/${REPO}/commit/${c.h}))`);
}

const version = tag.slice(1);
const out = [`## What's changed in ${version}`, ''];
if (!log.length) out.push('Packaging and housekeeping only.', '');
for (const [k, title] of SECTIONS) if (groups[k].length) out.push(`### ${title}`, ...groups[k], '');
out.push('### Get it',
  `- **Container:** \`docker pull ghcr.io/master3307/master-music-manager:${version}\` (or the one-line Docker install in the README)`,
  `- **npm:** \`@master3307/master-music-manager@${version}\` on GitHub Packages`,
  '- **Update an installed copy:** Settings → System & updates, or `mmm update`',
  '');
out.push(`**Full Changelog**: ${prev ? `https://github.com/${REPO}/compare/${prev}...${tag}` : `https://github.com/${REPO}/commits/${tag}`}`);
console.log(out.join('\n'));
