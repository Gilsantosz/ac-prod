import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ canonical: vi.fn(), sources: vi.fn(), draw: vi.fn(), pdf: vi.fn(), record: vi.fn(), retain: vi.fn() }));
vi.mock('./replacementCanonicalService', () => ({ getCanonicalReplacementOrder: mocks.canonical }));
vi.mock('./replacementPieceDrawingService', () => ({ loadReplacementLabelSources: mocks.sources }));
vi.mock('./pieceLabelDrawingService', () => ({ loadPieceLabelDrawings: mocks.draw }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: vi.fn() }));
vi.mock('./exportPieceLabels', () => ({ createPieceLabelsPdf: mocks.pdf }));
vi.mock('./replacementLabelService', () => ({ recordReplacementLabelPrint: mocks.record }));
vi.mock('./pieceLabelPrint.mjs', () => ({ retainPieceLabelPdf: mocks.retain }));
import { prepareReplacementLabels, exportReplacementLabels } from './exportReplacementLabels';
const order = { id: 'o1', replacement_code: 'REP-1', status: 'released', canonical_barcode: '10093116', general_lot_code: '15921', order_number: '146390', route_steps: ['cut','separation'], original_piece: { id: 'p1', traceability_code: '10093116', piece_code: 'ITEM-N', machining_code: 'FUN01023A', machining_side_a: 'FUN01023A', machining_side_b: 'FUN01023B', piece_name: 'FUNDO', length: 2500, width: 986.5, thickness: 6, quantity: 1, material: 'MDF OFF WHITE 2750X1850X6MM', pcp_import_batch_id: 'batch1' } };
let viewer;
beforeEach(() => {
  mocks.canonical.mockResolvedValue(order); mocks.sources.mockResolvedValue([]); mocks.draw.mockResolvedValue({ warnings: [] });
  mocks.pdf.mockResolvedValue({ output: () => new Blob(['PDF']) }); mocks.record.mockResolvedValue({ copy_number: 2 });
  viewer = { document: { body: {} }, location: { replace: vi.fn() }, closed: false, close: vi.fn() };
  vi.spyOn(window,'open').mockReturnValue(viewer);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:label'), revokeObjectURL: vi.fn() });
});
describe('PDF auditado de reposição', () => {
  it('usa o barcode aceito no posto e mantém o código de usinagem, lote e dados dimensionais', async () => {
    const result = await prepareReplacementLabels([order]);
    expect(result.labels[0]).toMatchObject({ RASTREABILIDADE: '10093116', USINAGEM: 'FUN01023A', LOTE: '15921', PEDIDO: '146390', MEDIDAS_MM: { C: 2500, L: 986.5, E: 6 } });
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('preserva peças só com usinagem sem inventar código físico para rastreio', async () => {
    mocks.canonical.mockResolvedValue({ ...order, canonical_barcode: 'PAI01', original_piece: { ...order.original_piece, traceability_code: null, piece_code: 'ITEM-N', machining_code: 'PAI01', machining_side_a: 'PAI01', machining_side_b: null } });
    const result = await prepareReplacementLabels([order]);
    expect(result.labels[0]).toMatchObject({ RASTREABILIDADE: '', USINAGEM: 'PAI01' });
    mocks.canonical.mockResolvedValue({ ...order, canonical_barcode: 'PCP-SEM-ETIQUETA-1' });
    const internal = await prepareReplacementLabels([order]);
    expect(internal.labels[0]).toMatchObject({ RASTREABILIDADE: '', IDENTIFICACAO_INTERNA: 'PCP-SEM-ETIQUETA-1' });
  });
  it('omite a observação de reposição na prévia e no PDF real, mantendo códigos e data', async () => {
    const { labels } = await prepareReplacementLabels([order], { generatedAt: new Date('2026-10-18T12:00:00Z') });
    expect(labels[0].OBS).toBe('—');
    const { createPieceLabelsPdf } = await vi.importActual('./exportPieceLabels');
    const doc = await createPieceLabelsPdf(labels);
    const unicode = doc.getFont('ArialBlack','bold').metadata.toUnicode;
    const page = doc.internal.pages[1].join('\n').replace(/<([0-9a-f]+)> Tj/gi,(_,hex)=>`(${hex.match(/.{4}/g).map(id=>String.fromCodePoint(unicode[parseInt(id,16)])).join('')}) Tj`);
    expect(page).not.toMatch(/REPOSI|REP-1|Obs\./i);
    expect(page).toContain('(10093116) Tj');
    expect(page).toContain('(FUN01023A) Tj');
    expect(page).toContain('(18/10/2026) Tj');
    expect(page).toContain('(09:00:00) Tj');
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(105, 3);
    expect(doc.internal.pageSize.getHeight()).toBeCloseTo(90, 3);
  });
  it('preserva o aviso real de bloqueio sem substituí-lo por identificação de reposição', async () => {
    mocks.canonical.mockResolvedValue({ ...order, original_piece: { ...order.original_piece, is_blocked: true, block_reason: 'Conferir material' } });
    const prepared = await prepareReplacementLabels([order]);
    expect(prepared.labels[0].OBS).toBe('BLOQUEADA: Conferir material');
  });
  it('valida o PDF antes de registrar a via e abre o arquivo sem download intermediário', async () => {
    const sequence = [];
    mocks.pdf.mockImplementation(async () => { sequence.push('pdf'); return { output: () => new Blob(['PDF']) }; });
    mocks.record.mockImplementation(async () => { sequence.push('record'); return { copy_number: 2 }; });
    await exportReplacementLabels([order], { reprintReason: 'Etiqueta danificada' });
    expect(sequence).toEqual(['pdf','record','pdf']);
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ replacementOrderId: 'o1', reprintReason: 'Etiqueta danificada' }));
    expect(viewer.location.replace).toHaveBeenCalledWith('blob:label');
    expect(mocks.pdf.mock.lastCall[0][0].OBS).toBe('—');
    expect(mocks.pdf.mock.lastCall[0][0].OBS).not.toMatch(/reposi|REP-1|via/i);
  });
  it('não registra vias se o PDF não couber ou se a ordem estiver cancelada', async () => {
    mocks.pdf.mockRejectedValueOnce(new Error('Código não cabe'));
    await expect(exportReplacementLabels([order])).rejects.toThrow('Código não cabe');
    expect(mocks.record).not.toHaveBeenCalled();
    mocks.canonical.mockResolvedValue({ ...order, status: 'cancelled' });
    await expect(exportReplacementLabels([order])).rejects.toThrow('cancelada');
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('não inicia consulta nem auditoria com popup bloqueado', async () => {
    window.open.mockReturnValue(null);
    await expect(exportReplacementLabels([order])).rejects.toThrow('Permita a nova aba');
    expect(mocks.canonical).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
