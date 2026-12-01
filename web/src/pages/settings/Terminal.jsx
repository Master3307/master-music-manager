import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Square, Eraser } from 'lucide-react';
import { useConfirm } from '../../components/ui.jsx';
import { store, cx } from '../../lib/util.js';

const COMMANDS = ['help', 'status', 'doctor', 'tools', 'duplicates', 'scan', 'jobs', 'logs', 'update', 'restart', 'backup', 'password', 'setup-code', 'version'];
const QUICK = [
  ['status', 'Is it running?'], ['doctor', 'Check the setup'], ['tools', 'Helper programs'], ['duplicates', 'Find duplicates'], ['scan', 'Read the folders again'], ['jobs', 'What is running'], ['logs', 'Latest log'],
  ['update', 'Update Master Music Manager', 'Update Master Music Manager?', 'It downloads the newest version and restarts. Music keeps playing from the files, but this page reconnects.'],
  ['restart', 'Restart it', 'Restart Master Music Manager?', 'This page reconnects when it is back, usually within a few seconds.'],
];
const COLORS = { 30: 'k', 31: 'r', 32: 'g', 33: 'y', 34: 'b', 35: 'm', 36: 'c', 37: 'w', 90: 'dim', 91: 'r', 92: 'g', 93: 'y', 94: 'b', 95: 'm', 96: 'c', 97: 'w' };

/** One line of text with colour codes → pieces to show. */
function ansi(line) {
  const out = [];
  let cls = [];
  let last = 0;
  for (const m of line.matchAll(/\x1b\[([\d;]*)m/g)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index), cls: cls.join(' ') });
    last = m.index + m[0].length;
    for (const code of m[1].split(';').map(Number)) {
      if (!code) cls = [];
      else if (code === 1) cls = [...cls.filter((c) => c !== 'bold'), 'bold'];
      else if (code === 2) cls = [...cls.filter((c) => c !== 'faint'), 'faint'];
      else if (code === 22) cls = cls.filter((c) => c !== 'bold' && c !== 'faint');
      else if (code === 39) cls = cls.filter((c) => !c.startsWith('t-'));
      else if (COLORS[code]) cls = [...cls.filter((c) => !c.startsWith('t-')), `t-${COLORS[code]}`];
    }
  }
  if (last < line.length) out.push({ text: line.slice(last), cls: cls.join(' ') });
  return out;
}

/** The mmm command line for admins: type a command (the word mmm is optional), see the answer as it happens. */
export default function Terminal() {
  const confirm = useConfirm();
  const [lines, setLines] = useState([]); // [{ text, kind? }]
  const [state, setState] = useState('connecting'); // connecting | open | closed
  const [running, setRunning] = useState(false);
  const [value, setValue] = useState('');
  const ws = useRef(null);
  const out = useRef(null);
  const input = useRef(null);
  const history = useRef(store.get('termHistory', []));
  const cursor = useRef(-1);
  const tail = useRef(''); // the unfinished last line while a command is printing
  const runningRef = useRef(false);

  const push = useCallback((items) => setLines((l) => [...l, ...items].slice(-2500)), []);
  // Output arrives in pieces: finish lines at \n, let \r overwrite the line (progress counters), keep the rest for the next piece.
  const feed = useCallback((chunk) => {
    const done = [];
    let cur = tail.current;
    for (const ch of chunk) {
      if (ch === '\n') { done.push({ text: cur }); cur = ''; }
      else if (ch === '\r') cur = '';
      else cur += ch;
    }
    tail.current = cur;
    setLines((l) => {
      const base = l.at(-1)?.partial ? l.slice(0, -1) : l;
      return [...base, ...done, ...(cur ? [{ text: cur, partial: true }] : [])].slice(-2500);
    });
  }, []);
  const flushTail = useCallback(() => {
    if (!tail.current) return;
    tail.current = '';
    setLines((l) => l.map((x) => (x.partial ? { text: x.text } : x)));
  }, []);

  // The connection: opens by itself, and comes back after a restart or a dropped network.
  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer;
    const open = () => {
      const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/terminal`);
      ws.current = socket;
      socket.onopen = () => {
        retry = 0;
        setState('open');
      };
      socket.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'hello') push([{ text: '\x1b[2mmmm terminal · type a command (“mmm” in front is optional) · help lists everything · Tab completes · Ctrl+C stops a command\x1b[0m' }]);
        else if (m.t === 'start') { runningRef.current = true; setRunning(true); }
        else if (m.t === 'out') feed(m.d);
        else if (m.t === 'error') push([{ text: `\x1b[31m${m.message}\x1b[0m` }]);
        else if (m.t === 'exit') {
          flushTail();
          runningRef.current = false;
          setRunning(false);
          if (m.code && m.signal !== 'SIGTERM') push([{ text: `\x1b[2mexited with code ${m.code}\x1b[0m` }]);
          if (m.signal === 'SIGTERM') push([{ text: '\x1b[2mstopped\x1b[0m' }]);
          setTimeout(() => input.current?.focus(), 0);
        }
      };
      socket.onclose = () => {
        if (closed) return;
        setState('closed');
        if (runningRef.current) { runningRef.current = false; setRunning(false); flushTail(); push([{ text: '\x1b[33mThe connection closed (a restart does that). Reconnecting…\x1b[0m' }]); }
        timer = setTimeout(open, Math.min(8000, 800 * 2 ** retry++));
      };
    };
    open();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws.current?.close();
    };
  }, [push, feed, flushTail]);

  useEffect(() => {
    const el = out.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  useEffect(() => input.current?.focus(), [state]);

  const asking = running && /(password|passphrase|code)[^\n]*:\s*$/i.test(lines.at(-1)?.text || '');
  const send = (msg) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(msg));
  const run = (line) => {
    const text = line.trim();
    if (running) {
      push([{ text: asking ? '\x1b[2m••••••••\x1b[0m' : `\x1b[2m›\x1b[0m ${line}` }]);
      return send({ t: 'input', data: line });
    }
    if (!text) return;
    history.current = [text, ...history.current.filter((h) => h !== text)].slice(0, 100);
    store.set('termHistory', history.current);
    cursor.current = -1;
    if (/^(mmm\s+)?(clear|cls)$/.test(text)) return setLines([]);
    push([{ text: `\x1b[35mmmm\x1b[0m ${text.replace(/^mmm\s+/, '')}` }]);
    send({ t: 'run', line: text });
  };
  const key = (e) => {
    if (e.key === 'ArrowUp' && !running) {
      e.preventDefault();
      cursor.current = Math.min(history.current.length - 1, cursor.current + 1);
      setValue(history.current[cursor.current] ?? '');
    } else if (e.key === 'ArrowDown' && !running) {
      e.preventDefault();
      cursor.current = Math.max(-1, cursor.current - 1);
      setValue(history.current[cursor.current] ?? '');
    } else if (e.key === 'Tab' && !running) {
      e.preventDefault();
      const w = value.replace(/^\s*mmm\s+/, '');
      if (w && !/\s/.test(w)) {
        const hits = COMMANDS.filter((c) => c.startsWith(w));
        if (hits.length === 1) setValue(`${hits[0]} `);
        else if (hits.length > 1) push([{ text: `\x1b[2m${hits.join('  ')}\x1b[0m` }]);
      }
    } else if (e.key.toLowerCase() === 'c' && e.ctrlKey && !window.getSelection()?.toString()) {
      e.preventDefault();
      if (running) send({ t: 'kill' });
      else setValue('');
    } else if (e.key.toLowerCase() === 'l' && e.ctrlKey) {
      e.preventDefault();
      setLines([]);
    }
  };
  const quick = async ([cmd, , title, body]) => {
    if (running) return;
    if (title && !(await confirm({ title, body, confirm: cmd === 'update' ? 'Update' : 'Restart' }))) return;
    run(cmd);
  };

  const rendered = useMemo(() => lines.map((l, i) => <div key={i} className="term-line">{ansi(l.text).map((p, j) => <span key={j} className={p.cls}>{p.text}</span>)}{!l.text && ' '}</div>), [lines]);
  return (
    <>
      <h1 className="page-title">Terminal</h1>
      <p className="page-sub">The <span className="mono">mmm</span> command line, here in the browser, so changes to Master Music Manager don’t need the machine’s own console. <span className="mono">mmm</span> is already typed for you.</p>
      <div className="term" onClick={() => !window.getSelection()?.toString() && input.current?.focus()}>
        <div className="term-bar">
          <span className={cx('term-dot', state)} aria-hidden="true" />
          <span>{state === 'open' ? 'Connected' : state === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span>
          <span className="grow" />
          {running && <button className="btn small" onClick={() => send({ t: 'kill' })}><Square /> Stop</button>}
          <button className="btn small ghost" onClick={() => setLines([])} title="Clear (Ctrl+L)"><Eraser /> Clear</button>
        </div>
        <div className="term-out selectable" ref={out} role="log" aria-live="polite" aria-label="Output">
          {rendered}
          {running && <span className="term-cursor" aria-hidden="true" />}
        </div>
        <form className="term-in" onSubmit={(e) => { e.preventDefault(); run(value); setValue(''); }}>
          <span className="term-prompt" aria-hidden="true">{running ? '›' : 'mmm'}</span>
          <input
            ref={input}
            className="term-input"
            value={value}
            type={asking ? 'password' : 'text'}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={key}
            disabled={state !== 'open'}
            placeholder={running ? 'Type here to answer, Ctrl+C to stop' : 'status'}
            aria-label={running ? 'Answer the command' : 'mmm command'}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </form>
      </div>
      <div className="chips term-quick" aria-label="Quick commands">
        {QUICK.map((q) => <button key={q[0]} className="chip" onClick={() => quick(q)} disabled={running || state !== 'open'} title={`mmm ${q[0]}`}>{q[1]}</button>)}
      </div>
    </>
  );
}
