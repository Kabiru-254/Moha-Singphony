// Local to this browser profile. Never import these records into room state.
'use strict';
importScripts('/message-sources.js');
const normal = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g,'')
  .replace(/[^a-z0-9]+/g,' ').trim();
const clean = (s, max=250) => String(s ?? '').trim().replace(/\s+/g,' ').slice(0,max);
const months='january february march april may june july august september october november december'.split(' ');
const cabTitle='An Exposition of the Seven Church Ages';
const dbReady=new Promise((resolve,reject)=>{
  const req=indexedDB.open('musify-message-library',1);
  req.onupgradeneeded=()=>{
    for(const store of ['documents','index'])req.result.createObjectStore(store);
  };
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>resolve(req.result);
});
let catalog=[], sequence=0, importing=false;
const notify=(type,values={})=>postMessage({type,...values});
function codeOf(value){
  const match=/^(?:19)?(\d\d)[-./ ]?(\d\d)[-./ ]?(\d\d)([a-z]?)$/i.exec(value);
  if(!match)return '';
  const [,yy,mm,dd,session]=match;
  // A zero day/month in the source denotes an incomplete recording date.
  if(dd==='00' && Number(mm)<=12)return yy+'-'+mm+dd+session.toUpperCase();
  const date=new Date(Date.UTC(1900+Number(yy),Number(mm)-1,Number(dd)));
  return date.getUTCMonth()===Number(mm)-1 && date.getUTCDate()===Number(dd)
    ? yy+'-'+mm+dd+session.toUpperCase() : '';
}
function documents(input){
  if(Array.isArray(input))return input.flatMap(documents);
  if(!input || typeof input!=='object')throw Error('Expected a JSON document.');
  if(Array.isArray(input.sermons))return input.sermons.concat(input.churchAgeBook ? documents(input.churchAgeBook):[]);
  if(Array.isArray(input.chapters))return input.chapters.map((chapter,i)=>({
    ...chapter,kind:'cab',chapter:chapter.chapter ?? chapter.number ?? i+1
  }));
  return [input];
}
function prepare(d){
  const cab=d.kind==='cab' || d.type==='cab' || /^CAB\b/i.test(d.id||'');
  const chapter=Number(d.chapter||String(d.id||'').match(/\d+$/)?.[0]||0);
  const code=codeOf(d.id||d.code||'');
  if(!cab && !code)throw Error('Use a sermon code like 63-0728, or mark a book chapter as CAB.');
  if(cab && (!Number.isInteger(chapter)||chapter<0||chapter>99))throw Error('Invalid book chapter.');
  const id=cab?'CAB-'+String(chapter).padStart(2,'0'):code;
  const title=clean(d.title||(cab?cabTitle:''),160);
  if(!title || !Array.isArray(d.paragraphs)||!d.paragraphs.length)throw Error(id+': title or numbered paragraphs missing.');
  const location=clean(d.meta?.location||d.location||'',100);
  const seen=new Set();
  const paragraphs=d.paragraphs.map((p,i)=>{
    const number=Number(p.number ?? p.paragraph);
    const text=typeof p.text==='string'?p.text.trim().replace(/\s+/g,' '):'';
    const page=p.page==null?0:Number(p.page);
    if(!Number.isSafeInteger(number)||number<1||number>99999||!text||seen.has(number)||
        !Number.isInteger(page)||page<0)throw Error(id+': check paragraph '+(i+1)+' for missing text or invalid or duplicate numbers.');
    if(i && number<=Number(d.paragraphs[i-1].number ?? d.paragraphs[i-1].paragraph))throw Error(id+': paragraphs must be in order.');
    seen.add(number);
    return {number,text,page};
  });
  const meta={id,title,location,chapter:cab?chapter:0,cab,
    date:cab?'':[Number(code.slice(5,7))||'',months[Number(code.slice(3,5))-1],'19'+code.slice(0,2)].filter(Boolean).join(' ')};
  // One sorted list per word/document. Store the arrays contiguously, not a JS
  // object per occurrence. A search reads only the matching documents' text.
  const byWord=new Map();
  paragraphs.forEach(({text},i)=>{
    for(const word of new Set(normal(text).split(' '))){
      if(!byWord.has(word))byWord.set(word,[]);
      byWord.get(word).push(i);
    }
  });
  const offsets=new Uint32Array(byWord.size+1);
  let n=0,j=0;
  for(const list of byWord.values())offsets[++j]=n+=list.length;
  const hits=new Uint32Array(n);
  j=0;
  for(const list of byWord.values())hits.set(list,offsets[j++]);
  const index={...meta,words:Array.from(byWord.keys()),offsets,hits,count:paragraphs.length};
  return {doc:{...meta,paragraphs},index};
}
async function writeBatch(items){
  const db=await dbReady;
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(['documents','index'],'readwrite');
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    for(const {doc,index} of items){
      tx.objectStore('documents').put(doc,doc.id);
      tx.objectStore('index').put(index,doc.id);
    }
  });
}
async function restore(){
  const db=await dbReady;
  const ready=[];
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('index');
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    const req=tx.objectStore('index').openCursor();
    req.onsuccess=()=>{
      const cursor=req.result;
      if(!cursor)return;
      const {words,...index}=cursor.value;
      index.lookup=new Map();
      words.forEach((word,i)=>index.lookup.set(word,i));
      index.name=normal(index.title);
      ready.push(index);
      cursor.continue();
    };
  });
  catalog=ready;
  notify('ready',{saved:localCount(),total:messageSource.files.length,sermons:catalog.filter(d=>!d.cab).length,chapters:catalog.filter(d=>d.cab).length,
    count:catalog.reduce((a,b)=>a+b.count,0)});
}
async function read(id){
  const db=await dbReady;
  return new Promise((resolve,reject)=>{
    const req=db.transaction('documents').objectStore('documents').get(id);
    req.onsuccess=()=>req.result?resolve(req.result):reject(Error('Library changed. Reopen The Message.'));
    req.onerror=()=>reject(req.error);
  });
}
let activeDownload=null;
const sourceId=name=>name.split(' ')[0];
const localCount=()=>catalog.filter(d=>d.downloadVersion===messageSource.commit).length;

async function fetchSermon(file,run){
  const url='https://raw.githubusercontent.com/philipatosam/bro-william-branham-sermon-library/'
    +messageSource.commit+'/output/'+encodeURIComponent(file);
  for(let attempt=0;attempt<3;attempt++){
    if(run.stop)return;
    const request=new AbortController();
    run.active.add(request);
    const timer=setTimeout(()=>request.abort(),30000);
    try{
      const response=await fetch(url,{signal:request.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if(response.status===429 || response.status===403){
        run.stop='The source is busy. Resume in a few minutes.';
        return;
      }
      if(!response.ok)throw Error('Download failed');
      const item=prepare(await response.json());
      if(item.doc.id!==sourceId(file))throw Error('Unexpected document');
      item.index.downloadVersion=messageSource.commit;
      return item;
    }catch{
      if(run.stop || attempt===2 || !navigator.onLine)return;
    }finally{clearTimeout(timer);run.active.delete(request);}
    await new Promise(done=>setTimeout(done,800*(attempt+1)));
  }
}

async function download(){
  if(importing)return;
  importing=true;
  sequence++;
  const run=activeDownload={stop:'',active:new Set()};
  const known=new Set(catalog.filter(d=>d.downloadVersion===messageSource.commit).map(d=>d.id));
  const files=messageSource.files.filter(file=>!known.has(sourceId(file)));
  const total=messageSource.files.length;
  let saved=total-files.length,missing=0;
  const progress=()=>notify('status',{text:'Downloading The Message',saved,total});
  try{
    progress();
    // Twelve per checkpoint, at most four simultaneous connections. Only
    // committed document/index pairs are counted when the next run resumes.
    for(let i=0;i<files.length && !run.stop;i+=12){
      const batch=[];
      for(let j=i;j<Math.min(i+12,files.length) && !run.stop;j+=4){
        const slice=files.slice(j,j+4);
        const items=(await Promise.all(slice.map(file=>fetchSermon(file,run)))).filter(Boolean);
        batch.push(...items);
        missing+=slice.length-items.length;
        if(!run.stop && (!navigator.onLine || !items.length && slice.length===4))
          run.stop='Unable to reach the library. Check your connection and resume.';
      }
      if(batch.length){
        await writeBatch(batch);
        saved+=batch.length;
        progress();
      }
    }
    notify('report',{text:saved===total?'':run.stop || missing+' sermons could not be saved. Resume to retry.'});
  }catch(error){
    notify('report',{text:error.name==='QuotaExceededError'?'Storage full. Free up space and resume.':'Download interrupted. Resume to continue.'});
  }finally{
    activeDownload=null;
    notify('status',{text:'Opening the search index…'});
    catalog=[];
    importing=false;
    await restore();
  }
}

async function install({files}){
  if(importing)return;
  importing=true;sequence++;
  let saved=0,issues=0,first='',batch=[];
  const visited=new Set();
  const flush=async()=>{
    if(!batch.length)return;
    await writeBatch(batch);saved+=batch.length;batch=[];
    notify('status',{text:'Saving library · '+saved+' documents'});
  };
  try{
    notify('status',{text:'Reading files…'});
    for(const file of files){
      let docs;
      try{docs=documents(JSON.parse((await file.text()).replace(/^\uFEFF/,'')));}
      catch(e){issues++;first||=(file.name||'Download')+': expected sermon or chapter JSON.';continue;}
      for(let i=0;i<docs.length;i++){
        try{
          const item=prepare(docs[i]);
          if(visited.has(item.doc.id))throw Error('Duplicate ID '+item.doc.id+' in this import.');
          visited.add(item.doc.id);batch.push(item);
        }catch(e){issues++;first||=e.message;}
        docs[i]=null;
        if(batch.length>=12)await flush();
      }
    }
    await flush();
    notify('report',{text:saved+' documents saved locally.'+(issues?' Skipped '+issues+'. '+first:'')});
  }catch(e){
    notify('report',{text:saved+' saved. '+(e.name==='QuotaExceededError'?'Not enough browser storage.':e.message)});
  }finally{
    catalog=[];await restore();importing=false;
  }
}

function parse(q){
  q=q.trim().toLowerCase().replace(/[“”]/g,'"').replace(/[–—]/g,'-');
  const out={words:[],exact:false,query:'',number:0,end:0,page:0};
  const cab=/^(?:cab|church age book)\b/.test(q);
  if(cab){
    out.cab=true;
    q=q.replace(/^(?:cab|church age book)\s*/,'');
    const chapter=/^(?:ch(?:apter)?\.?\s*)(\d+)\b/.exec(q);
    if(chapter){out.chapter=+chapter[1];q=q.slice(chapter[0].length).trim();}
    const page=/^(?:page|pg\.?)\s*(\d+)\b/.exec(q);
    if(page){out.page=+page[1];q=q.slice(page[0].length).trim();}
  }
  const code=/^((?:19)?\d\d[-/. ]?\d\d[-/. ]?\d\d(?:[a-z](?=$|[\s:#,]))?)(?=$|[\s:#,]|p\d)/i.exec(q);
  if(code){
    out.code=codeOf(code[1]);
    out.invalid=!out.code;
    q=q.slice(code[0].length).trim();
  }
  const date=/^(?:([a-z]+)\s+)?(19\d\d)$/.exec(q);
  if(date && !out.code && !cab && (!date[1]||months.some(m=>m.startsWith(date[1])&&date[1].length>=3))){
    out.year=date[2];
    out.month=date[1];
    return out;
  }
  const para=/(?:^|[\s,:#]+)(?:(?:para(?:graph)?|par|p|¶|§)\.?\s*)?(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(q);
  if(para){
    out.number=+para[1];out.end=+(para[2]||0);
    if(!out.number||out.end && out.end<out.number)out.invalid=true;
    q=q.slice(0,para.index).trim();
  }
  out.exact=/^".+"$/.test(q);
  out.query=normal(q);
  if(out.query)out.words=[...new Set(out.query.split(' '))];
  return out;
}
function candidates(d,words){
  const lists=[];
  for(const word of words){
    const i=d.lookup.get(word);
    if(i===undefined)return [];
    lists.push(d.hits.subarray(d.offsets[i],d.offsets[i+1]));
  }
  lists.sort((a,b)=>a.length-b.length);
  let hits=lists[0];
  for(const list of lists.slice(1)){
    let j=0;
    hits=hits.filter(id=>{
      while(j<list.length && list[j]<id)j++;
      return list[j]===id;
    });
    if(!hits.length)break;
  }
  return hits;
}
function snippet(text,words){
  if(!text)return [];
  const keys=new Set(words);
  const tokens=Array.from(text.matchAll(/[a-z0-9’']+/gi));
  const matches=tokens.filter(m=>keys.has(normal(m[0])));
  const from=Math.max(0,(matches[0]?.index||0)-54), to=Math.min(text.length,from+185);
  let cursor=from;
  const parts=[];
  if(from)parts.push({text:'…'});
  for(const match of matches){
    if(match.index>=to)break;
    if(cursor<match.index)parts.push({text:text.slice(cursor,match.index)});
    parts.push({text:match[0],hit:true});cursor=match.index+match[0].length;
  }
  if(cursor<to)parts.push({text:text.slice(cursor,to)});
  if(to<text.length)parts.push({text:'…'});
  return parts;
}
async function search({query,scope,request,limit=40}){
  const ticket=++sequence;
  const ref=parse(query);
  const results=[];
  const exact=[],loose=[];
  const done=(more=false)=>{if(ticket===sequence)notify('results',{request,more,results:results.map(({excerpt,...row})=>({
    ...row,parts:snippet(excerpt,ref.words)
  }))});};
  if(ref.invalid)return done();
  const choices=catalog.filter(d=>{
    if((scope==='cab'||ref.cab)&&!d.cab || scope==='sermons'&&d.cab)return false;
    if(ref.chapter!==undefined && ref.chapter!==d.chapter)return false;
    if(ref.code && (d.cab || !d.id.startsWith(ref.code)))return false;
    if(ref.year && (!d.date.endsWith(ref.year) || ref.month && !(' '+d.date).includes(' '+ref.month)))return false;
    return true;
  });
  function row(d,para,match){
    return {id:d.id,title:d.title,date:d.date,location:d.location,cab:d.cab,chapter:d.chapter,
      number:para?.number||0,page:para?.page||0,end:ref.end||0,excerpt:para?.text||'',match};
  }
  const titles=ref.exact?[]:choices.filter(d=>ref.words.every(w=>d.name.includes(w)))
    .sort((a,b)=>Number(b.name===ref.query)-Number(a.name===ref.query));
  for(const d of titles){
    if(ticket!==sequence)return;
    if(results.length>=limit)return done(true);
    if(ref.number || ref.page){
      const doc=await read(d.id);
      const para=doc.paragraphs.find(p=>(!ref.number||p.number===ref.number)&&(!ref.page||p.page===ref.page));
      if(para && (!ref.end||doc.paragraphs.some(p=>p.number===ref.end)))results.push(row(d,para,'reference'));
    }else results.push(row(d,null,'title'));
  }
  if(!ref.words.length || ref.number || ref.page)return done();
  for(const d of choices){
    if(ticket!==sequence)return;
    const matches=candidates(d,ref.words);
    if(!matches.length)continue;
    const doc=await read(d.id);
    for(const i of matches){
      const para=doc.paragraphs[i];
      if(!para)continue;
      const phrase=(' '+normal(para.text)+' ').includes(' '+ref.query+' ');
      if(phrase)exact.push(row(d,para,'phrase'));
      else if(!ref.exact&&loose.length<=limit)loose.push(row(d,para,'words'));
      if(exact.length+results.length>limit)break;
    }
    if(exact.length+results.length>limit)break;
  }
  const found=[...results,...exact,...loose];
  results.splice(0,results.length,...found.slice(0,limit));
  done(found.length>limit);
}
async function handle(data){
  switch(data.type){
    case 'init': return restore();
    case 'search': return search(data);
    case 'read': {
      const doc=await read(data.id);
      notify('document',{request:data.request,doc});return;
    }
    case 'download': return download();
    case 'pause':
      if(activeDownload){
        activeDownload.stop='Download paused. Your progress is saved.';
        for(const controller of activeDownload.active)controller.abort();
      }
      return;
    case 'install': return install(data);
    case 'clear': {
      if(importing)return;
      sequence++;
      const db=await dbReady;
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(['documents','index'],'readwrite');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
        tx.objectStore('documents').clear();tx.objectStore('index').clear();
      });
      return restore();
    }
  }
}
self.onmessage=e=>handle(e.data).catch(error=>notify('error',{text:error.message||'Unable to open the local library.'}));
