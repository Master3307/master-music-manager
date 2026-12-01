// Who may see and change a local playlist. 'private': its owner (and an admin, who can look at every user's playlists on purpose).
// 'public': everybody who may use the library, visitors included; other accounts can save it to their own library.
export const isAdmin = (user) => user?.role === 'admin';
export const isOwner = (user, pl) => Boolean(user?.id) && pl.owner_id === user.id;
export const canSee = (user, pl) => pl.visibility !== 'private' || isOwner(user, pl) || isAdmin(user);
export const canEdit = (user, pl) => isOwner(user, pl) || isAdmin(user);
export const visibilityOf = (v) => (v === 'public' ? 'public' : 'private');
