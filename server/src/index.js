import './demoPrepare.js'; // MMM_DEMO=1 only: empties the demo's folders before anything opens them
import { load as loadFeature } from './featureLoader.js'; // first: takes removed features' files off the computer before anything is read
import http from 'node:http';
// Master Music Manager: server entry point.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { PORT, HOST, ROOT, VERSION, TRUST_PROXY, DATA_DIR } from './config.js';
import { log } from './lib/log.js';
import * as auth from './auth.js';
import * as demo from './demo.js';
import * as homelab from './homelab.js';
import * as playsync from './playsync.js';
import * as services from './services/index.js';
import * as libraryRoutes from './library/routes.js';
import * as uploads from './uploads.js';
import * as inbox from './inbox.js';
import * as downloads from './downloads.js';
import * as tools from './routes/tools.js';
import * as browse from './routes/browse.js';
import * as scrobbles from './scrobbles.js';
import * as radio from './radio.js';
import * as lyrics from './lyrics.js';
import * as artists from './artists.js';
import * as links from './links.js';
import * as recognize from './recognize.js';
import * as storage from './storage.js';
import * as queues from './queues.js';
import * as downloadProxy from './proxy.js';
import { sendErrorPage } from './lib/errorPage.js';
import { lanUrls } from './lib/lan.js';
import * as featuresApi from './featuresApi.js';
import * as system from './system.js';
import * as cookies from './cookies.js';
import * as detailsFrom from './detailsFrom.js';
import { PLUGIN_PLAYING } from './system.js';
import * as lookup from './lookup.js';
import * as navidromeDb from './navidromeDb.js';
import * as lib from './library/index.js';
import { checkUpdate } from './system.js';

// Features that can be removed from an install (features/registry.json): only what is still here is loaded.
const shares = await loadFeature('shares', './shares.js');
const terminal = await loadFeature('terminal', './terminal.js');
const gifs = await loadFeature('player-pictures', './gifs.js');
const midiApi = await loadFeature('midi', './midiApi.js');
const radioBrowse = await loadFeature('radio-directory', './radioBrowse.js');
const radioCapture = await loadFeature('radio-capture', './radioCapture.js');
const inventory = await loadFeature('inventory', './inventory.js');
const federation = await loadFeature('federation', './federation.js');
const webdav = await loadFeature('webdav', './webdav.js');
const transfer = await loadFeature('federation', './transfer.js');
const sync = await loadFeature('federation', './sync.js');
const integration = await loadFeature('integration', './integration.js');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', TRUST_PROXY);

// What every answer says about how it may be used. The app's pages load nothing from anywhere else (pictures and
// fonts may come from https), run only their own scripts, can't be framed by other sites, and can't be pointed
// at a different base address or form target. Share pages are small server-drawn pages with their own inline
// script, so they keep 'unsafe-inline' for scripts (and may be embedded); everything else about them is the same.
const CSP = (share) =>
  [
    "default-src 'self'",
    share ? "script-src 'self' 'unsafe-inline'" : "script-src 'self' https://static.cloudflareinsights.com", // the beacon Cloudflare adds in front of a proxied site
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self' ws: wss: https://cloudflareinsights.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    share ? 'frame-ancestors *' : "frame-ancestors 'self'",
  ].join('; ');
app.use((req, res, next) => {
  const share = req.path.startsWith('/share/');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Content-Security-Policy', CSP(share));
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (!share) res.set('X-Frame-Options', 'SAMEORIGIN');
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000'); // 180 days, only once it is served over https
  next();
});

// Our data lives in ~/.local/share and canvases in ".canvas" folders; Express's
// sendFile refuses dot-folders by default and answered 404 for every cover.
// Every path we send is built and checked by us, so allow them.
app.use((_req, res, next) => {
  const send = res.sendFile.bind(res);
  res.sendFile = (file, opts, cb) => {
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    return send(file, { dotfiles: 'allow', ...(opts || {}) }, cb);
  };
  next();
});

// WebDAV reads raw bodies itself, so it goes before the body parsers.
webdav?.mount(app);

app.use(cookieParser());
// Upload parts and raw image bodies are read by their routes, never by the parsers.
const rawBody = (req) => req.method === 'PUT' && /^\/api\/(uploads\/|p\/[^/]+\/(tracks\/[^/]+\/cover|image\/)|inbox\/[^/]+\/cover|player-gifs$|midi\/soundfonts$)/.test(req.path);
const skipRaw = (mw) => (req, res, next) => (rawBody(req) ? next() : mw(req, res, next));
app.use(skipRaw(express.json({ limit: '4mb', strict: false })));
app.use(skipRaw(express.urlencoded({ extended: false, limit: '64kb' })));
app.use(auth.attachUser);
app.use(demo.guard);
app.use(auth.csrf);
app.use(auth.policy);

auth.register(app, { services });
services.register(app);
libraryRoutes.register(app);
uploads.register(app);
demo.register(app);
homelab.register(app);
playsync.register(app);
inbox.register(app);
downloads.register(app);
tools.register(app);
browse.register(app);
shares?.register(app);
scrobbles.register(app);
lyrics.register(app);
radio.register(app);
artists.register(app);
links.register(app);
recognize.register(app);
terminal?.register(app);
storage.register(app);
queues.register(app);
gifs?.register(app);
midiApi?.register(app);
radioBrowse?.register(app);
radioCapture?.register(app);
inventory?.register(app);
downloadProxy.register(app);
federation?.register(app);
webdav?.register(app);
system.register(app);
featuresApi.register(app);
transfer?.register(app);
sync?.register(app);
cookies.register(app);
detailsFrom.register(app);
integration?.register(app, { pluginNowPlaying: () => [...PLUGIN_PLAYING.values()].filter((x) => Date.now() - x.at < 10 * 60_000 && x.state !== 'stopped') });
if (sync && federation) sync.registerFed(app, federation.nodeAuth, federation.modesOf);
lookup.register(app);
navidromeDb.register(app);

app.use('/api', (_req, _res, next) => next(Object.assign(new Error('Not found'), { status: 404 })));

// The web app.
const dist = path.join(ROOT, 'web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, f) => {
    if (/assets\//.test(f)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    // The service worker and the manifest must always be fresh, or updates get stuck.
    if (/(sw\.js|site\.webmanifest)$/.test(f)) res.set('Cache-Control', 'no-cache');
  } }));
  const indexHtml = path.join(dist, 'index.html');
  app.get(/^\/(?!api\/|dav\/|share\/).*/, (_req, res) => res.sendFile(indexHtml));
} else {
  app.get('/', (_req, res) => sendErrorPage(res, 503, { title: 'The web app isn’t built yet', message: 'The server is running, but its pages haven’t been built. Run “pnpm build” in the project folder, then reload.' }));
}

// Errors: JSON for the API, plain for the rest.
app.use((err, req, res, _next) => {
  // A song's file was moved or deleted outside the app: say so, and read that library again.
  if (err.code === 'ENOENT' && /\/api\/p\/[^/]+\//.test(req.originalUrl)) {
    const pid = req.originalUrl.split('/')[3];
    lib.staleFile(decodeURIComponent(pid));
    err = Object.assign(new Error('This song’s file isn’t there any more (moved or deleted outside Master Music Manager). The folder is being read again.'), { status: 404 });
  }
  const status = err.status || err.statusCode || (err.type === 'entity.too.large' ? 413 : 500);
  // Real server faults get the stack; expected answers (gone, busy, unreachable) one line.
  if (status >= 500 && !err.expected) log.error(`${req.method} ${req.originalUrl}:`, err.stack || err.message);
  else if (status >= 500 || status === 404) log.warn(`${req.method} ${req.originalUrl.slice(0, 200)}: ${err.message}`);
  if (res.headersSent) return res.end();
  const body = { error: status >= 500 && !err.status ? 'Something went wrong on the server. The details are in the logs.' : err.message, ...(err.extra || {}) };
  if (req.originalUrl.startsWith('/api') || req.accepts(['json', 'html']) === 'json') res.status(status).json(body);
  else if (req.accepts(['html', 'text']) === 'html') sendErrorPage(res, status, status === 404 || status >= 500 ? undefined : { message: body.error });
  else res.status(status).type('text').send(body.error);
});

const server = app.listen(PORT, HOST, () => {
  log.info(`Master Music Manager ${VERSION} on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (data in ${DATA_DIR})`);
  for (const u of lanUrls()) log.info(`  on your network: ${u}`);
  setTimeout(() => checkUpdate().catch(() => {}), 20_000);
  auth.announceSetupCode();
  demo.start().catch((e) => { log.error(`demo: ${e.message}`); process.exit(1); });
});
// WebSocket upgrades go through the app like any request (auth, roles,
// guest rules); /api/ws then takes the socket over.
server.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith('/api/ws') && !req.url.startsWith('/api/terminal')) return socket.destroy();
  req.wsHead = head;
  const res = new http.ServerResponse(req);
  res.assignSocket(socket);
  res.on('finish', () => socket.destroy());
  app(req, res);
});

server.requestTimeout = 0; // big uploads and archive downloads
server.headersTimeout = 65_000;

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    log.info(`${sig}: shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
process.on('unhandledRejection', (e) => log.error('unhandled:', e?.stack || e));
