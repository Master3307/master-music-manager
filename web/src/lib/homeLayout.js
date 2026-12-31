// What the Home page shows, in which order, and how: a list of widgets you switch on and off, move, and set up.
// Kept in this browser at once, and (when logged in) in the account, so it follows you to other screens.
import { useEffect, useState } from 'react';
import { store } from './util.js';
import { api } from './api.js';

export const PERIODS = [['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']];

/**
 * Every widget. `needs`: 'personal' (your own listening: not for visitors), 'files' (a library with files on this machine).
 * `opts`: what can be set, as [key, label, kind, choices|range]. `half`: may sit beside another half-width widget.
 */
export const WIDGETS = {
  hero: { name: 'Greeting and summary', group: 'Basics', about: 'The big hello, with your library in numbers and a shuffle button.', opts: [['title', 'Your own greeting (empty: by time of day)', 'text'], ['summary', 'Show the library numbers', 'bool', true], ['shuffle', 'Show the shuffle button', 'bool', true]] },
  clock: { name: 'Clock and date', group: 'Basics', about: 'The time and today’s date, big, like a home screen.', half: true, opts: [['seconds', 'Show seconds', 'bool', false], ['hour12', '12-hour clock', 'bool', false]] },
  quick: { name: 'Quick play', group: 'Basics', about: 'Your pinned tiles: recently added, favorites, albums, playlists, anything you pin.', opts: [] },
  note: { name: 'Note', group: 'Basics', about: 'A few words of your own: a reminder, a quote, a to-do.', half: true, opts: [['title', 'Title', 'text'], ['text', 'Text', 'area']] },
  links: { name: 'Shortcuts', group: 'Basics', about: 'Buttons to the places you use most.', half: true, opts: [['items', 'One per line: Name | /address (for example: Duplicates | /duplicates)', 'area', 'Duplicates | /duplicates\nShares | /shares']] },
  care: { name: 'Could use some care', group: 'Basics', about: 'Songs without a cover, genre or album, and a few chores.', needs: 'files', opts: [] },
  featured: { name: 'Featured albums', group: 'Shelves', about: 'Big cards in the colours of their covers: a new mix of your albums each time you open the app.', opts: [['count', 'How many', 'range', [4, 12, 12]]] },
  recent: { name: 'Recently played', group: 'Shelves', about: 'Albums you played lately.', needs: 'personal', opts: [['count', 'How many', 'range', [4, 24, 12]]] },
  newest: { name: 'New in your library', group: 'Shelves', about: 'The latest additions.', opts: [['count', 'How many', 'range', [4, 24, 12]]] },
  frequent: { name: 'You play these a lot', group: 'Shelves', about: 'Your most played albums.', needs: 'personal', opts: [['count', 'How many', 'range', [4, 24, 12]]] },
  random: { name: 'Something different', group: 'Shelves', about: 'A random pick of albums.', opts: [['count', 'How many', 'range', [4, 24, 12]]] },
  genres: { name: 'Genres', group: 'Explore', about: 'Colourful genre tiles to jump in by taste.', opts: [['count', 'How many', 'range', [4, 36, 12]]] },
  decades: { name: 'By decade', group: 'Explore', about: 'Songs from the 60s up to now, one tile each.', needs: 'files', opts: [] },
  surprise: { name: 'Surprise me', group: 'Explore', about: 'A handful of random songs, with a button to roll again.', opts: [['count', 'How many', 'range', [3, 15, 6]]] },
  forgotten: { name: 'Loved but forgotten', group: 'Explore', about: 'Favorites you have not played for a while.', needs: 'personal', opts: [['count', 'How many', 'range', [3, 15, 6]]] },
  favorites: { name: 'Your favorites', group: 'Explore', about: 'A shuffle of your starred songs.', needs: 'personal', opts: [['count', 'How many', 'range', [3, 15, 6]]] },
  playlists: { name: 'Playlists', group: 'Explore', about: 'Yours, the ones you saved, and public ones from other people.', opts: [['count', 'How many', 'range', [4, 24, 10]]] },
  radio: { name: 'Radio stations', group: 'Explore', about: 'Your stations, one press to listen.', opts: [['count', 'How many', 'range', [4, 24, 10]]] },
  'stat-summary': { name: 'Listening in numbers', group: 'Your listening', about: 'Listens, hours, artists, songs and your streak.', needs: 'personal', half: true, opts: [['period', 'Period', 'choice', PERIODS]] },
  'stat-artists': { name: 'Top artists', group: 'Your listening', about: 'Who you listen to most.', needs: 'personal', half: true, opts: [['period', 'Period', 'choice', PERIODS], ['count', 'How many', 'range', [3, 10, 5]]] },
  'stat-tracks': { name: 'Top songs', group: 'Your listening', about: 'Your most played songs.', needs: 'personal', half: true, opts: [['period', 'Period', 'choice', PERIODS], ['count', 'How many', 'range', [3, 10, 5]]] },
  'stat-hours': { name: 'When you listen', group: 'Your listening', about: 'Your listening by hour of the day.', needs: 'personal', half: true, opts: [['period', 'Period', 'choice', PERIODS]] },
};

export const SECTIONS = ['Basics', 'Shelves', 'Explore', 'Your listening'];

const on = (...ids) => ids.map((id) => ({ id, on: true, size: 'full' }));
/** Ready-made homes to start from. */
export const PRESETS = {
  classic: { name: 'Classic', about: 'Featured albums, your pins, and shelves.', widgets: ['hero', 'featured', 'quick', 'genres', 'recent', 'newest', 'frequent', 'care'] },
  listener: { name: 'Listener', about: 'Your listening up front, then shelves.', widgets: ['hero', 'stat-summary', 'stat-artists', 'stat-tracks', 'quick', 'recent', 'forgotten', 'playlists', 'radio'] },
  explorer: { name: 'Explorer', about: 'Find something new.', widgets: ['hero', 'surprise', 'genres', 'decades', 'random', 'newest', 'playlists', 'radio'] },
  dashboard: { name: 'Dashboard', about: 'A bit of everything, side by side.', widgets: ['hero', 'clock', 'note', 'stat-summary', 'stat-artists', 'links', 'quick', 'recent', 'newest'] },
  minimal: { name: 'Minimal', about: 'A greeting and your pins.', widgets: ['hero', 'quick'] },
};

const DEFAULT_IDS = PRESETS.classic.widgets;
const halfOk = (id) => Boolean(WIDGETS[id]?.half);

export const defaultLayout = () => ({
  widgets: [...DEFAULT_IDS.map((id) => ({ id, on: true, size: halfOk(id) ? 'half' : 'full' })), ...Object.keys(WIDGETS).filter((id) => !DEFAULT_IDS.includes(id)).map((id) => ({ id, on: false, size: halfOk(id) ? 'half' : 'full' }))],
  opts: {},
  compact: false,
});

/** Saved layouts from older versions or other screens may miss widgets that exist now (added switched off) or name ones that are gone. */
function merge(saved) {
  const base = defaultLayout();
  if (!saved || !Array.isArray(saved.widgets)) return base;
  const seen = new Set();
  const widgets = [];
  for (const w of saved.widgets) {
    if (!w || !WIDGETS[w.id] || seen.has(w.id)) continue;
    seen.add(w.id);
    widgets.push({ id: w.id, on: Boolean(w.on), size: w.size === 'half' && halfOk(w.id) ? 'half' : 'full' });
  }
  for (const w of base.widgets) if (!seen.has(w.id)) widgets.push({ ...w, on: false });
  return { widgets, opts: saved.opts && typeof saved.opts === 'object' ? saved.opts : {}, compact: Boolean(saved.compact) };
}

export const presetLayout = (key) => {
  const ids = PRESETS[key].widgets;
  const base = defaultLayout();
  return { ...base, widgets: [...ids.map((id) => ({ id, on: true, size: halfOk(id) && ['stat-summary', 'stat-artists', 'stat-tracks', 'stat-hours', 'clock', 'note', 'links'].includes(id) ? 'half' : 'full' })), ...base.widgets.filter((w) => !ids.includes(w.id)).map((w) => ({ ...w, on: false }))] };
};

/** The value of one option of one widget, with its default. */
export function opt(layout, id, key) {
  const spec = WIDGETS[id].opts.find((o) => o[0] === key);
  const v = layout.opts?.[id]?.[key];
  if (v !== undefined) return v;
  if (!spec) return undefined;
  if (spec[2] === 'range') return spec[3][2];
  if (spec[2] === 'bool') return spec[3] ?? false;
  if (spec[2] === 'choice') return spec[3][1][0]; // second period: this month
  return spec[3] ?? '';
}

let current = merge(store.get('home', null));
let accountSeen = false;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn(current));
let timer = null;

export function setHome(next, { sync = true } = {}) {
  current = merge(typeof next === 'function' ? next(current) : next);
  store.set('home', current);
  emit();
  if (sync) {
    clearTimeout(timer);
    timer = setTimeout(() => api('account/prefs', { method: 'PUT', body: { home: current } }).catch(() => {}), 800);
  }
}
export const resetHome = () => setHome(defaultLayout());

/** The layout, and (once per page load) what the account has saved, which wins over this browser's copy. */
export function useHome(user) {
  const [l, set] = useState(current);
  useEffect(() => {
    listeners.add(set);
    return () => listeners.delete(set);
  }, []);
  useEffect(() => {
    if (accountSeen || !user?.prefs) return;
    accountSeen = true;
    if (user.prefs.home) setHome(user.prefs.home, { sync: false });
  }, [user]);
  return l;
}
