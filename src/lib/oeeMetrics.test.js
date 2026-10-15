import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { computeOEE, worstFactor } from './oeeMetrics';
import { analyzeGoalProgress } from './goalProgress';
import { buildDashboardProductivity } from './dashboardProductivity';
const date = '2026-10-01';
const entries = [{ date, cell: 'Corte', shift: '1º Turno', produced: 80, scrap: 20, downtime: 60, metric_unit: 'pieces', target: 999 }];
const cell = { name: 'Corte', shift_hours: { shift1: 8 } };
const context = { goals: [{ id: 'goal-corte', date, cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 90, capacity: 200 }], calendar: [], period: { from: date, to: date } };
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
  it('aceita coleta automática em peças quando a capacidade vigente também está em peças', () => {
    const scans = entries.map(row => ({ ...row, source: 'collection_fabric_v3', client_event_id: 'scan-1', metric_unit: 'sheets', pieces_quantity: 80, sheet_count: null }));
    const result = computeOEE(scans, () => cell, context);
    expect(result.oee).toBe(40);
    expect(result.quality).toBe(80);
    expect(result.groups[0]).toMatchObject({ metric_unit: 'pieces', available: true, reasons: [] });
    const physicalPlan = { ...context, goals: context.goals.map(goal => ({ ...goal, metric_unit: 'sheets' })) };
    const missingMeasurement = computeOEE(scans, () => cell, physicalPlan);
    expect(missingMeasurement.oee).toBeNull();
    expect(missingMeasurement.reasons.join(' ')).toContain('chapas');
  });
  it('inclui horas cadastradas de células planejadas sem apontamentos e informa a lacuna real', () => {
    const result = computeOEE(entries, name => ({ ...cell, name }), {
      ...context, cellNames: ['Corte', 'Embalagem'], shifts: ['1º Turno'],
      goals: [...context.goals, { ...context.goals[0], cell_name: 'Embalagem' }],
    });
    expect(result.oee).toBeNull();
    expect(result.reasons.join(' ')).toContain('Sem apontamento');
    expect(result.reasons.join(' ')).not.toContain('Cadastre as horas');
  });
});
