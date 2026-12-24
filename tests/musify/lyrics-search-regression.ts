import '@angular/compiler';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { CatalogueSong } from '../../src/app/catalogue/catalogue-model';
import { CatalogueService } from '../../src/app/catalogue/catalogue.service';
import { SongSearchIndex } from '../../src/app/catalogue/song-search';

let checks = 0;
function check(label: string, run: () => void) {
  run();
  checks++;
  console.log('PASS', label);
}
function song(
  songId: number,
  patch: Partial<CatalogueSong> = {},
): CatalogueSong {
  return {
    songId,
    book: 1,
    songNo: songId,
    title: `Hymn ${songId}`,
    alias: '',
    lyrics: '',
    ...patch,
  };
}
const songs = [
  song(1, {
    title: 'Amazing Grace',
    songNo: 12,
    lyrics:
      'Amazing grace! How sweet the sound\nThat saved a wretch like me.\n\nI once was lost, but now am found.',
  }),
  song(2, {
    title: 'Another hymn',
    book: 2,
    songNo: 12,
    lyrics: 'Grace surrounds me\nThe wretch was saved.\n\nWonderful love',
  }),
  song(3, {
    book: 3,
    title: 'Amazing Grace',
    songNo: 12,
    lyrics: 'Optional book',
  }),
  song(4, {
    title: 'Evening hymn',
    alias: 'Amazing Grace',
    lyrics: 'Our evening song',
  }),
  song(5, { title: 'Grace in the morning', lyrics: 'Amazing grace, our song' }),
  song(6, {
    title: 'Bwana',
    lyrics: 'YESU, Mwokozi wangu!##Nina furaha moyoni.',
  }),
  song(7, { title: 'Café hymn', lyrics: "I'll sing of ng’ombe and café." }),
  song(8, { lyrics: 'The graciously saved singer sang.' }),
];
const index = new SongSearchIndex(songs);
const ids = (query: string, enabled: number[] = []) =>
  index.search(query, enabled, 'words').map((h) => h.song.songId);

check(
  'All remembered words match out of order and across lines/stanzas',
  () => {
    assert.deepEqual(ids('wretch grace saved'), [1, 2]);
    assert.deepEqual(ids('found grace'), [1]);
    assert.deepEqual(ids('grace absentword'), []);
  },
);
check(
  'Title, alias, then exact lyric phrase outrank scattered lyric words',
  () => {
    assert.deepEqual(ids('amazing grace'), [1, 4, 5]);
    assert.deepEqual(ids('wonderful love'), [2]);
    const ranked = new SongSearchIndex([
      song(1, { lyrics: 'The light shines with love' }),
      song(2, { lyrics: 'The light of love shines' }),
    ]);
    assert.deepEqual(
      ranked.search('light of love', []).map((h) => h.song.songId),
      [2],
    );
    assert.deepEqual(
      ranked.search('light love', [], 'words').map((h) => h.song.songId),
      [1, 2],
    );
    const phrase = new SongSearchIndex([
      song(1, { lyrics: 'Grace fills the heart with amazing love' }),
      song(2, { lyrics: 'Amazing grace carries me' }),
    ]);
    assert.deepEqual(
      phrase.search('amazing grace', [], 'words').map((h) => h.song.songId),
      [2, 1],
    );
  },
);
check('Numeric searches remain exact across core and optional books', () => {
  assert.deepEqual(ids('12'), [1, 2]);
  assert.deepEqual(ids('012', [3]), [1, 2, 3]);
  assert.deepEqual(ids('1'), []);
});
check(
  'Core books always included; optional books toggle for every search mode',
  () => {
    assert.equal(ids('amazing grace').includes(3), false);
    assert.equal(ids('amazing grace', [3]).includes(3), true);
    assert.equal(ids('', []).length, 7);
    assert.equal(ids('', [3]).length, 8);
  },
);
check(
  'Case, accents, punctuation, apostrophes and SongLib line separators normalize',
  () => {
    assert.deepEqual(ids('yesu furaha'), [6]);
    assert.deepEqual(ids('CAFE'), [7]);
    assert.deepEqual(ids('ill ngombe'), [7]);
    assert.deepEqual(ids('AMAZING, GRACE!'), [1, 4, 5]);
  },
);
check('Final partial word matches while earlier words remain complete', () => {
  assert.deepEqual(ids('grace wr'), [1, 2]);
  assert.equal(ids('grace saved').includes(8), false);
  assert.deepEqual(ids('zzzzzz'), []);
});
check('Heading matches do not add lyric excerpts; lyric-only hits do', () => {
  assert.equal(index.search('amazing grace', [])[0].lyricsMatch, false);
  assert.equal(index.search('amazing grace', [])[2].lyricsMatch, true);
  const parts = index.excerpt(1, 'wretch saved');
  assert.deepEqual(
    parts.filter((p) => p.match).map((p) => p.text),
    ['saved', 'wretch'],
  );
  assert.match(parts.map((p) => p.text).join(''), /saved a wretch/);
});
check(
  'Excerpt preserves accents/apostrophes and returns safe plain text',
  () => {
    assert.deepEqual(
      index
        .excerpt(7, 'cafe')
        .filter((p) => p.match)
        .map((p) => p.text),
      ['café'],
    );
    assert.deepEqual(
      index
        .excerpt(7, 'ill')
        .filter((p) => p.match)
        .map((p) => p.text),
      ["I'll"],
    );
    const unsafe = new SongSearchIndex([
      song(1, { lyrics: '<img src=x onerror=alert(1)> grace' }),
    ]);
    const parts = unsafe.excerpt(1, 'grace');
    assert.equal(
      parts.map((p) => p.text).join(''),
      '<img src=x onerror=alert(1)> grace',
    );
    assert.deepEqual(
      parts.filter((p) => p.match),
      [{ text: 'grace', match: true }],
    );
  },
);
check('Repeated queries do not mutate catalogue data or index results', () => {
  const before = JSON.stringify(songs);
  const result = ids('grace saved');
  for (let i = 0; i < 30; i++) assert.deepEqual(ids('grace saved'), result);
  assert.equal(JSON.stringify(songs), before);
});
check(
  'Shared service reuses index through typing, key/profile changes and book filtering',
  () => {
    const service = new CatalogueService();
    service.source.set(Object.fromEntries(songs.map((s) => [s.songId, s])));
    const cached = service.searchIndex();
    const fetchBefore = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error('Search must not fetch');
    }) as typeof fetch;
    try {
      cached.search('wretch grace', []);
      service.keys.set({ leader: { '1': 'D' } });
      service.selectedLeader.set('leader');
      service.enabledBooks.set([1, 2, 3]);
      assert.strictEqual(service.searchIndex(), cached);
      service.searchIndex().search('grace', service.enabledBooks());
    } finally {
      globalThis.fetch = fetchBefore;
    }
  },
);
check(
  'Local edits, upstream corrections and newly imported songs refresh the index',
  () => {
    const service = new CatalogueService();
    service.source.set({ 1: songs[0] });
    const original = service.searchIndex();
    service.overrides.set({
      1: { lyrics: 'Locally edited hallelujah', title: 'Local song' },
    });
    assert.notStrictEqual(service.searchIndex(), original);
    assert.equal(service.searchIndex().search('wretch', []).length, 0);
    assert.equal(service.searchIndex().search('hallelujah', []).length, 1);
    service.source.set({
      1: { ...songs[0], lyrics: 'Source correction' },
      6: songs[5],
    });
    assert.equal(service.searchIndex().search('hallelujah', []).length, 1);
    assert.equal(
      service.searchIndex().search('yesu furaha', [], 'words').length,
      1,
    );
    service.overrides.set({});
    assert.equal(service.searchIndex().search('hallelujah', []).length, 0);
    assert.equal(
      service.searchIndex().search('source correction', []).length,
      1,
    );
  },
);

if (process.argv.includes('--benchmark')) {
  // Synthetic workload, not a claim about phone performance or actual catalogue size.
  const corpus = Array.from({ length: 10000 }, (_, i) =>
    song(i + 1, {
      book: (i % 24) + 1,
      title: `Hymn ${i + 1}`,
      songNo: Math.floor(i / 24) + 1,
      lyrics: (songs[i % songs.length].lyrics + '\n').repeat(12),
    }),
  );
  const start = performance.now();
  const large = new SongSearchIndex(corpus);
  const buildMs = performance.now() - start;
  const queries = [
    'wretch grace saved',
    'amazing grace',
    'yesu furaha',
    'grace wr',
    '123',
    'grace',
    'missing word',
  ];
  const books = Array.from({ length: 24 }, (_, i) => i + 1);
  const timings: number[] = [];
  for (let i = 0; i < 140; i++) {
    const query = queries[i % queries.length],
      t = performance.now();
    const hits = large.search(query, books);
    for (const hit of hits.slice(0, 40))
      if (hit.lyricsMatch) large.excerpt(hit.song.songId, query);
    if (i >= 14) timings.push(performance.now() - t);
  }
  timings.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      syntheticSongs: corpus.length,
      indexBuildMs: +buildMs.toFixed(1),
      searchAnd40ExcerptsMedianMs:
        +timings[Math.floor(timings.length / 2)].toFixed(2),
      p95Ms: +timings[Math.floor(timings.length * 0.95)].toFixed(2),
    }),
  );
}
console.log(`${checks} lyrics search regression checks passed`);
