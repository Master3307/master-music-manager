// Stand-in: the station logo finder was removed from this install (Settings → Features puts it back).
export async function findCover() {
  throw Object.assign(new Error('The logo finder is not installed here'), { status: 404 });
}
export const pictureLinks = () => ({ manifests: [], touch: [], icons: [], og: [] });
export const readLogo = async () => null;
