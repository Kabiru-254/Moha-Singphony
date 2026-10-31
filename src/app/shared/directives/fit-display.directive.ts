import {
  AfterViewInit,
  Directive,
  ElementRef,
  NgZone,
  OnDestroy,
} from '@angular/core';
// Fit display copy to its reserved rectangle. It never adds scrollbars or covers the key.
@Directive({ selector: '[appFitDisplay]', standalone: true })
export class FitDisplayDirective implements AfterViewInit, OnDestroy {
  private resize?: ResizeObserver;
  private mutation?: MutationObserver;
  private frame = 0;
  constructor(
    private el: ElementRef<HTMLElement>,
    private zone: NgZone,
  ) {}
  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.resize = new ResizeObserver(this.schedule);
      this.resize.observe(this.el.nativeElement);
      this.mutation = new MutationObserver(this.schedule);
      this.mutation.observe(this.el.nativeElement, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      document.fonts.ready.then(this.schedule);
      this.schedule();
    });
  }
  private readonly schedule = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.fit());
  };
  private fit(): void {
    const host = this.el.nativeElement;
    const content = host.firstElementChild as HTMLElement | null;
    if (!content || !host.isConnected) return;
    host.style.setProperty('--copy-scale', '1');
    // Bounded shrinking keeps all supplied copy available without scrolling.
    let scale = 1;
    for (
      let i = 0;
      i < 24 &&
      (content.scrollHeight > host.clientHeight ||
        content.scrollWidth > host.clientWidth);
      i++
    ) {
      scale *= 0.88;
      host.style.setProperty('--copy-scale', String(scale));
    }
  }
  ngOnDestroy(): void {
    this.resize?.disconnect();
    this.mutation?.disconnect();
    cancelAnimationFrame(this.frame);
  }
}
