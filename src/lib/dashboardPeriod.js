import { format } from 'date-fns';
import { efficiency, isValidProductionEntry, scrapRate } from '@/lib/productionMetrics';

export const ANNUAL_FILTER_DISABLED = 'disabled';

export function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  if (value.startsWith('0000-')) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function nextCalendarDate(value) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function getDashboardWeekPeriod(referenceDate) {
  if (!isCalendarDate(referenceDate)) return null;
  const from = new Date(`${referenceDate}T12:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 6);
  return { from: from.getUTCFullYear() < 1 ? '0001-01-01' : from.toISOString().slice(0, 10), to: referenceDate };
}

// Inclusive dates used consistently by cards, charts, queries and exports.
export function resolveDashboardPeriod(filters = {}) {
  const mode = filters.periodMode || (isAnnualFilterActive(filters.year) ? 'year' : 'day');
  let from = filters.date, to = filters.date;
  if (mode === 'year') {
    from = `${filters.year}-01-01`; to = `${filters.year}-12-31`;
  } else if (mode === 'month') {
    from = `${filters.month}-01`;
    if (isCalendarDate(from)) {
      const end = new Date(`${from}T12:00:00Z`);
      end.setUTCMonth(end.getUTCMonth() + 1, 0);
      to = end.toISOString().slice(0, 10);
    } else to = '';
  } else if (mode === 'custom') {
    from = filters.from; to = filters.to;
  }
  const days = isCalendarDate(from) && isCalendarDate(to)
    ? Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1 : 0;
  const error = !isCalendarDate(from) || !isCalendarDate(to) ? 'Informe as datas do período.' : from > to ? 'A data final deve ser igual ou posterior à data inicial.'
    : days > 366 ? 'Selecione um período de até 366 dias.' : '';
  const display = (date) => date?.split('-').reverse().join('/');
  return { mode, from, to, valid: !error, error, singleDay: from === to,
    label: mode === 'year' ? `Ano de ${filters.year}` : from === to ? display(from) : `${display(from)} a ${display(to)}` };
}

const MONTHS = [
  ['Jan', 'Janeiro'],
  ['Fev', 'Fevereiro'],
  ['Mar', 'Março'],
  ['Abr', 'Abril'],
  ['Mai', 'Maio'],
  ['Jun', 'Junho'],
  ['Jul', 'Julho'],
  ['Ago', 'Agosto'],
  ['Set', 'Setembro'],
  ['Out', 'Outubro'],
  ['Nov', 'Novembro'],
  ['Dez', 'Dezembro'],
];

export function isAnnualFilterActive(year) {
  return /^\d{4}$/.test(String(year || ''));
}

export function getDashboardPeriodRange(referenceDate, year, selectedPeriod) {
  if (selectedPeriod && !['day', 'year'].includes(selectedPeriod.mode)) {
    if (!selectedPeriod.valid) throw new Error(selectedPeriod.error || 'Período inválido.');
    return { startDate: selectedPeriod.from, endDate: nextCalendarDate(selectedPeriod.to) };
  }
  if (isAnnualFilterActive(year)) {
    const selectedYear = Number(year);
    return {
      startDate: `${selectedYear}-01-01`,
      endDate: `${selectedYear + 1}-01-01`,
    };
  }

  const reference = new Date(`${referenceDate}T12:00:00`);
  const safeReference = isCalendarDate(referenceDate) ? reference : new Date();
  // Clone the parsed date: the numeric Date constructor maps years 0..99 to
  // 1900..1999, which reverses the history interval while typing a year.
  const rangeStart = new Date(safeReference);
  rangeStart.setDate(1);
  rangeStart.setDate(rangeStart.getDate() - 7);
  if (rangeStart.getFullYear() < 1) rangeStart.setFullYear(1, 0, 1);
  const rangeEnd = new Date(safeReference);
  rangeEnd.setDate(1);
  rangeEnd.setMonth(rangeEnd.getMonth() + 1);
  rangeEnd.setDate(rangeEnd.getDate() + 1);

  return {
    startDate: format(rangeStart, 'uuuu-MM-dd'),
    endDate: format(rangeEnd, 'uuuu-MM-dd'),
  };
}

export function matchesDashboardPeriod(date, referenceDate, year) {
  if (!date) return false;
  if (isAnnualFilterActive(year)) return date.startsWith(`${year}-`);
  return !referenceDate || date === referenceDate;
}

export function buildDashboardYearOptions(oldestDate, newestDate, now = new Date()) {
  const currentYear = now.getFullYear();
  const oldestYear = Number(String(oldestDate || '').slice(0, 4));
  const newestYear = Number(String(newestDate || '').slice(0, 4));
  const firstYear = Number.isInteger(oldestYear) && oldestYear > 1900
    ? Math.min(currentYear, oldestYear)
    : currentYear;
  const lastYear = Number.isInteger(newestYear) && newestYear > 1900
    ? Math.max(currentYear, newestYear)
    : currentYear;

  return Array.from(
    { length: lastYear - firstYear + 1 },
    (_, index) => String(lastYear - index),
  );
}

function monthIndex(date, year) {
  if (typeof date !== 'string' || !date.startsWith(`${year}-`)) return -1;
  const index = Number(date.slice(5, 7)) - 1;
  return index >= 0 && index < 12 ? index : -1;
}

export function buildAnnualProductionSummary(entries = [], year) {
  const months = MONTHS.map(([label, name], index) => ({
    index,
    label,
    name,
    produced: 0,
    target: 0,
    scrap: 0,
    downtime: 0,
    records: 0,
    efficiency: 0,
    scrapRate: 0,
  }));

  (entries || []).filter(isValidProductionEntry).forEach((entry) => {
    const index = monthIndex(entry.date, year);
    if (index < 0) return;
    const month = months[index];
    month.produced += Number(entry.produced) || 0;
    month.target += Number(entry.target) || 0;
    month.scrap += Number(entry.scrap) || 0;
    month.downtime += Number(entry.downtime) || 0;
    month.records += 1;
  });

  months.forEach((month) => {
    month.efficiency = efficiency(month.produced, month.target);
    month.scrapRate = scrapRate(month.scrap, month.produced);
  });

  const totals = months.reduce((result, month) => ({
    produced: result.produced + month.produced,
    target: result.target + month.target,
    scrap: result.scrap + month.scrap,
    downtime: result.downtime + month.downtime,
    records: result.records + month.records,
  }), { produced: 0, target: 0, scrap: 0, downtime: 0, records: 0 });

  return {
    months,
    totals: {
      ...totals,
      efficiency: efficiency(totals.produced, totals.target),
      scrapRate: scrapRate(totals.scrap, totals.produced),
    },
  };
}
