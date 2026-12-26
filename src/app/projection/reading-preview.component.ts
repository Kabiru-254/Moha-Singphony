import {Component, Input, OnChanges} from '@angular/core';
import type {Scripture} from './bible';

interface Block {
  number: number;
  parts: {text: string; red: boolean}[];
}

@Component({
  standalone: true,
  selector: 'app-reading-preview',
  template: `
    @for (block of blocks; track $index) {
      <p [class.start]="block.number">@if (block.number) {<b>{{block.number}}</b>}@for (part of block.parts; track $index) {<span [class.red]="part.red">{{part.text}}</span>}</p>
    }
  `,
  styles: [`
    :host {display:block; font:400 clamp(20px,1.75vw,29px)/1.36 Arial,Helvetica,"Liberation Sans",sans-serif; color:#1e382e}
    p {margin:0;text-align:justify;overflow-wrap:anywhere}
    p.start {text-indent:1.25em}
    p+p {margin-top:.5em}
    b {font-size:.87em;color:#30644b;font-weight:600;margin-right:.95em;font-variant-numeric:tabular-nums}
    .red {color:#ab2030}
  `]
})
export class ReadingPreviewComponent implements OnChanges {
  @Input({required:true}) frame!: Scripture;
  blocks: Block[] = [];
  private last = '';
  ngOnChanges() {
    const signature = JSON.stringify([this.frame.message?.id, this.frame.lines]);
    if (signature === this.last) return;
    this.last = signature;
    const blocks: Block[] = [];
    for (const row of this.frame.lines) {
      if (row.verse || !blocks.length) blocks.push({number:row.verse,parts:[]});
      const block = blocks[blocks.length-1];
      const parts = this.frame.message ? [row.text] : row.text.split(/([{}])/);
      let red = false;
      if (block.parts.length) block.parts.push({text:' ',red:false});
      for (const text of parts) {
        if (!this.frame.message && text === '{') red = true;
        else if (!this.frame.message && text === '}') red = false;
        else if (text) block.parts.push({text,red});
      }
    }
    this.blocks = blocks;
  }
}
