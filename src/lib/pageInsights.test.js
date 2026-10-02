import { expect, it } from 'vitest';
import { qualityPageInsights, occurrencePageInsights } from './pageInsights';
import { buildOperationalAnalysis } from './operationalAnalysis';
import { buildDashboardGoalAnalysis } from './dashboardGoalAnalysis';
import { createProductionAnalysisReport } from './reports/productionAnalysisReport';
it('quality uses defect quantities, open critical cases and reading bases separately', () => {
  const result = qualityPageInsights({ totalNCs: 5, openNCs: 2, criticalNCs: 1, paretoData: [{ defect: 'Defeito sintético', count: 12, percentage: 60 }], approvedReadings: 9, rejectedReadings: 1, rejectionRate: 10 });
  expect(result.map(i => i.id)).toEqual(['defect', 'open', 'readings']);
  expect(result[0].evidence).toContain('12 unidade'); expect(result[2].evidence).toContain('10%');
  expect(qualityPageInsights({ fpy: 100 })[0].id).toBe('empty');
});
it('occurrences distinguish duration and frequency without inventing downtime', () => {
  const rows = [{ reason: 'Longa', downtime: 90 }, { reason: 'Recorrente', downtime: 10 }, { reason: 'Recorrente', downtime: -20 }];
  const original = structuredClone(rows); const result = occurrencePageInsights(rows);
  expect(result[0].evidence).toContain('100 minuto'); expect(result[1].title).toContain('Longa'); expect(result[2].title).toContain('Recorrente'); expect(rows).toEqual(original);
  expect(occurrencePageInsights([{ reason: 'Sem tempo' }])[1].id).toBe('missing-time');
  expect(occurrencePageInsights([])[0].id).toBe('empty');
});
it('suppressing automatic ideas preserves the report and goal indicators', () => {
  const rows = [{ date: '2026-10-01', cell: 'Corte', shift: '1º Turno', metric_unit: 'pieces', produced: 10, target: 20, downtime: 5 }];
  const opts = { period: { from: '2026-10-01', to: '2026-10-01' }, validCells: ['Corte'] };
  const ordinary = buildOperationalAnalysis(rows); const quiet = buildOperationalAnalysis(rows, [], { includeInsights: false });
  expect(quiet.insights).toEqual([]); expect(quiet.units).toEqual(ordinary.units);
  const goals = [{ id: 'g', date: '2026-10-01', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 20 }];
  const normalGoals = buildDashboardGoalAnalysis(rows, goals, opts); const quietGoals = buildDashboardGoalAnalysis(rows, goals, { ...opts, includeInsights: false });
  expect(quietGoals.insights).toEqual([]); expect(quietGoals.goalBuckets).toEqual(normalGoals.goalBuckets);
  const snapshot = { entries: rows, period: opts.period, goalContext: { goals, validCells: ['Corte'] } };
  const report = createProductionAnalysisReport(snapshot, { includeInsights: false });
  expect(report.metadata.analysis.insights).toEqual([]); expect(createProductionAnalysisReport(snapshot).metadata.analysis.insights.length).toBeGreaterThan(0);
});
