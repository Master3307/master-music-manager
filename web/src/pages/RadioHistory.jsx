import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Copy, Download } from 'lucide-react';
import { useApp, useLoad } from '../lib/app.jsx';
import { get } from '../lib/api.js';
import { ago } from '../lib/util.js';
import { Loading, Empty } from '../components/ui.jsx';

/** Everything the stations announced while you listened: to find a song again, or to look for it. */
export default function RadioHistory() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const { data, loading } = useLoad(() => get('radios/history', { q }), [q]);
  return (
    <div className="col" style={{ gap: 14 }}>
      <div>
        <h1 className="page-title">What was played</h1>
        <p className="muted" style={{ margin: 0 }}>The titles stations announced while somebody listened. They are the stations’ words, and can be wrong. <Link to="/radio">Back to my stations</Link></p>
      </div>
      <input className="input" style={{ maxWidth: 360 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles and stations" aria-label="Search" />
      {loading && !data ? <Loading rows={6} /> : !data?.songs.length ? <Empty title="Nothing logged yet">Titles appear here once you listen to a station that announces them.</Empty> : (
        <div className="col" style={{ gap: 4 }}>
          {data.songs.map((s) => (
            <div key={s.id} className="panel row" style={{ gap: 12, padding: '8px 14px' }}>
              <span className="faint tabular" style={{ width: 70 }}>{ago(s.at)}</span>
              <span className="grow" style={{ minWidth: 0 }}>
                <b className="ellipsis" style={{ display: 'block' }}>{s.raw}</b>
                <small className="faint ellipsis" style={{ display: 'block' }}>{s.station}</small>
              </span>
              <button className="btn icon small ghost" onClick={() => navigator.clipboard.writeText(s.raw).then(() => toast('Copied'))} aria-label="Copy the title" title="Copy"><Copy /></button>
              <button className="btn small" onClick={() => nav(`/add?text=${encodeURIComponent(s.raw)}`)} title="Look for it in Add"><Download /> Find it</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
