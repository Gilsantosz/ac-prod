import { describe, expect, it } from 'vitest';
import { NO_LOT, orderReplacementQueue, replacementLotCode, summarizeReplacementLots } from './replacementQueueLots';

const item = (id, lot, extra = {}) => ({ replacement_order_id: id, general_lot_code: lot, ...extra });

describe('lotes da fila de reposição', () => {
  it('resume os lotes na ordem da solicitação mais antiga, com pedidos e data', () => {
    const items = [
      item('a', '16081', { order_number: '1', created_at: '2026-11-27T10:00:00Z' }),
      item('b', '15990', { order_number: '2' }),
      item('c', '16081', { order_number: '3', created_at: '2026-11-20T10:00:00Z' }),
      item('d', '', { order_number: '4' }),
    ];
    expect(summarizeReplacementLots(items)).toEqual([
      { code: '16081', count: 2, orders: 2, oldestAt: Date.parse('2026-11-20T10:00:00Z') },
      { code: '15990', count: 1, orders: 1, oldestAt: null },
      { code: NO_LOT, count: 1, orders: 1, oldestAt: null },
    ]);
    expect(replacementLotCode(item('x', null, { client_lot_code: 'CLI-9' }))).toBe('CLI-9');
  });

  it('agrupa por lote mantendo a prioridade de entrada dentro de cada lote', () => {
    const items = [item('a', '2'), item('b', '1'), item('c', '2'), item('d', '3'), item('e', '1')];
    expect(orderReplacementQueue(items, 'lot').map(row => row.replacement_order_id)).toEqual(['a', 'c', 'b', 'e', 'd']);
    expect(orderReplacementQueue(items, 'oldest')).toBe(items);
  });
});
