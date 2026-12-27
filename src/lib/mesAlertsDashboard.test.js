import { createClient } from '@supabase/supabase-js';
import { describe, it, expect, vi } from 'vitest';
import { buildDailyTrend, fetchMesAlerts, fetchMesAlertPage, fetchActiveAlertCount, formatAlertMessage, retainedPieceCount, retentionLotSummary } from './mesAlertsDashboard';

describe('MES dashboard data', () => {
  it('soma todos os grupos de retenção por lote sem incluir especiais, coletas ou resolvidos', () => {
    expect(retentionLotSummary([
      { _count: 55, metadata: { type: 'stuck_pieces_group', general_lot_code: '15587', piece_count: 2000 } },
      { _count: 4, metadata: { type: 'stuck_pieces_group', general_lot_code: '15587', piece_count: 115 } },
      { _count: 82, metadata: { type: 'stuck_pieces_group', general_lot_code: '15855', piece_count: 2676 } },
      { _count: 76, metadata: { type: 'special_piece', general_lot_code: '15855', piece_count: 76 } },
      { _count: 344, metadata: { type: 'collection_error', piece_count: 344 } },
      { resolved: true, metadata: { type: 'stuck_pieces_group', general_lot_code: '15855', piece_count: 3000 } },
      { metadata: { type: 'stuck_pieces_group', piece_count: 24 } },
    ])).toEqual([
      { code: '15855', groups: 82, pieces: 2676 },
      { code: '15587', groups: 59, pieces: 2115 },
      { code: '', groups: 1, pieces: 24 },
    ]);
  });
  it('recebe agregados completos sem transferir histórico nem impor corte de 20 mil', async () => {
    const groups = [{ _count: 33000, metadata: { type: 'stuck_pieces_group', piece_count: 66000 } }];
    const client = { rpc: vi.fn(async () => ({ data: { complete: true, groups }, error: null })) };
    expect(await fetchMesAlerts(client, undefined, { cell: 'Corte' })).toEqual(groups);
    expect(client.rpc).toHaveBeenCalledWith('get_mes_dashboard_summary_v1', { p_filters: { cell: 'Corte' } });
  });
  it('não converte erro ou agregação incompleta em zero', async () => {
    await expect(fetchMesAlerts({ rpc: async () => ({ error: new Error('Falha de rede') }) })).rejects.toThrow('Falha de rede');
    await expect(fetchMesAlerts({ rpc: async () => ({ data: { groups: [] } }) })).rejects.toThrow('incompleto');
  });

  it('uses explicit attribution from complete groups and filters the full row query before counting, never a capped page', async () => {
    const assigned = { _count: 1200, metadata: { responsible_name: 'Responsável A' } };
    const client = { rpc: vi.fn(async () => ({ data: { complete: true, groups: [assigned,
      { _count: 2500, metadata: { responsible_name: 'Responsável B' } },
      { _count: 9000, metadata: { last_operator: 'Responsável A' } },
    ] } })) };
    expect(await fetchMesAlerts(client, undefined, { cell: 'Corte', responsible: 'Responsável A' })).toEqual([assigned]);
    expect(client.rpc).toHaveBeenCalledWith('get_mes_dashboard_summary_v1', { p_filters: { cell: 'Corte' } });
    const query = { select: () => query, eq: vi.fn(() => query), order: () => query, range: () => query,
      then: resolve => resolve({ data: [{ id: 'assigned-alert' }], count: 1200 }) };
    expect((await fetchMesAlertPage({ rpc: () => query }, { responsible: 'Responsável A' })).count).toBe(1200);
    expect(query.eq).toHaveBeenCalledWith('metadata->>responsible_name', 'Responsável A');
  });

  it('pagina ocorrências completas preservando a identidade, mensagem e peças da retenção', async () => {
    const alert = { id: 'alert-1', signature: 'stuck_pieces_group:batch:lot:cut', message: 'Peças retidas', metadata: { piece_ids: ['piece-1'], order_number: '143547', customer_name: 'Cliente teste' } };
    const query = { select: vi.fn(() => query), order: vi.fn(() => query), range: vi.fn(() => query), abortSignal: vi.fn(() => query), then: resolve => resolve({ data: [alert], count: 81 }) };
    const client = { rpc: vi.fn(() => query) };
    const signal = new AbortController().signal;
    expect(await fetchMesAlertPage(client, { resolved: false, cell: 'Corte' }, 1, signal)).toEqual({ alerts: [alert], count: 81 });
    expect(client.rpc).toHaveBeenCalledWith('get_mes_dashboard_alerts_v1', { p_filters: { resolved: false, cell: 'Corte' } }, { count: 'exact' });
    expect(query.range).toHaveBeenCalledWith(40, 79);
    expect(query.abortSignal).toHaveBeenCalledWith(signal);
  });

  it('rejeita grupos sem identidade em vez de abrir detalhes N/A ou ações sem ID', async () => {
    const query = { select: () => query, order: () => query, range: () => query, then: resolve => resolve({ data: [{ _count: 80, metadata: { type: 'stuck_pieces_group' } }], count: 1 }) };
    await expect(fetchMesAlertPage({ rpc: () => query })).rejects.toThrow('ocorrências completas');
  });

  it('counts every authorized active alert with the dedicated count, without downloading the list', async () => {
    const counted = { abortSignal: vi.fn(() => counted), then: done => done({ data: 1205, error: null }) };
    const client = { rpc: vi.fn(() => counted) };
    expect(await fetchActiveAlertCount(client)).toBe(1205);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith('get_active_mes_alert_count_v1');
    counted.then = done => done({ data: null, error: null });
    await expect(fetchActiveAlertCount(client)).rejects.toThrow('confirmar');
    counted.then = done => done({ data: null, error: { code: '57014', message: 'timeout' } });
    await expect(fetchActiveAlertCount(client)).rejects.toMatchObject({ code: '57014' });
  });

  it('falls back to the exact list count while the database does not have the dedicated count', async () => {
    const missing = { then: done => done({ data: null, error: { code: 'PGRST202', message: 'not found' } }) };
    const q = { select: vi.fn(() => q), then: done => done({ count: 1205 }) };
    const client = { rpc: vi.fn(name => name === 'get_active_mes_alert_count_v1' ? missing : q) };
    expect(await fetchActiveAlertCount(client)).toBe(1205);
    expect(q.select).toHaveBeenCalledWith('id');
    expect(client.rpc).toHaveBeenLastCalledWith('get_mes_dashboard_alerts_v1', { p_filters: JSON.stringify({ resolved: false }) }, { count: 'exact', head: true });
    q.then = done => done({ count: null });
    await expect(fetchActiveAlertCount(client)).rejects.toThrow('confirmar');
  });

  it('requests exact counts with the real Supabase SDK for RPC pagination, the dedicated count and the HEAD fallback', async () => {
    const requests = [];
    let countMissing = false;
    const client = createClient('https://synthetic.example.test', 'synthetic-public-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (url, options) => {
        requests.push({url:String(url), method:options.method, prefer:new Headers(options.headers).get('prefer')});
        if (String(url).includes('get_active_mes_alert_count_v1')) {
          return countMissing
            ? new Response(JSON.stringify({ code: 'PGRST202', message: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } })
            : new Response('1205', { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(options.method === 'HEAD' ? null : JSON.stringify([{id:'synthetic-alert'}]), {
          status:200,headers:{'content-type':'application/json','content-range':'40-40/1205'},
        });
      } },
    });
    expect((await fetchMesAlertPage(client, {resolved:false}, 1)).count).toBe(1205);
    expect(await fetchActiveAlertCount(client)).toBe(1205);
    expect(requests[0].prefer).toContain('count=exact');
    expect(requests[0].url).toContain('offset=40');
    expect(requests[1].url).toContain('/rpc/get_active_mes_alert_count_v1');
    expect(requests).toHaveLength(2);
    countMissing = true;
    expect(await fetchActiveAlertCount(client)).toBe(1205);
    expect(requests[3].method).toBe('HEAD');
    expect(requests[3].prefer).toContain('count=exact');
  });

  it('filters the SETOF RPC date window on the server before paging and counting, including null triggered_at fallback', async () => {
    let requested;
    const client = createClient('https://synthetic.example.test', 'synthetic-public-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (url, options) => {
        requested = { url: new URL(url), prefer: new Headers(options.headers).get('prefer') };
        return new Response(JSON.stringify([{ id: 'authorized-alert' }]), { status: 200,
          headers: { 'content-type': 'application/json', 'content-range': '40-40/81' } });
      } },
    });
    const period = { from: '2026-10-27T00:00:00-03:00', until: '2026-11-03T00:00:00-03:00' };
    expect((await fetchMesAlertPage(client, { cell: 'Corte', resolved: false }, 1, undefined, period)).count).toBe(81);
    expect(requested.url.searchParams.get('or')).toBe('(and(triggered_at.gte.2026-10-27T00:00:00-03:00,triggered_at.lt.2026-11-03T00:00:00-03:00),and(triggered_at.is.null,created_at.gte.2026-10-27T00:00:00-03:00,created_at.lt.2026-11-03T00:00:00-03:00))');
    expect(requested.url.searchParams.get('offset')).toBe('40');
    expect(requested.url.searchParams.get('limit')).toBe('40');
    expect(requested.prefer).toContain('count=exact');
  });

  it('counts only retention quantities and ignores invalid values', () => {
    expect(retainedPieceCount([
      { metadata: { type: 'stuck_pieces_group', piece_count: '5' } },
      { signature: 'stuck_pieces_group:1', metadata: { piece_count: 2 } },
      { signature: 'high_duplicates:1', metadata: { piece_count: 900 } },
      { metadata: { type: 'stuck_pieces_group', piece_count: 'invalid' } },
    ])).toBe(7);
  });

  it('uses Brasília dates and fills zero days in the 14-day trend', () => {
    const rows = buildDailyTrend([{ id: 'night', triggered_at: '2026-09-27T01:00:00Z' }], new Date('2026-09-27T12:00:00Z'));
    expect(rows).toHaveLength(14);
    expect(rows.find((row) => row.key === '2026-09-26').alerts[0].id).toBe('night');
    expect(rows.at(-1).count).toBe(0);
  });

  it('normalizes historical user-facing text without renaming general lots', () => {
    expect(formatAlertMessage('Lote Geral 10 • Lote do Cliente 20 • LOTES DE CLIENTES 30')).toBe('Lote 10 • Pedido 20 • Pedidos 30');
  });
});
