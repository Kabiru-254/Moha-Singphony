import '@angular/compiler';
import assert from 'node:assert/strict';
import {
  MessageService,
  Song,
  RecipientRole,
} from '../src/app/services/message.service';
import { SongService } from '../src/app/services/song.service';
import { projectionSlides } from '../src/app/projection/projection-model';
import {
  reduceProjection,
  ProjectionAction,
} from '../src/app/projection/projection-reducer';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getDatabase,
  connectDatabaseEmulator,
  ref,
  set,
  get,
  runTransaction,
  onValue,
  goOffline,
} from 'firebase/database';
let checks = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  checks++;
  console.log('PASS', name);
}
const messages = new MessageService(),
  songs = new SongService(messages);
const song: Song = {
  id: 1,
  title: 'Test hymn',
  keys: ['C'],
  tempo: 0,
  structure: ['Verse 1', 'Chorus', 'Verse 2'],
  lyrics:
    'Verse 1\nOne\nTwo\nThree\nFour\nFive\n\nChorus\nSing together\n\nVerse 2\nFinal verse',
  steps: [
    { id: 'v1', label: 'Verse 1', keyAction: 'up', instruction: 'Build' },
    {
      id: 'chorus',
      label: 'Chorus',
      keyAction: 'keep',
      instruction: 'Full band',
    },
    {
      id: 'v2',
      label: 'Verse 2',
      keyAction: 'set',
      key: 'G',
      instruction: 'Mellow',
    },
  ],
};
songs.broadcastCatalogueSong(song, 'C');
const playbackId = songs.snapshot().current.playbackId!;
const slides = projectionSlides(song);
await check('Default order repeats chorus after each complete stanza', () =>
  assert.deepEqual(
    slides.map((s) => s.label),
    ['Verse 1', 'Chorus', 'Verse 2', 'Chorus'],
  ),
);
await check('Long stanzas and long lines stay intact in a single slide', () => {
  const text = Array.from(
    { length: 12 },
    (_, i) => `Line ${i + 1}: ` + 'A long lyric phrase '.repeat(6),
  ).join('\n');
  const whole = projectionSlides({ ...song, lyrics: text });
  assert.equal(whole.length, 1);
  assert.equal(whole[0].text, text.trim());
  assert.equal(whole[0].parts, 1);
});
let cues: any[] = [];
messages.messagesLocal$.subscribe((m) => cues.push(m));
const before = songs.snapshot();
songs.requestProjection('v2');
await check(
  'Leader request changes no song, key or output; only projection receives it',
  () => {
    assert.deepEqual(songs.snapshot(), before);
    assert.deepEqual(cues[0].recipients, [RecipientRole.PROJECTION_TEAM]);
  },
);
songs.projectSlide(playbackId, slides[0].id);
await check(
  'Projection selection applies saved transposition and instruction',
  () => {
    assert.equal(messages.getCurrentSongState().currentKey, 'C#');
    assert.equal(messages.getCurrentSongState().stepInstruction, 'Build');
    assert.equal(
      messages.getCurrentSongState().projection?.text,
      'One\nTwo\nThree\nFour\nFive',
    );
  },
);
const n = cues.length;
songs.projectSlide(playbackId, slides[0].id);
await check(
  'Reselecting the same slide resends without another relative transpose',
  () => {
    assert.equal(cues.length, n + 1);
    assert.equal(messages.getCurrentSongState().currentKey, 'C#');
  },
);
songs.blankProjection(playbackId, true);
songs.blankProjection(playbackId, false);
await check(
  'Blank and restore keep musical state and do not replay actions',
  () => {
    assert.equal(cues.length, n + 1);
    assert.equal(messages.getCurrentSongState().currentKey, 'C#');
  },
);
const remote = new SongService(new MessageService());
remote.ingestLive(JSON.parse(JSON.stringify(songs.snapshot())));
remote.projectSlide(playbackId, slides[0].id);
await check('Reconnect preserves relative-step deduplication', () =>
  assert.equal(remote.snapshot().current.currentKey, 'C#'),
);
songs.projectSlide(playbackId, slides[2].id);
await check('Direct jump selects intended lyrics and absolute key', () => {
  assert.equal(messages.getCurrentSongState().currentKey, 'G');
  assert.equal(messages.getCurrentSongState().projection?.label, 'Verse 2');
});
await check('Stale song actions are rejected without side effects', () => {
  const before = songs.snapshot();
  assert.equal(songs.projectSlide('old', slides[0].id), false);
  assert.deepEqual(songs.snapshot(), before);
});
const id = songs.createFromTemplate('Sunday', 'sunday');
let lists: any;
songs.setlists$.subscribe((v) => (lists = v));
songs.addSong(id, lists[id].sections[0].id, {
  title: song.title,
  key: 'D',
  catalogueSong: song,
  structure: song.structure,
});
songs.setBroadcastSetlist(id);
const visit = songs.snapshot().current.playbackId!;
let room: any = {
  setlists: JSON.parse(JSON.stringify(lists)),
  live: JSON.parse(JSON.stringify(songs.snapshot())),
  unrelated: { keep: true },
};
const action: ProjectionAction = {
  kind: 'slide',
  playbackId: visit,
  slideId: slides[0].id,
};
room = reduceProjection(room, action)!.room;
await check(
  'Reducer saves key and projected text atomically, preserving other room data',
  () => {
    assert.equal(room.live.current.currentKey, 'D#');
    assert.equal(room.setlists[id].sections[0].songs[0].liveKey, 'D#');
    assert.equal(room.live.current.projection.id, slides[0].id);
    assert.equal(room.unrelated.keep, true);
  },
);
room = reduceProjection(room, action)!.room;
await check('Reapplying committed action retains relative key', () =>
  assert.equal(room.live.current.currentKey, 'D#'),
);
songs.ingestLive(room.live);
songs.setSetlistsFromRemote(room.setlists);
songs.stopSong();
await check(
  'Stop clears song, key and output but retains suspended setlist',
  () => {
    const current = songs.snapshot().current;
    assert.equal(current.song, null);
    assert.equal(current.currentKey, '');
    assert.equal(current.projection, null);
    assert.ok(songs.suspended);
    assert.equal(songs.ended$.value, false);
  },
);
await check('Stopped-song projection actions cannot restore the song', () =>
  assert.equal(
    reduceProjection({ ...room, live: songs.snapshot() }, action),
    null,
  ),
);
songs.resumeSetlist();
await check('Resume restores setlist position and last live key', () =>
  assert.equal(songs.snapshot().current.currentKey, 'D#'),
);
songs.setProjectionLyrics(visit, 'Verse 1\nNew text\n\nChorus\nNew chorus');
await check('Lyrics edits blank output and persist to the arrangement', () => {
  assert.equal(songs.snapshot().current.projection, null);
  assert.match(songs.snapshot().setlist.songs[0].lyrics!, /New text/);
  assert.equal(songs.snapshot().current.currentKey, 'D#');
});
await check(
  'Lyrics edits reject stale slide actions without resetting applied transpositions',
  () => {
    assert.notEqual(songs.snapshot().current.playbackId, visit);
    assert.equal(songs.projectSlide(visit, slides[0].id), false);
    songs.projectSlide(
      songs.snapshot().current.playbackId!,
      projectionSlides(songs.snapshot().current.song)[0].id,
    );
    assert.equal(songs.snapshot().current.currentKey, 'D#');
  },
);
const wholeSong = {
  ...song,
  steps: [
    {
      id: 'whole',
      label: 'Whole song',
      keyAction: 'up' as const,
      instruction: 'Gentle throughout',
    },
  ],
};
songs.broadcastCatalogueSong(wholeSong, 'C');
const wholeVisit = songs.snapshot().current.playbackId!;
songs.projectSlide(wholeVisit, slides[0].id);
songs.projectSlide(wholeVisit, slides[2].id);
await check(
  'Whole-song direction applies once and persists across sections',
  () => {
    assert.equal(songs.snapshot().current.currentKey, 'C#');
    assert.equal(songs.snapshot().current.stepInstruction, 'Gentle throughout');
  },
);
if (process.argv.includes('--emulator')) {
  const apps = [
    initializeApp(
      {
        projectId: 'demo-musify',
        databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
      },
      'projection-a',
    ),
    initializeApp(
      {
        projectId: 'demo-musify',
        databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
      },
      'projection-b',
    ),
  ];
  const dbs = apps.map((app) => {
    const db = getDatabase(app);
    connectDatabaseEmulator(db, '127.0.0.1', 9000);
    return db;
  });
  const path = `musifyV2/rooms/projection-test-${Date.now()}`;
  const unsubscribers: (() => void)[] = [];
  try {
    // Both operators begin with the same untransposed authoritative state.
    const freshMessages = new MessageService(),
      fresh = new SongService(freshMessages);
    fresh.broadcastCatalogueSong(song, 'C');
    const token = fresh.snapshot().current.playbackId!;
    await set(ref(dbs[0], path), {
      live: fresh.snapshot(),
      unrelated: { keep: true },
    });
    await Promise.all(
      dbs.map(
        (db) =>
          new Promise<void>((resolve) => {
            unsubscribers.push(
              onValue(ref(db, path), (snapshot) => {
                if (snapshot.exists()) resolve();
              }),
            );
          }),
      ),
    );
    await Promise.all(
      dbs.map((db) =>
        runTransaction(
          ref(db, path),
          (data) => {
            const next = reduceProjection(data, {
              kind: 'slide',
              playbackId: token,
              slideId: slides[0].id,
            });
            return next?.room;
          },
          { applyLocally: false },
        ),
      ),
    );
    const saved = (await get(ref(dbs[0], path))).val();
    await check('Concurrent Firebase projection clicks transpose once', () => {
      assert.equal(saved.live.current.currentKey, 'C#');
      assert.equal(saved.live.current.projection.id, slides[0].id);
      assert.equal(saved.unrelated.keep, true);
    });
    await runTransaction(ref(dbs[0], path), (data) => reduceProjection(data, {
      kind: 'options', playbackId: token, options: { layout: 'subtitles', background: 'green' },
    })?.room, { applyLocally: false });
    const deadline = Date.now() + 8000;
    while ((await get(ref(dbs[1], path))).val()?.live?.projectionOptions?.layout !== 'subtitles') {
      if (Date.now() > deadline) throw new Error('Other client did not receive output settings');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await check('Firebase shares layout and background while preserving stanza and key', async () => {
      const shared = (await get(ref(dbs[1], path))).val();
      assert.equal(shared.live.projectionOptions.background, 'green');
      assert.equal(shared.live.current.projection.part, 1);
      assert.equal(shared.live.current.currentKey, 'C#');
    });
    const subtitleSlide = projectionSlides(song, 'subtitles')[1];
    await runTransaction(ref(dbs[1], path), (data) => reduceProjection(data, {
      kind: 'slide', playbackId: token, slideId: subtitleSlide.id,
    })?.room, { applyLocally: false });
    await check('Firebase subtitle navigation preserves key and commits the selected page', async () => {
      const shared = (await get(ref(dbs[1], path))).val();
      assert.equal(shared.live.current.projection.id, subtitleSlide.id);
      assert.equal(shared.live.current.currentKey, 'C#');
    });
    fresh.stopSong();
    await set(ref(dbs[0], `${path}/live`), fresh.snapshot());
    await get(ref(dbs[1], path));
    const rejected = await runTransaction(
      ref(dbs[1], path),
      (data) =>
        reduceProjection(data, {
          kind: 'slide',
          playbackId: token,
          slideId: slides[2].id,
        })?.room,
      { applyLocally: false },
    );
    await check(
      'Firebase refuses an old projection click after Stop song',
      () => assert.equal(rejected.committed, false),
    );
    await set(ref(dbs[0], path), null);
  } finally {
    unsubscribers.forEach((stop) => stop());
    dbs.forEach(goOffline);
    await Promise.all(apps.map(deleteApp));
  }
}
console.log(`${checks} projection regression checks passed`);
