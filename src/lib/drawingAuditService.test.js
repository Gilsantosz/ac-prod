import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { auditDrawing } from './drawingAudit.mjs';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('./pcpImageService', () => ({ PCP_IMAGE_BUCKET: 'pcp-piece-images' }));
const { drawingAuditItems, drawingAuditReportText, drawingAuditSheetGroups, drawingAuditZip, runDrawingAudit } = await import('./drawingAuditService');

const bmp = readFileSync('tests/fixtures/piece-reconstruction/10139376.bmp');
const buffer = bmp.buffer.slice(bmp.byteOffset, bmp.byteOffset + bmp.byteLength);
const piece = (code, width, height, thickness, extra = {}) => ({ id: `p-${code}`, traceability_code: code, piece_name: `Peça ${code}`, width, height, length: height, thickness, updated_at: '2026-12-01', ...extra });
const row = (barcode, file, f, g, h, extra = {}) => ({ barcode_normalized: barcode, x: file, f, g, h, ...extra });

// Dois lotes: o mais novo tem a gaveta (lida); o antigo repete a gaveta, tem um desenho com a
// proporção errada (exemplo) e um arquivo que sumiu do armazenamento.
const tables = {
  promob_import_batches: [{ id: 'B1', created_at: '2026-11-01' }, { id: 'B2', created_at: '2026-12-01' }],
  pcp_piece_images: [
    { id: 1, batch_id: 'B2', file_key: 'GAV1.BMP', storage_path: 'b2/GAV1.BMP', sha256: 'h1' },
    { id: 2, batch_id: 'B1', file_key: 'GAV1.BMP', storage_path: 'b1/GAV1.BMP', sha256: 'h1' },
    { id: 3, batch_id: 'B1', file_key: 'OUTRO.BMP', storage_path: 'b1/OUTRO.BMP', sha256: 'h2' },
    { id: 4, batch_id: 'B1', file_key: 'SUMIU.BMP', storage_path: 'b1/SUMIU.BMP', sha256: 'h3' },
  ],
  pcp_import_rows: [
    { batch_id: 'B2', ...row('10139376', 'C:\\Promob\\desenhos\\gav1.bmp', '350', '152', '15') },
    { batch_id: 'B2', ...row('200', '', '10', '10', '15') },
    { batch_id: 'B2', ...row('300', 'GAV1.BMP', '350', '152', '15') },
    { batch_id: 'B2', ...row('300', 'GAV1.BMP', '350', '152', '15') },
    { batch_id: 'B1', ...row('10139376', 'GAV1.BMP', '350', '152', '15') },
    { batch_id: 'B1', ...row('500', null, '900', '152', '15', { nx: '"OUTRO.bmp"' }) },
    { batch_id: 'B1', ...row('600', 'SUMIU.BMP', '100', '100', '15') },
  ],
  production_pieces: [
    { pcp_import_batch_id: 'B2', ...piece('10139376', 350, 152, 15) },
    { pcp_import_batch_id: 'B2', ...piece('200', 10, 10, 15) },
    { pcp_import_batch_id: 'B2', ...piece('300', 350, 152, 15) },
    { pcp_import_batch_id: 'B2', ...piece('400', 350, 152, 15) },
    { pcp_import_batch_id: 'B1', ...piece('10139376', 350, 152, 15) },
    { pcp_import_batch_id: 'B1', ...piece('500', 900, 152, 15) },
    { pcp_import_batch_id: 'B1', ...piece('600', 100, 100, 15) },
  ],
};

function fakeClient(source = tables) {
  const reads = [], downloads = [];
  return {
    reads, downloads,
    from(table) {
      const state = { filters: [], order: null, range: null, head: false };
      const builder = {
        select(columns, options) { state.head = Boolean(options?.head); reads.push([table, columns]); return builder; },
        eq(column, value) { state.filters.push([column, value]); return builder; },
        order(column, options) { state.order ??= [column, options?.ascending !== false]; return builder; },
        range(from, to) { state.range = [from, to]; return builder; },
        abortSignal() { return builder; },
        then(resolve, reject) {
          let data = (source[table] || []).filter(item => state.filters.every(([column, value]) => item[column] === value));
          if (state.order) { const [column, ascending] = state.order; data = [...data].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1)); }
          if (state.head) return Promise.resolve({ count: data.length, error: null }).then(resolve, reject);
          if (state.range) data = data.slice(state.range[0], state.range[1] + 1);
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
    storage: { from: bucket => ({ download: async path => {
      downloads.push([bucket, path]);
      return path.endsWith('SUMIU.BMP') ? { data: null, error: new Error('Object not found') } : { data: { arrayBuffer: async () => buffer.slice(0) }, error: null };
    } }) },
  };
}

const createWorker = () => {
  const worker = { terminate: vi.fn(), postMessage({ id, bytes, item }) { setTimeout(() => worker.onmessage?.({ data: { id, ...auditDrawing(bytes, item), ms: 4 } })); } };
  return worker;
};
const count = (report, key) => report.entries.find(entry => entry.key === key)?.n || 0;

describe('lista de desenhos da conferência', () => {
  it('liga peça, linha do CSV e imagem como o 3D e junta desenhos repetidos', () => {
    const { items, skipped } = drawingAuditItems('B2', [...tables.production_pieces.filter(p => p.pcp_import_batch_id === 'B2'), piece('10139377', 350, 152, 15)],
      [...tables.pcp_import_rows.filter(r => r.batch_id === 'B2'), row('10139377', null, '350', '152', '15', { img: 'gav1.BMP' })],
      tables.pcp_piece_images.filter(i => i.batch_id === 'B2'));
    expect(items).toEqual([expect.objectContaining({ code: '10139376', dims: [350, 152, 15], raw: ['350', '152', '15'], storage_path: 'b2/GAV1.BMP', count: 2 })]);
    expect(skipped).toEqual({ semLinha: 1, ambigua: 1, semNome: 1, naoImportado: 0, semMedidas: 0 });
  });
});

describe('conferência no navegador', () => {
  it('confere todos os lotes, do mais novo ao mais antigo, sem repetir desenho', async () => {
    const client = fakeClient(), progress = [];
    const report = await runDrawingAudit({ mode: 'all', client, createWorker, workers: 2, onProgress: value => progress.push(value) });
    expect(report).toMatchObject({ processed: 3, found: 3, batchesDone: 2, batchesTotal: 2, totalImages: 4, cancelled: false });
    expect(client.downloads.map(([, path]) => path)).toEqual(expect.arrayContaining(['b2/GAV1.BMP', 'b1/OUTRO.BMP', 'b1/SUMIU.BMP']));
    expect(client.downloads.every(([bucket]) => bucket === 'pcp-piece-images')).toBe(true);
    expect(client.downloads.map(([, path]) => path)).not.toContain('b1/GAV1.BMP');
    expect(count(report, 'leitura: candidate')).toBe(1);
    expect(count(report, 'leitura: unavailable — Proporção do desenho diverge das medidas do PCP.')).toBe(1);
    expect(count(report, 'arquivo ausente no armazenamento')).toBe(1);
    expect(count(report, 'lista: peças sem linha no CSV do lote')).toBe(1);
    expect(count(report, 'peças cobertas')).toBe(3);
    expect(report.examples).toEqual([expect.objectContaining({ code: '500', item: expect.objectContaining({ dims: [900, 152, 15] }) })]);
    expect(report.details).toEqual([expect.objectContaining({ code: '500', drawing_aspect: 2.3 })]);
    expect(progress.at(-1)).toMatchObject({ phase: 'fim', processed: 3, expected: 4 });
    expect(client.reads).toContainEqual(['pcp_import_rows', expect.stringContaining('x:raw_cells->>23')]);
  });

  it('a amostra para nos mais recentes e não lê os lotes antigos', async () => {
    const client = fakeClient();
    const report = await runDrawingAudit({ mode: 'sample', sample: 1, client, createWorker, workers: 1 });
    expect(report).toMatchObject({ processed: 1, batchesDone: 1, cancelled: false });
    expect(client.downloads.map(([, path]) => path)).toEqual(['b2/GAV1.BMP']);
  });

  it('parar devolve o que já foi conferido', async () => {
    const client = fakeClient(), controller = new AbortController();
    const stopAfterFirst = () => { const worker = createWorker(), post = worker.postMessage; worker.postMessage = message => { post(message); controller.abort(); }; return worker; };
    const report = await runDrawingAudit({ mode: 'all', client, createWorker: stopAfterFirst, workers: 1, signal: controller.signal });
    expect(report.cancelled).toBe(true);
    expect(report.processed).toBeLessThan(3);
    expect(drawingAuditReportText(report)).toContain('INTERROMPIDA');
  });

  it('exemplos de um motivo vêm de famílias diferentes e o relatório conta as famílias', async () => {
    const names = [...Array.from({ length: 7 }, (_, i) => `REGUA 2720X30X15X30MM COR ${i}`), 'PTA INF ESQ 2D MODELO TOPO BRANCO 572X18X506.5', 'LATERAL ESQUERDA 800X530X15X530MM'];
    const many = {
      promob_import_batches: [{ id: 'B9', created_at: '2026-12-05' }],
      pcp_piece_images: names.map((_, i) => ({ id: 10 + i, batch_id: 'B9', file_key: `D${i}.BMP`, storage_path: `b9/D${i}.BMP`, sha256: `s${i}` })),
      pcp_import_rows: names.map((_, i) => ({ batch_id: 'B9', ...row(`70${i}`, `D${i}.BMP`, '350', '152', '15') })),
      production_pieces: names.map((name, i) => ({ pcp_import_batch_id: 'B9', ...piece(`70${i}`, 350, 152, 15, { piece_name: name }) })),
    };
    const refuse = () => {
      const worker = { terminate: vi.fn(), postMessage({ id, item }) { setTimeout(() => worker.onmessage?.({ data: { id, counts: [['leitura: unavailable — Proporção do desenho diverge das medidas do PCP.', item.code, 1]], detail: null, ms: 1 } })); } };
      return worker;
    };
    const report = await runDrawingAudit({ mode: 'all', client: fakeClient(many), createWorker: refuse, workers: 1 });
    const key = 'leitura: unavailable — Proporção do desenho diverge das medidas do PCP.';
    expect(report.examples).toHaveLength(6);
    expect(new Set(report.examples.map(example => example.family))).toEqual(new Set(['REGUA', 'PTA INF ESQ MODELO TOPO', 'LATERAL ESQUERDA']));
    expect(report.families).toEqual([{ key, families: [['REGUA', 7], ['LATERAL ESQUERDA', 1], ['PTA INF ESQ MODELO TOPO', 1]] }]);
    expect(drawingAuditReportText(report)).toContain(`Famílias por motivo (peças pelo nome)\n${key}\n      7  REGUA\n      1  LATERAL ESQUERDA`);
  });

  it('a família com mais recusas aparece nos exemplos mesmo chegando depois', async () => {
    const names = [...Array.from({ length: 7 }, (_, i) => `PECA ${'ABCDEFG'[i]} 500X100X15X100MM`), ...Array.from({ length: 5 }, (_, i) => `FR DE GAV MODELO LONGO COR ${i}`)];
    const many = {
      promob_import_batches: [{ id: 'B8', created_at: '2026-12-05' }],
      pcp_piece_images: names.map((_, i) => ({ id: 30 + i, batch_id: 'B8', file_key: `E${i}.BMP`, storage_path: `b8/E${i}.BMP`, sha256: `t${i}` })),
      pcp_import_rows: names.map((_, i) => ({ batch_id: 'B8', ...row(`80${i}`, `E${i}.BMP`, '350', '152', '15') })),
      production_pieces: names.map((name, i) => ({ pcp_import_batch_id: 'B8', ...piece(`80${i}`, 350, 152, 15, { piece_name: name }) })),
    };
    const refuse = () => {
      const worker = { terminate: vi.fn(), postMessage({ id, item }) { setTimeout(() => worker.onmessage?.({ data: { id, counts: [['leitura: unavailable — Proporção do desenho diverge das medidas do PCP.', item.code, 1]], detail: null, ms: 1 } })); } };
      return worker;
    };
    const report = await runDrawingAudit({ mode: 'all', client: fakeClient(many), createWorker: refuse, workers: 1 });
    expect(report.examples).toHaveLength(6);
    expect(report.examples[0].family).toBe('FR DE GAV MODELO LONGO');
    expect(report.examples.filter(example => example.family === 'FR DE GAV MODELO LONGO')).toHaveLength(1);
  });

  it('um conferidor travado vira erro do desenho e é trocado', async () => {
    vi.useFakeTimers();
    try {
      const stuck = () => ({ terminate: vi.fn(), postMessage() {} });
      const run = runDrawingAudit({ mode: 'sample', sample: 1, client: fakeClient(), createWorker: stuck, workers: 1 });
      await vi.advanceTimersByTimeAsync(91000);
      const report = await run;
      expect(count(report, 'erro: o desenho levou mais de 90 s para conferir')).toBe(1);
    } finally { vi.useRealTimers(); }
  });
});

describe('relatório', () => {
  it('texto, .zip com os exemplos e grupos da prancha', async () => {
    const report = await runDrawingAudit({ mode: 'all', client: fakeClient(), createWorker, workers: 1 });
    const text = drawingAuditReportText(report, { sectorName: 'Marcenaria' });
    expect(text).toContain('Setor: Marcenaria');
    expect(text).toContain('Alcance: todos os desenhos (3 distintos; 4 imagens salvas)');
    expect(text).toMatch(/1 {2}candidate \(33\.3%\)/);
    expect(text).toContain('500 900x152x15 csv 900/152/15 img 800x583');
    const zip = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(drawingAuditZip(report, text)); });
    const files = unzipSync(new Uint8Array(zip));
    expect(Object.keys(files).sort()).toEqual(['contagem.json', 'exemplos/leitura-unavailable-Proporcao-do-desenho-diverge-das-medidas-do-PCP__500.bmp', 'relatorio.txt']);
    expect(strFromU8(files['relatorio.txt'])).toBe(text);
    expect(JSON.parse(strFromU8(files['contagem.json']))).not.toHaveProperty('examples');
    const many = { examples: Array.from({ length: 50 }, (_, i) => ({ key: `motivo ${i}` })) };
    expect(drawingAuditSheetGroups(many).size).toBe(40);
  });
});
