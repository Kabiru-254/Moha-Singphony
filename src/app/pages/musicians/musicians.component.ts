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
  get visibleSteps() {
    return (this.currentSongState?.song?.steps ?? []).filter(
      (s) => !/^(whole|entire) song$/i.test(s.label.trim()),
    );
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
