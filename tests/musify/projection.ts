import '@angular/compiler';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { set, get, ref, onValue } from 'firebase/database';
import { connectParticipants, options } from './participants';
import { MessageService, Song } from '../../src/app/services/message.service';
import { SongService } from '../../src/app/services/song.service';
import { CatalogueService } from '../../src/app/catalogue/catalogue.service';
import { RealtimeSyncService } from '../../src/app/services/realtime-sync.service';
import { projectionSlides } from '../../src/app/projection/projection-model';
import { projectionState } from '../../src/app/projection/projection-state';
import {
  ProjectionAction,
  nextProjectionEntry,
  reduceProjection,
} from '../../src/app/projection/projection-reducer';
Object.defineProperty(globalThis, 'location', {
  value: { pathname: '/projection-team', search: '' },
});
const apps = ['desk', 'observer'].map((name) => initializeApp(options, name));
const room = 'test-projection';
const [desk, observer] = await connectParticipants(apps, room);
const path = 'musifyV2/rooms/' + room;
const messages = new MessageService(),
  songs = new SongService(messages);
const api = new RealtimeSyncService(
  { phase: () => 'member' } as any,
  new CatalogueService(),
  messages,
  songs,
  { run: (f: any) => f() } as any,
);
Object.assign(api, { db: desk, path });
api.ready.set(true);
api.connected.set(true);
const song: Song = {
  id: 1,
  title: 'Demo',
  keys: ['C'],
  tempo: 0,
  structure: [],
  lyrics:
    'Verse 1\nOne\nTwo\nThree\nFour\n\nChorus\nTogether\n\nVerse 2\nFinal',
  steps: [
    { id: 'v1', label: 'Verse 1', keyAction: 'up', instruction: 'Build' },
  ],
};
let lists: any;
songs.setlists$.subscribe((value) => (lists = value));
const id = songs.createFromTemplate('Testing', 'sunday');
const section = lists[id].sections[0].id;
songs.addSong(id, section, {
  title: song.title,
  key: 'C',
  catalogueSong: song,
  notes: 'private note',
});
songs.addPrayer(id, section);
songs.addSong(id, section, {
  title: 'After prayer',
  key: 'F',
  catalogueSong: { ...song, id: 2, steps: [] },
});
songs.setBroadcastSetlist(id);
// Current behaviour for the two distinct paths that older tests conflated.
{
  const leader = new SongService(new MessageService());
  leader.broadcastCatalogueSong(song, 'D');
  const state = leader.snapshot(),
    firstId = state.current.playbackId!;
  const displaying = reduceProjection(
    { live: state },
    { kind: 'follow', playbackId: firstId, leaderPlaybackId: firstId },
  )!;
  assert.equal(displaying.room.live.current.currentKey, 'D');
  assert.equal(displaying.cues.length, 0);
  assert.equal(
    displaying.room.live.current.projection.text,
    projectionSlides(song)[0].text,
  );
  console.log(
    'PASS Live Direction displays lyrics without running setlist commands',
  );
  leader.ingestLive(displaying.room.live);
  leader.broadcastCatalogueSong({ ...song, title: 'Replacement' }, 'E');
  const held = leader.snapshot(),
    replacement = held.current.playbackId!;
  assert.equal(projectionState(held).song?.title, 'Demo');
  assert.equal(held.current.song?.title, 'Replacement');
  assert.equal(
    reduceProjection(
      { live: held },
      {
        kind: 'slide',
        playbackId: replacement,
        slideId: projectionSlides(song)[0].id,
      },
    ),
    null,
  );
  const accepted = reduceProjection(
    { live: held },
    { kind: 'follow', playbackId: firstId, leaderPlaybackId: replacement },
  )!;
  assert.equal(projectionState(accepted.room.live).song?.title, 'Replacement');
  assert.equal(accepted.room.live.current.currentKey, 'E');
  console.log(
    'PASS Prior output stays on screen until projection accepts the new leader song',
  );
}
const read = async () => (await get(ref(observer, path + '/live'))).val();
const send = async (action: ProjectionAction) => {
  await api.project(action);
  const result = await read();
  songs.ingestLive(result);
  return result;
};
const advance = (live: any): ProjectionAction => ({
  kind: 'advance',
  playbackId: live.current.playbackId,
  setlistId: live.setlist.id,
  fromEntryId: live.activeEntryId,
  fromSlideId: live.current.projection?.id || null,
  nextEntryId: nextProjectionEntry(live)!.entryId,
  nextPlaybackId: crypto.randomUUID(),
});
let stop = () => {};
try {
  await api.project({kind: 'select-song', playbackId: '', selectionId: 'first', song});
  const initial = await read();
  assert.equal(initial.publicDisplay.mode, 'lyrics');
  assert.equal(initial.projectionSelection.state.song.title, 'Demo');
  assert.ok(!initial.current.song);
  console.log('PASS First projection works in a room with no live data');
  await set(
    ref(desk, path),
    JSON.parse(JSON.stringify({ live: songs.snapshot(), setlists: lists })),
  );
  await new Promise<void>((ok) => {
    stop = onValue(ref(desk, path), (s) => {
      if (s.exists()) ok();
    });
  });
  const base = songs.snapshot().current.playbackId!;
  const follow: ProjectionAction = {
    kind: 'follow',
    playbackId: base,
    leaderPlaybackId: base,
  };
  let live = await send(follow);
  assert.equal(live.current.currentKey, 'C#');
  assert.equal(live.publicDisplay.mode, 'lyrics');
  assert(!JSON.stringify(live.publicDisplay).includes('private note'));
  assert.equal(live.current.stepInstruction, 'Build');
  console.log(
    'PASS Follow starts setlist directions and publishes just the display frame',
  );
  live = await send({
    kind: 'slide',
    playbackId: base,
    slideId: live.current.projection.id,
  });
  assert.equal(live.current.currentKey, 'C#');
  console.log('PASS Repeated slide does not transpose twice');
  live = await send({
    kind: 'options',
    playbackId: base,
    options: {
      layout: 'subtitles',
      background: 'light',
      idle: 'welcome',
      welcome: 'Hello',
    },
  });
  const slides = projectionSlides(song, 'subtitles');
  live = await send({ kind: 'slide', playbackId: base, slideId: slides[1].id });
  assert.equal(live.current.currentKey, 'C#');
  assert.equal(live.publicDisplay.text, slides[1].text);
  assert.equal(live.publicDisplay.background, 'light');
  console.log('PASS Subtitle page changes do not repeat transposition');
  live = await send({ kind: 'blank', playbackId: base, blank: true });
  assert.equal(live.publicDisplay.text, 'Hello');
  const chorus = slides.find(s => s.label === 'Chorus')!;
  live = await send({ kind: 'slide', playbackId: base, slideId: chorus.id });
  assert.equal(projectionState(live).projection?.id, chorus.id);
  assert.equal(projectionState(live).projection?.blank, true);
  assert.equal(live.publicDisplay.mode, 'welcome');
  assert.equal(live.publicDisplay.text, 'Hello');
  live = await send({ kind: 'slide', playbackId: base, slideId: slides[1].id });
  assert.equal(live.publicDisplay.mode, 'welcome');
  console.log('PASS Hidden chorus and verse changes leave welcome on the public screen');
  live = await send({ kind: 'blank', playbackId: base, blank: false });
  assert.equal(live.publicDisplay.text, slides[1].text);
  console.log('PASS Hide shows chosen welcome; Show restores lyrics');
  live = await send({
    kind: 'select-song',
    playbackId: base,
    selectionId: 'solo',
    song: { ...song, title: 'Solo' },
  });
  assert.equal(projectionState(live).song?.title, 'Solo');
  assert.equal(live.current.song.title, 'Demo');
  assert.equal(live.current.currentKey, 'C#');
  await assert.rejects(
    () =>
      api.project({
        kind: 'follow',
        playbackId: 'solo',
        leaderPlaybackId: 'old',
      }),
    /could not apply/,
  );
  live = await send({ kind: 'blank', playbackId: 'solo', blank: true });
  live = await send({ ...follow, playbackId: 'solo' });
  assert.equal(live.publicDisplay.mode, 'welcome');
  assert.equal(live.current.currentKey, 'C#');
  assert.equal(live.current.projection.id, slides[1].id);
  console.log(
    'PASS Independent output, stale follow rejection and return to leader',
  );
  live = await send({
    kind: 'slide',
    playbackId: base,
    slideId: slides.at(-1)!.id,
  });
  const toPrayer = advance(live);
  live = await send(toPrayer);
  assert(live.current.isPrayer);
  assert.equal(live.current.currentKey, 'F');
  assert.equal(live.publicDisplay.mode, 'blank');
  console.log('PASS Last slide to prayer uses following key and blanks lyrics');
  await assert.rejects(() => api.project(toPrayer), /could not apply/);
  live = await send(advance(live));
  assert.equal(live.current.song.title, 'After prayer');
  assert.equal(live.publicDisplay.mode, 'welcome');
  assert.equal(projectionState(live).projection?.blank, true);
  live = await send({ kind: 'blank', playbackId: live.current.playbackId, blank: false });
  console.log('PASS Hide persists across independent output, follow, prayer and next song until Show');
  assert.equal(live.publicDisplay.mode, 'lyrics');
  assert.equal(live.current.currentKey, 'F');
  console.log(
    'PASS Stale Next cannot skip prayer; next song starts with lyrics',
  );
  await api.flush();
} finally {
  stop();
  await Promise.all(apps.map(deleteApp));
}
