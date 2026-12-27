import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { dailySeries, monthDays, oeeLookup, trendDirection } from './trendMetrics';
import { oeeModel } from './oeeMetrics';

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
  it('usa o mesmo OEE da página OEE, com a capacidade da máquina e a parada registrada', () => {
    const entries = [{ id: 'e1', date: '2026-10-01', cell: 'Corte', shift: '1º Turno', produced: 80, metric_unit: 'pieces', machine_id: 'm1' }];
    const cells = [{ name: 'Corte', shift_hours: { shift1: 8 } }], period = { from: '2026-10-01', to: '2026-10-31' };
    const facts = { stops: [{ id: 's1', date: '2026-10-01', shift: '1º Turno', cell: 'Corte', duration_minutes: 120, status: 'resolved' }], rejects: [], machines: [{ id: 'm1', cell_name: 'Corte', active: true }],
      machineGoals: [{ id: 'g1', date: '2026-10-01', shift: '1º Turno', machine_id: 'm1', cell_name: 'Corte', metric_unit: 'pieces', target: 100, capacity: 180, nominal_capacity: 200, target_basis: 'shift', machine: { name: 'Serra', active: true } }], unavailable: [] };
    const context = { goals: [], calendar: [], shifts: ['1º Turno'] };
    const model = oeeModel(entries, cells, { ...context, facts, period, cellNames: ['Corte'] });
    const [day, empty] = dailySeries(entries, '2026-10', () => cells[0], { ...context, oeeOn: oeeLookup(model) });
    // 80 de 200 no turno inteiro: 40%, com 2 das 8 horas paradas.
    expect(day.oee).toBeCloseTo(40, 5);
    expect(model.overall.oee).toBeCloseTo(day.oee, 5);
    expect(model.overall.availability).toBeCloseTo(75, 5);
    expect(empty.oee).toBeNull();
    expect(dailySeries(entries, '2026-10', () => cells[0], { ...context, oeeOn: oeeLookup(null) })[0].oee).toBeNull();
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
