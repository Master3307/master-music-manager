import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { Search, X, CornerDownLeft } from 'lucide-react';
import { searchSettings, PAGES } from '../../lib/settingsIndex.js';
import { cx, isEnter } from '../../lib/util.js';
import { useApp } from '../../lib/app.jsx';

/** Find any setting by what it is called or by other words for it; opens its page and lights it up. */
export function SettingsSearch({ admin }) {
  const nav = useNavigate();
  const { has } = useApp();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef(null);
  const results = useMemo(() => searchSettings(q, { admin, has }), [q, admin, has]);
  useEffect(() => setAt(0), [q]);
  // "/" jumps here, like in the rest of the app.
  useEffect(() => {
    const k = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(input|textarea|select)$/i.test(e.target.tagName) || e.target.isContentEditable) return;
      e.preventDefault();
      box.current?.focus();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const go = (r) => {
    if (!r) return;
    setQ('');
    setOpen(false);
    box.current?.blur();
    nav(`/settings/${r.page}${r.isPage ? '' : `?find=${encodeURIComponent(r.label)}`}`);
  };
  return (
    <div className="settings-search" role="search">
      <Search aria-hidden="true" />
      <input
        ref={box}
        className="input"
        value={q}
        placeholder="Search settings: dark mode, password, bitrate …"
        aria-label="Search settings"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="settings-results"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(results.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
          else if (isEnter(e)) go(results[at]);
          else if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); }
        }}
      />
      {q && <button className="btn icon small ghost" onClick={() => { setQ(''); box.current?.focus(); }} aria-label="Clear the search"><X /></button>}
      {open && q.trim() && (
        <ul className="settings-results" id="settings-results" role="listbox">
          {results.map((r, i) => (
            <li key={`${r.page}-${r.label}`} role="option" aria-selected={i === at} className={cx(i === at && 'on')} onMouseDown={(e) => { e.preventDefault(); go(r); }} onMouseEnter={() => setAt(i)}>
              <span className="grow" style={{ minWidth: 0 }}>
                <b className="ellipsis" style={{ display: 'block' }}>{r.label}</b>
                <small>{r.isPage ? 'Page' : PAGES[r.page]}</small>
              </span>
              {i === at && <CornerDownLeft size={14} />}
            </li>
          ))}
          {!results.length && <li className="none">Nothing called that. Try another word, like “password”, “dark” or “bitrate”.</li>}
        </ul>
      )}
    </div>
  );
}

const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, '').replace(/\s+/g, ' ').trim();

/** After a search result opens a page: scroll to the setting and let it glow for a moment. */
export function useFindHighlight() {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const find = params.get('find');
  useEffect(() => {
    if (!find) return undefined;
    const want = norm(find);
    let tries = 0;
    const timer = setInterval(() => {
      const rows = [...document.querySelectorAll('.setting-list .toggle, .setting-list .field, .setting-list .sgroup > h3, .setting-list .panel h3, .setting-list .page-title, .setting-list .choice')];
      const el = rows.find((r) => norm(r.textContent).includes(want));
      if (el || ++tries > 15) {
        clearInterval(timer);
        if (el) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          el.classList.add('setting-flash');
          setTimeout(() => el.classList.remove('setting-flash'), 2400);
        }
        setParams((x) => { x.delete('find'); return x; }, { replace: true });
      }
    }, 120);
    return () => clearInterval(timer);
  }, [find, pathname]);
}
