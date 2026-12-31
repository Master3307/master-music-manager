import { useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Share2, Copy, ExternalLink, Trash2, Pencil, Globe, Lock, EyeOff, Download, QrCode, Search, Server } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { get, patch, del } from '../lib/api.js';
import { ago, copy, cx, plural } from '../lib/util.js';
import { useMenus } from '../components/menus.jsx';
import { PublicAddressNotice } from '../components/ShareDialog.jsx';
import { Empty, Field, Modal, Notice, Toggle, Cover, useConfirm, Loading } from '../components/ui.jsx';

const KIND = { track: 'Song', album: 'Album', artist: 'Artist', playlist: 'Playlist', radio: 'Radio', selection: 'Songs', theme: 'Theme' };
const WHO = { public: [Globe, 'Anyone with the link'], key: [Lock, 'Needs a key'], private: [EyeOff, 'Only you'] };

function QrModal({ share, onClose }) {
  const [src, setSrc] = useState(null);
  useMemo(() => { QRCode.toDataURL(share.url, { margin: 1, width: 280, color: { dark: '#111111', light: '#ffffff' } }).then(setSrc); }, [share.url]);
  return (
    <Modal title={share.name || share.title || 'Share'} icon={<QrCode />} onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <div className="share-ready">{src && <img className="share-qr" src={src} alt="QR code of the link" width="220" height="220" />}<div className="share-link mono">{share.url}</div></div>
    </Modal>
  );
}

export default function Shares() {
  const { fail, toast } = useApp();
  const confirm = useConfirm();
  const menus = useMenus();
  const { data, loading, error, reload } = useLoad(() => get('shares'), [], 'shares');
  const [edit, setEdit] = useState(null);
  const [qr, setQr] = useState(null);
  const [newKey, setNewKey] = useState(null);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const save = async () => {
    try {
      const r = await patch(`shares/${edit.id}`, { name: edit.name, description: edit.description, visibility: edit.visibility, allowDownload: edit.allowDownload, expiresAt: edit.expiresAt, key: edit.key || undefined });
      if (r.key) setNewKey(r.key);
      setEdit(null);
      reload();
      toast('Share saved', { kind: 'ok' });
    } catch (e) {
      fail(e);
    }
  };
  const remove = async (s) => {
    const fromServer = s.source === 'navidrome';
    if (!(await confirm({ title: 'Delete this share?', body: fromServer ? 'The link stops working, and it is removed from the music server too.' : 'The link stops working.', danger: true, confirm: 'Delete' }))) return;
    await del(`shares/${s.id}`, s.onServer ? { alsoOnService: 1 } : undefined).then(reload, fail);
  };
  const all = data?.shares || [];
  const shares = all.filter((s) => (!kind || s.kind === kind) && (!q || `${s.name || ''} ${s.title || ''} ${s.subtitle || ''} ${s.id}`.toLowerCase().includes(q.toLowerCase())));
  const kinds = [...new Set(all.map((s) => s.kind))];
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Shares</h1>
          <p className="page-sub">Links you have given out. Share anything from its menu: songs, albums, artists, playlists, radio stations or what is playing. Shares from your music server are here too, with links that always work.</p>
        </div>
      </div>
      <PublicAddressNotice />
      {data?.errors?.map((e) => <Notice key={e.profile} kind="warn">{e.profile}: {e.error}</Notice>)}
      {loading && !data && <Loading rows={4} />}
      {error && <Notice kind="danger">{error.message}</Notice>}
      {data && !all.length && <Empty icon={Share2} title="Nothing shared yet">Right-click a song, album, artist or playlist and choose “Share…”.</Empty>}
      {all.length > 0 && (
        <div className="row wrap" style={{ gap: 8, margin: '6px 0 12px' }}>
          <label className="row" style={{ gap: 8, flex: '1 1 220px', maxWidth: 380 }}><Search size={16} className="faint" /><input className="input" style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your shares" aria-label="Search your shares" /></label>
          {kinds.length > 1 && (
            <div className="chips" role="group" aria-label="Kind">
              <button className={cx('chip', !kind && 'on')} onClick={() => setKind('')}>All {all.length}</button>
              {kinds.map((k) => <button key={k} className={cx('chip', kind === k && 'on')} onClick={() => setKind(kind === k ? '' : k)}>{KIND[k] || k}</button>)}
            </div>
          )}
        </div>
      )}
      <div className="share-cards">
        {shares.map((s) => {
          const [WhoIcon, whoLabel] = WHO[s.visibility] || WHO.public;
          return (
            <div
              key={s.id}
              className="share-card"
              onContextMenu={(e) =>
                menus.custom(e, s.name || s.title || 'Share', [
                  { label: 'Copy the link', icon: Copy, onClick: () => copy(s.url).then(() => toast('Link copied', { kind: 'ok' })) },
                  { label: 'Open', icon: ExternalLink, onClick: () => window.open(s.url, '_blank', 'noopener') },
                  { label: 'Show the QR code', icon: QrCode, onClick: () => setQr(s) },
                  { label: 'Edit…', icon: Pencil, onClick: () => setEdit({ ...s, key: '' }) },
                  'sep',
                  { label: 'Delete', icon: Trash2, danger: true, onClick: () => remove(s) },
                ])
              }
            >
              {s.cover ? <Cover pid={s.profileId} id={s.cover} size={120} /> : <div className="cover"><div className="ph"><Share2 /></div></div>}
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 8, minWidth: 0 }}><b className="ellipsis">{s.name || s.title || 'Untitled share'}</b><span className="badge">{KIND[s.kind] || 'Share'}</span>{s.source === 'navidrome' && <span className="badge accent" title="Made on your music server; this link is served by this app"><Server size={11} /> from the server</span>}</div>
                {s.subtitle && <div className="muted ellipsis" style={{ fontSize: 13 }}>{s.subtitle}</div>}
                <div className="share-meta">
                  <span><WhoIcon size={12} style={{ verticalAlign: '-1px' }} /> {whoLabel}</span>
                  <span>{plural(s.count || 0, 'song')}</span>
                  <span>{s.views || 0} views{s.lastVisited ? `, last ${ago(s.lastVisited)}` : ''}</span>
                  <span>made {ago(s.createdAt)}</span>
                  {s.expiresAt && <span>until {new Date(s.expiresAt).toLocaleDateString()}</span>}
                  {s.allowDownload && <span><Download size={12} style={{ verticalAlign: '-1px' }} /> downloads</span>}
                </div>
              </div>
              <div className="acts">
                <button className="btn small" onClick={() => copy(s.url).then(() => toast('Link copied', { kind: 'ok' }))}><Copy /> Copy link</button>
                <a className="btn icon small ghost" href={s.url} target="_blank" rel="noopener noreferrer" aria-label="Open the share"><ExternalLink /></a>
                <button className="btn icon small ghost" onClick={() => setQr(s)} aria-label="Show the QR code"><QrCode /></button>
                <button className="btn icon small ghost" onClick={() => setEdit({ ...s, key: '' })} aria-label="Edit"><Pencil /></button>
                <button className="btn icon small ghost danger" onClick={() => remove(s)} aria-label="Delete"><Trash2 /></button>
              </div>
            </div>
          );
        })}
      </div>
      {all.length > 0 && !shares.length && <p className="faint" style={{ textAlign: 'center' }}>No shares match.</p>}
      {qr && <QrModal share={qr} onClose={() => setQr(null)} />}
      {edit && (
        <Modal title="Edit share" icon={<Pencil />} onClose={() => setEdit(null)} footer={<><button className="btn ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
          <Field label="Link"><div className="share-link mono">{edit.url}</div></Field>
          <Field label="Name"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Description"><textarea className="textarea" rows={2} value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <div className="share-who" role="radiogroup" aria-label="Who can open it">
            {Object.entries(WHO).map(([v, [I, label]]) => <button key={v} type="button" role="radio" aria-checked={edit.visibility === v} className={cx('who', edit.visibility === v && 'on')} onClick={() => setEdit({ ...edit, visibility: v })}><I /><span><b>{label}</b></span></button>)}
          </div>
          {edit.visibility === 'key' && <Field label="New key" hint="Leave empty to keep the current one (or get a new one if there is none)."><input className="input mono" value={edit.key} onChange={(e) => setEdit({ ...edit, key: e.target.value })} autoComplete="off" /></Field>}
          <Toggle checked={Boolean(edit.allowDownload)} onChange={(v) => setEdit({ ...edit, allowDownload: v })} label="Allow downloads" />
          <Field label="Available until"><input className="input" type="date" value={edit.expiresAt ? new Date(edit.expiresAt).toISOString().slice(0, 10) : ''} onChange={(e) => setEdit({ ...edit, expiresAt: e.target.value ? new Date(e.target.value).getTime() : null })} /></Field>
        </Modal>
      )}
      {newKey && <Modal title="The new key" onClose={() => setNewKey(null)} footer={<button className="btn primary" onClick={() => setNewKey(null)}>Done</button>}><p className="muted" style={{ margin: 0 }}>Give this to the people who should open the share. It is shown only now.</p><div className="share-link mono">{newKey}</div></Modal>}
    </>
  );
}
