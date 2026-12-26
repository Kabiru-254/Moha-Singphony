import type {DeckCache} from './powerpoint-library';
import type {DeckSlide} from './deck-output';
import { normalizePowerPoint } from './powerpoint-normalizer';

interface Presentation {
  slideCount:number;
  slideSize:{width:number;height:number};
  text(index:number):string;
  render(index:number,canvas:HTMLCanvasElement,opts:{width:number;height:number;dpr:number;zoom:number}):Promise<{complete:boolean}>;
  textLayer(index:number,opts:{width:number;height:number;dpr:number}):Array<{y:number;size:number;rotation:number;text:string}>;
  pendingAssetCount():number;
  destroy():void;
}
interface Module {Presentation:{open(file:File):Promise<Presentation>}}
export interface PagePicture {full:string; slide:DeckSlide}
export interface SlideEntry {index:number;title:string;text:string;key:string}
const normalize=(s:string)=>s.normalize('NFKD').toLowerCase()
  .replace(/\p{M}|['’]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const yieldBrowser=()=>new Promise<void>(resolve=>setTimeout(resolve,0));


export function findSlides(rows:SlideEntry[],query:string){
  const q=query.trim();
  if(!q)return rows;
  const num=/^(?:slide\s*#?\s*|#\s*)?(\d+)$/i.exec(q);
  if(num)return rows.filter(r=>r.index+1===Number(num[1]));
  const phrase=normalize(q);
  if(!phrase)return [];
  const exact=/^["“].+["”]$/.test(q);
  const terms=phrase.split(' ');
  const direct:SlideEntry[]=[],other:SlideEntry[]=[];
  for(const row of rows){
    if(row.key.includes(phrase))direct.push(row);
    else if(!exact && terms.every(term=>row.key.includes(term)))other.push(row);
  }
  return direct.concat(other);
}

// The public display is a single string capped at 50,000 characters.
// Text-heavy slides often fit as lossless PNG. Reduce photos progressively.
function forTV(source:HTMLCanvasElement){
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d')!;
  for(const maxWidth of [1600,1280,1000,800,640,480,320]){
    const ratio=Math.min(1,maxWidth/source.width,maxWidth*9/16/source.height);
    canvas.width=Math.max(1,Math.round(source.width*ratio));
    canvas.height=Math.max(1,Math.round(source.height*ratio));
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    if(maxWidth===1600){
      const png=canvas.toDataURL('image/png');
      if(png.length<=50000)return png;
    }
    const jpg=canvas.toDataURL('image/jpeg',maxWidth>=1000 ? .84 : maxWidth>=480 ? .74 : .48);
    if(jpg.length<=50000)return jpg;
  }
  throw Error('Could not prepare a TV-sized image.');
}

export class PowerPoint {
  readonly entries:SlideEntry[]=[];
  private destroyed=false;
  private cache=new Map<number,Promise<PagePicture>>();
  private constructor(private deck:Presentation,readonly name:string, public prepared?:File){}
  static validate(file:File){
    if(!/\.pptx$/i.test(file.name))throw Error('Choose a PowerPoint file ending in .pptx.');
    if(file.size>120*1024*1024)throw Error('This file exceeds 120 MB. Compress its pictures or split the deck.');
  }
  static async open(file:File, saved?:DeckCache){
    this.validate(file);
    const url=new URL('/slides/pptx-1.0.0/index.js',location.origin);
    const [engine,prepared]: [Module,File]=await Promise.all([
      import(/* @vite-ignore */ url.href),
      saved ? (saved.prepared || file) : normalizePowerPoint(file)
    ]);
    const deck=await engine.Presentation.open(prepared);
    const result=new PowerPoint(deck,file.name.replace(/\.pptx$/i,''),!saved && file!==prepared?prepared:undefined);
    try{
      if(!deck.slideCount || !deck.slideSize.width || !deck.slideSize.height)throw Error('Empty presentation');
      for(let i=0;i<deck.slideCount;i++){
        result.entries.push(saved?.entries[i] ?? {index:i,title:'Slide '+(i+1),text:'',key:''});
      }
      return result;
    }catch(e){result.destroy();throw e;}
  }
  // Presentation.text lays out slides. Make number jumps available first,
  // then build the phrase index in small chunks between browser paints.
  async indexText(progress:()=>void){
    let started=performance.now();
    for(const row of this.entries){
      if(this.destroyed)return false;
      const text=this.deck.text(row.index).trim();
      row.text=text;
      row.key=normalize(text);
      row.title=text.split(/[\r\n]+/)[0]?.trim().slice(0,90) || 'No searchable text';
      if(performance.now()-started>=10){
        progress();
        await yieldBrowser();
        started=performance.now();
      }
    }
    return true;
  }
  picture(index:number):Promise<PagePicture>{
    const cached=this.cache.get(index);
    if(cached)return cached;
    const task=this.render(index).catch(e=>{this.cache.delete(index);throw e;});
    this.cache.set(index,task);
    for(const key of this.cache.keys())if(Math.abs(key-index)>3)this.cache.delete(key);
    return task;
  }
  // Measure before rasterisation: CSS alone cannot recover a clipped footer.
  private readonly zooms=new Map<number,number>();
  private fitFooter(index:number) {
    const prior=this.zooms.get(index);
    if(prior!==undefined)return prior;
    const {width,height}=this.deck.slideSize;
    let bottom=0;
    for(const run of this.deck.textLayer(index,{width,height,dpr:1})){
      if(!run.text.trim() || run.rotation || run.y>height+run.size || run.y<height*.8)continue;
      bottom=Math.max(bottom,(run.y+run.size*.25)/height);
    }
    const zoom=bottom>.954 ? Math.max(.85,.454/(bottom-.5)) : 1;
    this.zooms.set(index,zoom);
    return zoom;
  }
  private async canvas(index:number, width:number, height:number){
    const native=this.deck.slideSize,scale=Math.min(width/native.width,height/native.height);
    const canvas=document.createElement('canvas');
    const options={width:Math.round(native.width*scale),height:Math.round(native.height*scale),dpr:1,zoom:this.fitFooter(index)};
    const until=performance.now()+15000;
    while(!this.destroyed){
      const result=await this.deck.render(index,canvas,options);
      if(result.complete){
        if(options.zoom<1){
          const ctx=canvas.getContext('2d')!;
          const inset=(1-options.zoom)/2;
          const [r,g,b]=ctx.getImageData(Math.ceil(canvas.width*inset)+2,Math.ceil(canvas.height*inset)+2,1,1).data;
          ctx.globalCompositeOperation='destination-over';
          ctx.fillStyle='rgb('+r+','+g+','+b+')';
          ctx.fillRect(0,0,canvas.width,canvas.height);
        }
        return canvas;
      }
      while(!this.destroyed && this.deck.pendingAssetCount() && performance.now()<until)
        await new Promise(resolve=>setTimeout(resolve,16));
      if(performance.now()>until)throw Error('Picture decoding timed out.');
    }
    throw Error('Presentation closed');
  }
  async thumbnail(index:number){
    const canvas=await this.canvas(index,320,180);
    return canvas.toDataURL('image/jpeg',.80);
  }
  private async render(index:number){
    const canvas=await this.canvas(index,1920,1080);
    const image=forTV(canvas);
    return {full:canvas.toDataURL('image/jpeg',.96),slide:{id:crypto.randomUUID(),number:index+1,image}};
  }
  destroy(){this.destroyed=true;this.cache.clear();this.deck.destroy();}
}
