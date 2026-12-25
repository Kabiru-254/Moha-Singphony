// Optional: independent, static TV-only deployment from a production build.
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const from = resolve('dist/moha-singphony/browser');
const out = resolve('dist/musify-tv-' + Date.now());
const {realtime} = JSON.parse(await readFile(join(from,'config.json'),'utf8'));
const {apiKey,firebaseDatabaseUrl} = realtime;
if (!apiKey || !/^https:\/\/[a-zA-Z0-9.-]+\/?$/.test(firebaseDatabaseUrl))
  throw Error('Missing Firebase web configuration in the production build.');
await mkdir(out);
for (const dir of ['icons','fonts']) await mkdir(join(out,dir));
for (const path of ['display.html','scripture-screen.js','tv.js','icons/musify-dawn.svg','icons/musify-signature.svg','fonts/musify-subtitles.woff',
  'fonts/inter-latin-500.woff2','fonts/inter-latin-500.woff','fonts/inter-license.txt']) {
  try { await copyFile(join(from,path),join(out,path)); }
  catch (err) { if (err.code!=='ENOENT'||path !== 'fonts/musify-subtitles.woff') throw err; }
}
const page=(await readFile(join(from,'tv.html'),'utf8')).replace('/?full=1','https://moha-singphony.web.app/?full=1');
for (const pagePath of ['index.html','tv.html']) await writeFile(join(out,pagePath),page);
await writeFile(join(out,'config.json'), JSON.stringify({realtime:{apiKey,firebaseDatabaseUrl}}));
console.log('Static TV site:',out);
