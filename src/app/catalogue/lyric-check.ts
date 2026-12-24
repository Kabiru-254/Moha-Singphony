import { CatalogueSong, parseLyrics } from './catalogue-model';
import { projectionSlides } from '../projection/projection-model';
import type { Song } from '../services/message.service';

// Use the same conversion for the picker, preview and catalogue diagnostics.
export function catalogueEntry(song: CatalogueSong, bookTitle: string, key = '', notes = ''): Song {
  const blocks = parseLyrics(song.lyrics || '');
  return {
    id: song.songId, catalogueId: song.songId, bookId: song.book,
    songNo: song.songNo, bookTitle, title: song.title, lyrics: song.lyrics,
    keys: key ? [key] : [], tempo: 0, notes, kind: 'song',
    structure: blocks.map(b => b.label),
    steps: blocks.map(b => ({
      id: `songlib_${song.songId}_${b.id}`, label: b.label,
      instruction: '', keyAction: 'keep',
    })),
  };
}

export interface LyricCheck {
  status: 'missing' | 'blocked' | 'review' | 'ready';
  reason: string;
  full: number;
  subtitles: number;
}

const empty = (text?: string) => !text?.replace(/[\s#\u200B-\u200D\uFEFF]/g, '');

export function checkLyrics(song: CatalogueSong, original?: CatalogueSong): LyricCheck {
  const result = (status: LyricCheck['status'], reason: string, full=0, subtitles=0) =>
    ({ status, reason, full, subtitles });
  if (empty(song.lyrics)) {
    if (original && !empty(original.lyrics))
      return result('missing', 'A local edit cleared the lyrics. The imported song has text.');
    return result('missing', song.lyrics?.trim()
      ? 'Only line separators or invisible characters were found.'
      : 'This song has no lyrics saved.');
  }
  if (song.lyrics.length > 50000)
    return result('blocked', 'Lyrics exceed the 50,000-character projection limit.');
  if (!song.title?.trim()) return result('blocked', 'Add a title before projecting.');
  try {
    const blocks = parseLyrics(song.lyrics);
    if (!blocks.some(b => !empty(b.text)))
      return result('blocked', 'There are section headings but no lines to sing.');
    const entry = catalogueEntry(song, '');
    const full = projectionSlides(entry, 'full');
    const subtitles = projectionSlides(entry, 'subtitles');
    if (!full.length || !subtitles.length)
      return result('blocked', !full.length ? 'No full slides generated.' : 'No subtitle slides generated.');
    const blank = full.find(slide => empty(slide.text));
    if (blank) return result('review', blank.label + ' creates an empty slide. Add lyrics or remove its heading.',
      full.length, subtitles.length);
    if (subtitles.some(slide => empty(slide.text)))
      return result('review', 'An empty subtitle was generated. Check line breaks.',full.length,subtitles.length);
    return result('ready', 'Ready', full.length, subtitles.length);
  } catch {
    return result('blocked', 'Could not build slides. Check the saved text and section labels.');
  }
}
