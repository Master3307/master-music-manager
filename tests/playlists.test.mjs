import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MMM_DATA_DIR = `${process.env.TMPDIR || '/tmp'}/mmm-test-pl-${process.pid}`;
const { neededPerm } = await import('../server/src/auth.js');
import { canSee, canEdit, isOwner, visibilityOf, canUseServerPlaylist } from '../server/src/lib/playlistAccess.js';

const ann = { id: 'ann', role: 'user' }, bob = { id: 'bob', role: 'user' }, root = { id: 'root', role: 'admin' }, visitor = { id: null, role: 'guest' };
const priv = { owner_id: 'ann', visibility: 'private' }, pub = { owner_id: 'ann', visibility: 'public' };

test('a private playlist is seen by its owner and an admin, nobody else', () => {
  assert.ok(canSee(ann, priv) && canSee(root, priv));
  assert.ok(!canSee(bob, priv) && !canSee(visitor, priv));
});
test('a public playlist is seen by everybody, visitors too, but changed only by its owner or an admin', () => {
  assert.ok([ann, bob, root, visitor].every((u) => canSee(u, pub)));
  assert.ok(canEdit(ann, pub) && canEdit(root, pub));
  assert.ok(!canEdit(bob, pub) && !canEdit(visitor, pub));
});
test('a visitor with no id never counts as the owner of a playlist that has no owner', () => {
  assert.equal(isOwner(visitor, { owner_id: null }), false);
});
test('anything but "public" is private', () => {
  assert.deepEqual(['public', 'private', undefined, 'x'].map(visibilityOf), ['public', 'private', 'private', 'private']);
});

test('adding your own radio station needs an account; logos, imports and the music server stay admin-only', () => {
  const need = (method, path) => neededPerm({ method, path });
  assert.equal(need('POST', '/api/p/x/radios'), 'personal');
  assert.equal(need('DELETE', '/api/p/x/radios/lr-abc'), 'personal');
  for (const path of ['/api/p/x/radios/logo', '/api/p/x/radios/import', '/api/p/x/radios/copy', '/api/p/x/radios/capture']) assert.equal(need('POST', path), 'manage', path);
});

test('on one shared music-server login, an account only uses its public playlists; admins and people with their own login use all', () => {
  const shared = { owner_id: null }, own = { owner_id: 'ann' };
  const mine = { public: false }, open = { public: true };
  assert.equal(canUseServerPlaylist(shared, ann, mine), false, 'private ones are not shown or opened');
  assert.equal(canUseServerPlaylist(shared, ann, open), true);
  assert.equal(canUseServerPlaylist(shared, visitor, mine), false);
  assert.equal(canUseServerPlaylist(shared, root, mine), true);
  assert.equal(canUseServerPlaylist(own, ann, mine), true, 'a login of your own: everything it shows is yours');
});
