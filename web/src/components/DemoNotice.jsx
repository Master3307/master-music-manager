import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { get } from '../lib/api.js';

/** Only on the public demo (the server says so): who can see it, what is kept, when it starts over. */
export default function DemoNotice() {
  const [d, setD] = useState(null);
  useEffect(() => {
    get('demo').then(setD).catch(() => {});
    const t = setInterval(() => get('demo').then(setD).catch(() => {}), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (d?.demo && !document.title.includes(' · ')) document.title = 'Demo Master Music Manager'; }, [d]);
  if (!d?.demo) return null;
  const mins = Math.max(0, Math.round((d.resetAt - Date.now()) / 60000));
  return (
    <div className="notice info" role="note" style={{ margin: '8px 12px 0' }}>
      <Info size={16} />
      <span>
        <b>Public demo.</b> Everybody shares this one account, so anything you do is visible to others. Don’t upload anything private. Uploads are removed after {d.ttlMin} minutes, and everything starts over in {mins >= 60 ? `${Math.round(mins / 60)} h` : `${mins} min`} ({d.usedMb} of {d.maxMb} MB used). Music: Kevin MacLeod (CC BY 4.0).
      </span>
    </div>
  );
}
