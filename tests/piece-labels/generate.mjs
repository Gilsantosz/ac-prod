import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
const out = path.resolve(process.argv[2] || '../../outputs/etiquetas-105x90-2026-10-18');
await fs.mkdir(out, { recursive: true });
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [], entries: [] } });
try {
  const { buildPieceLabelData } = await server.ssrLoadModule('/src/lib/pieceLabelModel.js');
  const { createPieceLabelsPdf } = await server.ssrLoadModule('/src/lib/exportPieceLabels.js');
  const base = { id: '1', traceability_code: '00129889', machining_code: 'LAT00360661A', order_number: '00143364', general_lot_code: '015783',
    piece_name: 'LATERAL ESQUERDA', customer_name: 'CLIENTE DE TESTE ÁRVORE', environment: 'COZINHA', module_name: 'LAT01.0007262',
    material: 'MDF CINZA FÓSSIL 2F 2750X1850X15MM', color: 'CINZA FÓSSIL', quantity: 1, length: 700, width: 590, thickness: 15,
    edge_front: 'B1', edge_right: 'B1', grain_direction: 'horizontal', route_steps: ['cut', 'edge', 'drill'] };
  const sets = [['modelo', [base, { ...base, id: '2', traceability_code: '00129890', quantity: 2, length: 169, width: 560, color: 'COR CAVA GIANDUIA TRAMA' }], []],
    ['sem-rastreio', [{ ...base, piece_name: 'PAILEO', traceability_code: 'PCP-SEM-ETIQUETA-15587-143364-P01-10', machining_code: 'P01', color: '0', edge_front: '', edge_right: '', grain_direction: '' }], []],
    ['lote-200', Array.from({ length: 200 }, (_, i) => ({ ...base, id: String(i), traceability_code: String(9900000 + i).padStart(8, '0') })), []]];
  if (process.argv[3]) {
    const samples = JSON.parse(await fs.readFile(process.argv[3], 'utf8'));
    sets.push(['modelo-real', samples.map(s => s.piece), samples.map(s => s.source).filter(Boolean)]);
  }
  for (const [name, pieces, sources] of sets) {
    const labels = buildPieceLabelData({ pieces, generatedAt: new Date('2026-10-16T11:00:00Z'), start: 1, total: pieces.length }, sources);
    const doc = await createPieceLabelsPdf(labels);
    await fs.writeFile(path.join(out, name + '.json'), JSON.stringify(labels, null, 2));
    await fs.writeFile(path.join(out, name + '.pdf'), Buffer.from(doc.output('arraybuffer')));
    console.log(JSON.stringify({ name, labels: labels.length, pages: doc.getNumberOfPages(), pageMm: [105, 90] }));
    const tall = await createPieceLabelsPdf(labels, { feedOrientation: 'tall' });
    await fs.writeFile(path.join(out, name + '-90x105.json'), JSON.stringify(labels, null, 2));
    await fs.writeFile(path.join(out, name + '-90x105.pdf'), Buffer.from(tall.output('arraybuffer')));
    console.log(JSON.stringify({ name: name + '-90x105', labels: labels.length, pages: tall.getNumberOfPages(), pageMm: [90, 105] }));
  }
} finally { await server.close(); }
