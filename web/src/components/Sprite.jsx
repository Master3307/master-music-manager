import { cx } from '../lib/util.js';

/** A small moving picture for the player: a vibing cat, bars, a record, a note, or a GIF you uploaded.
 *  Built-ins are drawn here and move only while the music plays; an uploaded picture dims while paused. */
export function Sprite({ id = 'cat', playing, size = 'm' }) {
  const px = { s: 28, m: 44, l: 64 }[size] || 44;
  const cls = cx('sprite', !playing && 'paused');
  if (String(id).startsWith('gif:')) return <img className={cx(cls, 'sprite-img')} style={{ height: px }} src={`/api/player-gifs/${encodeURIComponent(id.slice(4))}`} alt="" draggable={false} />;
  if (id === 'bars') return <span className={cls} style={{ height: px * 0.6 }} aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <i key={i} className="sprite-bar" style={{ animationDelay: `${i * 0.13}s` }} />)}</span>;
  if (id === 'vinyl') return <svg className={cx(cls, 'sprite-vinyl')} width={px} height={px} viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="#17151f" stroke="currentColor" strokeOpacity=".25" /><circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" strokeOpacity=".15" /><circle cx="20" cy="20" r="6.5" fill="var(--accent)" /><circle cx="20" cy="20" r="1.4" fill="#17151f" /><path d="M9 11a14 14 0 0 1 8-6" stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" fill="none" strokeLinecap="round" /></svg>;
  if (id === 'note') return <span className={cx(cls, 'sprite-note')} style={{ fontSize: px * 0.7 }} aria-hidden="true">♪</span>;
  // The cat: head and shoulders bob to the beat, the tail swings, eyes shut in bliss, headphones on.
  return (
    <svg className={cx(cls, 'sprite-cat')} width={px * 1.25} height={px} viewBox="0 0 60 48" aria-hidden="true">
      <path className="cat-tail" d="M46 40c9 0 12-8 8-13" fill="none" stroke="#8a7f9f" strokeWidth="5" strokeLinecap="round" />
      <ellipse cx="30" cy="40" rx="17" ry="9" fill="#a79bbd" />
      <g className="cat-head">
        <path d="M16 20l2-12 8 6zM44 20l-2-12-8 6z" fill="#a79bbd" />
        <path d="M19 15l1-4 4 3zM41 15l-1-4-4 3z" fill="#f4a8c2" />
        <ellipse cx="30" cy="24" rx="16" ry="13" fill="#b9aed0" />
        <path d="M22 24q2.5-3 5 0M33 24q2.5-3 5 0" stroke="#2a2438" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        <path d="M28.5 29.5h3l-1.5 1.8z" fill="#f08aa8" />
        <path d="M30 31.3q-2 2.2-4.4 1.2M30 31.3q2 2.2 4.4 1.2" stroke="#2a2438" strokeWidth="1.2" fill="none" strokeLinecap="round" />
        <path d="M15 23a15 15 0 0 1 30 0" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
        <rect x="11.5" y="21" width="5.5" height="9" rx="2.6" fill="var(--accent)" />
        <rect x="43" y="21" width="5.5" height="9" rx="2.6" fill="var(--accent)" />
      </g>
    </svg>
  );
}
