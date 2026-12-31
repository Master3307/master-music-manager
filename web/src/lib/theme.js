// Applies the look: light/dark, theme colours, accent, density, radius,
// graphics, animations, custom CSS themes and the global CSS.
import { store } from './util.js';

let themes = [];
export const setThemes = (t) => {
  themes = t;
};

export function resolvedMode(mode) {
  if (mode === 'light' || mode === 'dark') return mode;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const rgb = (hex) => (/^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) : null);
const light = (c) => {
  const [r, g, b] = c.map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How well two colours can be told apart, 1 to 21 (WCAG). Small text needs 4.5. */
export const contrast = (a, b) => {
  const [hi, lo] = [light(rgb(a)), light(rgb(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The colour of text on the accent: white as long as it reads, else dark. */
const ink = (hex) => (!rgb(hex) || contrast(hex, '#ffffff') >= 4 ? '#ffffff' : '#15121f');

/** `colour`, moved towards the theme's main text colour just far enough to be readable on every one of `backs`. */
function readable(colour, text, backs) {
  if (![colour, text, ...backs].every(rgb)) return colour; // rgba(), names …: left as they are
  for (let k = 0; k < 1; k += 0.05) {
    const c = `#${rgb(colour).map((x, i) => Math.round(x + (rgb(text)[i] - x) * k).toString(16).padStart(2, '0')).join('')}`;
    if (backs.every((b) => contrast(c, b) >= 4.5)) return c;
  }
  return text;
}

/** CSS variables for a theme in a mode (used by the app and by previews). */
export function themeVars(themeId, mode, accent, list = themes) {
  const th = list.find((t) => t.id === themeId) || list[0];
  if (!th) return {};
  const a = accent || th.accent || '#8b5cf6';
  const base = { ...(th[mode] || th.dark || th.light) };
  const text = (c) => readable(c, base.text, [base.bg, base['bg-2'], base.surface]);
  for (const k of ['text-2', 'text-3']) base[k] = text(base[k]);
  base['accent-text'] = text(a);
  return { ...Object.fromEntries(Object.entries(base).map(([k, v]) => [`--${k}`, v])), '--accent': a, '--accent-ink': ink(a), modeUsed: th[mode] ? mode : th.dark ? 'dark' : 'light' };
}

export function applyAppearance(a) {
  if (!a) return;
  const root = document.documentElement;
  const custom = (a.customThemes || []).find((t) => t.id === a.theme);
  const themeId = custom ? custom.base || 'midnight' : a.theme;
  const wanted = resolvedMode(a.mode);
  const vars = themeVars(themeId, wanted, a.accent);
  const { modeUsed, ...cssVars } = vars;
  for (const [k, v] of Object.entries(cssVars)) root.style.setProperty(k, v);
  if (custom?.css || a.globalCss) root.style.removeProperty('--accent-text'); // own CSS may change the accent: app.css then mixes it from that
  root.style.setProperty('--radius', `${a.radius ?? 12}px`);
  root.dataset.mode = modeUsed || wanted;
  root.dataset.graphics = a.graphics === false ? 'off' : 'on';
  root.dataset.animations = a.animations === false ? 'off' : 'on';
  root.dataset.density = a.density || 'comfortable';
  store.set('mode', a.mode);
  // The app's own colour wins over the light/dark defaults in index.html (both tags).
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute('content', cssVars['--bg'] || '#14131c');
  setStyle('mmm-theme-css', feishinCompat(custom?.css || ''));
  setStyle('mmm-global-css', a.globalCss || '');
}

// Themes written for Feishin use its colour variables and its class names. Map the colours
// and the parts that exist here (buttons, fields, menus, cards …); the rest is simply unused.
const FEISHIN_COLORS = ':root{--theme-colors-primary:var(--accent);--theme-colors-foreground:var(--text);--theme-colors-background:var(--bg);--theme-colors-background-alternate:var(--bg-2);--theme-colors-surface:var(--surface);--theme-colors-surface-foreground:var(--text-2);--theme-colors-state-info:#5aa9ff;--theme-colors-state-warning:var(--warn);--theme-colors-state-error:var(--danger);--theme-colors-state-success:var(--ok);--theme-colors-white:#fff;--theme-colors-black:#000;}\n';
const FEISHIN_CLASSES = [
  [/\.fs-default-layout-module-layout\b/g, '.app'],
  [/\.fs-(?:left-sidebar-module-container|collapsed-sidebar-module-sidebar-container)\b/g, '.rail'],
  [/\.fs-right-sidebar-module-right-sidebar-container\b|\.fs-full-screen-player-queue-module-grid-container\b/g, '.deck'],
  [/\.fs-(?:modal-module-content|dialog-module-root)\b/g, '.modal'],
  [/\.fs-(?:context-menu-module-content|dropdown-menu-module-menu-dropdown|popover-module-dropdown|select-module-dropdown)\b/g, '.popover'],
  [/\.fs-button-module-root\b/g, '.btn'],
  [/\.fs-(?:text-input|number-input|color-input|multi-select|select)-module-input\b/g, '.input'],
  [/\.fs-textarea-module-input\b/g, '.textarea'],
  [/\.fs-(?:item-card|poster-card)-module-image-container\b/g, '.tile .cover'],
  [/\.fs-(?:item-card|poster-card)-module-image\b|\.fs-image-module-image\b/g, '.cover img'],
  [/\.fs-play-button-module-play-button\b/g, '.play-fab'],
  [/\.fs-(?:pill-module-root|multi-select-module-pill)\b/g, '.badge'],
  [/\.fs-library-header-module-title\b/g, '.page-title'],
  [/\.fs-item-table-list-column-module-container\b/g, '.trow'],
  [/\.fs-filter-bar-module-filter-bar\b|\.fs-page-header-module-container\b/g, '.page-head'],
  [/\.fs-segmented-control-module-root\b/g, '.btn-group'],
  [/\.mantine-Slider-bar\b/g, '.range'],
];
export const isFeishinTheme = (css) => /--theme-colors-|\.fs-[a-z-]+-module-/.test(css || '');
export function feishinCompat(css) {
  if (!isFeishinTheme(css)) return css;
  return FEISHIN_CLASSES.reduce((c, [re, to]) => c.replace(re, to), FEISHIN_COLORS + css);
}

function setStyle(id, css) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.append(el);
  }
  // Global CSS goes last so it always wins.
  if (id === 'mmm-global-css') document.head.append(el);
  el.textContent = css;
}

/** A small, self-contained HTML document that shows how a theme looks. */
export function previewDoc({ themeId, mode, accent, css = '', globalCss = '', list = themes }) {
  const { modeUsed, ...v } = themeVars(themeId, mode, accent, list);
  const vars = Object.entries(v)
    .map(([k, x]) => `${k}:${x}`)
    .join(';');
  return `<!doctype html><html data-mode="${modeUsed}"><head><style>
:root{${vars};--radius:10px;font:12px/1.4 system-ui,sans-serif}
body{margin:0;background:var(--bg);color:var(--text);height:100vh;display:grid;grid-template-columns:28px 1fr 54px;overflow:hidden}
.r{background:var(--bg-2);border-right:1px solid var(--line);display:flex;flex-direction:column;gap:6px;padding:8px 6px}.r i{height:12px;border-radius:4px;background:var(--surface-2)}.r i.a{background:var(--accent)}
.m{padding:8px}.h{font-weight:700;font-size:13px;margin-bottom:6px}.row{display:flex;gap:6px;align-items:center;padding:4px;border-radius:6px}.row.s{background:color-mix(in oklab,var(--accent) 18%,transparent)}
.c{width:18px;height:18px;border-radius:4px;background:linear-gradient(135deg,var(--accent),var(--surface-2))}.t{flex:1}.t b{display:block;font-weight:600}.t s{color:var(--text-2);text-decoration:none;font-size:10px}
.d{background:var(--bg-2);border-left:1px solid var(--line);padding:6px;display:flex;flex-direction:column;gap:5px;align-items:center}.art{width:40px;height:40px;border-radius:7px;background:linear-gradient(135deg,var(--accent),var(--surface))}.p{width:18px;height:18px;border-radius:50%;background:var(--accent)}
.btn{display:inline-block;padding:3px 8px;border-radius:5px;background:var(--accent);color:var(--accent-ink);font-weight:600;font-size:10px}
</style><style>${feishinCompat(css)}</style><style>${globalCss}</style></head><body>
<div class="r"><i class="a"></i><i></i><i></i><i></i></div>
<div class="m app"><div class="h">Library</div>
<div class="row s"><span class="c"></span><span class="t"><b>Selected song</b><s>Artist</s></span></div>
<div class="row"><span class="c"></span><span class="t"><b>Another song</b><s>Someone</s></span></div>
<div class="row"><span class="c"></span><span class="t"><b>One more</b><s>Band</s></span></div>
<span class="btn">Import</span></div>
<div class="d deck"><div class="art"></div><div class="p"></div></div>
</body></html>`;
}
