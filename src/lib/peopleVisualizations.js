import { employmentMatches } from '@/components/people/peoplePresentation';
export const VACATION_CHART_STATES = [
  ['draft', 'Planejadas', '#f59e0b'], ['requested', 'Em análise', '#8b5cf6'],
  ['approved', 'Confirmadas', '#2563eb'], ['in_progress', 'Em férias', '#10b981'], ['completed', 'Concluídas', '#64748b'],
];
export function buildPeopleVisualizations(data, filters) {
  const people = (data.employees || []).filter(p => (!filters.employee || p.id === filters.employee) &&
    (!(filters.cells?.length || filters.shifts?.length) || (data.employments || []).some(e => e.employee_id === p.id && employmentMatches(data, e.id, filters))));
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
  return { status, cells: [...groups.values()], months };
}
