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
      this.notice.set('The lyrics window closed. Start output again.');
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
  async copyUrl() {
    try {
      await navigator.clipboard.writeText(this.url());
      this.notice.set(
        'Lyrics output URL copied. Add it as a Web Page / Browser Source.',
      );
    } catch {
      this.notice.set('Copy the output URL from the field below.');
    }
  }
  async check() {
    const api = window as DisplayWindow;
    if (!api.getScreenDetails) {
      this.notice.set(
        'Automatic display selection is unavailable in this browser. Use desktop Chrome, or open the lyrics window and place it manually.',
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
        'Display access was not granted. Allow window management in site permissions, then check again, or use manual output.',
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
        'No separate display detected. Enable Extend (Windows + P → Extend on Windows), then check again; or show fullscreen lyrics here.',
      );
    else if (changed)
      this.notice.set(
        'Display configuration changed. Confirm the output selection before restarting.',
      );
    else
      this.notice.set(
        'Choose the external display. Identify sends a test pattern to that input; Start sends lyrics.',
      );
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
  openExternal(identify = false) {
    const screen = this.screens()[this.selectedIndex];
    if (
      !screen ||
      this.screens().length < 2 ||
      this.isControllerScreen(screen)
    ) {
      this.notice.set('Check displays and select an external output first.');
      return;
    }
    this.lastScreen = screen;
    this.open(identify, screen);
  }
  openManual() {
    this.lastScreen = undefined;
    this.open(false);
  }
  private open(identify: boolean, screen?: OutputScreen) {
    const url = new URL(this.url());
    url.searchParams.set('operator', '1');
    if (identify) url.searchParams.set('identify', '1');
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
        ? 'Opening output. If fullscreen is blocked, click Make output fullscreen or double-click inside the lyrics window.'
        : 'Pop-up blocked. Allow pop-ups for Musify, then try again.',
    );
  }
  async fullscreenOutput() {
    const output = this.output;

    if (!output || output.closed) return;

    try {
      const outputDocument = output.document;

      if (outputDocument.fullscreenElement) {
        this.notice.set('Lyrics output is fullscreen.');
        return;
      }

      const element = outputDocument.documentElement;

      if (typeof element.requestFullscreen !== 'function') {
        this.notice.set(
          'Fullscreen is unavailable through this browser. ' +
          'Select the lyrics window and use the browser fullscreen shortcut.',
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

      this.notice.set('Lyrics output is fullscreen.');
    } catch {
      this.notice.set(
        'The browser blocked fullscreen. For automatic fullscreen, ' +
        'configure this laptop to allow it for Musify. ' +
        'For this session, double-click inside the lyrics window or press F11 there.',
      );
    }
  }
  identifyOff() {
    this.output?.postMessage(
      { type: 'musify-identify-off' },
      window.location.origin,
    );
  }
  get hasWindow() {
    return !!this.output && !this.output.closed;
  }
  status(expected: string) {
    const receipt = this.receipt();
    if (!this.hasWindow) return 'No local output window monitored';
    if (!receipt || this.tick() - receipt.at > 5000)
      return 'Waiting for output response';
    if (receipt.failed)
      return 'Output connection error · check the output setup';
    if (!receipt.ready) return 'Output loading service';
    if (!receipt.connected) return 'Output disconnected · last frame held';
    if (receipt.identifying) return 'Identification pattern showing';
    if (receipt.fingerprint !== expected) return 'Output catching up';
    return receipt.fullscreen
      ? 'Output updated · fullscreen'
      : 'Output updated · windowed';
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
    if (!this.fullscreenAttempted) {
      this.fullscreenAttempted = true;
2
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
