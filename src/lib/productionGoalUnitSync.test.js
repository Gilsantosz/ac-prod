import { describe, expect, it, vi } from 'vitest';
import { buildDashboardGoalAnalysis as analyze } from './dashboardGoalAnalysis';
import { analyzeGoalProgress, summaryFromGoalProgress, goalProgressRanking } from './goalProgress';
import { mergeEffectiveProductionGoals } from './cellsGoalsService';
import { createProductionAnalysisReport } from './reports/productionAnalysisReport';
import { buildGoalTimelines, effectiveGoalAt, fetchProductionGoalHistory } from './productionGoalTimeline';

const day = '2026-09-29';
const period = { from: day, to: day };
const goal = patch => ({ id: 'old', date: '2026-07-25', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'sheets', target: 150, capacity: 150, ...patch });
const changed = patch => goal({ id: 'new', date: '2026-07-27', metric_unit: 'pieces', updated_at: '2026-09-28T03:01:20Z', ...patch });
const piece = patch => ({ id: 'p', date: day, cell: 'Corte', shift: '1º Turno', metric_unit: 'sheets', source: 'collection_fabric_v3', entry_mode: 'automatic', pieces_quantity: 100, produced: 100, sheet_count: 0, target: 0, scrap: 0, downtime: 0, ...patch });
const options = { period, validCells: ['Corte', 'Corte 2', 'Bordo'] };

 describe('a unidade pertence à revisão vigente da meta', () => {
  it('does not revive inherited sheets after the registered revision changes to pieces', () => {
    const goals = [goal(), changed()];
    const result = analyze([piece()], goals, options);
    expect(result.goalBuckets).toHaveLength(1);
    expect(result.goalBuckets[0]).toMatchObject({ metric_unit: 'pieces', target: 150, produced: 100, goal_id: 'new' });
    expect(result.units[0].attainment).toBeCloseTo(100 / 150 * 100);
    expect(result.insights.some(i => i.id === 'measurement-unit')).toBe(false);
    expect(mergeEffectiveProductionGoals({ date: day, priorGoals: goals }).map(g => g.id)).toEqual(['new']);
  });

  it('ignores superseded goals even when the chart explicitly filters the old unit', () => {
    expect(analyze([piece()], [goal(), changed()], { ...options, filters: { metric_unit: 'sheets' } }).goalBuckets).toEqual([]);
  });

  it('preserves real sheet production as sheets, without converting it to the new pieces goal', () => {
    const result = analyze([piece({ source: 'manual', entry_mode: 'manual', sheet_count: 7, pieces_quantity: 0, produced: 7 })], [goal(), changed()], options);
    expect(result.entries[0]).toMatchObject({ produced: 7, metric_unit: 'sheets' });
    expect(result.goalBuckets.find(b => b.metric_unit === 'sheets')).toMatchObject({ target: null, status: 'missing', produced: 7 });
    expect(result.goalBuckets.find(b => b.metric_unit === 'pieces')).toMatchObject({ target: 150, produced: 0 });
  });

  it('retains prior-unit goals only before the new effective date, and ignores future revisions', () => {
    const result = analyze([], [goal(), changed({ date: day }), changed({ id: 'future', date: '2026-09-30', target: 999 })],
      { ...options, period: { from: '2026-09-28', to: day } });
    expect(result.goalBuckets.map(b => [b.date, b.metric_unit, b.target])).toEqual([
      ['2026-09-28', 'sheets', 150], [day, 'pieces', 150],
    ]);
  });

  it('uses the latest saved same-day revision deterministically, regardless of fetch order', () => {
    const old = goal({ date: day, updated_at: `${day}T10:00:00Z` });
    const current = changed({ date: day, updated_at: `${day}T11:00:00Z` });
    for (const goals of [[old, current], [current, old]]) {
      expect(analyze([], goals, options).goalBuckets.map(b => b.metric_unit)).toEqual(['pieces']);
      expect(mergeEffectiveProductionGoals({ date: day, exactGoals: goals }).map(g => g.id)).toEqual(['new']);
    }
  });

  it('does not change the second shift, other cells or another sector', () => {
    const goals = [goal(), changed(), goal({ id: 'shift2', shift: '2º Turno' }),
      goal({ id: 'cell2', cell_name: 'Corte 2' }), goal({ id: 'cs', sector_id: 'CS' })];
    const result = analyze([], goals, options);
    expect(result.goalBuckets).toHaveLength(4);
    expect(result.goalBuckets.filter(b => b.metric_unit === 'sheets').map(b => b.goal_id).sort()).toEqual(['cell2', 'cs', 'shift2']);
    expect(mergeEffectiveProductionGoals({ date: day, priorGoals: goals })).toHaveLength(4);
    expect(analyze([piece()], goals, { ...options, validCells: [] }).goalBuckets).toEqual([]);
  });

  it('respects zero instead of reviving the prior target', () => {
    const result = analyze([piece()], [goal(), changed({ target: 0 })], options);
    expect(result.goalBuckets).toHaveLength(1);
    expect(result.units[0]).toMatchObject({ target: 0, attainment: null });
  });

  it('an invalid new unit cannot reactivate a previous valid sheets plan', () => {
    const result = analyze([piece()], [goal(), changed({ metric_unit: 'invalid' })], options);
    expect(result.goalBuckets.every(b => b.target === null)).toBe(true);
    expect(result.goalBuckets.some(b => b.goal_id === 'old')).toBe(false);
  });

  it('reconciles Panel, Daily Summary, goal ranking and report from the same unit revision', () => {
    const goals = [goal(), changed()];
    const entries = [piece()];
    const before = JSON.stringify({ goals, entries });
    const panel = analyze(entries, goals, options);
    const shared = analyzeGoalProgress(entries, { goals }, { period });
    const summary = summaryFromGoalProgress(shared);
    const ranking = goalProgressRanking(shared);
    const report = createProductionAnalysisReport({ entries, period, goalContext: { goals, validCells: options.validCells } });
    expect(shared.units).toEqual(panel.units);
    expect(summary.totalsByUnit).toHaveLength(1);
    expect(summary.totalsByUnit[0]).toMatchObject({ metric_unit: 'pieces', target: 150, realized: 100 });
    expect(ranking).toHaveLength(1);
    expect(ranking[0]).toMatchObject({ metric_unit: 'pieces', target: 150, realized: 100 });
    expect(report.metadata.analysis.units).toEqual(panel.units);
    expect(JSON.stringify({ goals, entries })).toBe(before);
  });

  it('does not multiply the target by readings or retain stale results after a unit update', () => {
    const entries = Array.from({ length: 1000 }, (_, i) => piece({ id: String(i), produced: 1, pieces_quantity: 1 }));
    const old = analyze(entries, [goal()], options);
    const current = analyze(entries, [goal(), changed({ target: 2000 })], options);
    expect(old.units.find(u => u.key === 'sheets').attainment).toBeNull();
    expect(current.units).toHaveLength(1);
    expect(current.units[0]).toMatchObject({ produced: 1000, target: 2000, attainment: 50 });
  });
});

 describe('complete authorized goal history', () => {
  it('reads beyond 1000 rows and honors shorter server pages without skipping the old goal', async () => {
    const history = Array.from({ length: 1001 }, (_, i) => goal({ id: String(i), cell_name: `Other ${i}` }));
    history.push(changed());
    const offsets = [];
    const query = { select: () => query, lte: () => query, order: () => query,
      range: async offset => { offsets.push(offset); return { data: history.slice(offset, offset + 400), error: null }; } };
    const client = { from: vi.fn(() => query) };
    const rows = await fetchProductionGoalHistory(client, day);
    expect(rows).toHaveLength(1002);
    expect(offsets).toEqual([0, 400, 800, 1002]);
    expect(client.from).toHaveBeenCalledWith('production_daily_goals');
    expect(rows.at(-1).id).toBe('new');
  });

  it('propagates read failures rather than presenting no registered goals', async () => {
    const query = { select: () => query, lte: () => query, order: () => query,
      range: async () => ({ data: null, error: new Error('permission denied') }) };
    await expect(fetchProductionGoalHistory({ from: () => query }, day)).rejects.toThrow('permission denied');
  });

  it('supports an abort signal and never mutates the original goal ordering', async () => {
    const signal = new AbortController().signal;
    const query = { select: () => query, lte: () => query, order: () => query, range: () => query,
      abortSignal: vi.fn(async () => ({ data: [], error: null })) };
    await fetchProductionGoalHistory({ from: () => query }, day, { signal });
    expect(query.abortSignal).toHaveBeenCalledWith(signal);
    const rows = [changed(), goal()];
    const timelines = buildGoalTimelines(rows, r => r.cell_name);
    expect(effectiveGoalAt(timelines.get('Corte'), day).id).toBe('new');
    expect(rows.map(r => r.id)).toEqual(['new', 'old']);
  });
});
