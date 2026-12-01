// The "managed by" mark (off by default): ONE custom tag on a song that says, in a line a person can read,
// that Master Music Manager looks after it, where to find it, how the song came in and when it was last edited:
//
//   MANAGED_BY = Master Music Manager 1.1.0 · https://github.com/Master3307/master-music-manager · imported from YouTube on 2026-12-01 · edited 2026-12-05
//
// One tag, no hidden data, nothing in the audio, and removing it (by name) leaves the file as it was.
// MP3 stores it as a TXXX frame, FLAC/Ogg/Opus as a comment, M4A as a freeform atom.
import * as settings from './settings.js';
import { VERSION, REPO_URL } from './config.js';

export const TAG = 'MANAGED_BY';
const NAME = 'Master Music Manager';
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

const VIA = {
  upload: 'an upload', archive: 'an archive', url: 'a link', page: 'a web page', folder: 'a folder', web: 'a link', search: 'a search',
  ytmusic: 'YouTube Music', youtube: 'YouTube', soundcloud: 'SoundCloud', bandcamp: 'Bandcamp', deezer: 'Deezer', apple: 'Apple Music', spotify: 'Spotify', pair: 'YouTube and Spotify',
  mixcloud: 'Mixcloud', audiomack: 'Audiomack', vimeo: 'Vimeo', tiktok: 'TikTok', twitch: 'Twitch', nicovideo: 'Niconico', bilibili: 'Bilibili',
};
export const via = (source) => VIA[source] || 'a link';

export const enabled = () => settings.get('library').managedTag === true;
export const isOurs = (v) => typeof v === 'string' && v.startsWith(NAME);

/** The parts of an existing value: where the song came from, and when it was edited. */
export function parse(v) {
  const parts = String(v || '').split(' · ');
  return {
    origin: parts.find((p) => /^(imported from|in the library since)/.test(p)) || null,
    edited: parts.find((p) => /^edited /.test(p)) || null,
  };
}

function build({ origin, edited }) {
  return [`${NAME} ${VERSION}`, REPO_URL, origin, edited].filter(Boolean).join(' · ');
}

/** A song that has just been imported. */
export const forImport = (source) => build({ origin: `imported from ${via(source)} on ${day()}` });
/** A song that was in the library already (when everything is tagged afterwards). */
export const forExisting = (addedMs) => build({ origin: `in the library since ${day(addedMs)}` });
/** The same song after an edit: where it came from stays, the edit date is today. */
export const afterEdit = (prev, addedMs) => build({ origin: (isOurs(prev) && parse(prev).origin) || `in the library since ${day(addedMs)}`, edited: `edited ${day()}` });

/** About how many bytes the tag adds to one file of this type (the frame or comment around the value). */
export function bytesFor(ext, value = forImport('youtube')) {
  const v = Buffer.byteLength(value);
  switch (String(ext).toLowerCase()) {
    case 'mp3': return 12 + TAG.length + v; // TXXX: header, encoding byte, name, value
    case 'm4a': case 'mp4': case 'aac': case 'alac': return 64 + TAG.length + v; // freeform atom with its wrappers
    case 'flac': case 'ogg': case 'oga': case 'opus': return 5 + TAG.length + v; // length, NAME=value
    default: return 40 + TAG.length + v;
  }
}

/** Songs that don't carry the tag yet, and about what tagging them would add. */
export function estimate(tracks) {
  const todo = tracks.filter((t) => !isOurs(t.custom?.[TAG]));
  return { songs: tracks.length, tagged: tracks.length - todo.length, untagged: todo.length, bytes: todo.reduce((a, t) => a + bytesFor(t.ext), 0), biggest: todo.reduce((a, t) => Math.max(a, t.size || 0), 0) };
}
