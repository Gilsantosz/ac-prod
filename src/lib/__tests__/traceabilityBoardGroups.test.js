import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc, from } }));
import { buildLotRuntimeSummary, fetchTraceabilityBoardLots } from '../productionHistoryService';

function query(value) {
  const result = Object.fromEntries(['select', 'in', 'eq', 'or', 'order', 'limit', 'range', 'maybeSingle'].map(name => [name, vi.fn().mockReturnThis()]));
  result.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return result;
}
const lot = { id: 'lot-1', lot_code: 'L1', current_stage: 'cut', planned_quantity: 1700 };
beforeEach(() => { vi.clearAllMocks(); from.mockImplementation(table => query({ data: table === 'active_traceability_lots' ? [lot] : [], count: table === 'active_traceability_lots' ? 1 : 0, error: null })); });

describe('complete grouped Kanban totals', () => {
  it.each([
    ['Furação', 'drill'], ['furacao', 'drill'], ['drill', 'drill'],
    ['Corte', 'cut'], ['Bordo', 'edge'], ['Usinagem', 'cnc'],
    ['Marcenaria', 'joinery'], ['Separação', 'separation'], ['Embalagem', 'packaging'],
    ['Expedição', 'shipping'], ['Operação especial', 'Operação especial'],
  ])('normaliza a etapa da peça avulsa encontrada (%s) e preserva seus dados', async (originalStage, expectedStage) => {
    const piece = { id: 'piece-orphan', piece_uid: 'AVULSA-001', piece_name: 'Peça avulsa original',
      lot_id: null, current_stage: originalStage, status: 'in_progress' };
    const reading = { id: 'reading-orphan', piece_id: piece.id, cell_name: 'Posto original', status: 'approved' };
    const before = structuredClone({ piece, reading });
    from.mockImplementation(table => query({ data: table === 'active_traceability_pieces' ? [piece]
      : table === 'production_stage_readings' ? reading : [], count: table === 'active_traceability_pieces' ? 1 : 0, error: null }));

    const [row] = await fetchTraceabilityBoardLots({ searchQuery: piece.piece_uid, stageFilter: expectedStage });
    expect(row).toMatchObject({
      id: 'virtual-lot-piece-orphan', lot_code: 'Peça Avulsa: AVULSA-001',
      current_stage: expectedStage, current_step: originalStage, current_cell: 'Posto original',
      missing_count: 1, status: 'in_progress',
    });
    expect(row.production_pieces).toEqual([piece]);
    expect(row.latest_reading).toEqual(reading);
    expect(row.production_orders).toEqual({ customer_name: 'Geral', order_code: 'Avulso', load_number: 'N/A' });
    expect({ piece, reading }).toEqual(before);
  });

  it('mantém a etapa drill e os metadados do lote e dos pedidos ao carregar o resumo agrupado', async () => {
    const sourceLot = {
      id: 'lot-drill', lot_code: 'L-DRILL', current_stage: 'edge', current_step: 'edge',
      status: 'in_progress', planned_quantity: 2500, production_order_id: 'order-one',
      customer_name: 'Cliente original', order_number: 'PED-ORIGINAL',
    };
    const sourceOrders = [
      { id: 'order-one', order_number: 'PED-1', customer_name: 'Cliente 1', load_number: 'CARGA-1' },
      { id: 'order-two', order_number: 'PED-2', customer_name: 'Cliente 2', load_number: 'CARGA-2' },
    ];
    from.mockImplementation(table => query({
      data: table === 'active_traceability_lots' ? [sourceLot] : table === 'production_orders' ? sourceOrders : [],
      count: table === 'active_traceability_lots' ? 1 : table === 'production_orders' ? 2 : 0,
      error: null,
    }));
    const groups = sourceOrders.map(order => ({
      lot_id: sourceLot.id, production_order_id: order.id, status: 'in_progress',
      route_steps: ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'shipping'],
      completed_steps: ['cut', 'edge'], approved_steps: [], piece_count: 1250,
    }));
    const before = structuredClone({ sourceLot, sourceOrders, groups });
    rpc.mockResolvedValue({ data: { version: 1, piece_count: 2500, groups, rejected: [], latest_approved: [] }, error: null });

    const [row] = await fetchTraceabilityBoardLots();
    expect(row).toMatchObject({
      id: sourceLot.id, lot_code: 'L-DRILL', customer_name: 'Cliente original', order_number: 'PED-ORIGINAL',
      current_stage: 'drill', current_step: 'drill', current_cell: 'drill', missing_count: 2500,
    });
    expect(row.production_orders).toMatchObject(sourceOrders[0]);
    expect(row.production_orders_list).toEqual(sourceOrders.map(order => expect.objectContaining(order)));
    expect(row.route_progress[2]).toMatchObject({ stage_code: 'drill', total: 2500, collected: 0, pending: 2500 });
    expect({ sourceLot, sourceOrders, groups }).toEqual(before);
  });

  it('preserves every piece, approval evidence and rejected reading beyond the API row cap', () => {
    const groups = [
      { status: 'in_progress', route_steps: ['Corte', 'edge'], completed_steps: [], approved_steps: ['cut'], piece_count: 1200 },
      { status: 'planned', route_steps: ['cut', 'edge'], completed_steps: [], approved_steps: [], piece_count: 500 },
      { status: 'cancelled', route_steps: ['cut'], completed_steps: ['cut'], piece_count: 2 },
    ];
    const runtime = buildLotRuntimeSummary(lot, [], [{ status: 'rejected', step_name: 'cut', reading_count: 7 }], [], [], groups);
    expect(runtime.progress).toMatchObject({ total: 1700, completed: 1200, pending: 500, inProgress: 1200 });
    expect(runtime.routeProgress).toEqual(expect.arrayContaining([
      expect.objectContaining({ step_name: 'cut', total: 1700, collected: 1200, rejected: 7 }),
      expect.objectContaining({ step_name: 'edge', total: 1700, collected: 0 }),
    ]));
  });
  it('loads the summary without downloading raw pieces or readings for modern lots', async () => {
    rpc.mockResolvedValue({ data: { version: 1, piece_count: 1700, groups: [
      { lot_id: lot.id, status: 'planned', route_steps: ['cut'], completed_steps: [], piece_count: 1700 },
    ], rejected: [], latest_approved: [] }, error: null });
    const rows = await fetchTraceabilityBoardLots();
    expect(rows[0].traceability_progress.total).toBe(1700);
    expect(rows[0].production_pieces).toEqual([]);
    expect(from.mock.calls.flat()).not.toContain('production_pieces');
    expect(from.mock.calls.flat()).not.toContain('production_stage_readings');
  });
  it('fails visibly on missing counts or permission errors instead of showing partial totals', async () => {
    rpc.mockResolvedValue({ data: { version: 1, piece_count: 2000, groups: [], rejected: [], latest_approved: [] } });
    await expect(fetchTraceabilityBoardLots()).rejects.toThrow('Resumo incompleto');
    rpc.mockResolvedValue({ error: { code: '42501', message: 'denied' } });
    await expect(fetchTraceabilityBoardLots()).rejects.toMatchObject({ code: '42501' });
  });
  it('paginates the complete legacy fallback even when the server caps pages below 500', async () => {
    rpc.mockResolvedValue({ error: { code: 'PGRST202' } });
    const offsets = [];
    from.mockImplementation(table => {
      if (table !== 'active_traceability_pieces') return query({ data: table === 'active_traceability_lots' ? [lot] : [], count: table === 'active_traceability_lots' ? 1 : 0 });
      const q = query(null); let offset;
      q.range = vi.fn((start) => { offset = start; offsets.push(start); return q; });
      q.then = resolve => resolve({ count: 1001, data: Array.from({ length: Math.min(300, 1001 - offset) }, (_, i) => ({
        id: String(offset + i), lot_id: lot.id, status: 'planned', route_steps: ['cut'], completed_steps: [],
      })) });
      return q;
    });
    const rows = await fetchTraceabilityBoardLots();
    expect(offsets).toEqual([0, 300, 600, 900]);
    expect(rows[0].traceability_progress.total).toBe(1001);
  });
});
