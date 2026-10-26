import { expect, it, vi } from 'vitest';
import { createConsultationReportDrawingLoader } from './consultationReportDrawings';
const mocks = vi.hoisted(() => ({ sources: vi.fn(), drawings: vi.fn() }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: mocks.sources }));
vi.mock('./pieceLabelDrawingService', () => ({ loadPieceLabelDrawings: mocks.drawings }));

it('uses the exact piece and batch, rejects ambiguous origins and bounds each group to 32 records', async () => {
  const rows = Array.from({ length: 65 }, (_, n) => ({ drawingIdentity: { id: String(n), pcp_import_batch_id: 'batch', traceability_code: `code-${n}` } }));
  mocks.sources.mockImplementation(async pieces => pieces.flatMap(piece => [
    { batch_id: 'another-batch', barcode_normalized: piece.traceability_code, raw_cells: Array.from({ length: 24 }, (_, i) => i === 23 ? 'WRONG.BMP' : '') },
    { batch_id: 'batch', barcode_normalized: piece.traceability_code, raw_cells: Array.from({ length: 24 }, (_, i) => i === 23 ? 'CORRECT.BMP' : '') },
  ]));
  mocks.drawings.mockImplementation(async labels => { labels.forEach(label => { if (label.ORIGEM_DESENHO.file_key) label.DESENHO_VETOR = { source: label.ORIGEM_DESENHO.file_key }; }); });
  const check = vi.fn(), load = createConsultationReportDrawingLoader(rows, 'sector', check);
  for (let n = 0; n < 65; n++) expect(await load(n)).toEqual({ source: 'CORRECT.BMP' });
  expect(mocks.sources.mock.calls.map(([pieces]) => pieces.length)).toEqual([32, 32, 1]);
  expect(mocks.drawings).toHaveBeenCalledTimes(3);
  mocks.sources.mockResolvedValue([{ batch_id: 'batch', barcode_normalized: 'code-0' }, { batch_id: 'batch', barcode_normalized: 'code-0' }]);
  expect(await createConsultationReportDrawingLoader(rows.slice(0, 1), 'sector', check)(0)).toBeNull();
});

it('does not return an image after the workspace changes during its load', async () => {
  mocks.sources.mockResolvedValue([]);
  const load = createConsultationReportDrawingLoader([{ drawingIdentity: { pcp_import_batch_id: 'batch', traceability_code: 'code' } }], 'sector', () => { throw new Error('Setor mudou'); });
  await expect(load(0)).rejects.toThrow('Setor mudou');
});
