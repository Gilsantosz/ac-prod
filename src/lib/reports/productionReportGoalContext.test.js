import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ goals: vi.fn(), rows: [], columns: [], failure: null }));
vi.mock('@/lib/machineGoalContext', async (original) => ({ ...(await original()), fetchMachineAwareGoals: mocks.goals }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from(table) {
    if (table !== 'production_entries') throw new Error(`Unexpected table ${table}`);
    const filters = [];
    let start = 0, end = 999;
    const query = {
      select(columns) { mocks.columns.push(columns); return query; },
      gte(field, value) { filters.push(r => r[field] >= value); return query; },
      lte(field, value) { filters.push(r => !r[field] || r[field] <= value); return query; },
      eq(field, value) { filters.push(r => r[field] === value); return query; },
      order() { return query; },
      range(from, to) { start = from; end = to; return query; },
      then(resolve, reject) { return Promise.resolve({ data: mocks.rows.filter(r => filters.every(f => f(r))).slice(start, end + 1), error: mocks.failure }).then(resolve, reject); },
    };
    return query;
  },
} }));
import { fetchProductionReportSnapshot } from './productionReportData';
import { createProductionAnalysisReport } from './productionAnalysisReport';
import { buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';

const day = '2026-09-29';
const period = { from: day, to: day };
const entry = patch => ({ id: 'entry', date: day, shift: '1º Turno', cell: 'Corte', hour: '10:00',
  metric_unit: 'sheets', produced: 100, pieces_quantity: 100, sheet_count: 0,
  source: 'collection_fabric_v3', entry_mode: 'automatic', approval_status: 'valid', target: 0,
  created_at: '2026-09-29T13:00:00Z', ...patch });
const goals = [
  { id: 'old', date: '2026-07-25', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'sheets', target: 50, capacity: 50 },
  { id: 'new', date: '2026-07-27', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 150, capacity: 150 },
];
beforeEach(() => {
  mocks.goals.mockReset().mockResolvedValue({ goals, calendar: [] });
  mocks.rows = [entry()]; mocks.columns = []; mocks.failure = null;
});

describe('analytical report uses the registered effective unit and goal', () => {
  it('carries physical/protocol evidence and the same analysis as Panel and Daily Summary', async () => {
    const snapshot = await fetchProductionReportSnapshot({ period, includeGoalContext: true, includeComparison: false });
    expect(mocks.columns[0]).toContain('pieces_quantity');
    expect(mocks.columns[0]).toContain('source');
    expect(snapshot.entries[0]).toMatchObject({ metric_unit: 'pieces', produced: 100 });
    const report = createProductionAnalysisReport(snapshot);
    expect(report.metadata.analysis.units).toEqual(buildDashboardGoalAnalysis(mocks.rows, goals, { period }).units);
    expect(report.metadata.analysis.units[0]).toMatchObject({ key: 'pieces', target: 150, produced: 100 });
    expect(report.tables.find(t => t.id === 'production-data').rows[0].target).toBe(0);
    expect(report.tables.find(t => t.id === 'goal-reconciliation').rows[0].target).toBe(150);
  });

  it('célula sem meta própria usa a soma das metas das máquinas, como no Painel', async () => {
    const machine = (id, target) => ({ id: `g-${id}`, machine_id: id, date: '2026-09-01', shift: '1º Turno', cell_name: 'Corte', metric_unit: 'pieces', target, capacity: target * 2, updated_at: '2026-09-01T00:00:00Z' });
    mocks.goals.mockResolvedValue({ goals: [], calendar: [], cells: [{ name: 'Corte', goal_mode: 'cell' }], machineGoals: [machine('m1', 90), machine('m2', 110)] });
    const report = createProductionAnalysisReport(await fetchProductionReportSnapshot({ period, includeGoalContext: true, includeComparison: false }));
    expect(report.metadata.analysis.units[0]).toMatchObject({ key: 'pieces', target: 200, produced: 100 });
    // No modo por máquinas só conta a que produziu, mesmo com meta própria na célula.
    mocks.rows = [entry({ machine_id: 'm1', machine_name: 'Serra 1' })];
    mocks.goals.mockResolvedValue({ goals: [goals[1]], calendar: [], cells: [{ name: 'Corte', goal_mode: 'machines' }], machineGoals: [machine('m1', 90), machine('m2', 110)] });
    const byMachines = createProductionAnalysisReport(await fetchProductionReportSnapshot({ period, includeGoalContext: true, includeComparison: false }));
    expect(byMachines.metadata.analysis.units[0]).toMatchObject({ target: 90, produced: 100 });
  });

  it('preserves previous-period comparison without applying new goals backwards', async () => {
    const changedGoals = [ { ...goals[1], date: '2026-09-01', target: 200 }, { ...goals[1], id: 'today', date: day, target: 150 } ];
    mocks.goals.mockResolvedValue({ goals: changedGoals, calendar: [] });
    mocks.rows.push(entry({ id: 'before', date: '2026-09-28', pieces_quantity: 80, produced: 80 }));
    const snapshot = await fetchProductionReportSnapshot({ period, includeGoalContext: true });
    expect(mocks.goals).toHaveBeenCalledWith('2026-09-28', day);
    const report = createProductionAnalysisReport(snapshot);
    expect(report.metadata.analysis.previousUnits[0]).toMatchObject({ produced: 80, target: 200 });
    expect(report.summary.find(s => s.key === 'target-pieces')).toMatchObject({ value: 150, previous: 200 });
  });

  it('mantém a origem manual no período, comparação, metadados e arquivo exportado', async () => {
    mocks.rows = [entry(), entry({ id: 'manual-current', source: 'manual_daily_report', entry_mode: 'manual', is_manual: true, metric_unit: 'pieces', produced: 2279, pieces_quantity: 2279, hour: '23:59' }),
      entry({ id: 'manual-before', date: '2026-09-28', source: 'manual_daily_report', entry_mode: 'manual', is_manual: true, metric_unit: 'pieces', produced: 1089, pieces_quantity: 1089 })];
    const snapshot = await fetchProductionReportSnapshot({ period, filters: { origin: 'manual_reports' }, includeGoalContext: true });
    expect(snapshot.entries.map(row => row.id)).toEqual(['manual-current']);
    expect(snapshot.comparisonEntries.map(row => row.id)).toEqual(['manual-before']);
    const report = createProductionAnalysisReport(snapshot);
    expect(report.filters.Origem).toBe('Relatórios manuais');
    const detail = report.tables.find(t => t.id === 'production-data');
    expect(detail.columns.some(column => column.key === 'source_label')).toBe(true);
    expect(detail.rows[0]).toMatchObject({ produced: 2279, source_label: 'Relatórios manuais', hour: 'Não informada no relatório', scrap: null, downtime: null });
  });

  it('outras baixas manuais excluem relatórios e coleta em ambos os períodos', async () => {
    mocks.rows.push(entry({ id: 'other', source: 'manual_untraceable_stage', entry_mode: 'manual_volume' }),
      entry({ id: 'daily', source: 'manual_daily_report', entry_mode: 'manual' }));
    const snapshot = await fetchProductionReportSnapshot({ period, filters: { origin: 'manual' }, includeGoalContext: true });
    expect(snapshot.entries.map(row => row.id)).toEqual(['other']);
    expect(snapshot.filters.origin).toBe('manual');
  });

  it('does not silently render zero or old goals when planning permission or connection fails', async () => {
    mocks.goals.mockRejectedValue(new Error('planning unavailable'));
    await expect(fetchProductionReportSnapshot({ period, includeGoalContext: true })).rejects.toThrow('planning unavailable');
  });

  it('keeps the legacy source contract when effective-goal analysis was not requested', async () => {
    const result = await fetchProductionReportSnapshot({ period, includeComparison: false });
    expect(mocks.goals).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('goalContext');
    expect(result.entries[0].metric_unit).toBe('sheets');
  });

  it('preserves real sheet measurements and excludes reversed entries rather than converting them', async () => {
    mocks.rows = [entry({ source: 'manual', entry_mode: 'manual', pieces_quantity: 0, sheet_count: 7, produced: 7 }), entry({ id: 'reversed', approval_status: 'reversed' })];
    const result = await fetchProductionReportSnapshot({ period, includeGoalContext: true, includeComparison: false });
    expect(result.fetchedRowCount).toBe(2);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ metric_unit: 'sheets', produced: 7 });
  });

  it('rejects oversized goal-analysis periods before a render can throw', async () => {
    await expect(fetchProductionReportSnapshot({ period: { from: '2025-01-01', to: day }, includeGoalContext: true })).rejects.toThrow('até um ano');
    expect(mocks.columns).toEqual([]);
  });
});
