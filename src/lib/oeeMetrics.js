import { analyzeGoalProgress } from '@/lib/goalProgress';
import { buildDashboardProductivity } from '@/lib/dashboardProductivity';
import { hasUnreportedProductionFacts } from '@/lib/operationalAnalysis';

// Keep the legacy consumer interface while using the Panel's authoritative engine.
// Missing goal history/calendar never falls back to copied entry targets.
export function computeOEE(entries = [], getCell, context = {}) {
  const cells = [...new Set([...(context.cellNames || []), ...(context.analysis?.goalBuckets || []).map(b => b.cell), ...entries.map(e => e.cell || e.cell_name)].filter(Boolean))]
    .map(name => { const cell = getCell?.(name); return cell ? { ...cell, name } : null; }).filter(Boolean);
  const dates = entries.map(e => e.date).filter(Boolean).sort();
  const analysis = context.analysis || (dates.length ? analyzeGoalProgress(entries, context, {
    period: context.period || { from: dates[0], to: dates.at(-1) },
    status: context.status || (context.goals ? 'ready' : 'unavailable'),
    cellNames: context.cellNames || cells.map(c => c.name), shifts: context.shifts, includeInsights: false,
  }) : { entries: [], goalBuckets: [] });
  const result = buildDashboardProductivity(analysis, { cells, status: context.status || (context.analysis || context.goals ? 'ready' : 'unavailable') });
  const rows = analysis.entries || [];
  const sum = field => rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);
  const units = new Set(rows.map(row => row.metric_unit));
  const produced = units.size <= 1 ? sum('produced') : null;
  const factsReported = !rows.some(hasUnreportedProductionFacts);
  return { ...result.overall, plannedMin: result.overall.plannedMinutes,
    operatingMin: result.overall.operatingMinutes, downtimeMin: factsReported ? sum('downtime') : null,
    produced, target: units.size > 1 ? null : analysis.goalBuckets?.reduce((total, b) => total + (Number(b.capacity) || 0), 0) || null,
    scrap: factsReported ? sum('scrap') : null, goodParts: produced, groups: result.groups, methodology: result.methodology };
}

export function oeeByCell(entries = [], getCell, context = {}) {
  const byCell = new Map();
  for (const e of entries) {
    const cell = e.cell || e.cell_name;
    if (!cell) continue;
    if (!byCell.has(cell)) byCell.set(cell, []);
    byCell.get(cell).push(e);
  }
  return [...byCell].map(([cell, list]) => ({ cell, ...computeOEE(list, getCell, {
    ...context, cellNames: [cell], analysis: context.analysis ? { ...context.analysis,
      entries: context.analysis.entries.filter(e => e.cell === cell),
      goalBuckets: context.analysis.goalBuckets.filter(b => b.cell === cell) } : undefined,
  }) })).sort((a, b) => (a.oee ?? Infinity) - (b.oee ?? Infinity));
}

export function worstFactor(row) {
  const factors = [
    { key: 'availability', label: 'Disponibilidade', value: row.availability },
    { key: 'performance', label: 'Performance', value: row.performance },
    { key: 'quality', label: 'Qualidade', value: row.quality },
  ].filter(f => Number.isFinite(f.value));
  return factors.sort((a, b) => a.value - b.value)[0] || { key: 'unavailable', label: row.reasons?.[0] || 'Sem base comparável', value: null };
}
