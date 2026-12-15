import { parseLyrics } from '../catalogue/catalogue-model';
import type { Song } from '../services/message.service';
import { SUBTITLE_ADVANCES } from './subtitle-font';
export type ProjectionLayout = 'full' | 'subtitles';
export type ProjectionBackground = 'dark' | 'light' | 'green' | 'blue' | 'transparent';
export type IdleMode = 'standby' | 'blank' | 'welcome';
export interface ProjectionOptions {
  idle?: IdleMode;
  welcome?: string;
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
    ...(value?.idle === 'blank' || value?.idle === 'welcome'
      ? { idle: value.idle } : {}),
    ...(typeof value?.welcome === 'string' && value.welcome.trim()
      ? { welcome: value.welcome.trim().slice(0, 100) } : {}),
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
const normal = (text: string) =>
  text.trim().toLowerCase().replace(/[:.]$/, '');

type LyricBlock = ReturnType<typeof parseLyrics>[number];

export interface SongSequenceEntry {
  id: string;
  block: LyricBlock;
}

export function songSequence(
  song: Song | null,
): SongSequenceEntry[] {
  if (!song?.lyrics) return [];

  const blocks = parseLyrics(song.lyrics);

  if (Array.isArray(song.arrangement)) {
    const byId = new Map(
      blocks.map((block) => [block.id, block]),
    );

    const ids = new Set<string>();

    // Do not silently invent an order if references are invalid.
    if (
      song.arrangement.some((entry) => {
        const invalid =
          !entry.id ||
          ids.has(entry.id) ||
          !byId.has(entry.blockId);

        ids.add(entry.id);
        return invalid;
      })
    ) {
      return [];
    }

    return song.arrangement.map((entry) => ({
      id: entry.id,
      block: byId.get(entry.blockId)!,
    }));
  }

  const chorus = blocks.find((block) =>
    /^chorus\b/i.test(block.label),
  );

  const hasVerses = blocks.some((block) =>
    /^verse\b/i.test(block.label),
  );

  const ordered =
    chorus && hasVerses
      ? blocks
        .filter((block) => block.id !== chorus.id)
        .flatMap((block) =>
          /^verse\b/i.test(block.label)
            ? [block, chorus]
            : [block],
        )
      : blocks;

  // Preserve the existing default slide identities.
  return ordered.map((block, index) => ({
    id: `${index}_${block.id}`,
    block,
  }));
}

export function projectionSlides(
  song: Song | null,
  layout: ProjectionLayout = 'full',
): ProjectionSlide[] {
  if (!song) return [];

  return songSequence(song).flatMap((entry) => {
    const block = entry.block;

    const step =
      song.steps?.find(
        (item) => normal(item.label) === normal(block.label),
      ) ??
      song.steps?.find(
        (item) =>
          item.id === `songlib_${song.catalogueId}_${block.id}` &&
          !/^(verse|chorus)\b/i.test(item.label),
      );

    const pages =
      layout === 'subtitles'
        ? subtitlePages(block.text)
        : [{ text: block.text, wordOffset: 0 }];

    return pages.map((page, index) => ({
      id: `${entry.id}_${
        layout === 'full' ? '0' : 's' + index
      }`,
      stanzaId: entry.id,
      blockId: block.id,
      label: block.label,
      text: page.text,
      wordOffset: page.wordOffset,
      part: index + 1,
      parts: pages.length,
      stepId: step?.id ?? null,
    }));
  });
}

export interface ProjectionProgress {
  position: string;
  indicator: string;
  navigationLabel: string;
}

export function projectionProgress(
  song: Song | null,
  frame: ProjectionFrame | null | undefined,
  layout: ProjectionLayout = 'full',
): ProjectionProgress {
  const empty: ProjectionProgress = {
    position: '',
    indicator: '',
    navigationLabel: '',
  };

  if (!song || !frame) return empty;

  const slides = projectionSlides(song, layout);
  const pageIndex = slides.findIndex(
    (slide) => slide.id === frame.id,
  );

  if (pageIndex < 0) return empty;

  const sequence = songSequence(song);
  const currentSlide = slides[pageIndex];

  const sectionIndex = sequence.findIndex(
    (entry) => entry.id === currentSlide.stanzaId,
  );

  if (sectionIndex < 0) return empty;

  const label = sequence[sectionIndex].block.label;
  const following = sequence.slice(sectionIndex + 1);

  let position = label;

  if (/^chorus\b/i.test(label)) {
    const anotherChorus = following.some((entry) =>
      /^chorus\b/i.test(entry.block.label),
    );

    position = anotherChorus ? label : 'Final chorus';

    if (following.length) {
      position += ` · Next: ${following[0].block.label}`;
    }
  } else if (Array.isArray(song.arrangement)) {
    position =
      `${label} · Part ${sectionIndex + 1} of ${sequence.length}`;
  } else {
    const match = /^verse\s+(\d+)\s*[:.]?$/i.exec(label.trim());

    if (match) {
      const verses = new Set(
        sequence
          .map((entry) =>
            /^verse\s+(\d+)\s*[:.]?$/i.exec(
              entry.block.label.trim(),
            ),
          )
          .filter(
            (item): item is RegExpExecArray => item !== null,
          )
          .map((item) => Number(item[1])),
      );

      const sequential =
        verses.size > 0 &&
        [...verses].every(
          (number) => number >= 1 && number <= verses.size,
        );

      position = sequential
        ? `Verse ${Number(match[1])} of ${verses.size}`
        : label;
    }
  }

  const last = pageIndex === slides.length - 1;
  const first = pageIndex === 0;

  return {
    position,
    indicator: last ? '▲' : first ? '▼' : '▲ ▼',
    navigationLabel: last
      ? 'Last slide of this song'
      : first
        ? 'First slide; more slides follow'
        : 'Previous and next slides available',
  };
}
