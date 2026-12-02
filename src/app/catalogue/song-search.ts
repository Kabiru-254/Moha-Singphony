import { CORE_BOOKS, type CatalogueSong } from './catalogue-model';

export interface SearchHit {
  song: CatalogueSong;
  lyricsMatch: boolean;
}
export interface SearchExcerptPart {
  text: string;
  match: boolean;
}
interface Document {
  song: CatalogueSong;
  title: string;
  alias: string;
  lyrics: string;
  lyricText: string;
  headingWords: Set<string>;
}

// Apostrophes stay inside words; punctuation, SongLib separators and line
// breaks become spaces. Use the same normalization for documents and queries.
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
function words(text: string): string[] {
  return text ? text.split(' ') : [];
}
function compareSongs(a: CatalogueSong, b: CatalogueSong): number {
  return a.book - b.book || a.songNo - b.songNo || a.songId - b.songId;
}
function queryParts(query: string) {
  const normalized = normalizeSearch(query);
  const tokens = words(normalized);
  const last = tokens.at(-1) || '';
  // A final partial word supports search-as-you-type. Single letters stay
  // exact so queries ending in "a" or "I" don't match almost everything.
  return {
    normalized,
    tokens: [...new Set(tokens)],
    prefix: last.length > 1 ? last : '',
  };
}
function hasWord(set: Set<string>, term: string, prefix: string): boolean {
  return (
    set.has(term) ||
    (term === prefix && [...set].some((w) => w.startsWith(term)))
  );
}
function hasPhrase(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${phrase} `);
}

/** Browser-only inverted index. Construct once per effective catalogue change,
 * not once per search. No database, HTTP or Angular dependencies. */
export class SongSearchIndex {
  private readonly documents: Document[];
  private readonly postings = new Map<string, Set<number>>();
  private readonly numbers = new Map<number, number[]>();
  private readonly byId = new Map<number, Document>();
  private readonly vocabulary: string[];

  constructor(songs: readonly CatalogueSong[]) {
    this.documents = [...songs].sort(compareSongs).map((song, id) => {
      const title = normalizeSearch(song.title);
      const alias = normalizeSearch(song.alias);
      const lyricText = song.lyrics
        .replace(/#/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();
      const lyrics = normalizeSearch(lyricText);
      const headingWords = new Set(
        words(`${title} ${alias}`.trim()).filter(Boolean),
      );
      const terms = new Set([...headingWords, ...words(lyrics)]);
      for (const term of terms) {
        let posting = this.postings.get(term);
        if (!posting) this.postings.set(term, (posting = new Set()));
        posting.add(id);
      }
      const numbered = this.numbers.get(song.songNo) || [];
      numbered.push(id);
      this.numbers.set(song.songNo, numbered);
      const doc = { song, title, alias, lyrics, lyricText, headingWords };
      this.byId.set(song.songId, doc);
      return doc;
    });
    this.vocabulary = [...this.postings.keys()].sort();
  }

  search(query: string, enabled: readonly number[], mode: 'phrase' | 'words' = 'phrase'): SearchHit[] {
    const books = new Set([...CORE_BOOKS, ...enabled]);
    const { normalized, tokens, prefix } = queryParts(query);
    if (!normalized)
      return this.documents
        .filter((d) => books.has(d.song.book))
        .map((d) => ({ song: d.song, lyricsMatch: false }));
    if (/^\d+$/.test(query.trim())) {
      return (this.numbers.get(Number(query.trim())) || [])
        .map((id) => this.documents[id])
        .filter((d) => books.has(d.song.book))
        .map((d) => ({ song: d.song, lyricsMatch: false }));
    }
    const postings = tokens
      .map((term) => this.lookup(term, term === prefix))
      .sort((a, b) => a.size - b.size);
    if (!postings[0]?.size) return [];
    const hits: (SearchHit & { rank: number })[] = [];
    for (const id of postings[0]) {
      if (!postings.every((posting) => posting.has(id))) continue;
      const doc = this.documents[id];
      if (!books.has(doc.song.book)) continue;
      // Multiple words mean a phrase by default, including a partially typed
      // final word. Do not match words scattered across verses or fields.
      const phraseMatch = (text: string) => (` ${text} `).includes(` ${normalized}${prefix ? '' : ' '}`);
      if (mode === 'phrase' && tokens.length > 1 &&
          ![doc.title, doc.alias, doc.lyrics].some(phraseMatch)) continue;
      const headingMatch = tokens.every((t) =>
        hasWord(doc.headingWords, t, prefix),
      );
      const rank =
        doc.title === normalized
          ? 7
          : doc.alias === normalized
            ? 6
            : hasPhrase(doc.title, normalized)
              ? 5
              : hasPhrase(doc.alias, normalized)
                ? 4
                : headingMatch
                  ? 3
                  : hasPhrase(doc.lyrics, normalized)
                    ? 2
                    : 1;
      hits.push({ song: doc.song, lyricsMatch: !headingMatch, rank });
    }
    return hits.sort((a, b) => b.rank - a.rank || compareSongs(a.song, b.song));
  }

  private lookup(term: string, allowPrefix: boolean): Set<number> {
    if (!allowPrefix) return this.postings.get(term) || new Set();
    // Binary search the vocabulary, then visit only words with this prefix.
    let low = 0,
      high = this.vocabulary.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.vocabulary[middle] < term) low = middle + 1;
      else high = middle;
    }
    const matches = new Set<number>();
    for (
      let i = low;
      i < this.vocabulary.length && this.vocabulary[i].startsWith(term);
      i++
    )
      for (const id of this.postings.get(this.vocabulary[i])!) matches.add(id);
    return matches;
  }

  /** Only called for the visible page. Return plain text segments, never HTML. */
  excerpt(songId: number, query: string): SearchExcerptPart[] {
    const text = this.byId.get(songId)?.lyricText || '';
    const { tokens, prefix } = queryParts(query);
    const terms = new Set(tokens);
    const matches: { start: number; end: number; word: string }[] = [];
    for (const token of text.matchAll(
      /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu,
    )) {
      const word = normalizeSearch(token[0]);
      if (terms.has(word) || (!!prefix && word.startsWith(prefix)))
        matches.push({
          start: token.index!,
          end: token.index! + token[0].length,
          word,
        });
    }
    if (!matches.length) return [];
    // Prefer a small passage containing several query words over an isolated hit.
    let best = matches[0].start,
      bestScore = 0;
    for (let i = 0; i < matches.length; i++) {
      const found = new Set<string>();
      for (
        let j = i;
        j < matches.length && matches[j].end - matches[i].start <= 160;
        j++
      )
        found.add(matches[j].word);
      if (found.size > bestScore) {
        bestScore = found.size;
        best = matches[i].start;
      }
    }
    let start = Math.max(0, best - 25),
      end = Math.min(text.length, start + 185);
    while (start > 0 && text[start - 1] !== ' ') start--;
    while (end < text.length && text[end] !== ' ') end++;
    const parts: SearchExcerptPart[] = [];
    if (start) parts.push({ text: '…', match: false });
    let cursor = start;
    for (const hit of matches) {
      if (hit.start < start || hit.end > end) continue;
      if (cursor < hit.start)
        parts.push({ text: text.slice(cursor, hit.start), match: false });
      parts.push({ text: text.slice(hit.start, hit.end), match: true });
      cursor = hit.end;
    }
    if (cursor < end)
      parts.push({ text: text.slice(cursor, end), match: false });
    if (end < text.length) parts.push({ text: '…', match: false });
    return parts;
  }
}

// Compatibility for occasional callers; interactive pickers reuse the
// CatalogueService index instead of constructing an index for each query.
export function searchSongs(
  songs: CatalogueSong[],
  query: string,
  enabled: number[],
): CatalogueSong[] {
  return new SongSearchIndex(songs)
    .search(query, enabled)
    .map((hit) => hit.song);
}
