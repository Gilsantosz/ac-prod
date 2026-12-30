// Banco de horas nas ausências: saldo da folha de ponto carregada menos o que foi lançado depois dela.
// Não existe um segundo registro de saldo. A folha vale até o fim do período dela (ou a véspera da carga) e cada
// ausência por banco de horas posterior a essa data abate os minutos dela. Cancelar ou corrigir a ausência
// devolve o saldo sozinho, e a folha seguinte, que já traz o dia, não desconta de novo.
import { SHIFT_WINDOWS } from '@/lib/shiftClock';
import { planningShiftLabel } from '@/lib/peopleAllocationPlanning';
import { fold } from './timecardParser.js';
import { matchEmployee, LINK_CARD_NAME } from './timecardLaunch.js';

const DAY = 1440;
const FULL_DAY_MINUTES = 480;
export const MAX_TIME_BANK_MINUTES = 14400;
const digits = value => String(value ?? '').replace(/\D/g, '').replace(/^0+/, '');
const firstName = value => fold(value).split(' ')[0];

/** Cartão mais recente da pessoa na folha atual: o cadastro escolhido à mão, a matrícula ou o nome completo. */
export function timeBankCard(bank, person, employees = []) {
  if (!bank?.cards?.length || !person?.name) return null;
  const links = bank.links || {};
  const self = { ...person, id: person.id || '__digitada' };
  const pool = employees.some(row => row.id === self.id) ? employees : [...employees, self];
  const code = digits(self.corporate_id), first = firstName(self.name);
  const mine = bank.cards.filter(card => {
    const linked = links[card.id];
    if (linked === '' || linked && linked !== LINK_CARD_NAME) return linked === self.id;
    if (!(code && digits(card.code) === code) && firstName(card.name) !== first) return false;
    // Nome só parecido não basta para mostrar o saldo de alguém.
    const match = matchEmployee(card, pool);
    return match?.employee?.id === self.id && ['matricula', 'nome'].includes(match.by);
  });
  return mine.sort((a, b) => String(b.as_of).localeCompare(String(a.as_of)))[0] || null;
}

/** Saldo da folha, o que já foi abatido depois dela e o que resta; null sem saldo carregado para a pessoa. */
export function timeBankBalance(bank, person, employees = [], { excludeId } = {}) {
  const card = timeBankCard(bank, person, employees);
  if (!card) return null;
  const launches = (bank.launches || []).filter(row => row.employee_id === person.id && row.day > card.as_of && row.id !== excludeId);
  const deducted = launches.reduce((total, row) => total + (Number(row.minutes) || 0), 0);
  return { card_id: card.id, loaded: Number(card.balance), as_of: card.as_of, launches: launches.length, deducted, available: Number(card.balance) - deducted };
}

/** Pessoas com abatimento depois da folha, pelo cartão delas: é o que a tabela do banco de horas mostra a mais. */
export function timeBankDeductions(bank, employees = []) {
  const byCard = new Map();
  for (const id of new Set((bank?.launches || []).map(row => row.employee_id))) {
    const person = employees.find(row => row.id === id);
    const balance = person && timeBankBalance(bank, person, employees);
    if (balance?.deducted) byCard.set(balance.card_id, balance);
  }
  return byCard;
}

const naive = value => Date.parse(`${String(value).slice(0, 16)}:00Z`) / 60000;
const overlap = (from, to, start, end) => Math.max(0, Math.min(to, end) - Math.max(from, start));
const dayOf = minutes => new Date(minutes * 60000).toISOString().slice(0, 10);

/** Jornada de um dia: a cadastrada da pessoa ou, sem ela, o turno (segunda a sexta). Pausa = só a refeição. */
function journeys(day, { shift, schedules, windows }) {
  const registered = schedules.filter(row => row.starts_at && row.ends_at && row.starts_at.slice(0, 10) === day);
  if (registered.length) return registered.map(row => ({ from: naive(row.starts_at), to: naive(row.ends_at),
    breaks: (row.breaks || []).filter(pause => pause.from && pause.to).map(pause => [naive(pause.from), naive(pause.to)]), source: 'jornada' }));
  const window = windows?.[planningShiftLabel(shift)];
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  if (!window || window.active === false || weekday === 0 || weekday === 6) return [];
  const midnight = naive(`${day}T00:00`), at = hours => midnight + Math.round(hours * 60);
  return [{ from: at(window.start), to: at(window.end), breaks: (window.breaks || []).filter(row => row.label !== 'DS e DQ').map(row => [at(row.start), at(row.end)]), source: 'turno' }];
}

/**
 * Horas de trabalho perdidas no intervalo da ausência, sem a refeição: a sugestão do campo "Horas a abater".
 * @param {{ starts_at: string, ends_at: string }} form horários de Brasília, "AAAA-MM-DDTHH:mm"
 * @param {{ shift?: string, schedules?: any[], windows?: object }} context schedules com horários de Brasília
 */
export function suggestTimeBankMinutes({ starts_at: starts, ends_at: ends }, { shift = '', schedules = [], windows = SHIFT_WINDOWS } = {}) {
  if (!starts || !ends) return null;
  const from = naive(starts), to = naive(ends);
  if (!(to > from)) return null;
  // Lançada de meia-noite a meia-noite, a ausência é dos turnos que começam naqueles dias, inclusive o que vira a noite.
  const wholeDays = from % DAY === 0 && to % DAY === 0;
  let total = 0, source = null;
  for (let day = Math.floor(from / DAY) - (wholeDays ? 0 : 1), count = 0; day * DAY < to && count < 62; day += 1, count += 1) {
    for (const row of journeys(dayOf(day * DAY), { shift, schedules, windows })) {
      const [start, end] = wholeDays ? [row.from, row.to] : [from, to];
      const minutes = overlap(row.from, row.to, start, end) - row.breaks.reduce((sum, pause) => sum + overlap(pause[0], pause[1], start, end), 0);
      if (minutes > 0) { total += minutes; source = source || row.source; }
    }
  }
  if (!total) { total = Math.min(to - from, FULL_DAY_MINUTES * Math.ceil((to - from) / DAY)); source = 'horario'; }
  return { minutes: Math.min(Math.round(total), MAX_TIME_BANK_MINUTES), source };
}

/** "8", "8:00", "1h15", "45min" → minutos; outro texto → null. */
export function parseHours(text) {
  const value = fold(text).replace(/\s+/g, '');
  const only = value.match(/^(\d{1,3})(?:min|m)$/);
  if (only) return Number(only[1]);
  const match = value.match(/^(\d{1,3})(?:(?::|h)([0-5]?\d)?(?:min|m)?)?$/);
  return match ? Number(match[1]) * 60 + Number(match[2] || 0) : null;
}

/** Horas que a ausência vai abater: as digitadas ou a sugestão. `error` diz o que impede de salvar. */
export function timeBankHours(form, context) {
  const suggested = suggestTimeBankMinutes(form, context);
  if (!suggested) return { minutes: null, suggested: null, error: 'Informe o início e o fim da ausência para calcular as horas do banco.' };
  const text = String(form.time_bank_hours ?? '').trim();
  const minutes = text ? parseHours(text) : suggested.minutes;
  const away = Math.min(naive(form.ends_at) - naive(form.starts_at), MAX_TIME_BANK_MINUTES);
  const error = !minutes ? 'Informe as horas a abater no formato 8:00.' : minutes > away ? 'As horas a abater não podem passar do tempo da ausência.' : '';
  return { minutes: error ? null : minutes, suggested, typed: !!text, error };
}
