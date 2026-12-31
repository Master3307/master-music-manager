import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

const tops = new Map(); // how far down each visited page was, by history entry

/**
 * A new page starts at its top; Back and Forward return to where you were. `stay(from, to)` may answer with a position for
 * moves that should not jump. The browser can't do this itself: the page scrolls inside an element, not the window.
 */
export function useScrollMemory(ref, { name = '', stay } = {}) {
  const { pathname, key } = useLocation();
  const type = useNavigationType();
  const entry = useRef(key);
  const last = useRef(null);
  useLayoutEffect(() => {
    entry.current = key;
  }, [key]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const save = () => tops.set(name + entry.current, el.scrollTop);
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [ref, name]);
  useLayoutEffect(() => {
    const el = ref.current;
    const from = last.current;
    last.current = pathname;
    if (!el || type === 'REPLACE') return undefined; // (an address that only got tidied up)
    const want = type === 'POP' ? tops.get(name + key) : undefined;
    if (!want) {
      const at = from && stay?.(from, pathname);
      el.scrollTop = at == null || at === false ? 0 : Math.min(el.scrollTop, at);
      return undefined;
    }
    // What was loaded before is there at once; anything still loading gets a moment, unless the person scrolls first.
    // It has to hold for a few frames: a virtual list puts itself back to its top once when it appears.
    let raf;
    let held = 0;
    const until = performance.now() + 1500;
    const stop = () => cancelAnimationFrame(raf);
    const go = () => {
      held = Math.abs(el.scrollTop - want) > 1 ? 0 : held + 1;
      el.scrollTop = want;
      if (held < 4 && performance.now() < until) raf = requestAnimationFrame(go);
    };
    go();
    for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.addEventListener(ev, stop, { passive: true, once: true });
    return () => {
      stop();
      for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.removeEventListener(ev, stop);
    };
    // Only another page moves the scroll position; filters in the address don't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
}
