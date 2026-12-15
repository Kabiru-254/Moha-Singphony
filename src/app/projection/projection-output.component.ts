import { ProjectionViewService } from './projection-view.service';
import {
  Component,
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
import { outputFingerprint, outputText } from './projection-display.service';
@Component({
  standalone: true,
  imports: [CommonModule, LyricCanvasComponent],
  template: `@if (vm$ | async; as vm) {
  <app-lyric-canvas
    [text]="vm.text"
    [state]="vm.state"
    [options]="vm.options"
    [attr.data-frame]="vm.fingerprint"
    [identifyRoom]="identifying ? realtime.room() : ''"
  ></app-lyric-canvas>
}`,
  styles: [
    `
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
      map(({ current: state, options }) => ({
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
    window.addEventListener('message', this.receive);
    // The desk targets the selected HDMI screen for its own popup.
    if (!window.opener && !this.identifying) this.fullscreen();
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
    if (!event.ctrlKey && !event.metaKey && !event.altKey &&
        ['Enter', 'OK', 'f', 'F'].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) this.fullscreen();
      return;
    }
    if (this.operator && !this.identifying) this.control.key(event);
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
  @HostListener('click') fullscreen() {
    if (this.inFullscreen) return;
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => void;
    };
    try {
      if (root.requestFullscreen) {
        void root.requestFullscreen({ navigationUI: 'hide' }).catch(() => this.report());
      } else {
        root.webkitRequestFullscreen?.();
      }
    } catch {
      this.report();
    }
  }
  ngOnDestroy() {
    clearInterval(this.heartbeat);
    window.removeEventListener('message', this.receive);
    for (const item of this.previous)
      item.node.style.setProperty(item.property, item.value, item.priority);
  }
}
