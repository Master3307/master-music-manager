import { cx } from '../lib/util.js';

const QUALITY = (k) => (k >= 256 ? 'high' : k >= 128 ? 'good' : k >= 64 ? 'standard' : 'low');

/** What kind of station this is: format, quality, genre. `info` = { format, kbps, genre } (any part may be missing). */
export function StationType({ info, className }) {
  if (!info) return null;
  const genre = String(info.genre || '').split(/[,;/]/).map((g) => g.trim()).filter(Boolean).slice(0, 2);
  if (!info.format && !info.kbps && !genre.length) return null;
  return (
    <span className={cx('station-type', className)}>
      {info.format && <span className="badge" title="Audio format">{info.format}</span>}
      {info.kbps > 0 && <span className={cx('badge', `q-${QUALITY(info.kbps)}`)} title={`Quality: ${QUALITY(info.kbps)}`}>{info.kbps} kbps</span>}
      {genre.map((g) => <span key={g} className="badge" title="Genre">{g}</span>)}
    </span>
  );
}
