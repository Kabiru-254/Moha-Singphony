import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { combineLatest, Subscription } from 'rxjs';
import {
  CurrentSongState,
  MessageService,
} from '../../services/message.service';
import { SetlistSong, SongService } from '../../services/song.service';
import { RealtimeSyncService } from '../../services/realtime-sync.service';
import { CueInboxService } from '../../services/cue-inbox.service';
import { ViewportHeightDirective } from '../../shared/directives/viewport-height.directive';
import { FitDisplayDirective } from '../../shared/directives/fit-display.directive';
import {
  projectionProgress,
} from '../../projection/projection-model';
@Component({
  selector: 'app-musicians',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    ViewportHeightDirective,
    FitDisplayDirective,
  ],
  templateUrl: './musicians.component.html',
  styleUrl: './musicians.component.css',
})
export class MusiciansComponent implements OnInit, OnDestroy {
  currentSongState: CurrentSongState | null = null;
  nextSong: SetlistSong | null = null;
  remaining: number | null = null;
  fullscreenError = '';
  private subscriptions = new Subscription();
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    private messages: MessageService,
    public songs: SongService,
    public realtime: RealtimeSyncService,
    public inbox: CueInboxService,
  ) {}
  get currentPosition(): string {
    const state = this.currentSongState;

    if (!state?.song || state.isPrayer) return '';

    return projectionProgress(
      state.song,
      state.projection,
      this.songs.projectionOptions$.value.layout,
    ).position;
  }
  get wholeSongDirections(): string {
    const song = this.currentSongState?.song;
    if (!song) return '';

    const instructions = (song.steps ?? [])
      .filter((step) =>
        /^(whole|entire) song$/i.test(step.label.trim()),
      )
      .map((step) => step.instruction?.trim())
      .filter((text): text is string => !!text);

    return [...new Set(instructions)].join('\n');
  }

  get sectionDirections(): string {
    const state = this.currentSongState;

    if (!state?.song || state.isPrayer) return '';

    const step = state.song.steps?.find(
      (item) => item.id === state.activeStepId,
    );

    if (
      step &&
      !/^(whole|entire) song$/i.test(step.label.trim())
    ) {
      return step.instruction?.trim() || '';
    }

    const instruction = state.stepInstruction?.trim() || '';

    return instruction !== this.wholeSongDirections
      ? instruction
      : '';
  }

  get generalNotes(): string {
    const notes = this.currentSongState?.song?.notes?.trim() || '';

    return [...new Set(
      [notes, this.wholeSongDirections].filter(Boolean),
    )].join('\n');
  }
  ngOnInit(): void {
    this.subscriptions.add(
      combineLatest([
        this.messages.currentSong$,
        this.songs.broadcastSetlist$,
      ]).subscribe(([state]) => {
        this.currentSongState = state;
        this.nextSong = this.songs.getNextSong();
      }),
    );
    this.timer = setInterval(() => {
      const end = this.songs.endingAt$.value;
      this.remaining =
        end === null ? null : Math.max(0, Math.ceil((end - Date.now()) / 1000));
    }, 250);
  }
  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    if (this.timer) clearInterval(this.timer);
  }
  async fullscreen(): Promise<void> {
    try {
      this.fullscreenError = '';
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      this.fullscreenError =
        'Fullscreen unavailable. Use your browser’s fullscreen control.';
    }
  }
}
