'use strict';
// Optional: seed a room whose old realtime.catalogueId was NOT the room code.
// Uses local Application Default Credentials. Never deploy this script with the app.
const {createRequire}=require('node:module');
const fromFunctions=createRequire(require.resolve('../functions/package.json'));
const {initializeApp,applicationDefault,deleteApp}=fromFunctions('firebase-admin/app');
const {getDatabase}=fromFunctions('firebase-admin/database');
const [source,destination,commit]=process.argv.slice(2);
const valid=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id);
async function copy(){
  if(!valid(source)||!valid(destination)||source===destination || (commit && commit!=='--copy'))
    throw Error('Expected: SOURCE_CATALOGUE TARGET_ROOM [--copy]. IDs must differ.');
  const {firebaseDatabaseUrl:databaseURL,projectId}=require('../public/config.json').realtime;
  if(!projectId||!databaseURL)throw Error('Check public/config.json first.');
  if(!/^https:\/\/[a-zA-Z0-9.-]+\.(?:firebaseio\.com|firebasedatabase\.app)\/?$/.test(databaseURL))
    throw Error('Expected a Firebase Realtime Database endpoint.');
  const app=initializeApp({credential:applicationDefault(),projectId,databaseURL});
  try{
    const db=getDatabase(app);
    const catalogues=db.ref('musifyV2/catalogues');
    const target=catalogues.child(destination);
    if((await db.ref('musifyAccess/registry/'+destination).get()).exists())
      throw Error('Register the room only AFTER the copy. This target is already registered.');
    if((await target.get()).exists()) throw Error('Target catalogue exists; no overwrite permitted.');
    const old=await catalogues.child(source).get();
    if(!old.exists())throw Error('Source catalogue missing.');
    console.log('Database:',databaseURL,'Copy:',source,'→',destination);
    if(commit!=='--copy'){console.log('Dry run. Verify source and destination before adding --copy.');return;}
    const result=await target.transaction(current=>current===null?old.val():undefined);
    if(!result.committed)throw Error('Target changed. No copy made.');
    console.log('Catalogue copied. Source untouched.');
  }finally{await deleteApp(app);}
}
copy().catch(e=>{console.error(e.message);process.exitCode=1;});
