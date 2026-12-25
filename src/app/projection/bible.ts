import type { ProjectionLayout } from './projection-model';

// Static Inter Medium metrics (units per em: 2048) keep line positions identical
// across the projector, TV and other desks even before the font loads.
const interAdvances = [
  546, 623, 1012, 1308, 1323, 2034, 1338, 641, 755, 755, 1066, 1367,
  621, 947, 621, 757, 1322, 850, 1262, 1284, 1344, 1235, 1290, 1170,
  1289, 1290, 621, 646, 1367, 1367, 1367, 1080, 2012, 1452, 1345, 1502,
  1478, 1235, 1207, 1531, 1525, 558, 1178, 1408, 1158, 1869, 1549, 1570,
  1314, 1574, 1327, 1323, 1337, 1516, 1452, 2054, 1435, 1426, 1312, 755,
  757, 755, 976, 948, 690, 1163, 1266, 1182, 1266, 1203, 777, 1269,
  1232, 516, 516, 1145, 516, 1819, 1232, 1237, 1266, 1266, 792, 1103,
  697, 1232, 1177, 1698, 1141, 1178, 1145, 902, 708, 902, 1367,
];
export function interWidth(text:string){
  let units=0;
  for(const c of text) units+=interAdvances[c.charCodeAt(0)-32] ?? (c==='’'?568:2048);
  return units*96/2048;
}

export interface Scripture {
  verse: number; line: number; title: string;
  message?: {id:string; reference:string};
  lines: {id: string; verse: number; text: string}[];
}
export interface Desk { owner: string; token: string; bible?: Scripture; deck?: import('./deck-output').DeckSlide; }
export interface Verse { i: number; book: string; ch: number; v: number; raw: string; text: string; words: string; }
const aliases = ('gen ex/exo lev num deut/dt josh/jos judg/jdg ru/rth 1sam/1sa 2sam/2sa 1ki/1kgs 2ki/2kgs 1chr/1ch 2chr/2ch ezr neh est/esth jb ps/psa/psalm prov/pr eccl/ecc sos/song/cant isa jer lam ezek/ezk dan/dn hos jl am ob jon mic nah hab zeph/zep hag zech/zec mal mt/matt mk/mrk lk/luk jn/joh ac rom/ro 1cor/1co 2cor/2co gal eph phil/php col 1th/1thess 2th/2thess 1tim/1ti 2tim/2ti tit phm/philem heb jas/jam 1pet/1pe 2pet/2pe 1jn/1joh 2jn/2joh 3jn/3joh jud rev/re').split(' ');
const normalize = (text: string) => text.toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
export const verseRef = (verse: Verse) => verse.book + ' ' + verse.ch + ':' + verse.v;
export class Bible {
  verses: Verse[] = [];
  books: string[] = [];
  chapters = new Map<string,Verse[][]>();
  private names = new Map<string,string>();
  private cache = new Map<number,string[]>();
  constructor(data: [string,string[][]][]) {
    for(const [k,[book,chapters]] of data.entries()) {
      this.books.push(book);
      for(const name of [book,...aliases[k].split('/')])
        this.names.set(name.toLowerCase().replace(/ /g,''),book);
      this.chapters.set(book,chapters.map((chapter,c)=>chapter.map((raw,v)=>{
        const text = raw.replace(/[{}\[\]]/g,'');
        const verse = {i:this.verses.length,book,ch:c+1,v:v+1,raw,text,words:' '+normalize(text)+' '};
        this.verses.push(verse);
        return verse;
      })));
    }
    if (this.books.length!==66 || this.verses.length!==31102) throw Error('Incomplete Bible');
  }
  chapter(book:string,ch:number){ return this.chapters.get(book)?.[ch-1] || []; }
  search(query:string):Verse[] {
    const q = query.trim().toLowerCase();
    const ref = /^([123]?\s*[a-z][a-z .]*?)\s*(?:(\d+)(?:[:.\s]+([\d,\s\-–]+))?)?$/.exec(q);
    if(ref){
      const name=ref[1].replace(/[ .]/g,'');
      let book=this.names.get(name);
      if(!book && name.length>=3) {
        const choices=this.books.filter(b=>b.toLowerCase().replace(/ /g,'').startsWith(name));
        if(choices.length===1) book=choices[0];
      }
      if(book){
        const chapter=this.chapter(book,Number(ref[2]||1));
        if(!ref[3]) return chapter;
        const result:Verse[]=[];
        for(const part of ref[3].split(',')){
          const [a,b]=part.split(/[-–]/).map(Number);
          if(!chapter[a-1] || (b && (!chapter[b-1] || b<a))) return [];
          result.push(...chapter.slice(a-1,b||a));
        }
        return result;
      }
    }
    const phrase=normalize(q);
    if(!phrase) return [];
    const words=phrase.split(' ').map(w=>' '+w+' ').sort((a,b)=>b.length-a.length);
    const exact:Verse[]=[], others:Verse[]=[];
    for(const v of this.verses) {
      if(!v.words.includes(words[0]) || !words.every(w=>v.words.includes(w))) continue;
      (v.words.includes(' '+phrase+' ')?exact:others).push(v);
    }
    return exact.concat(others);
  }
  // Wrap once per verse. Both layouts use identical line breaks and cursor.
  wrap(index:number) {
    const cached=this.cache.get(index);
    if(cached) return cached;
    const v=this.verses[index];
    const rows:string[]=[];
    // The 1920px canvas reserves a separate number gutter, then a 1660px
    // reading column. Subtitle mode shares the cursor and has more horizontal room.
    const space=interWidth(' ');
    let width=0, row='', red=false;
    for(const word of v.raw.replace(/[\[\]]/g,'').trim().split(/\s+/)) {
      const size=interWidth(word.replace(/[{}]/g,''));
      if(row && width+size>1648) {
        rows.push(row+(red?'}':''));
        row='';width=0;
      }
      row+=(row?' ':red?'{':'')+word;
      width+=size+space;
      for(const c of word) { if(c==='{') red=true; if(c==='}') red=false; }
    }
    if(row)rows.push(row);
    this.cache.set(index,rows);
    return rows;
  }
  frame(verse:number,line:number,layout:ProjectionLayout):Scripture {
    const start=this.verses[verse], lines:Scripture['lines']=[];
    const count=layout==='subtitles'?2:6;
    let end=start;
    for(let i=verse;i<this.verses.length && lines.length<count;i++){
      const v=this.verses[i];
      if(v.book!==start.book || v.ch!==start.ch)break;
      const rows=this.wrap(i);
      for(let j=i===verse?line:0;j<rows.length && lines.length<count;j++){
        lines.push({id:i+':'+j,verse:j===0?v.v:0,text:rows[j]});
        end=v;
      }
    }
    return {verse,line,lines,title:verseRef(start)+(start!==end?'–'+end.v:'')};
  }
  move(frame:Scripture,delta:number,byLine:boolean,layout:ProjectionLayout) {
    let {verse,line}=frame;
    if(byLine){
      line+=delta;
      if(line>=this.wrap(verse).length) {verse++;line=0;}
      if(line<0 && verse>0) line=this.wrap(--verse).length-1;
    } else { verse+=delta; line=0; }
    return !this.verses[verse] || line<0 ? frame : this.frame(verse,line,layout);
  }
}

let loaded:Promise<Bible>|undefined;
export function loadBible() {
  return loaded ??= fetch('/bible/kjv-527dfa3a.json',{cache:'force-cache'})
    .then(response=>response.json()).then(data=>new Bible(data))
    .catch(err=>{loaded=undefined;throw err;});
}
