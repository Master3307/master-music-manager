import { useEffect, useState } from 'react';
import { Speaker, MonitorSmartphone, Check, Pencil, Volume2, Unplug } from 'lucide-react';
import { usePlayer } from '../lib/player.jsx';
import { useApp } from '../lib/app.jsx';
import { useSync, DEVICE_ID, defaultDeviceName, setDeviceName, labelled } from '../lib/sync.js';
import { playHere, playOn } from '../lib/playerSync.js';
import { Menu, MenuItem, MenuSep } from './ui.jsx';
import { cx } from '../lib/util.js';

/** This window's own sound outputs (speakers, headphones, Bluetooth), where the browser lets a page choose. */
function useOutputs(open) {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!open || !navigator.mediaDevices?.enumerateDevices || !('setSinkId' in HTMLMediaElement.prototype)) return;
    navigator.mediaDevices.enumerateDevices().then((d) => setList(d.filter((x) => x.kind === 'audiooutput'))).catch(() => {});
  }, [open]);
  return list;
}

/** Pick where the music plays: one of your open windows (a phone, a laptop, another tab) or a sound output of this one. */
export function DevicesButton({ className }) {
  const { me } = useApp();
  const p = usePlayer();
  const sync = useSync();
  const [at, setAt] = useState(null);
  const [sink, setSink] = useState('default');
  const outputs = useOutputs(Boolean(at));
  const others = labelled(sync.devices).filter((d) => d.id !== DEVICE_ID);
  const remote = Boolean(p.remote);
  if (!sync.connected || me?.demo) return null; // the demo's windows are never connected to each other
  const rename = () => { const n = window.prompt('Name this device', defaultDeviceName()); if (n !== null) setDeviceName(n.trim()); };
  return (
    <>
      <button className={cx('btn icon ghost pc', remote && 'on', className)} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.right, y: r.top - 6 }); }} aria-label="Devices: choose where it plays" title={remote ? `Playing on ${p.remote.name}` : 'Devices: choose where it plays'}>
        {remote ? <MonitorSmartphone /> : <Speaker />}
      </button>
      {at && (
        <Menu at={at} align="right" onClose={() => setAt(null)}>
          <div className="menu-label">Play on</div>
          <MenuItem icon={!remote ? Check : Speaker} onClick={() => { if (remote) playHere(p); setAt(null); }} hint={!remote ? 'playing here' : undefined}>This device</MenuItem>
          {others.map((d) => (
            <MenuItem key={d.id} icon={d.active ? Check : MonitorSmartphone} onClick={() => { if (!d.active) playOn(p, d.id); setAt(null); }} hint={d.active ? 'playing' : undefined}>{d.name}</MenuItem>
          ))}
          {!others.length && <div className="menu-label faint" style={{ textTransform: 'none' }}>No other windows are open. Open this on a phone or another computer with your account to play there.</div>}
          {outputs.length > 1 && !remote && (
            <>
              <MenuSep />
              <div className="menu-label">Sound output of this device</div>
              {outputs.map((o) => <MenuItem key={o.deviceId} icon={sink === o.deviceId ? Check : Volume2} onClick={async () => { try { await p.setSink(o.deviceId); setSink(o.deviceId); } catch { /* not allowed: stays where it was */ } setAt(null); }}>{o.label || (o.deviceId === 'default' ? 'Default output' : 'Output')}</MenuItem>)}
            </>
          )}
          <MenuSep />
          <MenuItem icon={Pencil} onClick={() => { setAt(null); rename(); }}>Rename this device…</MenuItem>
        </Menu>
      )}
    </>
  );
}

/** Shown while another window of the account is playing and this one is its remote control. */
export function ConnectedBar() {
  const p = usePlayer();
  if (!p.remote) return null;
  return (
    <div className="connected-bar" role="status">
      <MonitorSmartphone size={16} />
      <span className="grow ellipsis">Connected to <b>{p.remote.name}</b>. This window controls it.</span>
      <button className="btn small primary" onClick={() => playHere(p)}>Play here</button>
    </div>
  );
}
export { Unplug };
