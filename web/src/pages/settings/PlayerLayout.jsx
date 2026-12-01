import { useRef } from 'react';
import { ArrowUp, ArrowDown, X, Plus, Upload, Trash2, RotateCcw } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, api, del } from '../../lib/api.js';
import { cx, fmtSize } from '../../lib/util.js';
import { Segmented, Toggle, Notice } from '../../components/ui.jsx';
import { Sprite } from '../../components/Sprite.jsx';
import { usePlayerUi, setPlayerUi, resetPlayerUi, STYLES, CONTROLS, SPRITES, MIN_SIDE, MAX_SIDE, DEFAULT } from '../../lib/playerUi.js';
import { Section } from './Settings.jsx';

/** One list of buttons: reorder, remove, add. `taken` are the ones already used elsewhere on the same surface. */
function ButtonList({ label, ids, taken = [], hide = [], onChange, hint }) {
  const move = (i, d) => {
    const n = [...ids];
    [n[i], n[i + d]] = [n[i + d], n[i]];
    onChange(n);
  };
  const free = Object.keys(CONTROLS).filter((id) => !ids.includes(id) && !taken.includes(id) && !hide.includes(id));
  return (
    <div className="pl-list">
      <div className="pl-head"><b>{label}</b>{hint && <small className="faint">{hint}</small>}</div>
      <div className="pl-chips">
        {ids.map((id, i) => (
          <span key={id} className="pl-chip">
            <span className="pl-name">{CONTROLS[id][0]}</span>
            <button className="btn icon small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${CONTROLS[id][0]} earlier`}><ArrowUp /></button>
            <button className="btn icon small ghost" disabled={i === ids.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${CONTROLS[id][0]} later`}><ArrowDown /></button>
            <button className="btn icon small ghost" onClick={() => onChange(ids.filter((x) => x !== id))} aria-label={`Remove ${CONTROLS[id][0]}`}><X /></button>
          </span>
        ))}
        {!ids.length && <span className="faint">Nothing here yet.</span>}
        {free.length > 0 && (
          <label className="pl-add">
            <Plus />
            <select className="select" value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])} aria-label={`Add a button to ${label}`}>
              <option value="">Add a button…</option>
              {free.map((id) => <option key={id} value={id} title={CONTROLS[id][1]}>{CONTROLS[id][0]}: {CONTROLS[id][1]}</option>)}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

/** Settings → Player layout: how the bar along the bottom and the sidebar look, and which buttons each has. */
export default function PlayerLayout() {
  const ui = usePlayerUi();
  const { fail, toast } = useApp();
  const gifs = useLoad(() => get('player-gifs'), []);
  const file = useRef(null);
  const miniAll = [...ui.mini.center, ...ui.mini.right];
  const rows = ui.expanded.rows;
  const setRow = (i, ids) => setPlayerUi({ expanded: { rows: rows.map((r, j) => (j === i ? ids : r)) } });
  const upload = async (f) => {
    if (!f) return;
    try {
      const r = await api(`player-gifs?name=${encodeURIComponent(f.name.replace(/\.[^.]+$/, ''))}`, { method: 'PUT', body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
      gifs.reload();
      setPlayerUi({ sprite: `gif:${r.id}` });
      toast('Picture added', { kind: 'ok' });
    } catch (e) {
      fail(e);
    }
  };
  const remove = async (g) => {
    await del(`player-gifs/${g.id}`).catch(fail);
    if (ui.sprite === `gif:${g.id}`) setPlayerUi({ sprite: 'cat' });
    gifs.reload();
  };
  const spriteShown = miniAll.includes('sprite');
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Player layout</h1>
          <p className="page-sub">The player along the bottom (the bar) and the sidebar that opens from it are set up separately. Changes show at once; they are kept on this device.</p>
        </div>
        <button className="btn ghost" onClick={resetPlayerUi}><RotateCcw /> Reset</button>
      </div>

      <Section title="Style of the bar">
        <div className="pl-styles" role="radiogroup" aria-label="Style of the bar">
          {STYLES.map(([id, name, note]) => (
            <button key={id} role="radio" aria-checked={ui.style === id} className={cx('pl-style', ui.style === id && 'on')} onClick={() => setPlayerUi({ style: id })}>
              <span className="pl-prev" data-style={id}><i /><i /><i /></span>
              <b>{name}</b>
              <small>{note}</small>
            </button>
          ))}
        </div>
        <div className="field"><span className="label">Height</span><Segmented value={ui.size} onChange={(v) => setPlayerUi({ size: v })} options={[{ value: 'compact', label: 'Slim' }, { value: 'normal', label: 'Normal' }, { value: 'tall', label: 'Tall' }]} /></div>
        <div className="field"><span className="label">Position bar</span><Segmented value={ui.seek} onChange={(v) => setPlayerUi({ seek: v })} options={[{ value: 'under', label: 'Under the buttons' }, { value: 'top', label: 'Thin line on the top edge' }]} /></div>
        <Toggle checked={ui.cover} onChange={(v) => setPlayerUi({ cover: v })} label="Show the cover" description="Press it to open or close the sidebar." />
        <Toggle checked={ui.tint} onChange={(v) => setPlayerUi({ tint: v })} label="Colour the bar from the cover" description="Works with every style." />
      </Section>

      <Section title="Buttons on the bar" description="Left to right. The song and its cover are always on the left.">
        <ButtonList label="Middle" ids={ui.mini.center} taken={ui.mini.right} onChange={(center) => setPlayerUi({ mini: { ...ui.mini, center } })} hint="The position bar sits under these." />
        <ButtonList label="Right" ids={ui.mini.right} taken={ui.mini.center} onChange={(right) => setPlayerUi({ mini: { ...ui.mini, right } })} />
      </Section>

      <Section title="Sidebar and phone" description="Queue and Lyrics are buttons you can put on the bar above. Pressing one opens the sidebar next to the bar, showing only that tab, and pressing it again closes it.">
        <Toggle checked={ui.keepBar} onChange={(v) => setPlayerUi({ keepBar: v })} label="Keep the bar when the sidebar opens from it" description="Off: the sidebar opens as the full player and takes the bar's place (the button at the top of the page always does that)." />
        <div className="field">
          <span className="label">Sidebar width: {ui.sideWidth} px</span>
          <div className="row" style={{ gap: 10 }}>
            <input type="range" className="grow" min={MIN_SIDE} max={MAX_SIDE} step={10} value={ui.sideWidth} onChange={(e) => setPlayerUi({ sideWidth: Number(e.target.value) })} aria-label="Sidebar width" />
            <button className="btn small ghost" onClick={() => setPlayerUi({ sideWidth: DEFAULT.sideWidth })}>Reset</button>
          </div>
          <span className="faint" style={{ fontSize: 12.5 }}>You can also drag the sidebar's edge, or focus it and use the arrow keys.</span>
        </div>
        <div className="field"><span className="label">Tapping the small player on a phone opens</span><Segmented value={ui.phoneOpens} onChange={(v) => setPlayerUi({ phoneOpens: v })} options={[{ value: 'sidebar', label: 'The player' }, { value: 'full', label: 'The big player' }]} /></div>
      </Section>

      <Section title="Buttons in the sidebar" description="The sidebar shows the playing song big, with these rows of buttons under the position bar, then the queue, lyrics and more.">
        {rows.map((ids, i) => (
          <ButtonList key={i} label={`Row ${i + 1}`} ids={ids} taken={rows.flatMap((r, j) => (j === i ? [] : r))} onChange={(n) => setRow(i, n)} />
        ))}
        {rows.length < 3 && <div><button className="btn small" onClick={() => setPlayerUi({ expanded: { rows: [...rows, []] } })}><Plus /> Another row</button></div>}
      </Section>

      <Section title="Pictures" description="A vibing cat or a small GIF of your own that moves while the music plays. It is one more button, so you can put it anywhere above.">
        <Toggle checked={spriteShown} onChange={(v) => setPlayerUi({ mini: v ? { ...ui.mini, right: ['sprite', ...ui.mini.right] } : { center: ui.mini.center.filter((x) => x !== 'sprite'), right: ui.mini.right.filter((x) => x !== 'sprite') } })} label="Show a picture on the bar" />
        <div className="pl-sprites" role="radiogroup" aria-label="Picture">
          {SPRITES.map(([id, name]) => (
            <button key={id} role="radio" aria-checked={ui.sprite === id} className={cx('pl-sprite', ui.sprite === id && 'on')} onClick={() => setPlayerUi({ sprite: id })}><Sprite id={id} playing size="m" /><small>{name}</small></button>
          ))}
          {(gifs.data || []).map((g) => (
            <span key={g.id} className={cx('pl-sprite', ui.sprite === `gif:${g.id}` && 'on')}>
              <button role="radio" aria-checked={ui.sprite === `gif:${g.id}`} onClick={() => setPlayerUi({ sprite: `gif:${g.id}` })} className="pl-sprite-pick"><Sprite id={`gif:${g.id}`} playing size="m" /><small className="ellipsis">{g.name}</small></button>
              <button className="btn icon small ghost pl-del" onClick={() => remove(g)} aria-label={`Delete ${g.name}`} title={`Delete (${fmtSize(g.size)})`}><Trash2 /></button>
            </span>
          ))}
        </div>
        <div className="row wrap">
          <button className="btn" onClick={() => file.current.click()}><Upload /> Upload a GIF, WebP or PNG</button>
          <span className="faint" style={{ fontSize: 12.5 }}>Up to 2 MB and 20 pictures. Only you can see yours.</span>
          <input ref={file} type="file" accept="image/gif,image/webp,image/png" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <div className="field"><span className="label">Size</span><Segmented value={ui.spriteSize} onChange={(v) => setPlayerUi({ spriteSize: v })} options={[{ value: 's', label: 'Small' }, { value: 'm', label: 'Medium' }, { value: 'l', label: 'Large' }]} /></div>
      </Section>
      <Notice>On a phone the player is the small bar above the menu and the full screen player; this layout is for screens wider than 820 pixels.</Notice>
    </>
  );
}
