import {
  AfterViewInit,
  Directive,
  ElementRef,
  NgZone,
  OnDestroy,
} from '@angular/core';

@Directive({
  selector: '[appViewportHeight]',
  standalone: true,
})
export class ViewportHeightDirective
  implements AfterViewInit, OnDestroy {

  private observer?: ResizeObserver;
  private frame = 0;
  private previousHeight = -1;

  constructor(
    private readonly element: ElementRef<HTMLElement>,
    private readonly zone: NgZone
  ) {}

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.observer = new ResizeObserver(this.schedule);

      // Observe ancestors so changes to the connection bar,
      // app shell or fullscreen layout trigger recalculation.
      let ancestor = this.element.nativeElement.parentElement;

      while (ancestor) {
        this.observer.observe(ancestor);
        ancestor = ancestor.parentElement;
      }

      window.addEventListener('resize', this.schedule);
      document.addEventListener(
        'fullscreenchange',
        this.schedule
      );

      window.visualViewport?.addEventListener(
        'resize',
        this.schedule
      );

      this.schedule();
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    cancelAnimationFrame(this.frame);

    window.removeEventListener('resize', this.schedule);
    document.removeEventListener(
      'fullscreenchange',
      this.schedule
    );

    window.visualViewport?.removeEventListener(
      'resize',
      this.schedule
    );
  }

  private readonly schedule = (): void => {
    cancelAnimationFrame(this.frame);

    this.frame = requestAnimationFrame(() => {
      const element = this.element.nativeElement;
      const viewport = window.visualViewport;

      const viewportHeight =
        viewport?.height ?? window.innerHeight;

      const viewportTop = viewport?.offsetTop ?? 0;

      const elementTop = Math.max(
        0,
        element.getBoundingClientRect().top - viewportTop
      );

      const availableHeight = Math.max(
        0,
        Math.floor(viewportHeight - elementTop)
      );

      if (availableHeight === this.previousHeight) {
        return;
      }

      this.previousHeight = availableHeight;

      element.style.setProperty(
        '--available-height',
        `${availableHeight}px`
      );
    });
  };
}
