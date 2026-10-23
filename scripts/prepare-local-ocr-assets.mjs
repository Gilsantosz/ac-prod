import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Locked, same-origin assets. No CDN or network fetch in this build step.
const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'public/ocr/tesseract');
const files = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/LICENSE.md', 'licenses/tesseract.js.txt'],
  ['tesseract.js-core/LICENSE', 'licenses/tesseract.js-core.txt'],
  ['@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', 'lang/por.traineddata.gz'],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].flatMap(variant => ['wasm.js', 'wasm'].map(ext =>
    [`tesseract.js-core/tesseract-core-${variant}.${ext}`, `core/tesseract-core-${variant}.${ext}`])),
];
const manifest = { packages: {}, assets: [] };
for (const name of ['tesseract.js', 'tesseract.js-core', '@tesseract.js-data/por']) {
  const pkg = JSON.parse(await readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
  manifest.packages[name] = { version: pkg.version, license: pkg.license };
}
for (const [source, target] of files) {
  const sourcePath = path.join(root, 'node_modules', source);
  const bytes = await readFile(sourcePath);
  await mkdir(path.dirname(path.join(output, target)), { recursive: true });
  await copyFile(sourcePath, path.join(output, target));
  manifest.assets.push({ path: target, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}
await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`OCR local: ${manifest.assets.length} arquivos preparados; carregamento sob demanda.`);
