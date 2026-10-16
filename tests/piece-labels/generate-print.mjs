import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';

const out = path.resolve(process.argv[2]);
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [], entries: [] } });
try {
  const { createPieceLabelPrintPages } = await server.ssrLoadModule('/src/lib/exportPieceLabels.js');
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  const serializer = new dom.window.XMLSerializer();
  const manifest = [];
  for (const name of ['modelo', 'sem-rastreio', 'lote-200', 'modelo-real']) {
    const json = path.join(out, name + '.json');
    try { await fs.access(json); } catch { continue; }
    const labels = JSON.parse(await fs.readFile(json, 'utf8'));
    const pages = await createPieceLabelPrintPages(labels, dom.window.document);
    const samples = labels.length <= 10 ? pages.map((_, i) => i) : [0, 99, pages.length - 1];
    for (const i of samples) {
      const filename = `${name}-impressao-${i + 1}.svg`;
      await fs.writeFile(path.join(out, filename), serializer.serializeToString(pages[i]));
      manifest.push({ filename, source: name + '.json', page: i + 1, labelCount: pages.length, vectorNodes: pages[i].querySelectorAll('*').length });
    }
  }
  await fs.writeFile(path.join(out, 'impressao-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ files: manifest.length, printPages: [...new Map(manifest.map(p => [p.source, p.labelCount])).values()].reduce((a, b) => a + b, 0) }));
} finally { await server.close(); }
