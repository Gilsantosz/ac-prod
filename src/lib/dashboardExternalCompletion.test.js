import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), workspace: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: mocks.workspace }));
import { ADMIN_COMPLETION_SOURCE, ADMIN_COMPLETION_SHIFT, EXTERNAL_COMPLETION_SHIFT, fetchDashboardExternalCompletionMetrics, normalizeExternalCompletionMetrics } from './dashboardExternalCompletion';
import {batchManifest,batchPart,singleSourceMetrics,TEST_BATCH_A,TEST_BATCH_B,TEST_SECTOR} from '../../tests/admin-completion-metrics/partition-fixtures.mjs';

const row = (patch = {}) => ({ id: 'audit-1', source: 'official_missing_csv', sector_id: 'LSM', date: '2026-10-18', hour: '10:35',
  cell: 'Corte', process_step: 'cut', metric_unit: 'pieces', produced: 2096, pieces_quantity: 2096, is_additive: true, ...patch });
const result = (entries = [row()]) => ({ version: 1, entries, cutting: [], coverage: {}, warnings: [] });
beforeEach(() => { vi.clearAllMocks(); mocks.workspace.mockReturnValue({ id: 'LSM', generation: 1 }); mocks.rpc.mockResolvedValue({ data: result(), error: null }); });

describe('projeção de conclusões oficiais do painel', () => {
  it('preserva peças de Corte e origem sem inventar chapa, operador, refugo ou turno', () => {
    const source = result();
    const copy = JSON.stringify(source);
    const normalized = normalizeExternalCompletionMetrics(source);
    expect(normalized.entries[0]).toMatchObject({ produced: 2096, pieces_quantity: 2096, metric_unit: 'pieces', origin_sector_id: 'LSM',
      shift: EXTERNAL_COMPLETION_SHIFT, source: 'official_missing_csv', entry_mode: 'external_completion', target: 0, scrap: null, downtime: null, operator: null });
    expect(normalized.entries[0].sector_id).toBeUndefined();
    expect(normalized.entries[0].sheet_count).toBeUndefined();
    expect(JSON.stringify(source)).toBe(copy);
  });
  it('mantém peças e metros B1 como medidas distintas e preserva cobertura parcial', () => {
    const normalized = normalizeExternalCompletionMetrics(result([
      row({ cell: 'Bordo', produced: 1797, pieces_quantity: 1797 }),
      row({ id: 'meters', cell: 'Bordo', metric_unit: 'meters', produced: 1623.94597, pieces_quantity: 1797, edge_meters: 1623.94597, unmeasured_pieces: 892, measurement_complete: false }),
    ]));
    expect(normalized.entries.map((entry) => entry.metric_unit)).toEqual(['pieces', 'meters']);
    expect(normalized.entries[1]).toMatchObject({ produced: 1623.94597, unmeasured_pieces: 892, measurement_complete: false });
    expect(normalized.entries.every((entry) => !entry._reportedUnit)).toBe(true);
  });
  it('aceita zero metros quando o desenho foi conferido sem lados B1', () => {
    const normalized = normalizeExternalCompletionMetrics(result([row({ metric_unit: 'meters', edge_meters: 0, produced: 0, unmeasured_pieces: 0, measurement_complete: true })]));
    expect(normalized.entries[0].produced).toBe(0);
  });
  it('mantém filtros de células e não reaproveita os dados de outro setor', () => {
    const data = result([row(), row({ cell: ' Embalagem ', produced: 3 })]);
    data.cutting = [{ cell: 'Corte' }, { cell: 'Embalagem' }];
    const normalized = normalizeExternalCompletionMetrics(data, { cellNames: ['Embalagem'] });
    expect(normalized.entries.map((entry) => entry.cell)).toEqual(['Embalagem']);
    expect(normalized.cutting).toEqual([{ cell: 'Embalagem' }]);
  });
  it.each([
    { source: 'simulated' }, { is_additive: false }, { metric_unit: 'sheets' }, { produced: -1 }, { produced: null },
    { date: '2026-99-99' }, { hour: '25:00' }, { cell: '' },
    { metric_unit: 'meters', edge_meters: 4, unmeasured_pieces: 5 },
  ])('rejeita base não confirmada ou sem a medição necessária: %j', (patch) => {
    expect(() => normalizeExternalCompletionMetrics(result([row(patch)]))).toThrow();
  });
  it('consulta o mesmo intervalo histórico do painel, com fim inclusivo para a RPC', async () => {
    await fetchDashboardExternalCompletionMetrics('2026-10-18', 'disabled', { period: { mode: 'custom', valid: true, from: '2026-10-17', to: '2026-10-18' } });
    expect(mocks.rpc).toHaveBeenCalledWith('get_dashboard_external_completion_metrics_v1', { p_from: '2026-10-17', p_to: '2026-10-18' });
  });
  it('não converte falha do servidor em volume zero', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: new Error('timeout') });
    await expect(fetchDashboardExternalCompletionMetrics('2026-10-18', 'disabled')).rejects.toThrow('timeout');
  });
  it('consulta somente o dia prioritário antes do histórico mensal', async () => {
    await fetchDashboardExternalCompletionMetrics('2026-10-19', 'disabled', { dateRange: { from: '2026-10-19', to: '2026-10-19' } });
    expect(mocks.rpc).toHaveBeenCalledWith('get_dashboard_external_completion_metrics_v1', { p_from: '2026-10-19', p_to: '2026-10-19' });
  });
  it.each([{ from: '2026-02-30', to: '2026-03-01' }, { from: '2026-10-19', to: '2026-10-18' }])('rejeita recorte explícito inválido antes da RPC: %j', async dateRange => {
    await expect(fetchDashboardExternalCompletionMetrics('2026-10-19', 'disabled', { dateRange })).rejects.toThrow('Período inválido');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('descarta resposta quando o setor muda durante a leitura', async () => {
    mocks.workspace.mockReturnValueOnce({ id: 'LSM', generation: 1 }).mockReturnValueOnce({ id: 'LSM', generation: 1 }).mockReturnValue({ id: 'CS', generation: 2 });
    await expect(fetchDashboardExternalCompletionMetrics('2026-10-18', 'disabled')).rejects.toThrow('O setor mudou');
  });
  it('escopo vazio não consulta e resposta incompatível não é aceita como vazia', async () => {
    await expect(fetchDashboardExternalCompletionMetrics('2026-10-18', 'disabled', { cellNames: [] })).resolves.toMatchObject({ entries: [] });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(() => normalizeExternalCompletionMetrics({ entries: [] })).toThrow();
  });
});



describe('origem administrativa das baixas confirmadas', () => {
  it('aceita uma confirmação administrativa preservando a origem e sem fabricar dados de coleta', () => {
    const normalized = normalizeExternalCompletionMetrics(result([row({ source: ADMIN_COMPLETION_SOURCE, source_kind: 'admin_confirmation', id: null })]));
    expect(normalized.entries[0]).toMatchObject({ source: ADMIN_COMPLETION_SOURCE, source_kind: 'admin_confirmation', source_label: 'Encerramento administrativo',
      shift: ADMIN_COMPLETION_SHIFT, entry_mode: 'external_completion', produced: 2096, target: 0, operator: null, scrap: null, downtime: null });
    expect(normalized.entries[0].id).toMatch(/^admin-confirmation:/);
  });
  it('recusa uma origem administrativa sem a declaração persistida correspondente', () => {
    expect(() => normalizeExternalCompletionMetrics(result([row({ source: ADMIN_COMPLETION_SOURCE })]))).toThrow();
    expect(() => normalizeExternalCompletionMetrics(result([row({ source: ADMIN_COMPLETION_SOURCE, source_kind: 'official_csv' })]))).toThrow();
  });
});

describe('leitura serial completa por batch',()=>{
  function prepare({changed=false,partError=null,onPart,batchIds=[TEST_BATCH_A,TEST_BATCH_B]}={}){
    mocks.workspace.mockReturnValue({id:TEST_SECTOR,accountId:'actor-a',generation:1});
    const manifest=batchManifest({batchIds});
    let manifests=0,active=0,maximum=0;
    mocks.rpc.mockImplementation((name,args)=>{
      active++;maximum=Math.max(maximum,active);
      const request=Promise.resolve().then(()=>{
        let data,error=null;
        if(name==='get_dashboard_external_completion_manifest_v2')data={...manifest,source_snapshot:changed&&++manifests>1?'f'.repeat(64):manifest.source_snapshot};
        else{
          const value=singleSourceMetrics({batchId:args.p_batch_id,entries:[row({id:args.p_batch_id,produced:1,pieces_quantity:1})]});
          data=batchPart(manifest,args.p_batch_id,value);error=partError;onPart?.();
        }
        active--;return {data,error};
      });
      request.abortSignal=()=>request;return request;
    });
    return {manifest,getMaximum:()=>maximum};
  }
  const options={partitioned:true,dateRange:{from:'2026-10-01',to:'2026-10-30'}};
  it('usa o manifesto validado como fotografia completa quando o período não tem lotes', async () => {
    prepare({ batchIds: [] });
    const value = await fetchDashboardExternalCompletionMetrics('2026-10-31', 'disabled', options);
    expect(value.entries).toEqual([]);
    expect(value.coverage.additive_piece_stage_operations).toBe(0);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('agenda manifesto, partes e conferência final sem requests paralelos',async()=>{
    const state=prepare(),schedule=vi.fn(read=>read());
    const value=await fetchDashboardExternalCompletionMetrics('2026-10-31','disabled',{...options,runPartition:schedule});
    expect(value.coverage.additive_piece_stage_operations).toBe(2);
    expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(['get_dashboard_external_completion_manifest_v2','get_dashboard_external_completion_batch_v2','get_dashboard_external_completion_batch_v2','get_dashboard_external_completion_manifest_v2']);
    expect(state.getMaximum()).toBe(1);expect(schedule).toHaveBeenCalledTimes(4);
  });
  it('descarta tudo quando a fonte muda, preservando o código de conflito',async()=>{
    prepare({changed:true});await expect(fetchDashboardExternalCompletionMetrics('2026-10-31','disabled',options)).rejects.toMatchObject({code:'40001'});
  });
  it('preserva57014 e não solicita outras partes após a falha',async()=>{
    const error={code:'57014',message:'timeout'};prepare({partError:error});
    await expect(fetchDashboardExternalCompletionMetrics('2026-10-31','disabled',options)).rejects.toBe(error);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it('cancela troca de conta mesmo quando o ID do setor e sua geração continuam iguais',async()=>{
    prepare({onPart:()=>mocks.workspace.mockReturnValue({id:TEST_SECTOR,accountId:'actor-b',generation:1})});
    await expect(fetchDashboardExternalCompletionMetrics('2026-10-31','disabled',options)).rejects.toThrow(/mudou/);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
});
