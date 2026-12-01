// Where things sit and what's hidden. Per device (it depends on the screen), kept in this browser.
import { useEffect, useState } from 'react';
import { store } from './util.js';

const DEFAULT = { nav: 'left', deck: 'right', hide: [] };
let current = { ...DEFAULT, ...store.get('layout', {}) };
const listeners = new Set();

export const setLayout = (patch) => {
  current = { ...current, ...patch };
  store.set('layout', current);
  for (const fn of listeners) fn(current);
};
export const resetLayout = () => setLayout({ ...DEFAULT, hide: [] });

export function useLayout() {
  const [l, set] = useState(current);
  useEffect(() => {
    listeners.add(set);
    return () => listeners.delete(set);
  }, []);
  return l;
}

/** What can be hidden: whole sections and single tabs (by address). */
export const HIDEABLE = [
  ['library', 'Library tools (songs, duplicates, organize …)'], ['add', 'Add music'], ['stats', 'Stats'], ['share', 'Share'],
  ['/albums', 'Albums'], ['/artists', 'Artists'], ['/genres', 'Genres'], ['/playlists', 'Playlists'], ['/favorites', 'Favorites'], ['/radio', 'Radio'], ['/folders', 'Folders'],
];
