import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Share2, Globe, Lock, EyeOff, Check, Copy, ExternalLink, TriangleAlert, Download, ChevronDown, MessageCircle, Send, Cloud, AtSign, Hash, Users, Mail, Smartphone, Tv, Bluetooth } from 'lucide-react';
import { useApp } from '../lib/app.jsx';
import { post } from '../lib/api.js';
import { copy, cx } from '../lib/util.js';
import { Modal, Field, Toggle, Spinner, Cover } from './ui.jsx';

const KIND = { track: 'Song', album: 'Album', artist: 'Artist', playlist: 'Playlist', radio: 'Radio station', selection: 'Songs', theme: 'Theme' };
const WHO = [
  { value: 'public', icon: Globe, label: 'Anyone with the link', text: 'Opens for everybody, and shows a preview in chats.' },
  { value: 'key', icon: Lock, label: 'Needs a key', text: 'Only people you give the key to.' },
  { value: 'private', icon: EyeOff, label: 'Only me', text: 'You, logged in. Good for a link you keep.' },
];
const EXPIRES = [['', 'Never'], ['1', '1 day'], ['7', '1 week'], ['30', '30 days'], ['365', '1 year']];

/** Is this address only reachable inside a home network? Same test as the server's. */
export const isLocalAddress = (url) => {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'localhost' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home') || h.endsWith('.internal') || !h.includes('.');
  } catch {
    return true;
  }
};

/** The warning for a missing (or home-network-only) public address, with the field to fix it right here for admins. */
export function PublicAddressNotice({ compact }) {
  const { settings, saveSetting, isAdmin, toast, fail } = useApp();
  const set = settings?.public?.url || '';
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  if (set && !isLocalAddress(set)) return null;
  const save = async () => {
    let url = v.trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    setBusy(true);
    try {
      await saveSetting('public', { url });
      toast('Public address saved', { kind: 'ok' });
      setV('');
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  return (
    <div className="share-warn" role="alert">
      <TriangleAlert size={18} />
      <div className="grow">
        <b>{set ? 'This address only works inside your network' : 'No public address is set'}</b>
        <p>{set ? `Links use ${set}, which other people can't reach.` : 'Links use the address you are on right now, so they only open for people on your own network.'} Add the address people reach this app at (your domain, like https://music.example.com), and links work for everybody and show previews in chats.</p>
        {isAdmin ? (
          <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <input className="input" style={{ flex: '1 1 220px', minWidth: 0 }} placeholder="https://music.example.com" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && v && save()} aria-label="Public address" />
            <button className="btn small primary" disabled={!v.trim() || busy} onClick={save}>{busy ? <Spinner size={13} /> : <Check />} Save</button>
          </div>
        ) : !compact && <small>Ask an admin to add it (Settings → General).</small>}
      </div>
    </div>
  );
}

function QR({ value }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    QRCode.toDataURL(value, { margin: 1, width: 192, color: { dark: '#111111', light: '#ffffff' } }).then(setSrc, () => setSrc(null));
  }, [value]);
  return src ? <img className="share-qr" src={src} alt="QR code of the link" width="144" height="144" /> : null;
}

/** Make a share: what is shared, who can open it, for how long. Then the link, to copy, open, scan or send. */
export function ShareDialog({ kind, refData, title, subtitle, coverArt, count, pid, onClose }) {
  const { settings, caps, fail, toast } = useApp();
  const d = settings?.shares || {};
  const [f, setF] = useState({ name: '', description: '', visibility: d.defaultVisibility || 'public', allowDownload: Boolean(d.defaultDownload), expires: d.defaultExpiryDays ? String(d.defaultExpiryDays) : '', key: '', alsoOnService: false });
  const [more, setMore] = useState(false);
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      setMade(await post('shares', { profileId: pid, kind, ref: refData, name: f.name, description: f.description, visibility: f.visibility, key: f.key, allowDownload: f.allowDownload, expiresAt: f.expires ? Date.now() + Number(f.expires) * 86400e3 : null, alsoOnService: f.alsoOnService }));
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };

  if (made) {
    const canShare = typeof navigator !== 'undefined' && navigator.share;
    return (
      <Modal title="Your link is ready" icon={<Check />} onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
        <div className="share-ready">
          <QR value={made.url} />
          <div className="share-link mono">{made.url}</div>
          <div className="row" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => copy(made.url).then(() => toast('Link copied', { kind: 'ok' }))}><Copy /> Copy link</button>
            <a className="btn" href={made.url} target="_blank" rel="noopener noreferrer"><ExternalLink /> Open</a>
            {canShare && <button className="btn" onClick={() => navigator.share({ title: made.title || title, url: made.url }).catch(() => {})}><Share2 /> Send…</button>}
          </div>
          <ShareTargets url={made.url} title={made.title || title} subtitle={subtitle} />
          {made.key && (
            <div className="share-key">
              <small>The key people need (shown only now)</small>
              <div className="row" style={{ gap: 8, justifyContent: 'center' }}><code>{made.key}</code><button className="btn icon small ghost" onClick={() => copy(made.key).then(() => toast('Key copied'))} aria-label="Copy the key"><Copy /></button></div>
            </div>
          )}
          {made.serviceError && <p className="faint" style={{ margin: 0 }}>It could not be added to the music server too: {made.serviceError}</p>}
        </div>
        <PublicAddressNotice compact />
      </Modal>
    );
  }
  const noun = KIND[kind] || 'Share';
  return (
    <Modal
      title="Share"
      icon={<Share2 />}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy}>{busy ? <Spinner size={14} /> : <Share2 />} Create link</button>
        </>
      }
    >
      <div className="share-preview">
        {coverArt ? <Cover pid={pid} id={coverArt} size={120} /> : <div className="cover"><div className="ph"><Share2 /></div></div>}
        <div style={{ minWidth: 0 }}>
          <small className="faint">{noun}{count ? ` · ${count} ${count === 1 ? 'song' : 'songs'}` : ''}</small>
          <b className="ellipsis" style={{ display: 'block', fontSize: 17 }}>{title || 'Shared music'}</b>
          {subtitle && <span className="muted ellipsis" style={{ display: 'block' }}>{subtitle}</span>}
        </div>
      </div>
      <PublicAddressNotice />
      <div className="share-who" role="radiogroup" aria-label="Who can open it">
        {WHO.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={f.visibility === o.value} className={cx('who', f.visibility === o.value && 'on')} onClick={() => setF({ ...f, visibility: o.value })}>
            <o.icon />
            <span><b>{o.label}</b><small>{o.text}</small></span>
          </button>
        ))}
      </div>
      {f.visibility === 'key' && (
        <Field label="Key" hint="Leave empty and one is made for you.">
          <input className="input mono" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} autoComplete="off" />
        </Field>
      )}
      <div className="fields two">
        <Field label="Available for">
          <select className="select" value={f.expires} onChange={(e) => setF({ ...f, expires: e.target.value })}>{EXPIRES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </Field>
        <div style={{ alignSelf: 'end', paddingBottom: 6 }}><Toggle checked={f.allowDownload} onChange={(v) => setF({ ...f, allowDownload: v })} label="Allow downloads" /></div>
      </div>
      {caps.serviceShares && ['track', 'album', 'playlist', 'selection'].includes(kind) && (
        <Toggle checked={f.alsoOnService} onChange={(v) => setF({ ...f, alsoOnService: v })} label={`Also list it in ${caps.kindLabel}`} description="It shows in the server’s own share list too. The link you give out is always this app’s." />
      )}
      <button type="button" className="share-more" onClick={() => setMore(!more)} aria-expanded={more}>Name and description <ChevronDown style={{ transform: more ? 'rotate(180deg)' : 'none' }} /></button>
      {more && (
        <>
          <Field label="Name" hint="Shown on the share page and in link previews."><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={title} /></Field>
          <Field label="Description"><textarea className="textarea" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        </>
      )}
      {f.visibility !== 'public' && <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>Link previews (Discord, WhatsApp …) only show the title and cover for public shares.</p>}
    </Modal>
  );
}

/** Where to send the link: chat apps and social sites (they open their own share page), mail and text, a TV, and the phone's own sheet for nearby devices and Bluetooth. */
function ShareTargets({ url, title, subtitle }) {
  const text = [title, subtitle].filter(Boolean).join(' · ');
  const enc = encodeURIComponent;
  const open = (href) => window.open(href, '_blank', 'noopener,noreferrer');
  const nativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const canTv = typeof window !== 'undefined' && 'PresentationRequest' in window;
  const tv = async () => { try { await new window.PresentationRequest([url]).start(); } catch { /* cancelled, or no screen found */ } };
  const targets = [
    ['WhatsApp', MessageCircle, () => open(`https://wa.me/?text=${enc(`${text} ${url}`)}`)],
    ['Telegram', Send, () => open(`https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`)],
    ['Bluesky', Cloud, () => open(`https://bsky.app/intent/compose?text=${enc(`${text} ${url}`)}`)],
    ['X', AtSign, () => open(`https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`)],
    ['Reddit', Hash, () => open(`https://www.reddit.com/submit?url=${enc(url)}&title=${enc(text)}`)],
    ['Facebook', Users, () => open(`https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`)],
    ['Email', Mail, () => { location.href = `mailto:?subject=${enc(title || 'Music')}&body=${enc(`${text}\n${url}`)}`; }],
    ['Text message', Smartphone, () => { location.href = `sms:?&body=${enc(`${text} ${url}`)}`; }],
  ];
  return (
    <div className="share-targets" aria-label="Send the link to">
      {targets.map(([name, I, go]) => <button key={name} type="button" className="share-target" onClick={go}><I /><span>{name}</span></button>)}
      <button type="button" className="share-target" onClick={tv} disabled={!canTv} title={canTv ? 'Show it on a TV or cast display near you' : 'This browser cannot cast to a screen. Open the link on the TV, or scan the code.'}><Tv /><span>TV{canTv ? '' : ' (soon)'}</span></button>
      <button type="button" className="share-target" onClick={() => navigator.share({ title, text, url }).catch(() => {})} disabled={!nativeShare} title={nativeShare ? 'Your device’s own sharing: nearby devices, Bluetooth, AirDrop, other apps' : 'Available on phones and some computers'}><Bluetooth /><span>Nearby{nativeShare ? '' : ' (soon)'}</span></button>
    </div>
  );
}

export { Download };
