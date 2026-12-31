import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { cx } from '../lib/util.js';

/**
 * Turns the pages of a row that scrolls sideways. The browser does the scrolling (wheel, finger and keyboard work by themselves);
 * the arrows add to where the row is *going*, so pressing three times quickly is three pages in one movement.
 */
function usePages(count) {
  const ref = useRef(null);
  const goal = useRef(null);
  const [can, setCan] = useState({ back: false, on: false });
  const look = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = { back: el.scrollLeft > 4, on: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 };
    setCan((c) => (c.back === next.back && c.on === next.on ? c : next));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let idle;
    const moved = () => {
      look();
      clearTimeout(idle);
      idle = setTimeout(() => { goal.current = null; }, 160); // it came to rest
    };
    look();
    el.addEventListener('scroll', moved, { passive: true });
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => { clearTimeout(idle); el.removeEventListener('scroll', moved); ro.disconnect(); };
  }, [look, count]);
  const turn = (way) => {
    const el = ref.current;
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    const max = el.scrollWidth - el.clientWidth;
    goal.current = Math.max(0, Math.min(max, (goal.current ?? el.scrollLeft) + way * (el.clientWidth + gap)));
    el.scrollTo({ left: goal.current, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.animations === 'off' ? 'auto' : 'smooth' });
  };
  return { ref, can, turn };
}

const Arrow = ({ way, can, turn, what }) => (
  <button className={cx('btn icon small ghost page-arrow', way < 0 ? 'back' : 'on-ward')} disabled={!can} onClick={() => turn(way)} aria-label={`${way < 0 ? 'Previous' : 'More'}: ${what}`}>
    {way < 0 ? <ChevronLeft /> : <ChevronRight />}
  </button>
);

/** A titled row of covers with arrows. `big`: the featured cards, whose arrows sit on the row itself. */
export function Row({ title, more, tools, big, count, children }) {
  const { ref, can, turn } = usePages(count);
  const arrows = <><Arrow way={-1} can={can.back} turn={turn} what={title} /><Arrow way={1} can={can.on} turn={turn} what={title} /></>;
  return (
    <section className={cx('section row-section', big && 'featured')} aria-label={big ? title : undefined}>
      {!big && (
        <div className="section-head">
          <h2>{title}</h2>
          {more && <Link className="more" to={more}>View more</Link>}
          <div className="section-tools">{tools}{(can.back || can.on) && arrows}</div>
        </div>
      )}
      <div ref={ref} className="shelf">{children}</div>
      {big && arrows}
    </section>
  );
}
