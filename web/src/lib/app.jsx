import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, get, events } from './api.js';
import { applyAppearance, setThemes } from './theme.js';
import { store } from './util.js';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);
const LiveCtx = createContext(null);
/** { jobs, logs, tasks, toasts }: changes several times a second while something runs, so only what shows it listens. */
export const useLive = () => useContext(LiveCtx);

/**
 * What the current library can do, so every page shows what makes sense:
 *  local   – a folder only: files, tags, organizing, no favorites / radio
 *  service – a server only: playing, playlists, favorites; editing needs a folder
 *  linked  – both: everything
 */
export function capsOf(profile) {
  if (!profile) return { mode: 'none' };
  const f = profile.features || {};
  const hasFolder = Boolean(profile.localPath);
  const hasService = Boolean(f.service);
  const online = hasService ? profile.status?.online !== false : null;
  return {
    mode: hasFolder && hasService ? 'linked' : hasFolder ? 'local' : 'service',
    files: hasFolder,
    service: hasService,
    online,
    offline: hasService && profile.status?.online === false,
    playlists: true,
    favorites: hasService && f.favorites,
    ratings: hasService ? f.ratings : hasFolder,
    ratedSort: hasService ? Boolean(f.ratings) && profile.kind !== 'jellyfin' : hasFolder, // "highest rated" lists (Jellyfin's likes are not stars)
    radio: hasService && f.radio,
    shares: true,
    serviceShares: hasService && f.shares,
    native: hasService && Boolean(f.native),
    smart: (hasFolder && (f.smart || !hasService)) || (hasService && Boolean(f.native)),
    podcasts: hasService && f.podcasts,
    scan: hasService && f.scan,
    fullScan: hasService && f.fullScan,
    plugin: Boolean(f.plugin),
    kind: profile.kind,
    kindLabel: profile.kindLabel,
  };
}

export function AppProvider({ children }) {
  const [me, setMe] = useState(null);
  const [settings, setSettings] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [pid, setPidState] = useState(() => store.get('profile', null));
  const [toasts, setToasts] = useState([]);
  const [jobs, setJobs] = useState({});
  const [logs, setLogs] = useState({});
  const [themes, setThemeList] = useState([]);
  const [fields, setFields] = useState(null);
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState(null); // the server couldn't be reached (or broke) while starting
  const [update, setUpdate] = useState(null);
  const jobWaiters = useRef(new Map());

  const toast = useCallback((msg, opts = {}) => {
    const id = Math.random().toString(36).slice(2);
    const t = { id, msg, kind: opts.kind || 'ok', action: opts.action };
    setToasts((x) => [...x.slice(-3), t]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), opts.ms || (t.kind === 'error' ? 7000 : 3800));
  }, []);
  const fail = useCallback((e) => toast(e?.message || String(e), { kind: 'error' }), [toast]);

  // Which optional features this install still has (Settings → Features); everything shows until the server has answered.
  const [features, setFeatures] = useState(null);
  const has = useCallback((id) => !features || features.includes(id), [features]);
  const loadMe = useCallback(async () => {
    const m = await get('auth/me');
    setMe(m);
    return m;
  }, []);
  // Look settings are personal: the admin's choice is the default, and anyone
  // (also people who aren't logged in) can override it for themselves.
  const loadSettings = useCallback(async () => {
    const s = await get('settings');
    const mine = { ...store.get('myLook', {}), ...(me?.user?.prefs?.look || {}) };
    const merged = { ...s, appearance: { ...s.appearance, ...mine }, serverAppearance: s.appearance };
    setSettings(merged);
    applyAppearance(merged.appearance);
    return merged;
  }, [me]);
  const loadProfiles = useCallback(async () => {
    const list = await get('profiles');
    setProfiles(list);
    return list;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [m, t] = await Promise.all([loadMe(), get('themes').catch(() => [])]);
        setThemes(t);
        setThemeList(t);
        if (m.user || m.guest) {
          await Promise.all([loadSettings(), loadProfiles()]);
          get('library/fields').then(setFields).catch(() => {});
          get('update').then(setUpdate).catch(() => {});
        }
      } catch (e) {
        console.error(e);
        setBootError(e);
      } finally {
        setReady(true);
      }
    })();
    // Runs once on start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the system's light / dark switch.
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const fn = () => settings && applyAppearance(settings.appearance);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [settings]);

  const [rev, setRev] = useState(0);
  // Things the interface does in the background (saving a song …): shown in Activity next to the server's jobs.
  const [tasks, setTasks] = useState([]);
  /** Clear the activity list: one finished entry, or every finished one. Jobs are forgotten on the server too. */
  const clearActivity = useCallback(async (one) => {
    if (one) {
      if (one.task) return setTasks((l) => l.filter((x) => x.id !== one.id));
      return api(`jobs/${one.id}`, { method: 'DELETE' });
    }
    setTasks((l) => l.filter((x) => ['queued', 'running'].includes(x.status)));
    await api('jobs', { method: 'DELETE' });
  }, []);
  const task = useCallback(async (title, fn) => {
    const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const upd = (patch) => setTasks((l) => l.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    setTasks((l) => [{ id, title, status: 'running', task: true, created_at: Date.now() }, ...l].slice(0, 30));
    try {
      const r = await fn();
      upd({ status: 'done', finished_at: Date.now() });
      return r;
    } catch (e) {
      upd({ status: 'failed', error: e.message, finished_at: Date.now() });
      throw e;
    }
  }, []);
  // Live jobs.
  useEffect(() => {
    if (!me || (!me.user && !me.guest)) return;
    get('jobs', { limit: 50 })
      .then((list) => setJobs(Object.fromEntries(list.map((j) => [j.id, j]))))
      .catch(() => {});
    // A job reading 2000 files sends thousands of log lines and progress
    // updates; they are collected and applied at most four times a second.
    const batch = { jobs: {}, logs: {}, timer: null };
    const flush = () => {
      batch.timer = null;
      const jobsNow = batch.jobs;
      const logsNow = batch.logs;
      batch.jobs = {};
      batch.logs = {};
      if (Object.keys(jobsNow).length) setJobs((x) => ({ ...x, ...jobsNow }));
      if (Object.keys(logsNow).length)
        setLogs((x) => {
          const next = { ...x };
          for (const [id, text] of Object.entries(logsNow)) next[id] = ((next[id] || '') + text).slice(-200_000);
          return next;
        });
    };
    const later = () => {
      if (!batch.timer) batch.timer = setTimeout(flush, 250);
    };
    const stop = events({
      job: (e) => {
        batch.jobs[e.job.id] = e.job;
        const w = jobWaiters.current.get(e.job.id);
        if (w && !['queued', 'running'].includes(e.job.status)) {
          jobWaiters.current.delete(e.job.id);
          flush(); // finished: show it right away
          w(e.job);
        } else later();
      },
      log: (e) => {
        batch.logs[e.id] = (batch.logs[e.id] || '') + e.text;
        later();
      },
      // Songs were edited, moved, added or removed (by anyone, or by a background job): every open list asks again.
      changed: (e) => {
        setRev((n) => n + 1);
        window.dispatchEvent(new CustomEvent('mmm:changed', { detail: e }));
      },
      cleared: (e) => setJobs((x) => Object.fromEntries(Object.entries(x).filter(([id, j]) => (e.ids ? !e.ids.includes(id) : ['queued', 'running'].includes(j.status))))),
    });
    return () => {
      clearTimeout(batch.timer);
      stop?.();
    };
  }, [me]);

  /** Resolve when a job ends (for "do X, then refresh"). */
  // A job fetched on its own (when live updates didn't bring it).
  const putJob = useCallback((j) => j?.id && setJobs((x) => (x[j.id]?.status === j.status && x[j.id]?.progress === j.progress && x[j.id]?.detail === j.detail ? x : { ...x, [j.id]: j })), []);
  // Jobs started from the interface: the dock at the bottom shows their progress.
  const [watched, setWatched] = useState([]);
  const unwatch = useCallback((id) => setWatched((w) => w.filter((x) => x !== id)), []);
  const afterJob = useCallback((id) => new Promise((resolve) => {
    setWatched((w) => (w.includes(id) ? w : [...w, id].slice(-8)));
    jobWaiters.current.set(id, resolve);
    get(`jobs/${id}`).then((j) => {
      if (!['queued', 'running'].includes(j.status)) {
        jobWaiters.current.delete(id);
        resolve(j);
      }
    }).catch(() => {});
  }), []);

  const setPid = useCallback((id) => {
    setPidState(id);
    store.set('profile', id);
  }, []);
  const profile = useMemo(() => profiles.find((p) => p.id === pid) || profiles[0] || null, [profiles, pid]);
  const caps = useMemo(() => capsOf(profile), [profile]);

  const saveSetting = useCallback(
    async (key, value, { forEveryone } = {}) => {
      if (key === 'appearance' && !(forEveryone && me?.perms?.includes('manage'))) {
        const mine = { ...store.get('myLook', {}), ...value };
        store.set('myLook', mine);
        if (me?.user) api('account/prefs', { method: 'PUT', body: { look: mine } }).catch(() => {});
        setSettings((s) => {
          const appearance = { ...s.appearance, ...value };
          applyAppearance(appearance);
          return { ...s, appearance };
        });
        return value;
      }
      const v = await api(`settings/${key}`, { method: 'PUT', body: value });
      setSettings((s) => {
        const n = { ...s, [key]: v };
        if (key === 'appearance') {
          n.serverAppearance = v;
          n.appearance = { ...v, ...store.get('myLook', {}) };
          applyAppearance(n.appearance);
        }
        return n;
      });
      return v;
    },
    [me],
  );
  const resetMyLook = useCallback(() => {
    store.set('myLook', {});
    if (me?.user) api('account/prefs', { method: 'PUT', body: { look: {} } }).catch(() => {});
    setSettings((s) => {
      applyAppearance(s.serverAppearance);
      return { ...s, appearance: s.serverAppearance };
    });
  }, [me]);

  useEffect(() => {
    if (me) get('features').then((r) => setFeatures(r.enabled)).catch(() => {});
  }, [me?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const reloadFeatures = useCallback(() => get('features').then((r) => setFeatures(r.enabled)).catch(() => {}), []);
  const can = useCallback((perm) => Boolean(me?.perms?.includes(perm)), [me]);
  const value = useMemo(() => ({
    features, has, reloadFeatures,
    ready, bootError, rev, task, clearActivity, me, loadMe, settings, setSettings, loadSettings, saveSetting, resetMyLook, profiles, loadProfiles, profile, pid: profile?.id, setPid, caps,
    toast, fail, afterJob, watched, unwatch, putJob, themes, fields, update, setUpdate,
    isAdmin: me?.perms?.includes('manage') || false,
    can,
    listenOnly: Boolean(me?.listenOnly),
  }), [features, has, reloadFeatures, ready, bootError, rev, task, clearActivity, me, loadMe, settings, loadSettings, saveSetting, resetMyLook, profiles, loadProfiles, profile, setPid, caps, toast, fail, afterJob, watched, unwatch, putJob, themes, fields, update, can]);
  const live = useMemo(() => ({ jobs, logs, tasks, toasts }), [jobs, logs, tasks, toasts]);
  return (
    <AppCtx.Provider value={value}>
      <LiveCtx.Provider value={live}>{children}</LiveCtx.Provider>
    </AppCtx.Provider>
  );
}

// What pages loaded last, by name and what they asked for: going back to a page shows it at once, and it is refreshed behind it.
const pageCache = new Map();
export const cached = (key) => pageCache.get(key);
export const remember = (key, data) => {
  pageCache.delete(key); // (so the newest is last)
  pageCache.set(key, data);
  if (pageCache.size > 60) pageCache.delete(pageCache.keys().next().value);
};

/**
 * Load data with loading / error state; re-runs when deps change. With a `name` the answer is kept, so opening the page again
 * shows it at once (no placeholder, and Back finds its scroll position) while the fresh answer is fetched.
 * `fn` gets the kept answer, for what should not change under someone's eyes (a random selection).
 */
export function useLoad(fn, deps = [], name) {
  const key = name ? `${name} ${JSON.stringify(deps)}` : null;
  const [state, setState] = useState(() => ({ key, data: cached(key) ?? null, loading: !cached(key), error: null }));
  const counter = useRef(0);
  const app = useApp();
  const rev = app?.rev || 0;
  const reload = useCallback((silent) => {
    const n = ++counter.current;
    if (silent !== true) setState((s) => ({ ...s, loading: true, error: null }));
    return Promise.resolve()
      .then(() => fn(key ? cached(key) : undefined))
      .then((data) => {
        if (n !== counter.current) return;
        if (key) remember(key, data);
        setState({ key, data, loading: false, error: null });
      })
      .catch((error) => {
        if (n !== counter.current) return;
        // Refreshing in the background while the server is away for a moment: what is on screen stays.
        const keep = silent === true && (!error.status || error.status >= 500);
        setState((s) => (keep && s.data ? { ...s, loading: false } : { ...s, loading: false, error }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    const hit = key && cached(key);
    if (hit) setState({ key, data: hit, loading: false, error: null });
    reload(Boolean(hit));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  // Something changed somewhere: show the new state without a loading flash.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else reload(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);
  // Other deps than the ones the state is for (from one album to the next): never the old page's data under the new address.
  const shown = key && state.key !== key ? { data: cached(key) ?? null, loading: !cached(key), error: null } : state;
  return { data: shown.data, loading: shown.loading, error: shown.error, reload, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

/**
 * One job, always up to date: from the live updates when they come, else
 * asked for every 2 s until it's finished (old jobs after a reload, or a
 * connection that doesn't pass live updates).
 */
export function useJob(id) {
  const { putJob } = useApp();
  const { jobs } = useLive();
  if (id && typeof id !== 'string') id = id.id; // never ask for "[object Object]"
  const j = id ? jobs[id] : null;
  const live = !j || ['queued', 'running'].includes(j.status);
  const seen = useRef({ at: 0, key: '' });
  const key = j ? `${j.status}:${j.progress}:${j.detail}` : '';
  if (key !== seen.current.key) seen.current = { at: Date.now(), key };
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!id || !live || gone) return;
    const tick = async () => {
      if (j && Date.now() - seen.current.at < 2500) return; // live updates are arriving
      try {
        const r = await get(`jobs/${id}`, { tail: 1 });
        if (r?.id) putJob(r);
        else setGone(true); // an answer without a job in it: it no longer exists
      } catch (e) {
        if (e.status === 404) setGone(true);
      }
    };
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, live, gone]);
  return gone ? { id, status: 'gone', title: '', detail: '' } : j;
}
