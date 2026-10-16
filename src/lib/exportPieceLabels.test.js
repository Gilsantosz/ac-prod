import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createPieceLabelsPdf, exportPieceLabels, pieceLabelQrGeometry } from './exportPieceLabels';
import { buildPieceLabelData, selectPieceLabels } from './pieceLabelModel';
import { decorateConsultationPieces } from './orderConsultationModel.mjs';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';
const mocks = vi.hoisted(() => ({ sources: vi.fn(), docs: [] }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: mocks.sources }));
vi.mock('jspdf', async original => {
  const actual = await original();
  return { ...actual, jsPDF: vi.fn(function (...args) { const doc = new actual.jsPDF(...args); doc.save = vi.fn(); mocks.docs.push(doc); return doc; }) };
});
const sector = { id: '00000000-0000-4000-8000-000000000900', name: 'LSM', generation: 1, active: true, cells: [] };
const piece = { id: 'piece', is_active: true, traceability_code: '09907876', machining_code: 'SOR03.000019541', piece_name: 'Frente Sorrento',
  length: 560, width: 169, thickness: 18, material: 'MDF GIANDUIA TRAMA 2F 2750X1840X18MM', color: 'COR CAVA GIANDUIA TRAMA',
  quantity: 1, customer_name: 'Cliente Árvore', general_lot_code: '15587', order_number: '143364', route_steps: ['cut', 'edge', 'cnc'], completed_steps: [] };
const input = () => ({ sector, generatedAt: '2026-10-16T12:00:00Z', filters: {}, snapshot: { found: true, sector_id: sector.id, target: { kind: 'order', code: '143364' }, as_of: '2026-10-16T11:59:00Z', rows: decorateConsultationPieces([piece]) } });
const labels = () => buildPieceLabelData(selectPieceLabels(input()));
beforeEach(() => { mocks.docs.length = 0; mocks.sources.mockReset().mockResolvedValue([]); sectorRuntime.reset(); });
afterEach(() => { sectorRuntime.reset(); vi.restoreAllMocks(); });
describe('Etiquetas PDF vetoriais', () => {
  it('makes one exact 105 × 90 mm vector page per piece with bold identifiers and no lot barcode', async () => {
    const data = labels(); const doc = await createPieceLabelsPdf([data[0], { ...data[0], ETIQUETA: '2/2' }]);
    expect(doc.getNumberOfPages()).toBe(2); expect(doc.internal.pageSize.getWidth()).toBeCloseTo(105, 3); expect(doc.internal.pageSize.getHeight()).toBeCloseTo(90, 3);
    const pdf = doc.output(); expect(pdf).toContain('/PrintScaling /None'); expect(pdf).not.toContain('/Subtype /Image');
    const page = doc.internal.pages[1].join('\n'); expect(page).toContain('(143364) Tj'); expect(page).toContain('(15587) Tj');
    expect(page).toMatch(/\/F2 17 Tf[\s\S]*?\(143364\) Tj/); expect(page).toMatch(/\/F2 15 Tf[\s\S]*?\(15587\) Tj/);
    expect(page).not.toContain('Código do lote'); expect(page).toContain('(SOR03.000019541) Tj');
  });
  it('encodes every label field in the QR with readable physical module size and four quiet modules', () => {
    const data = labels()[0], g = pieceLabelQrGeometry(data);
    expect(JSON.parse(g.payload)).toEqual(data); expect(g.pitch).toBeGreaterThanOrEqual(.254);
    expect((g.qr.modules.size + 8) * g.pitch).toBeCloseTo(34);
    expect(g.payload).toContain('09907876'); expect(g.payload).toContain('SOR03.000019541');
  });
  it('prints distinct material facts once while keeping the full original description in the QR', async () => {
    const data = { ...labels()[0], PECA: 'Frente Sorrento GIANDUIA TRAMA 560X169X18' };
    const doc = await createPieceLabelsPdf([data]);
    const page = doc.internal.pages[1].join('\n');
    expect(page).toContain('(Peça: Frente Sorrento) Tj');
    expect(page).toContain('(Material: MDF | Cor / cava: GIANDUIA TRAMA) Tj');
    expect(page).toContain('(Chapa: 2.750 × 1.840 × 18 mm | 2F) Tj');
    expect(page).not.toContain('Matéria-prima:'); expect(page).not.toContain('Cor da cava:');
    expect(JSON.parse(pieceLabelQrGeometry(data).payload).PECA).toBe(data.PECA);
    expect(JSON.parse(pieceLabelQrGeometry(data).payload).MATERIA_PRIMA).toBe(data.MATERIA_PRIMA);
  });
  it('rejects oversized QR, impossible barcodes, overlong text and an empty export without shrinking symbols', async () => {
    expect(() => pieceLabelQrGeometry({ ...labels()[0], OBS: 'texto '.repeat(600) })).toThrow();
    await expect(createPieceLabelsPdf([{ ...labels()[0], USINAGEM: 'A'.repeat(80) }])).rejects.toThrow(/espaço|excede/);
    await expect(createPieceLabelsPdf([{ ...labels()[0], PECA: 'texto '.repeat(500) }])).rejects.toThrow(/texto excede/);
    await expect(createPieceLabelsPdf([])).rejects.toThrow();
  });
  it('exports only after source reads and all preflight checks succeed', async () => {
    const result = await exportPieceLabels(input(), { start: 1, end: 1 });
    expect(result.records).toBe(1); expect(mocks.docs[0].save).toHaveBeenCalledOnce();
    expect(mocks.sources).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ traceability_code: '09907876' })]), sector.id);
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
