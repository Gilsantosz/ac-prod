import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';

const directory = resolve(process.env.LEOFLOW_STAGE_BROWSER_DIST || '');
if (!/^\/private\/tmp\/leoflow-stage-browser-[a-z0-9-]+$/.test(directory)
  || (await lstat(directory)).isSymbolicLink()) throw new Error('An isolated staging build directory is required.');
const contract = JSON.parse(await readFile(resolve(directory, 'staging-browser-build.json'), 'utf8'));
if (contract.project_ref !== 'smnsihksrhzbkhcbdjfu' || contract.source_sha !== process.env.LEOFLOW_STAGE_BROWSER_SOURCE_SHA)
  throw new Error('The local preview is not bound to this staging source.');
await preview({ base: '/ac-prod/', build: { outDir: directory },
  preview: { host: '127.0.0.1', port: 4174, strictPort: true } });
