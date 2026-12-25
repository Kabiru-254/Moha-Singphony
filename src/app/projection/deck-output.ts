import {Injectable,OnDestroy,signal} from '@angular/core';

/** The only PowerPoint data allowed into the live room. */
export interface DeckSlide {
  id:string;
  number:number;
  image:string;
}
export function validSlideImage(image:unknown):image is string {
  return typeof image==='string' && /^data:image\/(jpeg|png);base64,[a-zA-Z0-9+/]+=*$/.test(image);
}

/** Share only the current high-resolution picture between the operator and the
 * same-origin HDMI window. The smaller live image works on any other device. */
@Injectable({providedIn:'root'})
export class DeckOutput implements OnDestroy {
  private channel?:BroadcastChannel;
  private current?:{id:string;image:string};
  private wanted='';
  readonly picture=signal<{id:string;image:string}|null>(null);
  constructor(){
    if(typeof BroadcastChannel==='undefined')return;
    try{
      this.channel=new BroadcastChannel('musify-deck-image-v1');
      this.channel.onmessage=({data})=>{
        if(!data?.id)return;
        if(data.request && this.current?.id===data.id){
          this.channel?.postMessage(this.current);
        }else if(data.id===this.wanted && validSlideImage(data.image)){
          this.picture.set({id:data.id,image:data.image});
        }
      };
    }catch{ /* Use the public resolution when local channels are disabled. */ }
  }
  hold(id:string,image:string){
    this.current={id,image};
    if(this.wanted===id)this.picture.set(this.current);
  }
  show(frame?:DeckSlide){
    const id=frame?.id || '';
    if(this.wanted===id)return;
    this.wanted=id;
    this.picture.set(this.current?.id===id?this.current:null);
    if(id && !this.picture())this.channel?.postMessage({request:true,id});
  }
  ngOnDestroy(){this.channel?.close();}
}
