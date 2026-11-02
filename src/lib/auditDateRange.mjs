// Calendar-day bounds in the browser's local timezone. The exclusive next
// midnight includes the complete end day, including dates with a DST change.
export function auditDateRange(from = '', to = '') {
  const parse = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Informe uma data válida para os logs.');
    const date = new Date(`${value}T00:00:00`);
    if (!Number.isFinite(date.getTime()) || date.getFullYear() !== Number(value.slice(0, 4)) || date.getMonth() + 1 !== Number(value.slice(5, 7)) || date.getDate() !== Number(value.slice(8))) throw new Error('Informe uma data válida para os logs.');
    return date;
  };
  if (from && to && from > to) throw new Error('A data final deve ser igual ou posterior à data inicial.');
  const start = from ? parse(from).toISOString() : null;
  let end = null;
  if (to) { const day = parse(to); const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 0, 0, 0, 0); end = next.toISOString(); }
  return { start, end };
}
