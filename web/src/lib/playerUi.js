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
  queue: ['Queue', 'Open the sidebar on what is coming up'],
  lyrics: ['Lyrics', 'Open the sidebar on the lyrics'],
  heart: ['Favorite', 'Add to your favorites'],
  rating: ['Star rating', 'Rate the song with 1 to 5 stars'],
  volume: ['Volume', 'Mute button, slider and exact number'],
  mute: ['Mute', 'Just the mute button'],
  extras: ['Speed, EQ, timer …', 'The sheet with speed, equalizer, sleep timer and more'],
  speed: ['Speed', 'Cycle through the playback speeds'],
  trash: ['Never play again', 'Put the song in the trash bin and skip it'],
  bookmark: ['Bookmark', 'Save this moment of the song'],
  sidebar: ['Sidebar', 'Open or close the sidebar'],
  fullscreen: ['Full screen', 'The big player'],
  time: ['Time', 'Played and total time as text'],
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
  mini: { center: ['stop', 'shuffle', 'prev', 'play', 'next', 'repeat', 'queue'], right: ['rating', 'extras', 'lyrics', 'heart', 'volume', 'sidebar'] },
  expanded: { rows: [['shuffle', 'prev', 'play', 'next', 'repeat'], ['heart', 'rating', 'volume', 'extras', 'trash']] },
};

const merge = (saved) => {
  const s = saved && typeof saved === 'object' ? saved : {};
  const ok = (list, fb) => (Array.isArray(list) ? list.filter((id) => id in CONTROLS) : fb);
  return {
    ...DEFAULT,
    ...s,
    mini: { center: ok(s.mini?.center, DEFAULT.mini.center), right: ok(s.mini?.right, DEFAULT.mini.right) },
    expanded: { rows: (Array.isArray(s.expanded?.rows) ? s.expanded.rows : DEFAULT.expanded.rows).slice(0, 3).map((r) => ok(r, [])) },
  };
};

let current = merge(store.get('playerUi', null));
let sidebar = { open: store.get('deck', false), tab: 'next' }; // the sidebar is separate from the bar: closed until asked for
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
  emit();
};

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
