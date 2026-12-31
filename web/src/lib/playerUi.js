// How the player looks and which buttons it has: the bar along the bottom ("mini") and the sidebar ("expanded") are
// set up separately. Per device, kept in this browser (like the layout), and live: changes show at once.
import { useEffect, useState } from 'react';
import { store } from './util.js';

export const STYLES = [
  ['classic', 'Classic', 'A rounded bar across the page'],
  ['glass', 'Glass', 'See-through, the page blurs behind it'],
  ['flat', 'Flat', 'Straight edges and a line on top'],
  ['cover', 'Cover colour', 'Tinted with the colours of the cover'],
  ['neon', 'Neon', 'A glowing accent edge'],
  ['minimal', 'Minimal', 'No box, just the controls'],
  ['compact', 'Compact', 'Slim, for small screens'],
];

/** Every button the player can have. [name, what it does]. `fixed` ones are not set here. */
export const CONTROLS = {
  shuffle: ['Shuffle', 'Play the queue in random order'],
  prev: ['Previous', 'Back to the start, or the song before'],
  play: ['Play / pause', 'Start and stop'],
  next: ['Next', 'The next song'],
  repeat: ['Repeat', 'Off, all, or one song'],
  stop: ['Stop', 'Stop and go back to the start'],
  queue: ['Queue', 'Open what is coming up in the sidebar (press again to close it)'],
  lyrics: ['Lyrics', 'Open the lyrics in the sidebar (press again to close it)'],
  devices: ['Devices', 'Choose where it plays: another window or phone of yours, or a sound output of this one'],
  heart: ['Favorite', 'Add to your favorites'],
  rating: ['Star rating', 'Rate the song with 1 to 5 stars'],
  volume: ['Volume', 'Mute button, slider and exact number'],
  mute: ['Mute', 'Just the mute button'],
  extras: ['Speed, EQ, timer …', 'The sheet with speed, equalizer, sleep timer and more'],
  speed: ['Speed', 'Cycle through the playback speeds'],
  trash: ['Never play again', 'Put the song in the trash bin and skip it'],
  bookmark: ['Bookmark', 'Save this moment of the song'],
  fullscreen: ['Full screen', 'The big player'],
  time: ['Time', 'Played and total time as text'],
  capture: ['Capture', 'Keep the song playing on a radio station (radio only)'],
  visualizer: ['Bars', 'A few small moving bars while it plays'],
  sprite: ['Picture', 'The cat, or a GIF you uploaded'],
};
// A control that is in no zone yet is offered in the settings; these never repeat within a place.

export const SPRITES = [['cat', 'Vibing cat'], ['bars', 'Equalizer'], ['vinyl', 'Record'], ['note', 'Dancing note']];

export const DEFAULT = {
  style: 'classic',
  size: 'normal', // compact | normal | tall
  cover: true,
  tint: false, // colour the bar from the cover
  seek: 'under', // under the buttons | above the bar, as a thin line
  sprite: 'cat', // what the Picture button shows: a built-in, or "gif:<id>"
  spriteSize: 'm',
  mini: { center: ['stop', 'shuffle', 'prev', 'play', 'next', 'repeat'], right: ['capture', 'rating', 'lyrics', 'queue', 'devices', 'extras', 'heart', 'volume'] },
  sideWidth: 340, // the sidebar's width in pixels: drag its edge
  keepBar: true, // Queue and Lyrics in the bar open the sidebar with only that tab, and the bar stays at the bottom
  phoneOpens: 'sidebar', // tapping the small player on a phone opens: the player ('sidebar') or the big one ('full')
  expanded: { rows: [['shuffle', 'prev', 'play', 'next', 'repeat'], ['heart', 'capture', 'rating', 'lyrics', 'queue', 'devices', 'extras'], ['volume']] },
  // The full-screen player (made for leaving on a TV): everything about it can be changed from its own settings.
  full: { layout: 'split', background: 'blur', lyrics: true, lyricsSize: 'm', lyricsAlign: 'left', autoScroll: true, cover: 'm', clock: false, nextUp: true, queueOnHover: true, hideAfter: 3, dimAfter: 0, drift: false, keepAwake: true },
  queueLyrics: true, // the lyrics under the queue
  splitTop: 0, // height of the player part of the sidebar in pixels (0: as tall as it needs): drag the line under it
};

export const MIN_SIDE = 260;
export const MAX_SIDE = 720;

// What the layout was by default in earlier versions: a saved copy of exactly that was never changed by hand, so it moves on to the new default.
const OLD_DEFAULTS = {
  right: [['capture', 'rating', 'extras', 'heart', 'volume'], ['capture', 'rating', 'extras', 'heart', 'devices', 'volume']],
  rows: [[['shuffle', 'prev', 'play', 'next', 'repeat'], ['heart', 'capture', 'rating', 'volume', 'extras', 'trash']]],
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const pick = (v, list, fb) => (list.includes(v) ? v : fb);
const num = (v, lo, hi, fb) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Number(v))) : fb);
function mergeFull(f) {
  const d = DEFAULT.full;
  const x = f && typeof f === 'object' ? f : {};
  const b = (k) => (typeof x[k] === 'boolean' ? x[k] : d[k]);
  return {
    layout: pick(x.layout, ['split', 'center', 'lyrics', 'cover'], d.layout), background: pick(x.background, ['blur', 'colors', 'dark', 'bars'], d.background),
    lyrics: b('lyrics'), lyricsSize: pick(x.lyricsSize, ['s', 'm', 'l', 'xl'], d.lyricsSize), lyricsAlign: pick(x.lyricsAlign, ['left', 'center'], d.lyricsAlign), autoScroll: b('autoScroll'),
    cover: pick(x.cover, ['s', 'm', 'l'], d.cover), clock: b('clock'), nextUp: b('nextUp'), queueOnHover: b('queueOnHover'),
    hideAfter: num(x.hideAfter, 0, 60, d.hideAfter), dimAfter: num(x.dimAfter, 0, 240, d.dimAfter), drift: b('drift'), keepAwake: b('keepAwake'),
  };
}

const merge = (saved) => {
  const s = saved && typeof saved === 'object' ? saved : {};
  const ok = (list, fb) => (Array.isArray(list) ? list.filter((id) => id in CONTROLS) : fb); // (a button that no longer exists, like the old "Sidebar" one, drops out of saved layouts)
  return {
    ...DEFAULT,
    ...s,
    mini: { center: ok(s.mini?.center, DEFAULT.mini.center), right: OLD_DEFAULTS.right.some((o) => same(o, s.mini?.right)) ? DEFAULT.mini.right : ok(s.mini?.right, DEFAULT.mini.right) },
    splitTop: Math.max(0, Math.min(1200, Number(s.splitTop) || 0)),
    full: mergeFull(s.full),
    sideWidth: Math.min(MAX_SIDE, Math.max(MIN_SIDE, Number(s.sideWidth) || DEFAULT.sideWidth)),
    keepBar: s.keepBar !== false,
    queueLyrics: s.queueLyrics !== false,
    phoneOpens: s.phoneOpens === 'full' ? 'full' : 'sidebar',
    expanded: { rows: OLD_DEFAULTS.rows.some((o) => same(o, s.expanded?.rows)) ? DEFAULT.expanded.rows : (Array.isArray(s.expanded?.rows) ? s.expanded.rows : DEFAULT.expanded.rows).slice(0, 3).map((r) => ok(r, [])) },
  };
};

let current = merge(store.get('playerUi', null));
let sidebar = { open: store.get('deck', false), tab: 'next', withBar: store.get('deckBar', false) }; // the sidebar is separate from the bar: closed until asked for
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn({ ...current }, { ...sidebar }));

export const setPlayerUi = (patch) => {
  current = merge({ ...current, ...patch });
  store.set('playerUi', current);
  emit();
};
export const resetPlayerUi = () => setPlayerUi(DEFAULT);
export const setSidebar = (patch) => {
  sidebar = { ...sidebar, ...(typeof patch === 'function' ? patch(sidebar) : patch) };
  store.set('deck', sidebar.open);
  store.set('deckBar', sidebar.withBar);
  emit();
};

/** Show a tab of the sidebar. From the bar it opens the sidebar next to it (and a second press closes it); inside the sidebar it only switches tab. */
export function showTab(tab, { fromBar = false } = {}) {
  setSidebar((s) => {
    if (!fromBar) return { tab };
    if (s.open && s.withBar && s.tab === tab) return { open: false, withBar: false };
    return { open: true, tab, withBar: current.keepBar };
  });
}

export function usePlayerUi() {
  const [v, set] = useState(() => [current, sidebar]);
  useEffect(() => {
    const fn = (c, s) => set([c, s]);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return v[0];
}
/** The sidebar: { open, tab }. */
export function useSidebar() {
  const [v, set] = useState(() => [current, sidebar]);
  useEffect(() => {
    const fn = (c, s) => set([c, s]);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return v[1];
}
