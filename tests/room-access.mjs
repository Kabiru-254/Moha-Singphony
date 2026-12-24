import assert from 'node:assert/strict';
import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInAnonymously,
  signInWithCredential,
  GoogleAuthProvider,
} from 'firebase/auth';
import {
  getFunctions,
  connectFunctionsEmulator,
  httpsCallable,
} from 'firebase/functions';
import {
  getDatabase,
  connectDatabaseEmulator,
  get,
  set,
  ref,
  update,
  onValue,
} from 'firebase/database';
const projectId = 'demo-musify',
  room = 'room-' + Date.now(),
  secret = '234516';
async function client(name, google = false) {
  const app = initializeApp(
    {
      apiKey: 'demo-key',
      projectId,
      databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
    },
    name,
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getDatabase(app);
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
  const fn = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(fn, '127.0.0.1', 5001);
  if (google)
    await signInWithCredential(
      auth,
      GoogleAuthProvider.credential(
        JSON.stringify({
          sub: name,
          email: name + '@example.com',
          email_verified: true,
        }),
      ),
    );
  else if (name !== 'viewer') await signInAnonymously(auth);
  const call = httpsCallable(fn, 'roomAccess', { timeout: 10000 });
  const path = 'musifyV2/rooms/' + room;
  return {
    uid: auth.currentUser?.uid,
    call: async (action, data = {}) =>
      (await call({ room, action, ...data })).data,
    get: (p) => get(ref(db, p)),
    put: (p, v) => set(ref(db, p), v),
    watch: (p, cb) =>
      onValue(
        ref(db, p),
        (s) => cb(s.val()),
        () => cb(null),
      ),
    room: path,
    db,
  };
}
async function test() {
  const owner = await client('manager', true),
    other = await client('another', true);
  const a = await client('a'),
    b = await client('b'),
    c = await client('c'),
    v = await client('viewer');
  const denied = async (f) =>
    assert.rejects(f, (e) =>
      /denied|permission/i.test(e.code + ' ' + e.message),
    );
  await denied(() => a.call('create', { pin: secret }));
  await owner.call('create', { pin: secret });
  assert((await owner.call('list')).rooms.some((r) => r.room === room));
  assert(!(await other.call('list')).rooms.some((r) => r.room === room));
  await denied(() => other.call('rotate', { pin: '234567' }));
  await denied(() => a.call('join', { pin: '000000' }));
  await denied(() => v.get(a.room));
  await denied(() => a.get(a.room));
  await a.call('join', { pin: secret });
  await b.call('join', { pin: secret });
  await denied(() => a.get('musifyAccess/registry/' + room));
  await denied(() =>
    a.put('musifyAccess/grants/' + c.uid + '/' + room, 'fake'),
  );
  const frame = {
    layout: 'full',
    background: 'dark',
    mode: 'lyrics',
    text: 'Welcome',
  };
  await a.put(a.room, {
    live: { publicDisplay: frame },
    setlists: { saved: { title: 'Sunday' } },
  });
  await denied(() => v.get(a.room + '/live'));
  assert.deepEqual((await v.get(a.room + '/live/publicDisplay')).val(), frame);
  await denied(() => v.put(a.room + '/live/publicDisplay', null));
  await denied(() => a.get(a.room + '-other'));
  const catalogue = 'musifyV2/catalogues/' + room;
  await a.put(catalogue + '/leaders', {
    one: { id: 'one', name: 'James' },
    two: { id: 'two', name: 'Mary' },
  });
  await denied(() => c.get(catalogue));
  await a.call('lead', { profile: 'one' });
  await b.call('lead', { profile: 'two' });
  const epoch = 'musifyAccess/registry/' + room + '/epoch',
    saved = (await a.get(epoch)).val();
  const state = async () =>
    (await a.get('musifyAccess/control/' + room + '/' + saved)).val();
  assert.equal((await state()).pending[b.uid].name, 'Mary');
  await assert.rejects(
    () => b.call('allow', { target: b.uid }),
    (e) => e.code === 'functions/failed-precondition',
  );
  await a.call('allow', { target: b.uid });
  assert.equal(Object.keys((await state()).active).length, 2);
  await b.call('heartbeat');
  await a.call('rescind', { target: b.uid });
  assert(!(await state()).active[b.uid]);
  await assert.rejects(
    () => b.call('heartbeat'),
    (e) => e.code === 'functions/failed-precondition',
  );
  const changed = new Promise((resolve) =>
    a.watch(epoch, (value) => {
      if (value !== saved) resolve(true);
    }),
  );
  await owner.call('rotate', { pin: '643921' });
  assert(
    await Promise.race([
      changed,
      new Promise((r) => setTimeout(() => r(false), 3000)),
    ]),
  );
  await denied(() => a.put(a.room + '/live', null));
  await denied(() => a.call('join', { pin: secret }));
  await b.call('join', { pin: '643921' });
  assert.equal((await b.get(a.room + '/setlists/saved/title')).val(), 'Sunday');
  await owner.call('pause');
  await denied(() => b.call('join', { pin: '643921' }));
  await owner.call('resume');
  await b.call('join', { pin: '643921' });
  await b.call('forget');
  await denied(() => b.put(a.room + '/live', null));
  for (let i = 0; i < 10; i++)
    await denied(() => c.call('join', { pin: '000000' }));
  await assert.rejects(
    () => c.call('join', { pin: '000000' }),
    (e) => e.code === 'functions/resource-exhausted',
  );
  console.log('PASS: rate limit');
  console.log(
    'PASS: Auth, room ownership, PIN, two devices, public display, sharing, rescind, rotation, saved data, pause and forget.',
  );
}
test().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
