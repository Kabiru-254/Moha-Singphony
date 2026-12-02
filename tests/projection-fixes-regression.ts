import '@angular/compiler';
import assert from 'node:assert/strict';
import { MessageService, Song } from '../src/app/services/message.service';
import { SongService } from '../src/app/services/song.service';
import { SongSearchIndex } from '../src/app/catalogue/song-search';
import { reduceProjection, reduceProjectionLive } from '../src/app/projection/projection-reducer';
import { activeProjectionSelection, projectionState } from '../src/app/projection/projection-state';
import { projectionSlides, projectionOptions } from '../src/app/projection/projection-model';
import { FitDisplayDirective } from '../src/app/shared/directives/fit-display.directive';
import { ProjectionViewService } from '../src/app/projection/projection-view.service';
import { ProjectionControlService } from '../src/app/projection/projection-control.service';
let checks = 0;
async function check(name: string, fn: () => void | Promise<void>) { await fn(); checks++; console.log('PASS', name); }
const corpus = [
  { title: 'Look and Live', lyrics: 'Look and live, my brother live' },
  { title: 'Another hymn', lyrics: 'Look above the hills\nAnd always live in hope' },
  { title: 'Look up', lyrics: 'Look toward heaven' },
  { title: 'Live in joy', lyrics: 'Live in joy' },
  { title: 'Invitation', lyrics: 'Look, and live! Hear His call' },
].map((s, i) => ({ ...s, songId: i + 1, book: 1, songNo: i + 1, alias: '' }));
const index = new SongSearchIndex(corpus);
await check('Phrase excludes isolated or scattered query words; includes punctuation and partial final words', () => {
  for (const query of ['look and live', 'LOOK, AND LIVE', 'look and li'])
    assert.deepEqual(index.search(query, []).map(h => h.song.songId), [1, 5]);
  assert.equal(index.search('look and live', [], 'words').length, 3);
});
await check('White background survives normalization and invalid options fall back', () => {
  assert.equal(projectionOptions({ background: 'light' }).background, 'light');
  assert.equal(projectionOptions({ background: 'bad' as any }).background, 'dark');
});
const messages = new MessageService(); const songs = new SongService(messages);
const song: Song = { id: 1, title: 'Leader song', keys: ['C'], tempo: 0, structure: ['Verse 1', 'Verse 2'],
 lyrics: 'Verse 1\nOne\nTwo\nThree\nFour\nFive\nSix\n\nVerse 2\nAnother verse',
 steps: [{ id: 'one', label: 'Verse 1', keyAction: 'up', instruction: 'Build' }] };
songs.broadcastCatalogueSong(song, 'C');
let room: any = { live: songs.snapshot(), unrelated: { keep: true } };
const base = room.live.current.playbackId;
const other = { ...song, id: 2, title: 'Independent', steps: [], keys: [] };
room = reduceProjection(room, { kind: 'select-song', song: other, playbackId: base, selectionId: 'independent' })!.room;
await check('Direct catalogue projection starts lyrics without changing leader state or key', () => {
  assert.equal(room.live.current.song.title, 'Leader song');
  assert.equal(room.live.current.currentKey, 'C');
  assert.equal(projectionState(room.live).song?.title, 'Independent');
  assert.ok(projectionState(room.live).projection?.text);
  assert.equal(room.unrelated.keep, true);
});
await check('Independent navigation emits no band cues and uses live-only transactions', () => {
  const action = { kind: 'slide' as const, playbackId: 'independent', slideId: projectionSlides(other)[1].id };
  const next = reduceProjection(room, action)!;
  assert.equal(next.cues.length, 0);
  assert.deepEqual(next.room.live.current, room.live.current);
  assert.ok(reduceProjectionLive(room.live, action));
});
await check('Follow leader restores existing leader frame without replaying actions', () => {
  const next = reduceProjection(room, { kind: 'follow', playbackId: 'independent' })!;
  assert.equal(next.room.live.projectionSelection, null);
  assert.deepEqual(next.room.live.current, room.live.current);
  assert.equal(next.cues.length, 0);
});
await check('New leader song, prayer and ending invalidate independent selection', () => {
  assert.equal(activeProjectionSelection({ ...room.live, current: { ...room.live.current, playbackId: 'new' } }), null);
  assert.equal(activeProjectionSelection({ ...room.live, current: { ...room.live.current, isPrayer: true } }), null);
  assert.equal(activeProjectionSelection({ ...room.live, ended: true }), null);
  assert.equal(reduceProjection(room, { kind: 'slide', playbackId: 'stale', slideId: 'x' }), null);
});
await check('Musical stanza transitions require atomic room update; subtitle paging does not', () => {
  const options = { layout: 'subtitles' as const, background: 'dark' as const };
  let live = reduceProjectionLive(songs.snapshot(), { kind: 'options', playbackId: base, options });
  const pages = projectionSlides(song, 'subtitles');
  const action = { kind: 'slide' as const, playbackId: base, slideId: pages[0].id };
  assert.equal(reduceProjectionLive(live, action), null);
  live = reduceProjection({ live }, action)!.room.live;
  assert.equal(live.current.currentKey, 'C#');
  const next = reduceProjectionLive(live, { ...action, slideId: pages[1].id });
  assert.equal(next.current.currentKey, 'C#');
});
await check('Speculative reduction never consumes a relative transpose in the input state', () => {
  const before = JSON.stringify(songs.snapshot());
  const live = songs.snapshot();
  reduceProjectionLive(live, { kind: 'slide', playbackId: base, slideId: projectionSlides(song)[0].id });
  assert.equal(JSON.stringify(live), before);
});
await check('Layout change also remaps the held leader frame before Follow leader', () => {
  const lead = reduceProjection({ live: songs.snapshot() }, { kind: 'slide', playbackId: base, slideId: projectionSlides(song)[0].id })!.room;
  const chosen = reduceProjection(lead, { kind: 'select-song', song: other, playbackId: base, selectionId: 'other' })!.room;
  const changed = reduceProjection(chosen, { kind: 'options', playbackId: 'other', options: { layout: 'subtitles', background: 'light' } })!.room;
  const followed = reduceProjection(changed, { kind: 'follow', playbackId: 'other' })!.room;
  assert.ok(followed.live.current.projection.text.split('\n').length <= 2);
  assert.equal(followed.live.current.currentKey, lead.live.current.currentKey);
});
await check('Fractional pixel rounding does not repeatedly shrink fitting text', () => {
  const previous = globalThis.getComputedStyle;
  let scale = '';
  const content = { scrollHeight: 80, scrollWidth: 100 };
  const host = { firstElementChild: content, isConnected: true, clientHeight: 100, clientWidth: 110,
    style: { setProperty: (_name: string, value: string) => { scale = value; } } };
  (globalThis as any).getComputedStyle = () => ({ paddingTop: '0', paddingBottom: '0', paddingLeft: '5.2', paddingRight: '5' });
  try {
    const fitter = new FitDisplayDirective({ nativeElement: host } as any, {} as any);
    (fitter as any).fit();
    assert.equal(scale, '1'); // 100px scrollWidth versus 99.8px available
  } finally { (globalThis as any).getComputedStyle = previous; }
});
// Deliberately hold Firebase confirmation: visual output must advance first and
// rapid clicks must preserve order. No timer/network assumption in this test.
const priorLocation = (globalThis as any).location;
(globalThis as any).location = { search: '?backend=emulator' };
const priorBroadcast = globalThis.BroadcastChannel;
(globalThis as any).BroadcastChannel = undefined;
const realtime: any = { canSend: true, ready: () => true, room: () => 'test' };
const view = new ProjectionViewService(songs, messages, realtime, { run: (fn: any) => fn() } as any);
const control = new ProjectionControlService(messages, songs, realtime, view);
let releases: (() => void)[] = [];
const sent: string[] = [];
realtime.project = (action: any) => new Promise<void>((resolve, reject) => {
  sent.push(action.slideId);
  releases.push(() => {
    const next = reduceProjection({ live: songs.snapshot() }, action);
    if (!next) reject(new Error('Stale song'));
    else { songs.ingestLive(next.room.live); resolve(); }
  });
});
try {
  await check('Rapid clicks advance the visual immediately before acknowledgement, then commit in order', async () => {
    const slides = projectionSlides(song);
    const first = control.show(slides[0]);
    const second = control.show(slides[1]);
    assert.equal(projectionState(view.live).projection?.id, slides[1].id);
    assert.equal(messages.getCurrentSongState().projection, null);
    assert.equal(sent.length, 1);
    releases.shift()!(); await first; await Promise.resolve();
    assert.equal(projectionState(view.live).projection?.id, slides[1].id);
    releases.shift()!(); await second;
    assert.equal(messages.getCurrentSongState().projection?.id, slides[1].id);
    assert.equal(control.busy(), false);
  });
  await check('Failed writes restore committed output and clear pending clicks', async () => {
    const previous = messages.getCurrentSongState().projection;
    realtime.project = async () => { throw new Error('Write rejected'); };
    assert.equal(await control.show(projectionSlides(song)[0]), false);
    assert.equal(projectionState(view.live).projection?.id, previous?.id);
    assert.match(control.error(), /Write rejected/);
    assert.equal(control.busy(), false);
  });
} finally {
  view.ngOnDestroy(); (globalThis as any).location = priorLocation;
  (globalThis as any).BroadcastChannel = priorBroadcast;
}
console.log(`${checks} projection/search fixes checks passed`);
