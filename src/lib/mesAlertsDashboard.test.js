import { describe, it, expect, vi } from 'vitest';
import { buildDailyTrend, fetchMesAlerts, formatAlertMessage, retainedPieceCount } from './mesAlertsDashboard';

describe('MES dashboard data', () => {
  it('paginates past 500 rows, including servers with smaller response limits', async () => {
    const rows = Array.from({ length: 1101 }, (_, i) => ({ id: String(i).padStart(5, '0'), triggered_at: '2026-09-27T12:00:00Z' }));
    let cursor;
    const query = { select: () => query, order: () => query, limit: () => query, gt: (_, value) => { cursor = value; return query; }, then: (resolve) => resolve({ data: rows.filter((row) => !cursor || row.id > cursor).slice(0, 200), error: null }) };
    const client = { from: vi.fn(() => query) };
    expect(await fetchMesAlerts(client)).toHaveLength(1101);
    expect(client.from).toHaveBeenCalledTimes(7);
  });

  it('fails the complete query when a later page fails', async () => {
    let calls = 0;
    const query = { select: () => query, order: () => query, limit: () => query, gt: () => query, then: (resolve) => resolve(++calls === 1 ? { data: [{ id: '1' }] } : { error: new Error('Falha de rede') }) };
    await expect(fetchMesAlerts({ from: () => query })).rejects.toThrow('Falha de rede');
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
