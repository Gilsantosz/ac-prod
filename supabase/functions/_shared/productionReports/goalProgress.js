import { buildDashboardGoalAnalysis, aggregateGoalBuckets } from './dashboardGoalAnalysis.js';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const sum = (rows, field) => rows.reduce((total, row) => total + num(row[field]), 0);
const key = (...parts) => JSON.stringify(parts);

/** Every consumer uses the Panel's date/cell/shift/unit reconciliation. */
export function analyzeGoalProgress(entries = [], context = {}, options = {}) {
  const { shifts, cellNames, ...rest } = options;
  const selected = row => (!shifts || shifts.includes(row.shift));
  return buildDashboardGoalAnalysis(entries.filter(selected), (context.goals || []).filter(selected), {
    ...rest, stageGoals: context.goals || [], calendar: context.calendar || [],
    ...(cellNames !== undefined ? { validCells: cellNames } : {}),
  });
}

function summarize(buckets, context = {}) {
  const aggregate = aggregateGoalBuckets(buckets, () => 'total')[0];
  const realized = sum(buckets, 'produced');
  const target = aggregate?.target ?? null;
  const capacity = buckets.some(b => b.capacity != null) ? sum(buckets, 'capacity') : null;
  const comparable = target > 0 && !aggregate?.missingTargets;
  const efficiencyTarget = aggregate?.attainment ?? null;
  const factsReported = !aggregate?.unreportedFactCount;
  return {
    ...context, capacity, target, realized, produced: realized,
    scrap: factsReported ? sum(buckets, 'scrap') : null, downtime: factsReported ? sum(buckets, 'downtime') : null,
    good: factsReported ? Math.max(realized - sum(buckets, 'scrap'), 0) : null, entries: sum(buckets, 'count'),
    hasGoal: target != null, comparable,
    missingTargets: aggregate?.missingTargets || 0,
    measurementPending: sum(buckets, 'measurementPending'),
    differenceTarget: comparable ? realized - target : null,
    differenceCapacity: capacity > 0 ? realized - capacity : null,
    efficiencyTarget, efficiencyCapacity: capacity > 0 ? realized / capacity * 100 : null,
    scrapRate: factsReported ? realized > 0 ? sum(buckets, 'scrap') / realized * 100 : 0 : null,
  };
}

// Totais que juntam células: em peças, só a última etapa do fluxo. Refugo e parada são de todas.
function summarizeTotal(buckets, context = {}) {
  const left = buckets.find(b => b.inTotal === false);
  if (!left) return summarize(buckets, context);
  const row = summarize(buckets.filter(b => b.inTotal !== false), context);
  const factsReported = !buckets.some(b => b.unreportedFactCount);
  const scrap = factsReported ? sum(buckets, 'scrap') : null;
  return { ...row, totalStage: left.totalStage, scrap, downtime: factsReported ? sum(buckets, 'downtime') : null,
    scrapRate: scrap == null ? null : row.realized > 0 ? scrap / row.realized * 100 : 0 };
}

export function summaryFromGoalProgress(analysis, { activeCells = [], shifts = SHIFTS } = {}) {
  const buckets = analysis.goalBuckets || [];
  const groups = (keyFor, reduce = summarize) => {
    const result = new Map();
    for (const bucket of buckets) {
      const id = keyFor(bucket);
      if (!result.has(id)) result.set(id, []);
      result.get(id).push(bucket);
    }
    return [...result.entries()].map(([id, rows]) => reduce(rows, {
      id, cell: rows[0].cell, shift: rows[0].shift, metric_unit: rows[0].metric_unit,
      unitLabel: rows[0].unitLabel, metricName: rows[0].unitLabel,
    }));
  };
  const byCellShift = groups(b => key(b.cell, b.shift, b.metric_unit));
  const byCell = groups(b => key(b.cell, b.metric_unit));
  const byShift = groups(b => key(b.shift, b.metric_unit), summarizeTotal);
  const totalsByUnit = groups(b => b.metric_unit, summarizeTotal);
  const matrixByCell = byCell.map(row => ({
    cell: row.cell, area: row.cell, metric_unit: row.metric_unit, unitLabel: row.unitLabel,
    metricName: row.metricName, total: row,
    // Quem soma as células (rodapé do relatório salvo) sabe quais entram no total.
    ...(buckets.some(b => b.inTotal === false && b.cell === row.cell && b.metric_unit === row.metric_unit) ? { inTotal: false } : {}),
    shifts: Object.fromEntries(shifts.map(shift => [shift,
      byCellShift.find(b => b.cell === row.cell && b.shift === shift && b.metric_unit === row.metric_unit)
        || summarize([], { shift, cell: row.cell, metric_unit: row.metric_unit, unitLabel: row.unitLabel }),
    ])), shiftLabels: shifts,
  }));
  // Preserve configured-but-empty cells without fabricating a goal or unit total.
  for (const cell of activeCells.map(c => typeof c === 'string' ? c : c.name)) {
    if (!matrixByCell.some(row => row.cell === cell)) matrixByCell.push({
      cell, area: cell, metric_unit: 'pieces', unitLabel: 'peças', metricName: 'Sem apontamentos ou meta',
      total: summarize([]), shifts: Object.fromEntries(shifts.map(shift => [shift, summarize([])])), shiftLabels: shifts,
    });
  }
  matrixByCell.sort((a, b) => a.cell.localeCompare(b.cell, 'pt-BR') || a.unitLabel.localeCompare(b.unitLabel));
  const total = totalsByUnit.length === 1 ? { ...totalsByUnit[0] } : {
    produced: null, realized: null, target: null, scrap: null, good: null, scrapRate: null,
    downtime: buckets.some(b => b.unreportedFactCount) ? null : sum(buckets, 'downtime'), efficiencyTarget: null,
  };
  return { source: 'production_daily_goals', finalStageCells: analysis.finalStageCells || [], total, byCell, byShift, byCellShift, totalsByUnit,
    matrixByCell, shifts, analysis };
}

export function goalProgressRanking(analysis) {
  const groups = new Map();
  for (const bucket of analysis.goalBuckets) {
    const id = key(bucket.cell, bucket.shift, bucket.metric_unit);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(bucket);
  }
  return [...groups.entries()].map(([id, buckets]) => {
    const aggregate = summarize(buckets);
    let points = 0, streak = 0, best = 0;
    for (const b of [...buckets].sort((a, z) => a.date.localeCompare(z.date))) {
      const comparable = b.target > 0 && !b.unavailable && !b.measurementPending;
      const hit = comparable && b.count > 0 && b.produced >= b.target;
      streak = hit ? streak + 1 : 0; best = Math.max(best, streak);
      if (!comparable || !b.count) continue;
      // Scrap is recorded in pieces; physical volume cannot be its denominator.
      const comparableQuality = !b.unreportedFactCount && b.metric_unit === 'pieces' && b.produced + b.scrap > 0;
      const scrap = comparableQuality ? b.scrap / (b.produced + b.scrap) * 100 : null;
      points += hit ? 100 + (scrap === null ? 0 : scrap <= 1 ? 30 : scrap <= 2 ? 15 : 0) : Math.round(b.produced / b.target * 80);
    }
    return { ...aggregate, key: id, cell: buckets[0].cell, shift: buckets[0].shift,
      metric_unit: buckets[0].metric_unit, unitLabel: buckets[0].unitLabel,
      attainment: aggregate.efficiencyTarget, points, streak: best,
      qualityAvailable: buckets.every(b => !b.unreportedFactCount && b.metric_unit === 'pieces' && b.produced + b.scrap > 0),
      qualityNotice: buckets.some(b => b.unreportedFactCount) ? 'Bônus de qualidade indisponível: a origem não informa refugos.' : buckets.some(b => b.metric_unit !== 'pieces') ? 'Bônus de qualidade indisponível: refugo em peças e produção em outra unidade.' : null,
      badges: [best >= 3 && 'Bronze', best >= 5 && 'Prata', best >= 10 && 'Ouro'].filter(Boolean),
    };
  }).sort((a, b) => (b.attainment ?? -1) - (a.attainment ?? -1) || b.points - a.points || a.cell.localeCompare(b.cell, 'pt-BR'));
}
