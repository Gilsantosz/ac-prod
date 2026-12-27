const FILTER_KEYS = new Set([
  'from', 'to', 'cell', 'shift', 'operator', 'employee', 'year', 'detail',
  'window', 'deadlineDays', 'sector', 'source_revision', 'row', 'task',
  'revision', 'resource', 'unit', 'tab', 'date',
  'importId', 'planId', 'revisionId', 'operation', 'view', 'pcp', 'aba',
]);

export function validPeopleCivilDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const instant = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === value;
}

export function validPeopleDateRange(from, to, maxDays = 366) {
  if (!validPeopleCivilDate(from) || !validPeopleCivilDate(to) || from > to) return false;
  return (Date.parse(`${to}T12:00Z`) - Date.parse(`${from}T12:00Z`)) / 86400000 + 1 <= maxDays;
}

const addDays = (date, days) => {
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
};

export function peopleDashboardWindow(today, window) {
  if (!validPeopleCivilDate(today)) throw new Error('Data civil inválida.');
  if (window === 'today') return { from: today, to: today };
  if (window === 'week') {
    const weekday = new Date(`${today}T12:00Z`).getUTCDay();
    const from = addDays(today, -(weekday + 6) % 7);
    return { from, to: addDays(from, 6) };
  }
  const start = new Date(`${today}T12:00Z`);
  const nextMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 1, 12));
  const last = new Date(Date.UTC(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth() + 1, 0, 12)).getUTCDate();
  nextMonth.setUTCDate(Math.min(start.getUTCDate(), last));
  return { from: today, to: addDays(nextMonth.toISOString().slice(0, 10), -1) };
}

/** The same twelve calendar months on phones and desktops, including future schedules. */
export function peoplePlanningWindow(today) {
  if (!validPeopleCivilDate(today)) throw new Error('Data civil inválida.');
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)) - 1;
  return {
    from: `${today.slice(0, 7)}-01`,
    to: new Date(Date.UTC(year, month + 12, 0, 12)).toISOString().slice(0, 10),
  };
}

/** Links preserve all selected cells/turns and capture the originating sector.
 * Only known filters are copied: arbitrary URL parameters must not travel into exports or origin links. */
export function peopleOriginUrl(path, { query = '', sectorId, revision, overrides = {} } = {}) {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Origem deve ser uma página interna do LeoFlow.');
  const [pathname, targetQuery = ''] = path.split('?');
  const params = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(query)) if (FILTER_KEYS.has(key)) params.append(key, value);
  for (const [key, value] of new URLSearchParams(targetQuery)) if (FILTER_KEYS.has(key)) params.set(key, value);
  for (const [key, value] of Object.entries(overrides)) {
    if (!FILTER_KEYS.has(key)) continue;
    params.delete(key);
    for (const item of Array.isArray(value) ? value : [value]) if (item !== null && item !== undefined && item !== '') params.append(key, String(item));
  }
  if (sectorId) params.set('sector', sectorId);
  if (revision !== null && revision !== undefined) params.set('source_revision', String(revision));
  const search = params.toString();
  return `${pathname}${search ? `?${search}` : ''}`;
}

