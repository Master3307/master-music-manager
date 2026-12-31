import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Upload, FolderUp, Check, CircleAlert, Wrench, RefreshCw, X, ClipboardPaste, FileAudio, Monitor, Server, ArrowRight, ChevronRight } from 'lucide-react';
import { useApp, useLoad, useJob, useLive } from '../lib/app.jsx';
import { get, post } from '../lib/api.js';
import { fmtSize, cx, plural, ago, isEnter } from '../lib/util.js';
import { Field, Notice, Spinner, Toggle, Progress, Segmented, JobDetails } from '../components/ui.jsx';
import { JobRow } from '../components/Shell.jsx';
import { FolderPicker } from '../components/FolderPicker.jsx';
import { useAdding } from '../lib/adding.jsx';
import { InboxPanel } from './Inbox.jsx';

// What each line is. Links go to the downloader, links to plain files are fetched, paths are folders on the server, the rest is searched by name.
const FILE_LINK = /\.(zip|rar|7z|tar|tgz|gz|bz2|xz|mp3|flac|wav|ogg|opus|m4a|aac|wma|aiff?|mp4|mkv|webm|mov)(\?|#|$)/i;
const SITE = /(spotify|youtube|youtu\.be|soundcloud|bandcamp|deezer|apple|mixcloud|audiomack|vimeo|tiktok|twitch|nicovideo|bilibili)/i;
export function classify(line) {
  const l = line.trim();
  if (/^(\/|~\/|file:\/\/|[A-Za-z]:[\\/])/.test(l)) return { kind: 'path', label: 'Folder or file on the server', path: l.replace(/^file:\/\//, '') };
  if (/^https?:\/\//i.test(l) && !l.includes('|')) {
    try {
      if (FILE_LINK.test(new URL(l).pathname + new URL(l).search) && !SITE.test(new URL(l).hostname)) return { kind: 'file-url', label: 'Direct file link' };
    } catch {}
  }
  return { kind: 'download' };
}

function useDetectLines(text) {
  const [out, setOut] = useState([]);
  useEffect(() => {
    const lines = text.split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 50);
    const t = setTimeout(async () => {
      const res = await Promise.all(lines.map((l) => {
        const c = classify(l);
        return c.kind !== 'download' ? { line: l, ...c } : post('downloads/detect', { input: l }).then((d) => ({ line: l, kind: 'download', ...d })).catch(() => ({ line: l, kind: 'download' }));
      }));
      setOut(res);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);
  return out;
}

export default function Add() {
  const { profiles, pid, settings, fail, toast, isAdmin, loadProfiles } = useApp();
  const { jobs } = useLive();
  const [target, setTarget] = useState(pid);
  const add = useAdding();
  const text = add.draft;
  const setText = add.setDraft;
  // Shared to the app from another one (YouTube, Spotify …): the link goes into the box.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const shared = [params.get('url'), params.get('text'), params.get('title')].filter(Boolean).join(' ');
    if (!shared) return;
    const links = shared.match(/https?:\/\/\S+/g);
    const add2 = links ? links.join('\n') : shared.trim();
    setText(text && text.trim() ? `${text.trim()}\n${add2}` : add2);
    setParams((x) => {
      x.delete('url');
      x.delete('text');
      x.delete('title');
      return x;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [review, setReview] = useState(settings?.downloads?.reviewBeforeImport !== false);
  const [video, setVideo] = useState(settings?.convert?.animatedCovers !== false);
  const mine = add.jobIds;
  const setMine = (fn) => add.addJobs(fn([]));
  const uploads = add.uploads;
  const [over, setOver] = useState(false);
  const [how, setHow] = useState('keep'); // keep | copy | move
  const [picker, setPicker] = useState(false);
  const [busyGo, setBusyGo] = useState(false);
  const [where, setWhere] = useState('device'); // device: this browser's own file picker; server: the folder browser on the server (admins)
  const boxRef = useRef(null);
  const tools = useLoad(() => get('downloads/tools'), []);
  const detected = useDetectLines(text);
  const folderInput = useRef(null);
  const fileInput = useRef(null);
  const privacy = settings?.privacy?.fullLocal;
  const libs = profiles.filter((p) => p.localPath);

  const queueFiles = (files) => add.addFiles(files, target);

  // Folders dropped from the file manager: walk them.
  const onDrop = async (e) => {
    e.preventDefault();
    setOver(false);
    const entries = [...(e.dataTransfer.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.length) return queueFiles(e.dataTransfer.files);
    const files = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) {
        const f = await new Promise((res) => entry.file(res));
        f.relPath = `${prefix}${f.name}`;
        files.push(f);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise((res) => reader.readEntries(res));
          if (!batch.length) break;
          for (const c of batch) await walk(c, `${prefix}${entry.name}/`);
        }
      }
    };
    for (const en of entries) await walk(en, '');
    queueFiles(files);
  };

  // One path on the server: leave it where it is (it becomes a library), or bring it through Check & import.
  const addPath = async (raw) => {
    if (how === 'keep') {
      const clean = raw.trim().replace(/\/+$/, '') || '/';
      const inside = profiles.find((p) => p.localPath && (clean === p.localPath.replace(/\/+$/, '') || clean.startsWith(`${p.localPath.replace(/\/+$/, '')}/`)));
      if (inside) {
        const r = await post(`p/${inside.id}/scan`, { full: false });
        setMine((m) => [r.job, ...m]);
        return `${clean} is part of ${inside.name}: reading it again`;
      }
      const name = clean.split('/').filter(Boolean).pop() || 'Music';
      const p = await post('profiles', { kind: 'local', name, localPath: clean });
      await loadProfiles();
      return `“${p.name}” is a library now; the files stay in ${clean}`;
    }
    const r = await post('inbox/from-path', { path: raw.trim(), move: how === 'move', profileId: target });
    setMine((m) => [r.job, ...m]);
    return 'Reading the folder';
  };
  // Whatever is in the box, line by line, goes where it belongs.
  const go = async () => {
    const lines = text.split(/\n+/).map((x) => x.trim()).filter(Boolean);
    if (!lines.length) return;
    setBusyGo(true);
    const said = [];
    try {
      const kinds = lines.map((l) => ({ l, ...classify(l) }));
      const dl = kinds.filter((k) => k.kind === 'download').map((k) => k.l);
      if (dl.length) {
        const r = await post('downloads', { input: dl.join('\n'), profileId: target, autoImport: !review, video });
        setMine((m) => [...r.jobs, ...m]);
        said.push(`${plural(r.jobs.length, 'download')} started`);
      }
      for (const k of kinds.filter((x) => x.kind === 'file-url')) {
        const r = await post('inbox/from-url', { url: k.l, profileId: target });
        setMine((m) => [r.job, ...m]);
        said.push('fetching a file');
      }
      for (const k of kinds.filter((x) => x.kind === 'path')) {
        if (!isAdmin) throw new Error('Folders on the server can only be added by an admin');
        said.push(await addPath(k.path));
      }
      setText('');
      toast(said.join(' · '), { kind: 'ok' });
    } catch (e) {
      fail(e);
    }
    setBusyGo(false);
  };
  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setText(text.trim() ? `${text.trim()}\n${t.trim()}` : t.trim());
      else toast('The clipboard is empty');
      boxRef.current?.focus();
    } catch {
      boxRef.current?.focus();
      toast('Press Ctrl + V in the box: the browser didn’t allow reading the clipboard');
    }
  };
  const pickFiles = () => (where === 'server' ? setPicker(true) : fileInput.current.click());
  const pickFolder = () => (where === 'server' ? setPicker(true) : folderInput.current.click());

  const T = tools.data;
  const myJobs = mine.map((id) => jobs[id]).filter(Boolean);
  // Downloads show as cards right under the box; everything else in the list further down.
  const downloads = mine.filter((id) => !jobs[id] || jobs[id].kind === 'download').slice(0, 20);
  const otherJobs = myJobs.filter((j) => j.kind !== 'download');
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Add music</h1>
          <p className="page-sub">Drop it, paste it or type it. Songs wait below so you can check names and covers before they go into your library, and adding keeps running while you use the rest of the app.</p>
        </div>
        <Field label="Into">
          <select className="select" style={{ width: 240 }} value={target || ''} onChange={(e) => setTarget(e.target.value)}>
            {libs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {!libs.length && <option value="">No library with a folder</option>}
          </select>
        </Field>
      </div>
      {!libs.length && <Notice kind="warn">Importing needs a library with a linked folder. <Link to="/settings/profiles">Add or link one</Link>.</Notice>}

      <section className={cx('add-hero', over && 'over')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)} onDrop={onDrop}>
        <div className="add-drop" role="button" tabIndex={0} onClick={pickFiles} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && pickFiles()}>
          <Upload className="big" />
          <b>Drop anything here</b>
          <span>Songs, albums, folders, zip or rar files, videos. Whatever is music gets picked out; the rest is ignored.</span>
        </div>
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { queueFiles(e.target.files); e.target.value = ''; }} />
        <input ref={folderInput} type="file" multiple hidden webkitdirectory="" directory="" onChange={(e) => { queueFiles(e.target.files); e.target.value = ''; }} />

        <div className="add-field">
          <textarea
            ref={boxRef}
            className="textarea"
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (isEnter(e) && (e.ctrlKey || e.metaKey || (!e.shiftKey && !text.includes('\n')))) { e.preventDefault(); go(); } }}
            placeholder="Paste a link, type a song name, or give a folder path"
            disabled={privacy && !isAdmin}
            aria-label="Link, song name or folder"
          />
          <button className="btn primary" onClick={go} disabled={!text.trim() || busyGo || !libs.length}>{busyGo ? <Spinner size={14} /> : <ArrowRight />} Add</button>
        </div>
        {detected.length > 0 && (
          <div className="chips">
            {detected.map((d, i) => (
              <span key={i} className={cx('badge', d.kind === 'path' && !isAdmin ? 'danger' : 'accent')} title={d.hint || d.line}>{d.kind === 'path' && !isAdmin ? 'Server folders are for admins' : d.label || 'Search by name'}{d.tool ? ` · ${d.tool}` : ''}</span>
            ))}
          </div>
        )}
        {privacy && <Notice kind="warn">Privacy mode is on, so nothing is downloaded from the internet. Files and folders still work.</Notice>}
        {detected.some((d) => d.kind === 'path') && isAdmin && (
          <div className="add-how">
            <Segmented value={how} onChange={setHow} options={[{ value: 'keep', label: 'Leave them there' }, { value: 'copy', label: 'Copy in' }, { value: 'move', label: 'Move in' }]} />
            <small className="faint">{how === 'keep' ? 'The folder becomes a library; the files stay where they are.' : how === 'copy' ? 'Copies go through Check & import; the originals stay.' : 'They go through Check & import and leave their folder.'}</small>
          </div>
        )}

        <div className="add-quick" role="group" aria-label="Quick ways to add">
          {isAdmin && <Segmented value={where} onChange={setWhere} options={[{ value: 'device', label: <><Monitor size={14} /> This device</> }, { value: 'server', label: <><Server size={14} /> The server</> }]} />}
          <button className="btn" onClick={paste}><ClipboardPaste /> Paste</button>
          {where === 'device' && <button className="btn" onClick={pickFiles}><FileAudio /> Choose files</button>}
          <button className="btn" onClick={pickFolder}><FolderUp /> Choose a folder</button>
        </div>
        <p className="add-works faint">Spotify · YouTube · YouTube Music · SoundCloud · Bandcamp · Deezer · Apple Music · and about 1,800 more sites. Links, playlists, albums, “Artist - Title”, direct file links{isAdmin ? ', folders on the server' : ''}. Want YouTube’s audio with Spotify’s names? <span className="mono">youtube-link|spotify-link</span></p>
        <details className="details add-options">
          <summary><ChevronRight /> Options</summary>
          <div className="col" style={{ marginTop: 10 }}>
            <Toggle checked={review} onChange={setReview} label="Let me check before importing" description="Off: straight into the library." />
            <Toggle checked={video} onChange={setVideo} label="Keep music videos for animated covers" description="Works with any site that has a video. Uses more data." />
          </div>
        </details>
      </section>

      {downloads.length > 0 && (
        <div className="col dl-cards" style={{ gap: 8, marginTop: 14 }}>
          {downloads.map((id) => <DownloadCard key={id} id={id} />)}
          {downloads.some((id) => jobs[id] && !['queued', 'running'].includes(jobs[id].status)) && (
            <button className="btn small ghost" style={{ alignSelf: 'flex-start' }} onClick={add.forgetJobs}>Clear finished</button>
          )}
        </div>
      )}
      {uploads.length > 0 && (
        <div className="group" style={{ marginTop: 14, maxHeight: 280, overflow: 'auto' }}>
          {uploads.map((u) => (
            <div key={u.key} className="row" style={{ padding: '8px 14px' }}>
              {u.state === 'failed' ? <CircleAlert size={16} style={{ color: 'var(--danger)' }} /> : u.state === 'reading' ? <Check size={16} style={{ color: 'var(--ok)' }} /> : <Spinner size={14} />}
              <span className="ellipsis grow" title={u.rel || u.file.name}>{u.rel || u.file.name}</span>
              <span className="faint tabular" style={{ fontSize: 12 }}>{u.state === 'failed' ? u.error : u.state === 'reading' ? 'uploaded' : `${Math.round(u.progress * 100)}% of ${fmtSize(u.file.size)}`}</span>
              <div style={{ width: 100 }}><Progress value={u.progress} /></div>
            </div>
          ))}
          <div style={{ padding: '6px 10px', textAlign: 'right' }}><button className="btn small ghost" onClick={add.clearUploads}><X /> Clear finished</button></div>
        </div>
      )}

      {otherJobs.length > 0 && (
        <section className="section">
          <div className="section-head"><h2 style={{ fontSize: 16 }}>Working on it</h2><button className="more btn small ghost" onClick={add.forgetJobs}>Clear the list</button></div>
          <div className="panel" style={{ padding: 6 }}>{otherJobs.slice(0, 12).map((j) => <JobRow key={j.id} job={j} />)}</div>
        </section>
      )}

      <section className="section" id="review">
        <InboxPanel embedded />
      </section>

      {isAdmin && <ToolsSection tools={tools} privacy={privacy} onJob={(id) => setMine((m) => [id, ...m])} />}
      {picker && <FolderPicker start={detected.find((d) => d.kind === 'path')?.path || '/'} onClose={() => setPicker(false)} onPick={(p) => { setText((t) => (t.trim() ? `${t.trim()}\n` : '') + p); setPicker(false); boxRef.current?.focus(); }} />}
    </>
  );
}

const SYSTEM_TOOLS = new Set(['ffmpeg', 'fpcalc']); // come from the system's packages

/** The helper programs, whether each is installed, and (for admins) whether a newer version exists. */
function ToolsSection({ tools, privacy, onJob }) {
  const { fail, afterJob } = useApp();
  const { jobs } = useLive();
  const T = tools.data;
  const upd = useLoad(() => (privacy ? Promise.resolve({ offline: true, tools: {} }) : get('downloads/tools/updates')), [privacy]);
  const [checking, setChecking] = useState(false);
  const U = upd.data?.tools || {};
  const outdated = Object.entries(U).filter(([, u]) => u.outdated).length;
  const recheck = async () => {
    setChecking(true);
    try {
      upd.setData(await get('downloads/tools/updates', { refresh: 1 }));
      tools.reload();
    } catch (e) {
      fail(e);
    }
    setChecking(false);
  };
  const run = async (name, t) => {
    try {
      const r = await post(`downloads/tools/${name}/${t.path && name !== 'fpcalc' ? 'update' : 'install'}`);
      onJob(r.job);
      afterJob(r.job).then(recheck);
    } catch (e) {
      fail(e);
    }
  };
  const label = { spotdl: 'spotDL', ytdlp: 'yt-dlp', ffmpeg: 'FFmpeg', fpcalc: 'Chromaprint (fpcalc)', shazamio: 'Shazam (unofficial)' };
  return (
    <section className="section">
      <div className="section-head">
        <h2><Wrench size={17} /> Tools</h2>
        {outdated > 0 && <span className="badge warn">{outdated} {outdated === 1 ? 'update' : 'updates'} available</span>}
        <button className="more btn small ghost" onClick={recheck} disabled={checking || privacy}>{checking ? <Spinner size={13} /> : <RefreshCw />} Check for updates</button>
      </div>
      {!T && <div className="group" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="row" style={{ padding: '14px 16px' }}><div className="skeleton" style={{ height: 14, width: '35%' }} /></div>)}</div>}
      {T && (
        <div className="group">
          {Object.entries(T).map(([name, t]) => {
            const u = U[name];
            const busy = Object.values(jobs).some((j) => j.kind === 'install' && j.title.includes(label[name] ? name : '') && ['queued', 'running'].includes(j.status));
            return (
              <div key={name} className="row" style={{ padding: '12px 16px' }}>
                <span className={cx('dot', t.path ? 'ok' : 'off')} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <b>{label[name] || name}</b> {u?.outdated && <span className="badge warn">update available</span>}{u && !u.outdated && !u.error && u.installed && <span className="badge ok">up to date</span>}
                  {t.about && <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{t.about}</div>}
                  <div className="faint ellipsis" style={{ fontSize: 12 }}>
                    {t.path ? [t.version || 'installed', u?.system ? (u.system.update ? `your system offers ${u.system.candidate}` : 'newest your system has') : u?.outdated && `newest is ${u.latest}`, u?.upstreamNewer && !u.system?.update && `upstream has ${u.latest}`, u?.error, t.path].filter(Boolean).join(' · ') : t.install}
                    {t.path && SYSTEM_TOOLS.has(name) && !u?.system && ' · updated with your system’s packages'}
                  </div>
                  {u?.system?.update && <div className="row" style={{ gap: 8, marginTop: 4 }}><code className="mono" style={{ fontSize: 12 }}>{u.system.command}</code><button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(u.system.command)}>Copy</button></div>}
                </div>
                {(t.path ? u?.outdated && !SYSTEM_TOOLS.has(name) : name !== 'ffmpeg') && (
                  <button className={cx('btn small', u?.outdated && 'primary')} disabled={privacy || busy} onClick={() => run(name, t)}>
                    {busy ? <Spinner size={13} /> : null} {t.path ? 'Update' : 'Install'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {upd.data?.checkedAt && <p className="faint" style={{ fontSize: 12.5, margin: '8px 4px 0' }}>Checked {ago(upd.data.checkedAt)}. Versions are looked up on GitHub and PyPI.</p>}
    </section>
  );
}

export { useMemo };

/** One thing you asked to download: what it is, what's happening right now, and what came of it. */
function DownloadCard({ id }) {
  const j = useJob(id); // live updates, or asked for until it's done
  const [open, setOpen] = useState(false);
  if (j?.status === 'gone') return null;
  if (!j) {
    return (
      <div className="dl-card">
        <div className="row"><Spinner size={15} /><b className="grow">Starting…</b></div>
        <Progress indeterminate />
      </div>
    );
  }
  const live = ['queued', 'running'].includes(j.status);
  const what = j.title.replace(/^[^:]+:\s*/, '');
  const source = j.title.split(':')[0];
  const r = j.result || {};
  return (
    <div className={cx('dl-card', j.status)}>
      <div className="row" style={{ gap: 10 }}>
        {live ? <Spinner size={15} /> : j.status === 'done' ? <Check size={16} style={{ color: 'var(--ok)' }} /> : <CircleAlert size={16} style={{ color: 'var(--danger)' }} />}
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis mono" style={{ fontSize: 12.5 }} title={what}>{what}</div>
          <div className="faint" style={{ fontSize: 12.5 }}>
            {source} ·{' '}
            {live
              ? j.detail || (j.status === 'queued' ? 'Waiting for its turn…' : 'Starting…')
              : j.status === 'done'
                ? `${r.count === 1 ? '1 song' : `${r.count} songs`} ${r.imported ? 'put into your library' : 'waiting for you to check, just below'}${r.failed ? ` · ${r.failed} couldn’t be downloaded` : ''}`
                : j.status === 'cancelled'
                  ? 'Stopped'
                  : j.error}
          </div>
        </div>
        {live && <span className="faint tabular" style={{ fontSize: 12.5 }}>{j.progress ? `${Math.round(j.progress * 100)}%` : ''}</span>}
        {live && <button className="btn small ghost" onClick={() => post(`jobs/${j.id}/cancel`)}>Stop</button>}
        {!live && j.status === 'done' && !r.imported && <button className="btn small" onClick={() => document.getElementById('review')?.scrollIntoView({ behavior: 'smooth' })}>Check them</button>}
        <button className="btn small ghost" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Details'}</button>
      </div>
      {live && <Progress value={j.progress} indeterminate={!j.progress} />}
      {open && <JobDetails jobId={j.id} defaultOpen live={live} />}
    </div>
  );
}
