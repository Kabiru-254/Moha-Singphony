import '@angular/compiler';
import assert from 'node:assert/strict';
import {
  MessageService,
  RecipientRole,
  Message,
} from '../../src/app/services/message.service';
import { SongService } from '../../src/app/services/song.service';

let checks = 0;
const check = (label: string, test: () => void) => {
  test();
  checks++;
  console.log('PASS', label);
};
const messages = new MessageService();
const songs = new SongService(messages);
const cues: Message[] = [];
messages.messagesLocal$.subscribe((m) => cues.push(m));
const id = songs.createFromTemplate('Sunday', 'sunday');
let list = songs.snapshot().setlist;
let saved: any;
songs.setlists$.subscribe((map) => (saved = map));
let sections = saved[id].sections;
const worship = sections[1].id,
  minister = sections[2].id;
check('Template has sections and exactly one minister prayer', () =>
  assert.deepEqual(
    sections.map((s: any) => s.songs.length),
    [0, 0, 1],
  ),
);
songs.addSong(id, worship, {
  title: 'Opening',
  key: 'C',
  notes: 'Mellow throughout',
  structure: ['Verse 1', 'Chorus'],
});
songs.addSong(id, worship, { title: 'Second', key: 'C' });
songs.addSong(id, worship, { title: 'Different', key: 'D' });
songs.addSong(id, minister, { title: 'Invitation', key: 'F' });
const opening = saved[id].songs[0].entryId;
songs.updateSong(id, opening, {
  steps: [
    { id: 'v1', label: 'Verse 1', instruction: 'Build', keyAction: 'up' },
    { id: 'v2', label: 'Chorus', instruction: 'Mellow', keyAction: 'keep' },
  ],
});
songs.setBroadcastSetlist(id);
check('Broadcast starts first song', () =>
  assert.equal(songs.activeEntryId, opening),
);
songs.transposeCurrent(1);
check('Linked transpose stops at first different key', () =>
  assert.deepEqual(
    songs
      .snapshot()
      .setlist.songs.slice(0, 3)
      .map((s) => s.liveKey),
    ['C#', 'C#', 'D'],
  ),
);
songs.setDirectKey('C');
check('Direct key only changes current entry', () =>
  assert.equal(songs.snapshot().setlist.songs[1].liveKey, 'C#'),
);
const before = cues.length;
songs.setDirectKey('C');
check('Same key flashes again', () => assert.equal(cues.length, before + 1));
songs.activateStep('v1');
check('Step transposes and selects instruction', () => {
  assert.equal(messages.getCurrentSongState().currentKey, 'C#');
  assert.equal(messages.getCurrentSongState().stepInstruction, 'Build');
});
const stepCueCount = cues.length;
songs.activateStep('v1');
check('Repeat step flashes but does not transpose twice', () => {
  assert.equal(messages.getCurrentSongState().currentKey, 'C#');
  assert.equal(cues.length, stepCueCount + 1);
});
songs.activateStep('v2');
songs.activateStep('v1');
check('Returning to step in same song visit does not compound transpose', () =>
  assert.equal(messages.getCurrentSongState().currentKey, 'C#'),
);
const remoteMessages = new MessageService(),
  remoteSongs = new SongService(remoteMessages);
let outbound = 0;
remoteSongs.liveLocal$.subscribe(() => outbound++);
remoteMessages.messagesLocal$.subscribe(() => outbound++);
remoteSongs.setSetlistsFromRemote(JSON.parse(JSON.stringify(saved)));
remoteSongs.ingestLive(JSON.parse(JSON.stringify(songs.snapshot())));
check('Remote hydration never echoes changes', () => assert.equal(outbound, 0));
remoteSongs.activateStep('v1');
check('Step deduplication survives reconnect', () =>
  assert.equal(remoteMessages.getCurrentSongState().currentKey, 'C#'),
);
songs.updateSong(id, opening, { title: 'Draft title', notes: 'Draft notes' });
check('Draft edits do not leak to broadcast', () =>
  assert.equal(songs.snapshot().setlist.songs[0].title, 'Opening'),
);
songs.setBroadcastSetlist(id);
check('Apply changes retains current song and live key', () => {
  assert.equal(songs.activeEntryId, opening);
  assert.equal(messages.getCurrentSongState().currentKey, 'C#');
  assert.equal(messages.getCurrentSongState().song?.title, 'Draft title');
});
songs.leaveSetlist();
songs.setDirectKey('G');
check('Leave retains place; free key does not overwrite saved song', () => {
  assert.equal(songs.snapshot().setlist.id, '');
  assert.equal(saved[id].songs[0].liveKey, 'C#');
  assert.ok(songs.suspended);
});
songs.resumeSetlist();
check('Resume restores last position and live snapshot', () => {
  assert.equal(songs.activeEntryId, opening);
  assert.equal(messages.getCurrentSongState().currentKey, 'C#');
});
songs.activateStep('v1');
check('Resume retains applied relative actions', () =>
  assert.equal(messages.getCurrentSongState().currentKey, 'C#'),
);
const prayer = saved[id].sections[2].songs[0].entryId;
songs.selectEntry(prayer);
check('Prayer uses following song key without advancing service item', () => {
  assert.equal(songs.activeEntryId, prayer);
  assert.equal(messages.getCurrentSongState().currentKey, 'F');
  assert.equal(messages.getCurrentSongState().isPrayer, true);
  assert.equal(songs.getNextSong()?.title, 'Invitation');
});
songs.setNext(opening);
check('Prayer key follows a changed Up Next override', () => {
  assert.equal(messages.getCurrentSongState().currentKey, 'C#');
});
songs.setNext(null);
check('Clearing the override restores the natural prayer accompaniment', () => {
  assert.equal(messages.getCurrentSongState().currentKey, 'F');
});
check('Minister prayer turns yellow', () =>
  assert.equal(songs.invitation$.value.stage, 'prepare'),
);
songs.holdInvitation();
songs.nextEntry();
check('Technical hold masks come stage until explicit continuation', () => {
  assert.equal(songs.invitation$.value.stage, 'come');
  assert.equal(songs.invitation$.value.hold, true);
});
songs.continueInvitation();
check('Leader cannot continue unresolved hold', () =>
  assert.equal(songs.invitation$.value.hold, true),
);
songs.resolveInvitationIssue();
check('Resolved issue remains held', () =>
  assert.equal(songs.invitation$.value.hold, true),
);
songs.continueInvitation();
check('Explicit continue restores come stage', () => {
  assert.equal(songs.invitation$.value.hold, false);
  assert.equal(songs.invitation$.value.stage, 'come');
});
songs.previousEntry();
check('Backward song navigation does not retract invitation', () =>
  assert.equal(songs.invitation$.value.stage, 'come'),
);
songs.resetInvitation();
songs.removeSong(id, prayer);
songs.setBroadcastSetlist(id);
songs.selectEntry(saved[id].sections[2].songs[0].entryId);
check('Removed prayer permits direct green invitation', () =>
  assert.equal(songs.invitation$.value.stage, 'come'),
);
songs.saveTemplate('My outline', id);
const template = Object.values(songs.templates$.value)[0];
check('Custom template stores sections only', () =>
  assert.ok(template.sections.every((s) => !('songs' in s))),
);
const nextId = songs.createFromTemplate('Next week', template.id);
check('New template instance inserts minister prayer', () =>
  assert.equal(saved[nextId].sections[2].songs[0].kind, 'prayer'),
);
songs.shareSetlistWithProjection(id);
songs.finishService();
check('End clears live and suspended state; keeps saved setlists', () => {
  assert.equal(songs.snapshot().setlist.id, '');
  assert.equal(songs.suspended, null);
  assert.ok(saved[id]);
  assert.equal(songs.invitation$.value.stage, 'waiting');
});
songs.prayerNow();
check('Unplanned prayer retains live key and has no pretend song', () => {
  assert.equal(messages.getCurrentSongState().isPrayer, true);
  assert.equal(messages.getCurrentSongState().song, null);
});
console.log(`${checks} regression checks passed`);
