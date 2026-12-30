// Lançamento das ocorrências do cartão de ponto em "Ausências registradas" (hr_absences, via hr_command_v1).
// Este módulo só monta o plano: qual colaborador do LeoFlow, qual vínculo, qual tipo e qual intervalo.
// Quem grava é o diálogo, uma ausência por comando; o banco recusa sobreposição (HR_DUPLICATE_ABSENCE).
import { zonedDateTimeToInstant } from '@/lib/peopleCapacityDomain';
import { fold } from './timecardParser.js';

export const TIMECARD_ABSENCE_SOURCE = 'cartao_ponto';
const TIMEZONE = 'America/Sao_Paulo';

/** Grupos que o usuário liga e desliga no diálogo, e o tipo de ausência em que cada um vira. */
export const LAUNCH_CATEGORIES = Object.freeze({
  falta: { label: 'Faltas', type: 'falta', hint: 'Dia sem marcação descontado em folha (inclui suspensão)' },
  falta_banco: { label: 'Faltas compensadas no banco', type: 'falta', hint: 'Dia inteiro debitado do banco de horas' },
  atraso: { label: 'Atrasos', type: 'falta_parcial', hint: 'Do início da jornada até a entrada' },
  saida_antecipada: { label: 'Saídas antecipadas', type: 'falta_parcial', hint: 'Da saída até o fim da jornada' },
  justificado: { label: 'Atestados e afastamentos', type: 'afastamento', hint: 'Fora do índice de faltas' },
});
export const CATEGORY_OF = Object.freeze({
  falta: 'falta', suspensao: 'falta', falta_banco: 'falta_banco', atraso: 'atraso', saida_antecipada: 'saida_antecipada',
  atestado: 'justificado', afastamento: 'justificado',
});

export const LAUNCH_STATUS = Object.freeze({
  ready: 'Pronta para lançar',
  launched: 'Lançada',
  exists: 'Já está em Ausências',
  no_person: 'Sem cadastro no LeoFlow',
  ambiguous: 'Mais de um cadastro com essa matrícula ou nome',
  no_employment: 'Sem vínculo ativo na data',
  no_schedule: 'Sem horário no cartão para calcular o intervalo',
  review: 'Precisa de conferência',
  ignored: 'Deixado de fora',
});
/** Escolha "lançar com o nome da folha" para um cartão sem cadastro no LeoFlow. */
export const LINK_CARD_NAME = '__nome_da_folha';

const digits = value => String(value ?? '').replace(/\D/g, '').replace(/^0+/, '');
const clock = value => {
  const [hours, minutes] = String(value).split(':').map(Number);
  return hours * 60 + minutes;
};
/** Horários em minutos corridos a partir da meia-noite do dia; quem passa da meia-noite soma 24 h. */
export function timeline(times) {
  const result = [];
  for (const time of times || []) {
    let value = clock(time);
    while (result.length && value < result[result.length - 1]) value += 1440;
    result.push(value);
  }
  return result;
}
export const addDays = (date, days) => {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const civilAt = (date, minutes) => {
  const day = addDays(date, Math.floor(minutes / 1440));
  const rest = ((minutes % 1440) + 1440) % 1440;
  return { date: day, time: `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}` };
};
export const instantAt = (date, minutes) => {
  const local = civilAt(date, minutes);
  return zonedDateTimeToInstant({ date: local.date, time: local.time, timeZone: TIMEZONE, disambiguation: 'earlier' });
};

/** Colaborador do LeoFlow para o cartão: matrícula primeiro, depois o nome completo. */
export function matchEmployee(person, employees = []) {
  const pool = employees.filter(row => row.active !== false);
  const candidates = pool.length ? [pool, employees] : [employees];
  const code = digits(person.code);
  for (const list of candidates) {
    if (code) {
      const byCode = list.filter(row => digits(row.corporate_id) === code);
      if (byCode.length === 1) return { employee: byCode[0], by: 'matricula' };
      if (byCode.length > 1) return { ambiguous: true };
    }
    const name = fold(person.name);
    const byName = name ? list.filter(row => fold(row.name) === name) : [];
    if (byName.length === 1) return { employee: byName[0], by: 'nome' };
    if (byName.length > 1) return { ambiguous: true };
  }
  // Nome parecido: primeiro e último nome iguais, num só cadastro ("Maria Souza" × "MARIA DE LOURDES SOUZA").
  const [first, ...rest] = nameWords(person.name);
  const last = rest[rest.length - 1];
  if (first && last) {
    const similar = (pool.length ? pool : employees).filter(row => {
      const words = nameWords(row.name);
      return words[0] === first && words.length > 1 && words[words.length - 1] === last;
    });
    if (similar.length === 1) return { employee: similar[0], by: 'nome_parecido' };
  }
  return null;
}
const PARTICLES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const nameWords = name => fold(name).split(' ').filter(word => word && !PARTICLES.has(word));

const EMPLOYMENT_ORDER = { active: 0, pending: 1, inactive: 2, terminated: 3 };
/** Vínculo que cobre a data (admissão e desligamento), preferindo o ativo. */
export function employmentFor(employeeId, date, employments = []) {
  return employments
    .filter(row => row.employee_id === employeeId && row.status !== 'cancelled'
      && (!row.admission_date || row.admission_date <= date) && (!row.termination_date || row.termination_date >= date))
    .sort((a, b) => (EMPLOYMENT_ORDER[a.status] ?? 9) - (EMPLOYMENT_ORDER[b.status] ?? 9))[0] || null;
}

/** Intervalo da ausência em minutos a partir da meia-noite do dia, ou null quando não dá para calcular. */
export function absenceWindow(occurrence, schedules = {}) {
  const plan = timeline(schedules[occurrence.code]);
  if (plan.length < 2) return null;
  const start = plan[0];
  const end = plan[plan.length - 1];
  const punches = timeline(occurrence.punches).map(value => {
    let aligned = value;
    while (aligned < start - 720) aligned += 1440;
    return aligned;
  });
  const first = punches[0];
  const last = punches[punches.length - 1];
  if (occurrence.type === 'atraso') return first > start ? { start, end: Math.min(first, end) } : null;
  if (occurrence.type === 'saida_antecipada') return last < end ? { start: Math.max(last, start), end } : null;
  if (!punches.length) return { start, end };
  // Atestado de meio período: a parte da jornada sem marcação.
  const late = first - start;
  const early = end - last;
  if (late <= 0 && early <= 0) return null;
  return late >= early ? { start, end: first } : { start: last, end };
}

const overlaps = (row, startsAt, endsAt) => Date.parse(row.starts_at) < Date.parse(endsAt) && (!row.ends_at || Date.parse(row.ends_at) > Date.parse(startsAt));
const label = minutes => civilAt('2000-01-01', minutes).time;

/**
 * Plano de lançamento de um período do cartão de ponto.
 * @param {{ people: any[] }} summary resultado de summarizeTimecards
 * @param {{ employees?: any[], employments?: any[], absences?: any[] }} data base do LeoFlow (get_hr_workspace_v1)
 * @param {{ launched?: Record<string, string>, links?: Record<string, string> }} options
 *   launched: ocorrências já lançadas nesta análise (id → id da ausência);
 *   links: cadastro escolhido à mão para um cartão (id do cartão → id do colaborador; '' = não lançar;
 *   LINK_CARD_NAME = sem cadastro, lançar com o nome e a matrícula da folha).
 */
export function buildLaunchPlan(summary, data = {}, { launched = {}, links = {} } = {}) {
  const items = [];
  const people = [];
  for (const person of summary?.people || []) {
    const linked = links[person.id];
    const chosen = linked ? (data.employees || []).find(row => row.id === linked) : null;
    const match = linked === '' ? null : chosen ? { employee: chosen, by: 'manual' } : matchEmployee(person, data.employees || []);
    // Depois do primeiro lançamento a pessoa passa a existir e é reconhecida pela matrícula.
    const byName = !match && linked === LINK_CARD_NAME ? { name: person.name, corporate_id: digits(person.code) ? String(person.code).replace(/\D/g, '') : '' } : null;
    people.push({ card_id: person.id, name: person.name, code: person.code, employee_id: match?.employee?.id || null, employee_name: match?.employee?.name || null,
      match_by: match?.by || null, ambiguous: !!match?.ambiguous, ignored: linked === '', by_name: !!byName });
    for (const occurrence of person.occurrences) {
      const category = CATEGORY_OF[occurrence.type];
      const base = {
        id: occurrence.id, card_id: person.id, person_name: person.name, person_code: person.code, date: occurrence.date,
        weekday: occurrence.weekday, occurrence_type: occurrence.type, occurrence_label: occurrence.label, minutes: occurrence.minutes, bank_minutes: occurrence.impact === 'banco' ? occurrence.bank_minutes || 0 : 0,
        category: category || null, absence_type: category ? LAUNCH_CATEGORIES[category].type : null,
        employee_id: match?.employee?.id || null, employee_name: match?.employee?.name || null, match_by: match?.by || null,
      };
      if (!category || occurrence.minor || !occurrence.date) { items.push({ ...base, status: 'review' }); continue; }
      if (launched[occurrence.id]) { items.push({ ...base, status: 'launched', absence_id: launched[occurrence.id] }); continue; }
      if (!match && !byName) { items.push({ ...base, status: linked === '' ? 'ignored' : 'no_person' }); continue; }
      if (match?.ambiguous) { items.push({ ...base, status: 'ambiguous' }); continue; }
      const window = absenceWindow(occurrence, person.schedules);
      if (!window) { items.push({ ...base, status: 'no_schedule' }); continue; }
      const employment = match ? employmentFor(match.employee.id, occurrence.date, data.employments || []) : null;
      if (match && !employment) { items.push({ ...base, status: 'no_employment' }); continue; }
      let startsAt;
      let endsAt;
      try {
        startsAt = instantAt(occurrence.date, window.start);
        endsAt = instantAt(occurrence.date, window.end);
      } catch {
        items.push({ ...base, status: 'no_schedule' });
        continue;
      }
      const planned = { ...base, employment_id: employment?.id || null, ...(byName ? { person: byName } : {}), starts_at: startsAt, ends_at: endsAt, start_label: label(window.start), end_label: label(window.end) };
      const registered = match && (data.absences || []).find(row => (row.employee_id === match.employee.id || row.employment_id === employment.id)
        && ['confirmed', 'closed', 'approved', 'in_progress', 'completed'].includes(row.status)
        && (row.source === 'manual_daily_report' ? row.started_on <= occurrence.date && (!row.ended_on || row.ended_on > occurrence.date) : overlaps(row, startsAt, endsAt)));
      items.push(registered ? { ...planned, status: 'exists', absence_id: registered.id } : { ...planned, status: 'ready' });
    }
  }
  const order = { ready: 0, exists: 1, launched: 2 };
  items.sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || String(a.date).localeCompare(String(b.date)) || a.person_name.localeCompare(b.person_name, 'pt-BR'));
  const categories = Object.fromEntries(Object.keys(LAUNCH_CATEGORIES).map(key => [key, items.filter(item => item.category === key && item.status === 'ready').length]));
  return {
    items,
    categories,
    ready: items.filter(item => item.status === 'ready').length,
    blocked: items.filter(item => !['ready', 'exists', 'launched', 'review', 'ignored'].includes(item.status)).length,
    review: items.filter(item => item.status === 'review').length,
    done: items.filter(item => ['exists', 'launched'].includes(item.status)).length,
    people,
  };
}

// O que a folha debitou do banco de horas entra na ausência como banco de horas, até o tempo dela.
const bankMinutes = item => Math.min(item.bank_minutes || 0, Math.round((Date.parse(item.ends_at) - Date.parse(item.starts_at)) / 60000));
/** Corpo do comando "absence/save", igual ao do cadastro manual, com a origem marcada. */
export const launchPayload = (item, { timeBank = true } = {}) => ({
  ...(item.employment_id ? { employment_id: item.employment_id } : {}),
  type: item.absence_type,
  starts_at: item.starts_at,
  ends_at: item.ends_at,
  status: 'confirmed',
  source: TIMECARD_ABSENCE_SOURCE,
  ...(timeBank && item.absence_type !== 'afastamento' && bankMinutes(item) > 0 ? { time_bank_minutes: bankMinutes(item) } : {}),
});
/** Comando de cada item: o normal ou, sem cadastro, o que cria a pessoa com o nome da folha. */
export const launchCommand = (item, options) => (item.person
  ? { entity: 'absence', operation: 'save_anyone', payload: { person: item.person, absence: launchPayload(item, options) } }
  : { entity: 'absence', operation: 'save', payload: launchPayload(item, options) });

/** Identificador estável do envio: repetir o mesmo lançamento devolve o mesmo registro em vez de criar outro. */
export async function launchRequestId(sectorId, item) {
  const text = [TIMECARD_ABSENCE_SOURCE, sectorId, item.employment_id || `folha:${item.card_id}`, item.absence_type, item.starts_at, item.ends_at].join('|');
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
