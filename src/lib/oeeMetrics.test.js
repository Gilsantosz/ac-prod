import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { computeOEE, worstFactor } from './oeeMetrics';
import { analyzeGoalProgress } from './goalProgress';
import { buildDashboardProductivity } from './dashboardProductivity';
const date = '2026-10-01';
const entries = [{ date, cell: 'Corte', shift: '1º Turno', produced: 80, scrap: 20, downtime: 60, metric_unit: 'pieces', target: 999 }];
const cell = { name: 'Corte', shift_hours: { shift1: 8 } };
const context = { goals: [{ date, cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 90, capacity: 200 }], calendar: [], period: { from: date, to: date } };
describe('OEE compartilha a base do Painel', () => {
  it('usa capacidade e tempo ideal, sem converter meta em performance', () => {
    const analysis = analyzeGoalProgress(entries, context, { period: context.period });
    const expected = buildDashboardProductivity(analysis, { cells: [cell] }).overall;
    expect(computeOEE(entries, () => cell, context)).toMatchObject(expected);
    expect(expected.oee).toBe(40);
    expect(expected.quality).toBe(80);
  });
  it('suspende a avaliação sem histórico confirmado, capacidade ou unidade comparável', () => {
    expect(computeOEE(entries, () => cell).oee).toBeNull();
    expect(computeOEE(entries, () => ({ name: 'Corte' }), context).oee).toBeNull();
    expect(worstFactor({ availability: null, quality: null, performance: null }).value).toBeNull();
  });
});
