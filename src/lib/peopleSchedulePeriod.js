// Jornada por período: transforma um modelo (período, dias da semana, turno e horários)
// em uma jornada por colaborador e por dia, no mesmo formato do cadastro manual.
// Quem já tem jornada no dia, está fora da alocação ou do vínculo fica de fora, com o motivo.
import { planningShiftKey, planningShiftLabel } from '@/lib/peopleAllocationPlanning';
import { zonedDateTimeToInstant } from '@/lib/peopleCapacityDomain';
import { SHIFT_WINDOWS } from '@/lib/shiftClock';

export const PERIOD_TIMEZONE = 'America/Sao_Paulo';
export const MAX_PERIOD_DAYS = 62;
export const MAX_SHIFT_MINUTES = 16 * 60;
export const BATCH_SIZE = 100;
export const SCHEDULE_SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
/** Segunda a domingo, com o número do dia da semana do JavaScript (domingo = 0). */
export const WEEKDAYS = [[1, 'Seg', 'segunda'], [2, 'Ter', 'terça'], [3, 'Qua', 'quarta'], [4, 'Qui', 'quinta'], [5, 'Sex', 'sexta'], [6, 'Sáb', 'sábado'], [0, 'Dom', 'domingo']];
export const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5];

export const SKIP_REASONS = {
  existing: 'Já tem jornada neste dia',
  no_allocation: 'Sem alocação neste turno na data',
  ambiguous: 'Alocado em mais de uma célula no turno · cadastre à mão',
  no_cell: 'Alocação sem célula',
  before_admission: 'Antes da admissão',
  after_termination: 'Depois do desligamento',
  calendar: 'Feriado ou folga no calendário',
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clockMinutes = (value) => {
  const match = TIME.exec(String(value || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const clockLabel = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const addDays = (date, days) => {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
const fraction = (row) => {
  const value = Number(row.allocation_fraction);
  return Number.isFinite(value) && value > 0 ? value : 1;
};
const activeOn = (row, date) => (!row.valid_from || row.valid_from <= date) && (!row.valid_until || row.valid_until >= date);
const overlaps = (row, from, to) => (!row.valid_from || row.valid_from <= to) && (!row.valid_until || row.valid_until >= from);
const closedEmployment = (employment) => ['terminated', 'cancelled'].includes(employment?.status);
const instant = (date, minutes) => zonedDateTimeToInstant({ date, time: clockLabel(minutes), timeZone: PERIOD_TIMEZONE });
const localClock = (value) => {
  if (!value) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: PERIOD_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(value)).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${parts.hour}:${parts.minute}`;
};
const personName = (data, employment) => data.employees?.find((row) => row.id === employment?.employee_id)?.name || 'Colaborador';

/** Datas do período que caem nos dias da semana escolhidos. */
export function periodDates(from, to, weekdays) {
  if (!DATE.test(from || '') || !DATE.test(to || '') || to < from) return [];
  const wanted = new Set(weekdays);
  const dates = [];
  for (let date = from; date <= to; date = addDays(date, 1))
    if (wanted.has(weekday(date))) dates.push(date);
  return dates;
}

/** Minutos de trabalho da jornada (saída - entrada - pausa); null quando o horário é inválido. */
export function shiftTemplate({ start, end, breakStart = '', breakEnd = '' }) {
  const startMin = clockMinutes(start);
  const endMin = clockMinutes(end);
  if (startMin == null || endMin == null) return { error: 'Informe a entrada e a saída no formato hh:mm.' };
  if (startMin === endMin) return { error: 'A saída precisa ser diferente da entrada.' };
  const duration = endMin > startMin ? endMin - startMin : endMin + 1440 - startMin;
  if (duration > MAX_SHIFT_MINUTES) return { error: 'A jornada passa de 16 horas. Confira a entrada e a saída.' };
  if (Boolean(breakStart) !== Boolean(breakEnd)) return { error: 'Informe o início e o fim da pausa, ou deixe os dois em branco.' };
  let pause = null;
  if (breakStart) {
    const bs = clockMinutes(breakStart);
    const be = clockMinutes(breakEnd);
    if (bs == null || be == null) return { error: 'Informe a pausa no formato hh:mm.' };
    const relative = (minutes) => (minutes >= startMin ? minutes - startMin : minutes + 1440 - startMin);
    const from = relative(bs);
    const to = relative(be);
    if (!(from < to && to <= duration)) return { error: 'A pausa precisa ficar dentro da jornada.' };
    pause = { from, to };
  }
  return { startMin, duration, pause, work: duration - (pause ? pause.to - pause.from : 0) };
}

/** Código do turno na Capacidade (T1, T2, T3) para o turno da alocação (1º, 2º, 3º Turno). */
const capacityCode = (shift) => {
  const key = planningShiftKey(shift);
  return /^[123]$/.test(key) ? `T${key}` : null;
};

/**
 * Turno configurado em Capacidade → Configurar → Turnos: entrada, saída, dias da semana e pausa.
 * A Capacidade guarda só a duração da pausa. Turno no horário oficial com a pausa da refeição
 * oficial usa o horário dela (almoço, jantar ou ceia); senão a pausa entra no meio do turno.
 * O líder pode ajustar.
 */
export function capacityShiftTemplate(templates, shift) {
  const code = capacityCode(shift);
  const template = (templates || []).find((row) => row.code === code && row.active !== false);
  if (!template) return null;
  const start = String(template.starts || '').slice(0, 5);
  const end = String(template.ends || '').slice(0, 5);
  const startMin = clockMinutes(start);
  const endMin = clockMinutes(end);
  if (startMin == null || endMin == null || startMin === endMin) return null;
  const span = endMin > startMin ? endMin - startMin : endMin + 1440 - startMin;
  // Só a refeição é intervalo da jornada; DS e DQ é tempo trabalhado (fora da produção, não da jornada).
  const pause = Math.round((template.breaks || []).filter((row) => row?.kind !== 'ds_dq').reduce((total, row) => total + Number(row?.minutes || 0), 0));
  let breakStart = '';
  let breakEnd = '';
  const official = SHIFT_WINDOWS[`${code.slice(1)}º Turno`];
  const meal = official?.breaks?.find((row) => row.label !== 'DS e DQ');
  const officialMeal = official && meal && start === clockLabel(official.start * 60) && end === clockLabel(official.end * 60)
    && Math.round((meal.end - meal.start) * 60) === pause;
  if (officialMeal) {
    breakStart = clockLabel(Math.round(meal.start * 60) % 1440);
    breakEnd = clockLabel(Math.round(meal.end * 60) % 1440);
  } else if (pause > 0 && pause < span) {
    const offset = Math.round((span - pause) / 2 / 15) * 15;
    breakStart = clockLabel((startMin + offset) % 1440);
    breakEnd = clockLabel((startMin + offset + pause) % 1440);
  }
  const weekdays = (template.weekdays || []).map((day) => Number(day) % 7).filter((day) => day >= 0 && day <= 6);
  return { start, end, breakStart, breakEnd, pauseMinutes: pause, weekdays: weekdays.length ? [...new Set(weekdays)] : null, code };
}

/**
 * Horário sugerido para o turno: primeiro o turno configurado na Capacidade; sem ele, o mais comum
 * entre as jornadas já cadastradas; por último o padrão do turno.
 */
export function suggestShiftTimes(data, shift, templates = []) {
  const capacity = capacityShiftTemplate(templates, shift);
  if (capacity) {
    return { start: capacity.start, end: capacity.end, breakStart: capacity.breakStart, breakEnd: capacity.breakEnd,
      weekdays: capacity.weekdays || DEFAULT_WEEKDAYS, source: 'capacidade', code: capacity.code, pauseMinutes: capacity.pauseMinutes };
  }
  const key = planningShiftKey(shift);
  const counts = new Map();
  for (const row of data?.schedules || []) {
    if (planningShiftKey(row.shift) !== key || !row.starts_at || !row.ends_at) continue;
    const pause = (row.break_intervals || [])[0];
    const value = [localClock(row.starts_at), localClock(row.ends_at), localClock(pause?.starts_at ?? pause?.start), localClock(pause?.ends_at ?? pause?.end)].join('|');
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (best) {
    const [start, end, breakStart, breakEnd] = best[0].split('|');
    return { start, end, breakStart, breakEnd, weekdays: DEFAULT_WEEKDAYS, source: 'cadastro' };
  }
  // Jornada oficial do turno, com a refeição (almoço, jantar ou ceia) como intervalo.
  const window = SHIFT_WINDOWS[planningShiftLabel(shift)] || SHIFT_WINDOWS['1º Turno'];
  const meal = (window.breaks || []).find((pause) => pause.label !== 'DS e DQ');
  return { start: clockLabel(window.start * 60), end: clockLabel(window.end * 60), breakStart: meal ? clockLabel(meal.start * 60) : '',
    breakEnd: meal ? clockLabel(meal.end * 60) : '', weekdays: DEFAULT_WEEKDAYS, source: 'padrao' };
}

/** Colaboradores alocados no turno durante o período, com quantos dias ainda estão sem jornada. */
export function shiftCandidates(data, { from, to, shift, weekdays = DEFAULT_WEEKDAYS, respectCalendar = true }) {
  const key = planningShiftKey(shift);
  const dates = periodDates(from, to, weekdays);
  const byEmployment = new Map();
  for (const allocation of data?.allocations || []) {
    if (planningShiftKey(allocation.shift) !== key || !overlaps(allocation, from, to)) continue;
    const employment = data.employments?.find((row) => row.id === allocation.employment_id);
    if (!employment || closedEmployment(employment)) continue;
    const entry = byEmployment.get(employment.id) || { employment_id: employment.id, employee_id: employment.employee_id, employment, name: personName(data, employment), cells: new Set(), allocations: [] };
    entry.cells.add(allocation.cell_name || data.cells?.find((cell) => cell.id === allocation.cell_id)?.name || 'Célula pendente');
    entry.allocations.push(allocation);
    byEmployment.set(employment.id, entry);
  }
  const scheduled = new Map();
  for (const row of data?.schedules || []) {
    if (!scheduled.has(row.employee_id)) scheduled.set(row.employee_id, new Set());
    scheduled.get(row.employee_id).add(row.work_date);
  }
  return [...byEmployment.values()].map((entry) => {
    const allocatedDates = dates.filter((date) => entry.allocations.some((allocation) => activeOn(allocation, date)) &&
      !(respectCalendar && calendarOff(data, entry.employment, date)));
    const missing = allocatedDates.filter((date) => !scheduled.get(entry.employee_id)?.has(date)).length;
    return { employment_id: entry.employment_id, employee_id: entry.employee_id, name: entry.name, cells: [...entry.cells].sort(), allocated_days: allocatedDates.length, missing_days: missing };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

function chooseAllocation(data, employmentId, key, date) {
  const options = (data.allocations || [])
    .filter((row) => row.employment_id === employmentId && planningShiftKey(row.shift) === key && activeOn(row, date))
    .sort((a, b) => fraction(b) - fraction(a) || Number(!!a.machine_id) - Number(!!b.machine_id) || String(a.id).localeCompare(String(b.id)));
  if (!options.length) return { reason: 'no_allocation' };
  const [first, second] = options;
  if (second && second.cell_id !== first.cell_id && fraction(second) === fraction(first)) return { reason: 'ambiguous' };
  if (!first.cell_id) return { reason: 'no_cell' };
  return { allocation: first };
}

function calendarOff(data, employment, date) {
  const calendar = data.calendars?.find((row) => row.id === employment?.calendar_id && row.validation_status === 'validated');
  const day = calendar?.days?.find((row) => row.date === date);
  return !!day && (day.is_workday === false || (day.holiday === true && day.is_workday !== true));
}

/** Se algum vínculo selecionado usa um calendário validado (feriados e folgas). */
export const hasValidatedCalendar = (data, employmentIds) => employmentIds.some((id) => {
  const employment = data?.employments?.find((row) => row.id === id);
  return data?.calendars?.some((row) => row.id === employment?.calendar_id && row.validation_status === 'validated');
});

/**
 * Plano de jornadas. form: { from, to, weekdays, shift, start, end, breakStart, breakEnd, employmentIds, respectCalendar }.
 * Devolve { error, days: [{ date, records }], skipped: [{ employment_id, name, reason, label, dates }], totals }.
 */
export function buildSchedulePeriodPlan(data, form) {
  const empty = (error) => ({ error, days: [], skipped: [], totals: { records: 0, people: 0, days: 0, minutes: 0 } });
  const { from, to, weekdays = [], shift, employmentIds = [], respectCalendar = true } = form || {};
  if (!DATE.test(from || '') || !DATE.test(to || '')) return empty('Informe a data inicial e a final.');
  if (to < from) return empty('A data final precisa ser igual ou posterior à inicial.');
  if (daysBetween(from, to) > MAX_PERIOD_DAYS) return empty(`Escolha um período de até ${MAX_PERIOD_DAYS} dias por vez.`);
  if (!weekdays.length) return empty('Marque pelo menos um dia da semana.');
  if (!SCHEDULE_SHIFTS.includes(planningShiftLabel(shift))) return empty('Escolha o turno.');
  const template = shiftTemplate(form);
  if (template.error) return empty(template.error);
  if (!employmentIds.length) return empty('Selecione pelo menos um colaborador.');

  const key = planningShiftKey(shift);
  const dates = periodDates(from, to, weekdays);
  const schedulesByEmployee = new Map();
  for (const row of data?.schedules || []) {
    if (!schedulesByEmployee.has(row.employee_id)) schedulesByEmployee.set(row.employee_id, []);
    schedulesByEmployee.get(row.employee_id).push(row);
  }
  const skippedMap = new Map();
  const skip = (employment, reason, date) => {
    const id = `${employment.id}|${reason}`;
    if (!skippedMap.has(id)) skippedMap.set(id, { employment_id: employment.id, name: personName(data, employment), reason, label: SKIP_REASONS[reason], dates: [] });
    skippedMap.get(id).dates.push(date);
  };
  const days = [];
  for (const date of dates) {
    const startsAt = instant(date, template.startMin);
    const endMinutes = template.startMin + template.duration;
    const endsAt = instant(addDays(date, Math.floor(endMinutes / 1440)), endMinutes % 1440);
    const pause = template.pause && (() => {
      const begin = template.startMin + template.pause.from;
      const finish = template.startMin + template.pause.to;
      return { starts_at: instant(addDays(date, Math.floor(begin / 1440)), begin % 1440), ends_at: instant(addDays(date, Math.floor(finish / 1440)), finish % 1440) };
    })();
    const records = [];
    for (const employmentId of employmentIds) {
      const employment = data?.employments?.find((row) => row.id === employmentId);
      if (!employment || closedEmployment(employment)) continue;
      if (employment.admission_date && date < employment.admission_date) { skip(employment, 'before_admission', date); continue; }
      if (employment.termination_date && addDays(date, Math.floor(endMinutes / 1440)) > employment.termination_date) { skip(employment, 'after_termination', date); continue; }
      if (respectCalendar && calendarOff(data, employment, date)) { skip(employment, 'calendar', date); continue; }
      const existing = (schedulesByEmployee.get(employment.employee_id) || []).some((row) =>
        row.work_date === date || (Date.parse(row.starts_at) < Date.parse(endsAt) && Date.parse(row.ends_at) > Date.parse(startsAt)));
      if (existing) { skip(employment, 'existing', date); continue; }
      const choice = chooseAllocation(data, employment.id, key, date);
      if (!choice.allocation) { skip(employment, choice.reason, date); continue; }
      records.push({
        employment_id: employment.id,
        allocation_id: choice.allocation.id,
        work_date: date,
        cell_id: choice.allocation.cell_id,
        shift: planningShiftLabel(choice.allocation.shift),
        starts_at: startsAt,
        ends_at: endsAt,
        break_minutes: pause ? template.pause.to - template.pause.from : 0,
        break_intervals: pause ? [pause] : [],
      });
    }
    if (records.length) days.push({ date, records });
  }
  const recordsCount = days.reduce((total, day) => total + day.records.length, 0);
  const people = new Set(days.flatMap((day) => day.records.map((row) => row.employment_id))).size;
  const skipped = [...skippedMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.label.localeCompare(b.label, 'pt-BR'));
  return {
    error: null,
    days,
    skipped,
    template,
    totals: { records: recordsCount, people, days: days.length, minutes: recordsCount * template.work },
  };
}

/** Lotes de envio: um por dia (o servidor aceita um registro por colaborador em cada lote), até 100 por lote. */
export function scheduleBatches(plan) {
  return plan.days.flatMap((day) => {
    const batches = [];
    for (let index = 0; index < day.records.length; index += BATCH_SIZE)
      batches.push({ id: `${day.date}#${index / BATCH_SIZE}`, date: day.date, records: day.records.slice(index, index + BATCH_SIZE) });
    return batches;
  });
}

/** Identificador estável do lote: reenviar o mesmo lote não duplica as jornadas. */
export async function batchRequestId(sectorId, records) {
  const text = ['jornada_periodo', sectorId, ...records.map((row) => [row.employment_id, row.allocation_id, row.starts_at, row.ends_at, row.break_minutes].join('/'))].join('|');
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const formatWorkMinutes = (minutes) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h${String(rest).padStart(2, '0')}` : `${hours}h`;
};
