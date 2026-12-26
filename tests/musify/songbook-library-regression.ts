import '@angular/compiler';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { CatalogueService } from '../../src/app/catalogue/catalogue.service';
import { catalogueEntry, checkLyrics } from '../../src/app/catalogue/lyric-check';
import { reservedForKiroho } from '../../src/app/catalogue/kiroho';
import {
  LibraryBook, libraryBookId, librarySongId, readLibraryBook, readLibraryIndex, reservedForLibrary,
} from '../../src/app/catalogue/songbook-library';

let checks = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  checks++;
  console.log('PASS', name);
}
const info: LibraryBook = {
  slot: 7, key: 'test-book', title: 'Test Book', subTitle: 'Nairobi', language: 'Swahili',
  group: 'Kenya', songs: 2, bytes: 100, rev: 'abcd1234', rights: 'ask-owner', source: '',
};
const file = () => ({
  format: 'musify-songbook', version: 1, key: 'test-book', songs: [
    { n: 1, t: 'Zawadi ya mbinguni', l: 'Verse 1\nZawadi ya mbinguni\n\nChorus\nAsante Bwana', a: 'Heavenly gift', c: 'A. Writer' },
    { n: 5, t: 'Pili', l: 'Verse 1\nWimbo wa pili' },
  ] as any[],
});
const index = (...books: any[]) => ({ format: 'musify-songbook-library', version: 1, books });

await check('A valid book becomes catalogue songs with fixed IDs and credit', () => {
  const [one, two] = readLibraryBook(file(), info);
  assert.equal(one.songId, 5_000_700_001);
  assert.equal(two.songId, 5_000_700_005);
  assert.equal(one.book, -107);
  assert.equal(one.credit, 'A. Writer');
  assert.equal('credit' in two, false);
});
await check('Library IDs never meet SongLib, custom or Kiroho IDs', () => {
  assert.equal(reservedForLibrary(librarySongId(1, 1)), true);
  assert.equal(reservedForLibrary(librarySongId(9_999, 99_999)), true);
  assert.equal(reservedForLibrary(4_640_000_464), false);
  assert.equal(reservedForLibrary(9_871), false);
  assert.equal(reservedForLibrary(-3), false);
  assert.equal(reservedForKiroho(librarySongId(1, 1)), false);
  assert.ok(Number.isSafeInteger(librarySongId(9_999, 99_999)));
  assert.ok(libraryBookId(1) < -2);
});
await check('Broken or partial books are refused', () => {
  const broken = (change: (f: any) => void) => {
    const f = file();
    change(f);
    assert.throws(() => readLibraryBook(f, info));
  };
  broken(f => f.songs.pop());
  broken(f => { f.key = 'other'; });
  broken(f => { f.songs[1].n = 1; });
  broken(f => { f.songs[0].l = '  '; });
  broken(f => { f.songs[0].n = 100_000; });
  assert.throws(() => readLibraryBook(null, info));
});
await check('The list refuses repeated slots, repeated keys and unsafe file names', () => {
  assert.equal(readLibraryIndex(index(info)).length, 1);
  assert.throws(() => readLibraryIndex(index(info, { ...info, key: 'two' })));
  assert.throws(() => readLibraryIndex(index(info, { ...info, slot: 8 })));
  assert.throws(() => readLibraryIndex(index({ ...info, key: '../config' })));
  assert.throws(() => readLibraryIndex({}));
});

const catalogue = new CatalogueService();
const book = { info, songs: readLibraryBook(file(), info) };
await check('A downloaded book is searchable and switched on', () => {
  catalogue.addLibraryBook(book);
  assert.ok(catalogue.enabledBooks().includes(-107));
  assert.ok(catalogue.availableBooks().some(b => b.title === 'Test Book'));
  const search = (q: string) => catalogue.searchIndex().search(q, catalogue.enabledBooks());
  assert.equal(search('asante bwana')[0].song.songId, 5_000_700_001);
  assert.equal(search('heavenly gift').length, 1);
  catalogue.toggleBook(-107, false);
  assert.equal(search('asante bwana').length, 0);
  catalogue.toggleBook(-107, true);
});
await check('Downloading again replaces the book without doubling songs', () => {
  catalogue.addLibraryBook(book);
  assert.equal(catalogue.songs().length, 2);
  assert.equal(catalogue.enabledBooks().filter(id => id === -107).length, 1);
});
await check('A local edit applies to a downloaded song', () => {
  catalogue.overrides.set({ 5000700001: { title: 'Zawadi' } });
  assert.equal(catalogue.songs().find(s => s.songId === 5_000_700_001)!.title, 'Zawadi');
  catalogue.overrides.set({});
});
await check('A setlist entry carries its own lyrics, so other devices do not need the book', () => {
  const entry = catalogueEntry(catalogue.songs()[0], 'Test Book', 'G');
  assert.match(entry.lyrics!, /Asante Bwana/);
  assert.equal(entry.bookTitle, 'Test Book');
  assert.equal(entry.steps!.length, 2);
});
await check('Removing a book removes its songs and its filter', () => {
  catalogue.removeLibraryBook('test-book', -107);
  assert.equal(catalogue.songs().length, 0);
  assert.equal(catalogue.enabledBooks().includes(-107), false);
});

// The test runner works in a temporary folder three levels below the project.
const folder = ['public/songbooks', '../../../public/songbooks'].map(p => resolve(p)).find(existsSync);
assert.ok(folder, 'public/songbooks is missing');
await check('Every shipped songbook loads and every song builds slides', () => {
  const read = (name: string) => JSON.parse(readFileSync(resolve(folder!, name), 'utf8'));
  const books = readLibraryIndex(read('index.json'));
  assert.deepEqual(
    readdirSync(folder!).filter(f => f !== 'index.json').sort(), books.map(b => b.key + '.json').sort(),
  );
  let songs = 0;
  for (const b of books)
    for (const song of readLibraryBook(read(b.key + '.json'), b)) {
      const result = checkLyrics(song);
      assert.equal(result.status, 'ready', `${b.key} ${song.songNo}: ${result.reason}`);
      songs++;
    }
  console.log(`     ${books.length} books, ${songs} songs`);
});
console.log(`${checks} songbook library checks passed.`);
