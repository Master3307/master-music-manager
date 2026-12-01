// Making the names of downloaded songs read like the song: no video id, no "[Monstercat Release]", no "Artist - " left
// at the start of the title, and the artist the artist rather than the playlist group or the channel.

// Brackets that only say what kind of upload it is.
const JUNK = /\s*[[(]\s*(?:official[^)\]]*|lyrics?[^)\]]*|(?:music|lyric|audio|visuali[sz]er|hd|hq|4k|mv|m\/v|explicit|clean|premiere|free (?:download|dl)|out now)(?:\s+(?:video|audio))?|[\w&'.+ -]{0,40}?\b(?:release|records|recordings))\s*[)\]]/gi;
// yt-dlp puts the video id on the end of file names, sometimes with its format number after it ("[Ekc5ngKgJ2s].f251").
const VIDEO_ID = /\s*\[[\w-]{11}\](?:\.f\d{2,4})?\s*$/;
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** A title without the id and the "upload kind" brackets. */
export function cleanTitle(s) {
  let t = String(s || '');
  for (let i = 0; i < 3; i++) t = t.replace(VIDEO_ID, '').replace(JUNK, '');
  return t.replace(/\s+/g, ' ').trim();
}

// Where a title often is "Artist - Song" and the "artist" field is only the channel or a playlist name.
const FROM_VIDEOS = new Set(['ytmusic', 'youtube', 'soundcloud', 'mixcloud', 'audiomack', 'vimeo', 'tiktok', 'twitch', 'nicovideo', 'bilibili', 'web', 'search', 'apple']);

/**
 * The tags that should change: { title?, artist? }.
 * "Noisestorm - Barracuda" by Noisestorm becomes "Barracuda"; a video title "Pegboard Nerds - Try This" filed under the
 * artist "Drumstep" (the playlist's group) becomes "Try This" by Pegboard Nerds, but only for songs that came from
 * video sites and only when the artist isn't named in the title already ("Bangarang - Skrillex Remix" stays).
 */
export function tidyTags(t, source) {
  let title = cleanTitle(t.title);
  let artist = String(t.artist || '').replace(/\s*-\s*Topic$/i, '').replace(/\s*-?\s*\[[^\]]*\]\s*$/, '').trim();
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) {
    const [, x, y] = m;
    if (!artist || norm(x) === norm(artist) || (FROM_VIDEOS.has(source) && !norm(title).includes(norm(artist)))) {
      title = y.trim();
      artist = x.trim();
    }
  }
  const out = {};
  if (title && title !== (t.title || '')) out.title = title;
  if (artist && artist !== (t.artist || '')) out.artist = artist;
  return out;
}
