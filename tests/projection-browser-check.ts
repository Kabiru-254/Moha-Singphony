import '@angular/compiler';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { initializeApp, deleteApp } from 'firebase/app';
import { getDatabase, connectDatabaseEmulator, ref, set, get, goOffline } from 'firebase/database';
import { MessageService } from '../src/app/services/message.service';
import { SongService } from '../src/app/services/song.service';
import { projectionSlides } from '../src/app/projection/projection-model';
const room = `browser-check-${Date.now()}`;
const app = initializeApp({projectId: 'demo-musify', databaseURL: 'https://demo-musify-default-rtdb.firebaseio.com'}, room);
const db = getDatabase(app); connectDatabaseEmulator(db, '127.0.0.1', 9000);
const root = resolve('dist/moha-singphony/browser');
const server = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://localhost');
  if (url.pathname === '/config.json') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ realtime: { projectId: 'demo-musify', roomId: room } })); return;
  }
  const file = resolve(root, '.' + url.pathname);
  if (!file.startsWith(root + '/')) { res.writeHead(403); res.end(); return; }
  try {
    const content = await readFile(file);
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff': 'font/woff' } as any)[extname(file)] || 'application/octet-stream'); res.end(content);
  } catch { res.setHeader('Content-Type', 'text/html'); res.end(await readFile(root + '/index.html')); }
});
await new Promise<void>(r => server.listen(4301, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'] || undefined, headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
// Fonts are bundled; external web fonts are irrelevant to these checks.
await context.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
const errors: string[] = [];
context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
const messages = new MessageService(), songs = new SongService(messages);
const lyric = 'Take my will, and make it Thine;\nIt shall be no longer mine;\nTake my heart, it is Thine own;\nIt shall be Thy royal throne.\nIt shall be Thy royal throne.';
const song = { id: 1, title: 'Take my life', keys: ['C'], tempo: 0, structure: [], lyrics: `Verse 1\n${lyric}\n\nChorus\nI will sing forever\n\nVerse 2\nTake my voice and let me sing` };
songs.broadcastCatalogueSong(song, 'C');
songs.projectSlide(songs.snapshot().current.playbackId!, projectionSlides(song)[0].id);
await set(ref(db, `musifyV2/rooms/${room}`), { live: songs.snapshot() });
const source = {
  1: { songId: 1, book: 1, songNo: 1, title: 'Look and Live', alias: '', lyrics: 'Verse 1\nLook and live, my brother live\n\nChorus\nLook to Jesus now and live' },
  2: { songId: 2, book: 1, songNo: 2, title: 'Unrelated', alias: '', lyrics: 'Look above\nAnd always live with joy' },
};
await set(ref(db, `musifyV2/catalogues/${room}`), { source, meta: { books: {1:{bookId:1,title:'Songs of Worship',subTitle:''}}, lastSync:Date.now() } });
const suffix = `?backend=emulator&room=${room}`;
try {
  const desk = await context.newPage(), output = await context.newPage();
  await desk.goto('http://127.0.0.1:4301/projection-team' + suffix);
  await output.goto('http://127.0.0.1:4301/projection-output' + suffix);
  await output.locator('app-lyric-canvas p').waitFor();
  for (const [width, height] of [[663,362],[664,363],[800,600],[1365,737],[1920,1080]]) {
    await output.setViewportSize({ width, height });
    await output.waitForTimeout(150);
    const metrics = await output.locator('app-lyric-canvas main').evaluate(host => {
      const p = host.querySelector('p')!;
      const content = host.firstElementChild as HTMLElement;
      const box = p.getBoundingClientRect(); const style = getComputedStyle(host);
      return { font: parseFloat(getComputedStyle(p).fontSize), scale:style.getPropertyValue('--copy-scale'),
        textHeight: box.height, available: host.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),
        scroll:content.scrollWidth, availableWidth:host.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight) };
    });
    console.log('OUTPUT SIZE', width, height, metrics);
    assert.ok(metrics.font >= width * .025, `Text collapsed at ${width}`);
    assert.ok(metrics.textHeight <= metrics.available + 2);
    assert.ok(metrics.scroll <= metrics.availableWidth + 2);
  }
  await desk.getByLabel('Background', {exact:true}).selectOption('light');
  await output.waitForFunction(() => getComputedStyle(document.querySelector('app-lyric-canvas p')!).color === 'rgb(0, 0, 0)');
  assert.equal(await output.locator('.surface').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(255, 255, 255)');
  console.log('PASS white theme reaches independent output');
  await desk.getByRole('button', {name:'Find & project',exact:true}).click();
  await desk.getByRole('searchbox').fill('look and live');
  await desk.waitForTimeout(250);
  await desk.locator('.results article').first().waitFor();
  assert.equal(await desk.locator('.results article').count(), 1);
  await desk.locator('.results .song').click();
  await output.waitForFunction(() => document.querySelector('app-lyric-canvas p')?.textContent?.includes('Look and live'));
  let saved = (await get(ref(db, `musifyV2/rooms/${room}/live`))).val();
  assert.equal(saved.current.song.title, song.title);
  assert.equal(saved.current.currentKey, 'C');
  console.log('PASS catalogue phrase selection projects directly without altering leader state');
  const started = performance.now();
  await desk.getByRole('button', {name:'Next →',exact:true}).click();
  await output.waitForFunction(() => document.querySelector('app-lyric-canvas p')?.textContent?.includes('Look to Jesus'));
  console.log('LOCAL EMULATOR click-to-output observed ms', Math.round(performance.now()-started));
  await desk.waitForFunction(() => !document.querySelector('.preview-heading')?.textContent?.includes('Sending'));
  await desk.getByRole('button', {name:'Hide lyrics',exact:true}).click();
  await output.locator('app-lyric-canvas p').waitFor({state:'detached'});
  await desk.getByRole('button', {name:'Show lyrics',exact:true}).click();
  await output.locator('app-lyric-canvas p').waitFor();
  console.log('PASS blank/restore and cross-window navigation');
  await desk.waitForTimeout(300);
  await desk.getByRole('button', {name:'Follow song leader',exact:true}).click();
  await output.waitForFunction(() => document.querySelector('app-lyric-canvas p')?.textContent?.includes('Take my will'));
  console.log('PASS follow song leader restores prior frame');
  // The catalogue should be usable from IndexedDB before its next Firebase download.
  await desk.waitForTimeout(500);
  await desk.reload();
  await desk.getByRole('button', {name:'Find & project',exact:true}).waitFor();
  await desk.getByRole('button', {name:'Find & project',exact:true}).click();
  await desk.locator('.results article').first().waitFor();
  const cache = await desk.evaluate(() => new Promise<boolean>(resolve => {
    const req=indexedDB.open('musify-catalogue-cache'); req.onsuccess=()=> {
      const db=req.result;const tx=db.transaction('catalogues');const count=tx.objectStore('catalogues').count();
      count.onsuccess=()=>resolve(count.result>0);tx.oncomplete=()=>db.close();
    }; req.onerror=()=>resolve(false);
  }));
  assert.equal(cache,true);
  assert.deepEqual(errors, []);
  console.log('PASS catalogue cache survives reload; no browser runtime errors');
} finally {
  await browser.close(); await new Promise<void>(r=>server.close(()=>r()));
  await set(ref(db, `musifyV2/rooms/${room}`),null);
  await set(ref(db, `musifyV2/catalogues/${room}`),null);
  goOffline(db); await deleteApp(app);
}
