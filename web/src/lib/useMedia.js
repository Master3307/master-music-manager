import { useSyncExternalStore } from 'react';

/** Whether a media query matches, kept current when the window changes (reading matchMedia while drawing goes stale). */
export function useMedia(query) {
  return useSyncExternalStore(
    (fn) => {
      const mq = matchMedia(query);
      mq.addEventListener('change', fn);
      return () => mq.removeEventListener('change', fn);
    },
    () => matchMedia(query).matches,
  );
}

/** Phones and narrow windows: the same width as the breakpoint in app.css. */
export const useSmall = () => useMedia('(max-width: 820px)');
