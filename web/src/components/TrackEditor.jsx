import { useEffect, useMemo, useState } from 'react';
import { Tags, Captions, Image, AudioWaveform, FileAudio, Plus, Trash2, Check, RotateCcw, Copy, Download, Save, ExternalLink, Info, Link2Off, Search, Film, Music } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useApp, useLive } from '../lib/app.jsx';
import { get, post, patch, del, api } from '../lib/api.js';
import { fmtTime, fmtSize, date, ago, cx, plural, isEnter } from '../lib/util.js';
import { Modal, Tabs, Field, Notice, Spinner, Toggle, useConfirm, JobProgress } from './ui.jsx';
import { ImageEditor } from './ImageEditor.jsx';
import { LyricsEditor } from './LyricsEditor.jsx';
import { AudioEditor } from './AudioEditor.jsx';
import { ReplaceAudio } from './ReplaceAudio.jsx';
import { DetailsFinder } from './DetailsFinder.jsx';
import { AnimatedCoverEditor } from './AnimatedCover.jsx';

const GROUPS = ['Main', 'People', 'Text', 'Sound', 'Release', 'Sorting', 'IDs'];
const CUSTOM = 'More tags';
const asText = (v) => (v == null ? '' : Array.isArray(v) ? v.join('; ') : String(v));

/** Edit one song (all tabs) or many (details, custom tags, cover). */
export function TrackEditor({ ids, onClose, onSaved, start }) {
  const { pid, fields, settings, fail, toast, afterJob, task } = useApp();
  const { jobs } = useLive();
  const [saving, setSaving] = useState(null); // the job saving (and moving) many songs
  const multi = ids.length > 1;
  // start: 'find' opens the finder, 'recognize' opens it with listening on.
  const [tab, setTab] = useState('details');
  const [rows, setRows] = useState(null);
  const [detail, setDetail] = useState(null);
  const [edit, setEdit] = useState({});
  const [custom, setCustom] = useState({});
  const [newTag, setNewTag] = useState({ name: '', value: '' });
  const [noSplit, setNoSplit] = useState(undefined);
  const [organize, setOrganize] = useState(settings?.library?.autoOrganize !== false);
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState('Main');
  const [coverOpen, setCoverOpen] = useState(false);
  const [coverV, setCoverV] = useState(0);
  const [coverDims, setCoverDims] = useState(null);
  const [coverBytes, setCoverBytes] = useState(0);
  useEffect(() => {
    if (tab !== 'cover' || multi || !rows?.[0]?.cover) return;
    fetch(`/api/p/${pid}/tracks/${rows[0].id}/cover?v=${coverV}`).then((r) => r.blob()).then((b) => setCoverBytes(b.size)).catch(() => setCoverBytes(0));
  }, [tab, coverV, rows, multi, pid]);
  const [filling, setFilling] = useState(start === 'find' || start === 'recognize' ? { listen: start === 'recognize' } : null);
  const [replacing, setReplacing] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const confirm = useConfirm();
  const nav = useNavigate();

  const loadAll = async () => {
    const r = await get(`p/${pid}/tracks`, { ids: ids.join(',') });
    setRows(r.tracks);
    if (!multi) setDetail(await get(`p/${pid}/tracks/${ids[0]}`));
  };
  useEffect(() => {
    loadAll().catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(','), pid]);

  // What every field shows: the common value, or "mixed".
  const common = useMemo(() => {
    if (!rows) return {};
    const out = {};
    for (const f of fields?.tags || []) {
      const vals = new Set(rows.map((r) => asText(multi ? r[f.key] : detail?.tags?.[f.key] ?? r[f.key])));
      out[f.key] = vals.size === 1 ? { value: [...vals][0] } : { mixed: vals.size };
    }
    return out;
  }, [rows, detail, fields, multi]);
  const commonCustom = useMemo(() => {
    if (!rows) return {};
    const names = new Set(rows.flatMap((r) => Object.keys((multi ? r.custom : detail?.custom) || {})));
    const out = {};
    for (const n of names) {
      const vals = new Set(rows.map((r) => ((multi ? r.custom : detail?.custom) || {})[n] ?? ''));
      out[n] = vals.size === 1 ? { value: [...vals][0] } : { mixed: vals.size };
    }
    return out;
  }, [rows, detail, multi]);

  const dirty = Object.keys(edit).length || Object.keys(custom).length || noSplit !== undefined;

  // Saving carries on in the background (see Activity), so the window can close right away.
  const save = () => {
    const snap = { edit, custom, noSplit, organize };
    const label = multi ? `Saving ${plural(ids.length, 'song')}` : `Saving ${t?.title || t?.filename || 'song'}`;
    task(label, async () => {
      if (!multi) {
        const tags = {};
        for (const [k, v] of Object.entries(snap.edit)) {
          const f = fields.tags.find((x) => x.key === k);
          tags[k] = f?.list ? (v === '' ? [] : v.split(/\s*;\s*/).filter(Boolean)) : v;
        }
        const r = await patch(`p/${pid}/tracks/${ids[0]}`, { tags, custom: Object.keys(snap.custom).length ? snap.custom : undefined, noSplit: snap.noSplit, organize: snap.organize });
        toast(r.moved ? `Saved and moved to ${r.moved.to}` : 'Saved');
      } else {
        const ops = [
          ...Object.entries(snap.edit).map(([field, value]) => ({ type: 'set', field, value })),
          ...Object.entries(snap.custom).map(([name, value]) => ({ type: 'custom', name, value })),
          ...(snap.noSplit !== undefined ? [{ type: 'nosplit', value: snap.noSplit }] : []),
          ...(snap.organize ? [{ type: 'organize' }] : []),
        ];
        const r = await post(`p/${pid}/bulk`, { ids, op: ops[0], ops: ops.slice(1), apply: true, restorePoints: ids.length <= 500 });
        if (r.job) {
          const j = await afterJob(r.job);
          if (j.status !== 'done') throw new Error(j.error || 'Stopped');
          toast(`Saved ${plural(ids.length, 'song')}${snap.organize ? ' and moved them into place' : ''}`);
        }
      }
      onSaved?.();
    }).catch(fail);
    setEdit({});
    setCustom({});
    setNoSplit(undefined);
    onClose();
  };

  const close = async () => {
    if (dirty && !(await confirm({ title: 'Discard your changes?', confirm: 'Discard', danger: true }))) return;
    onClose();
  };

  const t = rows?.[0];
  const tabs = [
    { id: 'details', label: 'Details', icon: Tags },
    !multi && { id: 'lyrics', label: 'Lyrics', icon: Captions },
    { id: 'cover', label: 'Cover', icon: Image },
    !multi && { id: 'sound', label: 'Sound', icon: AudioWaveform },
    !multi && { id: 'file', label: 'File', icon: FileAudio },
    !multi && t?.ext && /^(mid|midi|kar)$/i.test(t.ext) && { id: 'midi', label: 'MIDI editor', icon: Music },
  ].filter(Boolean);

  return (
    <Modal
      size="xl"
      title={multi ? `Edit ${plural(ids.length, 'song')}` : t ? t.title || t.filename : 'Edit'}
      onClose={close}
      footer={
        tab === 'details' && (
          <>
            <span className="grow row wrap" style={{ gap: 16 }}>
              <Toggle checked={organize} onChange={setOrganize} label="Rename and move by the folder layout" />
              <Toggle checked={noSplit ?? (multi ? false : t?.nosplit)} onChange={setNoSplit} label="Keep artists together" description="Never split the artist into several" />
            </span>
            <button className="btn ghost" onClick={close}>Close</button>
            <button className="btn primary" onClick={save} disabled={!dirty || busy}>{busy ? <Spinner size={14} /> : <Check />} Save{multi ? ` ${plural(ids.length, 'song')}` : ''}</button>
          </>
        )
      }
    >
      {!rows ? (
        <Spinner />
      ) : (
        <>
          {!multi && t && (
            <div className="row" style={{ gap: 14 }}>
              <img src={`/api/p/${pid}/tracks/${t.id}/cover?v=${coverV}`} alt="" style={{ width: 64, height: 64, borderRadius: 8, objectFit: 'cover', background: 'var(--surface)' }} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="mono faint ellipsis" style={{ fontSize: 12 }}>{t.path}</div>
                {/^https?:\/\//.test(t.website || '') && (
                  <a className="ellipsis" style={{ fontSize: 12.5, display: 'block' }} href={t.website} target="_blank" rel="noreferrer noopener">
                    <ExternalLink size={12} style={{ verticalAlign: '-1px' }} /> Source: {t.website.replace(/^https?:\/\/(www\.)?/, '')}
                  </a>
                )}
                <div className="faint" style={{ fontSize: 12.5 }}>{[t.ext?.toUpperCase(), t.bitrate && `${t.bitrate} kbps`, t.samplerate && `${t.samplerate / 1000} kHz`, fmtTime(t.duration), fmtSize(t.size)].filter(Boolean).join(' · ')}</div>
              </div>
              <button className="btn primary" onClick={() => setFilling({})}><Search /> Fill in details</button>
            </div>
          )}
          {saving && <JobProgress job={jobs[saving] || { id: saving, status: 'queued' }} what={organize ? `Saving and moving ${plural(ids.length, 'song')}` : `Saving ${plural(ids.length, 'song')}`} onDone={() => setSaving(null)} />}
          <Tabs tabs={tabs} value={tab} onChange={(v) => (v === 'midi' ? nav(`/midi/${t.id}`) : setTab(v))} />
          {tab === 'details' && (
            <div className="te-details">
              <div className="te-groups" role="tablist">
                {[...GROUPS, CUSTOM].map((g) => (
                  <button key={g} role="tab" aria-selected={group === g} className={cx(group === g && 'active')} onClick={() => setGroup(g)}>
                    {g === 'IDs' ? 'Identifiers' : g}
                    {g === CUSTOM ? (Object.keys({ ...commonCustom, ...custom }).length ? <span className="count">{Object.keys({ ...commonCustom, ...custom }).filter((k) => custom[k] !== '').length}</span> : null) : (fields?.tags || []).some((f) => f.group === g && f.key in edit) && <span className="dot" />}
                  </button>
                ))}
              </div>
              {group !== CUSTOM && <div className="fields" style={{ alignContent: 'start' }}>
                {(fields?.tags || []).filter((f) => f.group === group).map((f) => {
                  const c = common[f.key] || {};
                  const val = edit[f.key] ?? c.value ?? '';
                  const changed = f.key in edit;
                  const props = {
                    value: val,
                    placeholder: c.mixed ? `(${c.mixed} different values; typing replaces all)` : f.hint || '',
                    className: cx(f.type === 'text' ? 'textarea' : 'input', c.mixed && 'mixed'),
                    onChange: (e) => setEdit({ ...edit, [f.key]: e.target.value }),
                    style: changed ? { borderColor: 'var(--accent-line)' } : undefined,
                  };
                  return (
                    <Field key={f.key} label={<>{f.label}{f.key === 'website' && !multi && /^https?:\/\//.test(val) && <a className="btn small ghost" style={{ height: 20, marginLeft: 6 }} href={val} target="_blank" rel="noreferrer noopener">open</a>}{changed && <button className="btn small ghost" style={{ height: 20, marginLeft: 6 }} onClick={(e) => { e.preventDefault(); const n = { ...edit }; delete n[f.key]; setEdit(n); }}>undo</button>}</>} hint={f.list ? 'Several values: separate with ;' : multi ? 'Use {title}, {artist}, {track:2} … to build it from each song' : undefined} style={f.type === 'text' ? { gridColumn: '1 / -1' } : undefined}>
                      {f.type === 'text' ? <textarea rows={f.key === 'lyrics' ? 6 : 3} {...props} /> : f.type === 'bool' ? (
                        <select className="select" value={val} onChange={props.onChange}><option value="">–</option><option value="true">Yes</option><option value="false">No</option></select>
                      ) : <input type={f.type === 'number' && !multi ? 'number' : 'text'} {...props} />}
                    </Field>
                  );
                })}
              </div>}
              {group === CUSTOM && (
            <div className="col" style={{ gap: 12 }}>
              <p className="muted" style={{ margin: 0 }}>Tags without a field of their own: ratings from other apps, notes, anything a tagger added.</p>
              {Object.entries({ ...commonCustom, ...Object.fromEntries(Object.keys(custom).map((k) => [k, commonCustom[k] || {}])) }).map(([name, c]) => (
                <div key={name} className="row">
                  <input className="input mono" style={{ width: 240 }} value={name} readOnly />
                  <input className={cx('input', c.mixed && 'mixed')} value={custom[name] ?? c.value ?? ''} placeholder={c.mixed ? `(${c.mixed} different values)` : ''} onChange={(e) => setCustom({ ...custom, [name]: e.target.value })} />
                  <button className="btn icon ghost" onClick={() => setCustom({ ...custom, [name]: '' })} aria-label={`Remove ${name}`}><Trash2 /></button>
                </div>
              ))}
              <div className="row">
                <input className="input mono" style={{ width: 240 }} placeholder="NAME (e.g. LANGUAGE_NOTE)" value={newTag.name} onChange={(e) => setNewTag({ ...newTag, name: e.target.value.replace(/[^\w .:/-]/g, '') })} />
                <input className="input" placeholder="Value" value={newTag.value} onChange={(e) => setNewTag({ ...newTag, value: e.target.value })} />
                <button className="btn" disabled={!newTag.name} onClick={() => { setCustom({ ...custom, [newTag.name]: newTag.value }); setNewTag({ name: '', value: '' }); }}><Plus /> Add</button>
              </div>
              {!multi && detail?.comments?.length > 1 && (
                <Notice icon={Info}>This file has {detail.comments.length} comments in different languages: {detail.comments.map((c) => `${c.language || '?'}${c.descriptor ? ` (${c.descriptor})` : ''}`).join(', ')}.</Notice>
              )}
            </div>
              )}
            </div>
          )}
          {tab === 'lyrics' && t && <LyricsEditor track={t} detail={detail} onSaved={() => { loadAll(); onSaved?.(); }} />}
          {tab === 'cover' && (
            <div className="col" style={{ gap: 14 }}>
              <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
                {!multi && t && (
                  <div className="col" style={{ gap: 6 }}>
                    {t.cover ? (
                      <img src={`/api/p/${pid}/tracks/${t.id}/cover?v=${coverV}`} alt="" style={{ width: 260, height: 260, objectFit: 'cover', borderRadius: 12, background: 'var(--surface)' }} onLoad={(e) => setCoverDims(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)} onError={() => setCoverDims(null)} />
                    ) : (
                      <div style={{ width: 260, height: 260, borderRadius: 12, background: 'var(--surface)', display: 'grid', placeItems: 'center', color: 'var(--text-3)' }}><Image size={40} /></div>
                    )}
                    {coverDims && <span className="faint" style={{ fontSize: 12.5 }}>{coverDims}{coverBytes ? `, ${fmtSize(coverBytes)}` : ''}</span>}
                  </div>
                )}
                <div className="col">
                  <button className="btn primary" onClick={() => setCoverOpen(true)}><Image /> {multi ? `New cover for ${plural(ids.length, 'song')}` : 'Change the cover'}</button>
                  {!multi && t?.cover && (
                    <button className="btn danger" onClick={async () => { await del(`p/${pid}/tracks/${t.id}/cover`).catch(fail); setCoverV((v) => v + 1); loadAll(); }}><Trash2 /> Remove the cover</button>
                  )}
                  {!multi && detail?.pictures?.length > 0 && <span className="faint" style={{ fontSize: 12.5 }}>{detail.pictures.length} picture{detail.pictures.length > 1 ? 's' : ''} in the file: {detail.pictures.map((p) => `${p.type || 'picture'} (${p.format}, ${fmtSize(p.size)})`).join(', ')}</span>}
                </div>
              </div>
              {!multi && t && (
                <div className="panel row" style={{ gap: 16, alignItems: 'center' }}>
                  {detail?.canvas?.mp4 ? <video className="canvas-now" src={`/api/p/${pid}/tracks/${t.id}/canvas/mp4?v=${coverV}`} autoPlay loop muted playsInline /> : <span className="canvas-now" aria-hidden="true" style={{ display: 'grid', placeItems: 'center', color: 'var(--text-3)' }}><Film /></span>}
                  <div className="grow" style={{ minWidth: 0 }}>
                    <h3 style={{ margin: 0 }}>Animated cover</h3>
                    <p className="muted" style={{ margin: '4px 0 10px' }}>{detail?.canvas ? 'A short loop that plays on the cover in the player and on share pages.' : 'None yet. Make a loop from a video or GIF, or from a link to one.'}</p>
                    <button className="btn" onClick={() => setCanvasOpen(true)}><Film /> {detail?.canvas ? 'Change or remove' : 'Add one'}</button>
                  </div>
                </div>
              )}
              <Notice>Covers are stored inside the file, so every player sees them. Animated covers are stored next to the song, so they follow it when it moves.</Notice>
            </div>
          )}
          {tab === 'sound' && t && (
            <>
              <div className="panel row" style={{ padding: '10px 14px' }}>
                <FileAudio size={18} className="faint" />
                <span className="grow"><b>Replace the whole audio</b><span className="faint" style={{ display: 'block', fontSize: 12.5 }}>With a file or a link (YouTube, SoundCloud …). Name, tags and cover stay.</span></span>
                <button className="btn small" onClick={() => setReplacing(true)}>Replace…</button>
              </div>
              <AudioEditor track={t} onSaved={() => { loadAll(); onSaved?.(); }} />
            </>
          )}
          {filling && t && <DetailsFinder track={t} pid={pid} startWithListening={filling.listen} onClose={() => setFilling(null)} onSaved={() => { loadAll(); onSaved?.(); }} />}
          {replacing && t && <ReplaceAudio track={t} pid={pid} onClose={() => setReplacing(false)} onDone={() => { loadAll(); onSaved?.(); }} onFindDetails={() => setFilling({})} onRecognize={() => setFilling({ listen: true })} />}
          {tab === 'file' && t && detail && <FileTab track={t} detail={detail} onChanged={() => { loadAll(); onSaved?.(); }} />}
          {canvasOpen && t && <AnimatedCoverEditor pid={pid} track={{ ...t, canvas: detail?.canvas }} onClose={() => setCanvasOpen(false)} onChanged={() => { setCoverV((v) => v + 1); loadAll(); onSaved?.(); }} />}
          {coverOpen && (
            <ImageEditor
              title="Cover"
              allowAnimated={false}
              initialUrl={!multi && t?.cover ? `/api/p/${pid}/tracks/${t.id}/cover` : undefined}
              onClose={() => setCoverOpen(false)}
              onSave={async (blob) => {
                await api(`p/${pid}/tracks/${ids[0]}/cover`, { method: 'PUT', body: blob, query: { ids: ids.join(',') }, headers: { 'Content-Type': blob.type } });
                toast(multi ? `Cover set on ${plural(ids.length, 'song')}` : 'Cover saved');
                setCoverOpen(false);
                setCoverV((v) => v + 1);
                loadAll();
                onSaved?.();
              }}
            />
          )}
        </>
      )}
    </Modal>
  );
}

function FileTab({ track, detail, onChanged }) {
  const { pid, fail, toast } = useApp();
  const confirm = useConfirm();
  const [label, setLabel] = useState('');
  const [name, setName] = useState(track.path);
  const [conflict, setConflict] = useState(null);
  useEffect(() => setName(track.path), [track.path]);
  const rename = async (onConflict) => {
    try {
      const r = await post(`p/${pid}/tracks/${track.id}/rename`, { path: name, onConflict: onConflict || 'ask' });
      toast(`Now ${r.path}`);
      setConflict(null);
      onChanged();
    } catch (e) {
      if (e.status === 409 && e.body?.conflict) setConflict(e.body.conflict);
      else fail(e);
    }
  };
  return (
    <div className="col" style={{ gap: 16 }}>
      <Field label="File name and folder" hint="Change anything: the name, or the folders (with /). The file moves on Save.">
        <div className="row">
          <input className="input mono" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => isEnter(e) && name !== track.path && rename()} />
          <button className="btn primary" disabled={!name || name === track.path} onClick={() => rename()}><Save /> Save</button>
        </div>
      </Field>
      {conflict && (
        <Notice kind="warn">
          <b>“{conflict.path}” already exists.</b>
          {conflict.track && <> It’s {conflict.track.artist} – {conflict.track.title} ({fmtTime(conflict.track.duration)}, {conflict.track.ext?.toUpperCase()} {conflict.track.bitrate ? `${conflict.track.bitrate}k` : ''}).{conflict.similarity && <> They look <b>{conflict.similarity.score}% alike</b>.</>}</>}
          <div className="row wrap" style={{ marginTop: 10 }}>
            {conflict.track && <button className="btn small primary" onClick={() => rename('merge')}>Merge (keep this one, take missing details from the other)</button>}
            <button className="btn small danger" onClick={() => rename('replace')}>Replace the other file</button>
            <button className="btn small" onClick={() => rename('keepBoth')}>Keep both (adds “(2)”)</button>
            <button className="btn small ghost" onClick={() => setConflict(null)}>Cancel</button>
          </div>
        </Notice>
      )}
      <div className="fields two">
        <Field label="Format">
          <input className="input" readOnly value={[detail.info.codec, detail.info.container, detail.info.lossless ? 'lossless' : 'lossy', detail.info.tagTypes?.join(' + ')].filter(Boolean).join(' · ')} />
        </Field>
      </div>
      <div className="row wrap">
        <a className="btn" href={`/api/p/${pid}/tracks/${track.id}/file?download=1`}><Download /> Download</a>
        <button className="btn" onClick={async () => { try { const t = await post(`p/${pid}/tracks/${track.id}/copy`); toast(`Copied to ${t.path}`); onChanged(); } catch (e) { fail(e); } }}><Copy /> Make a copy</button>
        {track.remoteId ? <span className="badge ok">On the server</span> : <span className="badge"><Link2Off size={11} /> Not matched with the server</span>}
      </div>
      <div>
        <div className="section-head"><h2 style={{ fontSize: 15 }}>Restore points</h2></div>
        <p className="muted" style={{ marginTop: 0 }}>A copy of the file from before each change. Restoring makes a new restore point of the current version first, so nothing is lost.</p>
        <div className="row" style={{ marginBottom: 10 }}>
          <input className="input" style={{ maxWidth: 320 }} placeholder="Name (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
          <button className="btn" onClick={async () => { await post(`p/${pid}/tracks/${track.id}/restore-points`, { label }).catch(fail); setLabel(''); onChanged(); toast('Saved a restore point'); }}><Save /> Save one now</button>
        </div>
        {!detail.restorePoints.length && <p className="faint">None yet.</p>}
        {detail.restorePoints.map((r) => (
          <div key={r.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
            <span className="grow">{r.label} <span className="faint">· {ago(r.created_at)} · {fmtSize(r.size)}</span></span>
            <button className="btn small" onClick={async () => { if (await confirm({ title: 'Restore this version?', body: 'The file goes back to how it was then. The current version is kept as a restore point.', confirm: 'Restore' })) { await post(`p/${pid}/restore-points/${r.id}/restore`).catch(fail); toast('Restored'); onChanged(); } }}><RotateCcw /> Restore</button>
            <button className="btn small ghost" onClick={async () => { await del(`p/${pid}/restore-points/${r.id}`).catch(fail); onChanged(); }} aria-label="Delete"><Trash2 /></button>
          </div>
        ))}
      </div>
      <p className="faint" style={{ fontSize: 12.5 }}>Added {date(track.added)} · changed {date(track.modified)}</p>
    </div>
  );
}
