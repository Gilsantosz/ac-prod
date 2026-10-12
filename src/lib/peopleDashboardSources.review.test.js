import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { buildPeopleDashboardInsights } from './peopleDashboardInsights';

const sector = 'review-synthetic';
const days = ['2026-10-01', '2026-10-02', '2026-10-03'];
const source = (rows = [], extra = {}) => ({ state: 'ready', sector_id: sector,
  from: days[0], to: days[2], complete: true, rows, ...extra });
const data = () => ({ sector_id: sector, from: days[0], to: days[2], complete: true,
  workspace_scope: { id: sector }, config: { pilot_enabled: true, balances_homologated: true },
  permissions: { view_capacity: true, manage_hr_records: true },
  employees: [{ id: 'p1', name: 'Review one' }, { id: 'p2', name: 'Review two' }],
  employments: [], allocations: [], schedules: [], skills: [], employee_skills: [],
  capacity_models: [], vacation_periods: [], calendars: [], absences: [],
  vacations: [1, 2].map(id => ({ id: `v${id}`, employee_id: `p${id}`,
    start_date: days[0], end_date: days[2], status: 'approved' })),
  capacity: { rows: days.map(date => ({ date, cell: 'Corte', cell_id: 'cut', shift: '1º Turno',
    unit: 'pieces', machine_id: null, estimated_capacity: 50, goal: 100,
    coverage_complete: true, model_revision: 1 })) },
});
const observations = () => days.map(date => ({ date, cell: 'Corte', cell_id: 'cut',
  shift: '1º Turno', metric_unit: 'pieces', machine_id: null, produced: 60,
  count: 1, observed: true, hasProduction: true, measurementPending: 0 }));
const build = ({ dataset = data(), comparison = source(observations()), filters = {} } = {}) =>
  buildPeopleDashboardInsights({ data: dataset, today: '2026-10-05',
    filters: { from: days[0], to: days[2], ...filters },
    sources: { comparison, pcp: source([], { stations: [] }) } });
const card = (result, id) => result.cards.find(row => row.id === id);

describe('revisão independente de fontes versus conclusões do dashboard', () => {
  it.each([{ complete: false }, { complete: false, state: 'unavailable' }])(
    'fonte parcial/indisponível %j suspende comparabilidade nas linhas também', patch => {
      const result = card(build({ comparison: source(observations(), patch) }), 'forecast_actual');
      expect(result.value).toBeNull();
      expect(result.rows.every(row => !row.comparable && row.difference === null && row.attainment_pct === null)).toBe(true);
    });
  it('datas civis inválidas da fonte não passam por uma comparação lexicográfica', () => {
    const result = card(build({ comparison: source(observations(), { from: '0000-00-00', to: '9999-99-99' }) }), 'forecast_actual');
    expect(result).toMatchObject({ value: null, state: 'unavailable' });
    expect(result.rows.every(row => !row.comparable)).toBe(true);
  });
  it('janela de RH mais estreita não comprova números do mês inteiro', () => {
    const result = build({ dataset: { ...data(), from: days[1], to: days[1] } });
    expect(result.cards.every(row => row.value === null && row.state === 'unavailable')).toBe(true);
  });
  it('filtro explícito de colaborador restringe cadastro e indisponibilidade, sem usar nome como vínculo', () => {
    const result = build({ filters: { employee: 'p1' } });
    expect(card(result, 'outside').value).toBe(1);
    expect(result.registry.cards.find(row => row.id === 'registered_people').value).toBe(1);
  });
  it('meta canônica sem previsão não vira zero riscos', () => {
    const dataset = { ...data(), capacity: { rows: [], incomplete: true } };
    const result = card(build({ dataset, comparison: source([{ ...observations()[0], target: 100 }]) }), 'exposed_plan');
    expect(result).toMatchObject({ value: null, state: 'unavailable' });
    expect(result.rows).toContainEqual(expect.objectContaining({ kind: 'goal', quantity: 100,
      estimated_capacity: null, risk: null }));
  });
});
