// What to say for each kind of error, and the picture. Used by the app (components/ErrorPage.jsx) and by the
// server for the pages it draws itself (server/src/lib/errorPage.js), so both look and read the same.
// tone: '' friendly, 'warn' something to wait for or fix, 'bad' something broke.
const E = (title, message, tone = '') => ({ title, message, tone });
export const ERRORS = {
  400: E('That didn’t make sense', 'The request was not quite right. Going back and trying again usually fixes it.', 'warn'),
  401: E('Please log in', 'You need to log in to see this page.'),
  403: E('Not allowed', 'Your account can’t open this. If it should, ask an admin.', 'warn'),
  404: E('Nothing here', 'This address doesn’t lead anywhere. The link may be old, or what it pointed to was moved or removed.'),
  408: E('Too slow', 'The connection took too long. Try again.', 'warn'),
  410: E('Gone for good', 'This used to be here, but it was removed or has expired.'),
  413: E('Too big', 'That is more than this server accepts in one go.', 'warn'),
  429: E('Slow down a little', 'Too many tries in a short time. Wait a minute, then reload.', 'warn'),
  500: E('Something went wrong', 'The server tripped over something. It was written to the log, and reloading often helps.', 'bad'),
  502: E('Can’t reach the server', 'Something between you and Master Music Manager isn’t answering. It may be restarting.', 'warn'),
  503: E('Busy right now', 'The server is starting up or busy. Give it a moment, then reload.', 'warn'),
  504: E('No answer in time', 'The server took too long to answer. Reload to try again.', 'warn'),
  offline: E('No connection', 'Master Music Manager can’t be reached. Check your connection or that it is running; this page tries again by itself.', 'warn'),
  crash: E('This page broke', 'Something in the page went wrong. Reloading it usually fixes that. Your music and settings are fine.', 'bad'),
};
export const display = (code) => (code === 'offline' ? 'OFF' : code === 'crash' ? 'OOPS' : String(code));
export const infoFor = (code) => ERRORS[code] || (Number(code) >= 500 ? ERRORS[500] : Number(code) >= 400 ? ERRORS[400] : ERRORS[500]);

/** The record player: a spinning disc, a needle that skips every few seconds, and notes drifting up. */
export const SCENE = `<div class="err-scene" aria-hidden="true">
<div class="err-glow"></div>
<svg class="err-record" viewBox="0 0 200 200"><circle class="disc" cx="100" cy="100" r="96"/><circle class="groove" cx="100" cy="100" r="84"/><circle class="groove" cx="100" cy="100" r="72"/><circle class="groove" cx="100" cy="100" r="60"/><circle class="groove" cx="100" cy="100" r="48"/><path class="shine" d="M40 62 A 70 70 0 0 1 78 34"/><circle class="label" cx="100" cy="100" r="32"/><circle class="hole" cx="100" cy="100" r="5"/></svg>
<svg class="err-arm" viewBox="0 0 100 130"><path d="M86 14 L86 70 L52 112"/><circle cx="86" cy="14" r="9"/><circle cx="50" cy="114" r="5"/></svg>
<div class="err-notes"><i>♪</i><i>♫</i><i>♪</i></div>
</div>`;
