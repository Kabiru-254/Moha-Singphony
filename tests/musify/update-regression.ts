// Server time, sermon paragraphs and slides that reach the screens first.
import '@angular/compiler';
import assert from 'node:assert/strict';
import { Injector, runInInjectionContext } from '@angular/core';
import { initializeApp, deleteApp } from 'firebase/app';
import { get, onValue, ref, set } from 'firebase/database';
import { connectParticipants, options } from './participants';
import { CatalogueService } from '../../src/app/catalogue/catalogue.service';
import { DeckOutput } from '../../src/app/projection/deck-output';
import { Reading } from '../../src/app/projection/message-reading';
import { ProjectionControlService } from '../../src/app/projection/projection-control.service';
import { projectionSlides } from '../../src/app/projection/projection-model';
import { ProjectionViewService } from '../../src/app/projection/projection-view.service';
import {
  MessageService,
  MessageType,
  RecipientRole,
  Song,
} from '../../src/app/services/message.service';
import { RealtimeSyncService } from '../../src/app/services/realtime-sync.service';
import { setServerOffset } from '../../src/app/services/server-clock';
import { SongService } from '../../src/app/services/song.service';

Object.defineProperty(globalThis, 'location', {
  value: { pathname: '/projection-team', search: '' },
});
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (check: () => boolean, label: string) => {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await wait(10);
  }
  assert.fail('Timed out: ' + label);
};

// --- Sermon paragraphs ---
{
  const text = 'word '.repeat(120).trim();
  const doc = {
    id: 'T', title: 'Test', date: '', location: '', cab: false, chapter: 0,
    paragraphs: [{ number: 7, text, page: 0 }, { number: 8, text, page: 0 }],
  };
  const reading = new Reading(doc, 7);
  assert.deepEqual(reading.frame(6).lines.map((l) => l.verse).slice(0, 2), [7, 0]);
  reading.line = 1;
  assert.equal(reading.frame(2).lines[0].verse, 0);
  assert.equal(reading.frame(2).verse, 7); // The heading still knows the paragraph.
  reading.line = reading.rows.findIndex((r) => r.p.number === 8);
  assert.equal(reading.frame(2).lines[0].verse, 8);
  assert.equal(new Reading(doc, 7, 0, [50, 200]).frame(2).lines[0].verse, 0);
  assert.equal(new Reading(doc, 7, 0, [0, 200]).frame(2).lines[0].verse, 7);
  console.log('PASS Paragraph number appears only on the line where it starts');
}

const apps = ['desk', 'other'].map((name) => initializeApp(options, name));
const room = 'test-update';
const [desk, other] = await connectParticipants(apps, room);
const path = 'musifyV2/rooms/' + room;
const messages = new MessageService();
const songs = new SongService(messages);
const api = new RealtimeSyncService(
  { phase: () => 'member', admitted: () => true, leading: () => false } as any,
  new CatalogueService(),
  messages,
  songs,
  { run: (f: any) => f() } as any,
);
Object.assign(api, { db: desk, path });
api.ready.set(true);
api.connected.set(true);
const view = new ProjectionViewService(songs, messages, api, { run: (f: any) => f() } as any);
const control = runInInjectionContext(
  Injector.create({ providers: [{ provide: DeckOutput, useValue: { hold() {} } }] }),
  () => new ProjectionControlService(messages, songs, api, view),
);

try {
  // --- Server time, on a device whose clock is 40 seconds fast ---
  const realNow = Date.now;
  Date.now = () => realNow() + 40000;
  setServerOffset(-40000);
  (api as any).listenForMessages();
  (api as any).bindLocalChanges();
  await until(() => (api as any).messagesLoaded, 'cue listener');
  const received: any[] = [];
  messages.messages$.subscribe((m) => received.push(m));
  const cue = (id: string, expiresAt: number) => set(ref(other, path + '/cues/1'), {
    id, originId: 'x', type: MessageType.SERVICE_COORDINATION, content: { text: id },
    sender: RecipientRole.SONG_LEADER, recipients: [RecipientRole.ALL],
    timestamp: new Date(expiresAt - 4000).toISOString(), expiresAt,
  });
  await cue('expired', realNow() - 1000);
  await cue('fresh', realNow() + 4000);
  await until(() => received.length > 0, 'fresh cue');
  assert.deepEqual(received.map((m) => m.id), ['fresh']);
  assert(received[0].expiresAt > Date.now() && received[0].expiresAt <= Date.now() + 4000);
  messages.sendMessage({
    type: MessageType.SERVICE_COORDINATION, content: { text: 'out' },
    sender: RecipientRole.PROJECTION_TEAM, recipients: [RecipientRole.ALL],
  });
  await wait(100);
  const sent = Object.values((await get(ref(other, path + '/cues'))).val() as any[])
    .find((m) => m.content?.text === 'out');
  assert(Math.abs(sent.expiresAt - realNow() - 4000) < 1000);
  console.log('PASS Cues arrive on time when a device clock is wrong; expired cues stay hidden');
  songs.startEnding(30);
  assert(Math.abs(songs.endingAt$.value! - realNow() - 30000) < 1000);
  Date.now = realNow;
  setServerOffset(0);
  await api.flush();
  songs.cancelEnding();
  await api.flush();
  console.log('PASS Closing countdown uses server time');

  // --- Slides reach the screens first ---
  const song: Song = {
    id: 1, title: 'Demo', keys: ['C'], tempo: 0, structure: [], steps: [],
    lyrics: Array.from({ length: 20 }, (_, i) => `Verse ${i + 1}\nLine ${i + 1}`).join('\n\n'),
  };
  let ingest = true;
  let latest: any;
  onValue(ref(desk, path + '/live'), (s) => {
    latest = s.val();
    if (ingest) songs.ingestLive(latest);
  });
  const screen: string[] = [];
  onValue(ref(other, path + '/live/publicDisplay/text'), (s) => screen.push(s.val()));
  const saved = async () => (await get(ref(other, path + '/live'))).val();
  assert(await control.send({ kind: 'select-song', playbackId: '', selectionId: 'one', song }));
  await until(() => songs.snapshot().desk?.owner === control.actor, 'control');
  const slides = projectionSlides(song);

  // The screen changes while the save is still held back.
  const project = api.project.bind(api);
  let release = () => {};
  const held = new Promise<void>((ok) => (release = ok));
  api.project = async (...args) => { await held; return project(...args); };
  const slow = control.show(slides[5]);
  await until(() => screen.at(-1) === slides[5].text, 'slide before save');
  assert.notEqual((await saved()).projectionSelection.state.projection.id, slides[5].id);
  release();
  assert(await slow);
  api.project = project;
  assert.equal((await saved()).projectionSelection.state.projection.id, slides[5].id);
  console.log('PASS Screen changes before the save; the save follows');

  // Rapid taps while someone else keeps writing to the same service.
  await control.show(slides[0]);
  await wait(50);
  screen.length = 0;
  const taps: Promise<boolean>[] = [];
  let busy = true;
  const noise = (async () => {
    for (let i = 0; busy; i++) {
      await set(ref(other, path + '/live/bandDisplay/section'), 'n' + i);
      await wait(20);
    }
  })();
  for (const slide of slides.slice(1)) {
    taps.push(control.show(slide));
    await wait(Math.random() * 12);
  }
  assert((await Promise.all(taps)).every(Boolean), control.error());
  busy = false;
  await noise;
  await wait(100);
  const order = screen.map((text) => slides.findIndex((s) => s.text === text));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'went backwards: ' + order);
  assert.equal(order.at(-1), slides.length - 1);
  const final = await saved();
  assert.equal(final.projectionSelection.state.projection.id, slides.at(-1)!.id);
  assert.equal(final.publicDisplay.text, slides.at(-1)!.text);
  console.log(`PASS ${taps.length} rapid taps never show an older slide and all save`);

  // Someone else took over, and this desk has not heard yet.
  ingest = false;
  const before = final.publicDisplay.text;
  await set(ref(other, path + '/live/desk'), { owner: 'another', token: 'another' });
  screen.length = 0;
  assert.equal(await control.show(slides[2]), false);
  assert(control.error());
  await until(() => screen.at(-1) === before, 'screen restored');
  assert.equal((await saved()).publicDisplay.text, before);
  await api.flush();
  console.log('PASS A failed save returns the screens to the last saved slide and shows an error');

  // A desk that no longer has control cannot use the fast path.
  ingest = true;
  songs.ingestLive(latest);
  screen.length = 0;
  api.showFirst(
    { kind: 'slide', playbackId: 'one', slideId: slides[3].id, actor: control.actor, token: 'old' },
    songs.snapshot(),
  );
  assert.equal(await control.show(slides[3]), false);
  await wait(100);
  assert.deepEqual(screen, []);
  console.log('PASS Only the device in control can change the screens ahead of the save');
} finally {
  view.ngOnDestroy();
  await Promise.all(apps.map(deleteApp));
}
