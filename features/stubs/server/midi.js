// Stand-in: MIDI support was removed from this install (Settings → Features puts it back). MIDI files are simply not recognised.
const gone = () => {
  throw Object.assign(new Error('MIDI support is not installed here'), { status: 404 });
};
export const MIDI_EXT = new Set();
export const isMidi = () => false;
export const playable = async (file) => file;
export const analyse = gone;
export const read = gone;
export const writeTags = gone;
export const contentHash = gone;
export const notesOf = gone;
export const edit = gone;
export const writeAtomic = gone;
export const soundfonts = () => [];
export const soundfontList = () => [];
export const soundfont = () => null;
export const isSoundfont = () => false;
export const customPath = gone;
export const removeSoundfont = gone;
export const DOWNLOADABLE = [];
export const downloadable = () => [];
export const downloadSoundfont = gone;
export const render = gone;
export const pruneCache = () => {};
