import { useState } from 'react';
import { ArrowDown, ArrowUp, Settings2, RotateCcw, Check } from 'lucide-react';
import { Modal, Toggle, Segmented, Field } from './ui.jsx';
import { WIDGETS, SECTIONS, PRESETS, presetLayout, defaultLayout, opt, setHome } from '../lib/homeLayout.js';
import { cx } from '../lib/util.js';

/** One widget's own settings (how many, which period, its text …). */
function Options({ id, layout }) {
  const set = (key, v) => setHome((l) => ({ ...l, opts: { ...l.opts, [id]: { ...l.opts[id], [key]: v } } }));
  const list = WIDGETS[id].opts;
  if (!list.length) return <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>Nothing to set here.</p>;
  return (
    <div className="col" style={{ gap: 10 }}>
      {list.map(([key, label, kind, extra]) => {
        const v = opt(layout, id, key);
        if (kind === 'bool') return <Toggle key={key} checked={Boolean(v)} onChange={(x) => set(key, x)} label={label} />;
        if (kind === 'range') return <Field key={key} label={`${label}: ${v}`}><input type="range" min={extra[0]} max={extra[1]} value={v} onChange={(e) => set(key, Number(e.target.value))} aria-label={label} /></Field>;
        if (kind === 'choice') return <Field key={key} label={label}><Segmented value={v} onChange={(x) => set(key, x)} options={extra.map(([value, text]) => ({ value, label: text }))} /></Field>;
        if (kind === 'area') return <Field key={key} label={label}><textarea className="textarea" rows={4} value={v} onChange={(e) => set(key, e.target.value)} placeholder={extra || ''} spellCheck={false} /></Field>;
        return <Field key={key} label={label}><input className="input" value={v} onChange={(e) => set(key, e.target.value)} /></Field>;
      })}
    </div>
  );
}

/** Make Home yours: switch widgets on and off, move them, size them, set them up, or start from a preset. */
export function HomeCustomize({ layout, personal, files, onClose }) {
  const [open, setOpen] = useState(null);
  const shown = (id) => (!WIDGETS[id].needs || (WIDGETS[id].needs === 'personal' ? personal : files));
  const index = (id) => layout.widgets.findIndex((w) => w.id === id);
  const patch = (id, p) => setHome((l) => ({ ...l, widgets: l.widgets.map((w) => (w.id === id ? { ...w, ...p } : w)) }));
  const move = (id, dir) => setHome((l) => {
    const i = l.widgets.findIndex((w) => w.id === id);
    // Move past the next widget that is on (the ones switched off are not on the page, so they do not count).
    let j = i + dir;
    while (j >= 0 && j < l.widgets.length && !l.widgets[j].on) j += dir;
    if (j < 0 || j >= l.widgets.length) return l;
    const w = l.widgets.slice();
    [w[i], w[j]] = [w[j], w[i]];
    return { ...l, widgets: w };
  });
  const onList = layout.widgets.filter((w) => w.on && shown(w.id));
  return (
    <Modal title="Make Home yours" icon={<Settings2 />} size="wide" onClose={onClose} footer={<><button className="btn ghost" onClick={() => setHome(defaultLayout())}><RotateCcw /> Start over</button><button className="btn primary" onClick={onClose}><Check /> Done</button></>}>
      <div className="col" style={{ gap: 16 }}>
        <div>
          <b style={{ fontSize: 13 }}>Start from</b>
          <div className="row wrap" style={{ gap: 8, marginTop: 6 }}>{Object.entries(PRESETS).map(([key, p]) => <button key={key} className="btn small" title={p.about} onClick={() => setHome(presetLayout(key))}>{p.name}</button>)}</div>
        </div>
        <Toggle checked={layout.compact} onChange={(v) => setHome((l) => ({ ...l, compact: v }))} label="Tighter spacing" description="Fits more on the screen." />
        <div>
          <b style={{ fontSize: 13 }}>On your Home, top to bottom</b>
          <div className="home-edit" role="list">
            {onList.map((w) => (
              <div key={w.id} className="home-edit-row" role="listitem">
                <div className="row" style={{ gap: 6 }}>
                  <div className="col" style={{ gap: 0 }}>
                    <button className="btn icon ghost small" onClick={() => move(w.id, -1)} disabled={index(w.id) === layout.widgets.findIndex((x) => x.on && shown(x.id))} aria-label={`Move ${WIDGETS[w.id].name} up`}><ArrowUp /></button>
                    <button className="btn icon ghost small" onClick={() => move(w.id, 1)} aria-label={`Move ${WIDGETS[w.id].name} down`}><ArrowDown /></button>
                  </div>
                  <div className="grow"><b>{WIDGETS[w.id].name}</b><div className="faint" style={{ fontSize: 12.5 }}>{WIDGETS[w.id].about}</div></div>
                  {WIDGETS[w.id].half && <Segmented value={w.size} onChange={(size) => patch(w.id, { size })} options={[{ value: 'half', label: 'Half' }, { value: 'full', label: 'Full' }]} />}
                  <button className={cx('btn small ghost', open === w.id && 'on')} onClick={() => setOpen(open === w.id ? null : w.id)} aria-expanded={open === w.id}>Set up</button>
                  <button className="btn small ghost danger" onClick={() => patch(w.id, { on: false })}>Remove</button>
                </div>
                {open === w.id && <div style={{ padding: '10px 4px 4px 40px' }}><Options id={w.id} layout={layout} /></div>}
              </div>
            ))}
            {!onList.length && <p className="faint">Nothing on your Home. Add something below.</p>}
          </div>
        </div>
        <div>
          <b style={{ fontSize: 13 }}>Add to your Home</b>
          {SECTIONS.map((g) => {
            const off = layout.widgets.filter((w) => !w.on && WIDGETS[w.id].group === g && shown(w.id));
            return off.length > 0 && (
              <div key={g} style={{ marginTop: 8 }}>
                <span className="faint" style={{ fontSize: 12 }}>{g}</span>
                <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>{off.map((w) => <button key={w.id} className="btn small" title={WIDGETS[w.id].about} onClick={() => { patch(w.id, { on: true }); setOpen(w.id); }}>+ {WIDGETS[w.id].name}</button>)}</div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
