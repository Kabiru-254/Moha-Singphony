import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const file=join(root,'public','config.json');
const cli=join(root,'node_modules','firebase-tools','lib','bin','firebase.js');
function configure(){
  const old=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
  const rt=old.realtime||{};
  const project=process.argv[2]||rt.projectId;
  const app=process.argv[3];
  if(!project || !/^[a-z][a-z0-9-]{4,29}$/.test(project) || project.startsWith('demo-'))
    throw Error('Run node scripts/configure-google.mjs YOUR_FIREBASE_PROJECT_ID [WEB_APP_ID].');
  if(rt.projectId && rt.projectId!==project) throw Error('config.json belongs to another project. No changes written.');
  if(!existsSync(cli))throw Error('Install project dependencies including firebase-tools first.');
  function query(...args){
    const options=[...args,'--project',project,'--non-interactive','--json'];
    let output;
    try{output=execFileSync(process.execPath,[cli,...options],{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024,timeout:60000,stdio:['ignore','pipe','pipe']});}
    catch {throw Error('Could not read '+project+'. Check npx firebase login and npx firebase apps:list WEB --project '+project+'.');}
    let data;
    try{data=JSON.parse(output)}catch{throw Error('Expected JSON from firebase-tools. Run npx firebase apps:list WEB --project '+project+' to check access.');}
    if(data.status!=='success')throw Error('Firebase CLI could not read the web app settings.');
    return data.result;
  }
  const apps=query('apps:list','WEB');
  if(!Array.isArray(apps)||!apps.length) throw Error('No Firebase web app. In Project settings → General → Your apps, register a Web app, then rerun this command.');
  const selected=app||rt.appId||(apps.length===1?apps[0].appId:'');
  if(!selected||!apps.some(item=>item.appId===selected)){
    for(const item of apps)console.log(item.displayName||'Web app',item.appId);
    throw Error('Choose your Musify app: node scripts/configure-google.mjs '+project+' WEB_APP_ID');
  }
  const cfg=query('apps:sdkconfig','WEB',selected)?.sdkConfig;
  if(!cfg?.appId||cfg.appId!==selected||cfg.projectId!==project||!cfg.apiKey||!cfg.authDomain)
    throw Error('Incomplete or mismatched web app settings. No files changed.');
  const databaseURL=cfg.databaseURL||rt.firebaseDatabaseUrl;
  if(!databaseURL)throw Error('No default database URL. Check public/config.json → realtime.firebaseDatabaseUrl.');
  const u=new URL(databaseURL);
  if(u.protocol!=='https:' || u.username || u.password || u.pathname!=='/' || u.search || u.hash ||
     !/^[a-z0-9.-]+\.(firebaseio\.com|firebasedatabase\.app)$/.test(u.hostname))throw Error('Expected a Firebase database URL.');
  if(rt.firebaseDatabaseUrl && new URL(rt.firebaseDatabaseUrl).origin!==u.origin)throw Error('Existing database differs from the Firebase default. Check the project before proceeding.');
  old.realtime={...rt,projectId:project,apiKey:cfg.apiKey,authDomain:cfg.authDomain,appId:cfg.appId,firebaseDatabaseUrl:u.origin};
  if(existsSync(file)){
    const folder=join(root,'.musify-local');
    mkdirSync(folder,{recursive:true,mode:0o700});
    writeFileSync(join(folder,'config-'+Date.now()+'.backup'),readFileSync(file),{flag:'wx',mode:0o600});
  }
  mkdirSync(join(root,'public'),{recursive:true});
  const tmp=file+'.'+process.pid+'.tmp';
  writeFileSync(tmp,JSON.stringify(old,null,2)+'\n',{flag:'wx'});
  renameSync(tmp,file);
  console.log('Configured public/config.json for '+project+'. No deployment or database changes.');
}
try {configure()} catch(error){console.error(error.message);process.exitCode=1;}
