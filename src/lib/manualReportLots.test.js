import { beforeEach, describe, expect, it, vi } from 'vitest';

const context = vi.hoisted(() => ({ current: { id: 'lsm', generation: 1, accountId: 'actor' } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => context.current,
  workspaceError: () => new Error('Selecione o setor novamente.'),
}));

import { fetchManualReportLotStages, fetchManualReportLots } from './manualReportLots';

const lots = [{ batch_id: 'b1', code: '90001', cells: [{ cell: 'Corte', shifts: ['1º Turno'] }], planned: 10, completed: 2, percent: 20 }];
const client = (answer) => ({ rpc: vi.fn(() => ({ abortSignal: vi.fn(async () => answer), then: (resolve) => resolve(answer) })) });

describe('consulta dos lotes em operação do relatório manual', () => {
  beforeEach(() => { context.current = { id: 'lsm', generation: 1, accountId: 'actor' }; });

  it('pede os lotes da data ao banco e devolve a lista do setor selecionado', async () => {
    const api = client({ data: { sector_id: 'lsm', date: '2026-12-20', lots }, error: null });
    await expect(fetchManualReportLots({ date: '2026-12-20', client: api })).resolves.toEqual({ lots, unavailable: false });
    expect(api.rpc).toHaveBeenCalledWith('get_manual_report_lots_v1', { p_date: '2026-12-20' });
  });

  it('banco sem a função, sem permissão ou resposta de outro setor ou data: lista vazia, marcada como indisponível', async () => {
    for (const answer of [
      { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
      { data: null, error: { code: '42501', message: 'MANUAL_REPORT_ACCESS_DENIED' } },
      { data: { sector_id: 'outro', date: '2026-12-20', lots }, error: null },
      { data: { sector_id: 'lsm', date: '2026-12-19', lots }, error: null },
    ]) await expect(fetchManualReportLots({ date: '2026-12-20', client: client(answer) })).resolves.toEqual({ lots: [], unavailable: true });
    await expect(fetchManualReportLots({ date: '2026-12-20', client: { rpc: () => { throw new Error('rede'); } } })).resolves.toEqual({ lots: [], unavailable: true });
  });

  it('etapas do lote: uma consulta por lote; erro, resposta de outro lote ou troca de setor não viram relatório vazio', async () => {
    const batch_stages = [{ stage_code: 'cut', required_pieces: 10, completed_pieces: 4 }];
    const api = { rpc: vi.fn(async (name, args) => ({ data: { batch_id: args.p_batch_id, batch_stages }, error: null })) };
    await expect(fetchManualReportLotStages({ batchIds: ['b1', 'b2', 'b1', null], client: api })).resolves.toEqual({ b1: batch_stages, b2: batch_stages });
    expect(api.rpc.mock.calls).toEqual([['get_lot_route_stage_progress', { p_batch_id: 'b1' }], ['get_lot_route_stage_progress', { p_batch_id: 'b2' }]]);
    for (const answer of [{ data: null, error: new Error('negado') }, { data: { batch_id: 'b9', batch_stages }, error: null }, { data: { batch_id: 'b1' }, error: null }])
      await expect(fetchManualReportLotStages({ batchIds: ['b1'], client: { rpc: async () => answer } })).rejects.toThrow();
    await expect(fetchManualReportLotStages({ batchIds: ['b1'], client: { rpc: async () => { context.current = { id: 'outro', generation: 2 }; return { data: { batch_id: 'b1', batch_stages }, error: null }; } } })).rejects.toThrow('Selecione o setor novamente.');
  });

  it('troca de setor durante a consulta descarta a resposta; sem setor selecionado é erro', async () => {
    const api = { rpc: () => ({ then: (resolve) => { context.current = { id: 'lsm', generation: 2, accountId: 'actor' }; resolve({ data: { sector_id: 'lsm', date: '2026-12-20', lots }, error: null }); } }) };
    await expect(fetchManualReportLots({ date: '2026-12-20', client: api })).resolves.toEqual({ lots: [], unavailable: true });
    context.current = null;
    await expect(fetchManualReportLots({ date: '2026-12-20', client: api })).rejects.toThrow('Selecione o setor novamente.');
  });
});
