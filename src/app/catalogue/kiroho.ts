import { CatalogueBook, CatalogueSong, parseLyrics } from './catalogue-model';

// A separate room book. SongLib book IDs are positive, Custom Additions is -1.
// These song IDs are safe JS integers, outside the 32-bit Firebase index range.
export const KIROHO: CatalogueBook = {
  bookId: -2, title: 'Nyimbo Cia Kiroho', subTitle: 'Kikuyu',
};
const base = 4_640_000_000;
export const reservedForKiroho = (id: number) => id > base && id <= base + 464;

export async function readKiroho(file: File): Promise<CatalogueSong[]> {
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose a JSON file under 8 MB.');
  let input: unknown;
  try { input = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
  catch { throw new Error('Choose a valid UTF-8 JSON songbook.'); }
  const list = Array.isArray(input) ? input :
    input && typeof input === 'object' && 'songs' in input ? input.songs : null;
  if (!Array.isArray(list) || !list.length || list.length > 464)
    throw new Error('Expected 1–464 songs in the Nyimbo Cia Kiroho file.');
  const seen = new Set<number>();
  return list.map((row, index) => {
    const value = row?.songNo ?? row?.number;
    const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
    if (!Number.isInteger(n) || n < 1 || n > 464)
      throw new Error('Invalid hymn number at entry ' + (index + 1) + '.');
    if (seen.has(n)) throw new Error('Duplicate hymn number: ' + n);
    seen.add(n);
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const lyrics = typeof row.lyrics === 'string'
      ? row.lyrics.replace(/\r\n?/g,'\n').trim() : '';
    if (!title || title.length > 250 || lyrics.length > 50000 ||
        !parseLyrics(lyrics).some(part => part.text.trim()))
      throw new Error('Check the title and lyrics of hymn ' + n + '.');
    return {songId:base+n, book:KIROHO.bookId, songNo:n, title, lyrics, alias:''};
  });
}
