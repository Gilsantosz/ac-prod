// "Hoje e amanhã" e alerta de férias perto do limite concessivo. Tudo derivado
// da base de pessoas já carregada; nenhuma consulta nova.
import { buildPeopleControlImpact } from './peopleControlImpact';

const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dayOf = value => dayFormatter.format(new Date(value));
const confirmed = row => row.control_confirmed === true || ['approved', 'in_progress', 'completed'].includes(row.status);
const cancelled = row => ['cancelled', 'rejected'].includes(row.status);
const FULL_DAY = new Set(['falta', 'afastamento']);
const ABSENCE = { falta: 'Falta', falta_parcial: 'Falta parcial', afastamento: 'Afastamento' };
const DAY_MS = 86400000;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

/**
 * Quem está fora num dia, agrupado por célula e turno. Férias em planejamento
 * aparecem à parte e não reduzem a equipe disponível.
 */
export function buildPeopleDayOutlook(data = {}, filters = {}, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return null;
  const impact = buildPeopleControlImpact(data, { ...filters, from: day, to: day });
  const people = new Map(impact.team.map(person => [person.id, person]));
  const away = new Map();
  const planned = new Map();
  for (const row of data.vacations || []) {
    if (!people.has(row.employee_id) || cancelled(row) || row.start_date > day || row.end_date < day) continue;
    const entry = { reason: 'Férias', until: row.end_date, record_id: row.id, kind: 'vacation' };
    if (confirmed(row)) away.set(row.employee_id, entry); else if (!away.has(row.employee_id)) planned.set(row.employee_id, { ...entry, reason: 'Férias em planejamento' });
  }
  for (const row of data.absences || []) {
    if (!people.has(row.employee_id) || !['confirmed', 'closed', 'open'].includes(row.status) || !row.starts_at) continue;
    const first = dayOf(row.starts_at);
    const last = row.ends_at ? dayOf(new Date(Date.parse(row.ends_at) - 1)) : day;
    if (first > day || last < day || away.has(row.employee_id)) continue;
    const full = FULL_DAY.has(row.type) || (row.source === 'manual_daily_report' && row.interval_basis === 'work_date');
    // Sem permissão de RH o servidor oculta o tipo ("ausencia"): não dá para saber se foi o dia todo.
    const restricted = !full && !ABSENCE[row.type];
    away.set(row.employee_id, { reason: ABSENCE[row.type] || 'Ausência', until: row.ends_at ? last : null, record_id: row.id, kind: 'absence', partial: !full && !restricted, restricted });
  }
  for (const id of away.keys()) planned.delete(id);
  const groups = new Map();
  for (const person of impact.team) {
    const key = `${person.cell_name || 'Sem célula'}|${person.shift || 'Sem turno'}`;
    if (!groups.has(key)) groups.set(key, { key, cell: person.cell_name || 'Sem célula', shift: person.shift || 'Sem turno', registered: 0, away: [], planned: [] });
    const group = groups.get(key);
    group.registered += 1;
    if (away.has(person.id)) group.away.push({ id: person.id, name: person.name, ...away.get(person.id) });
    if (planned.has(person.id)) group.planned.push({ id: person.id, name: person.name, ...planned.get(person.id) });
  }
  // Ausência com tipo restrito conta como fora; a faixa "disponíveis" mostra até onde ela pode voltar.
  const rows = [...groups.values()].map(group => {
    const unavailable = group.away.filter(item => !item.partial).length;
    const uncertain = group.away.filter(item => item.restricted).length;
    return { ...group, uncertain, available: group.registered - unavailable, share: group.registered ? (group.registered - unavailable) / group.registered : null };
  }).sort((a, b) => b.away.length - a.away.length || (a.share ?? 1) - (b.share ?? 1) || a.cell.localeCompare(b.cell, 'pt-BR') || a.shift.localeCompare(b.shift, 'pt-BR'));
  const awayCount = rows.reduce((sum, row) => sum + row.away.length, 0);
  const unavailable = rows.reduce((sum, row) => sum + row.registered - row.available, 0);
  const uncertain = rows.reduce((sum, row) => sum + row.uncertain, 0);
  return { day, registered: impact.team.length, away: awayCount, available: impact.team.length - unavailable, uncertain, planned: rows.reduce((sum, row) => sum + row.planned.length, 0), rows };
}

/**
 * Períodos com limite concessivo nos próximos `withinDays` dias (ou vencidos)
 * que ainda não têm férias marcadas até o limite. É um lembrete de apoio:
 * o saldo oficial continua sendo o do cadastro homologado.
 */
export function buildVacationDeadlineAlerts(data = {}, today, { withinDays = 60, employeeIds = null } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || '')) return [];
  const names = new Map((data.employees || []).map(person => [person.id, person]));
  const employmentOwner = new Map((data.employments || []).map(row => [row.id, row.employee_id]));
  const rows = [];
  for (const period of data.vacation_periods || []) {
    const employeeId = period.employee_id || employmentOwner.get(period.employment_id);
    if (!employeeId || (employeeIds && !employeeIds.has(employeeId))) continue;
    const person = names.get(employeeId);
    if (!person || person.active === false) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(period.concession_end || '') || ['closed', 'cancelled', 'expired_paid', 'settled'].includes(period.status)) continue;
    const available = Number(period.available_days);
    if (period.available_days != null && Number.isFinite(available) && available <= 0) continue;
    const left = daysBetween(today, period.concession_end);
    if (left > withinDays) continue;
    const scheduled = (data.vacations || []).some(row => row.employee_id === employeeId && !cancelled(row)
      && (row.period_id ? row.period_id === period.id : row.start_date > (period.acquisition_end || '') && row.start_date <= period.concession_end));
    if (scheduled) continue;
    rows.push({ id: period.id, employee_id: employeeId, name: person.name, concession_end: period.concession_end, days_left: left,
      available_days: Number.isFinite(available) && period.available_days != null ? available : null, overdue: left < 0 });
  }
  return rows.sort((a, b) => a.days_left - b.days_left || a.name.localeCompare(b.name, 'pt-BR'));
}
