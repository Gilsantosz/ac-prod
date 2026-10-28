import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { runOperationalAlertDiagnostics, resolveAlertManually, resolveAlertCell, canonicalAlertStage } from '../operationalAlertService';
import { supabase } from '@/lib/supabaseClient';

// Business-rule fixtures retain their complete-query contract. The production
// RPC and its snapshot validation have separate client/database contract tests.
vi.mock('@/lib/mesDiagnosticPieces', async () => {
  const { fetchCompleteAlertInput } = await import('@/lib/alertDiagnosticInput');
  return { fetchMesDiagnosticPieces: client => fetchCompleteAlertInput(() => client.from('production_pieces').select('*', { count: 'exact' })) };
});

vi.mock('@/lib/supabaseClient', () => {
  const fromMock = vi.fn();
  const rpcMock = vi.fn();
  return {
    supabase: {
      from: fromMock,
      rpc: rpcMock,
    },
  };
});

const createMockQueryBuilder = (data, total = data.length, error = null) => {
  const builder = Promise.resolve({ data, error, count: total });
  builder.not = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  builder.gte = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  builder.lte = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  builder.or = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  builder.in = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  builder.eq = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  builder.order = vi.fn().mockImplementation(() => createMockQueryBuilder(data, total, error));
  // PostgREST range bounds are inclusive; exhausted pages must return no rows.
  builder.range = vi.fn().mockImplementation((from, to) => createMockQueryBuilder(data.slice(from, to + 1), total, error));
  return builder;
};

vi.mock('@/lib/mesAlertConfiguration', async importOriginal=>{
  const actual=await importOriginal();
  const stages={cut:240,edge:480,drill:480,cnc:480,joinery:720,separation:720,other:720};
  const rules=[...Object.entries(stages).map(([stage,threshold_minutes])=>({id:`retention_${stage}`,native_key:`retention_${stage}`,kind:'retention',stage,threshold_minutes,severity:'warning',active:true,cell:''})),...Object.keys(actual.MES_RULE_KINDS).filter(kind=>kind!=='retention').map(kind=>({id:kind,native_key:kind,kind,threshold_minutes:kind==='stuck_collection'?15:0,threshold_count:kind==='high_rejections'?5:10,window_minutes:60,grace_days:0,active:true,cell:'',severity:['late_lot','blocked_lot'].includes(kind)?'critical':kind==='pending_replacement'?'high':'warning',use_priority:kind==='pending_replacement'}))];
  return {...actual,fetchMesAlertConfiguration:vi.fn(async()=>({rules,rules_version:'native-baseline'}))};
});

describe('MES Alert Lifecycle & Diagnostics Unit Tests', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-05T12:00:00Z'));
    vi.clearAllMocks();
    vi.mocked(supabase.rpc).mockImplementation(async (name, args) => name === 'get_mes_diagnostic_readings_v1'
      ? { data: { complete: true, requestedCount: args.p_piece_ids.length, readings: [] } }
      : { data: { success: true }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('agrupa pecas paradas pelo mesmo lote geral + pedido + etapa', async () => {
    const mockPieces = [
      {
        id: 'p1',
        piece_uid: 'UID1',
        piece_name: 'Peca 1',
        current_stage: 'cut',
        status: 'planned',
        updated_at: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(), // 5h ago (limit is 4h)
        lot_id: 'lot-client-a',
        pcp_import_batch_id: 'lot-general-x',
        manual_joinery: false
      },
      {
        id: 'p2',
        piece_uid: 'UID2',
        piece_name: 'Peca 2',
        current_stage: 'cut',
        status: 'planned',
        updated_at: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(), // 6h ago (limit is 4h)
        lot_id: 'lot-client-a',
        pcp_import_batch_id: 'lot-general-x',
        manual_joinery: false
      }
    ];

    const mockLots = [
      {
        id: 'lot-client-a',
        lot_code: 'LOT-C-A',
        status: 'in_progress',
        customer_name: 'Cliente A',
        progress_percent: 50,
        pcp_import_batch_id: 'lot-general-x'
      }
    ];

    const mockBatches = [
      {
        id: 'lot-general-x',
        general_lot_code: 'LOT-G-X',
        progress_percent: 40
      }
    ];

    vi.mocked(supabase.from).mockImplementation((table) => {
      let data = [];
      if (table === 'production_pieces') data = mockPieces;
      else if (table === 'production_lots') data = mockLots;
      else if (table === 'promob_import_batches') data = mockBatches;
      else if (table === 'production_collection_events') data = [];
      else if (table === 'production_stage_readings') data = [];
      else if (table === 'rework_orders') data = [];

      return {
        select: vi.fn().mockImplementation(() => createMockQueryBuilder(data)),
      };
    });

    const result = await runOperationalAlertDiagnostics();

    expect(result.success).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('reconcile_mes_alert_config_batch_v1', expect.any(Object));
    
    const rpcArgs = vi.mocked(supabase.rpc).mock.calls.find(([name]) => name === 'reconcile_mes_alert_config_batch_v1')[1];
    expect(rpcArgs.p_alerts).toHaveLength(1);
    expect(rpcArgs.p_alerts[0].signature).toBe('stuck_pieces_group:lot-general-x:lot-client-a:cut');
    expect(rpcArgs.p_alerts[0].cell).toBe('Corte');
    expect(rpcArgs.p_alerts[0].metadata.piece_count).toBe(2);
    expect(rpcArgs.p_alerts[0].metadata.general_lot_code).toBe('LOT-G-X');
    expect(rpcArgs.p_alerts[0].metadata.client_lot_code).toBe('LOT-C-A');
  });

  it('mantém os limites em horas corridas, incluindo peças planejadas, e só alerta acima do limite', async () => {
    const rules = [['cut', 4], ['edge', 8], ['drill', 8], ['cnc', 8], ['joinery', 12], ['separation', 12]];
    const pieces = rules.flatMap(([stage, hours]) => [
      { id: `${stage}-at-limit`, current_stage: stage, status: 'planned', updated_at: new Date(Date.now() - hours * 3600000).toISOString() },
      { id: `${stage}-over-limit`, current_stage: stage, status: 'planned', updated_at: new Date(Date.now() - hours * 3600000 - 1).toISOString() },
    ]);
    vi.mocked(supabase.from).mockImplementation(table => ({ select: () => createMockQueryBuilder(table === 'production_pieces' ? pieces : []) }));
    expect((await runOperationalAlertDiagnostics()).success).toBe(true);
    const alerts = vi.mocked(supabase.rpc).mock.calls.find(([name]) => name === 'reconcile_mes_alert_config_batch_v1')[1].p_alerts;
    expect(alerts).toHaveLength(6);
    expect(alerts.flatMap(alert => alert.metadata.piece_ids).sort()).toEqual(rules.map(([stage]) => `${stage}-over-limit`).sort());
  });

  it('cria alertas individuais para pecas com manual_joinery = true', async () => {
    // Avançar o tempo para liberar o throttle do diagnóstico
    vi.advanceTimersByTime(15000);

    const mockPieces = [
      {
        id: 'p3',
        piece_uid: 'UID3',
        piece_name: 'Especial 3',
        current_stage: 'joinery',
        status: 'planned',
        updated_at: new Date().toISOString(),
        lot_id: 'lot-client-a',
        pcp_import_batch_id: 'lot-general-x',
        manual_joinery: true,
        manual_joinery_reason: 'Ajuste manual'
      }
    ];

    vi.mocked(supabase.from).mockImplementation((table) => {
      let data = [];
      if (table === 'production_pieces') data = mockPieces;
      return {
        select: vi.fn().mockImplementation(() => createMockQueryBuilder(data)),
      };
    });

    vi.mocked(supabase.rpc).mockResolvedValue({ data: { success: true }, error: null });

    const result = await runOperationalAlertDiagnostics();

    expect(result.success).toBe(true);
    const rpcArgs = vi.mocked(supabase.rpc).mock.calls[0][1];
    expect(rpcArgs.p_alerts).toHaveLength(1);
    expect(rpcArgs.p_alerts[0].signature).toBe('pending_special_piece:p3');
    expect(rpcArgs.p_alerts[0].cell).toBe('Marcenaria');
  });

  it('não reconcilia nem baixa alertas se uma origem falhar', async () => {
    vi.mocked(supabase.from).mockImplementation(table => ({ select: () => createMockQueryBuilder([], 0,
      table === 'replacement_orders' ? new Error('Falha de rede na reposição') : null) }));
    const result = await runOperationalAlertDiagnostics();
    expect(result.success).toBe(false);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('inclui rejeições não cadastradas e coletas pendentes antigas sem vencê-las por idade', async () => {
    const events = [
      { id: 'event-not-found', status: 'processed', result_status: 'not_found', created_at: '2026-10-01T12:00:00Z', cell_name: 'Corte' },
      { id: 'event-stuck', status: 'pending', created_at: '2026-10-01T12:00:00Z', cell_name: 'Corte' },
    ];
    vi.mocked(supabase.from).mockImplementation(table => ({ select: () => createMockQueryBuilder(table === 'production_collection_events' ? events : []) }));
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { success: true }, error: null });
    expect((await runOperationalAlertDiagnostics()).success).toBe(true);
    const args = vi.mocked(supabase.rpc).mock.calls[0][1];
    expect(args.p_active_signatures).toEqual(['collection_error:event-not-found', 'stuck_collection:event-stuck']);
  });

  it('compartilha apenas o diagnóstico em andamento e permite tentar novamente após falha', async () => {
    vi.mocked(supabase.from).mockImplementation(() => ({ select: () => createMockQueryBuilder([], 0, new Error('Offline')) }));
    const first = runOperationalAlertDiagnostics();
    expect(runOperationalAlertDiagnostics()).toBe(first);
    expect((await first).success).toBe(false);
    expect(runOperationalAlertDiagnostics()).not.toBe(first);
    await runOperationalAlertDiagnostics();
  });

  it('uses exact sector cell names for edge, CNC and drilling alerts', () => {
    const cells = [{name:'Bordo'},{name:'Usinagem CNC'},{name:'Furação'}];
    expect(resolveAlertCell('edge',cells)).toBe('Bordo');
    expect(resolveAlertCell('Usinagem',cells)).toBe('Usinagem CNC');
    expect(resolveAlertCell('drill',cells)).toBe('Furação');
    expect(() => resolveAlertCell('edge',[{name:'Bordo'},{name:'Borda'}])).toThrow('mais de uma célula');
  });

  it('não transforma peças inativas ou encerradas em novas retenções ou pendências especiais', async () => {
    const pieces = [{ id: 'inactive', is_active: false, status: 'planned', current_stage: 'cut', updated_at: '2026-09-01T12:00:00Z' },
      ...['completed', 'shipped', 'cancelled', 'replaced'].map(status => ({ id: status, status, current_stage: 'joinery', manual_joinery: true, updated_at: '2026-09-01T12:00:00Z' }))];
    vi.mocked(supabase.from).mockImplementation(table => ({select:()=>createMockQueryBuilder(table==='production_pieces'?pieces:[])}));
    expect((await runOperationalAlertDiagnostics()).success).toBe(true);
    expect(vi.mocked(supabase.rpc).mock.calls.find(([name])=>name==='reconcile_mes_alert_config_batch_v1')[1].p_alerts).toEqual([]);
  });

  it('o prazo de hoje em Brasília ainda não é um atraso e lote concluído não fica atrasado', async () => {
    const lots = [{id:'due-today',lot_code:'Today',status:'planned',production_orders:{delivery_date:'2026-10-05'}},
      {id:'completed',lot_code:'Completed',status:'completed',production_orders:{delivery_date:'2026-10-01'}},
      {id:'late',lot_code:'Late',status:'planned',production_orders:{delivery_date:'2026-10-04'}}];
    vi.mocked(supabase.from).mockImplementation(table => ({select:()=>createMockQueryBuilder(table==='production_lots'?lots:[])}));
    expect((await runOperationalAlertDiagnostics()).success).toBe(true);
    expect(vi.mocked(supabase.rpc).mock.calls.find(([name])=>name==='reconcile_mes_alert_config_batch_v1')[1].p_alerts.map(a=>a.signature)).toEqual(['late_lot:late:2026-10-04']);
  });

  it('inclui falhas por célula/etapa errada e falha no próprio status da coleta', async () => {
    const events=[{id:'wrong-cell',status:'ignored',result_status:'wrong_cell',cell_name:'Corte'},
      {id:'wrong-step',status:'ignored',result_status:'wrong_step',cell_name:'Corte'},
      {id:'invalid',status:'invalid',cell_name:'Corte'}];
    vi.mocked(supabase.from).mockImplementation(table=>({select:()=>createMockQueryBuilder(table==='production_collection_events'?events:[])}));
    expect((await runOperationalAlertDiagnostics()).success).toBe(true);
    expect(vi.mocked(supabase.rpc).mock.calls.find(([name])=>name==='reconcile_mes_alert_config_batch_v1')[1].p_active_signatures).toEqual(events.map(e=>`collection_error:${e.id}`));
  });

  it.each(['maranello','sorrento','puxadores cava gallardos','Gallardos'])('maps the confirmed special-door stage %s to joinery',stage=>{
    expect(canonicalAlertStage(stage)).toBe('joinery');
    expect(resolveAlertCell(stage,[{name:'Marcenaria'}])).toBe('Marcenaria');
  });

  it('chama RPC resolve_mes_alert para resolucao manual', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'alert-123', resolved: true }, error: null });

    const result = await resolveAlertManually('alert-123', 'Obs de resolucao');

    expect(result).toEqual({ id: 'alert-123', resolved: true });
    expect(supabase.rpc).toHaveBeenCalledWith('resolve_mes_alert', {
      p_alert_id: 'alert-123',
      p_resolution_note: 'Obs de resolucao'
    });
  });
});

