'use strict';
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const {
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
} = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
const { transition } = require('./control');
initializeApp();
const random = () => randomBytes(16).toString('hex');
const fail = (code, msg) => {
  throw new HttpsError(code, msg);
};
const deny = () =>
  fail('permission-denied', 'Access denied. Check the room and PIN.');
const idOK = (s) =>
  typeof s === 'string' &&
  /^[A-Za-z0-9_-]{1,80}$/.test(s) &&
  !['constructor', 'prototype', '__proto__'].includes(s);
const pinOK = (p) => typeof p === 'string' && /^[0-9]{6,10}$/.test(p);
async function hash(pin, salt) {
  return derive(pin, salt, 32, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}
async function limit(db, key, cap) {
  const bucket = Math.floor(Date.now() / 300000);
  const name = createHash('sha256').update(key).digest('hex');
  const result = await db
    .ref('musifyAccess/throttle/' + name)
    .transaction((old) => {
      const count = old?.bucket === bucket ? old.count : 0;
      if (count >= cap) return;
      return { bucket, count: count + 1 };
    });
  if (!result.committed)
    fail('resource-exhausted', 'Too many attempts. Please wait five minutes.');
  return async () =>
    db.ref('musifyAccess/throttle/' + name).transaction((old) => {
      if (!old) return null;
      if (old.bucket !== bucket) return;
      return old.count > 1 ? { bucket, count: old.count - 1 } : null;
    });
}
async function access(req) {
  if (!req.auth) fail('unauthenticated', 'Sign in again.');
  const { uid, token } = req.auth;
  const admin =
    token.firebase?.sign_in_provider === 'google.com' &&
    token.email_verified === true;
  const platform = admin && uid === process.env.MUSIFY_ADMIN_UID;
  const { action, room, pin, profile, target } = req.data || {};
  const db = getDatabase();
  const registry = db.ref('musifyAccess/registry');
  if (action === 'list') {
    if (!admin) deny();
    const snap = await (
      platform ? registry : registry.orderByChild('owner').equalTo(uid)
    ).once('value');
    const rooms = [];
    snap.forEach((child) => {
      const { owner, ownerEmail, paused } = child.val();
      rooms.push({
        room: child.key,
        owner,
        ownerEmail: ownerEmail || '',
        paused: !!paused,
      });
    });
    return { platform, rooms };
  }
  if (!idOK(room))
    fail(
      'invalid-argument',
      'Use 1–80 letters, numbers, hyphens or underscores for the room.',
    );
  const meta = registry.child(room);
  const grant = db.ref('musifyAccess/grants/' + uid + '/' + room);
  const records = db.ref('musifyV2/rooms/' + room);
  const catalogue = db.ref('musifyV2/catalogues/' + room);
  if (
    ['create', 'adopt', 'rotate', 'pause', 'resume', 'transfer'].includes(
      action,
    )
  ) {
    if (!admin || (['adopt', 'transfer'].includes(action) && !platform)) deny();
    if (
      action === 'transfer' &&
      (!idOK(target) ||
        !(
          await require('firebase-admin/auth')
            .getAuth()
            .getUser(target)
            .catch(() => null)
        )?.providerData.some((p) => p.providerId === 'google.com'))
    )
      fail(
        'invalid-argument',
        'Enter the Google administrator’s Firebase UID.',
      );
    const create = action === 'create' || action === 'adopt';
    const change = create || action === 'rotate';
    if (change && !pinOK(pin))
      fail('invalid-argument', 'Use a PIN of 6 to 10 digits.');
    if (create) {
      await limit(db, 'create:' + uid, 12);
      const exists = (
        await Promise.all(
          [records, catalogue].map((r) => r.limitToFirst(1).get()),
        )
      ).some((s) => s.exists());
      if (exists !== (action === 'adopt'))
        fail(
          'failed-precondition',
          exists
            ? 'This room is reserved. Contact the Musify administrator.'
            : 'No saved data here. Use Create room.',
        );
    }
    const salt = random(),
      epoch = random();
    const verifier = change ? (await hash(pin, salt)).toString('hex') : '';
    const old = (await meta.get()).val();
    if (!create && (!old || (!platform && old.owner !== uid))) deny();
    if (
      action === 'rotate' &&
      timingSafeEqual(
        await hash(pin, old.salt),
        Buffer.from(old.verifier, 'hex'),
      )
    )
      fail('invalid-argument', 'Choose a different PIN.');
    const result = await meta.transaction((row) => {
      if (create)
        return row
          ? undefined
          : {
              owner: uid,
              ownerEmail: token.email || '',
              salt,
              verifier,
              epoch,
              paused: false,
            };
      if (!row) return null; // Check the server if the transaction cache is empty.
      if (row.epoch !== old.epoch || (!platform && row.owner !== uid)) return;
      if (action === 'transfer')
        return { ...row, owner: target, ownerEmail: '', epoch };
      if (action === 'rotate') return { ...row, salt, verifier, epoch };
      return { ...row, paused: action === 'pause', epoch };
    });
    if (!result.committed || !result.snapshot.exists())
      fail(
        'already-exists',
        'Room unavailable or changed. Refresh and try again.',
      );
    if (old?.epoch)
      await db.ref('musifyAccess/control/' + room + '/' + old.epoch).remove();
    return { ok: true };
  }
  if (token.firebase?.sign_in_provider !== 'anonymous') deny();
  if (action === 'forget') {
    await grant.remove();
    return { ok: true };
  }
  if (action === 'join') {
    if (!pinOK(pin)) deny();
    const refund = [];
    refund.push(await limit(db, 'device:' + uid, 10));
    refund.push(
      await limit(
        db,
        'network:' + room + ':' + (req.rawRequest.ip || 'unknown'),
        40,
      ),
    );
    refund.push(await limit(db, 'room:' + room, 100));
    const m = (await meta.get()).val();
    const derived = await hash(pin, m?.salt || random());
    if (
      !m ||
      m.paused ||
      !timingSafeEqual(derived, Buffer.from(m.verifier, 'hex'))
    )
      deny();
    // Count failed guesses, not successful participants on one church Wi-Fi.
    await Promise.all([
      grant.set(m.epoch),
      ...refund.map((release) => release()),
    ]);
    return { ok: true };
  }
  const [m, g] = await Promise.all([meta.get(), grant.get()]);
  const row = m.val();
  if (!row || row.paused || row.epoch !== g.val()) deny();
  let person;
  if (action === 'lead') {
    if (!idOK(profile)) deny();
    person = (await catalogue.child('leaders/' + profile).get()).val();
    if (
      !person ||
      person.id !== profile ||
      typeof person.name !== 'string' ||
      !person.name.trim() ||
      person.name.length > 80
    )
      deny();
  }
  if (
    !['lead', 'allow', 'deny', 'rescind', 'leave', 'heartbeat'].includes(action)
  )
    deny();
  const now = Date.now();
  const control = db.ref('musifyAccess/control/' + room + '/' + row.epoch);
  const result = await control.transaction((state) => {
    if (!state && action !== 'lead') return null;
    return transition(state, uid, action, person, target, now);
  });
  if (!result.committed || (!result.snapshot.exists() && action !== 'leave'))
    fail(
      'failed-precondition',
      'Leadership has changed. Choose a leader again.',
    );
  return { ok: true };
}
exports.roomAccess = onCall(
  { region: 'europe-west1', memory: '512MiB', concurrency: 4, maxInstances: 6 },
  access,
);
