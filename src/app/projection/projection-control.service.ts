import { ProjectionViewService } from './projection-view.service';
import {
  activeProjectionSelection,
  projectionState,
} from './projection-state';
import { Injectable, signal } from '@angular/core';
import { MessageService } from '../services/message.service';
import { SongService } from '../services/song.service';
import { RealtimeSyncService } from '../services/realtime-sync.service';
import {
  projectionSlides,
  ProjectionOptions,
  ProjectionSlide,
} from './projection-model';
import {
  ProjectionAction,
  canAdvanceProjection,
  nextProjectionEntry,
} from './projection-reducer';
export type ProjectionShortcut =
  | 'next'
  | 'previous'
  | 'blank'
  | 'chorus'
  | number;

export function projectionShortcut(
  event: KeyboardEvent,
): ProjectionShortcut | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }

  const target = event.target as HTMLElement | null;

  if (
    target?.isContentEditable ||
    target?.closest?.(
      [
        'input',
        'textarea',
        'select',
        '[contenteditable]:not([contenteditable="false"])',
        '[role="textbox"]',
        '[role="combobox"]',
        '[role="listbox"]',
        '[role="slider"]',
        '[role="spinbutton"]',
        '[role="menu"]',
        '[role="dialog"]',
        'dialog',
        '[data-projection-shortcuts="off"]',
      ].join(','),
    )
  ) {
    return null;
  }

  // Space must retain normal activation behaviour on controls.
  if (
    event.key === ' ' &&
    target?.closest?.(
      'button,a,summary,[role="button"],[role="checkbox"],[role="switch"]',
    )
  ) {
    return null;
  }

  if (
    event.key === 'ArrowRight' ||
    event.key === 'PageDown' ||
    event.key === ' '
  ) {
    return 'next';
  }

  if (
    event.key === 'ArrowLeft' ||
    event.key === 'PageUp'
  ) {
    return 'previous';
  }

  if (/^[1-9]$/.test(event.key)) {
    return Number(event.key);
  }

  if (event.key.toLowerCase() === 'c') return 'chorus';
  if (event.key.toLowerCase() === 'b') return 'blank';

  return null;
}

@Injectable({ providedIn: 'root' })
export class ProjectionControlService {
  readonly busy = signal(false);
  readonly error = signal('');
  constructor(
    private messages: MessageService,
    private songs: SongService,
    public realtime: RealtimeSyncService,
    public view: ProjectionViewService,
  ) {}
  get slides() {
    return projectionSlides(
      projectionState(this.view.live).song,
      this.view.live.projectionOptions?.layout,
    );
  }
  get nextEntry() {
    return nextProjectionEntry(this.view.live);
  }

  get canMoveNext(): boolean {
    const live = this.view.live;
    const state = projectionState(live);

    if (!this.realtime.canSend || live.ended) return false;

    if (!state.isPrayer && state.playbackId) {
      const slides = this.slides;

      const index = slides.findIndex(
        (slide) => slide.id === state.projection?.id,
      );

      if (index + 1 < slides.length) return true;
    }

    return canAdvanceProjection(live);
  }

  get nextLabel(): string {
    const live = this.view.live;
    const state = projectionState(live);
    const slides = this.slides;

    const index = slides.findIndex(
      (slide) => slide.id === state.projection?.id,
    );

    if (!state.isPrayer && index + 1 < slides.length) {
      return index < 0 ? 'Project song' : 'Next →';
    }

    if (canAdvanceProjection(live)) {
      const next = nextProjectionEntry(live)!;

      if (next.kind === 'prayer') return 'Begin prayer';

      return state.isPrayer
        ? `Start ${next.title}`
        : `Next song · ${next.title}`;
    }

    return live.setlist.id &&
    !activeProjectionSelection(live)
      ? 'End of setlist'
      : 'End of song';
  }

  projectLeaderSong(): Promise<boolean> {
    const live = this.view.live;
    const state = projectionState(live);

    return this.send({
      kind: 'follow',
      playbackId: state.playbackId || '',
      leaderPlaybackId: live.current.playbackId || '',
    });
  }

  private advanceSetlist(): void {
    const live = this.view.live;

    if (!canAdvanceProjection(live)) {
      return;
    }

    const next = nextProjectionEntry(live);
    if (!next || !live.activeEntryId) return;

    void this.send({
      kind: 'advance',
      playbackId: live.current.playbackId || '',
      setlistId: live.setlist.id,
      fromEntryId: live.activeEntryId,
      fromSlideId: live.current.projection?.id || null,
      nextEntryId: next.entryId,
      nextPlaybackId: crypto.randomUUID(),
    });
  }
  private queue: {
    action: ProjectionAction;
    id: string;
    queuedAt: number;
    resolve: (ok: boolean) => void;
  }[] = [];

  private draining = false;
  async send(action: ProjectionAction): Promise<boolean> {
    if (!this.realtime.canSend) {
      this.error.set('Wait for the service connection.');
      return false;
    }
    const navigationAction =
      action.kind === 'slide' ||
      action.kind === 'blank' ||
      action.kind === 'advance';

    if (this.busy() && !navigationAction) {
      return false;
    }
    const id = this.view.stage(action);
    if (!id) {
      this.error.set('The song changed. Select a page from the current song.');
      return false;
    }
    this.busy.set(true);
    this.error.set('');
    const result = new Promise<boolean>((resolve) => {
      this.queue.push({
        action,
        id,
        queuedAt: performance.now(),
        resolve,
      });
    });
    void this.drain();
    return result;
  }
  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length) {
        const item = this.queue.shift()!;
        try {
          const startedAt = performance.now();
            const queueWaitMs = startedAt - item.queuedAt;

            await this.realtime.project(item.action);

            const finishedAt = performance.now();

            try {
              if (sessionStorage.getItem('musify:projection-timing') === '1') {
                console.table([
                  {
                    action: item.action.kind,
                    'Waiting in queue (ms)': Math.round(queueWaitMs),
                    'realtime.project() (ms)': Math.round(
                      finishedAt - startedAt,
                    ),
                    'Total (ms)': Math.round(
                      finishedAt - item.queuedAt,
                    ),
                    'Updates still waiting': this.queue.length,
                  },
                ]);
              }
            } catch {
              // Diagnostics must never interrupt projection.
            }
          this.view.settle(item.id, true);
          item.resolve(true);
        } catch (e) {
          this.view.cancel();
          this.error.set(e instanceof Error ? e.message : 'Projection could not update.');
          item.resolve(false);
          this.queue.splice(0).forEach((entry) => entry.resolve(false));
        }
      }
    } finally { this.draining = false; this.busy.set(false); }
  }
  show(slide: ProjectionSlide) {
    const state = projectionState(this.view.live);
    if (!state.playbackId || state.isPrayer) return Promise.resolve(false);
    return this.send({
      kind: 'slide',
      playbackId: state.playbackId,
      slideId: slide.id,
    });
  }
  move(direction: -1 | 1): void {
    const live = this.view.live;
    const state = projectionState(live);

    if (state.isPrayer) {
      if (direction === 1) this.advanceSetlist();
      return;
    }

    const slides = this.slides;

    const index = slides.findIndex(
      (slide) => slide.id === state.projection?.id,
    );

    const next = index + direction;

    if (next >= 0 && next < slides.length) {
      void this.show(slides[next]);
      return;
    }

    if (direction === 1) {
      this.advanceSetlist();
    }
  }
  blank() {
    const state = projectionState(this.view.live);
    if (state.playbackId && state.projection)
      void this.send({
        kind: 'blank',
        playbackId: state.playbackId,
        blank: !state.projection.blank,
      });
  }
  options(options: ProjectionOptions) {
    return this.send({
      kind: 'options',
      playbackId: projectionState(this.view.live).playbackId || '',
      options,
    });
  }
  key(event: KeyboardEvent): void {
    if (
      document.querySelector(
        '.cdk-overlay-pane, dialog[open], [aria-modal="true"]',
      )
    ) {
      return;
    }

    const action = projectionShortcut(event);

    if (action === null) return;

    if (typeof action === 'number' || action === 'chorus') {
      const slide =
        typeof action === 'number'
          ? this.verseSlide(action)
          : this.chorusSlide();

      // A missing verse or chorus does nothing.
      if (!slide) return;

      event.preventDefault();
      void this.show(slide);
      return;
    }

    event.preventDefault();

    if (action === 'blank') {
      this.blank();
    } else {
      this.move(action === 'next' ? 1 : -1);
    }
  }

  private verseSlide(
    number: number,
  ): ProjectionSlide | undefined {
    const slides = this.slides;

    const currentIndex = slides.findIndex(
      (slide) =>
        slide.id === projectionState(this.view.live).projection?.id,
    );

    const current = slides[currentIndex];

    const matches = slides.filter((slide) => {
      const match = /^verse\s+(\d+)\s*[:.]?$/i.exec(
        slide.label.trim(),
      );

      return (
        slide.part === 1 &&
        !!match &&
        Number(match[1]) === number
      );
    });

    if (!matches.length) return undefined;

    // Pressing the current verse number restarts that occurrence.
    const currentOccurrence = matches.find(
      (slide) =>
        !!current &&
        slide.stanzaId === current.stanzaId,
    );

    if (currentOccurrence) return currentOccurrence;

    // Prefer the next occurrence in the configured arrangement.
    return (
      matches.find(
        (slide) => slides.indexOf(slide) > currentIndex,
      ) ?? matches[0]
    );
  }

  private chorusSlide(): ProjectionSlide | undefined {
    const slides = this.slides;

    const currentIndex = slides.findIndex(
      (slide) =>
        slide.id === projectionState(this.view.live).projection?.id,
    );

    const current = slides[currentIndex];

    // If already in a chorus, restart that chorus's first page.
    if (current && /^chorus\b/i.test(current.label)) {
      return slides.find(
        (slide) =>
          slide.part === 1 &&
          (
            slide.stanzaId
              ? slide.stanzaId === current.stanzaId
              : slide.blockId === current.blockId
          ),
      );
    }

    // Prefer the chorus following the current verse.
    return (
      slides.find(
        (slide, index) =>
          index > currentIndex &&
          slide.part === 1 &&
          /^chorus\b/i.test(slide.label),
      ) ??
      slides.find(
        (slide) =>
          slide.part === 1 &&
          /^chorus\b/i.test(slide.label),
      )
    );
  }
}
