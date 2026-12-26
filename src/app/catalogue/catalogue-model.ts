export interface CatalogueBook {
  bookId: number;
  title: string;
  subTitle: string;
}
export interface CatalogueSong {
  songId: number;
  book: number;
  songNo: number;
  title: string;
  alias: string;
  lyrics: string;
  sourceUpdated?: string;
  // Author or copyright line, for library songbooks that supply one.
  credit?: string;
}
export interface LyricBlock {
  id: string;
  label: string;
  text: string;
}
export interface SongOverride {
  title?: string;
  lyrics?: string;
  notes?: string;
}
export interface LeaderProfile {
  id: string;
  name: string;
}
// SongLib assigns positive song IDs. Room-local songs use -songNo.
export const CUSTOM_BOOK: CatalogueBook = {
  bookId: -1, title: 'Custom Additions', subTitle: '',
};
export const CORE_BOOKS = [1, 2, CUSTOM_BOOK.bookId];
export function parseLyrics(content: string): LyricBlock[] {
  let verse = 0,
    chorus = 0;
  return content
    .replace(/\r\n?/g, '\n')
    .split(/#{2,}|\n\s*\n/)
    .map((s) => s.replace(/#/g, '\n').trim())
    .filter(Boolean)
    .map((text, i) => {
      const lines = text.split('\n');
      const heading = lines[0].trim();
      let label: string;
      if (/^(chorus|refrain|kiitikio)\s*[:.]?$/i.test(heading)) {
        label = ++chorus === 1 ? 'Chorus' : `Chorus ${chorus}`;
        lines.shift();
        text = lines.join('\n').trim();
      } else if (/^(verse\s+\d+|bridge|intro|outro)\s*[:.]?$/i.test(heading)) {
        label = heading.replace(/[:.]$/, '');
        lines.shift();
        text = lines.join('\n').trim();
      } else label = `Verse ${++verse}`;
      return { id: `lyric_${i}`, label, text };
    });
}
export function effectiveSong(
  source: CatalogueSong,
  override?: SongOverride,
): CatalogueSong {
  return {
    ...source,
    title: override?.title ?? source.title,
    lyrics: override?.lyrics ?? source.lyrics,
  };
}
export { searchSongs } from './song-search';
export function readSourceSong(raw: any): CatalogueSong {
  if (
    !Number.isInteger(raw?.songId) ||
    raw.songId <= 0 ||
    !Number.isInteger(raw.book) ||
    !Number.isInteger(raw.songNo) ||
    typeof raw.title !== 'string'
  )
    throw new Error(
      'SongLib returned an invalid song. The import was not saved.',
    );
  return {
    songId: raw.songId,
    book: raw.book,
    songNo: raw.songNo,
    title: raw.title,
    alias: typeof raw.alias === 'string' ? raw.alias : '',
    lyrics: typeof raw.content === 'string' ? raw.content : '',
    sourceUpdated: raw.updated || raw.created || '',
  };
}
