import { analyzeGoalProgress } from '@/lib/goalProgress';
import { buildDashboardProductivity } from '@/lib/dashboardProductivity';
import { hasUnreportedProductionFacts } from '@/lib/operationalAnalysis';
import { withMachineGoalFallback } from '@/lib/machineGoals';
import { OEE_METHOD, buildOee, cellKeyOf } from '@/lib/oeeEngine';

export const OEE_FACT_LABELS = Object.freeze({ stops: 'as paradas', rejects: 'as peças reprovadas', machines: 'as máquinas', machineGoals: 'a capacidade das máquinas' });

const dayAfter = (date) => { const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + 1); return day.toISOString().slice(0, 10); };

/**
 * OEE completo do recorte (página OEE, Painel e relatório). context: { goals, calendar, facts, period, cellNames, shifts, status }.
 * Célula sem meta própria entra pelas metas das máquinas, como no Painel.
 */
export function oeeModel(entries = [], cells = [], context = {}) {
  const { facts = {}, period } = context;
  const goals = withMachineGoalFallback(context.goals || [], facts.machineGoals || [], { startDate: period.from, endDate: dayAfter(period.to) }, { cells, entries });
  const analysis = analyzeGoalProgress(entries, { ...context, goals }, { period, status: context.status || 'ready', cellNames: context.cellNames || cells.map(cell => cell.name), shifts: context.shifts, includeInsights: false });
  const inScope = row => (!context.shifts || context.shifts.includes(row.shift)) && (!context.cellNames || context.cellNames.some(name => cellKeyOf(name) === cellKeyOf(row.cell || row.origin_cell_name)));
  const model = buildOee({ analysis, cells, status: context.status || 'ready', now: context.now, facts: { ...facts, stops: (facts.stops || []).filter(inScope) } });
  // Registro que não pôde ser lido não é zero: a conta sai estimada, com o aviso junto, também no PDF e na planilha.
  const unavailable = facts.unavailable || [];
  const incomplete = row => (unavailable.length && row.available ? { ...row, estimated: true, notes: [`Não foi possível ler ${unavailable.map(name => OEE_FACT_LABELS[name] || name).join(', ')}: a conta saiu sem esses registros.`, ...row.notes] } : row);
  return { ...model, overall: incomplete(reportFields(model.overall, model.groups)), cells: model.cells.map(cell => incomplete(reportFields(cell, cell.groups))), methodology: OEE_METHOD, unavailable };
}

// Campos que a exportação e as telas antigas leem.
function reportFields(row, groups) {
  const valid = groups.filter(group => group.available), units = new Set(valid.map(group => group.metric_unit));
  const sum = field => valid.reduce((all, group) => all + (Number(group[field]) || 0), 0);
  return { ...row, plannedMin: row.plannedMinutes, operatingMin: row.operatingMinutes, downtimeMin: valid.length ? row.downtimeMinutes : null,
    produced: units.size === 1 ? sum('produced') : null, target: units.size === 1 ? sum('capacity') || null : null, scrap: valid.length ? sum('rejected') : null, goodParts: units.size === 1 ? sum('produced') : null };
}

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
