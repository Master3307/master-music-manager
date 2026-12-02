import { useEffect } from 'react';

/**
 * On a phone a full-screen view should close with the Back button (or a back swipe), like any app: it takes one history step while it is open.
 * Closed some other way, the step is taken away again.
 */
// Full-screen views can be stacked (the player, then the big player): the Back button closes only the top one.
const layers = [];
let skip = 0; // history steps we took ourselves (closing a view some other way): not a press of Back
let listening = false;
const onPop = () => {
  if (skip > 0) { skip--; return; }
  layers.pop()?.close();
};

export function useBackToClose(active, onClose) {
  useEffect(() => {
    if (!active) return undefined;
    const layer = { close: onClose };
    history.pushState({ ...history.state, mmmLayer: true }, '');
    layers.push(layer);
    if (!listening) { window.addEventListener('popstate', onPop); listening = true; }
    return () => {
      const i = layers.indexOf(layer);
      if (i < 0) return; // the Back button closed it: its history step is already gone
      layers.splice(i, 1);
      skip++;
      history.back(); // closed by a button or a swipe: take its history step away again
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}

/** A swipe down (from the given parts of the view) closes it. Returns the touch handlers. */
export function swipeDownToClose(onClose, selector) {
  let from = null;
  return {
    onTouchStart: (e) => { from = e.target.closest(selector) ? e.touches[0].clientY : null; },
    onTouchEnd: (e) => { if (from != null && e.changedTouches[0].clientY - from > 90) onClose(); from = null; },
  };
}
