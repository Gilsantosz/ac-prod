import { registeredPeopleTeam } from './peopleRegisteredTeam';
import { buildPeopleControlImpact } from './peopleControlImpact';
import { addCivilDays, daysInclusive } from './peopleCapacityDomain';
import { validPeopleDateRange } from './peopleDashboardNavigation';

const cancelled = row => ['cancelled', 'rejected'].includes(row.status);
const overlaps = (a, b) => a.start_date <= b.end_date && a.end_date >= b.start_date;
const civil = value => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(value));
const referenceFor = (data, person, start, end, today) => {
  const employmentIds = new Set((data.employments || []).filter(e => e.employee_id === person.id).map(e => e.id));
  const periods = (data.vacation_periods || []).filter(p => employmentIds.has(p.employment_id))
    .sort((a, b) => String(a.concession_end || '9999').localeCompare(String(b.concession_end || '9999')) || a.id.localeCompare(b.id));
  const regular = periods.find(p => p.acquisition_end < today && start > p.acquisition_end && end <= p.concession_end);
  const period = regular || periods.find(p => !p.concession_end || p.concession_end >= start) || periods.at(-1);
  const employment = (data.employments || []).find(e => e.id === period?.employment_id)
    || (data.employments || []).find(e => e.employee_id === person.id);
  return { employment_id: employment?.id, period_id: period?.id || null,
    approval_kind: period && !regular ? 'emergency' : 'regular',
    reference_pending: !period, deadline: period?.concession_end || null };
};

// Deterministic, bounded staffing heuristic. It evaluates every possible start,
// prioritizes regular acquisition/concession windows, then minimizes simultaneous
// absences by cell/shift. Suggestions are never persisted or approved here.
export function generateVacationPlan({ data = {}, from, to, days, cells = [], shifts = [], employee = '', today = civil(new Date()) } = {}) {
  const length = Number(days);
  if (!validPeopleDateRange(from, to) || daysInclusive(from, to) > 366 || !Number.isInteger(length) || length < 1 || length > 61)
    throw new Error('Defina uma janela de até 366 dias e férias de 1 a 61 dias.');
  if (daysInclusive(from, to) < length) throw new Error('A janela precisa comportar todos os dias de férias.');
  const filters = { from, to, cells, shifts };
  const team = registeredPeopleTeam(data, filters);
  const ids = new Set(team.map(p => p.id));
  const existing = (data.vacations || []).filter(v => ids.has(v.employee_id) && !cancelled(v));
  const groups = [];
  const cellNames = [...new Set(team.flatMap(p => p.cell_name.split(', ')).filter(v => v !== 'A definir'))];
  const shiftNames = [...new Set(team.flatMap(p => p.shift.split(', ')).filter(v => v !== 'A definir'))];
  for (const cell of cellNames) for (const shift of shiftNames) {
    const roster = registeredPeopleTeam(data, { from, to, cells: [cell], shifts: [shift] }).filter(p => ids.has(p.id));
    if (roster.length) groups.push({ key: `${cell}/${shift}`, cell, shift, ids: new Set(roster.map(p => p.id)) });
  }
  if (team.some(p => p.cell_name === 'A definir' || p.shift === 'A definir') || !groups.length)
    groups.push({ key: 'selected-team', cell: 'Equipe selecionada', shift: 'Contexto a conferir', ids, context_pending: true });

  const dates = Array.from({ length: daysInclusive(from, to) }, (_, i) => addCivilDays(from, i));
  const unavailable = new Map(dates.map(day => [day, new Set(existing.filter(v => v.start_date <= day && v.end_date >= day).map(v => v.employee_id))]));
  for (const absence of data.absences || []) {
    if (!ids.has(absence.employee_id) || !['confirmed', 'closed', 'open'].includes(absence.status) || !absence.starts_at) continue;
    if (!['falta', 'afastamento'].includes(absence.type) && !(absence.source === 'manual_daily_report' && absence.interval_basis === 'work_date')) continue;
    const first = civil(absence.starts_at), last = absence.ends_at ? civil(new Date(Date.parse(absence.ends_at) - 1)) : to;
    for (const date of dates) if (date >= first && date <= last) unavailable.get(date).add(absence.employee_id);
  }
  const counts = new Map(groups.map(group => [group.key, new Map(dates.map(day => [day, [...unavailable.get(day)].filter(id => group.ids.has(id)).length]))]));
  const count = (group, day) => counts.get(group.key).get(day);
  const beforeDays = new Map(dates.map(day => [day, new Set(unavailable.get(day))]));
  const selected = team.filter(p => !employee || employee === p.id).sort((a, b) => {
    const deadline = p => referenceFor(data, p, from, addCivilDays(from, length - 1), today).deadline || '9999';
    return deadline(a).localeCompare(deadline(b)) || a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id);
  });
  const suggestions = [], skipped = [];
  for (const person of selected) {
    if (existing.some(v => v.employee_id === person.id && overlaps(v, { start_date: from, end_date: to }))) {
      skipped.push({ employee_id: person.id, name: person.name, reason: 'Já possui férias salvas nesta janela; o registro foi preservado.' });
      continue;
    }
    const affected = groups.filter(g => g.ids.has(person.id));
    let best;
    for (let offset = 0; offset <= dates.length - length; offset++) {
      const start = dates[offset], end = dates[offset + length - 1];
      const interval = dates.slice(offset, offset + length);
      if (interval.some(day => unavailable.get(day).has(person.id))) continue;
      const reference = referenceFor(data, person, start, end, today);
      let worst = 1, crowding = 0;
      for (const group of affected) for (const day of interval) {
        const absent = count(group, day) + 1;
        worst = Math.min(worst, (group.ids.size - absent) / group.ids.size);
        crowding += absent * absent / group.ids.size;
      }
      const score = [reference.approval_kind === 'emergency' ? 1 : 0, -worst, crowding, offset];
      if (!best || score.some((value, i) => value !== best.score[i] && score.slice(0, i).every((v, j) => v === best.score[j]) && value < best.score[i]))
        best = { employee_id: person.id, name: person.name, corporate_id: person.corporate_id, start_date: start, end_date: end, days: length, score, ...reference,
          impact: affected.map(group => ({ cell: group.cell, shift: group.shift, context_pending: !!group.context_pending,
            registered_people: group.ids.size,
            before: Math.min(...interval.map(day => group.ids.size - count(group, day))),
            after: Math.min(...interval.map(day => group.ids.size - count(group, day) - 1)) })) };
    }
    if (!best) { skipped.push({ employee_id: person.id, name: person.name, reason: 'Não há uma janela livre com a duração solicitada.' }); continue; }
    suggestions.push(best);
    for (const date of dates) if (date >= best.start_date && date <= best.end_date) {
      unavailable.get(date).add(person.id);
      for (const group of affected) counts.get(group.key).set(date, count(group, date) + 1);
    }
  }
  const groupImpact = groups.map(group => {
    const peak = map => Math.max(...dates.map(day => [...map.get(day)].filter(id => group.ids.has(id)).length));
    return { cell: group.cell, shift: group.shift, registered_people: group.ids.size, context_pending: !!group.context_pending,
      before: group.ids.size - peak(beforeDays), after: group.ids.size - peak(unavailable) };
  });
  const baseline = buildPeopleControlImpact(data, filters);
  return { suggestions, skipped, groups: groupImpact, registered_people: team.length,
    before: baseline.days.length ? Math.min(...baseline.days.map(d => d.projected_people)) : null,
    after: Math.min(...dates.map(day => team.length - unavailable.get(day).size)),
    from, to, days: length, workspace_revision: data.config?.revision ?? null };
}
