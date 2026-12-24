import '@angular/compiler';
import assert from 'node:assert/strict';
import { SongBrowserComponent } from '../../src/app/catalogue/song-browser.component';
import { MUSICAL_KEYS, SongService } from '../../src/app/services/song.service';
import { MessageService } from '../../src/app/services/message.service';
import { SongleaderComponent } from '../../src/app/pages/songleader/songleader.component';
let checks = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  checks++;
  console.log('PASS', name);
}
const song = {
  songId: 10,
  book: 1,
  songNo: 10,
  title: 'Look and Live',
  alias: '',
  lyrics: 'Verse 1\nLook and live\n\nChorus\nLook to Jesus',
};
const proto = SongBrowserComponent.prototype;
let key = '',
  closeCount = 0,
  selected: any,
  accepted: any;
const ctx: any = {
  mode: 'live',
  busy: false,
  keys: MUSICAL_KEYS,
  catalogue: {
    selectedLeader: () => 'leader-a',
    activeLeader: () => ({ id: 'leader-a', name: 'Leader A' }),
    preferredKey: () => key,
    overrides: () => ({}),
  },
  data: {
    submit: async (value: any) => {
      accepted = value;
    },
  },
  dialog: {
    disableClose: false,
    close: (value: any) => {
      closeCount++;
      selected = value;
    },
  },
  book: () => 'Songs of Worship',
  focusDetails: () => {},
};
ctx.preview = (s: any) => proto.preview.call(ctx, s);
ctx.choose = (s: any, k: string) => proto.choose.call(ctx, s, k);
await check(
  'Song without a saved key opens the chooser and does not close',
  async () => {
    await proto.select.call(ctx, song);
    assert.equal(ctx.pickingKey, true);
    assert.equal(ctx.detail.songId, 10);
    assert.equal(ctx.chosenKey, '');
    assert.equal(closeCount, 0);
  },
);
await check('Chosen key is included in the broadcast selection', async () => {
  await ctx.choose(song, 'F');
  assert.equal(selected.key, 'F');
  assert.deepEqual(selected.song.keys, ['F']);
  assert.equal(accepted.leaderId, 'leader-a');
  assert.equal(closeCount, 1);
});
await check(
  'Saved keys remain selectable without needing a new preference',
  async () => {
    key = 'C';
    await proto.select.call(ctx, song);
    assert.equal(selected.key, 'C');
    assert.equal(closeCount, 2);
    key = '';
  },
);
await check(
  'Missing leader still opens song details and key controls',
  async () => {
    ctx.catalogue.activeLeader = () => null;
    await proto.select.call(ctx, song);
    assert.equal(ctx.pickingKey, true);
    assert.equal(ctx.detail.songId, 10);
    assert.match(ctx.error, /who is leading/);
    ctx.catalogue.activeLeader = () => ({ id: 'leader-a', name: 'Leader A' });
  },
);
await check(
  'Projection waits for acceptance before closing; no leader/key required',
  async () => {
    ctx.mode = 'project';
    ctx.catalogue.selectedLeader = () => '';
    let release!: () => void;
    ctx.data.submit = () => new Promise<void>((r) => (release = r));
    const prior = closeCount;
    const pending = proto.select.call(ctx, song);
    assert.equal(ctx.busy, true);
    assert.equal(ctx.dialog.disableClose, true);
    assert.equal(closeCount, prior);
    release();
    await pending;
    assert.equal(closeCount, prior + 1);
    assert.equal(ctx.dialog.disableClose, false);
    assert.deepEqual(selected.song.keys, []);
  },
);
await check(
  'Projection rejection retains the catalogue and exposes the error',
  async () => {
    const prior = closeCount;
    ctx.data.submit = async () => {
      throw new Error('Connection lost');
    };
    await proto.select.call(ctx, song);
    assert.equal(closeCount, prior);
    assert.match(ctx.error, /Connection lost/);
    assert.equal(ctx.busy, false);
  },
);
await check(
  'A song without lyrics cannot silently close the projection catalogue',
  async () => {
    const prior = closeCount;
    await proto.select.call(ctx, { ...song, lyrics: '' });
    assert.equal(closeCount, prior);
    assert.match(ctx.error, /no lyrics/);
  },
);
await check(
  'Song leader flow remembers the selected first key and broadcasts it to shared state',
  async () => {
    const messages = new MessageService(),
      songs = new SongService(messages);
    const value = {
      song: {
        id: 10,
        catalogueId: 10,
        title: song.title,
        keys: ['F'],
        tempo: 0,
        structure: [],
        lyrics: song.lyrics,
      },
      key: 'F',
      leaderId: 'leader-a',
    };
    let remembered: any;
    const leader: any = {
      realtime: { canSend: true },
      songs,
      catalogue: {
        selectedLeader: () => 'leader-a',
        rememberFirstKey: async (...args: any[]) => {
          remembered = args;
        },
      },
      picker: { open: async (_mode: any, submit: any) => submit(value) },
    };
    await SongleaderComponent.prototype.chooseCatalogueSong.call(leader);
    assert.deepEqual(remembered, [10, 'F', 'leader-a']);
    assert.equal(messages.getCurrentSongState().currentKey, 'F');
    assert.equal(messages.getCurrentSongState().song?.title, song.title);
  },
);
console.log(`${checks} catalogue selection checks passed`);
