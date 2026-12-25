import {DeckOutput,validSlideImage} from './deck-output';
import {inject} from '@angular/core';
import { idleMessage, songReference } from './public-display';
import {
  Component,
  Input,
  OnChanges, ViewChild, ElementRef,
} from '@angular/core';

import {
  FitDisplayDirective,
} from '../shared/directives/fit-display.directive';

import {
  CurrentSongState,
} from '../services/message.service';

import {
  DEFAULT_PROJECTION,
  OUTPUT_BACKGROUNDS,
  ProjectionOptions,
  ProjectionProgress,
  projectionProgress,
  subtitleWidth,
} from './projection-model';

@Component({
  selector: 'app-lyric-canvas',
  standalone: true,
  imports: [FitDisplayDirective],
  template: `
    <div
      class="surface"
      [style.background]="background"
      [style.--lyric-ink]="
        options.background === 'light' ? '#000' : '#fff'
      "
      >
      <div class="canvas">
        @if (identifyRoom) {
          <svg
            style="--lyric-ink: #fff"
            viewBox="0 0 1920 1080"
            >
            <rect
              width="1920"
              height="1080"
              fill="#173c31"
              stroke="#d8bd67"
              stroke-width="48"
              />
            <text
              x="960"
              y="340"
              text-anchor="middle"
              font-size="40"
              >
              OUTPUT TEST
            </text>
            <text
              x="960"
              y="530"
              text-anchor="middle"
              font-size="110"
              >
              Musify lyrics
            </text>
            <text
              x="960"
              y="660"
              text-anchor="middle"
              font-size="50"
              >
              {{ identifyRoom }}
            </text>
            <text
              x="960"
              y="800"
              text-anchor="middle"
              font-size="35"
              >
              Confirm this input with the technical team.
            </text>
          </svg>
        } @else if (state?.deckSlide && !state?.scriptureHidden) {
          <img class="deck" alt="" [src]="slideImage" />
        } @else if (state?.scripture && !state?.scriptureHidden) {
          <div #scripture style="position:absolute;inset:0"></div>
        } @else if (!text && standby) {
          <div class="standby" [class.welcome]="options.idle === 'welcome'">
            @if (options.idle === 'welcome') {
              <span>{{ standby }}</span>
            } @else {
              <img class="dawn" src="/icons/musify-dawn.svg" alt="" />
              <img class="signature" src="/icons/musify-signature.svg" alt="Musify" />
            }
          </div>
        } @else {
          @if (options.layout === 'subtitles') {
            <svg
              viewBox="0 0 1920 1080"
              aria-label="Projected lyrics"
              >
              @for (line of lines; track line; let i = $index) {
                <text
                  x="960"
                  [attr.y]="994 - (lines.length - 1 - i) * 76"
                  text-anchor="middle"
                  [attr.font-size]="fontSize"
                  [textContent]="line"
                ></text>
              }
            </svg>
          } @else {
            <div class="full-output">
              @if (text && state?.song) {
                <header
                  appFitDisplay
                  class="song-heading"
                  >
                  <div class="fit-content">
                    <h1>{{ state?.song?.title }}</h1>
                  </div>
                </header>
                <div class="title-rule" aria-hidden="true"></div>
              }
              <main appFitDisplay>
                <div class="fit-content">
                  @if (text) {
                    <p [textContent]="text"></p>
                  }
                </div>
              </main>
              @if (text && state?.song) {
                <footer>
                  <span class="song-reference">
                    {{ songReference }}
                  </span>
                  <span
                    class="position-indicator"
                    [attr.aria-label]="progress.navigationLabel"
                    >
                    {{ progress.indicator }}
                  </span>
                </footer>
              }
            </div>
          }
        }

      </div>
    </div>
    `,
  styles: [`
    :host {
      display: block;
      width: 100%;
      height: 100%;
      container-type: size;
      color: var(--lyric-ink, #fff);
    }

    .surface {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }

    .deck {width:100%;height:100%;display:block;object-fit:contain;background:#000}
    .canvas {
      position: relative;
      width: min(100cqw, 177.77778cqh);
      height: min(100cqh, 56.25cqw);
      container-type: size;
      flex: none;
    }

    svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    text {
      fill: var(--lyric-ink, #fff);
      font-family: 'Musify Subtitles';
      font-weight: 400;
      font-kerning: none;
      font-variant-ligatures: none;
      white-space: pre;
    }

    .full-output {
      position: absolute;
      inset: 0;
      color: var(--lyric-ink, #fff);
      font-family: Arial, Helvetica, sans-serif;
    }

    .standby {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2.2cqw;
      background: transparent;
      color: var(--lyric-ink, #fff);
      font: 500 6.3cqw/1.12 Georgia, serif;
      text-align: center;
      overflow-wrap: anywhere;
    }
    .standby:not(.welcome) { background: #102d33; }
    .standby img { display: block; position: absolute; }
    .standby .dawn { inset: 0; width: 100%; height: 100%; }
    .standby .signature { top: 33%; left: 36%; width: 28%; transform: translateY(-50%); }
    .standby span { max-width: 85%; color: inherit; }
    .standby.welcome { font-size: 4.8cqw; }
    .title-rule {
      position: absolute;
      top: 11.6cqh;
      left: 5cqw;
      right: 5cqw;
      height: max(1px, 0.18cqh);
      background: var(--lyric-ink, #fff);
      opacity: .78;
    }

    .song-heading {
      position: absolute;
      top: 2.8cqh;
      left: 5cqw;
      right: 5cqw;
      height: 7cqh;

      display: flex;
      align-items: center;
      overflow: hidden;
    }

    h1 {
      margin: 0;
      font-size: calc(2.5cqw * var(--copy-scale, 1));
      font-weight: 600;
      line-height: 1.15;
      overflow-wrap: anywhere;
    }

    main {
      position: absolute;
      top: 14cqh;
      bottom: 12cqh;
      left: 5cqw;
      right: 36cqw;

      display: flex;
      align-items: center;
      overflow: hidden;
      box-sizing: border-box;
    }

    .fit-content {
      width: 100%;
      min-width: 0;
      flex: none;
      text-align: left;
    }

    main p {
      margin: 0;
      color: inherit;
      font-size: calc(6.4cqw * var(--copy-scale, 1));
      font-weight: 600;
      line-height: 1.22;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    footer {
      position: absolute;
      bottom: 4cqh;
      left: 5cqw;
      right: 5cqw;

      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 3cqw;

      min-height: 4cqh;
      font-size: 1.9cqw;
      line-height: 1.2;
    }

    .song-reference {
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .position-indicator {
      flex-shrink: 0;
      white-space: nowrap;
      font-size: 2.5cqw;
      letter-spacing: 0.18em;
    }
    /* Explicit colours prevent the application's global typography
   from overriding the projection output. */
    .full-output .song-heading h1,
    .full-output .song-reference,
    .full-output .position-indicator {
      color: var(--lyric-ink, #fff);
      opacity: 1;
    }

    .full-output .song-heading .fit-content,
    .full-output .song-heading h1 {
      text-align: center;
    }

    .full-output .song-heading h1 {
      font-size: calc(3.2cqw * var(--copy-scale, 1));
      font-weight: 700;
      line-height: 1.12;
    }

    .full-output .song-reference {
      font-size: 1.8cqw;
      font-weight: 650;
      line-height: 1.2;
    }

    .full-output .position-indicator {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 3.2cqw;
      font-weight: 800;
      line-height: 1;
      letter-spacing: 0.12em;
    }
  `],
})
export class LyricCanvasComponent implements OnChanges {
  @Input() text = '';
  @Input() identifyRoom = '';
  @Input() state: CurrentSongState | null = null;
  @Input() options: ProjectionOptions = DEFAULT_PROJECTION;

  progress: ProjectionProgress = {
    position: '',
    indicator: '',
    navigationLabel: '',
  };

  private page?: HTMLElement;
  @ViewChild('scripture') set scriptureHost(ref:ElementRef<HTMLElement>|undefined){
    this.page=ref?.nativeElement;
    this.renderBible();
  }
  private renderBible(){
    if (this.page && this.state?.scripture && !this.state.scriptureHidden) {
      (window as any).musifyScripture(this.page,this.state.scripture,this.options.layout,this.options.background);
    }
  }
  private readonly decks=inject(DeckOutput);
  get slideImage(){
    const slide=this.state?.deckSlide, local=this.decks.picture();
    if(local && local.id===slide?.id)return local.image;
    return slide && validSlideImage(slide.image)?slide.image:'';
  }
  ngOnChanges(): void {
    this.decks.show(this.state?.scriptureHidden?undefined:this.state?.deckSlide);
    this.renderBible();
    this.progress = projectionProgress(
      this.state?.song ?? null,
      this.state?.projection,
      this.options.layout,
    );
  }

  get background(): string {
    return OUTPUT_BACKGROUNDS[this.options.background];
  }

  get standby(): string {
    return idleMessage(this.state, this.options);
  }

  get songReference(): string {
    return songReference(this.state?.song ?? null);
  }

  get lines(): string[] {
    return this.text ? this.text.split('\n') : [];
  }

  get fontSize(): number {
    return Math.min(
      60,
      (60 * 1728) /
      Math.max(1, ...this.lines.map(subtitleWidth)),
    );
  }
}
