import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { buildShiftCenterGoalAnalysis } from './shiftCenterGoals';

const day = '2026-11-16';
const goal = (cell_name, metric_unit, target, extra = {}) => ({ id: cell_name, date: day, cell_name, shift: '1º Turno', metric_unit, target, ...extra });
const entry = (cell, metric_unit, produced, extra = {}) => ({ id: cell, date: day, cell, shift: '1º Turno', metric_unit, produced,
  approval_status: 'valid', ...(metric_unit === 'sheets' ? { sheet_count: produced } : metric_unit === 'meters' ? { edge_meters: produced } : {}), ...extra });
const options = extra => ({ period: { from: day, to: day }, validCells: ['Corte', 'Bordo', 'Furação'], status: 'ready', ...extra });

describe('metas da Central por unidade', () => {
  it('compara peças, chapas e metros separadamente, sem somar grandezas diferentes', () => {
    const result = buildShiftCenterGoalAnalysis([entry('Furação', 'pieces', 50), entry('Corte', 'sheets', 5), entry('Bordo', 'meters', 60)],
      { goals: [goal('Furação', 'pieces', 100), goal('Corte', 'sheets', 10), goal('Bordo', 'meters', 300)] }, options());
    expect(result.displayUnits.map(({ unit, target, produced, attainment }) => ({ unit, target, produced, attainment }))).toEqual([
      { unit: 'pieces', target: 100, produced: 50, attainment: 50 },
      { unit: 'sheets', target: 10, produced: 5, attainment: 50 },
      { unit: 'meters', target: 300, produced: 60, attainment: 20 },
    ]);
  });
  it('mostra volumes só quando há meta ou produção em volumes, com o realizado das capas fechadas', () => {
    const covers = options({ validCells: ['Corte', 'Capas Fechadas'] });
    const row = entry('Capas Fechadas', 'volumes', 0, { covers_quantity: 9, realized_quantity: 9 });
    const result = buildShiftCenterGoalAnalysis([row], { goals: [goal('Capas Fechadas', 'volumes', 10)] }, covers);
    expect(result.displayUnits.map(item => item.unit)).toEqual(['pieces', 'sheets', 'meters', 'volumes']);
    expect(result.displayUnits.at(-1)).toMatchObject({ target: 10, produced: 9, attainment: 90 });
    const idle = buildShiftCenterGoalAnalysis([], { goals: [goal('Capas Fechadas', 'volumes', 10)] }, covers);
    expect(idle.displayUnits.find(item => item.unit === 'volumes')).toMatchObject({ target: 10, produced: 0 });
  });
  it('respeita o modo por máquinas e soma somente as máquinas que produziram no turno', () => {
    const result = buildShiftCenterGoalAnalysis([entry('Bordo', 'meters', 15, { machine_id: 'active' })], {
      goals: [goal('Bordo', 'meters', 999)], machineGoals: [
        goal('Bordo', 'meters', 30, { machine_id: 'active' }), goal('Bordo', 'meters', 70, { machine_id: 'idle' }),
      ],
    }, options({ cells: [{ name: 'Bordo', goal_mode: 'machines' }] }));
    expect(result.displayUnits.find(row => row.unit === 'meters')).toMatchObject({ target: 30, produced: 15, attainment: 50 });
  });
  it('mostra a meta cadastrada no domingo sem inventar jornada ou atingimento', () => {
    const sunday = '2026-11-22';
    const result = buildShiftCenterGoalAnalysis([entry('Corte', 'sheets', 2, { date: sunday })],
      { goals: [goal('Corte', 'sheets', 10)] }, options({ period: { from: sunday, to: sunday } }));
    expect(result.displayUnits.find(row => row.unit === 'sheets')).toMatchObject({ target: null, registeredTarget: 10, outsideCalendar: true, produced: 2, attainment: null });
  });
  it('aplica a jornada extra explicitamente cadastrada no domingo', () => {
    const sunday = '2026-11-22';
    const result = buildShiftCenterGoalAnalysis([entry('Corte', 'sheets', 2, { date: sunday })],
      { goals: [goal('Corte', 'sheets', 10)], calendar: [{ date: sunday, cell: 'Corte', is_workday: true }] }, options({ period: { from: sunday, to: sunday } }));
    expect(result.displayUnits.find(row => row.unit === 'sheets')).toMatchObject({ target: 10, outsideCalendar: false, attainment: 20 });
  });
  it('mantém metas sem produção visíveis e não fabrica meta para uma unidade sem cadastro', () => {
    const result = buildShiftCenterGoalAnalysis([], { goals: [goal('Corte', 'sheets', 10)] }, options());
    expect(result.displayUnits.find(row => row.unit === 'sheets')).toMatchObject({ target: 10, produced: 0 });
    expect(result.displayUnits.find(row => row.unit === 'meters')).toMatchObject({ target: null, registeredTarget: null, produced: 0 });
  });
  it('recorta os indicadores pela célula sem perder as demais células do gráfico', () => {
    const result = buildShiftCenterGoalAnalysis([entry('Furação', 'pieces', 10), entry('Corte', 'pieces', 20)],
      { goals: [goal('Furação', 'pieces', 100), goal('Corte', 'pieces', 200)] }, options({ displayCell: 'Corte' }));
    expect(result.displayUnits[0]).toMatchObject({ target: 200, produced: 20 });
    expect(result.cells).toHaveLength(2);
  });
  it('suspende metas quando a consulta falha', () => {
    const result = buildShiftCenterGoalAnalysis([], { goals: [goal('Corte', 'sheets', 10)] }, options({ status: 'error' }));
    expect(result.displayUnits.every(row => row.target === null && row.registeredTarget === null)).toBe(true);
  });
});
