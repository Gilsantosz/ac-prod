import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

// Run after `npm run build -- --manifest`. Budgets cover JavaScript the browser
// must parse at startup, independently of any later PWA offline precaching.
const directory = resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(await readFile(resolve(directory, '.vite/manifest.json'), 'utf8'));
const entryKey = Object.keys(manifest).find(key => manifest[key].isEntry && key.endsWith('.html'));
if (!entryKey) throw new Error('Build manifest has no HTML entry. Build with --manifest first.');
const initial = new Set();
function visit(key) {
  if (initial.has(key)) return;
  if (!manifest[key]) throw new Error(`Missing manifest import: ${key}`);
  initial.add(key);
  for (const imported of manifest[key].imports || []) visit(imported);
}
visit(entryKey);
const modules = await Promise.all([...initial].map(async key => {
  const file = manifest[key].file;
  const path = resolve(directory, file);
  return { file, bytes: (await stat(path)).size, gzipBytes: gzipSync(await readFile(path)).length };
}));
const result = {
  entryBytes: modules[0].bytes,
  initialBytes: modules.reduce((sum, row) => sum + row.bytes, 0),
  initialGzipBytes: modules.reduce((sum, row) => sum + row.gzipBytes, 0),
  budgets: { entryBytes: 800_000, initialBytes: 1_700_000 },
  initialModules: modules,
};
console.log(JSON.stringify(result, null, 2));
if (result.entryBytes > result.budgets.entryBytes || result.initialBytes > result.budgets.initialBytes) {
  throw new Error('Initial page JavaScript exceeds the page-loading budget. Check eager page and report imports.');
}
