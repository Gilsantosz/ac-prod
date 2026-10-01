import { describe, expect, it, vi } from 'vitest';
import { analyzeGoalProgress, summaryFromGoalProgress, goalProgressRanking, fetchGoalProgressContext } from './goalProgress';
import { buildDashboardGoalAnalysis } from './dashboardGoalAnalysis';
import { createGoalSummaryReport } from './goalSummaryReport';
import { supabase } from './supabaseClient';
vi.mock('./supabaseClient', () => ({ supabase: { from: vi.fn() } }));
const period = { from: '2026-09-28', to: '2026-09-28' };
const goal = (target, extra = {}) => ({ id: 'g', date: period.from, cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target, capacity: 300, ...extra });
const entry = (produced, extra = {}) => ({ date: period.from, cell: 'Corte', shift: '1º Turno', produced, target: 9999, planned_target: 9999, metric_unit: 'sheets', pieces_quantity: produced, sheet_count: 0, source: 'collection_fabric_v3', ...extra });
const analyze = (entries, goals, options = {}) => analyzeGoalProgress(entries, { goals, calendar: options.calendar || [] }, { period, ...options });

describe('Metas do cadastro sincronizam Painel, Resumo e Gamificação', () => {
  it('recalcula meta/saldo/atingimento/pontos sem multiplicar a meta nem regravar a produção', () => {
    const entries = [entry(60), entry(40)]; const before = JSON.stringify(entries);
    for (const [target, pct, points] of [[100, 100, 130], [200, 50, 40]]) {
      const result = analyze(entries, [goal(target)]);
      const row = summaryFromGoalProgress(result).byCellShift[0];
      expect(row).toMatchObject({ realized: 100, target, efficiencyTarget: pct, differenceTarget: 100 - target, metric_unit: 'pieces' });
      expect(goalProgressRanking(result)[0]).toMatchObject({ realized: 100, target, attainment: pct, points });
      expect(buildDashboardGoalAnalysis(entries, [goal(target)], { period }).units[0].attainment).toBe(pct);
    }
    expect(JSON.stringify(entries)).toBe(before);
  });
  it('não soma o target antigo ou usa capacidade como meta após exclusão/zero', () => {
    for (const goals of [[], [goal(0)]]) {
      const result = analyze([entry(100)], goals);
      expect(summaryFromGoalProgress(result).byCellShift[0].efficiencyTarget).toBeNull();
      expect(goalProgressRanking(result)[0].points).toBe(0);
      expect(result.entries[0].produced).toBe(100);
    }
  });
  it('herda a data vigente, aplica revisões pelo updated_at e nunca usa uma meta futura', () => {
    const goals = [goal(20, { date: '2026-09-01', updated_at: '2026-09-01T10:00:00Z' }), goal(25, { date: '2026-09-01', updated_at: '2026-09-02T10:00:00Z' }), goal(1000, { date: '2026-09-29' })];
    const result = analyze([entry(50)], goals);
    expect(result.goalBuckets[0]).toMatchObject({ target: 25, goal_date: '2026-09-01', is_inherited: true });
    expect(summaryFromGoalProgress(result).byCellShift[0].efficiencyTarget).toBe(200);
  });
  it('não inventa medição física e preserva decimais por unidade', () => {
    const result = analyze([entry(100), entry(12, { cell: 'Bordo', metric_unit: 'meters', edge_meters: 12.75, pieces_quantity: 0 })], [goal(200), goal(25.5, { cell_name: 'Bordo', metric_unit: 'meters' })]);
    const summary = summaryFromGoalProgress(result);
    expect(summary.totalsByUnit).toEqual(expect.arrayContaining([expect.objectContaining({ metric_unit: 'pieces', realized: 100, target: 200 }), expect.objectContaining({ metric_unit: 'meters', realized: 12.75, target: 25.5, efficiencyTarget: 50 })]));
    expect(summary.total.target).toBeNull();
    const pending = analyze([entry(100)], [goal(200, { metric_unit: 'sheets' })]);
    expect(goalProgressRanking(pending).find(r => r.metric_unit === 'sheets')).toMatchObject({ attainment: null, measurementPending: 100, points: 0 });
  });
  it('filtra turnos, células e registros inválidos preservando todas as metas dos dias do período', () => {
    const result = analyze([entry(30), entry(999, { approval_status: 'cancelled' }), entry(55, { shift: '2º Turno' })], [goal(100)], { period: { from: '2026-09-28', to: '2026-09-29' }, shifts: ['1º Turno'], cellNames: ['Corte'] });
    expect(summaryFromGoalProgress(result).byCellShift[0]).toMatchObject({ target: 200, realized: 30, efficiencyTarget: 15 });
  });
  it('respeita calendário e não premia dias sem produção nem falha de consulta', () => {
    const closed = analyze([entry(100)], [goal(100)], { calendar: [{ date: period.from, is_workday: false }] });
    expect(goalProgressRanking(closed)[0].attainment).toBeNull();
    const unavailable = analyze([entry(100)], [goal(100)], { status: 'unavailable' });
    expect(goalProgressRanking(unavailable)[0].points).toBe(0);
    const days = ['2026-09-28', '2026-09-29', '2026-09-30'];
    const full = analyze(days.map(date => entry(100, { date })), [goal(100)], { period: { from: days[0], to: days[2] } });
    expect(goalProgressRanking(full)[0]).toMatchObject({ streak: 3, badges: ['Bronze'], points: 390 });
    const updated = analyze(days.map(date => entry(100, { date })), [goal(200)], { period: { from: days[0], to: days[2] } });
    expect(goalProgressRanking(updated)[0]).toMatchObject({ streak: 0, badges: [], points: 120 });
  });
  it('exporta os mesmos valores já recalculados, sem percentual falso para base ausente', () => {
    const summary = summaryFromGoalProgress(analyze([entry(100)], [goal(200)]));
    const report = createGoalSummaryReport({ date: period.from, summary });
    expect(report.tables[0].rows[0]).toMatchObject({ target: 200, realized: 100, attainment: 0.5 });
    const unknown = createGoalSummaryReport({ date: period.from, summary: summaryFromGoalProgress(analyze([entry(100)], [])) });
    expect(unknown.tables[0].rows[0].attainment).toBeNull();
  });
  it('pagina todo o histórico anterior e propaga erro de permissão da tabela de metas', async () => {
    const goals = Array.from({ length: 1005 }, (_, id) => goal(100, { id: String(id), date: '2025-01-01' }));
    let denied = false;
    supabase.from.mockImplementation(table => {
      const query = {};
      for (const method of ['select', 'lte', 'gte', 'order', 'abortSignal']) query[method] = () => query;
      query.range = (from, to) => { query.then = (resolve, reject) => Promise.resolve(denied ? { data: null, error: new Error('permission denied for production_daily_goals') } : { data: table === 'production_daily_goals' ? goals.slice(from, to + 1) : [], error: null }).then(resolve, reject); return query; };
      return query;
    });
    expect((await fetchGoalProgressContext(period.from, period.to)).goals).toHaveLength(1005);
    denied = true;
    await expect(fetchGoalProgressContext(period.from, period.to)).rejects.toThrow('permission denied');
  });
});

it('não concede bônus de qualidade usando metros como denominador de refugo em peças', () => {
  const result = analyze([entry(100, { metric_unit: 'meters', edge_meters: 100, pieces_quantity: 0, scrap: 1 })], [goal(100, { metric_unit: 'meters' })]);
  expect(goalProgressRanking(result)[0]).toMatchObject({ points: 100, qualityAvailable: false });
});
