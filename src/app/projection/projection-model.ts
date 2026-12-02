import { parseLyrics } from '../catalogue/catalogue-model';
import type { Song } from '../services/message.service';
import { SUBTITLE_ADVANCES } from './subtitle-font';
export type ProjectionLayout = 'full' | 'subtitles';
export type ProjectionBackground = 'dark' | 'light' | 'green' | 'blue' | 'transparent';
export interface ProjectionOptions {
  layout: ProjectionLayout;
  background: ProjectionBackground;
}
export const DEFAULT_PROJECTION: ProjectionOptions = {
  layout: 'full',
  background: 'dark',
};
export function projectionOptions(
  value?: Partial<ProjectionOptions> | null,
): ProjectionOptions {
  return {
    layout: value?.layout === 'subtitles' ? 'subtitles' : 'full',
    background: ['dark', 'light', 'green', 'blue', 'transparent'].includes(
      value?.background || '',
    )
      ? value!.background!
      : 'dark',
  };
}
export const OUTPUT_BACKGROUNDS: Record<ProjectionBackground, string> = {
  dark: '#000000',
  light: '#ffffff',
  green: '#00ff00',
  blue: '#0000ff',
  transparent: 'transparent',
};
export function subtitleWidth(text: string): number {
  return (
    [...text].reduce(
      (sum, char) =>
        sum + (SUBTITLE_ADVANCES[String(char.codePointAt(0))] ?? 1),
      0,
    ) * 60
  );
}
// Fixed 1920x1080 canvas, 60px bundled font, 1728px safe text width.
// Keep whole original lines; only wrap lines that exceed the frame.
export function subtitlePages(
  text: string,
): { text: string; wordOffset: number }[] {
  const lines: string[] = [];
  for (const original of text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)) {
    const words = original.split(/\s+/);
    while (words.length) {
      let end = 1;
      while (
        end < words.length &&
        subtitleWidth(words.slice(0, end + 1).join(' ')) <= 1728
      )
        end++;
      if (end < words.length) {
        for (let j = end; j >= Math.ceil(end * 0.65); j--) {
          if (/[,;:.!?]$/.test(words[j - 1])) {
            end = j;
            break;
          }
        }
      }
      lines.push(words.splice(0, end).join(' '));
    }
  }
  const pages: { text: string; wordOffset: number }[] = [];
  let wordOffset = 0;
  for (let i = 0; i < lines.length; i += 2) {
    const text = lines.slice(i, i + 2).join('\n');
    pages.push({ text, wordOffset });
    wordOffset += text.split(/\s+/).length;
  }
  return pages;
}
export interface ProjectionSlide {
  id: string;
  blockId: string;
  label: string;
  text: string;
  part: number;
  parts: number;
  stepId: string | null;
  stanzaId?: string;
  wordOffset?: number;
}
export interface ProjectionFrame extends ProjectionSlide {
  blank: boolean;
  resumeOffset?: number;
}
const normal = (text: string) => text.trim().toLowerCase().replace(/[:.]$/, '');
export function projectionSlides(
  song: Song | null,
  layout: ProjectionLayout = 'full',
): ProjectionSlide[] {
  if (!song?.lyrics) return [];
  const blocks = parseLyrics(song.lyrics);
  const chorus = blocks.find((b) => /^chorus\b/i.test(b.label));
  const hasVerses = blocks.some((b) => /^verse\b/i.test(b.label));
  const ordered =
    chorus && hasVerses
      ? blocks
          .filter((b) => b.id !== chorus.id)
          .flatMap((b) => (/^verse\b/i.test(b.label) ? [b, chorus] : [b]))
      : blocks;
  return ordered.flatMap((block, occurrence) => {
    const step =
      song.steps?.find((s) => normal(s.label) === normal(block.label)) ??
      song.steps?.find(
        (s) =>
          s.id === `songlib_${song.catalogueId}_${block.id}` &&
          !/^(verse|chorus)\b/i.test(s.label),
      );
    const pages =
      layout === 'subtitles'
        ? subtitlePages(block.text)
        : [{ text: block.text, wordOffset: 0 }];
    return pages.map((page, i) => ({
      id: `${occurrence}_${block.id}_${layout === 'full' ? '0' : 's' + i}`,
      stanzaId: `${occurrence}_${block.id}`,
      blockId: block.id,
      label: block.label,
      text: page.text,
      wordOffset: page.wordOffset,
      part: i + 1,
      parts: pages.length,
      stepId: step?.id ?? null,
    }));
  });
}
