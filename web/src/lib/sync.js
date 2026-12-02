// Playback shared between this account's open windows (Spotify Connect style). This file knows who is out there and who is playing;
// lib/playerSync.js connects it to the player.
import { useSyncExternalStore } from 'react';
import { sendLive, onLiveOpen, onSyncFrame } from './api.js';
import { store } from './util.js';

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());
/** One per window (a reload keeps it, a new window has its own). */
export const DEVICE_ID = (() => {
  try {
    let v = sessionStorage.getItem('mmm.deviceId');
    if (!v) { v = newId(); sessionStorage.setItem('mmm.deviceId', v); }
    return v;
  } catch { return newId(); }
})();

/** "Firefox on Linux": what to call this window to the others. */
export function defaultDeviceName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
export const deviceName = () => store.get('deviceName', '') || defaultDeviceName();
export const setDeviceName = (name) => { store.set('deviceName', String(name || '').slice(0, 60)); send({ kind: 'hello', id: DEVICE_ID, name: deviceName() }); };

let snap = { connected: false, devices: [], active: null, state: null, receivedAt: 0, age: 0 };
const subs = new Set();
const set = (patch) => { snap = { ...snap, ...patch }; subs.forEach((fn) => fn()); };
export const useSync = () => useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn); }, () => snap);
export const send = (data) => sendLive('sync', data);

// The player says what to do when something arrives for it.
let handlers = {};
export const setSyncHandlers = (h) => { handlers = h; return () => { handlers = {}; }; };

onLiveOpen(() => {
  set({ connected: true });
  send({ kind: 'hello', id: DEVICE_ID, name: deviceName() });
});
onSyncFrame((f) => {
  if (f.kind === 'hello') set({ connected: true, devices: f.devices, active: f.active, state: f.state || null, receivedAt: Date.now(), age: f.age || 0, restored: !f.live });
  else if (f.kind === 'devices') set({ devices: f.devices, active: f.active });
  else if (f.kind === 'state') set({ active: f.active, state: f.state, receivedAt: Date.now(), age: f.age || 0, restored: false });
  else if (f.kind === 'command') handlers.command?.(f);
  else if (f.kind === 'release') handlers.release?.(f);
  else if (f.kind === 'takeover') handlers.takeover?.(f.state);
});

/** Windows with the same name ("Chrome on Linux" twice) get a number, so they can be told apart. */
export function labelled(devices) {
  const count = new Map();
  for (const d of devices) count.set(d.name, (count.get(d.name) || 0) + 1);
  const seen = new Map();
  return devices.map((d) => {
    if (count.get(d.name) < 2) return d;
    const n = (seen.get(d.name) || 0) + 1;
    seen.set(d.name, n);
    return { ...d, name: `${d.name} (${n})` };
  });
}
