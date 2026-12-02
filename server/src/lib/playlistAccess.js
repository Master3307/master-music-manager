// Who may see and change a local playlist. 'private': its owner (and an admin, who can look at every user's playlists on purpose).
// 'public': everybody who may use the library, visitors included; other accounts can save it to their own library.
export const isAdmin = (user) => user?.role === 'admin';
export const isOwner = (user, pl) => Boolean(user?.id) && pl.owner_id === user.id;
export const canSee = (user, pl) => pl.visibility !== 'private' || isOwner(user, pl) || isAdmin(user);
export const canEdit = (user, pl) => isOwner(user, pl) || isAdmin(user);
export const visibilityOf = (v) => (v === 'public' ? 'public' : 'private');
/**
 * A playlist on the music server (Navidrome …). When every account here uses one shared login, the server cannot tell people apart, so an
 * account that is not an admin may only use the public ones. With a login of your own, everything the server shows you is yours to use.
 */
export const canUseServerPlaylist = (profile, user, pl) => isAdmin(user) || Boolean(profile.owner_id) || Boolean(pl?.public);
