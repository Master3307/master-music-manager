import { useEffect, useState } from 'react';
import { Check, Globe, Save } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, put, post } from '../../lib/api.js';
import { Field, Toggle, Notice, Spinner } from '../../components/ui.jsx';
import { Section } from './Settings.jsx';

/** Downloads through a proxy: spreads the requests over other addresses, so sites rate-limit and flag the server less. */
export default function DownloadProxy() {
  const { fail, toast } = useApp();
  const { data, reload } = useLoad(() => get('downloads/proxy'), []);
  const [text, setText] = useState('');
  const [tools, setTools] = useState(['ytdlp', 'spotdl']);
  const [mode, setMode] = useState('rotate');
  const [gentle, setGentle] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [res, setRes] = useState(null);
  useEffect(() => {
    if (!data) return;
    setText(data.proxies.join('\n'));
    setTools(data.tools);
    setMode(data.mode);
    setGentle(data.gentle);
  }, [data]);
  const toggleTool = (t) => setTools(tools.includes(t) ? tools.filter((x) => x !== t) : [...tools, t]);
  const save = async () => {
    setSaving(true);
    try {
      await put('downloads/proxy', { proxies: text, tools, mode, gentle });
      toast('Saved', { kind: 'ok' });
      reload();
    } catch (e) {
      fail(e);
    }
    setSaving(false);
  };
  const test = async () => {
    setTesting(true);
    setRes(null);
    try {
      await put('downloads/proxy', { proxies: text, tools, mode, gentle });
      const first = text.split('\n').map((l) => l.trim()).find(Boolean);
      setRes(await post('downloads/proxy/test', { proxy: first }));
    } catch (e) {
      setRes({ error: e.message });
    }
    setTesting(false);
  };
  return (
    <Section title="Proxy and gentleness" description="Sites slow down or block a server that asks for a lot from one address (“429”, “confirm you’re not a bot”). A proxy sends the downloaders out from another address, such as one at home, a VPN or a proxy list.">
      <Field label="Proxies" hint="One per line: socks5://host:1080, socks5://user:password@host:1080 or http://host:8080. With several, they take turns, and a blocked download tries the next one. Passwords are kept encrypted.">
        <textarea className="textarea mono" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="socks5://192.168.1.20:1080" spellCheck={false} />
      </Field>
      <div className="row wrap" style={{ gap: 18 }}>
        <Toggle checked={tools.includes('ytdlp')} onChange={() => toggleTool('ytdlp')} label="yt-dlp (YouTube, SoundCloud …)" />
        <Toggle checked={tools.includes('spotdl')} onChange={() => toggleTool('spotdl')} label="spotDL (Spotify links)" />
      </div>
      <div className="fields two">
        <Field label="With several proxies">
          <select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="rotate">Take turns (spreads the load)</option>
            <option value="failover">Use the first, the others only if it is blocked</option>
          </select>
        </Field>
        <div style={{ alignSelf: 'end', paddingBottom: 6 }}><Toggle checked={gentle} onChange={setGentle} label="Be gentle with sites" description="Pauses between requests and one song at a time. Slower, and far less likely to be flagged." /></div>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn primary" onClick={save} disabled={saving}>{saving ? <Spinner size={14} /> : <Save />} Save</button>
        <button className="btn" onClick={test} disabled={testing || !text.trim()}>{testing ? <Spinner size={14} /> : <Globe />} Test the first proxy</button>
        <a className="btn ghost" href="https://github.com/Master3307/master-music-manager/blob/master/docs/proxy.md" target="_blank" rel="noopener noreferrer">How to set one up</a>
      </div>
      {res?.error && <Notice kind="danger">{res.error}</Notice>}
      {res && !res.error && (
        <Notice kind={res.same ? 'warn' : 'ok'}>
          <b><Check size={14} style={{ verticalAlign: '-2px' }} /> The proxy answered in {res.ms} ms.</b> Sites see <b className="mono">{res.via}</b>{res.direct ? <> instead of this server’s <span className="mono">{res.direct}</span></> : null}.
          {res.same && ' That is the same address, so it changes nothing: check that this really is another connection.'}
        </Notice>
      )}
      {data?.resting?.length > 0 && <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>Resting after a block (a few minutes): {data.resting.join(', ')}</p>}
    </Section>
  );
}
