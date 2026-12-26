import {Component, ElementRef, inject, Input, OnChanges, OnDestroy, signal} from '@angular/core';
import {PowerPoint} from './powerpoint';

// Render just the visible thumbnails, one per idle slot. Never fill the
// high-resolution navigation cache with an entire presentation.
const waiting = new Set<SlideThumbnailComponent>();
let running = false;
function pump() {
  if (running || !waiting.size) return;
  running = true;
  const next = async () => {
    try {
      const item = waiting.values().next().value;
      if (item) {
        waiting.delete(item);
        await item.render();
      }
    } finally { running = false; pump(); }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(next, {timeout: 300});
  else setTimeout(next, 32);
}

@Component({
  standalone: true,
  selector: 'app-slide-thumb',
  template: `@if(image()){<img [src]="image()" alt="">}@else{<span>{{failed()?'No preview':'…'}}</span>}`,
  styles: [`
    :host{display:grid;place-items:center;position:relative;aspect-ratio:16/9;
      background:#e7ece6;color:#536456;border-radius:5px;overflow:hidden}
    img{position:absolute;width:100%;height:100%;object-fit:contain;background:#171d19}
  `]
})
export class SlideThumbnailComponent implements OnChanges, OnDestroy {
  @Input({required:true}) deck!: PowerPoint;
  @Input({required:true}) index!: number;
  readonly image = signal('');
  readonly failed = signal(false);
  private observer?: IntersectionObserver;
  private version = 0;
  private element = inject(ElementRef<HTMLElement>);
  ngOnChanges() {
    this.version++;
    this.image.set('');
    this.failed.set(false);
    this.observer?.disconnect();
    waiting.delete(this);
    if (typeof IntersectionObserver === 'undefined') { waiting.add(this); pump(); return; }
    this.observer = new IntersectionObserver(entries => {
      if (!entries.at(-1)?.isIntersecting) waiting.delete(this);
      else if (!this.image() && !this.failed()) { waiting.add(this); pump(); }
    }, {rootMargin: '120px'});
    this.observer.observe(this.element.nativeElement);
  }
  async render() {
    const version = this.version;
    try {
      const url = await this.deck.thumbnail(this.index);
      if (version === this.version) this.image.set(url);
    } catch {
      if (version === this.version) this.failed.set(true);
    }
  }
  ngOnDestroy() {
    this.version++;
    this.observer?.disconnect();
    waiting.delete(this);
  }
}
