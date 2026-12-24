import { buildSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = fileURLToPath(new URL('.',import.meta.url));
const tmp = mkdtempSync(join(base, '.local-'));
try {
  for (const name of ['cue-lyrics-regression','catalogue-selection-regression','lyrics-search-regression','service-regression']) {
    const outfile=join(tmp,name+'.mjs');
    buildSync({entryPoints:[join(base,name+'.ts')],bundle:true,platform:'node',
      format:'esm',packages:'external',outfile});
    const result=spawnSync(process.execPath,[outfile],{stdio:'inherit',timeout:45000});
    if (result.status !== 0) throw result.error || Error('Failed: '+name);
  }
} finally {
  rmSync(tmp,{recursive:true,force:true});
}
