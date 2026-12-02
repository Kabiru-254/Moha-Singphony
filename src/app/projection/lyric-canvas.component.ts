import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FitDisplayDirective } from '../shared/directives/fit-display.directive';
import {
  DEFAULT_PROJECTION,
  OUTPUT_BACKGROUNDS,
  ProjectionOptions,
  subtitleWidth,
} from './projection-model';

@Component({
  selector: 'app-lyric-canvas',
  standalone: true,
  imports: [CommonModule, FitDisplayDirective],
  template: `<div class="surface" [style.background]="background" [style.--lyric-ink]="options.background === 'light' ? '#000' : '#fff'">
    <div class="canvas">
      <svg style="--lyric-ink: #fff" *ngIf="identifyRoom; else lyricContent" viewBox="0 0 1920 1080">
        <rect
          width="1920"
          height="1080"
          fill="#173c31"
          stroke="#d8bd67"
          stroke-width="48"
        />
        <text x="960" y="340" text-anchor="middle" font-size="40">
          OUTPUT TEST
        </text>
        <text x="960" y="530" text-anchor="middle" font-size="110">
          Musify lyrics
        </text>
        <text x="960" y="660" text-anchor="middle" font-size="50">
          {{ identifyRoom }}
        </text>
        <text x="960" y="800" text-anchor="middle" font-size="35">
          Confirm this input with the technical team.
        </text>
      </svg>
      <ng-template #lyricContent>
        <svg
          *ngIf="options.layout === 'subtitles'; else full"
          viewBox="0 0 1920 1080"
          aria-label="Projected lyrics"
        >
          <text
            *ngFor="let line of lines; let i = index"
            x="960"
            [attr.y]="994 - (lines.length - 1 - i) * 76"
            text-anchor="middle"
            [attr.font-size]="fontSize"
            [textContent]="line"
          ></text>
        </svg>
        <ng-template #full
          ><main appFitDisplay>
            <div class="fit-content">
              <p *ngIf="text" [textContent]="text"></p>
            </div></main
        ></ng-template>
      </ng-template>
    </div>
  </div>`,
  styles: [
    `
      :host {
        display: block;
        width: 100%;
        height: 100%;
        container-type: size;
        color: var(--lyric-ink, #fff);
      }
      .surface {
        width: 100%;
        height: 100%;
        display: flex;
        justify-content: center;
        align-items: center;
        overflow: hidden;
      }
      .canvas {
        width: min(100cqw, 177.77778cqh);
        height: min(100cqh, 56.25cqw);
        container-type: size;
        flex: none;
      }
      svg {
        width: 100%;
        height: 100%;
        display: block;
      }
      text {
        fill: var(--lyric-ink, #fff);
        font-family: 'Musify Subtitles';
        font-weight: 400;
        font-kerning: none;
        font-variant-ligatures: none;
        white-space: pre;
      }
      main {
        width: 100%;
        height: 100%;
        box-sizing: border-box;
        padding: 5cqh 30cqw 5cqh 5cqw;
        display: flex;
        align-items: center;
        overflow: hidden;
      }
      .fit-content {
        width: 100%;
        min-width: 0;
        flex: none;
        text-align: left;
      }
      p {
        margin: 0;
        color: var(--lyric-ink, #fff);
        font-family: Arial, Helvetica, sans-serif;
        font-size: calc(6.4cqw * var(--copy-scale, 1));
        font-weight: 600;
        line-height: 1.22;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
    `,
  ],
})
export class LyricCanvasComponent {
  @Input() text = '';
  @Input() identifyRoom = '';
  @Input() options: ProjectionOptions = DEFAULT_PROJECTION;
  get background() {
    return OUTPUT_BACKGROUNDS[this.options.background];
  }
  get lines() {
    return this.text ? this.text.split('\n') : [];
  }
  get fontSize() {
    return Math.min(
      60,
      (60 * 1728) / Math.max(1, ...this.lines.map(subtitleWidth)),
    );
  }
}
