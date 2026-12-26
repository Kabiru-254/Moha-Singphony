import { RoomAccessComponent } from './access/room-access.component';
import { PwaService } from './services/pwa.service';
import { ProjectionDisplayService } from './projection/projection-display.service';
import { DialogModule } from '@angular/cdk/dialog';
import { CueInboxService } from './services/cue-inbox.service';
import { DisplayAwakeService } from './services/display-awake.service';


import { Component, effect, ElementRef, HostListener, OnDestroy, OnInit, viewChild } from '@angular/core';

import { Router, RouterOutlet } from '@angular/router';

import { distinctUntilChanged, Subscription } from 'rxjs';

import { RealtimeSyncService } from './services/realtime-sync.service';

import { SongService } from './services/song.service';
import { serverNow } from './services/server-clock';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, DialogModule, RoomAccessComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit, OnDestroy {
  title = 'MOHA-Singphony';
  get isProjectionOutput(): boolean {
    // Avoid flashing operator UI while the lazy output route is loading.
    const path = this.router.navigated ? this.router.url : location.pathname;
    return path.split(/[?#]/)[0].replace(/\/$/, '') === '/projection-output';
  }

  private readonly offlinePage =
    viewChild<ElementRef<HTMLDialogElement>>('offlinePage');

  private readonly subscriptions = new Subscription();

  private countdownTimer?: ReturnType<typeof setInterval>;

  private finishingService = false;
  private observedClosingCountdown = false;
  private navigatingHome = false;
  private destroyed = false;

  constructor(
    public readonly pwa: PwaService,
    public display: ProjectionDisplayService,
    public realtime: RealtimeSyncService,
    public inbox: CueInboxService,
    public awake: DisplayAwakeService,
    private songs: SongService,
    private router: Router,
  ) {
    effect(() => {
      const page = this.offlinePage()?.nativeElement;
      if (!page) return;
      if (this.realtime.controlsPaused()) {
        // Native modality also blocks CDK overlays rendered outside app-root.
        if (!page.open) page.showModal();
      } else if (page.open) {
        page.close();
      }
    });
  }

  @HostListener('window:offline')
  onOffline(): void {
    this.realtime.setDeviceOnline(false);
  }

  @HostListener('window:online')
  onOnline(): void {
    this.realtime.setDeviceOnline(true);
  }

  // Document-level shortcuts can still receive events from a modal, or
  // from a clean HDMI output window. Keep browser defaults (e.g. Tab,
  // activating Retry, or leaving a fullscreen presenter with Escape).
  private readonly pauseShortcuts = (event: KeyboardEvent): void => {
    if (this.realtime.controlsPaused()) {
      event.stopPropagation();
      return;
    }
    if (this.awake.standby() && !this.inbox.active() && !this.isProjectionOutput &&
        !this.display.presentingHere() && this.realtime.access.admitted()) {
      event.stopPropagation();
      if (['Enter', ' ', 'Escape'].includes(event.key)) {
        event.preventDefault();
        this.awake.standby.set(false);
      }
    }
  };

  async ngOnInit(): Promise<void> {
    window.addEventListener('keydown', this.pauseShortcuts, true);
    this.restoreTheme();
    void this.awake.enable();
    this.watchServiceEnding();

    await this.realtime.initFromConfig();

    if (this.destroyed) {
      return;
    }

    // Use the persisted deadline, rather than decrementing a local
    // counter, so refreshing does not restart the countdown.
    this.countdownTimer = setInterval(() => {
      this.checkClosingCountdown();
    }, 250);
  }

  ngOnDestroy(): void {
    window.removeEventListener('keydown', this.pauseShortcuts, true);
    this.destroyed = true;
    this.subscriptions.unsubscribe();

    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
    }
  }

  private restoreTheme(): void {
    try {
      const savedTheme = localStorage.getItem('theme');

      document.documentElement.classList.toggle('dark', savedTheme === 'dark');
    } catch {
      // The app can still run if browser storage is unavailable.
    }
  }

  private watchServiceEnding(): void {
    this.subscriptions.add(
      this.songs.endingAt$.subscribe((endingAt) => {
        if (endingAt !== null) {
          this.observedClosingCountdown = true;
        }
      }),
    );

    this.subscriptions.add(
      this.songs.ended$.pipe(distinctUntilChanged()).subscribe((ended) => {
        if (!ended || !this.observedClosingCountdown || this.navigatingHome) {
          return;
        }

        // Allow finishService() to complete all state changes
        // before flushing the final snapshot to Firebase.
        queueMicrotask(() => {
          if (!this.destroyed) {
            void this.returnHomeAfterSaving();
          }
        });
      }),
    );
  }

  private checkClosingCountdown(): void {
    if (this.isProjectionOutput) return;
    const endingAt = this.songs.endingAt$.value;

    if (
      endingAt === null ||
      serverNow() < endingAt ||
      // One device ends the service: the main leader's.
      !this.realtime.access.primary() ||
      !this.realtime.canSend ||
      this.finishingService
    ) {
      return;
    }

    this.finishingService = true;

    try {
      // Clears the live broadcast but retains saved setlists.
      // The ended$ subscription handles saving and navigation.
      this.songs.finishService();
    } finally {
      this.finishingService = false;
    }
  }

  private async returnHomeAfterSaving(): Promise<void> {
    if (this.isProjectionOutput || this.display.presentingHere()) return;
    if (this.navigatingHome) {
      return;
    }

    this.navigatingHome = true;

    try {
      await this.realtime.flush();

      if (this.destroyed) {
        return;
      }

      await this.router.navigate(['/role-selection'], {
        queryParamsHandling: 'preserve',
      });

      this.observedClosingCountdown = false;
    } catch {
      // Keep the current screen open if saving fails.
      // RealtimeSyncService exposes the error for the status bar.
    } finally {
      this.navigatingHome = false;
    }
  }
}
