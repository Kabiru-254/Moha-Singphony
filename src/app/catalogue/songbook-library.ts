import type { CatalogueBook, CatalogueSong } from './catalogue-model';

// The library is a set of static files beside the app: songbooks/index.json
// lists the books and songbooks/<key>.json holds the songs of one book.
export interface LibraryBook {
  slot: number;
  key: string;
  title: string;
  subTitle: string;
  language: string;
  group: string;
  songs: number;
  bytes: number;
  rev: string;
  rights: string;
  source: string;
}
export interface StoredBook {
  info: LibraryBook;
  songs: CatalogueSong[];
}

// Keys and local edits are saved by song ID, so a book's slot and hymn numbers
// must never be reused for something else once the book has been published.
const ID_BASE = 5_000_000_000;
const SLOT_SIZE = 100_000;
const MAX_SLOT = 9_999;
export const libraryBookId = (slot: number) => -100 - slot;
export const librarySongId = (slot: number, number: number) =>
  ID_BASE + slot * SLOT_SIZE + number;
export const reservedForLibrary = (songId: number) =>
  songId >= ID_BASE && songId < ID_BASE + (MAX_SLOT + 1) * SLOT_SIZE;
export const libraryCatalogueBook = (info: LibraryBook): CatalogueBook => ({
  bookId: libraryBookId(info.slot), title: info.title, subTitle: info.subTitle,
});

const whole = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : '';

export function readLibraryIndex(raw: any): LibraryBook[] {
  if (raw?.format !== 'musify-songbook-library' || raw.version !== 1 || !Array.isArray(raw.books))
    throw new Error('The songbook list is not valid.');
  const slots = new Set<number>();
  const keys = new Set<string>();
  return raw.books.map((book: any): LibraryBook => {
    if (!whole(book?.slot, 1, MAX_SLOT) || !/^[a-z0-9-]{1,60}$/.test(book.key) ||
        !text(book.title, 120) || !whole(book.songs, 1, SLOT_SIZE - 1) ||
        !/^[a-z0-9]{4,64}$/.test(book.rev) || slots.has(book.slot) || keys.has(book.key))
      throw new Error('The songbook list has an invalid or repeated book.');
    slots.add(book.slot);
    keys.add(book.key);
    return {
      slot: book.slot, key: book.key, songs: book.songs, rev: book.rev,
      title: text(book.title, 120), subTitle: text(book.subTitle, 160),
      language: text(book.language, 80), group: text(book.group, 80) || 'Other',
      bytes: whole(book.bytes, 0, 1e9) ? book.bytes : 0,
      rights: text(book.rights, 40), source: text(book.source, 300),
    };
  });
}

// Reads a whole book or throws, so a broken download is never saved.
export function readLibraryBook(raw: any, info: LibraryBook): CatalogueSong[] {
  if (raw?.format !== 'musify-songbook' || raw.version !== 1 || raw.key !== info.key ||
      !Array.isArray(raw.songs) || raw.songs.length !== info.songs)
    throw new Error('The songbook file is incomplete. Try again.');
  const numbers = new Set<number>();
  return raw.songs.map((song: any): CatalogueSong => {
    if (!whole(song?.n, 1, SLOT_SIZE - 1) || numbers.has(song.n) ||
        !text(song.t, 180).trim() || !text(song.l, 50_000).trim())
      throw new Error('The songbook file has an invalid song.');
    numbers.add(song.n);
    const credit = text(song.c, 300);
    return {
      songId: librarySongId(info.slot, song.n), book: libraryBookId(info.slot),
      songNo: song.n, title: text(song.t, 180), alias: text(song.a, 180),
      lyrics: text(song.l, 50_000), ...(credit ? { credit } : {}),
    };
  });
}
