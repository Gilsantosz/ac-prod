import { employmentMatches } from '@/components/people/peoplePresentation';
import { civilVacationInterval, normalizeInterval, instantMs } from './peopleCapacityDomain';
export const VACATION_CHART_STATES = [
  ['draft', 'Planejadas', '#f59e0b'], ['requested', 'Em análise', '#8b5cf6'],
  ['approved', 'Confirmadas', '#2563eb'], ['in_progress', 'Em férias', '#10b981'], ['completed', 'Concluídas', '#64748b'],
];
const CONFIRMED_REFERENCE_STATES = ['approved', 'in_progress', 'completed'];
const REVIEW_REFERENCE_STATES = ['draft', 'requested', 'in_review', 'under_review'];
const chartPeople = (data, filters, reference) => (data.employees || []).filter(p => (!filters.employee || p.id === filters.employee) &&
    (!reference || !filters.operator || p.operator_id === filters.operator) &&
    (!(filters.cells?.length || filters.shifts?.length) || (data.employments || []).some(e => e.employee_id === p.id && employmentMatches(data, e.id, filters))));
// One presentation contract for the reference summary, donut and each month.
// Counts are records, with a half-open civil interval for timed absences.
export function buildPeopleReferenceGroups(data, filters) {
  const ids = new Set(chartPeople(data, filters, true).map(row => row.id));
  const vacations = (data.vacations || []).filter(row => ids.has(row.employee_id) && row.start_date <= filters.to && row.end_date >= filters.from);
  const knownVacations = Array.isArray(data.vacations) && data.complete !== false;
  let absenceCount = 0, knownAbsences = Array.isArray(data.absences) && data.complete !== false;
  try {
    const horizon = normalizeInterval(civilVacationInterval(filters.from, filters.to, data.timezone || 'America/Sao_Paulo'));
    for (const row of data.absences || []) {
      if (!ids.has(row.employee_id) || row.sector_id && data.sector_id && row.sector_id !== data.sector_id || ['cancelled', 'rejected'].includes(row.status)) continue;
      const start = instantMs(row.starts_at);
      if (start >= horizon.endMs) continue;
      const interval = normalizeInterval({ start, end: row.ends_at || horizon.endMs });
      if (interval.endMs <= horizon.startMs) continue;
      if (['confirmed', 'closed'].includes(row.status)) absenceCount++;
      else if (!REVIEW_REFERENCE_STATES.includes(row.status)) knownAbsences = false;
    }
  } catch { knownAbsences = false; }
  return [
    { id: 'confirmed', label: 'Confirmadas', color: '#2563eb', value: knownVacations ? vacations.filter(row => CONFIRMED_REFERENCE_STATES.includes(row.status)).length : null, description: 'Registros de férias aprovadas, em gozo ou concluídas no período.' },
    { id: 'review', label: 'Em análise', color: '#f59e0b', value: knownVacations ? vacations.filter(row => REVIEW_REFERENCE_STATES.includes(row.status)).length : null, description: 'Rascunhos, solicitações e períodos em análise; não são férias confirmadas.' },
    { id: 'unavailable', label: 'Indisponíveis', color: '#f43f5e', value: knownAbsences ? absenceCount : null, description: knownAbsences ? 'Registros de ausências confirmadas ou encerradas que intersectam o período civil.' : 'A origem, as datas ou a situação das ausências precisam de confirmação.' },
  ];
}
export function buildPeopleVisualizations(data, filters, { reference = false } = {}) {
  const people = chartPeople(data, filters, reference);
  const ids = new Set(people.map(p => p.id));
  const vacations = (data.vacations || []).filter(v => ids.has(v.employee_id) && v.start_date <= filters.to && v.end_date >= filters.from);
  const status = VACATION_CHART_STATES.map(([id, label, color]) => ({ id, label, color, value: vacations.filter(v =>
    id === 'approved' ? (v.status === id || v.control_confirmed && !['cancelled', 'rejected'].includes(v.status)) : id === 'requested' ? !v.control_confirmed && ['requested', 'in_review', 'under_review'].includes(v.status) : !v.control_confirmed && v.status === id).length }));
  const groups = new Map();
  people.filter(p => p.active !== false).forEach(p => {
    const name = (data.allocations || []).find(a => a.employee_id === p.id)?.cell_name || p.source_details?.cell_name || 'Sem lotação informada';
    const cellId = (data.allocations || []).find(a => a.employee_id === p.id && a.cell_name === name)?.cell_id;
    const g = groups.get(name) || { label: name, value: 0, cellId }; g.value++; groups.set(name, g);
  });
  const months = []; const cursor = new Date(`${filters.from.slice(0, 7)}-01T12:00:00Z`);
  while (cursor.toISOString().slice(0, 10) <= filters.to && months.length < 13) {
    const from = cursor.toISOString().slice(0, 10); cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    const to = new Date(cursor.getTime() - 86400000).toISOString().slice(0, 10);
    const intersect = v => v.start_date <= (to < filters.to ? to : filters.to) && v.end_date >= (from > filters.from ? from : filters.from);
    const count = (states, confirmed = false) => new Set(vacations.filter(v => !['cancelled', 'rejected'].includes(v.status) && (confirmed ? v.control_confirmed || states.includes(v.status) : !v.control_confirmed && states.includes(v.status)) && intersect(v)).map(v => v.employee_id)).size;
    months.push({ label: from.slice(0, 7).split('-').reverse().join('/'), from: from < filters.from ? filters.from : from,
      to: to > filters.to ? filters.to : to, planned: count(['draft', 'requested', 'in_review', 'under_review']),
      confirmed: count(['approved', 'in_progress', 'completed'], true) });
  }
  let referenceStatus, referenceVacationDetails, referenceMonths;
  if (reference) {
    // Presentation groups count records, never people or initial allocations.
    // A planned/requested status remains pending even if an operational flag exists.
    const knownVacations = Array.isArray(data.vacations) && data.complete !== false;
    referenceVacationDetails = VACATION_CHART_STATES.map(([id, label, color]) => ({ id, label, color, value: knownVacations ? vacations.filter(row => id === 'requested' ? REVIEW_REFERENCE_STATES.slice(1).includes(row.status) : row.status === id).length : null }));
    referenceStatus = buildPeopleReferenceGroups(data, filters);
    referenceMonths = months.map(({ label, from, to }) => ({ label, from, to, ...Object.fromEntries(buildPeopleReferenceGroups(data, { ...filters, from, to }).map(row => [row.id, row.value])) }));
  }
  return { status, cells: [...groups.values()], months, ...(reference ? { referenceStatus, referenceVacationDetails, referenceMonths } : {}) };
}
