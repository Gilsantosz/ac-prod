import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { normalizeRuleText } from '@/lib/productionUnitRules';

const number = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const name = (value) => normalizeRuleText(value).replace(/\s+/g, ' ');
const cellKey = (row) => JSON.stringify([row.sector_id || '', name(row.cell)]);
const bucketKey = (row) => JSON.stringify([cellKey(row), row.date, row.shift, row.metric_unit]);
const percent = (top, bottom) => bottom > 0 ? top / bottom * 100 : null;
const reasons = {
  unavailable: 'A consulta de produção, metas ou calendário ainda não foi confirmada.',
  no_production: 'Sem apontamento para confirmar a produção deste turno.',
  calendar: 'Sem turno planejado para este dia ou recorte. Confira o calendário de trabalho.',
  measurement: 'A coleta em peças ainda não informa metros ou chapas para esta capacidade.',
  unit: 'Capacidade e refugo precisam estar na mesma unidade. Refugos são registrados em peças.',
  capacity: 'Cadastre a capacidade nominal da célula e do turno em Células e Metas.',
  time: 'Cadastre as horas deste turno em Capacidade > Configurar > Turnos.',
  downtime: 'Os minutos de parada são inválidos ou excedem o tempo planejado. Confira sobreposições.',
  invalid: 'Existem quantidades negativas ou inválidas neste grupo.',
  incomplete_report: 'O relatório manual não informa paradas e refugos para comprovar OEE ou qualidade.',
  no_quantity: 'Sem volume produzido ou refugado para avaliar a qualidade.',
  speed: 'O volume excede a capacidade nominal no tempo em operação. Confira capacidade e paradas.',
};

function shiftMinutes(cell, shift) {
  const index = /^([123])(?:º|°)?(?:\s*turno)?$/i.exec(String(shift || '').trim())?.[1];
  if (!index || !cell) return null;
  // getCells exposes fallback hours for old screens. OEE deliberately reads
  // the original JSON when present: an absent configuration is not 8 hours.
  const hours = number(cell.shift_hours !== undefined ? cell.shift_hours?.[`shift${index}`] : cell[`hoursShift${index}`]);
  return hours > 0 ? hours * 60 : null;
}

function qualityQuantity(row) {
  if (row.source === 'manual_daily_report' || isAuditedCompletionEntry(row)) return null;
  const good = number(row.metric_unit === 'pieces' ? row.produced : row.pieces_quantity);
  const scrap = number(row.scrap);
  if (good === null || good < 0 || scrap === null || scrap < 0) return null;
  if (row.metric_unit !== 'pieces' && !(good > 0)) return null;
  return { good, scrap };
}

function summarizeOee(groups) {
  const valid = groups.filter((group) => group.available);
  const complete = groups.length > 0 && valid.length === groups.length;
  const sum = (field) => valid.reduce((total, group) => total + group[field], 0);
  const plannedMinutes = sum('plannedMinutes');
  const operatingMinutes = sum('operatingMinutes');
  const idealMinutes = sum('idealMinutes');
  const idealGoodMinutes = sum('idealGoodMinutes');
  return {
    available: complete,
    oee: complete ? percent(idealGoodMinutes, plannedMinutes) : null,
    availability: complete ? percent(operatingMinutes, plannedMinutes) : null,
    performance: complete ? percent(idealMinutes, operatingMinutes) : null,
    quality: complete ? percent(idealGoodMinutes, idealMinutes) : null,
    plannedMinutes, operatingMinutes,
    comparableGroups: valid.length, totalGroups: groups.length,
    reasons: [...new Set(groups.flatMap((group) => group.reasons))],
  };
}

/** Productive OEE uses nominal capacity, never the commercial production goal.
 * A = operating / planned minutes; P = ideal minutes / operating minutes;
 * Q = good ideal minutes / total ideal minutes. Time weighting makes a
 * consolidated OEE valid even when cells have different nominal rates.
 * The complete planned shift is the denominator; this is accumulated OEE,
 * not an extrapolation of the current hour or an equipment-certified OEE.
 */
export function buildDashboardProductivity(analysis = {}, options = {}) {
  const entries = analysis.entries || [];
  const buckets = analysis.goalBuckets || [];
  const ready = (options.status || analysis.status || 'ready') === 'ready';
  const cellRegistry = new Map((options.cells || []).map((cell) => [name(cell.name), cell]));
  const byBucket = new Map();
  for (const entry of entries) {
    const key = bucketKey(entry);
    if (!byBucket.has(key)) byBucket.set(key, []);
    byBucket.get(key).push(entry);
  }
  const groups = buckets.map((bucket) => {
    const rows = byBucket.get(bucketKey(bucket)) || [];
    const problems = [];
    const fail = (key) => problems.push(reasons[key]);
    const plannedMinutes = shiftMinutes(cellRegistry.get(name(bucket.cell)), bucket.shift);
    const capacity = number(bucket.capacity);
    const outsideCalendar = ['non_workday', 'unplanned'].includes(bucket.status);
    if (!ready || bucket.unavailable) fail('unavailable');
    if (outsideCalendar) fail('calendar');
    if (rows.some(row => row.source === 'manual_daily_report' || isAuditedCompletionEntry(row))) fail('incomplete_report');
    if (!rows.length) fail(bucket.measurementPending ? 'measurement' : 'no_production');
    // A piece scan is comparable when the effective plan is also in pieces.
    // _reportedUnit records the original physical unit, not a missing piece count.
    if (bucket.measurementPending) fail('measurement');
    // The current production form writes scrap in pieces. A meter or sheet
    // counter cannot be added to this field to derive a quality-adjusted OEE.
    if (bucket.metric_unit !== 'pieces') fail('unit');
    // Goal reconciliation intentionally suppresses capacity outside a planned
    // workday. That is a calendar gap, not evidence of a missing registry value.
    if (!(capacity > 0) && !outsideCalendar) fail('capacity');
    if (!(plannedMinutes > 0)) fail('time');
    if (rows.some((row) => ['produced', 'scrap', 'downtime'].some((field) => number(row[field]) === null || number(row[field]) < 0))) fail('invalid');
    const good = rows.reduce((sum, row) => sum + (number(row.produced) || 0), 0);
    const scrap = rows.reduce((sum, row) => sum + (number(row.scrap) || 0), 0);
    const downtime = rows.reduce((sum, row) => sum + (number(row.downtime) || 0), 0);
    if (!(good + scrap > 0)) fail('no_quantity');
    if (downtime < 0 || (plannedMinutes !== null && downtime >= plannedMinutes)) fail('downtime');
    const operatingMinutes = plannedMinutes !== null ? plannedMinutes - downtime : null;
    const idealMinutes = capacity > 0 && plannedMinutes > 0 ? (good + scrap) * plannedMinutes / capacity : null;
    const idealGoodMinutes = capacity > 0 && plannedMinutes > 0 ? good * plannedMinutes / capacity : null;
    if (idealMinutes > operatingMinutes + 0.000001) fail('speed');
    return { ...bucket, available: problems.length === 0, reasons: [...new Set(problems)],
      plannedMinutes, operatingMinutes, idealMinutes, idealGoodMinutes };
  });
  const byCell = new Map();
  for (const row of [...buckets, ...entries]) {
    const key = cellKey(row);
    if (!byCell.has(key)) byCell.set(key, { key, cell: row.cell, sector_id: row.sector_id || '', good: 0, scrap: 0, count: 0, comparableReadings: 0 });
  }
  for (const row of entries) {
    const cell = byCell.get(cellKey(row));
    cell.count++;
    const quantity = qualityQuantity(row);
    if (quantity) {
      cell.good += quantity.good;
      cell.scrap += quantity.scrap;
      cell.comparableReadings++;
    }
  }
  const cells = [...byCell.values()].map((cell) => {
    const comparable = ready && cell.count > 0 && cell.count === cell.comparableReadings && cell.good + cell.scrap > 0;
    return { ...cell, quality: comparable ? percent(cell.good, cell.good + cell.scrap) : null,
      qualityReason: !ready ? reasons.unavailable : !cell.count ? reasons.no_production
        : cell.count !== cell.comparableReadings ? 'Faltam contagens de peças comparáveis aos refugos neste recorte.'
          : cell.good + cell.scrap <= 0 ? reasons.no_quantity : null,
      productiveOee: summarizeOee(groups.filter((group) => cellKey(group) === cell.key)) };
  }).sort((a, b) => (a.quality ?? Infinity) - (b.quality ?? Infinity) || a.cell.localeCompare(b.cell));
  const overall = summarizeOee(groups);
  if (!ready && !overall.reasons.includes(reasons.unavailable)) overall.reasons.unshift(reasons.unavailable);
  return { overall, cells, groups,
    methodology: [
      'OEE produtivo acumulado = disponibilidade × performance × qualidade, ponderado pelo tempo ideal. O denominador é o turno planejado completo.',
      'A capacidade nominal cadastrada define o ritmo ideal. A meta de produção não substitui a capacidade.',
      'Disponibilidade considera as paradas apontadas. Minutos sobrepostos, capacidade superada e bases incompletas suspendem o OEE para revisão.',
      'Qualidade apontada = peças produzidas / (peças produzidas + refugos). Não comprova inspeção nem aprovação de qualidade.',
      'Metros, chapas, capas e volumes só entram na qualidade quando também há uma contagem explícita de peças. O OEE exige capacidade e refugo na mesma unidade.',
    ] };
}

/** NC quantities are occurrence quantities, not unique pieces or scrap.
 * Never merge this numerator with production_entries: one piece can have
 * several defects and an NC can already be represented by a scrap entry. */
export function summarizeDashboardNonconformities(records = [], status = 'ready') {
  if (status !== 'ready') return { available: false, cells: [], count: null, quantity: null, open: null };
  const byCell = new Map();
  const openStatuses = new Set(['open', 'contained', 'analysis', 'action_plan', 'verification']);
  for (const record of records) {
    const key = name(record.cell_name || 'Sem célula informada');
    const row = byCell.get(key) || { key, cell: String(record.cell_name || 'Sem célula informada').trim(), count: 0, quantity: 0, open: 0, cancelled: 0, missingQuantity: 0 };
    if (record.status === 'cancelled') row.cancelled++;
    else {
      row.count++;
      if (openStatuses.has(record.status)) row.open++;
      const quantity = number(record.quantity);
      if (quantity !== null && quantity >= 0) row.quantity += quantity;
      else row.missingQuantity++;
    }
    byCell.set(key, row);
  }
  const cells = [...byCell.values()].map((row) => ({ ...row, quantity: row.missingQuantity ? null : row.quantity }))
    .sort((a, b) => b.open - a.open || b.count - a.count || a.cell.localeCompare(b.cell));
  return { available: true, cells,
    count: cells.reduce((sum, row) => sum + row.count, 0),
    open: cells.reduce((sum, row) => sum + row.open, 0),
    quantity: cells.some((row) => row.quantity === null) ? null : cells.reduce((sum, row) => sum + row.quantity, 0),
  };
}
