import { initializeApp } from 'firebase/app';
import {
  connectDatabaseEmulator,
  getDatabase,
  ref,
  set,
  update,
  remove,
  get,
  serverTimestamp,
  goOffline,
} from 'firebase/database';
import assert from 'node:assert/strict';
import { SparkRooms, DevicePairing } from '../../src/app/access/spark-rooms.ts';
import { SparkLeadership } from '../../src/app/access/spark-leadership.ts';
const ownerId = 'demoOwner1234567890';
const room = 'moha-kikuyu';
function create(uid, google = false) {
  const app = initializeApp(
    {
      projectId: 'demo-musify',
      databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
    },
    uid || 'viewer',
  );
  const db = getDatabase(app);
  connectDatabaseEmulator(
    db,
    '127.0.0.1',
    9101,
    uid
      ? {
          mockUserToken: {
            sub: uid,
            email: uid + '@example.org',
            email_verified: true,
            firebase: {
              sign_in_provider: google ? 'google.com' : 'anonymous',
              identities: {},
            },
          },
        }
      : {},
  );
  const api = new SparkRooms(db);
  return {
    api,
    uid,
    user: { uid, email: uid + '@example.org' },
    pair: new DevicePairing(api),
    db,
  };
}
const owner = create(ownerId, true),
  admin = create('anotherManager', true),
  a = create('james'),
  b = create('mary'),
  v = create(''),
  c = create('other');
const denied = (f) => assert.rejects(f, /permission.denied|Permission denied/i);
const data = 'musifyV2/rooms/' + room;
const getData = (d, path = data) => get(ref(d.db, path)).then((s) => s.val());
const live = data + '/live/publicDisplay';
const gen = (d, r) => d.api.manage(d.user, 'create', r);
async function run() {
  assert((await owner.api.list(owner.user)).platform);
  assert(!(await admin.api.list(admin.user)).platform);
  await assert.rejects(gen(admin, room));
  await gen(owner, room);
  for (let i = 0; i < 5; i++) await gen(admin, 'service' + i);
  await assert.rejects(gen(admin, 'sixth'), /five rooms/);
  assert.equal((await admin.api.list(admin.user)).rooms.length, 5);
  await denied(set(admin.api.at('registry/' + room + '/paused'), true));
  await denied(set(a.api.at('slots/james/s1'), 'rogue'));
  console.log('PASS: platform, reserved name, five rooms, isolated owners');
  const info = async () =>
    (await owner.api.list(owner.user)).rooms.find((x) => x.room === room);
  const rec = await info();
  await denied(getData(v));
  await denied(getData(a));
  await assert.rejects(a.api.join(room, a.uid, 'ABCD2345EFGH', 'A'));
  await a.api.join(room, a.uid, rec.code, 'A');
  await denied(get(a.api.at('registry/' + room + '/code')));
  await set(ref(a.db, live), {
    mode: 'lyrics',
    layout: 'full',
    background: 'dark',
    text: 'Welcome',
  });
  assert.equal((await getData(v, live)).text, 'Welcome');
  await denied(set(ref(v.db, live), null));
  await denied(getData(v, data + '/live'));
  await denied(getData(a, 'musifyV2/rooms/service0'));
  console.log(
    'PASS: code validation, public display read only, room isolation',
  );
  const t = await b.pair.request(room, b.uid, 'B');
  const check = await a.pair.lookup(room, t.code, Date.now());
  await denied(c.pair.approve(room, t.code, check, c.uid));
  await a.pair.approve(room, t.code, check, a.uid);
  assert((await getData(b)).live);
  await remove(owner.api.grant(room, b.uid));
  await denied(a.pair.approve(room, t.code, check, a.uid));
  await denied(getData(b));
  console.log(
    'PASS: membership required, pairing consumed, revoked access denied',
  );
  await b.api.join(room, b.uid, rec.code, 'B');
  const p = { id: 'one', name: 'James' },
    q = { id: 'two', name: 'Mary' };
  await set(ref(a.db, 'musifyV2/catalogues/' + room + '/leaders'), {
    one: p,
    two: q,
  });
  const A = new SparkLeadership(a.api, room, rec.epoch, a.uid),
    B = new SparkLeadership(b.api, room, rec.epoch, b.uid);
  console.log('checking A lead');
  await A.act('lead', false, false, '', p);
  await denied(B.act('lead', false, false, '', q));
  console.log('checking B lead');
  await B.act('lead', false, true, '', q);
  await denied(B.act('allow', false, true, b.uid));
  console.log('checking A allow');
  await A.act('allow', true, true, b.uid);
  console.log('checking B heartbeat');
  await B.act('heartbeat', false, true, '');
  console.log('checking A rescind');
  await A.act('rescind', true, true, b.uid);
  await denied(B.act('heartbeat', false, true, ''));
  console.log('PASS: leader claim, request, approval, heartbeat and removal');
  const action = async (name) =>
    owner.api.manage(owner.user, name, room, '', await info());
  await action('rotate');
  await assert.rejects(c.api.join(room, c.uid, rec.code, 'C'));
  assert((await getData(a)).live);
  await action('pause');
  await denied(getData(b));
  await action('resume');
  assert((await getData(b)).live);
  await action('reset');
  await denied(getData(a));
  await denied(getData(b));
  await a.api.join(room, a.uid, (await info()).code, 'A');
  assert((await getData(a)).live);
  console.log('PASS: rotate, pause, resume, reset, preserved room data');
}
const warn = console.warn;
console.warn = (...a) => {
  if (!/permission.denied/i.test(a.join(' '))) warn(...a);
};
setTimeout(() => {
  console.error('timeout');
  process.exit(2);
}, 30000);
run().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
