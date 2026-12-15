import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';
import { fromEvent } from 'rxjs';

interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

@Injectable({ providedIn: 'root' })
export class PwaService {
  private readonly sw = inject(SwUpdate, { optional: true });
  private readonly standalone = window.matchMedia('(display-mode: standalone)');
  private readonly request = signal<InstallEvent | null>(null);
  readonly installed = signal(
    this.standalone.matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  readonly appleMobile =
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  readonly help = signal(false);
  readonly updateReady = signal(false);
  readonly needsReload = signal(false);
  readonly busy = signal(false);

  get canPrompt(): boolean {
    return this.request() !== null;
  }

  constructor() {
    fromEvent<InstallEvent>(window, 'beforeinstallprompt')
      .pipe(takeUntilDestroyed())
      .subscribe(event => {
        event.preventDefault();
        this.request.set(event);
        this.help.set(false);
      });
    fromEvent(window, 'appinstalled')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.request.set(null);
        this.installed.set(true);
        this.help.set(false);
      });

    if (!this.sw?.isEnabled) return;

    // Check on returning to a long-running app, at most once per hour.
    // Never activate an update or reload a live screen here.
    let lastCheck = Date.now();
    fromEvent(document, 'visibilitychange')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        if (document.visibilityState !== 'visible' || !navigator.onLine ||
            Date.now() - lastCheck < 60 * 60 * 1000) return;
        lastCheck = Date.now();
        void this.sw?.checkForUpdate().catch(() => {
          // A failed check doesn't invalidate the running version.
        });
      });

    this.sw.versionUpdates.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event.type === 'VERSION_READY') this.updateReady.set(true);
      if (event.type === 'VERSION_INSTALLATION_FAILED') {
        console.warn('Musify update could not be installed.', event.error);
      }
    });
    this.sw.unrecoverable.pipe(takeUntilDestroyed()).subscribe(() => {
      this.needsReload.set(true);
    });
  }

  async install(): Promise<void> {
    if (this.busy() || this.installed()) return;
    const event = this.request();
    if (!event) {
      this.help.update(open => !open);
      return;
    }

    this.busy.set(true);
    this.request.set(null);
    try {
      await event.prompt();
      const result = await event.userChoice;
      if (result.outcome === 'accepted') this.installed.set(true);
    } catch {
      this.help.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
