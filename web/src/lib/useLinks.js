import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { canonicalPath } from './links.js';

/** Once a page knows what it shows, the address says so: /album/abc123 becomes /album/abc123/modal-soul (same page, nicer link). */
export function useCanonicalPath(name) {
  const { pathname, search } = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    if (!name) return;
    const next = canonicalPath(pathname, name);
    if (next !== pathname) nav(`${next}${search}${window.location.hash}`, { replace: true });
  }, [name, pathname, search, nav]);
}
