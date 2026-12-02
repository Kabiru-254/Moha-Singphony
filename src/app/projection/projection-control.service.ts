import { ProjectionViewService } from './projection-view.service';
import { projectionState } from './projection-state';
import { Injectable, signal } from '@angular/core';
import { MessageService } from '../services/message.service';
import { SongService } from '../services/song.service';
import { RealtimeSyncService } from '../services/realtime-sync.service';
import {
  projectionSlides,
  ProjectionOptions,
  ProjectionSlide,
} from './projection-model';
import { ProjectionAction } from './projection-reducer';

export function projectionShortcut(
  event: KeyboardEvent,
): 'next' | 'previous' | 'blank' | null {
  if (
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey
  )
    return null;
  const target = event.target as HTMLElement | null;
  if (
    target?.closest?.(
      'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="dialog"]',
    )
  )
    return null;
  if (event.key === ' ' && target?.closest?.('button,a')) return null;
  if (
    event.key === 'ArrowRight' ||
    event.key === 'PageDown' ||
    event.key === ' '
  )
    return 'next';
  if (event.key === 'ArrowLeft' || event.key === 'PageUp') return 'previous';
  return event.key.toLowerCase() === 'b' ? 'blank' : null;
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
  private queue: { action: ProjectionAction; id: string; resolve: (ok: boolean) => void }[] = [];
  private draining = false;
  async send(action: ProjectionAction): Promise<boolean> {
    if (!this.realtime.canSend) {
      this.error.set('Wait for the service connection.');
      return false;
    }
    if (this.busy() && action.kind !== 'slide' && action.kind !== 'blank') return false;
    const id = this.view.stage(action);
    if (!id) {
      this.error.set('The song changed. Select a page from the current song.');
      return false;
    }
    this.busy.set(true);
    this.error.set('');
    const result = new Promise<boolean>((resolve) => this.queue.push({ action, id, resolve }));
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
          await this.realtime.project(item.action);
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
  move(direction: -1 | 1) {
    const slides = this.slides;
    const index = slides.findIndex(
      (s) => s.id === projectionState(this.view.live).projection?.id,
    );
    const next = index + direction;
    if (next >= 0 && next < slides.length) void this.show(slides[next]);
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
  key(event: KeyboardEvent) {
    if (document.querySelector('.cdk-overlay-pane')) return;
    const action = projectionShortcut(event);
    if (!action) return;
    event.preventDefault();
    if (action === 'blank') this.blank();
    else this.move(action === 'next' ? 1 : -1);
  }
}
