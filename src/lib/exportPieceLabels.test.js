import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createPieceLabelsPdf, createPieceLabelPrintPages, exportPieceLabels } from './exportPieceLabels';
import { buildPieceLabelData, selectPieceLabels } from './pieceLabelModel';
import { decorateConsultationPieces } from './orderConsultationModel.mjs';
import { retainPieceLabelPdf } from './pieceLabelPrint.mjs';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';
const mocks = vi.hoisted(() => ({ sources: vi.fn(), docs: [], createUrl: vi.fn(), revokeUrl: vi.fn(), onCreate: null }));
vi.mock('./pieceLabelDrawingService', () => ({ loadPieceLabelDrawings: async () => ({ warnings: [] }) }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: mocks.sources }));
vi.mock('jspdf', async original => {
  const actual = await original();
  return { ...actual, jsPDF: vi.fn(function (...args) { const doc = new actual.jsPDF(...args); doc.save = vi.fn(); mocks.docs.push(doc); mocks.onCreate?.(doc); return doc; }) };
});
const sector = { id: '00000000-0000-4000-8000-000000000900', name: 'LSM', generation: 1, active: true, cells: [] };
const piece = { id: 'piece', is_active: true, traceability_code: '09907876', machining_code: 'SOR03.000019541', piece_name: 'Frente Sorrento',
  length: 560, width: 169, thickness: 18, material: 'MDF GIANDUIA TRAMA 2F 2750X1840X18MM', color: 'COR CAVA GIANDUIA TRAMA',
  quantity: 1, customer_name: 'Cliente Árvore', general_lot_code: '15587', order_number: '143364', route_steps: ['cut', 'edge', 'cnc'], completed_steps: [] };
const input = () => ({ sector, generatedAt: '2026-10-16T12:00:00Z', filters: {}, snapshot: { found: true, sector_id: sector.id, target: { kind: 'order', code: '143364' }, as_of: '2026-10-16T11:59:00Z', rows: decorateConsultationPieces([piece]) } });
const labels = () => buildPieceLabelData(selectPieceLabels(input()));
// Embedded TrueType text is encoded as glyph IDs in PDF streams. Decode it
// through the document's Unicode map so assertions still inspect actual output.
function pdfPage(doc, index = 1) {
  const unicode = doc.getFont('ArialBlack', 'bold').metadata.toUnicode;
  return doc.internal.pages[index].join('\n').replace(/<([0-9a-f]+)> Tj/gi, (_, hex) => {
    const text = hex.match(/.{4}/g).map(id => String.fromCodePoint(unicode[parseInt(id, 16)])).join('');
    return `(${text.replace(/[()\\]/g, '\\$&')}) Tj`;
  });
}
beforeEach(() => {
  mocks.docs.length = 0; mocks.onCreate = null; mocks.sources.mockReset().mockResolvedValue([]); sectorRuntime.reset();
  mocks.createUrl.mockReset().mockReturnValue('blob:http://localhost/etiquetas'); mocks.revokeUrl.mockReset();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: mocks.createUrl, revokeObjectURL: mocks.revokeUrl }));
});
afterEach(() => { sectorRuntime.reset(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('Etiquetas PDF vetoriais', () => {
  it('imprime a carga vinculada mantendo Pedido e Lote como identificadores distintos', async () => {
    const data = input();
    data.snapshot.rows = decorateConsultationPieces([{ ...piece, pcp_order_load_code: '004' }]);
    const doc = await createPieceLabelsPdf(buildPieceLabelData(selectPieceLabels(data)));
    const page = pdfPage(doc);
    expect(page).toContain('(Carga) Tj');
    expect(page).toContain('(004) Tj');
    expect(page).toContain('(143364) Tj');
    expect(page).toContain('(15587) Tj');
    expect(page.indexOf('(004) Tj')).toBeLessThan(page.indexOf('(Cliente: '));
  });
  it.each([
    ['PAI01036001A', 'PAI01036001B'],
    ['', 'PAI01036001B'],
    ['', ''],
  ])('imprime o rastreio completo da Marcenaria e os programas P/Q disponíveis (%s, %s)', async (sideA, sideB) => {
    const data = input();
    const trace = 'MARCENARIA-16001-147300-PTB01-000000001';
    const batch = 'pcp-marcenaria';
    data.snapshot.rows = decorateConsultationPieces([{ ...piece, manual_joinery: true, traceability_code: trace,
      pcp_import_batch_id: batch, machining_code: null, machining_side_a: null, machining_side_b: null }]);
    const cells = Array(33).fill('');
    cells[13] = 'PTB01.000000001';
    cells[15] = sideA;
    cells[16] = sideB;
    mocks.sources.mockResolvedValue([{ batch_id: batch, barcode_normalized: trace, raw_cells: cells }]);

    await exportPieceLabels(data);

    const page = pdfPage(mocks.docs[0]);
    expect(mocks.sources).toHaveBeenCalledWith([expect.objectContaining({ traceability_code: trace })], sector.id);
    expect(page).toContain(`(${trace}) Tj`);
    expect(page).not.toContain('Sem etiqueta de rastreio');
    expect(page).not.toContain('ID interno');
    expect(page).not.toContain('(PTB01.000000001) Tj');
    expect(page.includes('(PAI01036001A) Tj')).toBe(Boolean(sideA));
    expect(page.includes('(PAI01036001B) Tj')).toBe(Boolean(sideB));
  });
  it('prints a reviewed CSV reference with its source and no fabricated machine or collection barcode', async () => {
    const row = { ...piece, id: 'csv:import:16', is_documented_missing: true, source_import_id: 'import', source_row: 16, source_file_name: '15940.csv',
      source_item_code: 'TAMB01.00014226', source_description: 'TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO', source_quantity: 1,
      source_order_number: '146572', source_lot_code: '15940', source_customer: 'CLIENTE DE TESTE' };
    const data = input(); data.snapshot.rows = decorateConsultationPieces([row]);
    const selection = selectPieceLabels(data, { allowDocumentedReferences: true });
    const reference = buildPieceLabelData(selection)[0];
    expect(reference).toMatchObject({ DOCUMENTO_CSV: true, PEDIDO: '146572', LOTE: '15940', ITEM_ORIGEM: 'TAMB01.00014226',
      MEDIDAS_MM: { C: 1436, L: 215, E: 42 }, USINAGEM: '', RASTREABILIDADE: '', ORIGEM_DESENHO: {} });
    const [page] = await createPieceLabelPrintPages([reference], document);
    expect(page.textContent).toContain('15940.csv'); expect(page.textContent).toContain('TAMB01.00014226');
    expect(page.textContent).toContain('ETIQUETA DO PRODUTO INFORMADO NO CSV');
    expect(page.querySelectorAll('path')).toHaveLength(0);
    const drawingCaption = [...page.querySelectorAll('text')].find(node => node.textContent === '1.436 × 215 mm');
    expect(Number(drawingCaption.getAttribute('y'))).toBeLessThan(50);
    await expect(createPieceLabelsPdf([{ ...reference, MEDIDAS_MM: { C: null, L: null, E: null } }])).resolves.toBeDefined();
  });
  it.each([
    ['Corte', 'Borda', 'Furação', 'Separação', 'Embalagem'],
    ['Corte', 'Borda', 'Usinagem CNC', 'Furação', 'Marcenaria', 'Separação', 'Embalagem'],
  ])('imprime roteiro e usinagem em texto simples, na ordem original e todo em Arial Black: %j', async (...route) => {
    const data = { ...labels()[0], ROTEIRO: route, USINAGEM_LADO_A: 'BAS00270528A' };
    const original = structuredClone(data);
    const [page] = await createPieceLabelPrintPages([data], document);
    const texts = [...page.querySelectorAll('text')];
    const printed = texts.map(node => node.textContent).join('').replace(/\s/g, '');
    expect(printed).toContain(`Roteiro:${route.join(' - ')}`.replace(/\s/g, ''));
    expect(printed).toContain('UsinagemA:BAS00270528A');
    expect(page.querySelectorAll('text[fill="rgb(255,255,255)"]')).toHaveLength(0);
    expect(page.querySelector('style').textContent).toContain('data:font/ttf;base64,');
    for (const node of texts) {
      expect(node.getAttribute('font-family')).toContain('Arial Black');
      expect(node.getAttribute('font-weight')).toBe('900');
      if (Number(node.getAttribute('x')) === 5) {
        expect(Number(node.getAttribute('x')) + Number(node.getAttribute('textLength'))).toBeLessThanOrEqual(70.001);
      }
    }
    expect(data).toEqual(original);
  });
  it('não cria uma etapa numerada para roteiro desconhecido nem corta etapas extensas', async () => {
    for (const route of [['Não informado'], ['Operação especial com uma descrição longa '.repeat(2), 'Embalagem']]) {
      const [page] = await createPieceLabelPrintPages([{ ...labels()[0], ROTEIRO: route }], document);
      const text = page.textContent.replace(/\s/g, '');
      for (const stage of route) expect(text).toContain(stage.replace(/\s/g, ''));
      expect(page.querySelectorAll('text[fill="rgb(255,255,255)"]')).toHaveLength(0);
    }
  });
  it('makes one exact horizontal 105 × 90 mm vector page per piece with bold identifiers and no lot barcode', async () => {
    const data = labels(); data[0].SEQ_PCP = 'SEQUENCIA_NAO_IMPRIMIR'; const doc = await createPieceLabelsPdf([data[0], { ...data[0], ETIQUETA: '2/2' }]);
    expect(doc.getNumberOfPages()).toBe(2); expect(doc.internal.pageSize.getWidth()).toBeCloseTo(105, 3); expect(doc.internal.pageSize.getHeight()).toBeCloseTo(90, 3);
    for (let page=1;page<=2;page++) {
      doc.setPage(page);
      expect(doc.internal.pageSize.getWidth()).toBeCloseTo(105,3);
      expect(doc.internal.pageSize.getHeight()).toBeCloseTo(90,3);
    }
    const pdf = doc.output(); expect(pdf).toContain('/PrintScaling /None'); expect(pdf).toContain('/PickTrayByPDFSize true'); expect(pdf).not.toContain('/Subtype /Image');
    expect(pdf).toContain('/FontFile2'); expect(pdf).toContain('/ArialBlack');
    const page = pdfPage(doc); expect(page).toContain('(143364) Tj'); expect(page).toContain('(15587) Tj');
    expect(page).toMatch(/\/F15 18.5 Tf[\s\S]*?\(143364\) Tj/); expect(page).toMatch(/\/F15 17.5 Tf[\s\S]*?\(15587\) Tj/);
    expect(page).not.toContain('Seq. PCP'); expect(page).not.toContain('SEQUENCIA_NAO_IMPRIMIR');
    expect(page).not.toContain('Código do lote'); expect(page).toContain('(SOR03.000019541) Tj');
  });
  it('keeps all label ink away from the left and bottom cut edges without scaling barcode modules', async () => {
    const data = { ...labels()[0], USINAGEM_LADO_A: 'GAV00346432A', USINAGEM_LADO_B: 'GAV00346432B' };
    const [page] = await createPieceLabelPrintPages([data], document);
    expect(page.querySelector('rect[rx]')).toBeNull();
    const texts = [...page.querySelectorAll('text')];
    const tracking = texts.find(node => node.textContent === data.RASTREABILIDADE);
    expect(Number(tracking.getAttribute('y'))).toBeCloseTo(83.4);
    for (const node of texts.filter(node => !node.hasAttribute('transform'))) {
      expect(Number(node.getAttribute('x'))).toBeGreaterThanOrEqual(5);
      expect(Number(node.getAttribute('y'))).toBeLessThanOrEqual(83.4);
    }
    const bars = [...page.querySelectorAll('path[fill="rgb(0,0,0)"]')].flatMap(node => [...node.getAttribute('d').matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)]).map(match => ({ x:Number(match[1]), y:Number(match[2]), width:Number(match[3]), height:Number(match[4]) }));
    expect(bars.length).toBeGreaterThan(30);
    expect(Math.min(...bars.map(bar => bar.width))).toBeCloseTo(.254);
    for (const bar of bars) { expect(bar.x).toBeGreaterThan(5 + 2.54); expect(bar.y + bar.height).toBeLessThanOrEqual(81); expect(bar.height).toBe(12); }
  });
  it('matches a 90 mm printhead-width feed without scaling the horizontal artwork or rotating the PDF page', async () => {
    const data = labels();
    const doc = await createPieceLabelsPdf([data[0], { ...data[0], ETIQUETA: '2/2' }], { feedOrientation: 'tall' });
    expect(doc.getNumberOfPages()).toBe(2);
    for (let page = 1; page <= 2; page++) {
      doc.setPage(page);
      expect(doc.internal.pageSize.getWidth()).toBeCloseTo(90, 3);
      expect(doc.internal.pageSize.getHeight()).toBeCloseTo(105, 3);
      const stream = pdfPage(doc, page);
      expect(stream).toContain('0. -1. 1. 0. -42.51969 297.6378 cm');
      expect(stream).toContain('(143364) Tj');
    }
    const pdf = doc.output();
    expect(pdf).not.toContain('/Rotate');
    expect(pdf).toContain('/Version /1.7');
    expect(pdf).toContain('/PrintArea /MediaBox');
    expect(pdf).toContain('/PrintClip /MediaBox');
    expect(pdf).toContain('/Duplex /Simplex');
    expect(pdf).toContain('/NumCopies 1');
    await expect(createPieceLabelsPdf(data, { feedOrientation: 'guess' })).rejects.toThrow(/posição do papel/);
  });
  it('keeps PDF URLs alive while the viewer is open, even after a minute, and revokes when it closes', async () => {
    vi.useFakeTimers();
    try {
      const viewer = { closed: false };
      retainPieceLabelPdf(viewer, 'blob:labels');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(mocks.revokeUrl).not.toHaveBeenCalled();
      viewer.closed = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(mocks.revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:labels');
      await vi.advanceTimersByTimeAsync(5000);
      expect(mocks.revokeUrl).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('mantém o desenho vetorial e apenas as medidas na legenda', async () => {
    const data = { ...labels()[0], DESENHO_VETOR: { width: 100, height: 60, rects: [[0,0,100,2],[0,58,100,2],[0,0,2,60],[98,0,2,60],[30,20,4,4]] },
      ORIGEM_DESENHO: { width: 540, height: 210 }, ORIENTACAO_DESENHO: 0,
      BORDO_DESENHO: { status: 'detected', meters_per_piece: .42 } };
    const doc = await createPieceLabelsPdf([data]);
    expect(doc.output()).not.toContain('/Subtype /Image');
    const page = pdfPage(doc);
    expect(page).not.toContain('Desenho da peça');
    expect(page).not.toContain('B1:');
    expect(page).not.toContain('Desenho sem escala');
    expect(page).toContain('(540 × 210 mm) Tj');
    expect(page).toContain('(SOR03.000019541) Tj');
    expect(page).not.toContain('DESENHO NÃO OFICIAL');
  });
  it('mostra apenas as medidas no esquema dimensional, sem legendas adicionais', async () => {
    const doc = await createPieceLabelsPdf(labels());
    const page = pdfPage(doc);
    expect(page).toContain('(560 × 169 mm) Tj');
    expect(page).not.toMatch(/Desenho sem escala|DESENHO NÃO OFICIAL|Esquema pelas medidas|Não substitui/);
  });
  it('imprime os programas dos dois lados em texto e códigos de barras sem reutilizar o código legado', async () => {
    const doc = await createPieceLabelsPdf([{ ...labels()[0], USINAGEM_LADO_A: 'FUN01023A', USINAGEM_LADO_B: 'FUN01023B', DESCRICAO_MEDIDAS_AMBIGUA: true }]);
    const page = pdfPage(doc);
    expect(page).toContain('Usinagem A: FUN01023A'); expect(page).toContain('Usinagem B: FUN01023B');
    expect(page).toContain('(FUN01023A) Tj'); expect(page).toContain('(FUN01023B) Tj');
    expect(page).not.toContain('(SOR03.000019541) Tj');
    expect(page).toContain('Medidas: 560 × 169 × 18 mm');
  });
  it('não repete um programa de usinagem no campo Mód. e mantém módulos distintos', async () => {
    const data = { ...labels()[0], MODULO: 'GAV00346432A', USINAGEM_LADO_A: 'GAV00346432A' };
    const doc = await createPieceLabelsPdf([data]);
    const page = pdfPage(doc);
    expect(page).not.toContain('Mód.:');
    expect(page).toContain('ID PCP:');
    expect(page.match(/\(Usinagem A: GAV00346432A\) Tj/g)).toHaveLength(1);
    expect(page.match(/\(GAV00346432A\) Tj/g)).toHaveLength(1);
    const distinct = await createPieceLabelsPdf([{ ...data, MODULO: 'MOD-REAL' }]);
    expect(pdfPage(distinct)).toContain('Mód.: MOD-REAL');
  });
  it('prints distinct material facts once while preserving the original data and date/time', async () => {
    const data = { ...labels()[0], PECA: 'Frente Sorrento GIANDUIA TRAMA 560X169X18' };
    const original = structuredClone(data);
    const doc = await createPieceLabelsPdf([data]);
    const page = pdfPage(doc);
    const text = [...page.matchAll(/\((.*?)\) Tj/g)].map(match => match[1]).join(' ');
    for (const value of ['Peça: ', 'Frente Sorrento', 'Material: ', 'MDF', ' | Cor / cava: ', 'GIANDUIA TRAMA']) expect(text).toContain(value);
    expect(page).not.toContain('Chapa:');
    expect(page).toContain('(16/10/2026) Tj'); expect(page).toContain('(09:00:00) Tj');
    expect(page).not.toContain('Matéria-prima:'); expect(page).not.toContain('Cor da cava:');
    expect(data).toEqual(original);
  });
  it('rejects impossible barcodes, overlong printed text and an empty export without shrinking symbols', async () => {
    await expect(createPieceLabelsPdf([{ ...labels()[0], MATERIA_PRIMA: 'metadados '.repeat(600) }])).resolves.toBeDefined();
    await expect(createPieceLabelsPdf([{ ...labels()[0], USINAGEM: 'A'.repeat(80) }])).rejects.toThrow(/espaço|excede/);
    await expect(createPieceLabelsPdf([{ ...labels()[0], PECA: 'texto '.repeat(500) }])).rejects.toThrow(/texto excede/);
    await expect(createPieceLabelsPdf([])).rejects.toThrow();
  });
  it('exports only after source reads and all preflight checks succeed', async () => {
    const result = await exportPieceLabels(input(), { start: 1, end: 1 });
    expect(result.records).toBe(1); expect(mocks.docs[0].save).toHaveBeenCalledOnce();
    expect(mocks.sources).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ traceability_code: '09907876' })]), sector.id);
  });
  it('opens the exact-size PDF in the reserved tab without printing HTML or downloading it', async () => {
    const preview = document.implementation.createHTMLDocument('preview');
    const viewer = { opener: {}, document: preview, closed: false, print: vi.fn(), close: vi.fn(), location: { replace: vi.fn() } };
    const open = vi.spyOn(window, 'open').mockReturnValue(viewer);
    let finishSources;
    mocks.sources.mockImplementation(() => new Promise(resolve => { finishSources = resolve; }));
    const exporting = exportPieceLabels(input(), { print: true });
    expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(mocks.docs).toHaveLength(0);
    finishSources([]);
    const result = await exporting;
    expect(result.printed).toBe(true);
    expect(viewer.print).not.toHaveBeenCalled();
    expect(mocks.docs[0].save).not.toHaveBeenCalled();
    expect(viewer.opener).toBeNull();
    expect(mocks.createUrl).toHaveBeenCalledOnce();
    expect(mocks.createUrl.mock.calls[0][0].type).toBe('application/pdf');
    expect(viewer.location.replace).toHaveBeenCalledWith('blob:http://localhost/etiquetas');
    expect(preview.querySelector('svg,iframe,embed,object,script')).toBeNull();
    expect(mocks.docs[0].internal.pageSize.getWidth()).toBeCloseTo(105,3);
    expect(mocks.docs[0].internal.pageSize.getHeight()).toBeCloseTo(90,3);
    expect(mocks.docs[0].output()).toContain('/PrintScaling /None');
    const page = pdfPage(mocks.docs[0]);
    expect(page).toContain('(16/10/2026) Tj'); expect(page).toContain('(09:00:00) Tj');
  });
  it('exports the chosen feed profile in every page and the output filename', async () => {
    const result = await exportPieceLabels(input(), { feedOrientation: 'tall' });
    expect(result.pageFormat).toMatchObject({ width: 90, height: 105, orientation: 'portrait' });
    expect(result.filename).toContain('etiquetas-90x105-');
    expect(mocks.docs[0].save).toHaveBeenCalledWith(result.filename);
    expect(mocks.docs[0].internal.pageSize.getWidth()).toBeCloseTo(90, 3);
    expect(mocks.docs[0].internal.pageSize.getHeight()).toBeCloseTo(105, 3);
  });
  it('rejects an unknown feed profile before opening a tab or reading any piece source', async () => {
    const open = vi.spyOn(window, 'open');
    await expect(exportPieceLabels(input(), { print: true, feedOrientation: 'automatic' })).rejects.toThrow(/posição do papel/);
    expect(open).not.toHaveBeenCalled(); expect(mocks.sources).not.toHaveBeenCalled();
  });
  it('does not turn a blocked print window into a download', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    await expect(exportPieceLabels(input(), { print: true })).rejects.toThrow(/Permita.*PDF.*impressora/);
    expect(mocks.sources).not.toHaveBeenCalled(); expect(mocks.docs).toHaveLength(0);
  });
  it('does not download if the print preview is closed during preparation', async () => {
    const viewer = { opener: {}, document: document.implementation.createHTMLDocument('preview'), closed: false, focus: vi.fn(), print: vi.fn(), close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(viewer);
    mocks.sources.mockImplementation(async () => { viewer.closed = true; return []; });
    await expect(exportPieceLabels(input(), { print: true })).rejects.toThrow(/fechada/);
    expect(viewer.print).not.toHaveBeenCalled(); expect(mocks.docs).toHaveLength(0);
  });
  it('inserts customer data as text instead of executable print markup', async () => {
    const preview = document.implementation.createHTMLDocument('preview');
    const viewer = { opener: {}, document: preview, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(viewer);
    const request = input(); request.snapshot.rows[0].customer_name = '<img src=x onerror=alert(1)>';
    await exportPieceLabels(request, { print: true });
    expect(preview.querySelector('img,script')).toBeNull();
    expect(preview.body.textContent).not.toContain('<img');
    expect(pdfPage(mocks.docs[0])).toContain('<img src=x onerror=alert\\(1\\)>');
  });
  it('uses a click-reserved tab without attempting another popup after the asynchronous source read', async () => {
    const viewer = { document: document.implementation.createHTMLDocument('reserved'), closed: false,
      close: vi.fn(), location: { replace: vi.fn() } };
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const result = await exportPieceLabels(input(), { print: true, viewer });
    expect(result.printed).toBe(true); expect(open).not.toHaveBeenCalled();
    expect(viewer.location.replace).toHaveBeenCalledWith('blob:http://localhost/etiquetas');
    expect(mocks.docs[0].save).not.toHaveBeenCalled();
  });
  it('refuses to open the PDF if the sector changes while it is generated', async () => {
    sectorRuntime.enable(); const context = sectorRuntime.activate(sector);
    const preview = document.implementation.createHTMLDocument('preview');
    const viewer = { opener: {}, document: preview, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(viewer);
    mocks.onCreate = () => sectorRuntime.activate({ ...sector, id: '00000000-0000-4000-8000-000000000901', name: 'CS' });
    await expect(exportPieceLabels({ ...input(), sector: context }, { print: true })).rejects.toThrow(/setor/);
    expect(mocks.docs).toHaveLength(1); expect(mocks.docs[0].save).not.toHaveBeenCalled();
    expect(mocks.createUrl).not.toHaveBeenCalled(); expect(viewer.location.replace).not.toHaveBeenCalled();
    expect(viewer.close).toHaveBeenCalledOnce();
  });
  it('revokes the PDF URL and closes the reserved tab if PDF navigation fails', async () => {
    const viewer = { document: document.implementation.createHTMLDocument('preview'), closed: false, close: vi.fn(), location: { replace: vi.fn(() => { throw new Error('falha ao abrir PDF'); }) } };
    vi.spyOn(window, 'open').mockReturnValue(viewer);
    await expect(exportPieceLabels(input(), { print: true })).rejects.toThrow('falha ao abrir PDF');
    expect(mocks.revokeUrl).toHaveBeenCalledWith('blob:http://localhost/etiquetas');
    expect(viewer.close).toHaveBeenCalledOnce(); expect(mocks.docs[0].save).not.toHaveBeenCalled();
  });
  it('does not navigate or download when the tab closes during PDF generation', async () => {
    const viewer = { document: document.implementation.createHTMLDocument('preview'), closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(viewer);
    mocks.onCreate = () => { viewer.closed = true; };
    await expect(exportPieceLabels(input(), { print: true })).rejects.toThrow(/fechada/);
    expect(mocks.createUrl).not.toHaveBeenCalled(); expect(viewer.location.replace).not.toHaveBeenCalled();
    expect(mocks.docs[0].save).not.toHaveBeenCalled();
  });
  it('fails closed after a sector switch during source enrichment', async () => {
    sectorRuntime.enable(); const context = sectorRuntime.activate(sector);
    mocks.sources.mockImplementation(async () => { sectorRuntime.activate({ ...sector, id: '00000000-0000-4000-8000-000000000901', name: 'CS' }); return []; });
    await expect(exportPieceLabels({ ...input(), sector: context })).rejects.toThrow(/setor/);
    expect(mocks.docs).toHaveLength(0);
  });
  it('closes the reserved print viewer after a source failure, without partial printing', async () => {
    const viewer = { opener: {}, document: { title: '', body: { textContent: '' } }, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(viewer); mocks.sources.mockRejectedValue(new Error('falha na leitura'));
    await expect(exportPieceLabels(input(), { print: true })).rejects.toThrow('falha na leitura');
    expect(viewer.close).toHaveBeenCalledOnce(); expect(viewer.location.replace).not.toHaveBeenCalled(); expect(mocks.docs).toHaveLength(0);
  });
});


