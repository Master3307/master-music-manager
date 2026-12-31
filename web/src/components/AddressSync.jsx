import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { usePlayer, usePlayerClock, streamKey } from '../lib/player.jsx';
import { useApp } from '../lib/app.jsx';
import { get, post, put } from '../lib/api.js';
import { store } from '../lib/util.js';
import { parseHash, withHash, fmtT } from '../lib/links.js';

// What the address bar says about playback (see lib/links.js): #now=<song>&t=<how far>&queue=<saved queue>.
// It follows the player without making history entries, never goes to the server (it is the # part), and a link
// that carries it picks up where it was left, paused: browsers don't allow sound to start by itself.
const QUEUE_DELAY = 2500;

/** A saved queue for the logged-in person, kept up to date as the queue changes. Returns its id (or null). */
function useServerQueue(enabled) {
  const p = usePlayer();
  const [id, setId] = useState(() => store.get('queueId', null));
  const idRef = useRef(id);
  idRef.current = id;
  useEffect(() => {
    if (!enabled || !p.queue.length) return undefined;
    const t = setTimeout(async () => {
      // A window around the song playing, never the whole 5000-song shuffle.
      const from = Math.max(0, Math.min(p.index - 50, p.queue.length - 500));
      const items = p.queue.slice(from, from + 500);
      const body = { items, index: p.index - from };
      try {
        if (idRef.current) await put(`queue/${idRef.current}`, body);
        else throw Object.assign(new Error('new'), { status: 404 });
      } catch (e) {
        if (e.status !== 404 && e.message !== 'new') return;
        try {
          const r = await post('queue', body);
          store.set('queueId', r.id);
          setId(r.id);
        } catch {}
      }
    }, QUEUE_DELAY);
    return () => clearTimeout(t);
  }, [enabled, p.queue, p.index]);
  return enabled ? id : null;
}

export function AddressSync() {
  const p = usePlayer();
  const { me, pid, toast } = useApp();
  const loc = useLocation();
  const user = Boolean(me?.user?.id);
  // Saved queues belong to people who keep their own things (visitors may not).
  const qid = useServerQueue(user && Boolean(me?.perms?.includes('personal')));
  // Read once, before anything is written back, so the link wins over what this browser remembers.
  const link = useRef(parseHash(window.location.hash));
  const opened = useRef(false);

  // 1. A link that carries playback: put it back (once, when we know who is looking).
  useEffect(() => {
    if (opened.current || !me || (!link.current.now && !link.current.queue)) return;
    opened.current = true;
    const { now, t, queue } = link.current;
    (async () => {
      let items = null;
      let index = 0;
      if (queue && user) {
        try {
          const r = await get(`queue/${encodeURIComponent(queue)}`);
          items = r.items;
          index = r.index;
          store.set('queueId', queue);
        } catch {}
      }
      if (items?.length && now) {
        const i = items.findIndex((s) => streamKey(s) === now || String(s.id) === now);
        if (i >= 0) index = i;
      } else if (now) {
        // No queue (or it isn't yours): the song alone, if this library has it.
        try {
          const s = now.startsWith('l:') ? await get(`p/${pid}/tracks/${encodeURIComponent(now.slice(2))}`).then((x) => ({ ...x, id: now, localId: Number(now.slice(2)) })) : await get(`p/${pid}/songs/${encodeURIComponent(now)}`);
          items = [s];
        } catch {}
      }
      if (items?.length) {
        p.restore(items, index, t || 0, pid);
        toast(`Back at “${items[index].title}”${t > 2 ? ` at ${fmtT(t)}` : ''}. Press play to go on.`);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  // 2. The address follows the player.
  const key = p.current && !p.current.radio ? streamKey(p.current) : null;
  // While playing, every 10 seconds is enough; paused or seeking, the exact second.
  const { time } = usePlayerClock();
  const bucket = p.playing ? Math.floor(time / 10) * 10 : Math.floor(time);
  useEffect(() => {
    // The link we opened has not been put back yet: leave it alone.
    if ((link.current.now || link.current.queue) && !opened.current && me) return;
    const next = withHash(window.location.hash, { now: key, t: key && bucket >= 3 ? bucket : null, queue: key && qid ? qid : null });
    if (next !== window.location.hash) window.history.replaceState(window.history.state, '', `${loc.pathname}${loc.search}${next}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, bucket, qid, loc.key, me]);

  // 3. #song=<id>: scroll to that song in the list and light it up.
  useEffect(() => {
    const target = parseHash(window.location.hash).song;
    if (!target) return undefined;
    let tries = 0;
    const timer = setInterval(() => {
      const el = [...document.querySelectorAll('[data-song-id]')].find((e) => e.dataset.songId === target);
      if (el || ++tries > 20) {
        clearInterval(timer);
        if (el) {
          el.scrollIntoView({ block: 'center' });
          el.classList.add('song-flash');
          setTimeout(() => el.classList.remove('song-flash'), 2400);
        }
      }
    }, 150);
    return () => clearInterval(timer);
  }, [loc.key]);
  return null;
}
