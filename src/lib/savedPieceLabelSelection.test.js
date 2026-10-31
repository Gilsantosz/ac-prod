import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ load: vi.fn(), context: { id: '00000000-0000-4000-8000-000000000900', accountId: '00000000-0000-4000-8000-000000000901', generation: 1 } }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultationSelection: mocks.load }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async original => ({ ...(await original()), getWorkspaceContext: () => mocks.context, workspaceError: () => Object.assign(new Error('Setor alterado'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
import { loadSavedPieceLabelSelection, withLabelDeadline } from './savedPieceLabelSelection';
import { selectPieceLabels, buildPieceLabelData } from './pieceLabelModel';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = () => ({ ...mocks.context, name: 'LSM' });
const snapshot = pieceId => ({ found: true, sector_id: mocks.context.id, target: { kind: 'piece', id: pieceId }, rows: [{ id: pieceId, traceability_code: `00${pieceId.slice(-2)}`, piece_name: 'LATERAL', order_number: '00143364', general_lot_code: '015783', customer_name: 'CLIENTE ATUAL', length: 700, width: 590, thickness: 15, quantity: 1, counted_quantity: 1, is_replacement: false, classification: { categories: [] }, progress: { state: 'pending' }, material: 'MDF ATUAL' }] });
beforeEach(() => { mocks.context = { id: id(900), accountId: id(901), generation: 1 }; mocks.load.mockReset().mockImplementation(async ids => ({ ...snapshot(ids[0]), rows: [...ids].reverse().map(pieceId => snapshot(pieceId).rows[0]) })); });
afterEach(() => { vi.useRealTimers(); });
describe('conferência das etiquetas salvas', () => {
  it('reloads each exact original under the current sector and preserves the selected order and fresh data', async () => {
    const answer = await loadSavedPieceLabelSelection([id(2), id(1)], sector());
    expect(answer.rows.map(row => row.id)).toEqual([id(2), id(1)]); expect(answer.rows[0].material).toBe('MDF ATUAL');
    expect(mocks.load).toHaveBeenCalledWith([id(2), id(1)], id(900), undefined);
    expect(answer).toMatchObject({ found: true, sector_id: id(900), target: { kind: 'piece', code: 'selecao-2' } });
  });
  it('uses one bounded bulk consultation for 200 selected IDs instead of one request chain per piece', async () => {
    const ids = Array.from({ length: 200 }, (_, n) => id(n + 1));
    const answer = await loadSavedPieceLabelSelection(ids, sector());
    expect(answer.rows).toHaveLength(200); expect(mocks.load).toHaveBeenCalledOnce(); expect(mocks.load.mock.calls[0][0]).toEqual(ids);
  });
  it('produces a complete sequential selection through the existing shared label model, preserving textual codes', async () => {
    const currentSector = sector(), snapshot = await loadSavedPieceLabelSelection([id(2), id(1)], currentSector);
    const selection = selectPieceLabels({ snapshot, sector: currentSector, filters: { population: 'original', category: 'all', status: 'all' } }, { start: 1, end: 2 });
    const labels = buildPieceLabelData(selection);
    expect(labels).toHaveLength(2); expect(labels.map(label => label.RASTREABILIDADE)).toEqual(['0002', '0001']);
    expect(labels.map(label => label.ETIQUETA)).toEqual(['1/2', '2/2']);
    expect(labels[0]).toMatchObject({ PEDIDO: '00143364', LOTE: '015783', CLIENTE: 'CLIENTE ATUAL', MEDIDAS_MM: { C: 700, L: 590, E: 15 } });
    expect(selection.filename).toContain('105x90');
  });
  it.each([
    ['replacement', value => ({ ...value, rows: [{ ...value.rows[0], is_replacement: true }] })],
    ['another piece', value => ({ ...value, rows: [{ ...value.rows[0], id: id(99) }] })],
    ['another sector', value => ({ ...value, sector_id: id(999) })],
    ['revoked or missing', value => ({ ...value, found: false, rows: [] })],
  ])('blocks the entire PDF selection when a saved reference now resolves to %s', async (_label, change) => {
    mocks.load.mockImplementation(async ids => change(snapshot(ids[0])));
    await expect(loadSavedPieceLabelSelection([id(1)], sector())).rejects.toThrow('não está mais disponível');
  });
  it('rejects duplicated selection before making any reads', async () => {
    await expect(loadSavedPieceLabelSelection([id(1), id(1)], sector())).rejects.toThrow('peças diferentes'); expect(mocks.load).not.toHaveBeenCalled();
  });
  it('rejects duplicated or extra bulk rows instead of printing a partial or duplicated selection', async () => {
    mocks.load.mockImplementation(async () => ({ ...snapshot(id(1)), rows: [snapshot(id(1)).rows[0], snapshot(id(1)).rows[0]] }));
    await expect(loadSavedPieceLabelSelection([id(1), id(2)], sector())).rejects.toThrow('não está mais disponível');
    mocks.load.mockImplementation(async () => ({ ...snapshot(id(1)), rows: [snapshot(id(1)).rows[0], snapshot(id(3)).rows[0]] }));
    await expect(loadSavedPieceLabelSelection([id(1), id(2)], sector())).rejects.toThrow('não está mais disponível');
  });
  it('discards a response if the account or sector generation changes during a read', async () => {
    const captured = sector();
    mocks.load.mockImplementation(async ids => { mocks.context = { ...mocks.context, accountId: id(902) }; return snapshot(ids[0]); });
    await expect(loadSavedPieceLabelSelection([id(1)], captured)).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });
});
describe('limites de tempo sem retentativa', () => {
  it('settles and aborts after a deadline even if the transport never resolves, without sending twice', async () => {
    vi.useFakeTimers(); let signal; const operation = vi.fn(value => { signal = value; return new Promise(() => {}); });
    const pending = withLabelDeadline(operation, { timeoutMs: 10000, timeoutMessage: 'Confira a lista antes de repetir.' });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'LABEL_OPERATION_TIMEOUT', message: 'Confira a lista antes de repetir.' });
    await vi.advanceTimersByTimeAsync(10000); await rejected;
    expect(signal.aborted).toBe(true); expect(operation).toHaveBeenCalledOnce();
  });
  it('cancels promptly and prevents a late result from becoming a successful operation', async () => {
    let resolve; const controller = new AbortController();
    const pending = withLabelDeadline(() => new Promise(done => { resolve = done; }), { signal: controller.signal, timeoutMs: 10000, timeoutMessage: 'Timeout' });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' }); await Promise.resolve(); controller.abort(); await rejected; resolve('late');
  });
  it('does not start an already cancelled operation', async () => {
    const operation = vi.fn(), controller = new AbortController(); controller.abort();
    await expect(withLabelDeadline(operation, { signal: controller.signal, timeoutMs: 5000 })).rejects.toMatchObject({ name: 'AbortError' }); expect(operation).not.toHaveBeenCalled();
  });
});
