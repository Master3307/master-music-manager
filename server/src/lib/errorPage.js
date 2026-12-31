// The error page the server draws itself, for browsers that ask for a page (a missing share, a path that isn't
// the app, the app not being built). It is the same look as the app's: same texts, same record player, same CSS
// file. The API keeps answering with JSON.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.js';
import { ERRORS, SCENE, display, infoFor } from '../../../web/src/lib/errorPages.js';

let css = null;
const stylesheet = () => (css ??= fs.readFileSync(path.join(ROOT, 'web/src/styles/error.css'), 'utf8'));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The few tokens and the button the app's own stylesheet would bring.
const BASE = `
:root { --bg:#14131c; --surface:#1f1e2b; --text:#ecebf5; --text-2:#a9a7bd; --text-3:#8b89a1; --accent:#8b5cf6; --danger:#f2617a; --line:rgba(255,255,255,.1); --mono:ui-monospace,Menlo,monospace; --radius-s:8px; color-scheme:dark; }
@media (prefers-color-scheme: light) { :root { --bg:#f6f4fb; --surface:#ebe8f5; --text:#1d1a2b; --text-2:#55526b; --text-3:#6f6c84; --danger:#c9304c; --line:rgba(0,0,0,.1); color-scheme:light; } .err-record .disc { fill:#2a2736 !important; } }
* { box-sizing: border-box; }
body { margin:0; min-height:100dvh; display:grid; background:var(--bg); color:var(--text); font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:38px; padding:0 16px; border-radius:var(--radius-s); border:1px solid var(--line); background:var(--surface); color:var(--text); font:600 14px system-ui; cursor:pointer; text-decoration:none; }
.btn:hover { background:var(--line); } .btn.primary { background:var(--accent); border-color:transparent; color:#fff; } .btn.primary:hover { background:color-mix(in oklab,var(--accent) 88%,#fff); }
.btn svg { width:16px; height:16px; }`;

const ICON = { reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>', back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>', home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>' };

/** The whole HTML page for an error. `message` replaces the standard sentence. Nothing in it comes from the request. */
export function errorPageHtml(code = 404, { title, message, home = '/' } = {}) {
  const info = ERRORS[code] || infoFor(code);
  const shown = display(code);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title || info.title)} · Master Music Manager</title><style>${BASE}${stylesheet()}</style></head><body>
<main class="err" role="alert"><div class="err-in">${SCENE}
<div class="err-code${shown.length > 3 ? ' word' : ''}" aria-label="Error ${esc(code)}">${[...shown].map((c) => `<span>${esc(c)}</span>`).join('')}</div>
<h1 class="err-title">${esc(title || info.title)}</h1><p class="err-msg">${esc(message || info.message)}</p>
<div class="err-actions"><a class="btn" href="" data-act="reload">${ICON.reload} Reload</a><a class="btn err-js-only" href="${esc(home)}" data-act="back">${ICON.back} Back</a><a class="btn primary" href="${esc(home)}">${ICON.home} Home</a></div>
</div></main><script src="/error.js"></script></body></html>`;
}

/** Answer with the error page, for a request that came from a browser. */
export function sendErrorPage(res, code, opts) {
  res.status(code).set('Cache-Control', 'no-store').type('html').send(errorPageHtml(code, opts));
}
