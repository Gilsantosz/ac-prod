import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';
import { decodeMonoBmp, analyzeDiagram, traceDiagram } from '../../src/lib/pcpDiagram.mjs';

const out = path.resolve(process.argv[2]);
await fs.mkdir(out, { recursive: true });
const fixtures = JSON.parse(await fs.readFile(new URL('../pcp-images/diagram-fixtures.json', import.meta.url)));
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [], entries: [] } });
try {
  const { buildPieceLabelData } = await server.ssrLoadModule('/src/lib/pieceLabelModel.js');
  const { createPieceLabelsPdf, createPieceLabelPrintPages } = await server.ssrLoadModule('/src/lib/exportPieceLabels.js');
  const labels = [], proof = [];
  for (const [index, fixture] of fixtures.entries()) {
    const bytes = gunzipSync(Buffer.from(fixture.bmp_gzip_base64, 'base64'));
    const image = decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const rows = [{ width: fixture.dimensions[0], height: fixture.dimensions[1] }];
    const detected = analyzeDiagram(image, rows), vector = traceDiagram(image);
    const piece = { id: String(index), traceability_code: String(10126531 + index), order_number: '146805', general_lot_code: '15967',
      machining_side_a: 'BAS00271586A', machining_side_b: 'BAS00271586B', machining_code: 'BAS00271586A',
      piece_name: 'BASE SUPERIOR COM DESCRIÇÃO COMPLETA OFF WHITE SUAVE', customer_name: 'CLIENTE DE TESTE', environment: 'COZINHA',
      length: fixture.dimensions[0], width: fixture.dimensions[1], thickness: 15, quantity: 1, material: 'MDF OFF WHITE SUAVE',
      route_steps: ['cut', 'edge', 'drill', 'canal', 'separation', 'packaging'] };
    const [label] = buildPieceLabelData({ pieces: [piece], generatedAt: new Date('2026-10-25T21:30:00Z'), start: index + 1, total: fixtures.length });
    Object.assign(label, { DESENHO_VETOR: vector, ORIENTACAO_DESENHO: detected.horizontal_axis,
      USINAGEM_LADO_A: 'BAS00271586A', USINAGEM_LADO_B: 'BAS00271586B',
      ORIGEM_DESENHO: { raw_cells: Array.from({ length: 7 }, (_, n) => n === 5 ? String(fixture.dimensions[0]) : n === 6 ? String(fixture.dimensions[1]) : '') } });
    labels.push(label);
    proof.push({ source: fixture.name, sourcePixels: image.mask.reduce((n, v) => n + v, 0),
      vectorPixels: vector.rects.reduce((n, r) => n + r[2] * r[3], 0), vectorBounds: [vector.width, vector.height] });
  }
  // Also cover the taller drawing area when only one machining program exists.
  labels.push({ ...labels[0], USINAGEM_LADO_B: '', ETIQUETA: '5/5' });
  for (const feedOrientation of ['wide', 'tall']) {
    const doc = await createPieceLabelsPdf(labels, { feedOrientation });
    const name = `desenhos-completos-${feedOrientation}`;
    await fs.writeFile(path.join(out, `${name}.pdf`), Buffer.from(doc.output('arraybuffer')));
    await fs.writeFile(path.join(out, `${name}.json`), JSON.stringify(labels));
  }
  const dom = new JSDOM('<!doctype html><html></html>');
  const [svg] = await createPieceLabelPrintPages(labels.slice(0, 1), dom.window.document);
  await fs.writeFile(path.join(out, 'etiqueta-completa.svg'), new dom.window.XMLSerializer().serializeToString(svg));
  await fs.writeFile(path.join(out, 'cobertura-desenhos.json'), JSON.stringify(proof, null, 2));
  const [reference] = buildPieceLabelData({ pieces: [{ id: 'csv:demo:16', is_documented_missing: true, source_import_id: 'demo',
    source_row: 16, source_file_name: '15940.csv', source_item_code: 'TAMB01.00014226', source_quantity: 1, source_customer: 'CLIENTE DE TESTE',
    source_order_number: '146572', source_lot_code: '15940', source_description: 'TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO' }],
    generatedAt: new Date('2026-10-25T21:30:00Z'), start: 1, total: 1, allowDocumentedReferences: true });
  const referencePdf = await createPieceLabelsPdf([reference]);
  await fs.writeFile(path.join(out, 'etiqueta-produto-csv.pdf'), Buffer.from(referencePdf.output('arraybuffer')));
  const unknownPdf = await createPieceLabelsPdf([{ ...reference, MEDIDAS_MM: { C: null, L: null, E: null } }]);
  await fs.writeFile(path.join(out, 'etiqueta-produto-csv-sem-medidas.pdf'), Buffer.from(unknownPdf.output('arraybuffer')));
  console.log(JSON.stringify({ labels: labels.length, orientations: 2, proof }));
} finally { await server.close(); }
