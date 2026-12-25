import { ProjectionViewService } from './projection-view.service';
import {
  Component,
  signal,
  HostListener,
  OnDestroy,
  ViewChild,
  ElementRef,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { combineLatest, map } from 'rxjs';
import { MessageService } from '../services/message.service';
import { SongService } from '../services/song.service';
import { RealtimeSyncService } from '../services/realtime-sync.service';
import { LyricCanvasComponent } from './lyric-canvas.component';
import { ProjectionControlService } from './projection-control.service';
import { type DisplayWindow, outputFingerprint, outputText } from './projection-display.service';
@Component({
  standalone: true,
  imports: [CommonModule, LyricCanvasComponent],
  template: `@if (vm$ | async; as vm) {
  @if (gate() === 'ready') {
  <app-lyric-canvas
    [text]="vm.text"
    [state]="vm.state"
    [options]="vm.options"
    [attr.data-frame]="vm.fingerprint"
    [identifyRoom]="identifying ? realtime.room() : ''"
  ></app-lyric-canvas>
  } @else {
    <div class="launch">
      @if (gate() === 'confirm') {
        <button (click)="confirm($event)">Project to {{ destination() }}</button>
        <span>Or press Enter</span>
      } @else if (gate() === 'failed') {
        <strong>The browser didn’t switch displays.</strong>
        <span>Return to Display settings and check the screen report.</span>
        <button (click)="closeOutput($event)">Return to controls</button>
      }
    </div>
  }
}`,
  styles: [
    `
      .launch {
        position: absolute; inset: 0; display: flex; flex-direction: column;
        align-items: center; justify-content: center; gap: 16px;
        background: #000; text-align: center; padding: 16px; cursor: default;
        font: 16px/1.4 system-ui, sans-serif; color: #fff;
      }
      button {
        padding: 14px 24px; border: 0; border-radius: 9px; background: #e7efdd;
        color: #1f3c2e; font: 600 18px system-ui, sans-serif; cursor: pointer;
      }
      :host {
        position: fixed;
        inset: 0;
        cursor: none;
        overflow: hidden;
        user-select: none;
        outline: none;
        display: block;
        background: transparent;
        z-index: 1000;
        color: #fff;
      }
    `,
  ],
})
export class ProjectionOutputComponent implements OnDestroy {
  identifying = new URLSearchParams(location.search).get('identify') === '1';
  private operator =
    new URLSearchParams(location.search).get('operator') === '1';
  private targeted = this.operator && !!window.opener &&
    new URLSearchParams(location.search).get('targeted') === '1';
  readonly gate = signal<'ready'|'wait'|'confirm'|'failed'>(this.targeted ? 'wait' : 'ready');
  readonly destination = signal('');
  readonly vm$;
  @ViewChild(LyricCanvasComponent, { read: ElementRef })
  canvas?: ElementRef<HTMLElement>;
  private heartbeat: ReturnType<typeof setInterval>;
  private previous: { node: HTMLElement; property: string; value: string; priority: string }[] =
    [];
  constructor(
    public messages: MessageService,
    public songs: SongService,
    public realtime: RealtimeSyncService,
    private control: ProjectionControlService,
    public view: ProjectionViewService,
  ) {
    this.vm$ = view.vm$.pipe(
      map(({ audience: state, options }) => ({
        state,
        text: outputText(state),
        options,
        fingerprint: outputFingerprint(state, options),
      })),
    );
    for (const node of [document.documentElement, document.body]) {
      for (const [property, style] of Object.entries({
        background: 'transparent',
        overflow: 'hidden',
      })) {
        this.previous.push({
          node, property,
          value: node.style.getPropertyValue(property),
          priority: node.style.getPropertyPriority(property),
        });
        node.style.setProperty(property, style, 'important');
      }
    }
    if (this.targeted) {
      (window as DisplayWindow).musifyPlacement = (state,label) => {
        this.destination.set(label);
        this.gate.set(state);
      };
    }
    window.addEventListener('message', this.receive);
    // The desk targets the selected HDMI screen for its own popup.
    if (!window.opener && !this.identifying) this.fullscreen();
    this.report();
    this.heartbeat = setInterval(() => this.report(), 800);
  }
  private report() {
    if (!window.opener || window.opener.closed) return;
    // Report the committed state after Angular has painted it; this is not ATEM feedback.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        window.opener?.postMessage(
          {
            type: 'musify-output',
            room: this.realtime.room(),
            fingerprint:
              this.canvas?.nativeElement.getAttribute('data-frame') || '',
            ready: this.realtime.ready() && document.fonts.status === 'loaded',
            connected: this.realtime.connected(),
            failed: !!this.realtime.error(),
            fullscreen: this.inFullscreen,
            identifying: this.identifying,
          },
          location.origin,
        );
      }),
    );
  }
  private receive = (event: MessageEvent) => {
    if (
      event.origin === location.origin &&
      event.source === window.opener &&
      event.data?.type === 'musify-identify-off'
    )
      this.identifying = false;
  };
  @HostListener('document:keydown', ['$event']) key(event: KeyboardEvent) {
    if (this.gate() !== 'ready') {
      if (['Enter','OK'].includes(event.key) && !event.repeat) {
        event.preventDefault();
        if (this.gate() === 'confirm') this.confirm(event);
        else if (this.gate() === 'failed') this.closeOutput(event);
      }
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey &&
        ['Enter', 'OK', 'f', 'F'].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) this.fullscreen();
      return;
    }
    if (this.operator && !this.identifying && window.opener && !event.repeat &&
        !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
        /^(Arrow(Left|Right|Up|Down)|PageUp|PageDown|[0-9bBcC ])$/.test(event.key)) {
      event.preventDefault();
      window.opener.postMessage({type:'musify-output-key',key:event.key},location.origin);
    }
  }
  private get inFullscreen(): boolean {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  }
  @HostListener('document:fullscreenchange')
  @HostListener('document:webkitfullscreenchange')
  fullscreenChanged() {
    this.report();
  }
  closeOutput(event: Event) {
    event.stopPropagation();
    window.close();
  }
  confirm(event: Event) {
    event.stopPropagation();
    const screen = (window as DisplayWindow).musifyTarget;
    if (!screen || this.gate() !== 'confirm') return;
    this.gate.set('wait');
    const report = (error: string) => window.opener?.postMessage({
      type: 'musify-target-retry', error
    }, location.origin);
    // Request directly inside the output's own user gesture, before any await.
    report('requested');
    try {
      const options = {screen, navigationUI:'hide' as const};
      void document.documentElement.requestFullscreen(options).then(
        () => report('accepted'), (e) => report(e?.name || 'rejected'));
    } catch { report('unavailable'); }
  }
  @HostListener('click') fullscreen() {
    if (this.gate() !== 'ready') return;
    if (this.inFullscreen) return;
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => void;
    };
    try {
      if (root.requestFullscreen) {
        const screen = this.operator ? (window as DisplayWindow).musifyTarget : undefined;
        const options = {navigationUI: 'hide' as const, ...(screen ? {screen} : {})};
        void root.requestFullscreen(options).catch(() => this.report());
      } else {
        root.webkitRequestFullscreen?.();
      }
    } catch {
      this.report();
    }
  }
  ngOnDestroy() {
    delete (window as DisplayWindow).musifyPlacement;
    clearInterval(this.heartbeat);
    window.removeEventListener('message', this.receive);
    for (const item of this.previous)
      item.node.style.setProperty(item.property, item.value, item.priority);
  }
}
