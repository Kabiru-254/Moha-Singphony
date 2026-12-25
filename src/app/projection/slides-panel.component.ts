import {Component,ElementRef,ViewChild,OnDestroy,inject,ChangeDetectorRef} from '@angular/core';
import {ProjectionControlService} from './projection-control.service';
import {findSlides,PowerPoint,type PagePicture,type SlideEntry} from './powerpoint';

@Component({
  selector:'app-slides-panel',
  standalone:true,
  templateUrl:'./slides-panel.component.html',
  styleUrl:'./slides-panel.component.css'
})
export class SlidesPanelComponent implements OnDestroy {
  readonly desk=inject(ProjectionControlService);
  private cd=inject(ChangeDetectorRef);
  @ViewChild('search') search?:ElementRef<HTMLInputElement>;
  @ViewChild('list') list?:ElementRef<HTMLDivElement>;
  deck?:PowerPoint;
  matches:SlideEntry[]=[];
  selected=0;
  picture?:PagePicture;
  query='';
  error='';
  loading=false;
  dragging=false;
  private generation=0;
  private token?:string;
  private warm?:ReturnType<typeof setTimeout>;
  get following(){
    const owner=this.desk.view.live.desk;
    return !!this.token && this.desk.owns && owner?.token===this.token && !!owner.deck;
  }
  get hidden(){return !!this.desk.view.live.projectionHidden;}
  async upload(file?:File){
    this.dragging=false;
    if(!file || this.loading)return;
    const job=++this.generation;
    this.loading=true;this.error='';
    let candidate:PowerPoint|undefined;
    try{
      candidate=await PowerPoint.open(file);
      const first=await candidate.picture(0);
      if(job!==this.generation){candidate.destroy();return;}
      this.deck?.destroy();
      this.deck=candidate;
      this.token=undefined;
      this.picture=first;
      this.selected=0;this.filter('');
      this.prefetch(candidate,0);
    }catch(e){
      candidate?.destroy();
      if(job===this.generation)this.error=e instanceof Error && /^(Choose|This file)/.test(e.message)
        ? e.message : 'Could not open this deck. Use a valid, unprotected .pptx file.';
    }finally{this.loading=false;this.cd.markForCheck();}
  }
  filter(value:string){
    this.query=value;
    this.matches=findSlides(this.deck?.entries??[],value);
    if(this.list)this.list.nativeElement.scrollTop=0;
  }
  snippet(row:SlideEntry){
    if(!row.text)return row.title;
    const text=row.text.replace(/\s+/g,' ');
    const term=this.query.toLowerCase().replace(/["“”]/g,'').trim();
    const pos=text.toLowerCase().indexOf(term);
    return pos>40?'…'+text.slice(pos-34):text;
  }
  choose(index:number){
    if(this.loading)return;
    this.token=undefined;
    this.filter('');
    this.search?.nativeElement.blur();
    void this.show(index,false);
  }
  private prefetch(deck:PowerPoint,index:number){
    clearTimeout(this.warm);
    this.warm=setTimeout(()=>{
      if(deck!==this.deck)return;
      for(const pos of [index+1,index-1])if(deck.entries[pos])void deck.picture(pos).catch(()=>{});
    },80);
  }
  private async show(index:number,send:boolean){
    const deck=this.deck;
    if(!deck?.entries[index] || this.loading)return;
    const job=++this.generation;
    this.selected=index;
    this.error='';this.picture=undefined;
    try{
      const page=await deck.picture(index);
      if(job!==this.generation)return;
      this.picture=page;
      if(send && this.following)void this.desk.projectDeck(page.slide,page.full,false);
      this.prefetch(deck,index);
      const list=this.list?.nativeElement;
      const item=list?.querySelector<HTMLElement>('[data-page="'+index+'"]');
      if(list && item){
        const top=item.offsetTop,bottom=top+item.offsetHeight;
        if(top<list.scrollTop)list.scrollTop=top;
        else if(bottom>list.scrollTop+list.clientHeight)list.scrollTop=bottom-list.clientHeight;
      }
    }catch{
      if(job===this.generation){this.token=undefined;this.error='Slide could not be rendered. Choose another slide or retry.';}
    }finally{this.cd.markForCheck();}
  }
  project(){
    if(!this.picture || !this.desk.realtime.canSend || this.loading)return;
    this.filter('');
    void this.desk.projectDeck(this.picture.slide,this.picture.full,true);
    this.token=this.desk.owns?this.desk.view.live.desk?.token:undefined;
  }
  move(step:number){
    if(this.query)return;
    void this.show(this.selected+step,this.following);
  }
  key(e:KeyboardEvent){
    if(!this.deck || this.loading)return;
    if(e.key==='/' || /^[0-9]$/.test(e.key)){
      const input=this.search?.nativeElement;
      input?.focus();
      if(e.key==='/')input?.select();
      else this.filter(e.key);
    }else if(this.query)return;
    else if(['ArrowRight','PageDown','ArrowDown',' '].includes(e.key))this.move(1);
    else if(['ArrowLeft','PageUp','ArrowUp'].includes(e.key))this.move(-1);
    else return;
    e.preventDefault();
  }
  ngOnDestroy(){this.generation++;clearTimeout(this.warm);this.deck?.destroy();}
}
