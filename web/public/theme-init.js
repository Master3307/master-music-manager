// Paint the right background before the app loads (no white flash in dark mode).
try {
  const m = localStorage.getItem('mmm.mode') || 'system';
  const dark = m === 'dark' || (m === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.mode = dark ? 'dark' : 'light';
} catch {}
