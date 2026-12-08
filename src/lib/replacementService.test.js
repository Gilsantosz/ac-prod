import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc } }));
vi.mock('@/lib/operatorSessionService', () => ({ getDeviceId: () => 'browser-device' }));

import { calculateReplacementAdminSummary, collectReplacementStageV2, getReplacementStationQueue } from '@/lib/replacementService';

describe('replacementService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('consulta a fila autorizada com cancelamento sem fallback ou consulta global', async () => {
    const data = { success: true, available: [{ replacement_order_id: 'order-a' }], awaiting_release: [], on_way: [], completed: [] };
    const abortSignal = vi.fn().mockResolvedValue({ data, error: null });
    rpc.mockReturnValue({ abortSignal });
    const controller = new AbortController();
    expect(await getReplacementStationQueue('replacement-session', { signal: controller.signal })).toBe(data);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('get_replacement_station_queue_v4', {
      p_session_token: 'replacement-session', p_device_id: 'browser-device',
      p_pending_limit: 50, p_pending_offset: 0, p_search: null, p_search_mode: 'all',
    });
    expect(abortSignal).toHaveBeenCalledExactlyOnceWith(controller.signal);
  });

  it('envia página e busca de todas as solicitações para o servidor antes de paginar', async () => {
    rpc.mockResolvedValueOnce({ data: { success: true, awaiting_release: [], awaiting_release_page: { offset: 250 } }, error: null });
    await getReplacementStationQueue('replacement-session', { pendingLimit: 50, pendingOffset: 250, search: 'FUNDO', searchMode: 'name' });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('get_replacement_station_queue_v4', {
      p_session_token: 'replacement-session', p_device_id: 'browser-device',
      p_pending_limit: 50, p_pending_offset: 250, p_search: 'FUNDO', p_search_mode: 'name',
    });
  });

  it('"Mostrar todas" lê a fila em partes de 200 sem repetir solicitação deslocada', async () => {
    const rows = Array.from({ length: 450 }, (_, index) => ({ replacement_order_id: `r${index}` }));
    rpc.mockImplementation(async (_name, args) => {
      // A queue that changes between calls repeats one request in the next window.
      const start = args.p_pending_offset === 0 ? 0 : args.p_pending_offset - 1;
      const awaiting = rows.slice(start, start + args.p_pending_limit);
      return { data: { success: true, available: [], awaiting_release: awaiting, summary: { awaiting_release: 450 },
        awaiting_release_page: { offset: args.p_pending_offset, limit: args.p_pending_limit, total: 450,
          has_more: args.p_pending_offset + awaiting.length < 450, search: '', search_mode: 'all' } }, error: null };
    });
    const result = await getReplacementStationQueue('replacement-session', { pendingLimit: 5000 });
    expect(rpc.mock.calls.map(([, args]) => [args.p_pending_offset, args.p_pending_limit])).toEqual([[0, 200], [200, 200], [400, 200]]);
    expect(result.awaiting_release.map(row => row.replacement_order_id)).toEqual(rows.map(row => row.replacement_order_id));
    expect(result.awaiting_release_page).toMatchObject({ offset: 0, limit: 5000, total: 450, has_more: false });
  });

  it('mantém compatibilidade com chamada de fila sem signal e mostra bloqueios do servidor', async () => {
    rpc.mockResolvedValueOnce({ data: { success: true, available: [] }, error: null });
    expect(await getReplacementStationQueue('replacement-session')).toMatchObject({ success: true });
    rpc.mockResolvedValueOnce({ data: { success: false, message: 'Sessão expirada.' }, error: null });
    await expect(getReplacementStationQueue('replacement-session')).rejects.toThrow('Sessão expirada.');
  });

  it('normaliza espaços colados na busca para corresponder ao estado da página', async () => {
    rpc.mockResolvedValue({ data: { success: true, awaiting_release: [] }, error: null });
    await getReplacementStationQueue('replacement-session', { search: '\t\u00a0 FUNDO\u00a0\n', searchMode: 'name' });
    expect(rpc).toHaveBeenLastCalledWith('get_replacement_station_queue_v4', expect.objectContaining({ p_search: 'FUNDO', p_search_mode: 'name' }));
    await getReplacementStationQueue('replacement-session', { search: '\t\u00a0\n' });
    expect(rpc).toHaveBeenLastCalledWith('get_replacement_station_queue_v4', expect.objectContaining({ p_search: null }));
  });

  it('usa somente a RPC v3 autorizada e preserva o contrato idempotente', async () => {
    rpc.mockResolvedValue({ data: { success: true, result_status: 'approved' }, error: null });

    await collectReplacementStageV2({
      sessionToken: 'token', barcode: 'REP-123', clientEventId: 'event-123',
    });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('collect_replacement_stage_v3', expect.objectContaining({
      p_session_token: 'token', p_barcode: 'REP-123', p_client_event_id: 'event-123',
      p_device_id: 'browser-device',
    }));
  });

  it('não executa fallback quando o servidor bloqueia a leitura', async () => {
    rpc.mockResolvedValue({ data: { success: false, reason_code: 'PREVIOUS_STAGE_PENDING', message: 'Etapa anterior pendente.' }, error: null });

    await expect(collectReplacementStageV2({
      sessionToken: 'token', barcode: 'REP-123', clientEventId: 'event-123',
    })).rejects.toMatchObject({ retryable: false });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('calcula o resumo administrativo sem inflar concluídas', () => {
    const now = new Date('2026-08-10T10:00:00.000');
    const summary = calculateReplacementAdminSummary([
      { status: 'released', created_at: '2026-08-10T09:00:00.000' },
      { status: 'in_production', created_at: '2026-08-08T09:00:00.000' },
      { status: 'completed', created_at: '2026-08-10T07:00:00.000', completed_at: '2026-08-10T09:30:00.000' },
    ], now);

    expect(summary).toMatchObject({ available: 1, inProduction: 1, delayed: 1, completedThisShift: 1 });
  });
});

