import { addCivilDays, daysInclusive } from './peopleCapacityDomain';

// Regras da CLT usadas no planejamento automático (art. 130, 134 e 135):
// - cada 12 meses de vínculo (período aquisitivo) dão 30 dias de férias;
// - as férias devem ser gozadas nos 12 meses seguintes (período concessivo);
// - o aviso ao colaborador é de pelo menos 30 dias;
// - as férias não podem começar nos 2 dias antes de feriado ou do repouso
//   semanal, então o início sugerido fica entre segunda e quarta-feira;
// - fracionamento: até 3 partes, uma com 14 dias ou mais e as demais com 5 ou mais.
export const VACATION_NOTICE_DAYS = 30;
export const ENTITLEMENT_DAYS = 30;
export const MIN_FRACTION_DAYS = 5;

const COUNTED = (row) => !['cancelled', 'rejected'].includes(row?.status);
const addYears = (date, years) => {
  const [y, m, d] = date.split('-').map(Number);
  // 29/02 em ano não bissexto vira 28/02.
  const target = new Date(Date.UTC(y + years, m - 1, d));
  if (target.getUTCMonth() !== m - 1) target.setUTCDate(0);
  return target.toISOString().slice(0, 10);
};
const span = (row) => { try { return daysInclusive(row.start_date, row.end_date); } catch { return 0; } };
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
/** Segunda (1), terça (2) ou quarta-feira (3). */
export const isAllowedVacationStart = (date) => [1, 2, 3].includes(weekday(date));

/** Períodos aquisitivos derivados da admissão, do primeiro até o que termina após `until`. */
export function derivePeriodsFromAdmission(employment, until) {
  const admission = employment?.admission_date;
  if (!admission || !until) return [];
  const periods = [];
  for (let k = 0; k < 80; k += 1) {
    const start = addYears(admission, k);
    if (start > until) break;
    const end = addCivilDays(addYears(admission, k + 1), -1);
    if (employment.termination_date && start > employment.termination_date) break;
    periods.push({ id: null, derived: true, employment_id: employment.id, employee_id: employment.employee_id,
      acquisition_start: start, acquisition_end: end, concession_end: addCivilDays(addYears(admission, k + 2), -1),
      entitlement_days: ENTITLEMENT_DAYS });
  }
  return periods;
}

/**
 * Saldo de cada período aquisitivo do colaborador. Usa os períodos cadastrados
 * quando existem e completa pela data de admissão. Férias com período informado
 * abatem dele; as demais abatem do período mais antigo já adquirido (FIFO).
 */
export function vacationBalances(data = {}, employeeId, { today, until = today } = {}) {
  const employments = (data.employments || []).filter((row) => row.employee_id === employeeId && row.status !== 'terminated');
  const vacations = (data.vacations || []).filter((row) => row.employee_id === employeeId && COUNTED(row))
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
  const result = [];
  for (const employment of employments) {
    const stored = (data.vacation_periods || []).filter((row) => row.employment_id === employment.id && row.acquisition_end);
    const derived = derivePeriodsFromAdmission(employment, until);
    const byStart = new Map(stored.map((row) => [row.acquisition_start || addCivilDays(addYears(addCivilDays(row.acquisition_end, 1), -1), 0), row]));
    const periods = (derived.length ? derived : stored).map((period) => {
      const match = stored.find((row) => row.acquisition_end === period.acquisition_end) || byStart.get(period.acquisition_start);
      return match ? { ...period, ...match, derived: false } : period;
    }).sort((a, b) => a.acquisition_end.localeCompare(b.acquisition_end));
    const used = new Map(periods.map((period) => [period.acquisition_end, 0]));
    const floating = [];
    for (const vacation of vacations.filter((row) => !row.employment_id || row.employment_id === employment.id)) {
      const days = span(vacation) + Number(vacation.abono_days || 0);
      const period = vacation.period_id && periods.find((row) => row.id === vacation.period_id);
      if (period) used.set(period.acquisition_end, used.get(period.acquisition_end) + days);
      else floating.push({ ...vacation, days });
    }
    for (const vacation of floating) {
      let remaining = vacation.days;
      for (const period of periods) {
        if (remaining <= 0) break;
        if (period.acquisition_end >= vacation.start_date) continue; // direito ainda não adquirido
        const free = Number(period.entitlement_days || ENTITLEMENT_DAYS) - used.get(period.acquisition_end);
        if (free <= 0) continue;
        const take = Math.min(free, remaining);
        used.set(period.acquisition_end, used.get(period.acquisition_end) + take);
        remaining -= take;
      }
    }
    for (const period of periods) {
      const stored = Number(period.consumed_days || 0) + Number(period.reserved_days || 0) + Number(period.abono_days || 0);
      const consumed = Math.max(used.get(period.acquisition_end), stored);
      result.push({ ...period, consumed, balance: Math.max(0, Number(period.entitlement_days || ENTITLEMENT_DAYS) - consumed) });
    }
  }
  return result.sort((a, b) => a.concession_end.localeCompare(b.concession_end));
}

/**
 * O que planejar para o colaborador entre `from` e `to`: o período aquisitivo
 * mais antigo com saldo, a quantidade de dias e a janela permitida para o início.
 */
export function acquisitiveVacationNeed(data, person, { from, to, today }) {
  const balances = vacationBalances(data, person.id, { today, until: to });
  if (!balances.length) return { skip: 'Sem data de admissão cadastrada para calcular o período aquisitivo.' };
  const open = balances.find((period) => period.balance >= MIN_FRACTION_DAYS && period.acquisition_end < to
    && period.concession_end >= from);
  if (!open) {
    const next = balances.find((period) => period.acquisition_end >= to);
    return { skip: next ? `Próximo direito a férias a partir de ${next.acquisition_end.split('-').reverse().join('/')}.` : 'Sem saldo de férias a planejar nesta janela.' };
  }
  const days = Math.min(open.balance, ENTITLEMENT_DAYS);
  const notice = addCivilDays(today, VACATION_NOTICE_DAYS);
  const earliest = [from, addCivilDays(open.acquisition_end, 1), notice].sort().at(-1);
  const latestStart = addCivilDays(open.concession_end, -(days - 1));
  const overdue = open.concession_end < notice;
  return {
    days, period: open, period_id: open.id || null, employment_id: open.employment_id,
    deadline: open.concession_end,
    windowStart: earliest,
    // Vencida ou sem tempo para o aviso: sugere nas 4 semanas seguintes (aprovação emergencial).
    windowEnd: overdue || latestStart < earliest ? [to, addCivilDays(earliest, 28 + days - 1)].sort()[0] : [to, open.concession_end].sort()[0],
    approval_kind: overdue || latestStart < earliest ? 'emergency' : 'regular',
    reference_pending: false,
    derived_period: Boolean(open.derived),
  };
}
