// Works out which labels an issue gets from the answers in its form. No secrets, no network: it only reads the issue text.
const config = require('../issue-labels.json');

/** An issue made from a form is markdown: "### Question" followed by the answer. */
function sections(body) {
  const out = {};
  for (const chunk of String(body || '').split(/^### /m).slice(1)) {
    const nl = chunk.indexOf('\n');
    const heading = (nl < 0 ? chunk : chunk.slice(0, nl)).trim();
    const answer = (nl < 0 ? '' : chunk.slice(nl + 1)).trim();
    if (heading) out[heading] = answer;
  }
  return out;
}

/** The labels this issue should have from its answers (an empty answer, "_No response_", or an unknown one gives nothing). */
function decide(body, cfg = config) {
  const found = sections(body);
  const labels = new Set();
  for (const [heading, options] of Object.entries(cfg.fields)) {
    const answer = found[heading];
    if (answer && options[answer]) labels.add(options[answer]);
  }
  return [...labels].sort();
}

/** What to add and what to take away: only labels this file manages are ever touched, so labels a person added stay. */
function plan(current, desired, cfg = config) {
  const managed = new Set(Object.keys(cfg.labels));
  const have = new Set(current);
  return { add: desired.filter((l) => !have.has(l)), remove: current.filter((l) => managed.has(l) && !desired.includes(l)) };
}

module.exports = { config, sections, decide, plan };
