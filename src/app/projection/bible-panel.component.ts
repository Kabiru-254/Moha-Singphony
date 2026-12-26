import {Input, OnChanges, Directive, Component, ElementRef, ViewChild, signal, inject, OnDestroy} from '@angular/core';
import {OUTPUT_BACKGROUNDS, ProjectionOptions, projectionOptions} from './projection-model';
import {Bible,loadBible,verseRef,Verse,Scripture} from './bible';
import {ProjectionControlService,projectionShortcut} from './projection-control.service';

// Draw into a separate host: previewing a passage must not publish it
// or interfere with a live PowerPoint, song or hidden output.
@Directive({selector:'[biblePreview]',standalone:true})
export class BiblePreviewDirective implements OnChanges, OnDestroy {
  @Input({required:true}) biblePreview!: Scripture;
  @Input({required:true}) previewOptions!: ProjectionOptions;
  private host = inject(ElementRef<HTMLElement>).nativeElement;
  private resize?: ResizeObserver;
  private waiting = false;
  private rendered = '';
  ngOnChanges() {
    const {layout,background} = this.previewOptions;
    const {verse,line} = this.biblePreview;
    // The cursor getter creates a fresh frame on each Angular change.
    // Unrelated desk messages should not trigger a new layout measurement.
    const key = [layout,background,verse,line].join(':');
    if (key === this.rendered) return;
    this.rendered = key;
    if (!this.host.getClientRects().length && typeof ResizeObserver !== 'undefined') {
      // The Bible tab can initialise while hidden. Measure fonts only once visible.
      this.waiting = true;
      if (!this.resize) {
        this.resize = new ResizeObserver(() => {
          if (this.waiting && this.host.getClientRects().length) this.draw();
        });
        this.resize.observe(this.host);
      }
      return;
    }
    this.draw();
  }
  private draw() {
    this.waiting = false;
    const {layout,background} = this.previewOptions;
    this.host.style.background = background === 'transparent'
      ? 'repeating-conic-gradient(#505658 0% 25%, #363c3d 0% 50%) 0 0 / 24px 24px'
      : OUTPUT_BACKGROUNDS[background];
    (window as any).musifyScripture(this.host, this.biblePreview, layout, background);
  }
  ngOnDestroy() { this.resize?.disconnect(); }
}

@Component({
  selector:'app-bible-panel',
  standalone:true, imports:[BiblePreviewDirective],
  template:`
  <section aria-label="King James Bible">
    <div class="bar"><strong>King James Version</strong><small>{{following?'Controlling output':'Private preview'}}</small></div>
    @if (library(); as db) {
      <input #search type="search" aria-label="Search scripture" autocomplete="off"
        placeholder="John 3:16 or words from a verse" [value]="query"
        (input)="find(search.value)" (keydown.enter)="openFirst($event)" (keydown.escape)="clear()">
      <div class="row">
        <select aria-label="Book" [value]="book" (change)="browse($any($event.target).value,1)">
          @for (name of db.books; track name){<option [selected]="book===name">{{name}}</option>}
        </select>
        <select aria-label="Chapter" [value]="chapter" (change)="browse(book,+$any($event.target).value)">
          @for (ch of db.chapters.get(book); track $index){
            <option [value]="$index+1" [selected]="chapter===$index+1">Ch. {{$index+1}}</option>
          }
        </select>
        <button (click)="browse(book,chapter)">Browse</button>
      </div>
      @if (searching) {
        <div class="bar"><small>{{results.length}} matches</small><button (click)="clear()">Close results</button></div>
        <div class="matches">
          @for(v of results.slice(0,limit);track $index) {
            <button (click)="select(v)"><strong>{{ref(v)}}</strong> {{v.text}}</button>
          }
          @if(results.length>limit){<button (click)="limit=limit+40">More results</button>}
          @if(!results.length){<p>No match. Try a reference or fewer words.</p>}
        </div>
      }
      @if(!searching && cursor; as page){
        <div class="bar">
          <strong class="reference">{{page.title}} · KJV</strong>
          <button class="send" [disabled]="!desk.realtime.canSend" (click)="project()">
            {{following?'Project again':'Project'}}
          </button>
        </div>
        <div class="reading" [biblePreview]="page" [previewOptions]="previewOptions"></div>
        <div class="row move">
          <button (click)="move(-1,false)">← Verse</button>
          <button (click)="move(-1,true)" aria-label="Previous line">↑</button>
          <button (click)="move(1,true)" aria-label="Next line">↓</button>
          <button (click)="move(1,false)">Verse →</button>
        </div>
        <small aria-live="polite">{{digits() ? 'Verse '+digits() : notice() || '/ Search · Type verse number · B Hide / show'}}</small>
      }
    } @else if (failed()) {
      <p>Unable to load the KJV. <button (click)="load()">Retry</button></p>
    } @else { <p>Opening the Bible…</p> }
  </section>`,
  styles:[`
    :host{display:block;min-width:0}:host([hidden]){display:none}
    section{background:#fff;border:1px solid #dbe2da;border-radius:15px;padding:clamp(12px,1.5vw,22px);display:grid;gap:12px;color:#18362e}
    button,select,input{min-height:42px;border:1px solid #cedbd6;border-radius:8px;background:#fff;color:inherit;font:inherit;padding:8px 12px;min-width:0}
    input{width:100%;font-size:16px;background:#f8faf9}
    button{cursor:pointer;font-weight:600}
    button:hover{background:#edf4ef}
    button.send{background:#305e49;color:white;padding-inline:21px}
    button:disabled{opacity:.55}
    :focus-visible{outline:2px solid #327957;outline-offset:2px}
    .bar,.row{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
    .row select:first-child{flex:1;max-width:100%}
    .move button{flex:auto;padding-inline:8px}
    .matches{max-height:32vh;overflow:auto}
    .matches button{display:block;width:100%;text-align:left;border:0;border-radius:0;border-bottom:1px solid #e6ece8;font-weight:400;line-height:1.45}
    .matches strong{display:block;color:#35654f}
    .reference{font-family:Arial,Helvetica,sans-serif;text-transform:uppercase;letter-spacing:.045em}
    .reading{width:100%;min-width:0;aspect-ratio:16/9;overflow:hidden;background:#000;border-radius:5px;outline:1px solid #182d261f}
    small{color:#486553}
  `]
})
export class BiblePanelComponent implements OnDestroy {
  readonly desk=inject(ProjectionControlService);
  @ViewChild('search') search?:ElementRef<HTMLInputElement>;
  library=signal<Bible|null>(null);
  failed=signal(false);
  notice=signal('');
  digits=signal('');
  private timer?:ReturnType<typeof setTimeout>;
  ref=verseRef;
  results:Verse[]=[];
  limit=40;
  query='';
  book='Genesis';
  chapter=1;
  searching=false;
  private preview?:Scripture;
  private token?:string;
  private get live(){return this.desk.view.live;}
  get previewOptions(){return projectionOptions(this.live.projectionOptions);}
  private get layout(){return this.previewOptions.layout;}
  get following(){
    return !!this.live.desk?.bible && !this.live.desk.bible.message && this.desk.owns && this.live.desk?.token===this.token;
  }
  get cursor(){
    const page=this.following?this.live.desk?.bible:this.preview;
    return page ? this.library()?.frame(page.verse,page.line,this.layout) : undefined;
  }
  constructor(){void this.load();}
  async load(){
    this.failed.set(false);
    try {
      const db=await loadBible();
      const frame=this.live.desk?.bible;
      this.preview=frame && !frame.message && db.verses[frame.verse] ? frame : db.frame(0,0,this.layout);
      this.token=this.desk.owns?this.live.desk?.token:undefined;
      this.syncBook(db.verses[this.preview.verse]);
      this.library.set(db);
    }catch{this.failed.set(true);}
  }
  private syncBook(v:Verse){this.book=v.book;this.chapter=v.ch;}
  find(q:string){
    this.cancelJump();
    this.query=q;
    this.searching=!!q.trim();
    this.limit=40;
    this.results=this.searching?this.library()!.search(q):[];
  }
  browse(book:string,ch:number){
    this.cancelJump();
    this.query='';this.book=book;this.chapter=ch;
    this.results=this.library()!.chapter(book,ch);this.limit=40;this.searching=true;
  }
  clear(){this.query='';this.dismiss();}
  private dismiss(){this.searching=false;this.search?.nativeElement.blur();}
  openFirst(e:Event){
    e.preventDefault();e.stopPropagation();
    if(!this.searching){this.search?.nativeElement.blur();return;}
    if(this.results[0])this.select(this.results[0]);
  }
  select(v:Verse){
    this.cancelJump();
    this.token=undefined;
    this.syncBook(v);
    this.preview=this.library()!.frame(v.i,0,this.layout);
    this.dismiss();this.notice.set('');
    this.search?.nativeElement.blur();
  }
  project(){
    const page=this.cursor;
    if(!page || this.searching)return;
    this.cancelJump();
    this.preview=page;
    this.dismiss();
    void this.desk.projectBible(page,true);
    this.token=this.desk.owns?this.live.desk?.token:undefined;
  }
  private go(page:Scripture){
    this.preview=page;
    this.syncBook(this.library()!.verses[page.verse]);
    if(this.following)void this.desk.projectBible(page);
  }
  move(delta:number,line:boolean){
    this.cancelJump();
    const page=this.cursor;
    if(!page)return;
    const next=this.library()!.move(page,delta,line,this.layout);
    if(next!==page)this.go(next);
  }
  cancelJump(){
    clearTimeout(this.timer);this.digits.set('');this.notice.set('');
  }
  key(e:KeyboardEvent){
    const db=this.library(),page=this.cursor;
    if(!db||!page)return;
    const action=projectionShortcut(e);
    if(e.key==='/'){this.cancelJump();this.search?.nativeElement.focus();this.search?.nativeElement.select();}
    else if(this.searching)return;
    else if(e.key==='Enter' && !this.following)this.project();
    else if(action==='next'||action==='previous')this.move(action==='next'?1:-1,false);
    else if(['ArrowDown','ArrowUp'].includes(e.key))this.move(e.key==='ArrowDown'?1:-1,true);
    else if(/^[0-9]$/.test(e.key)){
      clearTimeout(this.timer);
      this.digits.set((this.digits()+e.key).slice(-3));
      const current=db.verses[page.verse];
      this.timer=setTimeout(()=>{
        const v=db.chapter(current.book,current.ch)[Number(this.digits())-1];
        this.cancelJump();
        if(v)this.go(db.frame(v.i,0,this.layout));
        else this.notice.set('Verse not found in this chapter.');
      },420);
    }else return;
    e.preventDefault();
  }
  ngOnDestroy(){this.cancelJump();}
}
