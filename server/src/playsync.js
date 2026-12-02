// Playback shared between your devices, like Spotify Connect: every open window of an account tells the server what it is playing,
// the others show it and can control it ("remote"), and playback can be moved from one window to another.
// Only accounts take part (a visitor has nothing of their own to sync). Nothing but the last state is kept: the devices are the open windows.
import { db, now } from './db.js';

const MAX_STATE = 200_000; // a long queue is fine, a huge one is not
const hubs = new Map(); // account -> { devices: Map(id -> { id, name, ws, seen }), active: id | null, state: object | null }
const hubOf = (key) => {
  if (!hubs.has(key)) hubs.set(key, { devices: new Map(), active: null, state: null, savedAt: 0 });
  return hubs.get(key);
};
// In the public demo everybody is the same account, so nothing may be shared or resumed between windows: no key, no sync.
export const accountKey = (user) => (process.env.MMM_DEMO === '1' ? null : user?.id || (user?.anonymous && !user.guest ? 'anon' : null));

export const saved = (key) => {
  const row = db.prepare('SELECT state, updated_at FROM play_state WHERE user_id = ?').get(key);
  return row ? { ...JSON.parse(row.state), savedAt: row.updated_at } : null;
};
function save(key, hub, force = false) {
  if (!hub.state || (!force && now() - hub.savedAt < 5000)) return;
  hub.savedAt = now();
  db.prepare('INSERT INTO play_state (user_id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at').run(key, JSON.stringify(hub.state), now());
}

const send = (d, payload) => d.ws.readyState === 1 && d.ws.send(JSON.stringify({ type: 'sync', data: payload }));
const listOf = (hub) => [...hub.devices.values()].map((d) => ({ id: d.id, name: d.name, active: hub.active === d.id }));
const everyone = (hub, payload, except) => hub.devices.forEach((d) => d.id !== except && send(d, payload));
const announce = (hub) => everyone(hub, { kind: 'devices', devices: listOf(hub), active: hub.active });

/** A window connected (the WebSocket of a logged-in account). */
export function attach(ws, user) {
  const key = accountKey(user);
  if (!key) return;
  const hub = hubOf(key);
  let me = null;
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m?.type !== 'sync' || !m.data) return;
    const d = m.data;
    if (d.kind === 'hello') {
      if (typeof d.id !== 'string' || d.id.length > 64) return;
      me = { id: d.id, name: String(d.name || 'A device').slice(0, 60), ws, seen: now() };
      hub.devices.get(d.id)?.ws.close?.(); // the same window connecting again
      hub.devices.set(me.id, me);
      // The newcomer is told who is playing what, and the others that it arrived.
      const known = hub.state ?? saved(key);
      send(me, { kind: 'hello', devices: listOf(hub), active: hub.active, state: known, age: known ? Math.max(0, now() - (known.at || known.savedAt || now())) : 0, live: Boolean(hub.active) });
      everyone(hub, { kind: 'devices', devices: listOf(hub), active: hub.active }, me.id);
      return;
    }
    if (!me) return;
    me.seen = now();
    if (d.kind === 'state') {
      if (JSON.stringify(d.state || '').length > MAX_STATE) return;
      // A window that is playing is the active one; a window that is not does not push another one off.
      if (d.state?.playing && hub.active !== me.id) {
        const old = hub.devices.get(hub.active);
        hub.active = me.id;
        if (old) send(old, { kind: 'release', to: me.id });
        announce(hub);
      }
      if (hub.active === me.id || (!hub.active && d.state)) {
        hub.state = { ...d.state, at: now(), from: me.id };
        everyone(hub, { kind: 'state', state: hub.state, active: hub.active, age: 0 }, me.id);
        save(key, hub, d.state?.playing === false);
      }
    } else if (d.kind === 'command' && typeof d.to === 'string') {
      const target = hub.devices.get(d.to);
      if (target) send(target, { kind: 'command', cmd: String(d.cmd).slice(0, 20), arg: d.arg, from: me.id });
    } else if (d.kind === 'transfer' && typeof d.to === 'string') {
      // Move playback to another window: it gets the state to continue from, the one that played stops.
      const target = hub.devices.get(d.to);
      if (!target) return;
      const old = hub.devices.get(hub.active);
      const state = d.state && JSON.stringify(d.state).length <= MAX_STATE ? { ...d.state, at: now(), from: me.id } : hub.state;
      hub.active = target.id;
      hub.state = state;
      if (old && old.id !== target.id) send(old, { kind: 'release', to: target.id });
      send(target, { kind: 'takeover', state });
      announce(hub);
    }
  });
  ws.on('close', () => {
    if (!me || hub.devices.get(me.id)?.ws !== ws) return;
    hub.devices.delete(me.id);
    if (hub.active === me.id) hub.active = null; // the music stopped with its window; the state stays for the next one
    if (hub.state && hub.state.from === me.id) save(key, hub, true);
    if (!hub.devices.size) hubs.delete(key);
    else announce(hub);
  });
}

export function register(app) {
  // What this account last played: a window with nothing of its own can load it, paused.
  app.get('/api/playstate', (req, res) => res.set('Cache-Control', 'no-store').json({ state: saved(accountKey(req.user)) }));
}
