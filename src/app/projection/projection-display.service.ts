import { Injectable, OnDestroy, signal } from '@angular/core';
import { RealtimeSyncService } from '../services/realtime-sync.service';
import { CurrentSongState } from '../services/message.service';
import { ProjectionOptions } from './projection-model';

export interface OutputScreen extends Screen {
  left: number;
  top: number;
  availLeft?: number;
  availTop?: number;
  label?: string;
  isInternal?: boolean;
}
interface ScreenDetails extends EventTarget {
  screens: OutputScreen[];
  currentScreen?: OutputScreen;
}
export type DisplayWindow = Window & {
  musifyTarget?: OutputScreen;
  musifyPlacement?: (state: 'ready' | 'wait' | 'confirm' | 'failed', label: string) => void;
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
    state.scripture, state.scriptureHidden, state.deckSlide?.id,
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
  isOutput(source: MessageEventSource | null) {return !!this.output && source === this.output;}
  private output: Window | null = null;
  private fullscreenAttempted = false;
  private openedAt = 0;
  private popupDetails?: ScreenDetails;
  private permissionCheck = 0;
  private checkingUntil = 0;
  private retryStarted = false;
  private awaitingTarget = false;
  readonly placementFailed = signal(false);
  readonly reportText = signal('');
  private lastFailure = '';
  private verificationTimer?: number;
  readonly unverified = signal(false);
  private readonly outputName = 'musify_output_' + Date.now().toString(36);
  readonly misplaced = signal(false);
  readonly noResponse = signal(false);
  private lastScreen?: OutputScreen;
  private timer = setInterval(() => {
    this.tick.set(Date.now());
    if (this.output?.closed) {
      this.placementFailed.set(false);
      this.awaitingTarget = false;
      this.output = null;
      this.popupDetails = undefined;
      this.unverified.set(false);
      this.receipt.set(null);
      this.misplaced.set(false);
      this.noResponse.set(false);
      this.notice.set('Lyrics window closed.');
    } else if (this.output) {
      this.checkPlacement();
      const last = this.receipt()?.at ?? this.openedAt;
      this.noResponse.set(this.tick() - last > 10000);
    }
  }, 1000);
  constructor(private realtime: RealtimeSyncService) {
    window.addEventListener('message', this.receive);
  }
  url() {
    const url = new URL('/projection-output', window.location.origin);
    url.searchParams.set('room', this.realtime.room());
    return url.toString();
  }
  // Keep the operator popup on the existing route for local fast updates.
  publicUrl(mode: 'live' | 'identify' | 'diagnostics' = 'live'): string {
    // Use the static file both locally and on Hosting: no router rewrite needed.
    const url = new URL('/display.html', location.origin);
    url.searchParams.set('room', this.realtime.room());
    url.searchParams.set('v', '3');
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
  async detectIfAllowed() {
    if (!this.canChooseScreen || this.details || !navigator.permissions) return;
    const generation = this.permissionCheck;
    try {
      const state = await navigator.permissions.query({name: 'window-management' as PermissionName});
      if (state.state === 'granted' && generation === this.permissionCheck) await this.check();
    } catch { /* Ask only when the operator chooses Detect screens. */ }
  }
  async check() {
    const generation = ++this.permissionCheck;
    const api = window as DisplayWindow;
    if (!api.getScreenDetails) {
      this.notice.set(
        'Open the lyrics window to move it to another screen.',
      );
      return;
    }
    try {
      const details = await api.getScreenDetails();
      if (generation !== this.permissionCheck) return;
      this.stopWatching();
      this.details = details;
      this.details.addEventListener('currentscreenchange', this.changed);
      this.details.addEventListener('screenschange', this.changed);
      this.updateScreens(false);
    } catch {
      if (generation !== this.permissionCheck) return;
      this.stopWatching();
      this.dropTarget();
      this.screens.set([]);
      this.selectedIndex = -1;
      this.notice.set(
        'Allow screen access or open the lyrics window.',
      );
    }
  }
  private stopWatching() {
    this.details?.removeEventListener('screenschange', this.changed);
    this.details?.removeEventListener('currentscreenchange', this.changed);
    this.details = undefined;
  }
  private dropTarget() {
    this.awaitingTarget = true;
    this.setGate('wait');
    this.lastScreen = undefined;
    this.popupDetails = undefined;
    this.fullscreenAttempted = true;
    this.misplaced.set(false);
    this.unverified.set(false);
    try { if (this.output) delete (this.output as DisplayWindow).musifyTarget; } catch {}
  }
  private changed = () => this.updateScreens(true);
  private updateScreens(changed: boolean) {
    const screens = Array.from(this.details?.screens || []);
    const prior = this.screens()[this.selectedIndex];
    this.screens.set(screens);
    const same = prior ? screens.indexOf(prior) : -1;
    this.selectedIndex =
      same >= 0 && prior !== this.details?.currentScreen
        ? same
        : screens.findIndex(
            (s) => !s.isInternal && s !== this.details?.currentScreen,
          );
    if (this.selectedIndex < 0)
      this.selectedIndex = screens.findIndex(s => s !== this.details?.currentScreen);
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
    if (this.lastScreen && (!screens.includes(this.lastScreen) ||
        this.isControllerScreen(this.lastScreen))) {
      this.selectedIndex = -1;
      this.dropTarget();
      this.notice.set('Display changed. Select the HDMI screen again.');
    }
  }
  label(screen: OutputScreen, index: number) {
    const b = this.bounds(screen);
    const name = screen.label || 'Display ' + (index + 1);
    return name + (b ? ' · ' + b.width + ' × ' + b.height : '') +
      (this.isControllerScreen(screen) ? ' · controls' : screen.isInternal ? ' · built-in' : '');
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
    if (!this.details?.screens.includes(screen) || !this.details.currentScreen) {
      this.notice.set('Detect screens again before projecting.');
      return;
    }
    this.reportText.set('');
    this.lastFailure = '';
    this.retryStarted = false;
    this.placementFailed.set(false);
    this.awaitingTarget = true;
    this.checkingUntil = Date.now() + 1100;
    this.lastScreen = screen;
    this.setGate('wait');
    if (!this.hasWindow || this.noResponse()) this.open(screen);
    else void this.sendToScreen();
  }

  openManual() {
    this.dropTarget();
    this.awaitingTarget = false;
    this.open();
  }

  // Some browsers expose a screen handle before its dimensions, or with only
  // a work area. Neither a zero rectangle nor an invented offset is a target.
  private bounds(s: OutputScreen, useArea = false) {
    const valid = (w: number, h: number) =>
      Number.isFinite(w) && Number.isFinite(h) && w >= 320 && h >= 200;
    const work = valid(s.availWidth, s.availHeight);
    const full = valid(s.width, s.height);
    const area = work && (useArea || !full);
    if (!area && !full) return null;
    const x = area ? s.availLeft ?? s.left : s.left;
    const y = area ? s.availTop ?? s.top : s.top;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const width = area ? s.availWidth : s.width;
    const height = area ? s.availHeight : s.height;
    return { x, y, width, height };
  }

  // ScreenDetailed objects are specific to their window. The browser orders
  // the two lists by screen position. Prefer the receiver's own screen handle.
  private receiverTarget() {
    if (!this.lastScreen || !this.details || !this.popupDetails) return;
    const index = this.details.screens.indexOf(this.lastScreen);
    const list = this.popupDetails.screens;
    if (index < 0 || list.length !== this.details.screens.length) return;
    const target = list[index];
    if (target?.label && this.lastScreen.label && target.label !== this.lastScreen.label) return;
    return target;
  }
  private setGate(state: 'ready' | 'wait' | 'confirm' | 'failed') {
    const w = this.output as DisplayWindow | null;
    if (!w || w.closed) return;
    const screen = this.lastScreen;
    const index = screen ? this.screens().indexOf(screen) : -1;
    try {
      w.musifyPlacement?.(state, screen?.label || 'Display ' + (index + 1));
    } catch { /* The popup might still be navigating. */ }
  }
  private settle(delay = 650) {
    clearTimeout(this.verificationTimer);
    this.checkingUntil = Date.now() + delay;
    this.verificationTimer = window.setTimeout(() => this.checkPlacement(), delay + 30);
  }
  private checkPlacement() {
    const w = this.output, selected = this.lastScreen;
    let wrong = false, unknown = false;
    if (w && !w.closed && selected) {
      const target = this.receiverTarget();
      const b = (target && this.bounds(target)) || this.bounds(selected);
      const controller = this.details?.currentScreen;
      const desk = controller && this.bounds(controller);
      try {
        const current = this.popupDetails?.currentScreen;
        const x = w.screenX + w.outerWidth / 2;
        const y = w.screenY + w.outerHeight / 2;
        const measured = w.outerWidth > 0 && w.outerHeight > 0 &&
          Number.isFinite(x) && Number.isFinite(y);
        // Never infer an external monitor from an origin shared with the desk.
        const unique = b && desk && (b.x !== desk.x || b.y !== desk.y);
        if (unique && measured) {
          wrong = x < b.x || x >= b.x + b.width || y < b.y || y >= b.y + b.height;
        } else if (target && current) {
          wrong = current !== target;
        } else unknown = true;
      } catch { unknown = true; }
    }
    this.misplaced.set(wrong);
    this.unverified.set(unknown);
    if (!selected || !w || w.closed || !this.awaitingTarget) return;
    if (!wrong && !unknown) {
      this.setGate('ready');
      this.placementFailed.set(false);
      return;
    }
    if (Date.now() < this.checkingUntil) {
      this.setGate('wait');
      return;
    }
    // Don't let a browser that ignored the screen option cover the operator.
    try {
      if (w.document.fullscreenElement) {
        this.retryStarted = true;
        this.settle(400);
        void w.document.exitFullscreen().catch(() => { this.lastFailure = 'exit denied'; });
        return;
      }
    } catch { return; }
    this.placementFailed.set(this.retryStarted);
    this.setGate(this.retryStarted ? 'failed' : 'confirm');
  }
  showDiagnostics() {
    const details = this.details;
    const format = (s: OutputScreen) =>
      [s.width, s.height, s.left, s.top, s.availWidth, s.availHeight, s.availLeft, s.availTop].join(',');
    const describe = (d?: ScreenDetails) => !d ? 'unknown' :
      d.screens.map((s,i) => (i+1) + (s === d.currentScreen ? '*' : '') + ': ' + format(s)).join(' | ');
    const w = this.output;
    let position = 'closed';
    try {
      if (w && !w.closed) position = [w.screenX, w.screenY, w.outerWidth, w.outerHeight].join(',');
    } catch { position = 'unavailable'; }
    this.reportText.set([
      'Desk: ' + describe(details),
      'Output: ' + describe(this.popupDetails),
      'Target: ' + (this.lastScreen && details ? details.screens.indexOf(this.lastScreen)+1 : 'none'),
      'Window: ' + position,
      'Fullscreen: ' + !!this.receipt()?.fullscreen + '; ' + (this.lastFailure || 'no error'),
      'Match: ' + (this.unverified() ? 'unknown' : this.misplaced() ? 'no' : this.hasWindow ? 'yes' : 'closed')
    ].join('\n'));
  }
  findWindow() {
    if (this.hasWindow) this.output?.focus();
  }
  reopen() { this.open(this.lastScreen); }

  private async sendToScreen() {
    const w = this.output as DisplayWindow | null;
    const selected = this.lastScreen;
    if (!w || w.closed || !selected) return;
    this.fullscreenAttempted = true;
    // The popup can see live bounds even when the desk received a 0 × 0 screen.
    if (!this.popupDetails && w.getScreenDetails) {
      try {
        const details = await w.getScreenDetails();
        if (this.output !== w || selected !== this.lastScreen || w.closed) return;
        this.popupDetails = details;
      } catch { /* The original selected screen is still a valid target. */ }
    }
    if (this.output !== w || selected !== this.lastScreen || w.closed) return;
    const target = this.receiverTarget() ?? selected;
    this.settle();
    this.checkPlacement();
    try {
      w.musifyTarget = target;
      if (w.document.fullscreenElement && this.misplaced()) await w.document.exitFullscreen();
      if (w !== this.output || selected !== this.lastScreen || w.closed) return;
      const b = this.bounds(target, true) ?? this.bounds(selected, true);
      const desk = this.details?.currentScreen;
      if (b && desk && (b.x !== (desk.availLeft ?? desk.left) || b.y !== (desk.availTop ?? desk.top)) &&
          !w.document.fullscreenElement) {
        // The OS limits resizeTo to the *current* work area. Move first,
        // then size on the destination. Resizing on the laptop first can
        // clamp a 1920 x 1080 projector to the laptop's 1366 x 768.
        const changing = this.misplaced() || this.unverified() ||
          w.screenX !== b.x || w.screenY !== b.y;
        if (changing) {
          w.moveTo(b.x,b.y);
          await new Promise<void>(resolve => window.setTimeout(resolve, 160));
          if (this.output !== w || w.closed || selected !== this.lastScreen) return;
        }
        this.checkPlacement();
        const anchored = w.screenX === b.x && w.screenY === b.y;
        if ((anchored || (!this.misplaced() && !this.unverified())) && !w.document.fullscreenElement &&
            (w.outerWidth !== b.width || w.outerHeight !== b.height))
          w.resizeTo(b.width, b.height);
        if (changing) {
          window.setTimeout(() => {
            if (this.output !== w || w.closed || selected !== this.lastScreen) return;
            this.checkPlacement();
            try {
              if (this.misplaced() && !w.document.fullscreenElement) w.moveTo(b.x, b.y);
            } catch { /* Window placement may be restricted. */ }
          }, 300);
        }
      }
    } catch { /* Targeted fullscreen is independent of moveTo/resizeTo support. */ }
    w.focus();
    this.checkPlacement();
    // A gesture in the desk is not necessarily usable in the popup.
    // Let the output itself make a targeted request if placement was ignored.
    if (!this.misplaced() && !this.unverified()) await this.fullscreenOutput();
    this.settle();
    this.checkPlacement();
  }
  private open(screen?: OutputScreen) {
    const url = new URL(this.url());
    url.searchParams.set('operator', '1');
    if (screen) url.searchParams.set('targeted','1');
    const b = screen && this.bounds(screen, true);
    const desk = this.details?.currentScreen;
    const precise = b && desk &&
      (b.x !== (desk.availLeft ?? desk.left) || b.y !== (desk.availTop ?? desk.top));
    // Start inside the chosen work area, not on a shared monitor edge.
    const placement = precise
      ? `left=${b.x+24},top=${b.y+16},width=${Math.min(b.width-48,900)},height=${Math.min(b.height-32,580)}`
      : screen ? 'width=540,height=320' : 'width=1280,height=720';
    this.fullscreenAttempted = false;
    this.receipt.set(null);
    this.openedAt = Date.now();
    this.noResponse.set(false);
    this.misplaced.set(false);
    this.popupDetails = undefined;
    this.unverified.set(false);
    try {
      this.output = window.open(url.toString(), this.outputName, `popup,${placement}`);
    } catch { this.output = null; }
    if (this.output?.closed) this.output = null;
    this.output?.focus();
    this.notice.set(
      this.output
        ? 'Opening lyrics window…'
        : 'Allow pop-ups to open the lyrics window.',
    );
  }
  async fullscreenOutput() {
    const output = this.output;

    if (!output || output.closed) return;
    if (this.lastScreen && (this.misplaced() || this.unverified())) {
      this.findWindow();
      return;
    }

    try {
      const outputDocument = output.document;

      if (outputDocument.fullscreenElement && !this.misplaced()) {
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
        ...(this.lastScreen ? { screen: this.receiverTarget() ?? this.lastScreen } : {}),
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
    if (this.noResponse()) return 'No response from lyrics window';
    if (this.misplaced()) return 'Waiting for selected screen';
    if (this.unverified()) return 'Screen not verified';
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
    if (!this.output || event.origin !== window.location.origin || event.source !== this.output)
      return;
    if (event.data?.type === 'musify-target-retry' && this.lastScreen) {
      this.retryStarted = true;
      this.lastFailure = String(event.data.error || 'target request completed');
      this.settle(850);
      return;
    }
    const data = event.data as OutputReceipt;
    if (
      data?.type !== 'musify-output' ||
      data.room !== this.realtime.room() ||
      typeof data.fingerprint !== 'string'
    )
      return;
    this.receipt.set({ ...data, at: Date.now() });
    this.noResponse.set(false);
    this.checkPlacement();
    if (this.notice() === 'Opening lyrics window…' ||
        (data.fullscreen && this.notice() === 'Click the lyrics window or press Enter there for full screen.')) {
      this.notice.set('');
    }
    if (!this.fullscreenAttempted) {
      this.fullscreenAttempted = true;
      if (this.lastScreen) void this.sendToScreen();
      else if (!data.fullscreen) void this.fullscreenOutput();
    }
  };
  ngOnDestroy() {
    clearInterval(this.timer);
    clearTimeout(this.verificationTimer);
    window.removeEventListener('message', this.receive);
    this.permissionCheck++;
    this.stopWatching();
  }
}
