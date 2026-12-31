import { cloneElement, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, CircleAlert, Info, Music2, Star, X, Check, Copy, Download, Disc3, ChevronDown } from 'lucide-react';
import { useApp, useJob, useLive } from '../lib/app.jsx';
import { get } from '../lib/api.js';
import { coverUrl, cx, copy } from '../lib/util.js';

export function Logo({ size = 30 }) {
  // The mark: an "M" drawn as one waveform stroke, with a playhead dot.
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="mmm-bg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="color-mix(in oklab, var(--accent) 62%, white)" />
          <stop offset=".55" stopColor="var(--accent)" />
          <stop offset="1" stopColor="color-mix(in oklab, var(--accent) 62%, black)" />
        </linearGradient>
      </defs>
      <path d="M32 2C52 2 62 12 62 32S52 62 32 62 2 52 2 32 12 2 32 2Z" fill="url(#mmm-bg)" />
      <path d="M15 43V23.5c0-2.2 2.6-3.3 4.2-1.8L32 34.5l12.8-12.8c1.6-1.5 4.2-.4 4.2 1.8V43" fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="45.5" r="3.6" fill="#fff" />
    </svg>
  );
}

export function GithubIcon(props) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.3-1.69-1.3-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.78 1.2 1.78 1.2 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.4-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

/** What a page shows while its data loads: the shape of the content, not a spinner. */
export function Loading({ kind = 'list', rows = 8 }) {
  if (kind === 'grid') {
    return (
      <div className="grid" aria-busy="true" aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => <div key={i} className="col" style={{ gap: 8 }}><div className="skeleton" style={{ aspectRatio: '1' }} /><div className="skeleton" style={{ height: 13, width: '70%' }} /><div className="skeleton" style={{ height: 11, width: '45%' }} /></div>)}
      </div>
    );
  }
  if (kind === 'page') {
    return (
      <div aria-busy="true" aria-label="Loading">
        <div className="row" style={{ gap: 24, margin: '20px 0 28px', alignItems: 'flex-end' }}>
          <div className="skeleton" style={{ width: 200, height: 200, flex: 'none' }} />
          <div className="col grow" style={{ gap: 12 }}><div className="skeleton" style={{ height: 12, width: 80 }} /><div className="skeleton" style={{ height: 36, width: '55%' }} /><div className="skeleton" style={{ height: 14, width: '30%' }} /></div>
        </div>
        <Loading rows={6} />
      </div>
    );
  }
  return (
    <div className="load-list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="row" style={{ padding: '6px 10px', opacity: 1 - i * 0.08 }}><div className="skeleton" style={{ width: 40, height: 40, flex: 'none' }} /><div className="col grow" style={{ gap: 6 }}><div className="skeleton" style={{ height: 13, width: `${35 + ((i * 17) % 30)}%` }} /><div className="skeleton" style={{ height: 11, width: `${20 + ((i * 11) % 20)}%` }} /></div></div>)}
    </div>
  );
}

export function Spinner({ size = 18 }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-label="Loading" />;
}

export function Cover({ pid, id, src, size = 300, round, className, alt = '', icon: Icon = Disc3, animated, style, onClick }) {
  const [failed, setFailed] = useState(false);
  const url = src || (id ? coverUrl(pid, id, animated ? 0 : size) : null);
  useEffect(() => setFailed(false), [url]);
  return (
    <div className={cx('cover', round && 'round', className)} style={style} onClick={onClick}>
      {url && !failed ? <img src={url} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} /> : <div className="ph"><Icon /></div>}
    </div>
  );
}

/** Animated cover (canvas) for a local track, falling back to the still cover. */
export function CanvasCover({ pid, localId, coverArt, className }) {
  const [hasVideo, setHasVideo] = useState(Boolean(localId));
  useEffect(() => setHasVideo(Boolean(localId)), [localId]);
  const { settings } = useApp();
  if (hasVideo && localId && settings?.player?.canvas !== false && settings?.appearance?.graphics !== false) {
    return (
      <video
        className={className}
        key={localId}
        src={`/api/p/${pid}/tracks/${localId}/canvas/mp4`}
        poster={coverArt ? coverUrl(pid, coverArt, 600) : undefined}
        autoPlay
        loop
        muted
        playsInline
        onError={() => setHasVideo(false)}
      />
    );
  }
  return coverArt ? <img className={className} src={coverUrl(pid, coverArt, 600)} alt="" /> : <div className="cover" style={{ width: '100%', height: '100%' }}><div className="ph"><Music2 /></div></div>;
}

export function Stars({ value = 0, onChange, size = 16 }) {
  const [hover, setHover] = useState(0);
  return (
    <span className="stars" onMouseLeave={() => setHover(0)} role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className={cx((hover || value) >= n && 'on')} onMouseEnter={() => setHover(n)} onClick={() => onChange?.(value === n ? 0 : n)} aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-checked={value === n} role="radio">
          <Star style={{ width: size, height: size }} fill={(hover || value) >= n ? 'currentColor' : 'none'} />
        </button>
      ))}
    </span>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }) {
  return (
    <label className="toggle" style={disabled ? { opacity: 0.5 } : undefined}>
      <input type="checkbox" checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span>
        <span className="t">{label}</span>
        {description && <span className="d">{description}</span>}
      </span>
    </label>
  );
}

export function Field({ label, hint, children, style }) {
  return (
    <label className="field" style={style}>
      {label && <span className="label">{label}</span>}
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Notice({ kind = 'info', children, icon }) {
  const I = icon || (kind === 'info' || kind === 'accent' ? Info : CircleAlert);
  return (
    <div className={cx('notice', kind)}>
      <I />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ icon: I = Music2, title, children, action }) {
  return (
    <div className="empty">
      <I className="big" />
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

const openModals = []; // the dialogs open now, last = on top
export function Modal({ title, subtitle, onClose, children, footer, size, icon }) {
  const sheet = useRef(null);
  const drag = useRef(null);
  // Escape closes the top-most dialog only (not every dialog stacked under it); focus moves in, and back where it was on close.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const token = {};
    openModals.push(token);
    const before = document.activeElement;
    const el = sheet.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector('[autofocus], .modal-body input, .modal-body textarea, .modal-body select, .modal-body button') || el).focus({ preventScroll: true });
    const k = (e) => e.key === 'Escape' && openModals.at(-1) === token && onCloseRef.current?.();
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      openModals.splice(openModals.indexOf(token), 1);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  // On phones the dialog is a bottom sheet: drag the grabber or header down to dismiss it.
  const move = (y) => {
    const dy = Math.max(0, y - drag.current);
    sheet.current.style.transform = `translateY(${dy}px)`;
    sheet.current.style.transition = 'none';
  };
  const release = (y) => {
    const dy = y - drag.current;
    drag.current = null;
    sheet.current.style.transition = '';
    sheet.current.style.transform = '';
    if (dy > 100 && onClose) onClose();
  };
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={sheet} tabIndex={-1} className={cx('modal', size)} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div
          className="modal-head"
          onTouchStart={(e) => { drag.current = e.touches[0].clientY; }}
          onTouchMove={(e) => drag.current != null && move(e.touches[0].clientY)}
          onTouchEnd={(e) => drag.current != null && release(e.changedTouches[0].clientY)}
        >
          <span className="grabber" aria-hidden="true" />
          {icon}
          <div className="grow">
            <h2>{title}</h2>
            {subtitle && <div className="modal-sub ellipsis">{subtitle}</div>}
          </div>
          {onClose && (
            <button className="btn icon ghost" onClick={onClose} aria-label="Close">
              <X />
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---- confirm() that returns a promise ----
const ConfirmCtx = createContext(null);
export const useConfirm = () => useContext(ConfirmCtx);
export function ConfirmProvider({ children }) {
  const [req, setReq] = useState(null);
  const ask = useCallback((opts) => new Promise((resolve) => setReq({ ...opts, resolve })), []);
  const done = (v) => {
    req?.resolve(v);
    setReq(null);
  };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {req && (
        <Modal
          title={req.title || 'Are you sure?'}
          onClose={() => done(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => done(false)}>
                {req.cancel || 'Cancel'}
              </button>
              <button className={cx('btn', req.danger ? 'danger solid' : 'primary')} onClick={() => done(true)} autoFocus>
                {req.confirm || 'Continue'}
              </button>
            </>
          }
        >
          {typeof req.body === 'string' ? <p className="muted" style={{ margin: 0 }}>{req.body}</p> : req.body}
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}

// ---- context menus ----
// Rule for the whole app: right click opens our menu; a second right click on
// (almost) the same spot while it is open gives the browser's own menu.
// The press of that second click (mousedown) already closes our menu, so the
// spot is remembered for a few seconds rather than only while it's open.
let lastMenu = null; // { x, y, at, close }
if (typeof window !== 'undefined' && !window.__mmmCtx) {
  window.__mmmCtx = true;
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (!e.isTrusted) return; // a long press we turned into a right click
      const m = lastMenu;
      if (m && Date.now() - m.at < 4000 && Math.abs(e.clientX - m.x) <= 8 && Math.abs(e.clientY - m.y) <= 8) {
        e.stopImmediatePropagation(); // our handlers don't run, the native menu shows
        m.close?.();
        lastMenu = null;
      }
    },
    true,
  );
}

/** A menu that opens at a point (right click) or under an element. */
export function Menu({ at, onClose, children, align = 'left' }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y, opacity: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let left = align === 'right' ? at.x - r.width : at.x;
    let top = at.y;
    if (left + r.width > innerWidth - 8) left = innerWidth - r.width - 8;
    if (top + r.height > innerHeight - 8) top = Math.max(8, (at.top ?? at.y) - r.height);
    setPos({ left: Math.max(8, left), top, opacity: 1 });
  }, [at, align]);
  useEffect(() => {
    lastMenu = { x: at.x, y: at.y, at: Date.now(), close: onClose };
    const close = (e) => !ref.current?.contains(e.target) && onClose();
    const esc = (e) => {
      if (e.key !== 'Escape') return;
      lastMenu = null;
      onClose();
    };
    const t = setTimeout(() => window.addEventListener('mousedown', close), 0);
    window.addEventListener('keydown', esc);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    document.querySelector('.content')?.addEventListener('scroll', onClose, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
      document.querySelector('.content')?.removeEventListener('scroll', onClose);
    };
  }, [onClose, at]);
  // Arrow keys move between items.
  const onKey = (e) => {
    const items = [...ref.current.querySelectorAll('.menu-item:not([disabled])')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    }
  };
  return createPortal(
    <div ref={ref} className="popover" style={{ position: 'fixed', ...pos }} role="menu" onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()} onClick={(e) => { if (e.target.closest('.menu-item') && !e.target.closest('[data-keep]')) { lastMenu = null; onClose(); } }}>
      {children}
    </div>,
    document.body,
  );
}

/** Items as data: { label, icon, onClick, danger, hint, disabled } | 'sep' | { heading } */
export function MenuList({ items }) {
  return items.filter(Boolean).map((it, i) =>
    it === 'sep' ? (
      <MenuSep key={i} />
    ) : it.heading ? (
      <div key={i} className="menu-label">{it.heading}</div>
    ) : (
      <MenuItem key={i} icon={it.icon} onClick={it.onClick} danger={it.danger} hint={it.hint} disabled={it.disabled}>
        {it.label}
      </MenuItem>
    ),
  );
}

const CtxCtx = createContext(null);
/** openContext(event, items): one context menu for the whole app. */
const DialogCtx = createContext(null);
/** showDialog(<SomeModal />): the modal gets onClose added. */
export const useDialog = () => useContext(DialogCtx);
export function ContextMenuProvider({ children }) {
  const [m, setM] = useState(null);
  const [dialog, setDialog] = useState(null);
  const showDialog = useCallback((node) => setDialog(node), []);
  const open = useCallback((e, items) => {
    if (!items?.filter(Boolean).length) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.type === 'contextmenu' ? null : e.currentTarget?.getBoundingClientRect?.();
    setM({ at: r ? { x: r.right, y: r.bottom + 4 } : { x: e.clientX, y: e.clientY }, align: r ? 'right' : 'left', items });
  }, []);
  const close = useCallback(() => setM(null), []);
  // Long press on touch screens = right click. Android sends its own
  // "contextmenu" for that; iPhones don't, so we make one.
  useEffect(() => {
    let timer = null;
    let start = null;
    let swallowClick = false;
    const cancel = () => {
      clearTimeout(timer);
      timer = null;
    };
    const down = (e) => {
      if (e.touches.length !== 1 || e.target.closest('input, textarea, select, [contenteditable], video, .no-longpress')) return cancel();
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, target: e.target };
      cancel();
      timer = setTimeout(() => {
        timer = null;
        window.getSelection?.()?.removeAllRanges();
        const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 });
        start.target.dispatchEvent(ev);
        if (ev.defaultPrevented) {
          swallowClick = true; // the finger lifting must not also "tap" the item
          navigator.vibrate?.(8);
        }
      }, 550);
    };
    const move = (e) => {
      const t = e.touches[0];
      if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel();
    };
    const native = (e) => e.isTrusted && cancel();
    const click = (e) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const up = () => {
      cancel();
      if (swallowClick) setTimeout(() => (swallowClick = false), 400);
    };
    document.addEventListener('touchstart', down, { passive: true });
    document.addEventListener('touchmove', move, { passive: true });
    document.addEventListener('touchend', up);
    document.addEventListener('touchcancel', up);
    document.addEventListener('contextmenu', native, true);
    document.addEventListener('click', click, true);
    return () => {
      cancel();
      document.removeEventListener('touchstart', down);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', up);
      document.removeEventListener('touchcancel', up);
      document.removeEventListener('contextmenu', native, true);
      document.removeEventListener('click', click, true);
    };
  }, []);
  return (
    <CtxCtx.Provider value={open}>
      <DialogCtx.Provider value={showDialog}>
        {children}
        {m && (
          <Menu at={m.at} align={m.align} onClose={close}>
            <MenuList items={m.items} />
          </Menu>
        )}
        {dialog && cloneElement(dialog, { onClose: () => { dialog.props.onClose?.(); setDialog(null); } })}
      </DialogCtx.Provider>
    </CtxCtx.Provider>
  );
}
export const useCtxMenu = () => useContext(CtxCtx);

export function MenuItem({ icon: I, children, onClick, danger, hint, disabled }) {
  return (
    <button className={cx('menu-item', danger && 'danger')} onClick={onClick} disabled={disabled} role="menuitem" style={disabled ? { opacity: 0.45 } : undefined}>
      {I && <I />}
      <span className="grow ellipsis">{children}</span>
      {hint && <small>{hint}</small>}
    </button>
  );
}
export const MenuSep = () => <div className="menu-sep" />;

export function useMenu() {
  const [menu, setMenu] = useState(null);
  const open = useCallback((e, data) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget?.getBoundingClientRect?.();
    setMenu({ at: e.type === 'contextmenu' || !r ? { x: e.clientX, y: e.clientY } : { x: r.right, y: r.bottom + 4 }, align: e.type === 'contextmenu' ? 'left' : 'right', data });
  }, []);
  return { menu, open, close: () => setMenu(null) };
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={cx(value === t.id && 'active')} onClick={() => onChange(t.id)}>
          {t.icon && <t.icon />}
          {t.label}
          {t.count != null && <span className="badge">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="btn-group" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" className={cx(value === o.value && 'active')} onClick={() => onChange(o.value)} role="radio" aria-checked={value === o.value} title={o.title}>
          {o.icon && <o.icon />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Tidies a raw tool log (colour codes, progress redraws, wrapped usage dumps), then colours it. */
function cleanLog(text) {
  const lines = String(text)
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .split('\n')
    .map((l) => l.split('\r').pop().replace(/\s+$/, ''));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    // A tool printing its whole help text after a bad option: keep only the actual complaint.
    if (/^usage: /.test(lines[i])) {
      let j = i;
      while (j < lines.length && !/^\S+: error: /.test(lines[j])) j++;
      if (j < lines.length) {
        out.push(lines[j]);
        i = j;
        continue;
      }
    }
    if (!lines[i] && !out[out.length - 1]) continue; // no runs of blank lines
    out.push(lines[i]);
  }
  return out;
}

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;
const linkify = (l) =>
  l.split(URL_RE).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer noopener">
        {part}
      </a>
    ) : (
      part
    ),
  );

function colorize(text) {
  return cleanLog(text).map((l, i) => {
    const t = l.trim();
    const kind = /^(✗|!|Error|ERROR|failed|\S+Error:|\S+: error:)/.test(t) || /Error: /.test(t) ? 'err' : /^(✓|ok\b|\+ )/.test(t) ? 'ok' : /^\$ /.test(t) ? 'cmd' : /^(Source|Trying|Found|Importing|Waiting)\b/.test(t) ? 'note' : undefined;
    return (
      <span key={i} className={kind}>
        {linkify(l)}
        {'\n'}
      </span>
    );
  });
}

/** "Details": the full output of a job, collapsed until asked for. */
export function JobDetails({ jobId, defaultOpen = false, live }) {
  const { logs } = useLive();
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState('');
  const pre = useRef(null);
  useEffect(() => {
    if (!open) return;
    get(`jobs/${jobId}`, { tail: 200000 }).then((j) => setText(j.log || '')).catch(() => {});
  }, [open, jobId]);
  const shown = (text + (live && logs[jobId] && !text.includes(logs[jobId].slice(-200)) ? logs[jobId] : '')).slice(-200000);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [shown]);
  return (
    <details className="details" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight /> Details
      </summary>
      {open && (
        <>
          <pre className="codeblock selectable" ref={pre}>
            {shown ? colorize(shown) : 'No output yet.'}
          </pre>
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn small ghost" onClick={() => copy(shown)}>
              <Copy /> Copy
            </button>
            <a className="btn small ghost" href={`/api/jobs/${jobId}/log`}>
              <Download /> Save as file
            </a>
          </div>
        </>
      )}
    </details>
  );
}

export function Progress({ value, indeterminate }) {
  return (
    <div className={cx('bar', indeterminate && 'indet')} role="progressbar" aria-valuenow={Math.round((value || 0) * 100)}>
      <i style={{ width: `${Math.round((value || 0) * 100)}%` }} />
    </div>
  );
}

export function CopyField({ value, mono = true }) {
  const [done, setDone] = useState(false);
  return (
    <div className="row">
      <input className={cx('input', mono && 'mono')} readOnly value={value} onFocus={(e) => e.target.select()} />
      <button
        className="btn icon"
        onClick={() => {
          copy(value);
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }}
        aria-label="Copy"
      >
        {done ? <Check /> : <Copy />}
      </button>
    </div>
  );
}

export function Range({ value, max, onChange, onCommit, step = 'any', className, label }) {
  const p = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <input
      type="range"
      className={cx('range', className)}
      min={0}
      max={max || 0}
      step={step}
      value={value || 0}
      aria-label={label}
      style={{ '--p': `${p}%` }}
      onChange={(e) => onChange(Number(e.target.value))}
      onMouseUp={(e) => onCommit?.(Number(e.target.value))}
      onTouchEnd={(e) => onCommit?.(Number(e.target.value))}
      onKeyUp={(e) => onCommit?.(Number(e.target.value))}
    />
  );
}

// Jobs shown in place on a page; the dock at the bottom leaves those out.
export const inlineJobs = new Set();
const announceInline = () => window.dispatchEvent(new Event('mmm:inline-jobs'));

/** A running job, right where it was started: bar, step, Stop; it keeps going if you leave the page. */
export function JobProgress({ job: given, what, onDone }) {
  const j = useJob(given.id) || given; // keeps itself up to date even without live updates
  useEffect(() => {
    inlineJobs.add(j.id);
    announceInline();
    return () => {
      inlineJobs.delete(j.id);
      announceInline();
    };
  }, [j.id]);
  const live = ['queued', 'running'].includes(j.status);
  const pct = Math.round((j.progress || 0) * 100);
  return (
    <div className={cx('panel job-progress', !live && j.status)} role="status" aria-live="polite">
      <div className="row">
        {live ? <Spinner size={16} /> : null}
        <b className="grow">{live ? what || j.title : j.status === 'done' ? `${what || j.title}: done` : j.status === 'cancelled' ? 'Stopped' : `${what || j.title}: failed`}</b>
        {live && <span className="faint tabular" style={{ fontSize: 13 }}>{j.progress ? `${pct}%` : ''}</span>}
        {live ? (
          <button className="btn small ghost" onClick={() => fetch(`/api/jobs/${j.id}/cancel`, { method: 'POST', headers: { 'X-MMM': '1' } })}>Stop</button>
        ) : (
          <button className="btn small" onClick={onDone}>OK</button>
        )}
      </div>
      {live && <Progress value={j.progress} indeterminate={!j.progress} />}
      <div className="faint" style={{ fontSize: 12.5 }}>
        {live ? `${j.detail || (j.status === 'queued' ? 'Waiting for its turn…' : 'Working…')} · You can leave this page, it keeps going (the activity button shows it).` : j.status === 'failed' ? j.error : 'Finished.'}
      </div>
    </div>
  );
}

/** Bottom-right: the jobs you started (and aren't looking at in place), with progress and Stop. */
export function JobDock() {
  const { watched, unwatch } = useApp();
  const { jobs } = useLive();
  const [, force] = useState(0);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const fn = () => force((x) => x + 1);
    window.addEventListener('mmm:inline-jobs', fn);
    return () => window.removeEventListener('mmm:inline-jobs', fn);
  }, []);
  const list = watched.map((id) => jobs[id]).filter((j) => j && !inlineJobs.has(j.id));
  const missing = watched.filter((id) => !jobs[id]);
  // Finished ones stay a moment with a tick, then go.
  useEffect(() => {
    const done = list.filter((j) => !['queued', 'running'].includes(j.status));
    if (!done.length) return;
    const t = setTimeout(() => done.forEach((j) => unwatch(j.id)), 4000);
    return () => clearTimeout(t);
  }, [list.map((j) => `${j.id}:${j.status}`).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return missing.length ? missing.map((id) => <JobFetcher key={id} id={id} />) : null;
  return (
    <div className={cx('job-dock', small && 'small')} role="status" aria-live="polite">
      <button className="job-dock-head" onClick={() => setSmall(!small)} aria-expanded={!small}>
        <Spinner size={13} /> <span className="grow">{list.filter((j) => ['queued', 'running'].includes(j.status)).length || 'No'} running</span>
        <ChevronDown size={15} style={{ transform: small ? 'rotate(180deg)' : 'none' }} />
      </button>
      {missing.map((id) => <JobFetcher key={id} id={id} />)}
      {list.filter((j) => ['queued', 'running'].includes(j.status)).map((j) => <JobFetcher key={`f-${j.id}`} id={j.id} />)}
      {!small &&
        list.map((j) => {
          const live = ['queued', 'running'].includes(j.status);
          return (
            <div key={j.id} className="job-dock-item">
              <div className="row" style={{ gap: 8 }}>
                {live ? null : j.status === 'done' ? <Check size={14} style={{ color: 'var(--ok)' }} /> : <X size={14} style={{ color: 'var(--danger)' }} />}
                <span className="grow ellipsis" title={j.title}>{j.title}</span>
                {live && <button className="btn icon small ghost" title="Stop" aria-label="Stop" onClick={() => fetch(`/api/jobs/${j.id}/cancel`, { method: 'POST', headers: { 'X-MMM': '1' } })}><X /></button>}
              </div>
              {live && <Progress value={j.progress} indeterminate={!j.progress} />}
              <div className="faint ellipsis" style={{ fontSize: 11.5 }}>{live ? j.detail || (j.status === 'queued' ? 'Waiting…' : 'Working…') : j.status === 'done' ? 'Done' : j.error || 'Stopped'}</div>
            </div>
          );
        })}
    </div>
  );
}

/** Invisible: keeps a watched job up to date when live updates don't bring it. */
function JobFetcher({ id }) {
  useJob(id);
  return null;
}

const clearCache = new Map();
/** The soft blurred picture behind a page header. A cover with see-through parts (a transparent PNG or GIF) would make a muddy mess of it, so it is left out then. */
export function HeroBg({ src }) {
  const [clear, setClear] = useState(() => clearCache.get(src));
  useEffect(() => {
    if (!src || clearCache.has(src)) return undefined;
    let dead = false;
    const img = new Image();
    img.onload = () => {
      let r = false;
      try {
        const c = document.createElement('canvas');
        c.width = 24;
        c.height = 24;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data;
        let t = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] < 230) t++;
        r = t > 24 * 24 * 0.03; // more than a few percent see-through
      } catch {
        r = false;
      }
      clearCache.set(src, r);
      if (!dead) setClear(r);
    };
    img.src = src;
    return () => { dead = true; };
  }, [src]);
  if (!src || clear) return null;
  return <div className="hero-bg" style={{ backgroundImage: `url(${src})` }} />;
}
