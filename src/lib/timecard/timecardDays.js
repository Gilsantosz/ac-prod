// Banco de horas em dias: saldo ÷ jornada diária do colaborador.
// A jornada vem, nesta ordem, do cadastro de Jornadas do LeoFlow (hr_schedules, a mais frequente da pessoa),
// do horário impresso no próprio cartão de ponto (a jornada dos dias de trabalho) ou da jornada padrão
// que o usuário informa na tela. Nada é arredondado no cálculo; a tela mostra dias inteiros + horas.
import { formatMinutes } from './timecardParser.js';
import { LINK_CARD_NAME, matchEmployee } from './timecardLaunch.js';

export const DEFAULT_WORKDAY_MINUTES = 480;
export const WORKDAY_SOURCES = Object.freeze({
  cadastro: 'jornada do cadastro',
  cartao: 'horário do cartão',
  padrao: 'jornada padrão',
});

/** Valor mais frequente (empate: o maior, que é a jornada cheia e não o sábado curto). */
function mode(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  let best = null;
  for (const [value, count] of counts) if (!best || count > best.count || (count === best.count && value > best.value)) best = { value, count };
  return best?.value ?? null;
}

/** Jornada líquida (fim − início − pausa) mais frequente nas Jornadas cadastradas da pessoa. */
export function workdayFromSchedules(employeeId, schedules = []) {
  const minutes = schedules
    .filter(row => row.employee_id === employeeId && row.starts_at && row.ends_at)
    .map(row => Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000) - (Number(row.break_minutes) || 0))
    .filter(value => value >= 60 && value <= 960);
  return minutes.length ? mode(minutes) : null;
}

/** Jornada dos dias de trabalho do cartão (o previsto pelo horário de cada dia). */
export function workdayFromCard(person) {
  const minutes = (person.days || [])
    .filter(day => !['folga', 'trabalho_folga', 'ferias', 'sem_jornada'].includes(day.status) && day.expected_minutes)
    .map(day => day.expected_minutes)
    .filter(value => value >= 60 && value <= 960);
  return minutes.length ? mode(minutes) : null;
}

/**
 * Jornada usada para cada colaborador do período.
 * @returns {{ byPerson: Map<string, { minutes: number, source: 'cadastro'|'cartao'|'padrao' }>, suggested: number }}
 */
export function buildWorkdays(people, data = {}, { defaultMinutes, links = {} } = {}) {
  const found = new Map();
  for (const person of people) {
    const linked = links[person.id] === LINK_CARD_NAME ? undefined : links[person.id];
    const employee = linked ? (data.employees || []).find(row => row.id === linked) : linked === '' ? null : matchEmployee(person, data.employees || [])?.employee;
    const cadastro = employee ? workdayFromSchedules(employee.id, data.schedules || []) : null;
    const cartao = workdayFromCard(person);
    if (cadastro) found.set(person.id, { minutes: cadastro, source: 'cadastro' });
    else if (cartao) found.set(person.id, { minutes: cartao, source: 'cartao' });
  }
  // Sem jornada própria, vale a informada pelo usuário; sem ela, a mais comum do grupo (ou 8:00).
  const suggested = mode([...found.values()].map(row => row.minutes)) || DEFAULT_WORKDAY_MINUTES;
  const fallback = defaultMinutes > 0 ? defaultMinutes : suggested;
  const byPerson = new Map(people.map(person => [person.id, found.get(person.id) || { minutes: fallback, source: 'padrao' }]));
  return { byPerson, suggested };
}

/** Saldo em dias: valor decimal e a forma "2 dias e 0:30". */
export function bankDays(balance, workday) {
  if (balance == null || !(workday > 0)) return null;
  const sign = balance < 0 ? -1 : 1;
  const abs = Math.abs(balance);
  const whole = Math.floor(abs / workday);
  const rest = abs - whole * workday;
  return { value: balance / workday, whole: sign * whole, rest: sign * rest };
}

export function formatDays(days) {
  if (!days) return '—';
  const negative = days.value < 0;
  const whole = Math.abs(days.whole);
  const rest = Math.abs(days.rest);
  if (!whole && !rest) return '0 dias';
  const parts = [];
  if (whole) parts.push(`${whole} ${whole === 1 ? 'dia' : 'dias'}`);
  if (rest) parts.push(whole ? `e ${formatMinutes(rest)} h` : `${formatMinutes(rest)} h`);
  return `${negative ? '−' : '+'}${parts.join(' ')}`;
}

export const formatDecimalDays = days => (days ? `${days.value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' }).replace('-', '−')} dia(s)` : '—');

/** Minutos "7:20" → 440; inválido → null. */
export function parseWorkday(text) {
  const match = String(text || '').trim().match(/^(\d{1,2})(?::([0-5]\d))?$/);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2] || 0);
  return minutes >= 60 && minutes <= 960 ? minutes : null;
}
