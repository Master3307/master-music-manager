import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-${process.pid}`;
const { cleanTitle, tidyTags } = await import('../server/src/lib/names.js');
const { guessFromName } = await import('../server/src/inbox.js');

test('upload-kind brackets and video ids are taken out of a title, mixes and remixes stay', () => {
  assert.equal(cleanTitle('Barracuda [Monstercat Release]'), 'Barracuda');
  assert.equal(cleanTitle('Try This [Monstercat Release] [ggql-HH8yXc]'), 'Try This');
  assert.equal(cleanTitle('Song (Official Music Video) [HD]'), 'Song');
  assert.equal(cleanTitle('Song [Free Download]'), 'Song');
  assert.equal(cleanTitle('Song (Skrillex Remix)'), 'Song (Skrillex Remix)');
  assert.equal(cleanTitle('Song (Extended Mix)'), 'Song (Extended Mix)');
});

test('a title that starts with the artist loses it, and a wrong artist from a video is fixed', () => {
  assert.deepEqual(tidyTags({ title: 'Noisestorm - Barracuda [Monstercat Release]', artist: 'Noisestorm' }, 'ytmusic'), { title: 'Barracuda' });
  assert.deepEqual(tidyTags({ title: 'Pegboard Nerds - Try This [Monstercat Release]', artist: 'Drumstep' }, 'ytmusic'), { title: 'Try This', artist: 'Pegboard Nerds' });
  assert.deepEqual(tidyTags({ title: 'Song', artist: 'Band - Topic' }, 'ytmusic'), { artist: 'Band' });
  assert.deepEqual(tidyTags({ title: 'Song', artist: 'Monstercat Uncaged - [Drumstep]' }, 'youtube'), { artist: 'Monstercat Uncaged' });
});

test('real tags are left alone', () => {
  assert.deepEqual(tidyTags({ title: 'Bangarang - Skrillex Remix', artist: 'Skrillex' }, 'youtube'), {});
  assert.deepEqual(tidyTags({ title: 'Feather', artist: 'Nujabes' }, 'upload'), {});
  // An upload with an unrelated artist is not rewritten from its title.
  assert.deepEqual(tidyTags({ title: 'A - B', artist: 'Someone Else' }, 'upload'), {});
});

test('file names from yt-dlp playlists give the artist and the song', () => {
  const g = guessFromName('16 - Monstercat Uncaged - [Drumstep] - Pegboard Nerds - Try This [Monstercat Release] [ggql-HH8yXc].mkv');
  assert.deepEqual([g.track, g.artist, g.title], [16, 'Pegboard Nerds', 'Try This']);
  const h = guessFromName('Porter Robinson - Shelter.mp3');
  assert.deepEqual([h.artist, h.title], ['Porter Robinson', 'Shelter']);
  assert.deepEqual([guessFromName('01 Intro.mp3').track, guessFromName('01 Intro.mp3').title], [1, 'Intro']);
});

test('video ids with their format number are taken out, real bracketed words are not', () => {
  assert.equal(cleanTitle('Seduce [Ekc5ngKgJ2s].f251'), 'Seduce');
  assert.equal(cleanTitle('Hype [74YirAP2TsQ].f251'), 'Hype');
  assert.equal(cleanTitle('Fire [Chapter 8]'), 'Fire [Chapter 8]');
});
