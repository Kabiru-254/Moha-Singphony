import { Injectable, OnDestroy, signal } from '@angular/core';
import { RealtimeSyncService } from '../services/realtime-sync.service';
import { CurrentSongState } from '../services/message.service';
import { ProjectionOptions } from './projection-model';

export interface OutputScreen extends Screen {
  left: number;
  top: number;
  label?: string;
  isInternal?: boolean;
}
interface ScreenDetails extends EventTarget {
  screens: OutputScreen[];
  currentScreen?: OutputScreen;
}
type DisplayWindow = Window & {
  getScreenDetails?: () => Promise<ScreenDetails>;
};
export interface OutputReceipt {
  type: 'musify-output';
  room: string;
  fingerprint: string;
  ready: boolean;
  connected: boolean;
  failed: boolean;
  fullscreen: boolean;
  identifying: boolean;
}
export function outputText(state: CurrentSongState): string {
  return state.song && !state.isPrayer && !state.projection?.blank
    ? state.projection?.text || ''
    : '';
}
export function outputFingerprint(
  state: CurrentSongState,
  options: ProjectionOptions,
): string {
  const value = JSON.stringify([
    state.playbackId || '',
    outputText(state),
    state.projection?.id || '',
    !!state.projection?.blank,
    state.song?.title || '',
    state.song?.songNo ?? '',
    state.song?.bookTitle || '',
    state.song?.lyrics || '',
    state.song?.arrangement ?? null,
    options,
  ]);
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++)
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}

@Injectable({ providedIn: 'root' })
export class ProjectionDisplayService implements OnDestroy {
  readonly screens = signal<OutputScreen[]>([]);
  readonly notice = signal('');
  readonly receipt = signal<(OutputReceipt & { at: number }) | null>(null);
  readonly presentingHere = signal(false);
  readonly tick = signal(Date.now());
  selectedIndex = -1;
  private details?: ScreenDetails;
  private output: Window | null = null;
  private fullscreenAttempted = false;
  private lastScreen?: OutputScreen;
  private timer = setInterval(() => {
    this.tick.set(Date.now());
    if (this.output?.closed) {
      this.output = null;
      this.receipt.set(null);
      this.notice.set('Lyrics window closed.');
    }
  }, 1000);
  constructor(private realtime: RealtimeSyncService) {
    window.addEventListener('message', this.receive);
  }
  url() {
    const url = new URL('/projection-output', window.location.origin);
    url.searchParams.set('room', this.realtime.room());
    if (new URLSearchParams(window.location.search).get('backend') === 'emulator')
      url.searchParams.set('backend', 'emulator');
    return url.toString();
  }
  // Keep the operator popup on the existing route for local fast updates.
  publicUrl(mode: 'live' | 'identify' | 'diagnostics' = 'live'): string {
    // Use the static file both locally and on Hosting: no router rewrite needed.
    const url = new URL('/display.html', location.origin);
    url.searchParams.set('room', this.realtime.room());
    if (new URLSearchParams(location.search).get('backend') === 'emulator') {
      url.searchParams.set('backend', 'emulator');
    }
    if (mode !== 'live') url.searchParams.set(mode, '1');
    return url.toString();
  }

  readonly copyManually = signal(false);

  get canChooseScreen(): boolean {
    return typeof (window as DisplayWindow).getScreenDetails === 'function';
  }

  async copyUrl() {
    this.copyManually.set(false);
    try {
      await navigator.clipboard.writeText(this.publicUrl());
      this.notice.set('Link copied.');
    } catch {
      this.copyManually.set(true);
      this.notice.set('Select the link to copy it manually.');
    }
  }
  async check() {
    const api = window as DisplayWindow;
    if (!api.getScreenDetails) {
      this.notice.set(
        'Open the lyrics window to move it to another screen.',
      );
      return;
    }
    try {
      this.details?.removeEventListener('screenschange', this.changed);
      this.details = await api.getScreenDetails();
      this.details.addEventListener('screenschange', this.changed);
      this.updateScreens(false);
    } catch {
      this.screens.set([]);
      this.selectedIndex = -1;
      this.notice.set(
        'Allow screen access or open the lyrics window.',
      );
    }
  }
  private changed = () => this.updateScreens(true);
  private updateScreens(changed: boolean) {
    const screens = this.details?.screens || [];
    const prior = this.screens()[this.selectedIndex];
    this.screens.set(screens);
    const same = prior ? screens.indexOf(prior) : -1;
    this.selectedIndex =
      same >= 0
        ? same
        : screens.findIndex(
            (s) => !s.isInternal && s !== this.details?.currentScreen,
          );
    if (screens.length < 2)
      this.notice.set(
        'No second screen found. Check that your display is extended.',
      );
    else if (changed)
      this.notice.set(
        'Screens changed. Choose where to project.',
      );
    else
      this.notice.set('');
    if (changed && prior && same < 0) {
      this.selectedIndex = -1;
      this.lastScreen = undefined;
    }
  }
  label(screen: OutputScreen, index: number) {
    return `${screen.label || 'Display ' + (index + 1)} · ${screen.width} × ${screen.height}${screen.isInternal ? ' · built-in' : ''}`;
  }
  isControllerScreen(screen: OutputScreen) {
    return screen === this.details?.currentScreen;
  }
  openExternal() {
    const screen = this.screens()[this.selectedIndex];
    if (
      !screen ||
      this.screens().length < 2 ||
      this.isControllerScreen(screen)
    ) {
      this.notice.set('Choose a second screen.');
      return;
    }
    this.lastScreen = screen;
    this.open(screen);
  }
  openManual() {
    this.lastScreen = undefined;
    this.open();
  }
  private open(screen?: OutputScreen) {
    const url = new URL(this.url());
    url.searchParams.set('operator', '1');
    const placement = screen
      ? `left=${screen.left},top=${screen.top},width=${screen.width},height=${screen.height}`
      : 'width=1280,height=720';
    this.fullscreenAttempted = false;
    this.receipt.set(null);
    this.output = window.open(
      url.toString(),
      `musify_output_${this.realtime.room()}`,
      `popup,${placement}`,
    );
    this.notice.set(
      this.output
        ? 'Opening lyrics window…'
        : 'Allow pop-ups to open the lyrics window.',
    );
  }
  async fullscreenOutput() {
    const output = this.output;

    if (!output || output.closed) return;

    try {
      const outputDocument = output.document;

      if (outputDocument.fullscreenElement) {
        this.notice.set('');
        return;
      }

      const element = outputDocument.documentElement;

      if (typeof element.requestFullscreen !== 'function') {
        this.notice.set(
          'Use your browser’s full-screen shortcut in the lyrics window.',
        );
        return;
      }

      const request = element.requestFullscreen.bind(element) as (
        options?: {
          navigationUI?: 'auto' | 'hide' | 'show';
          screen?: OutputScreen;
        },
      ) => Promise<void>;

      await request({
        navigationUI: 'hide',
        ...(this.lastScreen ? { screen: this.lastScreen } : {}),
      });

      this.notice.set('');
    } catch {
      this.notice.set(
        'Click the lyrics window or press Enter there for full screen.',
      );
    }
  }
  get hasWindow() {
    return !!this.output && !this.output.closed;
  }
  status(expected: string) {
    const receipt = this.receipt();
    if (!this.hasWindow) return '';
    if (!receipt || this.tick() - receipt.at > 5000)
      return 'Connecting…';
    if (receipt.failed)
      return 'Can’t connect to output';
    if (!receipt.ready) return 'Loading…';
    if (!receipt.connected) return 'Disconnected · holding slide';
    if (receipt.identifying) return 'Display paused';
    if (receipt.fingerprint !== expected) return 'Updating…';
    return receipt.fullscreen ? 'Full screen' : 'Windowed';
  }
  private receive = (event: MessageEvent) => {
    if (event.origin !== window.location.origin || event.source !== this.output)
      return;
    const data = event.data as OutputReceipt;
    if (
      data?.type !== 'musify-output' ||
      data.room !== this.realtime.room() ||
      typeof data.fingerprint !== 'string'
    )
      return;
    this.receipt.set({ ...data, at: Date.now() });
    if (this.notice() === 'Opening lyrics window…' ||
        (data.fullscreen && this.notice() === 'Click the lyrics window or press Enter there for full screen.')) {
      this.notice.set('');
    }
    if (!this.fullscreenAttempted) {
      this.fullscreenAttempted = true;
      if (!data.fullscreen) {
        void this.fullscreenOutput();
      }
    }
  };
  ngOnDestroy() {
    clearInterval(this.timer);
    window.removeEventListener('message', this.receive);
    this.details?.removeEventListener('screenschange', this.changed);
  }
}
