// History periods follow the plant clock (America/Sao_Paulo, UTC-3 without
// daylight saving since 2019). A closed replacement belongs to the month it was
// completed, or cancelled; legacy rows without either date use their last update.
const PLANT_TIME_ZONE = 'America/Sao_Paulo';
const PLANT_UTC_OFFSET_HOURS = 3;

export const REPLACEMENT_MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export function replacementPlantYear(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: PLANT_TIME_ZONE, year: 'numeric' }).format(now));
}

export function replacementPeriodRange({ year, month = null } = {}) {
  const y = Number(year);
  const m = month === null || month === undefined || month === '' || month === 'all' ? null : Number(month);
  if (!Number.isInteger(y) || y < 2000 || y > 2200) throw new Error('Ano do histórico inválido.');
  if (m !== null && (!Number.isInteger(m) || m < 1 || m > 12)) throw new Error('Mês do histórico inválido.');
  const iso = time => new Date(time).toISOString().replace('.000Z', 'Z');
  const from = Date.UTC(y, m ? m - 1 : 0, 1, PLANT_UTC_OFFSET_HOURS);
  const to = m ? Date.UTC(y, m, 1, PLANT_UTC_OFFSET_HOURS) : Date.UTC(y + 1, 0, 1, PLANT_UTC_OFFSET_HOURS);
  return { year: y, month: m, from: iso(from), to: iso(to) };
}

export function replacementPeriodLabel({ year, month = null } = {}) {
  const { year: y, month: m } = replacementPeriodRange({ year, month });
  return m ? `${REPLACEMENT_MONTHS[m - 1]} de ${y}` : `Ano de ${y}`;
}

/** One PostgREST `or` expression; an existing search filter is kept inside every branch. */
export function replacementClosedPeriodFilter(period, searchFilter = '') {
  const { from, to } = replacementPeriodRange(period);
  const between = column => `${column}.gte."${from}",${column}.lt."${to}"`;
  const prefix = searchFilter ? `or(${searchFilter}),` : '';
  return [
    between('completed_at'),
    `completed_at.is.null,${between('cancelled_at')}`,
    `completed_at.is.null,cancelled_at.is.null,${between('updated_at')}`,
  ].map(branch => `and(${prefix}${branch})`).join(',');
}

/** The closing date used by the period filter, for display and spreadsheets. */
export const replacementClosedAt = order => order?.completed_at || order?.cancelled_at || order?.updated_at || null;
