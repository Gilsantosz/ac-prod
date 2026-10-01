import { describe, it, expect, vi } from 'vitest';
import { buildDailyTrend, fetchMesAlerts, formatAlertMessage, retainedPieceCount } from './mesAlertsDashboard';

describe('MES dashboard data', () => {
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
    expect(formatAlertMessage('Lote Geral 10 • Lote do Cliente 20 • LOTES DE CLIENTES 30')).toBe('Lote Geral 10 • Pedido 20 • Pedidos 30');
  });
});
