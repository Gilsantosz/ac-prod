export const planningShiftKey = value => String(value || '').trim().replace(/^([123])(?:º Turno)?$/, '$1');
export const planningShiftLabel = value => /^[123]$/.test(planningShiftKey(value)) ? planningShiftKey(value) + 'º Turno' : String(value || '');
const nextDay = day => new Date(Date.parse(day + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
const dateLabel = day => day?.split('-').reverse().join('/') || 'data não informada';

// One event sweep per selected person, rather than comparing every pair of rows.
export function allocationPeak(rows, from, to = '9999-12-30') {
  if (!from || to < from) return 0;
  const events = new Map();
  const add = (date, delta) => events.set(date, (events.get(date) || 0) + delta);
  for (const row of rows) {
    const start = row.valid_from > from ? row.valid_from : from;
    const end = row.valid_until && row.valid_until < to ? row.valid_until : to;
    const fraction = Number(row.allocation_fraction ?? 1);
    if (!start || end < start || !Number.isFinite(fraction)) continue;
    add(start, fraction);
    if (end < to) add(nextDay(end), -fraction);
  }
  let total = 0, peak = 0;
  for (const [, delta] of [...events].sort(([a], [b]) => a.localeCompare(b))) {
    total += delta;
    peak = Math.max(peak, total);
  }
  return peak;
}

export function allocationPlanningPreview(data, form, employmentIds, editingId = null) {
  if (!form.valid_from || !form.shift || !form.cell_id) return [];
  const people = new Map((data.employees || []).map(row => [row.id, row]));
  const employment = new Map((data.employments || []).map(row => [row.id, row.employee_id]));
  const selected = new Set(employmentIds.map(id => employment.get(id)).filter(Boolean));
  const grouped = new Map([...selected].map(id => [id, []]));
  const shift = planningShiftKey(form.shift);
  const to = form.valid_until || '9999-12-30';
  for (const row of data.allocations || []) {
    if (row.id !== editingId && grouped.has(row.employee_id) && planningShiftKey(row.shift) === shift &&
        row.valid_from <= to && (!row.valid_until || row.valid_until >= form.valid_from)) {
      grouped.get(row.employee_id).push(row);
    }
  }
  return [...grouped].flatMap(([id, rows]) => {
    const peak = allocationPeak([...rows, { ...form, allocation_fraction: Number(form.allocation_percent ?? 100) / 100 }], form.valid_from, to);
    return peak > 1.000001 ? [{
      employee_id: id, name: people.get(id)?.name || 'Colaborador',
      percentage: Math.round(peak * 100),
      assignments: [...new Set(rows.map(row => (row.cell_name || data.cells?.find(cell => cell.id === row.cell_id)?.name || 'Célula') +
        ' · ' + planningShiftLabel(row.shift) + (row.machine_id ? ' · máquina vinculada' : ' · vínculo da célula') +
        ' · desde ' + dateLabel(row.valid_from) + (row.valid_until ? ' até ' + dateLabel(row.valid_until) : ', sem término')))],
    }] : [];
  });
}

export function savedPlanningWarnings(result) {
  return [...(result?.warnings || []), ...(result?.records || []).flatMap(row => row.planning_warnings || [])];
}
