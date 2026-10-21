import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc, from, context } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  context: { current: null },
}));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc, from } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => context.current,
  workspaceError: () =>
    Object.assign(new Error('Setor mudou'), { code: 'SECTOR_CONTEXT_CHANGED' }),
}));
import { fetchTraceabilityBoardLots } from '../productionHistoryService';
const lots = Array.from({ length: 72 }, (_, i) => ({
  id: `lot-${i}`,
  current_stage: 'cut',
  planned_quantity: 100,
}));
const reply = (ids) => ({
  data: {
    version: 1,
    piece_count: ids.length * 100,
    groups: ids.map((lot_id) => ({
      lot_id,
      status: 'planned',
      route_steps: ['cut'],
      completed_steps: [],
      piece_count: 100,
    })),
    rejected: [],
    latest_approved: [],
  },
});
function query(data, count) {
  const q = Object.fromEntries(
    ['select', 'in', 'eq', 'or', 'order', 'limit', 'range', 'abortSignal'].map(
      (n) => [n, vi.fn().mockReturnThis()],
    ),
  );
  q.then = (resolve, reject) =>
    Promise.resolve({ data, count }).then(resolve, reject);
  return q;
}
beforeEach(() => {
  vi.clearAllMocks();
  context.current = null;
  from.mockImplementation((table) =>
    query(
      table === 'active_traceability_lots' ? lots : [],
      table === 'active_traceability_lots' ? lots.length : 0,
    ),
  );
});
describe('Kanban: leitura completa em consultas limitadas', () => {
  it('carrega todos os lotes e mais de 2.000 peças mantendo no máximo duas consultas simultâneas', async () => {
    let active = 0,
      peak = 0;
    rpc.mockImplementation(async (_name, { p_lot_ids: ids }) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return reply(ids);
    });
    const rows = await fetchTraceabilityBoardLots();
    expect(rows).toHaveLength(72);
    expect(rows.reduce((n, r) => n + r.traceability_progress.total, 0)).toBe(
      7200,
    );
    expect(peak).toBeLessThanOrEqual(2);
    const readIds = rpc.mock.calls.flatMap(([, args]) => args.p_lot_ids);
    expect(new Set(readIds).size).toBe(72);
    expect(readIds).toHaveLength(72);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
  it('reduz a consulta após timeout e conserva as quantidades, sem ler parcialmente', async () => {
    rpc.mockImplementation(async (_name, { p_lot_ids: ids }) =>
      ids.length > 2 ? { error: { code: '57014' } } : reply(ids),
    );
    const rows = await fetchTraceabilityBoardLots();
    expect(rows.reduce((n, r) => n + r.traceability_progress.total, 0)).toBe(
      7200,
    );
    expect(rpc.mock.calls.some(([, a]) => a.p_lot_ids.length === 2)).toBe(true);
  });
  it('erro de autorização impede qualquer retorno parcial e não entra no fallback', async () => {
    rpc.mockResolvedValue({ error: { code: '42501', message: 'denied' } });
    await expect(fetchTraceabilityBoardLots()).rejects.toMatchObject({
      code: '42501',
    });
    expect(rpc.mock.calls.length).toBeLessThanOrEqual(2);
    expect(from.mock.calls.flat()).not.toContain('production_pieces');
  });
  it('timeout em um lote único falha sem inventar conclusão de leitura', async () => {
    rpc.mockResolvedValue({ error: { code: '57014', message: 'timeout' } });
    await expect(fetchTraceabilityBoardLots()).rejects.toMatchObject({
      code: '57014',
    });
  });
  it('recusa grupos de lotes não solicitados mesmo com soma aparentemente válida', async () => {
    rpc.mockImplementation(async (_name, { p_lot_ids: ids }) => {
      const value = reply(ids);
      value.data.groups[0].lot_id = 'outside';
      return value;
    });
    await expect(fetchTraceabilityBoardLots()).rejects.toThrow(
      'Resumo incompleto',
    );
  });
  it('trocar o setor durante a leitura descarta o resultado anterior', async () => {
    context.current = { id: 'LSM' };
    rpc.mockImplementation(async (_name, { p_lot_ids: ids }) => {
      context.current = { id: 'CS' };
      return reply(ids);
    });
    await expect(fetchTraceabilityBoardLots()).rejects.toMatchObject({
      code: 'SECTOR_CONTEXT_CHANGED',
    });
    expect(rpc.mock.calls.length).toBeLessThanOrEqual(2);
  });
  it('cancelamento impede o início das próximas leituras', async () => {
    const controller = new AbortController();
    rpc.mockImplementation(async (_name, { p_lot_ids: ids }) => {
      controller.abort();
      return reply(ids);
    });
    await expect(
      fetchTraceabilityBoardLots({ signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(rpc.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
