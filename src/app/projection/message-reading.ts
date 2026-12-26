import {interWidth, type Scripture} from './bible';

export interface Paragraph {number:number; text:string; page:number}
export interface Source {id:string; title:string; date:string; location:string; cab:boolean; chapter:number}
export interface DocumentText extends Source {paragraphs:Paragraph[]}
export interface Match extends Source {number:number; end:number; parts:{text:string;hit?:boolean}[]; page:number; match:string}

export function label(doc:Source,page=0) {
  return (doc.cab ? ['Church Age Book','Ch. '+doc.chapter,page?'p. '+page:''] :
    [doc.id,doc.date.replace(/[a-z]/,c=>c.toUpperCase()),doc.location]).filter(Boolean).join(' · ');
}
interface Row {p:Paragraph; start:number; end:number}

// Keep absolute offsets in the normalised source. Only the current lines leave this browser.
export class Reading {
  rows:Row[]=[];
  line=0;
  constructor(readonly doc:DocumentText, number:number, end=0, selection?:[number,number]){
    for(const p of doc.paragraphs){
      if(selection && number!==p.number)continue;
      if(end && (p.number<number || p.number>end))continue;
      if(number===p.number)this.line=this.rows.length;
      const [from,to]=selection ?? [0,p.text.length];
      let start=-1,last=0,width=0;
      for(const m of p.text.slice(from,to).matchAll(/\S+/g)){
        const pos=from+m.index, w=interWidth(m[0]);
        if(start>=0 && width+interWidth(' ')+w>(start===0 ? 1500 : 1690)){
          this.rows.push({p,start,end:last});
          start=-1;
        }
        if(start===-1){start=pos;width=w;}
        else width+=interWidth(' ')+w;
        last=pos+m[0].length;
      }
      if(start!==-1)this.rows.push({p,start,end:last});
    }
    if(!this.rows.length)throw Error('No readable text in the selection.');
  }
  get paragraph(){return this.rows[this.line].p;}
  visible(size:number){return this.rows.slice(this.line,this.line+size);}
  reference(size:number){
    const last=this.visible(size).at(-1)!.p.number;
    const first=this.paragraph;
    return label(this.doc,first.page)+' · ¶ '+first.number+(last!==first.number?'–'+last:'');
  }
  frame(size:2|6):Scripture{
    const {title,id}=this.doc;
    return {
      title,verse:this.paragraph.number,line:this.line,
      message:{id,reference:this.reference(size)},
      lines:this.visible(size).map(({p,start,end})=>({
        id:id+':'+p.number+':'+start,verse:start===0?p.number:0,
        text:p.text.slice(start,end)
      }))
    };
  }
}
