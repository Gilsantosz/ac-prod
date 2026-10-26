import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createServer } from 'vite';
import { decodeMonoBmp, traceDiagram } from '../../src/lib/pcpDiagram.mjs';

const out = path.resolve(process.argv[2]);
await fs.mkdir(out, { recursive: true });
const [fixture] = JSON.parse(await fs.readFile(new URL('../pcp-images/diagram-fixtures.json', import.meta.url)));
const bmp = gunzipSync(Buffer.from(fixture.bmp_gzip_base64, 'base64'));
const landscape = traceDiagram(decodeMonoBmp(bmp.buffer.slice(bmp.byteOffset, bmp.byteOffset + bmp.byteLength)));
const portrait = { width: 200, height: 260, rects: [[30,15,140,4],[30,15,4,170],[166,15,4,170],[30,181,140,4],[0,225,200,12],[30,245,140,15]] };
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [], entries: [] } });
try {
  const { buildOrderConsultationReport, createOrderConsultationPdf } = await server.ssrLoadModule('/src/lib/exportOrderConsultation.js');
  const { decorateConsultationPieces } = await server.ssrLoadModule('/src/lib/orderConsultationModel.mjs');
  const sector = { id: '00000000-0000-4000-8000-000000000900', name: 'LSM' };
  const piece = n => ({ id: String(n), traceability_code: `QATEST000${n}`, machining_side_a: `QA00000${n}A`,
    order_number: 'QA146866', piece_name: 'SORRENTO EXEMPLO VISUAL DE TESTE', environment: 'AMBIENTE DE TESTE',
    material: 'MDF BRANCO ARTICO', color: 'BRANCO ARTICO', length: 540, width: 210, thickness: 18,
    quantity: 1, is_active: true, route_steps: ['cut', 'edge', 'sorrento'], completed_steps: [] });
  for (const [name, vectors] of [['sorrento', [landscape]], ['retrato', [portrait]], ['multipagina', [landscape, portrait, null]], ['extenso', [landscape]], ['tamburato', [null, null, null]]]) {
    const pieces = vectors.map((_, index) => piece(index + 1));
    if (name === 'extenso') pieces[0].machining_side_a = 'QA-CODIGO-USINAGEM-EXTENSO-000001A';
    if (name === 'tamburato') pieces.forEach((p, index) => Object.assign(p, {
      is_documented_missing: true, physical_identity_available: false, traceability_code: '', machining_side_a: '',
      source_description: 'TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO',
      piece_name: 'TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO',
      source_file_name: 'QA15940.csv', source_row: 16 + index, source_item_code: `QA-TAMB.${index + 1}`,
      source_customer: 'CLIENTE DE TESTE', source_lot_code: 'QA15940', order_number: 'QA146572',
      length: null, width: null, thickness: null, route_steps: [],
    }));
    const report = buildOrderConsultationReport({ sector, snapshot: { found: true, sector_id: sector.id,
      target: { kind: 'general_lot', code: 'QA15967' }, as_of: '2026-10-26T02:20:00Z', rows: decorateConsultationPieces(pieces) },
      generatedAt: new Date('2026-10-26T02:20:00Z') });
    const doc = await createOrderConsultationPdf(report, { loadDrawing: async index => vectors[index] });
    await fs.writeFile(path.join(out, `desenho-direita-${name}.pdf`), Buffer.from(doc.output('arraybuffer')));
    await fs.writeFile(path.join(out, `desenho-direita-${name}.json`), JSON.stringify({ barcodes: pieces.flatMap(p => [p.machining_side_a, p.traceability_code]).filter(Boolean), drawings: vectors.length }));
    console.log(JSON.stringify({ name, pages: doc.getNumberOfPages(), drawings: vectors.length }));
  }
} finally { await server.close(); }
