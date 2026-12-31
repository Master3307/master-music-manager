import { useEffect, useMemo, useRef, useState } from 'react';
import { DEVICE_ID, useSync, send, setSyncHandlers, deviceName, labelled } from './sync.js';

const SONG_KEYS = ['uid', 'pid', 'id', 'localId', 'title', 'artist', 'album', 'albumId', 'artistId', 'duration', 'radio', 'station', 'coverArt', 'rating', 'remoteId'];
const slim = (q) => q.slice(0, 300).map((s) => Object.fromEntries(SONG_KEYS.filter((k) => s[k] != null).map((k) => [k, s[k]])));

/**
 * Puts the player on the account's other windows. When this window plays, it tells the others what and where. When another one plays,
 * this one shows that song and its buttons control that window ("remote"). `local` is the player as it is without all this.
 */
export function usePlayerSync(local) {
  const sync = useSync();
  const ref = useRef(local);
  ref.current = local;
  const remoteOn = Boolean(sync.active && sync.active !== DEVICE_ID && sync.state);
  const [, tick] = useState(0);
  const sentOnce = useRef(false);

  // What this window plays is told to the others (only once it has played, so a window that just opened never overwrites the account's state).
  const publish = () => {
    const p = ref.current;
    if (!p.queue.length || (!p.playing && !sentOnce.current)) return;
    sentOnce.current = true;
    send({ kind: 'state', state: { queue: slim(p.queue), index: p.index, time: Math.round(p.time * 10) / 10, playing: p.playing, shuffle: p.shuffle, repeat: p.repeat, volume: p.volume } });
  };
  useEffect(() => { if (!remoteOn) publish(); }, [local.current?.uid, local.playing, local.index, local.queue.length, local.shuffle, local.repeat, remoteOn]);
  useEffect(() => {
    if (remoteOn || !local.playing) return undefined;
    const t = setInterval(publish, 5000);
    return () => clearInterval(t);
  }, [remoteOn, local.playing]);
  // A jump in the song (the person seeks) is told straight away.
  const lastTime = useRef(0);
  useEffect(() => {
    if (!remoteOn && local.playing && Math.abs(local.time - lastTime.current) > 3) publish();
    lastTime.current = local.time;
  }, [local.time]);
  // The position of a remote song moves on its own between messages.
  useEffect(() => {
    if (!remoteOn || !sync.state?.playing) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [remoteOn, sync.state?.playing]);

  // A window with nothing of its own, and nothing playing elsewhere: it picks up where the account last was (paused, at the same second).
  const restored = useRef(false);
  useEffect(() => {
    const p = ref.current;
    if (restored.current || !sync.connected || sync.active || !sync.restored || !sync.state?.queue?.length || p.queue.length || p.playing) return;
    restored.current = true;
    p.restore(sync.state.queue, sync.state.index || 0, sync.state.time || 0);
  }, [sync.connected, sync.active, sync.restored, sync.state]);

  // What other windows ask of this one.
  useEffect(() => setSyncHandlers({
    command: ({ cmd, arg }) => {
      const p = ref.current;
      if (cmd === 'toggle') p.toggle();
      else if (cmd === 'play') p.play();
      else if (cmd === 'pause') p.pause();
      else if (cmd === 'next') p.next();
      else if (cmd === 'prev') p.prev();
      else if (cmd === 'seek') p.seek(Number(arg) || 0);
      else if (cmd === 'jump') p.jump(Number(arg) || 0);
      else if (cmd === 'shuffle') p.setShuffle(Boolean(arg));
      else if (cmd === 'repeat') p.setRepeat(arg);
      else if (cmd === 'volume') p.setVolume(Math.min(1, Math.max(0, Number(arg) || 0)));
      else if (cmd === 'playList' && arg?.songs?.length) p.playList(arg.songs, arg.start || 0, arg.pid);
    },
    release: () => ref.current.pause(), // another window took over
    takeover: (state) => {
      const p = ref.current;
      if (!state?.queue?.length) return;
      p.playList(state.queue, state.index || 0);
      // Continue from where it was: the position is set once the song has loaded.
      const want = Number(state.time) || 0;
      let tries = 0;
      const t = setInterval(() => {
        const q = ref.current;
        if (q.duration > 0 || ++tries > 40) {
          clearInterval(t);
          if (want > 1) q.seek(want);
          if (state.playing === false) q.pause();
        }
      }, 150);
    },
  }), []);

  return useMemo(() => {
    if (!remoteOn) return local;
    const st = sync.state;
    const queue = st.queue || [];
    const cur = queue[st.index] || null;
    const cmd = (c, arg) => send({ kind: 'command', to: sync.active, cmd: c, arg });
    const name = labelled(sync.devices).find((d) => d.id === sync.active)?.name || 'another device';
    return {
      ...local,
      queue, index: st.index || 0, current: cur, playing: Boolean(st.playing),
      get time() { return Math.max(0, (st.time || 0) + (st.playing ? (Date.now() - sync.receivedAt + (sync.age || 0)) / 1000 : 0)); },
      get duration() { return cur?.duration || 0; },
      get live() { return null; },
      shuffle: Boolean(st.shuffle), repeat: st.repeat || 'off', buffering: false, error: null,
      play: () => cmd('play'), pause: () => cmd('pause'), toggle: () => cmd('toggle'), next: () => cmd('next'), prev: () => cmd('prev'), seek: (t) => cmd('seek', t), jump: (i) => cmd('jump', i),
      setShuffle: (v) => cmd('shuffle', v), setRepeat: (v) => cmd('repeat', v), setVolume: (v) => cmd('volume', v),
      playList: (songs, start = 0, pid) => cmd('playList', { songs: songs.filter(Boolean).slice(0, 300).map((s) => ({ ...s, pid: s.pid || pid })), start, pid }),
      remote: { id: sync.active, name },
    };
  }, [local, remoteOn, sync.state, sync.active, sync.devices, sync.receivedAt, sync.age]);
}

/** Move playback to this window: it continues from where the other one is. */
export function playHere(p) {
  const st = p.remote ? { queue: slim(p.queue), index: p.index, time: Math.round(p.time * 10) / 10, playing: true, shuffle: p.shuffle, repeat: p.repeat } : null;
  send({ kind: 'transfer', to: DEVICE_ID, state: st });
}
/** Move playback to another window. */
export function playOn(p, deviceId) {
  const here = !p.remote;
  send({ kind: 'transfer', to: deviceId, state: here ? { queue: slim(p.queue), index: p.index, time: Math.round(p.time * 10) / 10, playing: true, shuffle: p.shuffle, repeat: p.repeat } : null });
  if (here) p.pause();
}
export { deviceName };
