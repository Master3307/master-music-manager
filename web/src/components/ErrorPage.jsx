import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { RefreshCw, ArrowLeft, House, LogIn, Copy, Check } from 'lucide-react';
import { ERRORS, SCENE, display, infoFor } from '../lib/errorPages.js';
import { cx, copy } from '../lib/util.js';

/** The code for an error thrown by the API helper: its HTTP status, or 'offline' when the server wasn't reached. */
export const codeOf = (e, missing = false) => (!e?.status ? 'offline' : missing && [400, 404, 422].includes(e.status) ? 404 : e.status);

/**
 * One look for every error: the status code in moving bars over a record player, what happened in a sentence,
 * and the three ways out (reload, back, home). `code` is an HTTP status or 'offline' / 'crash'.
 * `compact` is the small version for inside a page; `message` replaces the standard sentence;
 * `error` adds the technical details (folded away); `onRetry` replaces the plain reload.
 */
export function ErrorPage({ code = 404, title, message, error, compact, onRetry }) {
  const nav = useNavigate();
  const info = ERRORS[code] || infoFor(code);
  const shown = display(code);
  const [copied, setCopied] = useState(false);
  const details = error ? [error.status && `Status ${error.status}`, error.message, error.stack].filter(Boolean).join('\n') : '';
  const canGoBack = window.history.length > 1;
  return (
    <div className={cx('err', info.tone, compact && 'compact')} role="alert">
      <div className="err-in">
        <div dangerouslySetInnerHTML={{ __html: SCENE }} />
        <div className={cx('err-code', shown.length > 3 && 'word')} aria-label={`Error ${code}`}>
          {[...shown].map((c, i) => <span key={i}>{c}</span>)}
        </div>
        <h1 className="err-title">{title || info.title}</h1>
        <p className="err-msg">{message || info.message}</p>
        <div className="err-actions">
          <button className="btn" onClick={() => (onRetry ? onRetry() : window.location.reload())}><RefreshCw /> Reload</button>
          {canGoBack && <button className="btn" onClick={() => nav(-1)}><ArrowLeft /> Back</button>}
          {code === 401 ? <Link className="btn primary" to="/login"><LogIn /> Log in</Link> : <Link className="btn primary" to="/"><House /> Home</Link>}
        </div>
        {details && (
          <details className="err-details">
            <summary>Technical details</summary>
            <pre className="selectable">{details}</pre>
            <div style={{ textAlign: 'center', marginTop: 8 }}>
              <button className="btn small ghost" onClick={() => copy(details).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); })}>{copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}</button>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
