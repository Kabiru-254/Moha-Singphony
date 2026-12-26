import {ReadingPreviewComponent} from './reading-preview.component';
import {ChangeDetectorRef,Component,ElementRef,ViewChild,inject,OnDestroy} from '@angular/core';
import {ProjectionControlService} from './projection-control.service';
import {Reading,label,type DocumentText,type Match} from './message-reading';

@Component({
  selector:'app-message-panel',standalone:true, imports:[ReadingPreviewComponent],
  templateUrl:'./message-panel.component.html',
  styleUrl:'./message-panel.component.css'
})
export class MessagePanelComponent implements OnDestroy {
  readonly desk=inject(ProjectionControlService);
  private cd=inject(ChangeDetectorRef);
  @ViewChild('search') search?:ElementRef<HTMLInputElement>;
  private worker?:Worker;
  private timer?:ReturnType<typeof setTimeout>;
  private seq=0;
  private pending?:Match;
  private quick=false;
  private enterPending=false;
  private projectWhenReady=false;
  leaveTab(){
    this.projectWhenReady=false;
    this.enterPending=false;
  }
  enterSearch(input:Event, value:string){
    const event=input as KeyboardEvent;
    event.preventDefault();
    event.stopPropagation();
    if(event.repeat || event.isComposing || !value.trim())return;
    if(this.enterPending && value===this.query && this.waiting){
      this.projectWhenReady=true;
      return;
    }
    this.find(value,true);
  }
  private token?:string;
  private get live(){return this.desk.view.live;}
  get following(){
    return !!this.token && this.desk.owns && this.live.desk?.token===this.token &&
      this.live.desk.bible?.message?.id===this.reading?.doc.id;
  }
  get inUse(){return this.desk.owns && !!this.live.desk?.bible?.message;}
  get size(){return this.live.projectionOptions?.layout==='subtitles'?2:6;}
  reading?:Reading;
  label=label;
  query='';
  scope='all';
  busy='Opening local library…';
  report='';
  notice='';
  count=0;
  saved=0;
  total=0;
  downloading=false;
  pause(){this.worker?.postMessage({type:'pause'});}
  sermons=0;
  chapters=0;
  limit=40;
  searching=false;
  waiting=false;
  more=false;
  confirm=false;
  results:Match[]=[];

  excerpt=false;
  constructor(){
    try{
      this.worker=new Worker('/message-library.worker.js');
      this.worker.onerror=()=>{this.busy='';this.report='Unable to open the search worker. Reload Musify.';this.cd.markForCheck();};
      this.worker.onmessage=({data:m})=>{
        if(m.request!==undefined && m.request!==this.seq)return;
        switch(m.type){
          case 'ready':
            this.busy='';this.downloading=false;this.saved=m.saved;this.total=m.total;this.count=m.count;this.sermons=m.sermons;this.chapters=m.chapters;
            break;
          case 'status':
            this.busy=m.text;this.downloading=m.saved!==undefined;
            if(this.downloading){this.saved=m.saved;this.total=m.total;}
            break;
          case 'report':this.report=m.text;break;
          case 'error':this.leaveTab();this.downloading=false;this.report=m.text;this.busy='';this.waiting=false;break;
          case 'results':
            this.waiting=false;
            this.results=m.results;this.more=m.more;
            if(this.quick && !this.results.length)this.leaveTab();
            if(this.quick && this.results.length){
              const [first,second]=this.results;
              if(!second || (first.match==='title' && second.match!=='title'))this.open(first,true);
              else {this.leaveTab();this.notice='Several matches. Choose the one you want.';}
            }
            break;
          case 'document': {
            const doc:DocumentText=m.doc, hit=this.pending!;
            this.waiting=false;
            if(hit.number && !doc.paragraphs.some(p=>p.number===hit.number)){
              this.leaveTab();this.notice='Paragraph not found. Search again.';break;
            }
            this.prepare(new Reading(doc,hit.number,hit.end),!!hit.end);
            const send=this.projectWhenReady && this.enterPending;
            this.close(true);
            if(send)this.project();
            break;
          }
        }
        this.cd.markForCheck();
      };
      this.worker.postMessage({type:'init'});
    }catch{this.busy='';this.report='This browser cannot open the local library.';}
  }
  manage(type:'download'|'install'|'clear',files?:FileList|null){
    if((this.inUse && (this.count || type==='clear')) || this.busy || !this.worker || (type==='install' && !files?.length))return;
    this.close();this.confirm=false;this.busy='Updating library…';this.report='';
    this.token=undefined;this.reading=undefined;
    this.worker.postMessage({type,files:files?Array.from(files):[]});
  }
  find(query:string,quick=false,limit=40){
    clearTimeout(this.timer);
    this.leaveTab();this.enterPending=quick;
    this.searching=true;this.query=query;this.quick=quick;this.limit=limit;
    this.notice='';this.waiting=true;this.more=false;
    if(limit===40)this.results=[];
    const request=++this.seq;
    this.timer=setTimeout(()=>this.worker?.postMessage({type:'search',query,scope:this.scope,request,limit}),quick?0:115);
  }
  open(hit:Match,viaEnter=false){
    if(!viaEnter)this.leaveTab();
    clearTimeout(this.timer);this.pending=hit;
    this.waiting=true;
    this.worker?.postMessage({type:'read',id:hit.id,request:++this.seq});
  }
  close(keepQuery=false){
    this.leaveTab();
    if(!keepQuery)this.query='';
    clearTimeout(this.timer);this.seq++;
    this.searching=false;this.notice='';this.waiting=false;
    this.search?.nativeElement.blur();
  }
  private prepare(reading:Reading,excerpt=false){
    this.token=undefined;this.reading=reading;this.excerpt=excerpt;this.notice='';
  }
  jump(number:number){
    const doc=this.reading?.doc;
    if(!doc || !doc.paragraphs.some(p=>p.number===number)){this.notice='Paragraph not found.';return;}
    this.prepare(new Reading(doc,number));
  }
  select(area:HTMLTextAreaElement){
    const r=this.reading!;
    const range:[number,number]=[area.selectionStart,area.selectionEnd];
    if(!area.value.slice(...range).trim()){this.notice='Select some words first.';return;}
    this.prepare(new Reading(r.doc,r.paragraph.number,0,range),true);
    area.closest('details')?.removeAttribute('open');
  }
  project(){
    if(!this.reading || this.searching || !this.desk.realtime.canSend)return;
    void this.desk.projectMessage(this.reading,true);
    this.token=this.desk.owns?this.live.desk?.token:undefined;
  }
  move(delta:number){
    const r=this.reading;
    if(!r || this.searching || r.line+delta>=r.rows.length)return;
    const target=Math.max(0,r.line+delta);
    if(r.line===target)return;
    r.line=target;this.notice='';
    if(this.following)void this.desk.projectMessage(r);
  }
  key(e:KeyboardEvent){
    if(e.key==='/'){this.search?.nativeElement.focus();this.search?.nativeElement.select();}
    else if(!this.reading || this.searching)return;
    else if(e.key==='Enter' && !this.following)this.project();
    else if(e.key==='ArrowRight'||e.key==='PageDown'||e.key===' ')this.move(this.size);
    else if(e.key==='ArrowLeft'||e.key==='PageUp')this.move(-this.size);
    else if(e.key==='ArrowDown')this.move(1);
    else if(e.key==='ArrowUp')this.move(-1);
    else return;
    e.preventDefault();
  }
  ngOnDestroy(){clearTimeout(this.timer);this.worker?.terminate();}
}
