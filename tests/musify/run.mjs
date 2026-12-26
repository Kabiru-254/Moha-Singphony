import { buildSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  rmSync,
  copyFileSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(base, '../..');
const tmp = mkdtempSync(join(base, '.demo-'));
function invoke(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: tmp,
    stdio: 'inherit',
    timeout: 120000,
    ...opts,
  });
  if (r.status !== 0) throw r.error || Error('Failed: ' + args.join(' '));
}
try {
  mkdirSync(join(tmp, 'scripts'));
  for (const f of ['spark-rules.mjs', 'display-validation.json'])
    copyFileSync(join(root, 'scripts', f), join(tmp, 'scripts', f));
  invoke(process.execPath, ['scripts/spark-rules.mjs', 'demoOwner1234567890']);
  writeFileSync(
    join(tmp, 'firebase.json'),
    JSON.stringify({
      database: { rules: 'database.spark.rules.json' },
      emulators: {
        database: { host: '127.0.0.1', port: 9101 },
        ui: { enabled: false },
      },
    }),
  );
  const tests = [
    'service-regression.ts',
    'lyrics-search-regression.ts',
    'catalogue-selection-regression.ts',
    'spark.mjs',
    'catalogue-regression.ts',
    'projection.ts',
    'cue-lyrics-regression.ts',
    'songbook-library-regression.ts',
    'update-regression.ts',
    'overwrite-regression.ts',
  ];
  for (const [i, file] of tests.entries())
    buildSync({
      entryPoints: [join(base, file)],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      outfile: join(tmp, i + '.mjs'),
    });
  writeFileSync(
    join(tmp, 'execute.mjs'),
    `
 import {spawnSync} from 'node:child_process';
 if(process.env.FIREBASE_DATABASE_EMULATOR_HOST!=='127.0.0.1:9101') throw Error('Local emulator required');
 const env={...process.env};
 // The Node Firebase socket client otherwise proxies loopback traffic.
 delete env.HTTP_PROXY;delete env.http_proxy;
 for(const i of ${JSON.stringify(tests.map((_,i)=>i))}){
   const r=spawnSync(process.execPath,[i+'.mjs','--emulator'],{env,stdio:'inherit',timeout:45000});
   if(r.status!==0)process.exitCode=1;
 }
 `,
  );
  invoke(process.execPath, [
    join(root, 'node_modules/firebase-tools/lib/bin/firebase.js'),
    'emulators:exec',
    '--config',
    'firebase.json',
    '--project',
    'demo-musify',
    '--only',
    'database',
    'node execute.mjs',
  ]);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
