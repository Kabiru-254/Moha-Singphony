import { connectParticipants } from './participants';
import '@angular/compiler';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectDatabaseEmulator,
  getDatabase,
  get,
  ref,
  set,
  goOffline,
} from 'firebase/database';
import { CatalogueService } from '../../src/app/catalogue/catalogue.service';
import {
  effectiveSong,
  parseLyrics,
  searchSongs,
  readSourceSong,
} from '../../src/app/catalogue/catalogue-model';
import { SongService } from '../../src/app/services/song.service';
import { MessageService, Song } from '../../src/app/services/message.service';

let checks = 0;
async function check(label: string, test: () => void | Promise<void>) {
  await test();
  checks++;
  console.log('PASS', label);
}
const sample = readSourceSong({
  songId: 1,
  book: 1,
  songNo: 12,
  title: 'Morning hymn',
  content: 'First line#Second line##CHORUS#Sing together##Final verse',
});
await check(
  'Source lyric separators and chorus become clickable blocks',
  () => {
    const blocks = parseLyrics(sample.lyrics);
    assert.deepEqual(
      blocks.map((b) => b.label),
      ['Verse 1', 'Chorus', 'Verse 2'],
    );
    assert.equal(blocks[0].text, 'First line\nSecond line');
  },
);
await check('Plain-text lyrics and empty content are supported', () => {
  assert.equal(
    parseLyrics('Verse 1\nFirst line\n\nChorus\nTogether')[1].label,
    'Chorus',
  );
  assert.deepEqual(parseLyrics(''), []);
});
await check(
  'Number search includes both core books; optional books require selection',
  () => {
    const songs = [
      sample,
      { ...sample, songId: 2, book: 2 },
      { ...sample, songId: 3, book: 3 },
    ];
    assert.deepEqual(
      searchSongs(songs, '12', []).map((s) => s.songId),
      [1, 2],
    );
    assert.equal(searchSongs(songs, '12', [3]).length, 3);
    assert.equal(searchSongs(songs, 'morning', []).length, 2);
  },
);
await check(
  'Field-level overrides preserve untouched source corrections and explicit blanks',
  () => {
    const effective = effectiveSong(
      { ...sample, title: 'Upstream correction', lyrics: 'Updated lyrics' },
      { lyrics: '' },
    );
    assert.equal(effective.title, 'Upstream correction');
    assert.equal(effective.lyrics, '');
  },
);
const messages = new MessageService(),
  songs = new SongService(messages);
const imported: Song = {
  id: 1,
  catalogueId: 1,
  bookId: 1,
  songNo: 12,
  bookTitle: 'Songs of Worship',
  title: sample.title,
  lyrics: sample.lyrics,
  keys: ['C'],
  tempo: 0,
  notes: 'Start softly',
  structure: ['Verse 1', 'Chorus'],
  steps: [
    { id: 'v1', label: 'Verse 1', instruction: 'Build', keyAction: 'up' },
  ],
};
const id = songs.createFromTemplate('Catalogue test', 'sunday');
let saved: any;
songs.setlists$.subscribe((v) => (saved = v));
const section = saved[id].sections[0].id;
songs.addSong(id, section, {
  title: imported.title,
  key: 'D',
  structure: imported.structure,
  notes: imported.notes,
  catalogueSong: imported,
});
const events: Song[] = [];
songs.songStarted$.subscribe((s) => events.push(s));
songs.setBroadcastSetlist(id);
await check(
  'Imported metadata and setlist key are emitted on first broadcast',
  () => {
    assert.equal(events[0].catalogueId, 1);
    assert.equal(events[0].keys[0], 'D');
    assert.equal(messages.getCurrentSongState().song?.lyrics, sample.lyrics);
  },
);
imported.title = 'Later catalogue edit';
await check('Prepared entries are independent snapshots', () =>
  assert.equal(messages.getCurrentSongState().song?.title, 'Morning hymn'),
);
songs.broadcastCatalogueSong(imported, 'F');
await check(
  'Catalogue broadcast enters Live Direction and preserves setlist position',
  () => {
    assert.ok(songs.suspended);
    assert.equal(songs.snapshot().setlist.id, '');
    assert.equal(messages.getCurrentSongState().currentKey, 'F');
    assert.equal(messages.getCurrentSongState().song?.catalogueId, 1);
  },
);
songs.activateStep('v1');
songs.activateStep('v1');
await check(
  'Clickable steps work outside setlists without compounding transposition',
  () => assert.equal(messages.getCurrentSongState().currentKey, 'F#'),
);
songs.resumeSetlist();
await check('Resume restores original arrangement and key', () => {
  assert.equal(songs.snapshot().setlist.id, id);
  assert.equal(messages.getCurrentSongState().currentKey, 'D');
});

if (process.argv.includes('--emulator')) {
  const apps = [
    initializeApp(
      {
        projectId: 'demo-musify',
        databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
      },
      'catalogue-test-a',
    ),
    initializeApp(
      {
        projectId: 'demo-musify',
        databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com',
      },
      'catalogue-test-b',
    ),
  ];
  const room = 'test-catalogue';
  const dbs = await connectParticipants(apps, room);
  const path = `musifyV2/catalogues/${room}`;
  const a = new CatalogueService(),
    b = new CatalogueService();
  const wait = async (test: () => boolean) => {
    const deadline = Date.now() + 10000;
    while (!test()) {
      if (Date.now() > deadline)
        throw new Error('Timed out waiting for database');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const originalFetch = globalThis.fetch;
  let version = 1,
    fail = false;
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input);
    if (!url.startsWith('https://songlive.vercel.app/api/v2'))
      return originalFetch(input, init);
    if (fail) return new Response('Unavailable', { status: 503 });
    if (url.endsWith('/books'))
      return Response.json([
        { bookId: 1, title: 'Songs of Worship', subTitle: '' },
        { bookId: 2, title: 'Nyimbo za Injili', subTitle: '' },
        { bookId: 3, title: 'Other book', subTitle: '' },
      ]);
    const book = Number(url.match(/books\/(\d+)/)?.[1]);
    const page = Number(new URL(url).searchParams.get('page'));
    if (book === 3)
      return Response.json(
        { error: 'No songs found for the specified books' },
        { status: 404 },
      );
    const songId = book === 1 ? page : page + 2;
    return Response.json({
      data: [
        {
          songId,
          book,
          songNo: 12 + page - 1,
          title: `Book ${book} song ${page} v${version}`,
          content: `Lyrics v${version}`,
          updated: `v${version}`,
        },
      ],
      pagination: {
        page,
        hasMore: page === 1 && (book === 1 || version === 2),
      },
    });
  }) as typeof fetch;
  try {
    a.configure(dbs[0], room, () => true);
    b.configure(dbs[1], room, () => true);
    a.start();
    b.start();
    await wait(() => a.ready() && b.ready());
    await a.createLeader('Kabiru');
    await wait(() => !!b.leaders()[a.selectedLeader()]);
    b.chooseLeader(a.selectedLeader());
    await a.refresh();
    assert.equal(a.error(), '');
    await wait(
      () =>
        a.songs().length === 3 &&
        b.songs().length === 3 &&
        b.books().length === 3,
    );
    await check(
      'Paginated import persists across clients, including numeric Firebase keys',
      () => {
        assert.equal(a.songs().length, 3);
        assert.equal(b.books().length, 3);
      },
    );
    await a.rememberFirstKey(1, 'C');
    await b.rememberFirstKey(1, 'F');
    await check(
      'First-key transaction preserves an existing preference across clients',
      async () => {
        assert.equal(
          (
            await get(ref(dbs[0], `${path}/keys/${a.selectedLeader()}/1`))
          ).val(),
          'C',
        );
      },
    );
    await Promise.all([a.rememberFirstKey(2, 'C'), b.rememberFirstKey(2, 'F')]);
    await check(
      'Concurrent first use resolves to one shared saved preference',
      async () => {
        const persisted = (
          await get(ref(dbs[0], `${path}/keys/${a.selectedLeader()}/2`))
        ).val();
        assert.ok(['C', 'F'].includes(persisted));
        await wait(
          () =>
            a.preferredKey(2) === persisted && b.preferredKey(2) === persisted,
        );
      },
    );
    await a.saveOverride(1, {
      title: 'Our local title',
      notes: 'Soft opening',
    });
    version = 2;
    await b.refresh();
    await wait(() => a.source()[1]?.sourceUpdated === 'v2');
    await check('Refresh adds newly published songs', () =>
      assert.equal(a.songs().length, 4),
    );
    await check(
      'Refresh imports corrections while retaining only locally edited fields and keys',
      () => {
        const song = a.songs().find((s) => s.songId === 1)!;
        assert.equal(song.title, 'Our local title');
        assert.equal(song.lyrics, 'Lyrics v2');
        assert.equal(a.overrides()[1].notes, 'Soft opening');
        assert.equal(a.preferredKey(1), 'C');
        assert.match(a.songs().find((s) => s.songId === 2)!.title, /v2$/);
      },
    );
    await a.setPreferredKey(1, 'G');
    await wait(() => b.preferredKey(1) === 'G');
    await check('Explicit catalogue key edit is shared between devices', () =>
      assert.equal(b.preferredKey(1), 'G'),
    );
    await b.createLeader('Second leader');
    await b.rememberFirstKey(1, 'D');
    await wait(() => Object.keys(a.leaders()).length === 2);
    await check(
      'Leader preferences remain separate and other leaders’ keys are available',
      () => {
        assert.equal(a.preferredKey(1), 'G');
        assert.equal(b.preferredKey(1), 'D');
        assert.deepEqual(b.otherKeys(1), [{ name: 'Kabiru', key: 'G' }]);
      },
    );
    const before = JSON.stringify(a.source());
    fail = true;
    await a.refresh();
    await check(
      'Failed imports preserve the last catalogue and report the failure',
      () => {
        assert.equal(JSON.stringify(a.source()), before);
        assert.match(a.error(), /503/);
      },
    );
    fail = false;
    await a.useSource(1);
    await wait(
      () => a.songs().find((s) => s.songId === 1)!.title !== 'Our local title',
    );
    await check(
      'Restore source removes text overrides but preserves performance notes and key',
      () => {
        assert.equal(a.overrides()[1].notes, 'Soft opening');
        assert.equal(a.preferredKey(1), 'G');
      },
    );
    await check('Custom additions require a title and singable lyrics', async () => {
      await assert.rejects(a.addCustomSong('  ', 'Verse 1\nOne'));
      await assert.rejects(a.addCustomSong('One', 'Chorus'));
    });
    const [one, two] = await Promise.all([
      a.addCustomSong('Test A', 'Verse 1\nBefore the dawn'),
      b.addCustomSong('Test B', 'Morning joy'),
    ]);
    await wait(() => a.songs().length === 6 && b.songs().length === 6);
    await check('Concurrent custom additions receive distinct numbers and sync to both devices', () => {
      assert.notEqual(one.song.songNo, two.song.songNo);
      assert.equal(b.searchIndex().search('before the dawn', [])[0].song.songId, one.song.songId);
      assert.equal(a.searchIndex().search(String(two.song.songNo), [])[0].song.title, 'Test B');
    });
    const duplicate = await b.addCustomSong(' test a ', 'Verse 1\r\nBefore the dawn');
    await check('Repeat save reuses the same room song', () => {
      assert.equal(duplicate.created, false);
      assert.equal(duplicate.song.songId, one.song.songId);
    });
    await a.setPreferredKey(one.song.songId, 'A');
    await b.setPreferredKey(one.song.songId, 'D');
    await b.saveOverride(one.song.songId, { title: 'Test revised' });
    await a.refresh();
    await wait(() => a.searchIndex().search('Test revised',[]).length === 1);
    await check('SongLib refresh preserves custom edits, separate keys and imported originals', () => {
      assert.equal(a.error(),'');
      assert.equal(a.preferredKey(one.song.songId), 'A');
      assert.equal(b.preferredKey(one.song.songId), 'D');
      assert.equal(a.preferredKey(1), 'G');
      assert.equal(a.songs().length, 6);
      assert.equal(a.availableBooks().filter(book => book.title === 'Custom Additions').length, 1);
    });
    await Promise.all([a.flush(), b.flush()]);
    assert.equal(a.pending(), 0);
    await set(ref(dbs[0], path), null);
  } finally {
    globalThis.fetch = originalFetch;
    dbs.forEach(goOffline);
    await Promise.all(apps.map(deleteApp));
  }
}
console.log(`${checks} catalogue regression checks passed`);
