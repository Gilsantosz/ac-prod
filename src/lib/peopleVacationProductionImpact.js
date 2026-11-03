import { buildPeopleCapacitySnapshot } from './peopleCapacitySnapshot';
import { addCivilDays, civilDate, daysInclusive } from './peopleCapacityDomain';
import { normalizeProductionUnit } from './productionUnitRules';

const shift = value => String(value || '').match(/^[123]/)?.[0] || '';
const unit = value => normalizeProductionUnit(value, null);
const known = value => typeof value === 'number' && Number.isFinite(value);
const context = row => JSON.stringify([row.cell_id || row.cell || row.cell_name, shift(row.shift), row.machine_id || '', unit(row.unit || row.metric_unit)]);
const hypothetical = row => ({ ...row, id: `simulation/${row.employee_id}/${row.start_date}`, status: 'draft', control_confirmed: true, projected: true, source: 'capacity_simulation' });

/** Read-only input shared by the planner and capacity preview. Historical output
 * corroborates a calibrated model; it is never divided by headcount to invent a rate. */
export function prepareVacationProductionImpact({ data, filters, productionSource, historicalFrom, historicalTo, today } = {}) {
  civilDate(filters?.from); civilDate(filters?.to);
  if (daysInclusive(filters.from, filters.to) > 366) throw new Error('A simulação produtiva aceita até 366 dias.');
  const options = { from: filters.from, to: filters.to, cell: filters.cells || [], shift: filters.shifts || [], goalContext: data?.goalContext || {}, goalError: data?.goalError || null };
  const preparationPending = data && Array.isArray(data.schedules) && data.schedules.length === 0
    ? ['Sem jornadas individuais confirmadas. Cadastre as jornadas antes de comparar impacto produtivo.'] : [];
  // A confirmed empty roster cannot produce a rate. Avoid recomputing an annual
  // goal grid for every candidate when the required operational input is absent.
  const baseline = data ? preparationPending.length ? { rows: [], incomplete: true } : buildPeopleCapacitySnapshot(data, options) : null;
  const historical = historicalFrom && historicalTo && historicalFrom <= historicalTo && historicalTo < filters.from
    && (!today || historicalTo < today) && productionSource?.state === 'ready' && productionSource.complete === true
    && !!data?.sector_id && productionSource.sector_id === data.sector_id && productionSource.from === historicalFrom && productionSource.to === historicalTo;
  const observed = new Map();
  if (historical) for (const row of [...(productionSource.rows || []), ...(productionSource.resourceRows || [])]) {
    if (row.date < historicalFrom || row.date > historicalTo || !row.observed || !known(row.realized_quantity) || !unit(row.metric_unit || row.unit)) continue;
    const key = context(row);
    const group = observed.get(key) || { days: new Set(), quantity: 0, measurements: 0 };
    group.days.add(row.date); group.quantity += row.realized_quantity; group.measurements += Number(row.count) || 0;
    observed.set(key, group);
  }
  return { data, filters, options, baseline, preparationPending, observed, historical: !!historical, historicalFrom, historicalTo,
    source_revision: productionSource?.source_revision || null, workspace_revision: data?.revision ?? null };
}

/** No persistence or approval. Additional suggestions are explicit hypotheses,
 * allowing a deterministic greedy planner to account for suggestions already chosen. */
export function evaluateVacationProductionImpact(prepared, { employee_id, employment_id, start_date, end_date, additionalVacations = [] } = {}) {
  const { data, filters, options } = prepared || {};
  const pending = [];
  if (!data || !prepared.baseline) return { complete: false, score: null, rows: [], pending: ['Base de pessoas não confirmada.'] };
  if (!data.permissions?.manage_hr_records && !data.permissions?.manage_schedules)
    return { complete: false, score: null, rows: [], pending: ['A simulação exige autorização para planejar pessoas.'] };
  civilDate(start_date); civilDate(end_date);
  if (start_date < filters.from || end_date > filters.to || start_date > end_date) throw new Error('As férias precisam caber na janela simulada.');
  if (!data.employees?.some(person => person.id === employee_id)) throw new Error('Colaborador fora da base autorizada.');
  if (prepared.preparationPending?.length) return { complete: false, score: null, rows: [], pending: prepared.preparationPending,
    historicalFrom: prepared.historicalFrom, historicalTo: prepared.historicalTo, scenario: true, official_approval: false };
  const prior = additionalVacations.map(hypothetical);
  const beforeData = prior.length ? { ...data, vacations: [...(data.vacations || []), ...prior] } : data;
  const interval = { ...options, from: start_date, to: end_date };
  const before = prior.length ? buildPeopleCapacitySnapshot(beforeData, interval) : prepared.baseline;
  const after = buildPeopleCapacitySnapshot({ ...beforeData, vacations: [...(beforeData.vacations || []), hypothetical({ employee_id, start_date, end_date })] }, interval);
  const allocations = new Map((data.allocations || []).map(row => [row.id, row]));
  const own = (data.schedules || []).filter(row => row.employee_id === employee_id && row.work_date >= start_date && row.work_date <= end_date)
    .map(row => ({ ...row, machine_id: row.machine_id || allocations.get(row.allocation_id)?.machine_id || null }));
  const employments = (data.employments || []).filter(row => row.employee_id === employee_id && (!employment_id || row.id === employment_id));
  const calendars = (data.calendars || []).filter(calendar => calendar.validation_status === 'validated' && employments.some(employment =>
    employment.calendar_id === calendar.id || (data.employers || []).some(employer => employer.id === employment.employer_id && employer.calendar_id === calendar.id)));
  const unconfirmedDates = [];
  for (let offset = 0; offset < daysInclusive(start_date, end_date); offset++) {
    const day = addCivilDays(start_date, offset);
    const confirmedRest = calendars.length > 0 && calendars.every(calendar => calendar.days?.some(row => row.date === day && row.is_workday === false));
    if (!own.some(row => row.work_date === day) && !confirmedRest) unconfirmedDates.push(day);
  }
  if (unconfirmedDates.length) pending.push('Há datas sem jornada nem repouso confirmado no calendário individual. Ausência de escala não comprova folga.');
  const affected = row => own.some(schedule => schedule.work_date === row.date && (schedule.cell_id === row.cell_id || schedule.cell_name === row.cell)
    && shift(schedule.shift) === shift(row.shift) && (schedule.machine_id || null) === (row.machine_id || null));
  const rows = after.rows.filter(affected).map(row => {
    const base = before.rows.find(item => item.id === row.id);
    const sample = prepared.observed.get(context(row));
    const complete = row.coverage_complete && base?.coverage_complete && known(row.estimated_capacity) && known(base.estimated_capacity);
    const lost = complete ? Math.max(0, base.estimated_capacity - row.estimated_capacity) : null;
    const goalKnown = complete && known(row.goal) && row.goal >= 0;
    const beforeDeficit = goalKnown ? Math.max(row.goal - base.estimated_capacity, 0) : null;
    const afterDeficit = goalKnown ? Math.max(row.goal - row.estimated_capacity, 0) : null;
    return { ...row, before_capacity: complete ? base.estimated_capacity : null, after_capacity: complete ? row.estimated_capacity : null,
      delta_capacity: complete ? row.estimated_capacity - base.estimated_capacity : null, lost_capacity: lost,
      before_hours: base?.available_hours ?? null, after_hours: row.available_hours,
      baseline_complete: base?.coverage_complete === true,
      goal_exposure_known: !!goalKnown, before_deficit: beforeDeficit, after_deficit: afterDeficit,
      incremental_deficit: goalKnown ? afterDeficit - beforeDeficit : null,
      deficit_ratio: goalKnown ? row.goal > 0 ? (afterDeficit - beforeDeficit) / row.goal : 0 : null,
      observed_quantity: sample?.quantity ?? null, observed_days: sample?.days.size ?? 0, measurement_count: sample?.measurements ?? 0,
      comparable: !!complete && !!sample?.days.size, source_revision: prepared.source_revision,
      loss_ratio: complete && base.estimated_capacity > 0 ? lost / base.estimated_capacity : complete && lost === 0 ? 0 : null };
  });
  if (!own.length || !rows.length) pending.push('Sem jornada individual confirmada nas datas propostas.');
  if (!prepared.historical) pending.push('Confirme uma janela histórica encerrada, separada da janela de férias.');
  if (rows.some(row => !row.coverage_complete || !row.baseline_complete)) pending.push('Escala, competência ou modelo produtivo insuficiente em parte do período.');
  if (rows.some(row => !row.observed_days)) pending.push('Sem amostra de produção observada no mesmo recurso, célula, turno e unidade.');
  // Ratios can be compared across physical units. Quantities are NEVER summed
  // across machines, serial stages, cells or units to rank a vacation interval.
  const complete = rows.length > 0 && rows.every(row => row.comparable && known(row.loss_ratio)) && !pending.length;
  const modelLossScore = complete ? rows.reduce((sum, row) => sum + row.loss_ratio, 0) / daysInclusive(start_date, end_date) : null;
  const goalExposureKnown = complete && rows.every(row=>row.goal_exposure_known);
  const goalExposureScore = goalExposureKnown ? rows.reduce((sum,row)=>sum+row.deficit_ratio,0) / daysInclusive(start_date,end_date) : null;
  return { complete, score: goalExposureKnown ? goalExposureScore : modelLossScore,
    score_basis: complete ? goalExposureKnown ? 'goal_deficit' : 'model_loss' : null,
    model_loss_score: modelLossScore, goal_exposure_score: goalExposureScore, goal_exposure_known: goalExposureKnown,
    warnings: complete && !goalExposureKnown ? ['Perda pelo modelo calibrado; meta e carga não comparáveis neste recurso.'] : [],
    rows, pending, historicalFrom: prepared.historicalFrom, historicalTo: prepared.historicalTo,
    source_revision: prepared.source_revision, workspace_revision: prepared.workspace_revision, unconfirmed_dates: unconfirmedDates, official_approval: false, scenario: true };
}
