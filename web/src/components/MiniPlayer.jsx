import { Music2 } from 'lucide-react';
import { useMenus } from './menus.jsx';
import { usePlayer } from '../lib/player.jsx';
import { StationType } from './StationType.jsx';
import { usePlayerUi } from '../lib/playerUi.js';
import { Cover } from './ui.jsx';
import { ArtistLinks, AlbumLink } from './Links.jsx';
import { SeekBar, ControlRow } from './PlayerControls.jsx';

/**
 * The player along the bottom of the page, from edge to edge: the song on the left, the buttons and the position in
 * the middle, the extras on the right. It is always there, also with nothing playing, so the page never changes its height. Style, size and every button are set in Settings → Player layout.
 */
export function MiniPlayer({ onExtras }) {
  const p = usePlayer();
  const ui = usePlayerUi();
  const menus = useMenus();
  const cur = p.current;
  const full = () => window.dispatchEvent(new CustomEvent('mmm:fullplayer'));
  return (
    <div className="mp" data-style={ui.style} data-size={ui.size} data-tint={ui.tint ? '1' : undefined} data-seek={ui.seek} role="region" aria-label="Now playing" onContextMenu={(e) => cur && menus.nowPlaying(e, { onFull: full })}>
      {ui.seek === 'top' && <SeekBar thin />}
      <div className="mp-left">
        {ui.cover && (
          <span className="mp-cover">
            <Cover pid={cur?.pid} id={cur?.coverArt} size={120} icon={Music2} />
          </span>
        )}
        <div className="mp-meta">
          {!cur && <span>Nothing playing</span>}
          {cur && <b className="ellipsis" title={cur.title}>{cur.title}</b>}
          {cur && <span className="ellipsis">{cur.artist && !cur.radio ? <ArtistLinks song={cur} /> : cur.artist}</span>}
          {cur?.album && !cur.radio && <small className="ellipsis"><AlbumLink song={cur} /></small>}
          {cur?.radio && <StationType info={cur.radioInfo} />}
        </div>
      </div>
      <div className="mp-center">
        <ControlRow ids={ui.mini.center} onExtras={onExtras} className="ctl" bar />
        {ui.seek === 'under' && <SeekBar />}
      </div>
      <div className="mp-right"><ControlRow ids={ui.mini.right} onExtras={onExtras} bar /></div>
    </div>
  );
}
