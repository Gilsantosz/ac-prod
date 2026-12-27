// Jornadas a partir do cartão de ponto: cada dia de trabalho do cartão tem o código de horário,
// e o cabeçalho traz as batidas previstas desse código (entrada, intervalo e saída). Com isso o
// LeoFlow ganha a jornada prevista de cada pessoa em cada dia — a base das horas previstas e da
// taxa de absenteísmo. Folga, DSR, feriado e férias não viram jornada.
import { planningShiftLabel } from '@/lib/peopleAllocationPlanning';
import { zonedDateTimeToInstant } from '@/lib/peopleCapacityDomain';
import { employmentFor, matchEmployee } from './timecardLaunch';

const TIMEZONE = 'America/Sao_Paulo';
const MAX_MINUTES = 16 * 60;
const minutesOf = (value) => {
  const [hours, minutes] = String(value).split(':').map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : null;
};
const clock = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const addDays = (date, days) => {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const instant = (date, minutes) => zonedDateTimeToInstant({ date: addDays(date, Math.floor(minutes / 1440)), time: clock(minutes % 1440), timeZone: TIMEZONE });
const fraction = (row) => {
  const value = Number(row.allocation_fraction);
  return Number.isFinite(value) && value > 0 ? value : 1;
};

export const SCHEDULE_SKIP_REASONS = {
  no_person: 'Sem cadastro no LeoFlow',
  ignored: 'Deixado de fora',
  no_employment: 'Sem vínculo na data',
  no_allocation: 'Sem alocação (célula e turno) na data',
  ambiguous: 'Alocado em mais de uma célula · cadastre à mão',
  invalid_schedule: 'Horário do cartão não reconhecido',
};

/**
 * Batidas previstas do código de horário ("14:30 18:30 19:30 22:30") → entrada, duração e pausas,
 * em minutos a partir da entrada. Turno que passa da meia-noite segue no dia seguinte.
 */
export function scheduleFromTimes(times) {
  if (!Array.isArray(times) || times.length < 2 || times.length % 2) return null;
  const marks = times.map(minutesOf);
  if (marks.some((value) => value == null)) return null;
  const relative = [0];
  let previous = marks[0];
  for (const mark of marks.slice(1)) {
    let value = mark;
    while (value <= previous) value += 1440;
    relative.push(value - marks[0]);
    previous = value;
  }
  const duration = relative[relative.length - 1];
  if (duration <= 0 || duration > MAX_MINUTES) return null;
  const breaks = [];
  for (let index = 1; index + 1 < relative.length - 1; index += 2) breaks.push({ from: relative[index], to: relative[index + 1] });
  return { startMin: marks[0], duration, breaks, work: duration - breaks.reduce((total, row) => total + row.to - row.from, 0) };
}

function allocationOn(allocations, employmentId, date) {
  const options = (allocations || [])
    .filter((row) => row.employment_id === employmentId && (!row.valid_from || row.valid_from <= date) && (!row.valid_until || row.valid_until >= date))
    .sort((a, b) => fraction(b) - fraction(a) || Number(!!a.machine_id) - Number(!!b.machine_id) || String(a.id).localeCompare(String(b.id)));
  if (!options.length) return { reason: 'no_allocation' };
  const [first, second] = options;
  if (second && second.cell_id !== first.cell_id && fraction(second) === fraction(first)) return { reason: 'ambiguous' };
  if (!first.cell_id) return { reason: 'no_allocation' };
  return { allocation: first };
}

/**
 * Plano de jornadas do período do cartão.
 * summary: resumo do período (summarizeTimecards); data: base do LeoFlow do período do cartão.
 * links: cadastro escolhido à mão no lançamento (id do cartão → id do colaborador; '' = não lançar).
 */
export function buildTimecardSchedulePlan(summary, data = {}, { links = {} } = {}) {
  const schedulesByEmployee = new Map();
  for (const row of data.schedules || []) {
    if (!schedulesByEmployee.has(row.employee_id)) schedulesByEmployee.set(row.employee_id, []);
    schedulesByEmployee.get(row.employee_id).push(row);
  }
  const byDate = new Map();
  const planned = new Set();
  const people = [];
  for (const person of summary?.people || []) {
    if (person.kind === 'bank') continue;
    const linked = links[person.id];
    const chosen = linked ? (data.employees || []).find((row) => row.id === linked) : null;
    const match = linked === '' ? null : chosen ? { employee: chosen, by: 'manual' } : matchEmployee(person, data.employees || []);
    const entry = { card_id: person.id, name: person.name, code: person.code, employee_id: match?.employee?.id || null, employee_name: match?.employee?.name || null,
      match_by: match?.by || null, workdays: 0, planned: 0, existing: 0, minutes: 0, places: new Set(), skipped: {} };
    const skip = (reason, count = 1) => { entry.skipped[reason] = (entry.skipped[reason] || 0) + count; };
    const workdays = (person.days || []).filter((day) => day.date && day.expected_minutes != null && person.schedules?.[day.code]);
    entry.workdays = workdays.length;
    if (!match?.employee) {
      skip(linked === '' ? 'ignored' : 'no_person', workdays.length);
      people.push({ ...entry, places: [], status: linked === '' ? 'ignored' : 'no_person' });
      continue;
    }
    const employeeId = match.employee.id;
    for (const day of workdays) {
      const template = scheduleFromTimes(person.schedules[day.code]);
      if (!template) { skip('invalid_schedule'); continue; }
      const startsAt = instant(day.date, template.startMin);
      const endsAt = instant(day.date, template.startMin + template.duration);
      const existing = (schedulesByEmployee.get(employeeId) || []).some((row) => row.work_date === day.date
        || (Date.parse(row.starts_at) < Date.parse(endsAt) && Date.parse(row.ends_at) > Date.parse(startsAt)));
      if (existing) { entry.existing += 1; continue; }
      const employment = employmentFor(employeeId, day.date, data.employments || []);
      if (!employment) { skip('no_employment'); continue; }
      const key = `${employment.id}|${day.date}`;
      if (planned.has(key)) continue;
      const choice = allocationOn(data.allocations, employment.id, day.date);
      if (!choice.allocation) { skip(choice.reason); continue; }
      const allocation = choice.allocation;
      const intervals = template.breaks.map((row) => ({ starts_at: instant(day.date, template.startMin + row.from), ends_at: instant(day.date, template.startMin + row.to) }));
      const record = {
        employment_id: employment.id,
        allocation_id: allocation.id,
        work_date: day.date,
        cell_id: allocation.cell_id,
        shift: planningShiftLabel(allocation.shift),
        starts_at: startsAt,
        ends_at: endsAt,
        break_minutes: template.duration - template.work,
        break_intervals: intervals,
      };
      planned.add(key);
      if (!byDate.has(day.date)) byDate.set(day.date, []);
      byDate.get(day.date).push(record);
      entry.planned += 1;
      entry.minutes += template.work;
      entry.places.add(`${allocation.cell_name || 'Célula'} · ${planningShiftLabel(allocation.shift)}`);
    }
    const reasons = Object.keys(entry.skipped);
    people.push({ ...entry, places: [...entry.places], status: entry.planned ? 'ready' : entry.existing && !reasons.length ? 'done' : reasons[0] || 'done' });
  }
  const days = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, records]) => ({ date, records }));
  const records = days.reduce((total, day) => total + day.records.length, 0);
  return {
    days,
    people: people.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    totals: {
      records,
      people: people.filter((row) => row.planned).length,
      minutes: people.reduce((total, row) => total + row.minutes, 0),
      existing: people.reduce((total, row) => total + row.existing, 0),
      skipped: people.reduce((total, row) => total + Object.values(row.skipped).reduce((sum, value) => sum + value, 0), 0),
    },
  };
}
