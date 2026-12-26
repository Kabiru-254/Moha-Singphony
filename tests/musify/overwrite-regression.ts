// Two devices editing at the same time must keep each other's work.
import '@angular/compiler';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { get, goOffline, goOnline, onValue, ref, set } from 'firebase/database';
import { connectParticipants, options } from './participants';
import { CatalogueService } from '../../src/app/catalogue/catalogue.service';
import { mergeUpdates } from '../../src/app/services/live-changes';
import { projectionSlides } from '../../src/app/projection/projection-model';
import { nextProjectionEntry } from '../../src/app/projection/projection-reducer';
import { MessageService, Song } from '../../src/app/services/message.service';
import { RealtimeSyncService } from '../../src/app/services/realtime-sync.service';
import { SongService } from '../../src/app/services/song.service';

Object.defineProperty(globalThis, 'location', {
  value: { pathname: '/projection-team', search: '' },
});
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (check: () => boolean | Promise<boolean>, label: string) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await wait(10);
  }
  assert.fail('Timed out: ' + label);
};

const apps = ['leader', 'other', 'reader'].map((name) => initializeApp(options, name));
const room = 'test-overwrite';
const [leaderDb, otherDb, readerDb] = await connectParticipants(apps, room);
const path = 'musifyV2/rooms/' + room;
// No listeners here, so every read comes from the server.
const read = async (child: string) => (await get(ref(readerDb, `${path}/${child}`))).val();

function device(db: any) {
  const messages = new MessageService();
  const songs = new SongService(messages);
  const api = new RealtimeSyncService(
    { phase: () => 'member', admitted: () => true, leading: () => false } as any,
    new CatalogueService(), messages, songs, { run: (f: any) => f(), runOutsideAngular: (f: any) => f() } as any,
  );
  Object.assign(api, { db, path });
  api.connected.set(true);
  (api as any).listenForState();
  (api as any).listenForMessages();
  (api as any).bindLocalChanges();
  return { api, songs, messages };
}
const failures: string[] = [];
const check = async (label: string, run: () => Promise<void>) => {
  try {
    await run();
    console.log('PASS ' + label);
  } catch (error) {
    failures.push(label);
    console.log(`FAIL ${label}: ${(error as Error).message}`);
  }
};

try {
  const leader = device(leaderDb);
  const other = device(otherDb);
  await until(() => leader.api.ready() && other.api.ready() &&
    leader.api.setlistsReady() && other.api.setlistsReady(), 'both devices');

  const song: Song = {
    id: 1, title: 'First', keys: ['C'], tempo: 0, structure: [],
    lyrics: 'Verse 1\nOne\n\nVerse 2\nTwo\n\nVerse 3\nThree',
    steps: [{ id: 'v1', label: 'Verse 1', keyAction: 'keep', instruction: 'Softly' }],
  };
  const makeList = (name: string) => {
    const id = leader.songs.createSetlist({ name });
    leader.songs.addSection(id, 'Praise');
    leader.songs.addSection(id, 'Empty');
    const section = leader.songs.setlists[id].sections[0].id;
    for (const [i, title] of ['First', 'Second'].entries())
      leader.songs.addSong(id, section, {
        title, key: i ? 'G' : 'C',
        catalogueSong: { ...song, id: i + 1, title, steps: i ? [] : song.steps },
      });
    return id;
  };
  const sunday = makeList('Sunday');
  const wednesday = makeList('Wednesday');
  const friday = makeList('Friday');
  await leader.api.flush();
  await until(() => Object.keys(other.songs.setlists).length === 3, 'setlists arrive');
  await wait(100);

  // --- One setlist edit saves one setlist ---
  await check('Editing one setlist leaves everyone else’s alone', async () => {
    // Mary edits Wednesday while James's device has not heard about it yet.
    goOffline(leaderDb);
    await wait(50);
    other.songs.updateSetlist(wednesday, { name: 'Wednesday by Mary' });
    await other.api.flush();
    leader.songs.updateSetlist(sunday, { name: 'Sunday by James' });
    await wait(20);
    goOnline(leaderDb);
    await until(async () => (await read(`setlists/${sunday}/name`)) === 'Sunday by James', 'James saved');
    await wait(100);
    assert.equal(await read(`setlists/${wednesday}/name`), 'Wednesday by Mary');
    assert.equal(leader.songs.setlists[wednesday].name, 'Wednesday by Mary');
  });
  await check('Deleting one setlist leaves the others', async () => {
    leader.songs.deleteSetlist(friday);
    await leader.api.flush();
    assert.deepEqual(Object.keys(await read('setlists')).sort(), [sunday, wednesday].sort());
    await until(() => !other.songs.setlists[friday], 'delete arrives');
  });

  // --- A leader edit sends only what changed ---
  leader.songs.setBroadcastSetlist(sunday);
  await leader.api.flush();
  const playback = leader.songs.snapshot().current.playbackId!;
  await until(() => other.songs.snapshot().current.playbackId === playback, 'broadcast');
  const operator = { actor: 'desk', token: 'one' };
  await other.api.project({
    kind: 'follow', take: true, playbackId: playback, leaderPlaybackId: playback, ...operator,
  });
  const slides = projectionSlides(song);
  const slide = (index: number) => other.api.project({
    kind: 'slide', playbackId: playback, slideId: slides[index].id, ...operator,
  });
  await until(() => leader.songs.snapshot().current.projection?.id === slides[0].id, 'first slide');

  const screen: string[] = [];
  onValue(ref(otherDb, path + '/live/publicDisplay/text'), (s) => screen.push(s.val()));

  await check('A key change keeps the slide projection just moved to', async () => {
    goOffline(leaderDb);
    await wait(50);
    await slide(1);
    leader.songs.setDirectKey('D');
    await wait(20);
    screen.length = 0;
    goOnline(leaderDb);
    await until(async () => (await read('live/current/currentKey')) === 'D', 'key saved');
    await wait(150);
    const live = await read('live');
    assert.equal(live.current.projection.id, slides[1].id, 'saved slide went back');
    assert.equal(live.publicDisplay.text, slides[1].text, 'screen went back');
    assert.deepEqual(screen, [], 'screen flashed');
    assert.equal(live.bandDisplay.key, 'D');
    assert.equal(live.current.song.liveKey, 'D');
    assert.equal(leader.songs.snapshot().current.projection?.id, slides[1].id);
    assert.equal(other.songs.snapshot().current.currentKey, 'D');
  });
  await check('Countdown and next song edits keep the slide too', async () => {
    goOffline(leaderDb);
    await wait(50);
    await slide(2);
    leader.songs.startEnding(60);
    leader.songs.setNext(leader.songs.snapshot().setlist.songs[1].entryId);
    await wait(20);
    goOnline(leaderDb);
    await until(async () => !!(await read('live/endingAt')), 'countdown saved');
    await wait(100);
    const live = await read('live');
    assert.equal(live.current.projection.id, slides[2].id);
    assert.equal(live.nextOverride, live.setlist.songs[1].entryId);
    leader.songs.cancelEnding();
    await leader.api.flush();
    assert.equal(await read('live/endingAt'), null);
  });
  await check('A key change during Next song leaves the new song in its own key', async () => {
    await until(() => !!other.songs.snapshot().nextOverride, 'next song');
    const live = other.songs.snapshot();
    goOffline(leaderDb);
    await wait(50);
    await other.api.project({
      kind: 'advance', playbackId: playback, setlistId: sunday,
      fromEntryId: live.activeEntryId!, fromSlideId: live.current.projection!.id,
      nextEntryId: nextProjectionEntry(live)!.entryId, nextPlaybackId: 'second', ...operator,
    });
    leader.songs.setDirectKey('F');
    await wait(20);
    goOnline(leaderDb);
    await until(async () => (await read('live/setlist/songs/0/liveKey')) === 'F', 'key saved');
    await until(async () => (await read('live/current/currentKey')) === 'G', 'key settled');
    const saved = await read('live');
    assert.equal(saved.current.playbackId, 'second');
    assert.equal(saved.current.song.title, 'Second');
    assert.equal(saved.current.song.liveKey, 'G');
    assert.equal(saved.bandDisplay.key, 'G');
    assert.equal(saved.bandDisplay.title, 'Second');
    await until(() => leader.songs.snapshot().current.currentKey === 'G', 'leader follows');
    assert.equal(leader.songs.snapshot().current.song?.title, 'Second');
  });
  await check('Changing the song still replaces the whole live state', async () => {
    leader.songs.selectEntry(leader.songs.snapshot().setlist.songs[0].entryId);
    await leader.api.flush();
    const live = await read('live');
    const local = JSON.parse(JSON.stringify(leader.songs.snapshot()));
    assert.equal(live.current.song.title, 'First');
    assert.equal(live.current.playbackId, local.current.playbackId);
    assert.equal(live.current.currentKey, 'F');
    assert.equal(live.activeEntryId, local.activeEntryId);
  });
  await check('Rapid key taps all count', async () => {
    for (let i = 0; i < 5; i++) {
      leader.songs.transposeCurrent(1);
      await wait(3);
    }
    await leader.api.flush();
    await wait(50);
    for (const songs of [leader.songs, other.songs])
      assert.equal(songs.snapshot().current.currentKey, 'Bb');
    assert.equal(await read(`setlists/${sunday}/sections/0/songs/0/liveKey`), 'Bb');
  });
  await check('An empty room and an ended service still save in full', async () => {
    leader.songs.finishService();
    await leader.api.flush();
    assert.equal((await read('live')).ended, true);
    await set(ref(otherDb, path + '/live'), null);
    await until(() => (leader.api as any).storedLive === null, 'room cleared');
    leader.songs.startEnding(30);
    await leader.api.flush();
    const live = await read('live');
    assert(live.endingAt && live.bandDisplay && live.publicDisplay);
  });
  await check('Retried saves never mix a path with its own parts', async () => {
    assert.deepEqual(
      mergeUpdates({ 'live/current/currentKey': 'C', a: 1 }, { 'live/current': { currentKey: 'D' } }),
      { a: 1, 'live/current': { currentKey: 'D' } },
    );
    assert.deepEqual(
      mergeUpdates({ 'live/current': { currentKey: 'C', isPrayer: false } }, { 'live/current/song/liveKey': 'D' }),
      { 'live/current': { currentKey: 'C', isPrayer: false, song: { liveKey: 'D' } } },
    );
  });
  assert.deepEqual(failures, []);
} finally {
  await Promise.all(apps.map(deleteApp));
}
