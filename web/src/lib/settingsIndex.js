// What can be found with the search in Settings: [page, what it is called, other words people use for it].
// The label has to match the text on the page; it is how the setting is found and highlighted there.
export const PAGES = {
  general: 'General', look: 'Look', profiles: 'Libraries', library: 'Library & naming', import: 'Import & formats', downloads: 'Downloads', lookup: 'Lookups',
  player: 'Player', playerui: 'Player layout', midi: 'MIDI sounds', features: 'Features', homelab: 'Homelab', sharing: 'Sharing', privacy: 'Privacy & online', account: 'Account & security', instances: 'Linked instances', sync: 'Keep in sync',
  plugin: 'Navidrome plugin', storage: 'Storage', backup: 'Backup', terminal: 'Terminal', logs: 'Logs', system: 'System & updates',
};
// Pages a person without admin rights can open.
export const PERSONAL = new Set(['look', 'player', 'playerui', 'midi', 'account']);

const E = (page, label, aliases = '') => ({ page, label, aliases });
export const INDEX = [
  E('general', 'Public address of Master Music Manager', 'url domain hostname reverse proxy tunnel cloudflare external link share links'),
  E('general', 'Name of this installation', 'instance name title server name'),
  E('general', 'About', 'version license github author'),

  E('look', 'Light or dark', 'dark mode light mode theme night day system appearance'),
  E('look', 'Accent colour', 'accent color highlight purple blue colour palette'),
  E('look', 'Any colour', 'custom color picker hex'),
  E('look', 'Theme', 'themes style skin midnight'),
  E('look', 'Your own themes', 'custom theme import install css studio'),
  E('look', 'Simple or full', 'simple player basic hide tools beginner minimal'),
  E('look', 'Graphics', 'background glow ambient blur effects'),
  E('look', 'Animations', 'motion transitions reduce motion'),
  E('look', 'Rows', 'density compact comfortable spacing table size'),
  E('look', 'CSS for every theme', 'global css custom css styles code'),
  E('look', 'Who sees this look', 'everyone default for all users personal'),
  E('look', 'Layout', 'sidebar menu left right player side hide tabs move'),
  E('look', 'Menu on the', 'navigation sidebar left right'),
  E('look', 'Player on the', 'deck side left right now playing panel'),

  E('profiles', 'Add a library', 'profile server navidrome jellyfin subsonic folder music folder connect link'),
  E('profiles', 'Bring over Navidrome’s data', 'import favorites ratings play counts playlists radios migrate'),

  E('library', 'Folder layout', 'naming template file names folders structure artist album rename path'),
  E('library', 'Rename and move files when their tags change', 'auto organize organise move rename automatically'),
  E('library', 'Artist folder uses', 'folder artist primary all artists'),
  E('library', 'Unknown artist', 'missing artist default name'),
  E('library', 'Unknown album', 'missing album default name'),
  E('library', 'Songs without artist and title', 'misc !misc unnamed unknown songs folder'),
  E('library', 'Characters that aren’t allowed in file names', 'illegal characters special characters replace remove filename windows'),
  E('library', 'Smart playlist folder', 'nsp playlists folder'),
  E('library', 'Tell the server to rescan after changes', 'scan rescan refresh navidrome update library'),
  E('library', 'Your music disk', 'hdd ssd hard drive disk speed nas spinning'),
  E('library', 'Split artists automatically', 'feat ft featuring separator multiple artists collaboration'),
  E('library', 'Write them like this', 'separator slash artist separator join'),
  E('library', 'Split on', 'separators feat ft & comma x'),
  E('library', 'Never split these names', 'keep together simon garfunkel exceptions protect artist names'),
  E('library', 'Merge identical copies by itself', 'duplicates auto merge same song dedupe'),
  E('library', 'Ignore featured artists when comparing', 'duplicates feat ft compare'),
  E('library', 'Label songs as managed by Master Music Manager', 'watermark tag mark label managed by custom tag branding signature stamp credit'),
  E('library', 'Remove from every song', 'untag unmark watermark remove tag library'),
  E('library', 'When a song is already in the library', 'duplicate import merge skip keep both existing'),

  E('import', 'Format for new music', 'convert transcode mp3 flac opus m4a ogg wav original output format'),
  E('import', 'MP3 quality', 'vbr cbr lame v0 bitrate'),
  E('import', 'Bitrate', 'kbps 320 256 quality'),
  E('import', 'Keep lossless files lossless', 'flac never transcode lossy wav alac'),
  E('import', 'Even out loudness while converting', 'normalize normalise replaygain volume leveling'),
  E('import', 'Originals', 'keep original source file backup before convert'),
  E('import', 'Folder inside the library', 'originals folder'),
  E('import', 'Make animated covers from videos', 'canvas animated cover loop video clip seconds'),

  E('downloads', 'Let me check downloads in the inbox first', 'review before import auto import check inbox'),
  E('downloads', 'Where to look for the audio', 'providers youtube music soundcloud bandcamp piped sources'),
  E('downloads', 'Search with', 'search query template artist title'),
  E('downloads', 'Reject poor matches', 'filter results wrong song quality match'),
  E('downloads', 'YouTube cookies', 'age restricted login signed in cookies.txt private bot sign in'),
  E('downloads', 'spotDL program', 'spotdl path binary executable'),
  E('downloads', 'yt-dlp program', 'ytdlp youtube-dl path binary executable'),
  E('downloads', 'Extra arguments', 'flags command line options advanced'),

  E('lookup', 'MusicBrainz', 'tags database metadata identifiers mbid'),
  E('lookup', 'Deezer', 'bpm covers label metadata'),
  E('lookup', 'Apple Music', 'itunes covers metadata'),
  E('lookup', 'Lyrics', 'lrclib netease synced lyrics words'),
  E('lookup', 'Radio stations', 'radio browser stations lookup find station logo'),
  E('lookup', 'Measure BPM and key', 'tempo beats per minute key camelot analyse'),
  E('lookup', 'Listen to the song by default', 'recognize recognise identify shazam acoustid fingerprint'),
  E('lookup', 'Keep the source link in the file', 'website tag url link where it came from source'),
  E('lookup', 'Fill confident matches', 'auto fill score percent threshold match confidence'),

  E('player', 'Count plays on the server (scrobble)', 'scrobble listens history play count last.fm'),
  E('player', 'Counts as played after', 'scrobble percent threshold'),
  E('player', 'Visualizer', 'spectrum bars waveform animation'),
  E('player', 'Show lyrics and visualizer together', 'merge combine lyrics visualizer one tab'),
  E('player', 'Animated covers in the player', 'canvas video cover moving'),

  E('homelab', 'Scheduled backups, notifications, metrics', 'backup schedule ntfy discord webhook prometheus grafana metrics reverse proxy nginx caddy traefik homelab'),
  E('features', 'Remove features you do not need', 'debloat remove disable uninstall lean modules midi radio sharing terminal webdav bloat features'),
  E('midi', 'Soundfonts', 'midi sf2 sf3 soundfont instruments fluidsynth upload sound'),
  E('playerui', 'Style of the bar', 'miniplayer mini player bar bottom glass neon flat minimal compact cover colour theme look'),
  E('playerui', 'Buttons on the bar', 'customize buttons controls order mini player layout rearrange'),
  E('playerui', 'Buttons in the sidebar', 'expanded player sidebar rows controls customize buttons'),
  E('playerui', 'Pictures', 'cat vibing gif sprite animation upload dancing picture'),
  E('playerui', 'Position bar', 'seek progress bar line top under'),
  E('sharing', 'New shares start as', 'public private visibility default'),
  E('sharing', 'Downloads allowed', 'share download allow'),
  E('sharing', 'Expire after (days, 0 = never)', 'expiry expire links time limit'),
  E('sharing', 'Name on share pages and previews', 'site name branding title'),

  E('privacy', 'Privacy mode', 'offline fully local no internet block online telemetry'),
  E('privacy', 'Check GitHub for updates', 'update check new version notify'),
  E('privacy', 'Pictures from the web', 'cover search images download internet'),
  E('privacy', 'Lyric lookups', 'lyrics online lrclib'),
  E('privacy', 'Last.fm', 'lastfm scrobble history import api'),
  E('privacy', 'AcoustID application key', 'recognition fingerprint chromaprint api key'),
  E('privacy', 'Shazam (unofficial)', 'shazamio recognize identify song'),
  E('privacy', 'AudD API key (optional)', 'audd recognition api'),

  E('account', 'Current password', 'change password security'),
  E('account', 'New password', 'change password'),
  E('account', 'Two-step login', '2fa two factor totp otp authenticator mfa security code'),
  E('account', 'Where you’re logged in', 'sessions devices sign out logout'),
  E('account', 'WebDAV & app passwords', 'webdav app password dav tokens apps'),
  E('account', 'Keys for other apps', 'api key token access feishin symfonium subsonic'),
  E('account', 'Require logging in', 'login required public access authentication'),
  E('account', 'People who aren’t logged in', 'guest anonymous listen only visitors'),
  E('account', 'Log in with Navidrome / Jellyfin / OpenSubsonic', 'service login sso server account'),
  E('account', 'Stay logged in for (days)', 'session length remember me expire'),
  E('account', 'Log in with Discord', 'discord oauth login client id secret'),
  E('account', 'People', 'users accounts admins add person roles permissions'),
  E('account', 'Can download songs and exports', 'download permission allow'),
  E('account', 'People asking for downloads', 'download requests approve'),
  E('account', 'Your profile picture', 'avatar photo image'),

  E('instances', 'Link another one to this', 'federation link instance connect another server pair'),
  E('instances', 'Join another one', 'connect host code pair'),
  E('sync', 'Keep in sync', 'sync copy mirror folders two way devices'),
  E('plugin', 'Install it', 'navidrome plugin scrobble now playing install'),
  E('plugin', 'Secret', 'plugin secret key token'),

  E('storage', 'What it keeps', 'disk space usage size cache trash restore points how much space'),
  E('storage', 'Tidy up by itself', 'cleanup clean up delete old logs retention auto delete housekeeping free space'),
  E('storage', 'Libraries', 'music size originals folder disk free songs'),
  E('storage', 'Keep the original after converting a song', 'originals save space converted lossless'),
  E('storage', 'Space used by imports', 'originals convert flac size'),
  E('backup', 'Save a backup', 'export backup download database settings'),
  E('backup', 'Restore a backup', 'import restore upload recover'),
  E('backup', 'Passphrase', 'encrypt password backup secret'),
  E('terminal', 'Terminal', 'console command line mmm cli shell run commands ssh doctor restart update scan'),
  E('terminal', 'Quick commands', 'status doctor tools duplicates scan jobs logs restart update'),
  E('logs', 'Latest lines', 'log errors debug output'),
  E('logs', 'What changed (audit log)', 'audit history who changed'),
  E('system', 'Version', 'update upgrade new version release'),
  E('system', 'Start with the computer', 'autostart boot service systemd startup'),
  E('system', 'Start and stop', 'restart stop shutdown reboot server'),
  E('system', 'This machine', 'disk space memory cpu system info'),
];

// British and American spellings find each other (colour/color, visualiser/visualizer).
const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, '').replace(/colour/g, 'color').replace(/(\w)is(e|ed|er|ing|ation)\b/g, '$1iz$2');
const subsequence = (needle, hay) => {
  let i = 0;
  for (const c of hay) if (c === needle[i] && ++i === needle.length) return true;
  return false;
};

/** Entries that fit what was typed: every word has to be found; the label counts most. */
/** Settings pages that belong to a feature: hidden from the search when it is removed. */
const PAGE_FEATURE = { midi: 'midi', terminal: 'terminal', instances: 'federation', sync: 'federation', sharing: 'shares' };
export function searchSettings(q, { admin = true, has = () => true } = {}) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const pool = [...INDEX, ...Object.entries(PAGES).map(([page, label]) => ({ page, label, aliases: '', isPage: true }))].filter((e) => (!PAGE_FEATURE[e.page] || has(PAGE_FEATURE[e.page])) && (admin || PERSONAL.has(e.page)));
  const out = [];
  for (const e of pool) {
    const label = norm(e.label);
    const page = norm(PAGES[e.page]);
    const alias = norm(e.aliases);
    let score = 0;
    for (const w of words) {
      const here = label.startsWith(w) ? 100 : label.split(/\W+/).some((t) => t.startsWith(w)) ? 80 : label.includes(w) ? 60 : alias.split(/\s+/).some((t) => t.startsWith(w)) ? 50 : alias.includes(w) ? 35 : page.includes(w) ? 20 : w.length > 3 && subsequence(w, label) ? 10 : 0;
      if (!here) { score = 0; break; }
      score += here;
    }
    if (score) out.push({ ...e, score: score - (e.isPage ? 5 : 0) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 8);
}
