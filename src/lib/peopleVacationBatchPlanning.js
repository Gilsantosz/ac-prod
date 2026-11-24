import { addCivilDays, daysInclusive } from './peopleCapacityDomain';
import { validPeopleCivilDate, validPeopleDateRange } from './peopleDashboardNavigation';
import { registeredPeopleTeam } from './peopleRegisteredTeam';
import { buildPeopleControlImpact } from './peopleControlImpact';
import { vacationBalances, isAllowedVacationStart } from './vacationAcquisitivePeriods';
import { vacationDuration, vacationEnd } from './vacationSchedule';

const counted = row => ['approved', 'in_progress', 'completed'].includes(row.status);
const active = row => !['cancelled', 'rejected'].includes(row.status);
const integer = value => typeof value === 'number' && Number.isInteger(value) && value >= 0;
export const validBatchWindow = (from, to) => validPeopleDateRange(from, to, 3660);
export const periodKey = period => period.id || period.employment_id + '/' + period.acquisition_end;

export function batchWindows(from, to) {
  if (!validBatchWindow(from, to)) throw new Error('Informe um período permitido válido de até 10 anos.');
  const windows = [];
  for (let start = from; start <= to; start = addCivilDays(start, 366))
    windows.push({ from: start, to: [to, addCivilDays(start, 365)].sort()[0] });
  return windows;
}

// The server's net available balance takes precedence over a derived estimate.
// Drafts do not reserve the ledger, so subtract them exactly once.
export function batchReferences(data, employeeId, { from, to }) {
  const referenceData = { ...data, employments: (data.employments || []).map(employment =>
    (data.vacation_periods || []).some(period => period.employment_id === employment.id)
      ? { ...employment, admission_date: null } : employment) };
  return vacationBalances(referenceData, employeeId, { today: from, until: to }).map(period => {
    const drafts = (data.vacations || []).filter(row => row.employee_id === employeeId && active(row)
      && !counted(row) && row.period_id === period.id && period.id);
    const planned = drafts.reduce((sum, row) => sum + (vacationDuration(row.start_date, row.end_date) || 0) + Number(row.abono_days || 0), 0);
    const balance = period.entitlement_days === 0 ? 0 : integer(period.available_days) ? Math.max(0, Math.min(period.balance, period.available_days - planned)) : period.balance;
    const sold = (data.vacations || []).filter(row => row.employee_id === employeeId && active(row)
      && (period.id ? row.period_id === period.id : row.start_date > period.acquisition_end && row.start_date <= period.concession_end))
      .reduce((sum, row) => sum + Number(row.abono_days || 0), 0);
    return { ...period, balance, sold: Math.max(sold, Number(period.abono_days || 0)) };
  }).filter(period => validPeopleCivilDate(period.acquisition_end) && validPeopleCivilDate(period.concession_end)
    && period.acquisition_end < to && period.concession_end >= from && Number.isInteger(period.balance) && period.balance > 0);
}

export function batchAbonoOffer(reference, days) {
  const count = Number(days);
  if (!reference || !Number.isInteger(count) || count < 1 || count > 30 || !integer(reference.entitlement_days)) return 0;
  const remaining = reference.balance - count;
  const maximum = Math.max(0, Math.floor(reference.entitlement_days / 3) - (reference.sold || 0));
  return Number.isInteger(remaining) && remaining > 0 && remaining <= maximum ? remaining : 0;
}

export function batchRowIssues(data, row, window) {
  if (row.days !== '' && Number(row.days) === 0) return [];
  const errors = [];
  if (!data.employees?.some(person => person.id === row.employee_id && person.active !== false)) errors.push('Colaborador fora da equipe ativa autorizada.');
  if (!validBatchWindow(window.from, window.to)) errors.push('Confira o período permitido.');
  if (!Number.isInteger(Number(row.days)) || row.days === '' || Number(row.days) < 1 || Number(row.days) > 30)
    errors.push('Informe de 0 a 30 dias inteiros.');
  const end = vacationEnd(row.start_date, row.days);
  if (!validPeopleCivilDate(row.start_date) || !end) errors.push('Informe uma data de início válida.');
  if (row.start_date < window.from || end > window.to) errors.push('Todo o descanso deve ficar dentro do período permitido.');
  const reference = batchReferences(data, row.employee_id, window).find(period => periodKey(period) === row.period_key);
  if (!reference) errors.push('Confira o período aquisitivo e o saldo deste colaborador.');
  else {
    if (row.start_date <= reference.acquisition_end || end > reference.concession_end)
      errors.push('O descanso deve ocorrer após a aquisição e terminar até o prazo concessivo.');
    const abono = row.abono_choice === 'yes' ? batchAbonoOffer(reference, row.days) : 0;
    if (Number(row.days) + abono > reference.balance) errors.push('Os dias ultrapassam o saldo disponível.');
    if (batchAbonoOffer(reference, row.days) > 0 && !['yes', 'no'].includes(row.abono_choice))
      errors.push('Confirme se o colaborador quer vender os dias restantes.');
  }
  if (end && (data.vacations || []).some(v => active(v) && v.employee_id === row.employee_id && v.id !== row.saved_id
    && v.start_date <= end && v.end_date >= row.start_date)) errors.push('Há outras férias deste colaborador nessas datas.');
  return errors;
}

export function batchRowsToRecords(data, rows, window) {
  if (!rows.length || rows.length > 100 || new Set(rows.map(row => row.employee_id)).size !== rows.length)
    throw new Error('Selecione de 1 a 100 colaboradores diferentes.');
  const records = [];
  for (const row of rows) {
    const issues = batchRowIssues(data, row, window);
    if (issues.length) throw new Error(row.name + ': ' + issues[0]);
    if (Number(row.days) === 0) continue;
    const reference = batchReferences(data, row.employee_id, window).find(period => periodKey(period) === row.period_key);
    records.push({ employee_id: row.employee_id, employment_id: reference.employment_id, period_id: reference.id || null,
      start_date: row.start_date, end_date: vacationEnd(row.start_date, row.days),
      abono_days: row.abono_choice === 'yes' ? batchAbonoOffer(reference, row.days) : 0,
      status: 'draft', source: 'people_batch_planner' });
  }
  return records;
}

export function batchTeamImpact(data, rows, { from, to, cells = [], shifts = [] }) {
  if (!validBatchWindow(from, to)) return null;
  const proposals = rows.filter(row => row.days !== '' && Number(row.days) > 0 && vacationEnd(row.start_date, row.days))
    .map(row => ({ ...row, id: 'batch/' + row.employee_id, end_date: vacationEnd(row.start_date, row.days), status: 'draft', control_confirmed: false }));
  const afterData = { ...data, vacations: [...(data.vacations || []), ...proposals] };
  const days = [];
  for (const window of batchWindows(from, to)) {
    const filters = { ...window, cells, shifts };
    const before = buildPeopleControlImpact(data, filters);
    const after = buildPeopleControlImpact(afterData, filters);
    for (let i = 0; i < before.days.length; i++) days.push({ ...before.days[i], before: before.days[i].projected_people, after: after.days[i].projected_people });
  }
  const team = registeredPeopleTeam(data, { from, to, cells, shifts });
  const contexts = [...new Map(team.map(person => [person.cell_name + '/' + person.shift, { cell: person.cell_name, shift: person.shift }])).values()];
  const groups = contexts.map(group => {
    const filters = { cells: group.cell === 'A definir' ? cells : group.cell.split(', '), shifts: group.shift === 'A definir' ? shifts : group.shift.split(', ') };
    let before = Infinity, after = Infinity;
    for (const window of batchWindows(from, to)) {
      const a = buildPeopleControlImpact(data, { ...window, ...filters });
      const b = buildPeopleControlImpact(afterData, { ...window, ...filters });
      before = Math.min(before, ...a.days.map(d => d.projected_people));
      after = Math.min(after, ...b.days.map(d => d.projected_people));
    }
    return { ...group, before: Number.isFinite(before) ? before : null, after: Number.isFinite(after) ? after : null };
  });
  return { days, groups, before: days.length ? Math.min(...days.map(d => d.before)) : null,
    after: days.length ? Math.min(...days.map(d => d.after)) : null };
}

// Earliest concession deadlines are allocated first. Every candidate must fit
// both the permission window and the acquisition/concession reference.
export function suggestBatchVacations({ data, selected, from, to, cells = [], shifts = [], today }) {
  if (!validBatchWindow(from, to)) throw new Error('Confira o período permitido (até 10 anos).');
  if (!selected.length || selected.length > 100) throw new Error('Selecione de 1 a 100 colaboradores.');
  const team = registeredPeopleTeam(data, { from, to, cells, shifts });
  const refs = new Map(selected.map(id => [id, batchReferences(data, id, { from, to })]));
  const people = selected.map(id => team.find(p => p.id === id)).filter(Boolean).sort((a, b) =>
    (refs.get(a.id)[0]?.concession_end || '9999').localeCompare(refs.get(b.id)[0]?.concession_end || '9999') || a.name.localeCompare(b.name, 'pt-BR'));
  if (people.length !== selected.length) throw new Error('A seleção contém pessoas fora da equipe autorizada. Atualize a seleção.');
  let scenario = data;
  const rows = [];
  for (const person of people) {
    let best, chosenReference;
    for (const reference of refs.get(person.id)) {
      const days = Math.min(30, reference.balance);
      const earliest = [from, addCivilDays(reference.acquisition_end, 1), addCivilDays(today, 30)].sort().at(-1);
      const last = [to, reference.concession_end].sort()[0];
      if (earliest > last || daysInclusive(earliest, last) < days) continue;
      const ownFilters = { cells: person.cell_name === 'A definir' ? cells : person.cell_name.split(', '),
        shifts: person.shift === 'A definir' ? shifts : person.shift.split(', ') };
      const occupancy = new Map();
      for (const window of batchWindows(earliest, last)) {
        for (const day of buildPeopleControlImpact(scenario, { ...window, ...ownFilters }).days)
          occupancy.set(day.date, day);
      }
      const employment = data.employments?.find(e => e.id === reference.employment_id);
      const calendar = data.calendars?.find(c => c.id === employment?.calendar_id && c.validation_status === 'validated');
      const calendarDays = new Map((calendar?.days || []).map(day => [day.date, day]));
      const holidays = start => [0, 1, 2].some(n => {
        const day = calendarDays.get(addCivilDays(start, n));
        return day?.holiday || day?.weekly_rest || (n === 0 && day?.is_workday === false);
      });
      for (let start = earliest; vacationEnd(start, days) <= last; start = addCivilDays(start, 1)) {
        if (!isAllowedVacationStart(start) || holidays(start)) continue;
        const end = vacationEnd(start, days);
        if ((scenario.vacations || []).some(v => v.employee_id === person.id && active(v) && v.start_date <= end && v.end_date >= start)) continue;
        if ((scenario.absences || []).some(a => a.employee_id === person.id && ['open','confirmed','closed'].includes(a.status)
          && a.starts_at && a.starts_at.slice(0,10) <= end && (!a.ends_at || a.ends_at.slice(0,10) >= start))) continue;
        const interval = Array.from({ length: days }, (_, n) => occupancy.get(addCivilDays(start, n)));
        const min = Math.min(...interval.map(d => d?.projected_people ?? 0));
        const crowding = interval.reduce((sum, d) => sum + (d ? (d.registered_people - d.projected_people + 1) ** 2 : 0), 0);
        if (!best || min > best.min || min === best.min && crowding < best.crowding)
          best = { start_date: start, days, min, crowding };
      }
      if (best) { chosenReference = reference; break; }
    }
    const reference = chosenReference || refs.get(person.id)[0];
    const row = { employee_id: person.id, name: person.name, corporate_id: person.corporate_id,
      period_key: reference ? periodKey(reference) : '', start_date: best?.start_date || '',
      days: best?.days ?? (reference ? Math.min(30, reference.balance) : 0), abono_choice: '',
      notice: best ? reference.derived ? 'Período estimado pela admissão; confira o saldo com RH.' : ''
        : reference ? 'Sem data livre dentro da janela e do período aquisitivo. Ajuste os dias ou informe 0 para adiar.'
          : 'Sem período com saldo nesta janela. Confira as referências do colaborador.' };
    rows.push(row);
    if (best) scenario = { ...scenario, vacations: [...(scenario.vacations || []),
      { ...row, end_date: vacationEnd(row.start_date, row.days), status: 'draft' }] };
  }
  return rows;
}
