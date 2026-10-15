import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { dailySeries, monthDays, trendDirection } from './trendMetrics';

describe('tendência com base verificável', () => {
  it('preserva produção diária e distingue falta de capacidade de produção zero', () => {
    const entries = [{ date: '2026-10-01', cell: 'Corte', shift: '1º Turno', produced: 80, scrap: 20, downtime: 60, metric_unit: 'pieces' }];
    const goal = { date: '2026-10-01', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 100, capacity: 200 };
    const getCell = () => ({ name: 'Corte', shift_hours: { shift1: 8 } });
    const valid = dailySeries(entries, '2026-10', getCell, { goals: [goal], calendar: [], shifts: ['1º Turno'] });
    expect(valid[0]).toMatchObject({ produced: 80, oee: 40, productivity: 80, oeeReasons: [] });
    expect(valid[1]).toMatchObject({ produced: 0, oee: null, productivity: null });
    const missing = dailySeries(entries, '2026-10', getCell, { goals: [{ ...goal, capacity: null }], calendar: [] });
    expect(missing[0].produced).toBe(80);
    expect(missing[0].oee).toBeNull();
    expect(missing[0].oeeReasons.join(' ')).toContain('capacidade nominal');
  });
  it('não chama dados ausentes ou insuficientes de estáveis', () => {
    expect(trendDirection([{ oee: null }, { oee: NaN }, { oee: Infinity }], 'oee').dir).toBe('unavailable');
    expect(trendDirection([{ oee: 40 }, { oee: 40 }, { oee: 40 }], 'oee').dir).toBe('unavailable');
    expect(trendDirection([40, 40, 40, 40].map(oee => ({ oee })), 'oee').dir).toBe('flat');
    expect(trendDirection([40, 40, 60, 60].map(oee => ({ oee })), 'oee')).toMatchObject({ dir: 'up', delta: 20 });
  });
  it('valida mês e calendário bissexto antes de montar os gráficos', () => {
    expect(monthDays('2024-02')).toHaveLength(29);
    expect(monthDays('2026-02')).toHaveLength(28);
    expect(monthDays('')).toEqual([]);
    expect(monthDays('2026-13')).toEqual([]);
  });
});
