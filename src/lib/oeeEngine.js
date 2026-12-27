// OEE com os registros do sistema: horas dos turnos da Capacidade, capacidade nominal das máquinas ou da célula,
// paradas registradas na Coleta e em Ocorrências, e peças reprovadas que foram para a Reposição.
//
//   Disponibilidade = tempo rodando ÷ tempo planejado · Performance = tempo ideal do que foi feito ÷ tempo rodando
//   Qualidade = peças boas ÷ peças feitas · OEE = as três multiplicadas = tempo ideal das peças boas ÷ tempo planejado
//
// O que falta não some nem vira 100% calado: o grupo sai "estimado", com a lista do que foi presumido.
import { normalizeProductionUnit, normalizeRuleText } from '@/lib/productionUnitRules';
import { effectiveMachineGoals } from '@/lib/machineGoals';
import { currentShiftName, localClock, shiftClock, shiftWindows } from '@/lib/shiftClock';

const num = (value) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
export const cellKeyOf = (value) => normalizeRuleText(value).replace(/\s+/g, ' ').trim();
const shiftIndex = (shift) => /^\s*([123])/.exec(String(shift || ''))?.[1] || null;
const sameShift = (a, b) => shiftIndex(a) !== null && shiftIndex(a) === shiftIndex(b);
const percent = (part, whole) => (whole > 0 ? part / whole * 100 : null);
const total = (rows, field) => rows.reduce((sum, row) => sum + (Number(row[field]) || 0), 0);

/** Referência usada na indústria para OEE de classe mundial. */
export const WORLD_CLASS = Object.freeze({ oee: 85, availability: 90, performance: 95, quality: 99 });

export const OEE_NOTES = Object.freeze({
  no_stops: 'Nenhuma parada registrada: a disponibilidade foi considerada 100%. Registre as paradas na Coleta ou em Ocorrências.',
  no_rejects: 'Nenhuma peça reprovada registrada: a qualidade foi considerada 100%.',
  real_capacity: 'Sem capacidade nominal: usei a capacidade real das máquinas como ritmo ideal.',
  over_capacity: 'Produziu mais que a capacidade nominal: a performance ficou em 100%. Reveja a capacidade cadastrada.',
  manual_report: 'O dia veio do relatório manual: paradas e reprovas foram buscadas nos registros do sistema.',
  running: 'Turno em andamento: conta só o tempo que já passou.',
});
export const OEE_REASONS = Object.freeze({
  unavailable: 'A consulta de produção, metas ou calendário ainda não foi confirmada.',
  calendar: 'Dia ou turno sem trabalho no calendário.',
  no_production: 'Sem produção lançada neste turno.',
  measurement: 'A coleta ainda não informa metros ou chapas para esta capacidade.',
  capacity: 'Falta a capacidade nominal da célula ou das máquinas neste turno.',
  time: 'Faltam as horas deste turno em Capacidade > Configurar > Turnos.',
  downtime: 'As paradas registradas passam do tempo do turno. Confira horários repetidos.',
  invalid: 'Há quantidades negativas ou inválidas.',
  unit: 'Há reprovas em peças e a produção está em outra unidade, sem a contagem de peças.',
});

/** Dia e turno em que um registro com hora aconteceu. Depois da meia-noite, o 3º turno é do dia anterior. */
export function shiftOfInstant(instant) {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  const shift = currentShiftName(date), window = shiftWindows()[shift], { hours } = localClock(date);
  const day = (value) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(value);
  return { shift, date: window && window.end > 24 && hours < window.end - 24 ? day(new Date(date.getTime() - 86400000)) : day(date) };
}

/** Minutos de uma parada. Parada aberta não tem duração: entra só na lista do que falta encerrar. */
export const stopMinutes = (stop) => Math.max(0, num(stop.duration_minutes) || num(stop.downtime) || 0);
/** Cada peça reprovada na Coleta abre junto uma ocorrência sem duração; ela não é parada de máquina. */
export const isOpenStop = (stop) => stopMinutes(stop) === 0 && String(stop.status || '').toLowerCase() === 'open' && !stop.piece_id && !stop.stage_reading_id;

function plannedShiftMinutes(cell, shift) {
  const hours = num(cell?.shift_hours !== undefined ? cell.shift_hours?.[`shift${shiftIndex(shift)}`] : cell?.[`hoursShift${shiftIndex(shift)}`]);
  return hours > 0 ? hours * 60 : null;
}

/** Ritmo ideal do turno na célula. Em paralelo as máquinas somam; em sequência manda a mais lenta.
 * Duas ou mais máquinas com produção própria no turno estão em paralelo, e contam só as que rodaram. */
function idealCapacity({ bucket, cell, goals, rows }) {
  const running = new Set(rows.filter((row) => row.machine_id && Number(row.produced) > 0).map((row) => row.machine_id));
  const own = goals.filter((goal) => cellKeyOf(goal.cell_name) === cellKeyOf(bucket.cell) && sameShift(goal.shift, bucket.shift)
    && normalizeProductionUnit(goal.metric_unit) === bucket.metric_unit && goal.machine?.active !== false && goal.active !== false
    && (!running.size || running.has(goal.machine_id)));
  const parallel = cell?.goal_mode === 'machines' || running.size > 1;
  const join = (field) => {
    const values = own.map((goal) => num(goal[field])).filter((value) => value > 0);
    if (!values.length || (parallel && values.length < own.length)) return null;
    return parallel ? values.reduce((sum, value) => sum + value, 0) : Math.min(...values);
  };
  const nominal = join('nominal_capacity'), real = join('capacity'), registered = num(bucket.capacity) > 0 ? num(bucket.capacity) : null;
  // A meta montada pela soma das máquinas traz a capacidade real delas; não é a nominal da célula.
  const fromCell = registered !== null && Math.abs(registered - (total(own, 'capacity') || -1)) < 0.01 ? null : registered;
  const order = parallel ? [[nominal, 'machines'], [fromCell, 'cell']] : [[fromCell, 'cell'], [nominal, 'machines']];
  const [value, source] = [...order, [real ?? registered, 'real']].find(([candidate]) => candidate > 0) || [null, null];
  return { value, source };
}

/** Parte do turno que já passou: 1 em dia encerrado, 0 antes de começar. */
function elapsedShare(date, shift, now) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(now);
  if (date < today) return 1;
  if (date > today) return 0;
  const clock = shiftClock(Object.keys(shiftWindows()).find((name) => sameShift(name, shift)), { now });
  return clock ? Math.min(1, Math.max(0, clock.fraction)) : 1;
}

function piecesOf(row) {
  if (row.metric_unit === 'pieces') return num(row.produced);
  return num(row.pieces_quantity) > 0 ? num(row.pieces_quantity) : null;
}

function rate({ planned, downtime, capacity, produced, quality }) {
  const operating = Math.max(0, planned - downtime);
  const paced = capacity > 0 ? produced / capacity * planned : null;
  const ideal = paced === null ? null : Math.min(paced, operating);
  const good = ideal === null || quality === null ? null : ideal * quality;
  return { plannedMinutes: planned, downtimeMinutes: downtime, operatingMinutes: operating, idealMinutes: ideal, idealGoodMinutes: good, overCapacity: paced !== null && paced > operating + 0.01,
    availability: percent(operating, planned), performance: ideal === null ? null : percent(ideal, operating), quality: quality === null ? null : quality * 100, oee: good === null ? null : percent(good, planned) };
}

/** Junta grupos pelo tempo: célula grande pesa mais que pequena, e unidades diferentes nunca se somam. */
export function summarizeOeeGroups(groups) {
  const valid = groups.filter((group) => group.available), counted = groups.filter((group) => !group.ignored);
  const sums = Object.fromEntries(['plannedMinutes', 'downtimeMinutes', 'operatingMinutes', 'idealMinutes', 'idealGoodMinutes'].map((field) => [field, total(valid, field)]));
  const has = valid.length > 0;
  const notes = [...new Set(valid.flatMap((group) => group.notes))];
  return {
    available: has, complete: has && valid.length === counted.length, estimated: valid.some((group) => group.estimated),
    oee: has ? percent(sums.idealGoodMinutes, sums.plannedMinutes) : null, availability: has ? percent(sums.operatingMinutes, sums.plannedMinutes) : null,
    performance: has ? percent(sums.idealMinutes, sums.operatingMinutes) : null, quality: has ? percent(sums.idealGoodMinutes, sums.idealMinutes) : null,
    ...sums, comparableGroups: valid.length, totalGroups: counted.length, notes, reasons: [...new Set(counted.filter((group) => !group.available).flatMap((group) => group.reasons))],
    // Para onde foi o tempo planejado; as quatro partes somam o planejado.
    losses: has ? [{ key: 'availability', label: 'Paradas', minutes: sums.downtimeMinutes }, { key: 'performance', label: 'Ritmo abaixo da capacidade', minutes: Math.max(0, sums.operatingMinutes - sums.idealMinutes) },
      { key: 'quality', label: 'Peças reprovadas', minutes: Math.max(0, sums.idealMinutes - sums.idealGoodMinutes) }] : [],
  };
}

const GROUP_FIELDS = ['cell', 'shift', 'date', 'metric_unit', 'unitLabel'];

/**
 * facts: { stops, rejects, machines, machineGoals } do período. Devolve grupos (célula, turno, dia, unidade), células, máquinas,
 * paradas por motivo e o total.
 */
export function buildOee({ analysis = {}, cells = [], facts = {}, status = 'ready', now = new Date() } = {}) {
  const registry = new Map(cells.map((cell) => [cellKeyOf(cell.name), cell]));
  const entries = analysis.entries || [], ready = status === 'ready';
  const goalsByDate = new Map();
  const goalsOn = (date) => { if (!goalsByDate.has(date)) goalsByDate.set(date, effectiveMachineGoals(facts.machineGoals || [], date)); return goalsByDate.get(date); };
  const rejects = (facts.rejects || []).filter((row) => !['cancelled', 'canceled', 'rejected'].includes(String(row.status || '').toLowerCase()) && row.origin_cell_name)
    .map((row) => ({ ...row, ...shiftOfInstant(row.created_at) }));
  const stops = facts.stops || [];
  const machinesInUse = new Map();
  for (const machine of facts.machines || []) if (machine.active !== false) machinesInUse.set(cellKeyOf(machine.cell_name), (machinesInUse.get(cellKeyOf(machine.cell_name)) || 0) + 1);
  const inScope = (row, scope) => cellKeyOf(row.cell || row.origin_cell_name) === cellKeyOf(scope.cell) && row.date === scope.date && sameShift(row.shift, scope.shift);

  const groups = (analysis.goalBuckets || []).map((bucket) => {
    const cell = registry.get(cellKeyOf(bucket.cell));
    const rows = entries.filter((row) => cellKeyOf(row.cell) === cellKeyOf(bucket.cell) && row.date === bucket.date && row.shift === bucket.shift && row.metric_unit === bucket.metric_unit);
    const reasons = [], notes = [];
    const fullPlanned = plannedShiftMinutes(cell, bucket.shift), share = elapsedShare(bucket.date, bucket.shift, now);
    const planned = fullPlanned === null ? null : fullPlanned * share;
    const { value: fullCapacity, source } = idealCapacity({ bucket, cell, goals: goalsOn(bucket.date), rows });
    const capacity = fullCapacity === null ? null : fullCapacity * share;
    const outside = ['non_workday', 'unplanned'].includes(bucket.status);
    if (!ready || bucket.unavailable) reasons.push(OEE_REASONS.unavailable);
    if (outside) reasons.push(OEE_REASONS.calendar);
    if (!rows.length) reasons.push(bucket.measurementPending ? OEE_REASONS.measurement : OEE_REASONS.no_production);
    else if (bucket.measurementPending) reasons.push(OEE_REASONS.measurement);
    if (!(capacity > 0) && !outside) reasons.push(OEE_REASONS.capacity);
    if (!(planned > 0)) reasons.push(OEE_REASONS.time);
    if (rows.some((row) => ['produced', 'scrap', 'downtime'].some((field) => num(row[field]) !== null && num(row[field]) < 0))) reasons.push(OEE_REASONS.invalid);

    const produced = total(rows, 'produced'), manual = rows.some((row) => row.source === 'manual_daily_report');
    // Parada de uma máquina pesa a parte dela na célula; parada da célula inteira pesa tudo.
    const machines = Math.max(1, machinesInUse.get(cellKeyOf(bucket.cell)) || new Set(goalsOn(bucket.date).filter((goal) => cellKeyOf(goal.cell_name) === cellKeyOf(bucket.cell) && sameShift(goal.shift, bucket.shift)).map((goal) => goal.machine_id)).size);
    const groupStops = stops.filter((stop) => inScope(stop, bucket) && stopMinutes(stop) > 0);
    const registered = groupStops.reduce((sum, stop) => sum + stopMinutes(stop) / (stop.machine_id ? machines : 1), 0);
    // O apontamento e a ocorrência podem contar a mesma parada: vale a maior das duas somas, nunca as duas.
    const downtime = Math.max(registered, total(rows, 'downtime'));
    if (planned > 0 && downtime > planned) reasons.push(OEE_REASONS.downtime);
    const rejectedPieces = new Set(rejects.filter((row) => inScope(row, bucket)).map((row) => row.original_piece_id || row.id)).size;
    const rejected = Math.max(rejectedPieces, total(rows, 'scrap'));
    const pieceCounts = rows.map(piecesOf), pieces = pieceCounts.every((value) => value !== null) ? pieceCounts.reduce((sum, value) => sum + value, 0) : null;
    // Refugo do apontamento vem separado do produzido bom; reprova da Coleta também não é somada ao produzido.
    let quality = 1;
    if (rejected > 0) {
      if (pieces === null || !(pieces + rejected > 0)) { quality = null; reasons.push(OEE_REASONS.unit); }
      else quality = pieces / (pieces + rejected);
    }
    const made = rejected > 0 && quality > 0 ? produced / quality : produced;
    const available = reasons.length === 0;
    const values = available ? rate({ planned, downtime, capacity, produced: made, quality }) : { plannedMinutes: planned, downtimeMinutes: downtime, operatingMinutes: null, idealMinutes: null, idealGoodMinutes: null, availability: null, performance: null, quality: null, oee: null };
    if (available) {
      if (!(downtime > 0)) notes.push(OEE_NOTES.no_stops);
      if (!(rejected > 0)) notes.push(OEE_NOTES.no_rejects);
      if (source === 'real') notes.push(OEE_NOTES.real_capacity);
      if (values.overCapacity) notes.push(OEE_NOTES.over_capacity);
      if (manual) notes.push(OEE_NOTES.manual_report);
      if (share < 1) notes.push(OEE_NOTES.running);
    }
    return { key: GROUP_FIELDS.map((field) => bucket[field]).join('|'), ...Object.fromEntries(GROUP_FIELDS.map((field) => [field, bucket[field]])), sector_id: bucket.sector_id, status: bucket.status, target: bucket.target,
      available, reasons: [...new Set(reasons)], notes, estimated: available && (!(downtime > 0) || source === 'real' || values.overCapacity === true),
      // Turno que não ia rodar, ou que ainda não começou, não é falta de base.
      ignored: outside || (share === 0 && !rows.length) || (!rows.length && !(fullPlanned > 0)),
      capacity: fullCapacity, capacitySource: source, produced, rejected, stops: groupStops.length, running: share > 0 && share < 1, ...values };
  });

  const byCell = new Map();
  for (const group of groups) { const id = cellKeyOf(group.cell); if (!byCell.has(id)) byCell.set(id, []); byCell.get(id).push(group); }
  const cellRows = [...byCell.values()].filter((list) => list.some((group) => !group.ignored)).map((list) => ({ cell: list[0].cell, groups: list, produced: total(list, 'produced'), rejected: total(list, 'rejected'), ...summarizeOeeGroups(list) }))
    .sort((a, b) => (a.oee ?? Infinity) - (b.oee ?? Infinity) || a.cell.localeCompare(b.cell, 'pt-BR'));

  const reasons = new Map();
  for (const stop of stops) {
    const minutes = stopMinutes(stop);
    if (!minutes) continue;
    const label = String(stop.reason || 'Sem motivo informado').trim(), row = reasons.get(label) || { reason: label, minutes: 0, count: 0, cells: new Set() };
    row.minutes += minutes; row.count += 1; row.cells.add(String(stop.cell || '').trim()); reasons.set(label, row);
  }
  return { overall: summarizeOeeGroups(groups), groups, cells: cellRows, machines: machineRows({ entries, stops, goalsOn, registry, now, ready }),
    stopsByReason: [...reasons.values()].map((row) => ({ ...row, cells: [...row.cells].filter(Boolean) })).sort((a, b) => b.minutes - a.minutes), openStops: stops.filter(isOpenStop).length };
}

/** Por máquina: só onde há lançamento com a máquina informada e capacidade nominal. A reprova não diz a máquina, então a qualidade fica de fora. */
function machineRows({ entries, stops, goalsOn, registry, now, ready }) {
  if (!ready) return [];
  const rows = new Map();
  for (const entry of entries) {
    if (!entry.machine_id) continue;
    const id = `${entry.machine_id}|${entry.date}|${shiftIndex(entry.shift)}`;
    const row = rows.get(id) || { machine_id: entry.machine_id, name: entry.machine_name, cell: entry.cell, date: entry.date, shift: entry.shift, unit: entry.metric_unit, produced: 0 };
    if (entry.metric_unit === row.unit) row.produced += Number(entry.produced) || 0;
    rows.set(id, row);
  }
  const machines = new Map();
  for (const row of rows.values()) {
    const goal = goalsOn(row.date).find((item) => item.machine_id === row.machine_id && sameShift(item.shift, row.shift) && normalizeProductionUnit(item.metric_unit) === row.unit);
    const capacity = num(goal?.nominal_capacity) || num(goal?.capacity), full = plannedShiftMinutes(registry.get(cellKeyOf(row.cell)), row.shift), share = elapsedShare(row.date, row.shift, now);
    if (!(capacity > 0) || !(full > 0) || !(share > 0)) continue;
    const downtime = Math.min(full * share, stops.filter((stop) => stop.machine_id === row.machine_id && stop.date === row.date && sameShift(stop.shift, row.shift)).reduce((sum, stop) => sum + stopMinutes(stop), 0));
    const values = rate({ planned: full * share, downtime, capacity: capacity * share, produced: row.produced, quality: 1 });
    const list = machines.get(row.machine_id) || { machine_id: row.machine_id, name: goal.machine?.name || row.name, cell: row.cell, unit: row.unit, produced: 0, groups: [] };
    list.produced += row.produced;
    list.groups.push({ ...values, available: true, notes: [], reasons: [], estimated: !(num(goal?.nominal_capacity) > 0) });
    machines.set(row.machine_id, list);
  }
  return [...machines.values()].map(({ groups, ...row }) => { const { availability, performance, oee, downtimeMinutes, estimated } = summarizeOeeGroups(groups); return { ...row, availability, performance, oee, downtimeMinutes, estimated, shifts: groups.length }; })
    .sort((a, b) => (a.oee ?? Infinity) - (b.oee ?? Infinity));
}

export const OEE_METHOD = Object.freeze([
  'OEE = disponibilidade × performance × qualidade. É a parte do tempo planejado que virou peça boa no ritmo da capacidade nominal.',
  'O tempo planejado são as horas produtivas do turno em Capacidade > Configurar > Turnos, já sem refeição e DS/DQ. Turno em andamento conta só o que já passou.',
  'As paradas vêm da Coleta e de Ocorrências. Parada de uma máquina pesa a parte dela na célula. Se o apontamento também informou parada, vale a maior das duas somas.',
  'O ritmo ideal é a capacidade nominal: máquinas em paralelo somam as que rodaram; em sequência vale a da célula ou a da máquina mais lenta. A meta de produção nunca entra na conta.',
  'As peças reprovadas vêm da Reposição, pela célula de origem, e do refugo apontado. Vale o maior dos dois.',
  'Células são juntadas pelo tempo, nunca somando unidades diferentes.',
]);
