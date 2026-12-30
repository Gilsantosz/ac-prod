import { attachManualDeliveryMessage } from './manualDeliveryMessage.mjs';
import { countsInUnitTotal, finalPiecesStage } from './flowTotals.js';

export const RECIPIENT_REPORT_TYPES = ['daily_production', 'production_goals', 'production_alerts', 'lot_progress'];

export function recipientReportType(value) {
  if (value === undefined) return 'daily_production';
  if (!RECIPIENT_REPORT_TYPES.includes(value)) throw new Error('REPORT_TYPE_INVALID');
  return value;
}

const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const label = value => String(value || '').replace(/[\r\n\t]/g, ' ').slice(0, 160);
const format = value => value == null ? '—' : value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

// Only recipient-authorized, measured production is shown. The input snapshot
// already applies actor, recipient, sector and shift permissions; intersect the
// cell scope again so extra snapshot fields cannot leak into the public preview.
export function productionGoalsPreview(snapshot, cells = []) {
  if (snapshot.coverage?.complete !== true) throw new Error('REPORT_QUERY_INCOMPLETE');
  const allowed = new Set(snapshot.filters.cells.length ? snapshot.filters.cells : cells.filter(cell => cell.active !== false).map(cell => cell.name));
  const rows = (snapshot.summary.byCell || []).filter(row => allowed.has(row.cell) && number(row.realized) > 0).map(row => {
    const target = number(row.target) > 0 && !row.missingTargets ? row.target : null;
    return { cell: label(row.cell), metricUnit: label(row.metric_unit), unitLabel: label(row.unitLabel),
      produced: row.realized, target,
      attainment: target !== null && !row.measurementPending ? number(row.efficiencyTarget) : null };
  }).sort((a, b) => a.cell.localeCompare(b.cell, 'pt-BR') || a.metricUnit.localeCompare(b.metricUnit));
  const groups = new Map();
  for (const row of rows) {
    const list = groups.get(row.metricUnit) || [];
    list.push(row); groups.set(row.metricUnit, list);
  }
  // Totals cover the visible positive rows. Different measurement units never
  // contribute to a single quantity or attainment percentage, and pieces count
  // only the last stage of the flow: the same piece goes through every stage.
  const stage = finalPiecesStage(rows.map(row => ({ cell: row.cell, metric_unit: row.metricUnit })), (snapshot.summary.finalStageCells || []).filter(cell => allowed.has(cell)));
  const totalsByUnit = [...groups].map(([metricUnit, all]) => {
    const items = all.filter(row => countsInUnitTotal({ cell: row.cell, metric_unit: metricUnit }, stage));
    const totalStage = items.length < all.length ? { totalStage: stage.label } : {};
    // Só as etapas anteriores produziram: não há total a informar, e zero não é o mesmo que sem apontamento.
    if (!items.length) {
      const planned = (snapshot.summary.byCell || []).filter(row => row.metric_unit === metricUnit && allowed.has(row.cell) && stage.has(row.cell) && number(row.target) > 0);
      return { metricUnit, unitLabel: all[0].unitLabel, produced: null, target: planned.length ? planned.reduce((sum, row) => sum + row.target, 0) : null, attainment: null, ...totalStage };
    }
    const produced = items.reduce((sum, row) => sum + row.produced, 0);
    const target = items.every(row => row.target !== null) ? items.reduce((sum, row) => sum + row.target, 0) : null;
    return { metricUnit, unitLabel: items[0].unitLabel, produced, target,
      attainment: target > 0 && items.every(row => row.attainment !== null) ? produced / target * 100 : null, ...totalStage };
  }).sort((a, b) => a.metricUnit.localeCompare(b.metricUnit));
  return { title: 'Produção e metas por célula', rows, totalsByUnit };
}

export function recipientMessagePreview(snapshot, saved, cells, selectedType, { includeGoals = false } = {}) {
  if (typeof includeGoals !== 'boolean') throw new Error('REPORT_CONFIGURATION_INVALID');
  const reportType = recipientReportType(selectedType);
  if (reportType === 'daily_production') {
    // Com "metas por célula" ligado o bloco completo já vai no fim: as metas curtas do lote não se repetem.
    const message = attachManualDeliveryMessage(snapshot, saved, cells, { goals: !includeGoals });
    const goals = includeGoals && message.hasRecordedProduction
      ? recipientMessagePreview(snapshot, null, cells, 'production_goals') : null;
    return { reportType, includeGoals, text: goals ? `${message.manualMessageText}\n\n${goals.text}` : message.manualMessageText,
      hasProduction: message.hasRecordedProduction, source: message.manualSource };
  }
  if (reportType !== 'production_goals') throw new Error('REPORT_TYPE_UNAVAILABLE');
  const previewSummary = productionGoalsPreview(snapshot, cells);
  const details = row => [
    `Produzido: ${row.produced === null ? 'sem apontamento' : `${format(row.produced)} ${row.unitLabel}`}`,
    `Meta: ${row.target === null ? '—' : `${format(row.target)} ${row.unitLabel}`}`,
    `Atingimento: ${row.attainment === null ? '—' : `${format(row.attainment)}%`}`,
  ];
  const lines = ['📊 *PRODUÇÃO E METAS POR CÉLULA*', `📅 Data: ${snapshot.productiveDate.split('-').reverse().join('/')}`,
    `Setor: ${label(snapshot.sector.name)}`, `Turnos: ${snapshot.filters.shifts.map(label).join(' · ')}`, ''];
  for (const row of previewSummary.rows) lines.push(`🔹 *${row.cell} · ${row.unitLabel}*`, ...details(row), '');
  if (previewSummary.rows.length) {
    lines.push('🧮 *TOTAIS POR UNIDADE*');
    for (const row of previewSummary.totalsByUnit) lines.push(`*${row.unitLabel}*`, ...(row.totalStage ? [`Última etapa: ${row.totalStage}`] : []), ...details(row), '');
    if (previewSummary.rows.some(row => row.target === null || row.attainment === null)) lines.push('— indica meta comparável ou medição indisponível.');
  } else lines.push('Nenhuma quantidade positiva de produção foi registrada neste recorte.');
  return { reportType, text: lines.join('\n').trim(), hasProduction: previewSummary.rows.length > 0, source: null, previewSummary };
}
