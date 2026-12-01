import { useState } from 'react';
import { Archive, Bell, Copy, Gauge, Send, Server } from 'lucide-react';
import { useApp, useLoad } from '../../lib/app.jsx';
import { get, post } from '../../lib/api.js';
import { fmtSize, ago } from '../../lib/util.js';
import { Field, Toggle, Spinner, Notice } from '../../components/ui.jsx';
import { Section, useSection } from './Settings.jsx';

const proxies = (host) => ({
  Caddy: `${host || 'music.example.com'} {\n\treverse_proxy 127.0.0.1:4545\n}`,
  nginx: `server {\n\tserver_name ${host || 'music.example.com'};\n\tclient_max_body_size 0;\n\tlocation / {\n\t\tproxy_pass http://127.0.0.1:4545;\n\t\tproxy_set_header Host $host;\n\t\tproxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n\t\tproxy_set_header X-Forwarded-Proto $scheme;\n\t\tproxy_http_version 1.1;\n\t\tproxy_set_header Upgrade $http_upgrade;\n\t\tproxy_set_header Connection "upgrade";\n\t\tproxy_buffering off;\n\t}\n}`,
  Traefik: `http:\n  routers:\n    mmm:\n      rule: Host(\`${host || 'music.example.com'}\`)\n      service: mmm\n  services:\n    mmm:\n      loadBalancer:\n        servers:\n          - url: http://127.0.0.1:4545`,
});

/** Things for people who run it at home: scheduled backups, messages, metrics, and ready-made reverse proxy settings. */
export default function Homelab() {
  const { fail, toast, settings } = useApp();
  const [h, setH] = useSection('homelab');
  const { data, reload } = useLoad(() => get('homelab'), []);
  const [busy, setBusy] = useState('');
  const [proxy, setProxy] = useState('Caddy');
  const run = async (what, fn) => { setBusy(what); try { await fn(); } catch (e) { fail(e); } setBusy(''); };
  const host = (settings?.public?.url || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const metricsUrl = `${location.origin}/api/metrics`;
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => toast('Copied', { kind: 'ok' }));
  const setNotify = (p) => setH({ notify: { ...h.notify, ...p } });
  const ON = [['backupFailed', 'A backup failed'], ['jobFailed', 'A download or import failed'], ['updateAvailable', 'A new version is out'], ['backupDone', 'Every backup that was made']];
  return (
    <>
      <Section title="Scheduled backups" description="A copy of the database (settings, accounts, playlists, listening history, shares) kept in the data folder. Your music files are not copied: back those up with your usual tool.">
        <Toggle checked={h.backup.enabled} onChange={(v) => setH({ backup: { ...h.backup, enabled: v } })} label="Make backups on a schedule" />
        <div className="fields two">
          <Field label="Every"><select className="select" value={h.backup.everyHours} onChange={(e) => setH({ backup: { ...h.backup, everyHours: Number(e.target.value) } })}>{[[6, '6 hours'], [12, '12 hours'], [24, 'day'], [168, 'week']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Keep the newest"><select className="select" value={h.backup.keep} onChange={(e) => setH({ backup: { ...h.backup, keep: Number(e.target.value) } })}>{[3, 7, 14, 30].map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <button className="btn" disabled={Boolean(busy)} onClick={() => run('backup', async () => { await post('homelab/backup'); toast('Backup made', { kind: 'ok' }); reload(); })}>{busy === 'backup' ? <Spinner size={14} /> : <Archive />} Back up now</button>
          <span className="faint">{data?.backups?.length ? `${data.backups.length} kept in ${data.dir}` : 'None yet'}</span>
        </div>
        {data?.backups?.slice(0, 5).map((b) => <div key={b.file} className="row faint" style={{ fontSize: 13, gap: 10 }}><span className="grow mono ellipsis">{b.file}</span><span>{fmtSize(b.size)}</span><span>{ago(b.at)}</span></div>)}
      </Section>

      <Section title="Messages" description="Get told when something needs you, on your phone or in a chat. ntfy (ntfy.sh or your own), a Discord webhook, or any address that accepts a POST.">
        <div className="fields two">
          <Field label="Send to"><select className="select" value={h.notify.kind} onChange={(e) => setNotify({ kind: e.target.value })}><option value="ntfy">ntfy topic</option><option value="discord">Discord webhook</option><option value="webhook">Other webhook (JSON)</option></select></Field>
          <Field label="Address" hint={h.notify.kind === 'ntfy' ? 'For example https://ntfy.sh/my-private-topic' : h.notify.kind === 'discord' ? 'The webhook URL from the channel’s settings' : 'Gets {app, event, title, body, at}'}><input className="input" value={h.notify.url} onChange={(e) => setNotify({ url: e.target.value })} placeholder="https://ntfy.sh/…" spellCheck={false} /></Field>
        </div>
        <div className="row wrap" style={{ gap: 18 }}>{ON.map(([k, l]) => <Toggle key={k} checked={Boolean(h.notify.on[k])} onChange={(v) => setNotify({ on: { ...h.notify.on, [k]: v } })} label={l} />)}</div>
        <div className="row"><button className="btn" disabled={Boolean(busy) || !h.notify.url} onClick={() => run('test', async () => { await post('homelab/test'); toast('Sent. Did it arrive?', { kind: 'ok' }); })}>{busy === 'test' ? <Spinner size={14} /> : <Send />} Send a test</button><span className="faint">Save first: the test uses what is saved.</span></div>
      </Section>

      <Section title="Metrics for Prometheus" description="Songs, library size, accounts, jobs, last backup and uptime, in the format Prometheus and Grafana read. Protected by a token.">
        <Toggle checked={h.metrics.enabled} onChange={(v) => setH({ metrics: { ...h.metrics, enabled: v } })} label="Serve metrics" />
        {h.metrics.enabled && (
          <>
            <div className="row" style={{ gap: 10 }}>
              <input className="input mono grow" readOnly value={h.metrics.token || 'No token yet'} />
              <button className="btn" disabled={Boolean(busy)} onClick={() => run('token', async () => { const r = await post('homelab/token'); setH({ metrics: { ...h.metrics, token: r.token } }); toast('New token made', { kind: 'ok' }); })}>{h.metrics.token ? 'New token' : 'Make a token'}</button>
            </div>
            {h.metrics.token && <pre className="codeblock">{`- job_name: master-music-manager\n  metrics_path: /api/metrics\n  authorization:\n    credentials: ${h.metrics.token}\n  static_configs:\n    - targets: ['${location.host}']`}</pre>}
            <p className="faint" style={{ margin: 0, fontSize: 12.5 }}>{metricsUrl}</p>
          </>
        )}
      </Section>

      <Section title="Behind a reverse proxy" description="Ready-made settings with this server’s address filled in. Set the address people reach it at under General → Public address, so links and previews use it.">
        <div className="row" style={{ gap: 8 }}>{Object.keys(proxies(host)).map((k) => <button key={k} className={`btn small ${proxy === k ? 'primary' : 'ghost'}`} onClick={() => setProxy(k)}><Server /> {k}</button>)}<span className="grow" /><button className="btn small ghost" onClick={() => copy(proxies(host)[proxy])}><Copy /> Copy</button></div>
        <pre className="codeblock">{proxies(host)[proxy]}</pre>
        <Notice kind="info">Uploads and live updates need long requests and WebSockets: the settings above already allow both. If you use Cloudflare Tunnel or another proxy in front, the same goes for it.</Notice>
      </Section>
    </>
  );
}
