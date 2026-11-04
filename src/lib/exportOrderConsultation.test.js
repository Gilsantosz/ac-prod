import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOrderConsultationReport, createOrderConsultationPdf, exportOrderConsultationPdf } from './exportOrderConsultation';
import { buildConsultationView, decorateConsultationPieces } from './orderConsultationModel.mjs';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';

const mocks = vi.hoisted(() => ({ docs: [], drawings: [], gate: null, headerStarted: false }));
vi.mock('./consultationReportDrawings', async original => {
  const actual = await original();
  return { ...actual, drawConsultationReportDrawing: (doc, row, vector, bounds) => {
    mocks.drawings.push({ row, vector, bounds, page: doc.internal.getCurrentPageInfo().pageNumber });
    return actual.drawConsultationReportDrawing(doc, row, vector, bounds);
  } };
});
vi.mock('jspdf', async original => {
  const actual = await original();
  return { ...actual, jsPDF: vi.fn(function (...args) {
    const doc = new actual.jsPDF(...args);
    doc.save = vi.fn();
    vi.spyOn(doc, 'autoPrint');
    mocks.docs.push(doc);
    return doc;
  }) };
});
vi.mock('@/lib/reportBranding', async original => {
  const actual = await original();
  return { ...actual, drawBrandedPdfHeader: async (doc, options) => {
    mocks.headerStarted = true;
    if (mocks.gate) await mocks.gate;
    return actual.drawBrandedPdfHeader(doc, { ...options, logoDataUrl: null });
  } };
});

const sector = { id: '00000000-0000-4000-8000-000000000900', name: 'LSM', active: true, cells: [] };
const piece = (i, extra = {}) => ({
  id: String(i), is_active: true, piece_name: 'Sorrento', traceability_code: String(i).padStart(12, '0'),
  order_number: '00145898', environment: 'Suíte', length: 1400, width: 1300, thickness: 18,
  route_steps: ['cut'], completed_steps: [], quantity: 2, ...extra,
});
const input = (rows = [piece(1)]) => ({
  snapshot: { found: true, sector_id: sector.id, target: { kind: 'general_lot', code: '00015855', description: 'Carga de teste' }, as_of: '2026-10-15T10:00:00Z', rows: decorateConsultationPieces(rows) },
  sector, filters: {}, generatedAt: '2026-10-15T11:00:00Z',
});
const commands = doc => doc.internal.pages.flat().join('\n');
beforeEach(() => { mocks.docs.length = 0; mocks.drawings.length = 0; mocks.gate = null; mocks.headerStarted = false; sectorRuntime.reset(); });
afterEach(() => { sectorRuntime.reset(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('PDF da consulta com os filtros da página', () => {
  it('exibe o código de carga confirmado ao lado do pedido', async () => {
    const report = buildOrderConsultationReport(input([piece(1, { pcp_order_load_code: '004' })]));
    const doc = await createOrderConsultationPdf(report);
    expect(report.target).toBe('Lote 00015855');
    expect(commands(doc)).toContain('Carga 004');
    expect(commands(doc)).not.toMatch(/lote geral \/ carga/i);
    expect(commands(doc)).toContain('(00145898) Tj');
  });
  it('exports the same abbreviated description and progressive dimensions as the page', async () => {
    const source = input([
      piece(1, { piece_name: 'Prateleira inferior direita', length: 500, width: 150.75 }),
      piece(2, { piece_name: 'Painel', length: 500, width: 150.75 }),
      piece(3, { piece_name: 'Prateleira inferior direita', length: 500, width: 159 }),
    ]);
    source.filters = { measureSearch: '500x150', descriptionSearch: 'pra inf dir' };
    const report = buildOrderConsultationReport(source);
    expect(report.rows.map(row => row.name)).toEqual(['Prateleira inferior direita']);
    expect(report.quantity).toBe(2);
    expect(report.filters.description).toBe('pra inf dir');
    expect(report.rows.length).toBe(buildConsultationView(source.snapshot, source.filters).filtered_records);
  });
  it('removes the requested explanatory block and includes the complete vector drawing beside the piece data', async () => {
    const report = buildOrderConsultationReport(input([piece(1, { machining_side_a: 'BAS00271586A', machining_side_b: 'BAS00271586B' })]));
    const loadDrawing = vi.fn(async () => ({ width: 200, height: 180, rects: [[20,10,160,3],[0,150,200,30]] }));
    const doc = await createOrderConsultationPdf(report, { loadDrawing });
    const content = commands(doc);
    expect(content).not.toContain('Setor:'); expect(content).not.toContain('Descri');
    expect(content).not.toContain('Dados consultados'); expect(content).not.toContain('categorias podem');
    expect(content).not.toContain('roteiro anterior');
    expect(content).toContain('PCP'); expect(content).toContain('Completo');
    expect(loadDrawing).toHaveBeenCalledWith(0); expect(doc.getNumberOfPages()).toBe(1);
    expect(mocks.drawings).toHaveLength(1);
    expect(mocks.drawings[0].bounds.x).toBe(158);
    expect(mocks.drawings[0].bounds.width).toBeCloseTo(38);
    expect(mocks.drawings[0].bounds.y).toBeLessThan(140);
  });
  it('prints all four dimensions in CSV order and applies the same measurement filter before pagination', async () => {
    const source = input(Array.from({ length: 70 }, (_, index) => piece(index + 1, {
      piece_name: index >= 60 ? 'LATERAL DIREITA GAVETA 450X96X15X96MM FREIJO IMPERIAL' : 'PEÇA 2600X120X18MM',
      is_documented_missing: true, physical_identity_available: true,
      source_description: index >= 60 ? 'LATERAL DIREITA GAVETA 450X96X15X96MM FREIJO IMPERIAL' : 'PEÇA 2600X120X18MM',
      source_file_name: '15954.csv', source_row: index + 2, source_item_code: `LAT01.${index + 1}`,
      length: 96, width: 450, thickness: 15, height: 96, quantity: 1,
      traceability_code: String(10119659 + index), machining_side_a: 'GAV00348229A',
    })));
    source.filters = { measureSearch: '450 x 96 x 15 x 96', status: 'pending' };
    const view = buildConsultationView(source.snapshot, { ...source.filters, pageSize: 3 });
    const report = buildOrderConsultationReport(source);
    expect(view.rows).toHaveLength(3); expect(report.rows).toHaveLength(10);
    expect(report.rows.every(row => row.measures === '450 × 96 × 15 × 96 mm')).toBe(true);
    expect(report.quantity).toBe(10); expect(report.filters.measures).toBe(source.filters.measureSearch);
    const doc = await createOrderConsultationPdf(report);
    expect(commands(doc)).toContain('450'); expect(commands(doc)).toContain('Qtd.: 1');
    if (process.env.MEASURE_PDF_QA_PATH) {
      const { writeFile, mkdir } = await import('node:fs/promises');
      const { dirname } = await import('node:path');
      await mkdir(dirname(process.env.MEASURE_PDF_QA_PATH), { recursive: true });
      await writeFile(process.env.MEASURE_PDF_QA_PATH, new Uint8Array(doc.output('arraybuffer')));
    }
  });
  it('includes every matching row across UI pages and retains complete identifiers', () => {
    const source = input(Array.from({ length: 123 }, (_, i) => piece(i + 1, { is_replacement: i >= 61, completed_steps: i % 2 ? ['cut'] : [] })));
    source.filters = { category: 'sorrento', status: 'pending', population: 'original' };
    const screen = buildConsultationView(source.snapshot, { ...source.filters, page: 2, pageSize: 10 });
    const report = buildOrderConsultationReport(source);
    expect(screen.rows).toHaveLength(10);
    expect(report.rows).toHaveLength(31);
    expect(report.quantity).toBe(62);
    expect(report.rows[0]).toMatchObject({ order: '00145898', traceability: '000000000001' });
    expect(report.rows.at(-1).traceability).toBe('000000000061');
    expect(report.filters).toEqual({ composition: 'Peças originais', category: 'Sorrento', status: 'Não concluídas', measures: 'Todas', description: 'Todas' });
    expect(report.target).toBe('Lote 00015855');
    expect(report.filename).toContain('original-sorrento-pending.pdf');
    source.filters.population = 'replacement';
    expect(buildOrderConsultationReport(source).rows).toHaveLength(31);
  });

  it('uses the same category, situation and review predicates as the table', () => {
    const source = input([piece(1), piece(2, { piece_name: 'Peça comum', width: 300 }), piece(3, { is_blocked: true }), piece(4, { quantity: null }), piece(5, { completed_steps: ['cut'] })]);
    for (const category of ['all', 'special', 'large', 'sorrento', 'joinery']) {
      for (const status of ['all', 'pending', 'completed', 'blocked', 'review']) {
        source.filters = { category, status };
        const screen = buildConsultationView(source.snapshot, source.filters);
        const report = buildOrderConsultationReport(source);
        expect(report.rows.map(row => row.traceability)).toEqual(screen.rows.map(row => row.traceability_code));
        expect(report.quantity).toBe(screen.filtered_quantity);
      }
    }
    source.filters = { status: 'review' };
    const report = buildOrderConsultationReport(source);
    expect(report.invalidQuantities).toBe(1);
    expect(report.rows.find(row => row.traceability === '000000000004').quantity).toBe('Não informada');
  });

  it('refuses unavailable snapshots, other sectors and invalid filters', () => {
    expect(() => buildOrderConsultationReport({ ...input(), snapshot: { found: false } })).toThrow('Atualize');
    expect(() => buildOrderConsultationReport({ ...input(), sector: { id: 'another' } })).toThrow('setor');
    expect(() => buildOrderConsultationReport({ ...input(), filters: { status: 'fake' } })).toThrow('Filtros inválidos');
  });

  it('respects the existing PDF limit of 5000 rows without truncating the result', () => {
    const source = input(Array.from({ length: 5001 }, (_, i) => piece(i)));
    expect(() => buildOrderConsultationReport(source)).toThrow('5.000');
    source.filters = { status: 'blocked' };
    expect(buildOrderConsultationReport(source).rows).toHaveLength(0);
  });

  it('creates a real branded multipage A4 PDF with every record and no truncated long description', async () => {
    const source = input(Array.from({ length: 61 }, (_, i) => piece(i + 1)));
    source.snapshot.rows[0].piece_name = `${'DESCRICAO COMPLETA '.repeat(300)}FIM_DA_DESCRICAO`;
    const doc = await createOrderConsultationPdf(buildOrderConsultationReport(source));
    const buffer = doc.output('arraybuffer');
    expect(new TextDecoder().decode(new Uint8Array(buffer).slice(0, 5))).toBe('%PDF-');
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
    expect(doc.getNumberOfPages()).toBeGreaterThan(3);
    const content = commands(doc);
    expect(content).toContain('Leo Madeiras');
    expect(content).toContain('FIM_DA_DESCRICAO');
    expect(content.includes('00145898')).toBe(true);
    for (let i = 1; i <= 61; i++) expect(content).toContain(String(i).padStart(12, '0'));
    expect(mocks.drawings).toHaveLength(61);
    for (const { bounds } of mocks.drawings) {
      expect(bounds.x).toBe(158); expect(bounds.y + bounds.height).toBeLessThanOrEqual(278.01);
    }
    expect(content).toContain(`Pagina ${doc.getNumberOfPages()}/${doc.getNumberOfPages()}`);
  });

  it('renders every official CSV product and quantity with source provenance without inventing physical barcodes', async () => {
    const source = input(Array.from({ length: 18 }, (_, index) => piece(index + 1, {
      id: `csv:00000000-0000-4000-8000-000000000700:${index + 2}`,
      is_documented_missing: true, source_only: true, physical_identity_available: false,
      piece_name: `PRODUTO CSV ${index + 1}`, quantity: index === 1 ? 2 : 1,
      traceability_code: '', machining_side_a: null, machining_side_b: null, machining_code: null,
      length: null, width: null, thickness: null, route_steps: [], completed_steps: [],
      source_file_name: '15926.2.csv', source_row: index + 2, source_item_code: index === 1 ? 'CNA01' : `ITEM.${index + 1}`,
      source_customer: 'CLI_TESTE', source_lot_code: '15926',
    })));
    const report = buildOrderConsultationReport(source);
    expect(report.quantity).toBe(19); expect(report.rows).toHaveLength(18);
    expect(report.rows.find(row => row.sourceItem === 'CNA01')).toMatchObject({ sourceItem: 'CNA01', quantity: '2', sourceRow: 3, sourceFile: '15926.2.csv', customer: 'CLI_TESTE', lot: '15926', state: 'Faltante informado no CSV' });
    expect(report.rows.every(row => !row.physicalBarcode && !row.machining && !row.machiningA && !row.machiningB)).toBe(true);
    const doc = await createOrderConsultationPdf(report);
    const content = commands(doc);
    for (let index = 1; index <= 18; index++) expect(content).toContain(`PRODUTO CSV ${index}`);
    expect(content).toContain('CNA01'); expect(content).toContain('15926.2.csv');
    expect(content).toContain('CLI_TESTE'); expect(content).toContain('Qtd.: 2');
    expect(new TextDecoder().decode(new Uint8Array(doc.output('arraybuffer')).slice(0, 5))).toBe('%PDF-');
  });

  it('exports an empty result honestly instead of exporting unfiltered pieces', async () => {
    const report = buildOrderConsultationReport({ ...input(), filters: { status: 'blocked' } });
    const doc = await createOrderConsultationPdf(report);
    expect(report.rows).toHaveLength(0);
    expect(commands(doc)).toContain('Nenhuma');
    expect(commands(doc).includes('00145898')).toBe(false);
  });

  it.each(['switch', 'logout'])('blocks delivery after an asynchronous %s and closes the pending viewer', async action => {
    sectorRuntime.enable();
    const context = sectorRuntime.activate(sector);
    let release;
    mocks.gate = new Promise(resolve => { release = resolve; });
    const viewer = { opener: {}, document: { title: '', body: { textContent: '' } }, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(viewer);
    const pending = exportOrderConsultationPdf({ ...input(), sector: context }, { print: true });
    await vi.waitFor(() => expect(mocks.headerStarted).toBe(true));
    if (action === 'switch') sectorRuntime.activate({ ...sector, id: '00000000-0000-4000-8000-000000000901' });
    else sectorRuntime.lock();
    release();
    await expect(pending).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.docs[0].save).not.toHaveBeenCalled();
    expect(viewer.location.replace).not.toHaveBeenCalled();
    expect(viewer.close).toHaveBeenCalledOnce();
  });

  it('rejects a stale input workspace even if the new workspace is already active', async () => {
    sectorRuntime.enable(); sectorRuntime.activate(sector);
    await expect(exportOrderConsultationPdf(input())).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.docs).toHaveLength(0);
  });

  it('opens a PDF prepared for printing and falls back to download when popups are blocked', async () => {
    const viewer = { document: { body: {} }, closed: false, location: { replace: vi.fn() } };
    const open = vi.spyOn(window, 'open').mockReturnValue(viewer);
    const createUrl = vi.fn(() => 'blob:pdf-test');
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
    const printed = await exportOrderConsultationPdf(input(), { print: true });
    expect(printed.printed).toBe(true);
    expect(viewer.opener).toBeNull();
    expect(mocks.docs[0].autoPrint).toHaveBeenCalledOnce();
    expect(viewer.location.replace).toHaveBeenCalledWith('blob:pdf-test');
    expect(createUrl).toHaveBeenCalledWith(expect.any(Blob));
    expect(mocks.docs[0].save).not.toHaveBeenCalled();
    open.mockReturnValue(null);
    const downloaded = await exportOrderConsultationPdf(input(), { print: true });
    expect(downloaded.printed).toBe(false);
    expect(mocks.docs[1].save).toHaveBeenCalledWith(downloaded.filename);
  });
  it('uses a tab reserved by the click without opening another popup after the snapshot read', async () => {
    const viewer = { document: { body: {} }, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => 'blob:reserved-report'), revokeObjectURL: vi.fn() }));
    const result = await exportOrderConsultationPdf(input(), { print: true, viewer });
    expect(result.printed).toBe(true); expect(open).not.toHaveBeenCalled();
    expect(viewer.location.replace).toHaveBeenCalledWith('blob:reserved-report');
    expect(mocks.docs[0].save).not.toHaveBeenCalled();
  });
});

it('mantém código de usinagem separado e não imprime identificação interna como etiqueta física',()=>{
 const report=buildOrderConsultationReport(input([piece(1,{machining_code:'000123.USI'}),piece(2,{traceability_code:'PCP-SEM-ETIQUETA-15587-143364-000123-2',piece_code:'ITEM-N',machining_side_a:'000123A',machining_side_b:'000123B'}),piece(3)]));
 expect(report.rows.find(row=>row.traceability==='000000000001')).toMatchObject({machining:'000123.USI',physicalBarcode:true});
 expect(report.rows.find(row=>row.traceability.startsWith('PCP-SEM-ETIQUETA'))).toMatchObject({machining:'000123A',machiningA:'000123A',machiningB:'000123B',physicalBarcode:false});
 expect(report.rows.find(row=>row.traceability==='000000000003').machining).toBe('');
});

it('recusa reduzir um código além da largura legível da página',async()=>{
 const report=buildOrderConsultationReport(input([piece(1,{machining_code:'A'.repeat(90)})]));
 await expect(createOrderConsultationPdf(report)).rejects.toThrow('longo demais');
});

it('inclui material completo e distingue cor do produto e cor da cava no PDF real',async()=>{
 const report=buildOrderConsultationReport(input([piece(1,{material:'MDF GIANDUIA TRAMA 2F 2750X1840X18MM',color:'COR CAVA TITANIO TRAMA'})]));
 expect(report.rows[0]).toMatchObject({material:'MDF GIANDUIA TRAMA 2F 2750X1840X18MM',color:'GIANDUIA TRAMA',colorSource:'material',cavaColor:'TITANIO TRAMA'});
 const doc=await createOrderConsultationPdf(report);
 const content=commands(doc);
 for(const word of ['Material:','GIANDUIA','TITANIO','cava:'])expect(content.includes(word)).toBe(true);
});
it('exibe ausência de cor e material sem valores fictícios',()=>{
 const report=buildOrderConsultationReport(input([piece(1,{color:'0'})]));
 expect(report.rows[0]).toMatchObject({material:'Não informado',color:'Não informada',colorSource:null});
});
it('não corta material e cor longos quando a peça continua em outra página',async()=>{
 const report=buildOrderConsultationReport(input([piece(1,{material:'MATERIAL DETALHADO '.repeat(100)+'FIM_MATERIAL',color:'COR DETALHADA '.repeat(60)+'FIM_COR'})]));
 const doc=await createOrderConsultationPdf(report);const content=commands(doc);
 expect(doc.getNumberOfPages()).toBeGreaterThan(1);
 expect(content.includes('FIM_MATERIAL')).toBe(true);expect(content.includes('FIM_COR')).toBe(true);
});


