import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ sources: vi.fn(), drawings: vi.fn(), scope: { id: 'sector-a' }, guard: vi.fn() }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: mocks.sources }));
vi.mock('./pieceLabelDrawingService', () => ({ loadPieceLabelDrawings: mocks.drawings }));
vi.mock('./workspaceExportGuard', () => ({ beginWorkspaceExport: () => mocks.guard }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, workspaceError: () => new Error('Setor mudou') }));
import { loadConsultationPieceDrawing, loadConsultationResultDrawings } from './consultationDrawingService';
const piece = { id: 'piece-a', traceability_code: '10126531', pcp_import_batch_id: 'batch-a' };
const source = (batch = 'batch-a') => { const raw_cells = Array(33).fill(''); raw_cells[23] = 'DESENHO.BMP'; return { batch_id: batch, barcode_normalized: '10126531', raw_cells }; };
beforeEach(() => { mocks.scope = { id: 'sector-a' }; mocks.sources.mockReset(); mocks.drawings.mockReset().mockResolvedValue({ warnings: [] }); mocks.guard.mockReset(); });
it('matches the exact batch and barcode, and reports a referenced missing asset as retryable', async () => {
  mocks.sources.mockResolvedValue([source('batch-b'), source()]);
  const rows = await loadConsultationResultDrawings([piece], mocks.scope);
  expect(rows[0].label.ORIGEM_DESENHO.batch_id).toBe('batch-a');
  expect(rows[0].warnings).toEqual(['O arquivo de desenho indicado no PCP não está disponível.']);
});
it('does not guess between ambiguous PCP origins', async () => {
  mocks.sources.mockResolvedValue([source(), source()]);
  const [row] = await loadConsultationResultDrawings([piece], mocks.scope);
  expect(row.label).toBeNull(); expect(row.warnings[0]).toContain('ambígua');
  expect(mocks.drawings.mock.calls[0][0]).toEqual([]);
});
it('rejects work if the request was canceled before loading sources', async () => {
  const controller = new AbortController(); controller.abort();
  await expect(loadConsultationResultDrawings([piece], mocks.scope, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(mocks.sources).not.toHaveBeenCalled();
});
it('reposição usa o desenho do PCP da peça original', async () => {
  mocks.sources.mockResolvedValue([source()]);
  const replacement = { id: 'piece-rep', is_replacement: true, traceability_code: '10126531.REP.D50B17F3', pcp_import_batch_id: 'batch-a' };
  const [row] = await loadConsultationResultDrawings([replacement], mocks.scope);
  expect(row.label.ORIGEM_DESENHO.file_key).toBeTruthy();
  const single = await loadConsultationPieceDrawing(replacement, { id: 'sector-a' });
  expect(single.label.ORIGEM_DESENHO.batch_id).toBe('batch-a');
});
