import { useEffect, useState } from 'react';
import { Plus, Trash2, Wand2, Save } from 'lucide-react';
import { useApp } from '../lib/app.jsx';
import { get, post, del } from '../lib/api.js';
import { Field, Notice, Spinner, Modal, Segmented, useConfirm } from '../components/ui.jsx';
import { SongList } from '../components/Songs.jsx';
import { plural } from '../lib/util.js';

const OPS = {
  text: [['contains', 'contains'], ['notContains', 'does not contain'], ['is', 'is'], ['isNot', 'is not'], ['startsWith', 'starts with'], ['endsWith', 'ends with']],
  number: [['is', 'is'], ['isNot', 'is not'], ['gt', 'more than'], ['lt', 'less than'], ['inTheRange', 'between']],
  date: [['inTheLast', 'in the last (days)'], ['notInTheLast', 'not in the last (days)'], ['before', 'before'], ['after', 'after'], ['inTheRange', 'between']],
  bool: [['is', 'is'], ['isNot', 'is not']],
};
const TEMPLATES = [
  { name: 'Recently added', rules: { all: [{ inTheLast: { dateadded: 30 } }], sort: 'dateadded', order: 'desc', limit: 200 } },
  { name: 'Loved but forgotten', rules: { all: [{ is: { loved: true } }, { notInTheLast: { lastplayed: 90 } }], sort: 'random', limit: 100 } },
  { name: 'Never played', rules: { all: [{ is: { playcount: 0 } }], sort: 'random', limit: 200 } },
  { name: 'Top rated', rules: { all: [{ gt: { rating: 3 } }], sort: 'rating', order: 'desc' } },
  { name: '2000s throwback', rules: { all: [{ inTheRange: { year: [2000, 2009] } }], sort: 'random', limit: 150 } },
  { name: 'Short and sweet', rules: { all: [{ lt: { duration: 150 } }], sort: 'random', limit: 100 } },
  { name: 'Lossless only', rules: { any: [{ is: { filetype: 'flac' } }, { is: { filetype: 'wav' } }, { is: { filetype: 'alac' } }] } },
];

const blankRule = () => ({ contains: { title: '' } });

function RuleRow({ rule, fields, onChange, onRemove }) {
  const [op, cond] = Object.entries(rule)[0];
  const [field, value] = Object.entries(cond)[0];
  const def = fields.find((f) => f.key === field) || fields[0];
  const ops = OPS[def?.type || 'text'];
  const set = (nf, nop, nv) => onChange({ [nop]: { [nf]: nv } });
  const range = op === 'inTheRange';
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <select className="select" style={{ width: 190 }} value={field} onChange={(e) => {
        const nd = fields.find((f) => f.key === e.target.value);
        const nop = OPS[nd.type][0][0];
        set(e.target.value, nop, nd.type === 'bool' ? true : nd.type === 'number' ? 0 : nd.type === 'date' ? 30 : '');
      }}>
        {fields.map((f) => <option key={f.key} value={f.key}>{f.label}{f.service ? ' ·' : ''}</option>)}
      </select>
      <select className="select" style={{ width: 200 }} value={op} onChange={(e) => set(field, e.target.value, e.target.value === 'inTheRange' ? (Array.isArray(value) ? value : [value || 0, value || 0]) : Array.isArray(value) ? value[0] : value)}>
        {ops.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {def?.type === 'bool' ? (
        <select className="select" style={{ width: 120 }} value={String(value)} onChange={(e) => set(field, op, e.target.value === 'true')}>
          <option value="true">yes</option>
          <option value="false">no</option>
        </select>
      ) : range ? (
        <>
          <input className="input" style={{ width: 130 }} type={def.type === 'date' ? 'date' : 'number'} value={value?.[0] ?? ''} onChange={(e) => set(field, op, [def.type === 'number' ? Number(e.target.value) : e.target.value, value?.[1]])} />
          <span className="faint">and</span>
          <input className="input" style={{ width: 130 }} type={def.type === 'date' ? 'date' : 'number'} value={value?.[1] ?? ''} onChange={(e) => set(field, op, [value?.[0], def.type === 'number' ? Number(e.target.value) : e.target.value])} />
        </>
      ) : (
        <input className="input grow" style={{ minWidth: 160 }} type={def?.type === 'number' || ['inTheLast', 'notInTheLast'].includes(op) ? 'number' : def?.type === 'date' ? 'date' : 'text'} value={value ?? ''} onChange={(e) => set(field, op, def?.type === 'number' || ['inTheLast', 'notInTheLast'].includes(op) ? Number(e.target.value) : e.target.value)} />
      )}
      <button className="btn icon ghost" onClick={onRemove} aria-label="Remove rule"><Trash2 /></button>
    </div>
  );
}

function Group({ group, fields, onChange, onRemove, depth = 0 }) {
  const kind = group.all ? 'all' : 'any';
  const items = group[kind] || [];
  const setItems = (list) => onChange({ [kind]: list });
  return (
    <div className="panel" style={{ padding: 14, background: depth ? 'var(--surface)' : undefined }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <span className="muted">Songs that match</span>
        <Segmented value={kind} onChange={(k) => onChange({ [k]: items })} options={[{ value: 'all', label: 'all' }, { value: 'any', label: 'any' }]} />
        <span className="muted grow">of these</span>
        {onRemove && <button className="btn icon small ghost" onClick={onRemove} aria-label="Remove group"><Trash2 /></button>}
      </div>
      <div className="col" style={{ gap: 8 }}>
        {items.map((r, i) =>
          r.all || r.any ? (
            <Group key={i} group={r} fields={fields} depth={depth + 1} onChange={(n) => setItems(items.map((x, j) => (j === i ? n : x)))} onRemove={() => setItems(items.filter((_, j) => j !== i))} />
          ) : (
            <RuleRow key={i} rule={r} fields={fields} onChange={(n) => setItems(items.map((x, j) => (j === i ? n : x)))} onRemove={() => setItems(items.filter((_, j) => j !== i))} />
          ),
        )}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn small" onClick={() => setItems([...items, blankRule()])}><Plus /> Rule</button>
        {depth < 2 && <button className="btn small ghost" onClick={() => setItems([...items, { any: [blankRule()] }])}><Plus /> Group</button>}
      </div>
    </div>
  );
}

/**
 * Create or change a smart playlist, wherever you are: `playlist` is the one you
 * opened (from its page or tile), nothing means a new one. Shows how many songs
 * match as you change the rules.
 */
export function SmartEditor({ playlist, onClose, onSaved }) {
  const { pid, fail, toast, caps } = useApp();
  const confirm = useConfirm();
  const [F, setF] = useState([]);
  const [ready, setReady] = useState(!playlist);
  const blank = { name: '', comment: '', path: null, rules: { all: [blankRule()], sort: 'title', order: 'asc', limit: '' } };
  const [cur, setCur] = useState(blank);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const r = cur.rules;
  const group = r.all ? { all: r.all } : { any: r.any || [] };
  const usesService = JSON.stringify(group).match(/loved|playcount|lastplayed|rating|dateloved/);
  const existing = Boolean(cur.path || cur.nativeId);

  useEffect(() => {
    get('smart/fields').then(setF).catch(fail);
    if (!playlist) return;
    // The rules live in a file in the library (or inside Navidrome): find this playlist's.
    get(`p/${pid}/smart`).then((list) => {
      const mine = list.find((x) => (x.rules?.name || '') === playlist.name) || list.find((x) => x.nativeId === playlist.id);
      const rules = mine?.rules || playlist.smart?.rules || {};
      setCur({ name: rules.name || playlist.name, comment: rules.comment ?? playlist.comment ?? '', path: mine?.path || null, nativeId: mine?.nativeId || (mine ? undefined : playlist.id), rules: { all: rules.all, any: rules.any, sort: rules.sort, order: rules.order, limit: rules.limit || '' } });
      setReady(true);
    }).catch((e) => { fail(e); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => post(`p/${pid}/smart/preview`, { rules: { ...group, sort: r.sort, order: r.order, limit: r.limit ? Number(r.limit) : undefined } }).then(setPreview).catch(() => setPreview(null)), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(cur.rules), pid, ready]);

  const save = async () => {
    setBusy(true);
    try {
      const res = await post(`p/${pid}/smart`, { name: cur.name, comment: cur.comment, path: cur.path, nativeId: cur.nativeId, rules: { ...group, sort: r.sort || undefined, order: r.order || undefined, limit: r.limit ? Number(r.limit) : undefined } });
      toast(caps.service && !res.nativeId ? 'Saved. The server picks it up with its next scan.' : 'Saved');
      onSaved?.(res);
      onClose();
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const remove = async () => {
    if (!(await confirm({ title: `Delete “${cur.name}”?`, body: 'The songs stay in your library.', danger: true, confirm: 'Delete' }))) return;
    await del(`p/${pid}/smart`, cur.nativeId ? { nativeId: cur.nativeId } : { path: cur.path }).then(() => { onSaved?.(null); onClose(); }, fail);
  };
  if (!caps.files && !caps.native) return null;
  return (
    <Modal
      size="wide"
      title={playlist ? 'Edit smart playlist' : 'New smart playlist'}
      subtitle={preview ? `${plural(preview.total, 'song')} match${preview.approximate ? ' (roughly)' : ''}` : undefined}
      onClose={onClose}
      footer={
        <>
          {existing && <button className="btn ghost danger" onClick={remove}><Trash2 /> Delete</button>}
          <span className="grow" />
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={!cur.name || busy || !ready}>{busy ? <Spinner size={14} /> : <Save />} Save</button>
        </>
      }
    >
      {!ready || !F.length ? (
        <div className="col" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 44 }} />)}</div>
      ) : (
        <>
          <div className="fields two">
            <Field label="Name"><input className="input" value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} placeholder="e.g. Late night phonk" autoFocus={!playlist} /></Field>
            <Field label="Description"><input className="input" value={cur.comment} onChange={(e) => setCur({ ...cur, comment: e.target.value })} /></Field>
          </div>
          {!playlist && (
            <div className="chips">
              {TEMPLATES.map((t) => <button key={t.name} className="chip" onClick={() => setCur({ ...cur, name: cur.name || t.name, rules: { ...t.rules, limit: t.rules.limit || '' } })}><Wand2 /> {t.name}</button>)}
            </div>
          )}
          <Group group={group} fields={F} onChange={(g) => setCur({ ...cur, rules: { ...g, sort: r.sort, order: r.order, limit: r.limit } })} />
          <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <Field label="Sort by">
              <select className="select" value={r.sort || ''} onChange={(e) => setCur({ ...cur, rules: { ...r, sort: e.target.value } })}>
                <option value="random">Random</option>
                {F.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            </Field>
            <Field label="Order">
              <select className="select" value={r.order || 'asc'} onChange={(e) => setCur({ ...cur, rules: { ...r, order: e.target.value } })}>
                <option value="asc">A → Z, low → high, old → new</option>
                <option value="desc">Z → A, high → low, new → old</option>
              </select>
            </Field>
            <Field label="At most" hint="Empty = no limit"><input className="input" type="number" min={1} value={r.limit || ''} onChange={(e) => setCur({ ...cur, rules: { ...r, limit: e.target.value } })} /></Field>
          </div>
          {usesService && <Notice>Rules marked with · (play count, loved, rating, last played) come from the server, so the preview ignores them.</Notice>}
          {preview?.tracks?.length > 0 && <SongList songs={preview.tracks.slice(0, 30)} pid={pid} numbered="index" />}
          {preview && !preview.tracks.length && <p className="faint" style={{ margin: 0 }}>{preview.note || 'No song matches yet.'}</p>}
        </>
      )}
    </Modal>
  );
}
