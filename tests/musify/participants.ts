import { initializeApp, deleteApp, FirebaseApp } from 'firebase/app';
import { getDatabase, connectDatabaseEmulator } from 'firebase/database';
import { SparkRooms } from '../../src/app/access/spark-rooms';
export const options = {
  projectId: 'demo-musify',
  databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
};
export async function connectParticipants(apps: FirebaseApp[], room: string) {
  const owner = initializeApp(options, 'owner-' + room);
  const connect = (app: FirebaseApp, uid: string, manager = false) => {
    const db = getDatabase(app);
    connectDatabaseEmulator(db, '127.0.0.1', 9101, {
      mockUserToken: {
        sub: uid,
        email: uid + '@example.org',
        email_verified: true,
        firebase: {
          sign_in_provider: manager ? 'google.com' : 'anonymous',
          identities: {},
        },
      },
    });
    return db;
  };
  const user = {
    uid: 'demoOwner1234567890',
    email: 'demoOwner1234567890@example.org',
  };
  try {
    const api = new SparkRooms(connect(owner, user.uid, true));
    await api.manage(user as any, 'create', room);
    const info = (await api.list(user as any)).rooms.find(
      (r) => r.room === room,
    )!;
    return await Promise.all(
      apps.map(async (app, i) => {
        const uid = 'tester' + i;
        const db = connect(app, uid);
        await new SparkRooms(db).join(room, uid, info.code, uid);
        return db;
      }),
    );
  } finally {
    await deleteApp(owner);
  }
}
