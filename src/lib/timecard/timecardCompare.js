// Comparativo entre o que foi lançado no LeoFlow e a folha de ponto carregada, dia a dia por pessoa.
// Lançamento = Ausências registradas à mão + relatório manual. O que foi lançado a partir da própria folha
// (origem cartao_ponto) aparece à parte: comparar a folha com ela mesma não confere nada.
// Só lê: quem corrige é o usuário, no registro ou no lançamento pela folha.
import { MINOR_MINUTES } from './timecardAnalysis.js';
import { fold, formatMinutes } from './timecardParser.js';
import { CATEGORY_OF, LAUNCH_CATEGORIES, TIMECARD_ABSENCE_SOURCE, absenceWindow, addDays, employmentFor, instantAt, matchEmployee, timeline } from './timecardLaunch.js';

export const COMPARE_STATUS = Object.freeze({
  different: { label: 'Divergente', hint: 'Lançado de um jeito, na folha está de outro' },
  only_system: { label: 'Só no lançamento', hint: 'Lançado aqui, mas a folha não mostra a ausência' },
  only_card: { label: 'Só na folha', hint: 'Está na folha e ninguém lançou' },
  match: { label: 'Confere', hint: 'Lançamento e folha dizem o mesmo' },
  no_card: { label: 'Sem folha', hint: 'A folha dessa pessoa não está na carga' },
  from_card: { label: 'Lançado pela folha', hint: 'O registro foi criado a partir da própria folha' },
});
/** O que pede ação do usuário. */
export const COMPARE_PENDING = Object.freeze(['different', 'only_system', 'only_card']);

const COUNTED = ['confirmed', 'closed', 'approved', 'in_progress', 'completed'];
const KIND_OF_ABSENCE = { falta: 'full', falta_parcial: 'partial', afastamento: 'leave' };
const KIND_OF_OCCURRENCE = {
  falta: 'full', falta_banco: 'full', suspensao: 'full', atestado: 'leave', afastamento: 'leave',
  atraso: 'partial', saida_antecipada: 'partial', debito_horas: 'partial', marcacao_incompleta: 'review', sem_marcacao: 'review',
};
const ABSENCE_LABEL = { falta: 'Falta', falta_parcial: 'Falta parcial', afastamento: 'Afastamento' };
const isManual = row => row.source === 'manual_daily_report';
const civilDay = value => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(value));
const midnight = value => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)) === '00:00';
const hours = minutes => `${formatMinutes(minutes)} h`;

/** Pares entrada/saída do horário do dia, em instantes. Sem horário (folga, folha enxuta), null. */
function workSegments(date, code, schedules) {
  const plan = timeline(schedules?.[code]);
  if (plan.length < 2) return null;
  try {
    const segments = [];
    for (let index = 0; index + 1 < plan.length; index += 2) segments.push([Date.parse(instantAt(date, plan[index])), Date.parse(instantAt(date, plan[index + 1]))]);
    return segments;
  } catch { return null; }
}
const overlapMinutes = (segments, start, end) => segments.reduce((total, [from, to]) => total + Math.max(0, Math.min(to, end) - Math.max(from, start)), 0) / 60000;

/** Dias do período da folha em que o lançamento vale, com os minutos de trabalho atingidos (null = não dá para saber). */
function entryDays(entry, card, period) {
  const manual = isManual(entry);
  const partial = entry.type === 'falta_parcial';
  const start = manual ? null : Date.parse(entry.starts_at);
  const end = manual ? null : entry.ends_at ? Date.parse(entry.ends_at) : Infinity;
  const first = manual ? entry.started_on : civilDay(entry.starts_at);
  // Primeiro dia que já não vale. O relatório manual e o "dia inteiro" (00h às 00h) falam em dias, não em horas.
  const byDays = manual || (midnight(entry.starts_at) && (!entry.ends_at || midnight(entry.ends_at)));
  const until = manual ? (entry.type === 'afastamento' ? entry.ended_on || null : addDays(first, 1))
    : !entry.ends_at ? null : byDays ? civilDay(entry.ends_at) : addDays(civilDay(new Date(end - 1)), 1);
  const from = period.from && first < period.from ? period.from : first;
  const last = [until && addDays(until, -1), period.to].filter(Boolean).sort()[0] || first;
  if (from > last) return [];
  const reported = manual && partial && entry.reported_hours != null ? Math.round(Number(entry.reported_hours) * 60) : null;
  const total = manual ? reported : end === Infinity ? null : Math.round((end - start) / 60000);
  if (!card) {
    const days = [];
    for (let date = from; date <= last && days.length < 400; date = addDays(date, 1)) days.push({ date, minutes: total });
    return days;
  }
  const days = [];
  for (const day of card.days || []) {
    const segments = day.date && workSegments(day.date, day.code, card.schedules);
    if (!segments) continue;
    if (byDays) { if (day.date >= from && day.date <= last) days.push({ date: day.date, minutes: manual ? reported : null }); }
    else { const minutes = overlapMinutes(segments, start, end); if (minutes > 0) days.push({ date: day.date, minutes: Math.round(minutes) }); }
  }
  if (days.length) return days;
  return first >= from ? [{ date: first, minutes: total }] : [];
}

function cardSide(day, compact) {
  const relevant = (day?.occurrences || []).filter(item => !item.minor);
  const order = ['full', 'leave', 'partial', 'review'];
  const main = [...relevant].sort((a, b) => order.indexOf(KIND_OF_OCCURRENCE[a.type]) - order.indexOf(KIND_OF_OCCURRENCE[b.type]))[0];
  if (main) return { kind: KIND_OF_OCCURRENCE[main.type], label: main.label, minutes: main.minutes, occurrence: { ...main, date: day.date, code: day.code, punches: day.punches || [] } };
  const minor = (day?.occurrences || [])[0];
  const states = { ferias: 'Férias', folga: day?.label || 'Folga', trabalho_folga: 'Trabalho em folga', abonado: 'Dia abonado', sem_jornada: 'Sem jornada' };
  if (!day) return { kind: 'missing', label: compact ? 'Sem ocorrência no dia' : 'Dia fora da folha' };
  if (states[day.status]) return { kind: day.status, label: states[day.status] };
  return { kind: 'worked', label: 'Trabalhou', minutes: minor?.minutes || 0 };
}

function verdict(system, card) {
  if (system.kind === card.kind) {
    if (card.kind !== 'partial' || system.minutes == null || Math.abs(system.minutes - card.minutes) <= MINOR_MINUTES) return { status: 'match', reason: '' };
    return { status: 'different', reason: `Lançado ${hours(system.minutes)}; a folha mostra ${hours(card.minutes)}` };
  }
  if (['full', 'partial', 'leave'].includes(card.kind)) return { status: 'different', reason: `Lançado como ${system.label.toLowerCase()}; na folha é ${card.label.toLowerCase()}` };
  if (card.kind === 'review') return { status: 'different', reason: `${card.label} na folha: confira as batidas` };
  if (card.kind === 'ferias') return { status: 'different', reason: 'Na folha a pessoa estava de férias' };
  if (card.kind === 'abonado') return { status: 'different', reason: 'Na folha o dia foi abonado' };
  if (card.kind === 'worked') return { status: 'only_system', reason: card.minutes ? `A folha mostra só ${hours(card.minutes)} a menos` : 'A folha mostra o dia trabalhado' };
  if (card.kind === 'missing') return { status: 'only_system', reason: card.label === 'Dia fora da folha' ? 'A folha não traz esse dia' : 'A folha não tem ocorrência nesse dia' };
  return { status: 'only_system', reason: `Na folha o dia é ${card.label === 'DSR' ? 'DSR' : card.label.toLowerCase()}` };
}

/** Sugestão para corrigir o registro com o que está na folha. */
function suggestionFor(occurrence, card) {
  const category = occurrence && CATEGORY_OF[occurrence.type];
  const window = category && absenceWindow(occurrence, card.schedules);
  if (!window) return null;
  try { return { type: LAUNCH_CATEGORIES[category].type, label: occurrence.label, starts_at: instantAt(occurrence.date, window.start), ends_at: instantAt(occurrence.date, window.end) }; }
  catch { return null; }
}

function systemSide(rows) {
  const entry = kind => rows.find(row => KIND_OF_ABSENCE[row.entry.type] === kind);
  const kind = entry('full') ? 'full' : entry('leave') ? 'leave' : 'partial';
  const main = entry(kind) || rows[0];
  const minutes = kind === 'partial' ? (rows.some(row => row.minutes == null) ? null : rows.reduce((total, row) => total + row.minutes, 0)) : null;
  return { kind, label: ABSENCE_LABEL[main.entry.type] || 'Ausência', minutes };
}

/** Junta dias seguidos do mesmo lançamento com o mesmo resultado (um afastamento de 20 dias vira uma linha). */
function mergeDays(rows) {
  const merged = [];
  for (const row of rows) {
    const last = merged.at(-1);
    const same = last && row.entries.length && last.card_id === row.card_id && last.status === row.status && last.reason === row.reason && last.card_label === row.card_label &&
      last.entries.map(item => item.id).join() === row.entries.map(item => item.id).join() && row.workday_after === last.date_to;
    if (same) Object.assign(last, { date_to: row.date_to, days: last.days + 1 });
    else merged.push({ ...row });
  }
  return merged;
}

/**
 * @param {{ people: any[] }} summary resultado de summarizeTimecards
 * @param {{ employees?: any[], employments?: any[], absences?: any[] }} data base do LeoFlow no período da folha
 * @param {{ period: { from?: string, to?: string }, links?: Record<string, string> }} options
 */
export function buildTimecardComparison(summary, data = {}, { period = {}, links = {} } = {}) {
  const cards = (summary?.people || []).filter(person => person.kind !== 'bank');
  const employees = new Map((data.employees || []).map(row => [row.id, row]));
  const owner = new Map((data.employments || []).map(row => [row.id, row.employee_id]));
  const cardOf = new Map();
  for (const card of cards) {
    const linked = links[card.id];
    const employee = (linked && employees.get(linked)) || matchEmployee(card, data.employees || [])?.employee;
    if (employee && !cardOf.has(employee.id)) cardOf.set(employee.id, card);
  }
  const cardList = cards.map(card => ({ id: card.id, name: card.name, corporate_id: card.code }));
  const findCard = (employeeId, name, number) => {
    if (cardOf.has(employeeId)) return cardOf.get(employeeId);
    const found = matchEmployee({ name, code: number }, cardList)?.employee;
    return found ? cards.find(card => card.id === found.id) : null;
  };

  const byDay = new Map();
  const loose = [];
  for (const entry of data.absences || []) {
    if (!COUNTED.includes(entry.status) || !KIND_OF_ABSENCE[entry.type]) continue;
    const employeeId = entry.employee_id || owner.get(entry.employment_id) || null;
    const person = employees.get(employeeId);
    const name = person?.name || entry.reported_name || 'Colaborador';
    const card = findCard(employeeId, name, person?.corporate_id);
    const days = entryDays(entry, card, period);
    if (!days.length) continue;
    if (!card) {
      if (entry.source !== TIMECARD_ABSENCE_SOURCE) loose.push({
        id: `sem-folha|${entry.id}`, status: 'no_card', reason: COMPARE_STATUS.no_card.hint, card_id: null, employee_id: employeeId, person_name: name, person_code: person?.corporate_id || '',
        date_from: days[0].date, date_to: days.at(-1).date, days: days.length, system_label: ABSENCE_LABEL[entry.type], system_minutes: entry.type === 'falta_parcial' ? days[0].minutes : null,
        card_label: '', card_minutes: null, entries: [entry], occurrence: null, suggestion: null,
      });
      continue;
    }
    for (const day of days) {
      const key = `${card.id}|${day.date}`;
      if (!byDay.has(key)) byDay.set(key, { card, date: day.date, employeeId, name, rows: [] });
      byDay.get(key).rows.push({ entry, minutes: day.minutes });
    }
  }

  const rows = [];
  for (const card of cards) {
    const days = new Map((card.days || []).filter(day => day.date).map(day => [day.date, day]));
    const dates = [...new Set([...days.keys(), ...[...byDay.values()].filter(item => item.card === card).map(item => item.date)])].sort();
    const mine = [];
    let previous = null;
    for (const date of dates) {
      const day = days.get(date);
      const launched = byDay.get(`${card.id}|${date}`);
      const side = cardSide(day, card.compact);
      const base = { card_id: card.id, person_name: card.name, person_code: card.code, date_from: date, date_to: date, days: 1, card_label: side.label, card_minutes: side.minutes ?? null,
        punches: day?.punches || [], occurrence: side.occurrence || null, suggestion: side.occurrence ? suggestionFor(side.occurrence, card) : null, workday_after: previous };
      if (launched) {
        const manual = launched.rows.filter(row => row.entry.source !== TIMECARD_ABSENCE_SOURCE);
        const system = systemSide(manual.length ? manual : launched.rows);
        const result = manual.length ? verdict(system, side) : { status: 'from_card', reason: '' };
        mine.push({ ...base, ...result, id: `${card.id}|${date}`, employee_id: launched.employeeId, system_label: system.label, system_minutes: system.minutes, entries: launched.rows.map(row => row.entry) });
      } else if (side.occurrence && CATEGORY_OF[side.occurrence.type]) {
        const employee = [...cardOf].find(([, value]) => value === card)?.[0] || null;
        mine.push({ ...base, id: `${card.id}|${date}`, status: 'only_card', reason: employee && !employmentFor(employee, date, data.employments || []) ? 'Fora do período do vínculo' : '', employee_id: employee, system_label: '', system_minutes: null, entries: [] });
      }
      // Folga e fim de semana não quebram a sequência de um afastamento.
      if (!day || workSegments(date, day.code, card.schedules) || launched) previous = date;
    }
    rows.push(...mergeDays(mine));
  }
  rows.push(...loose);
  const rank = Object.keys(COMPARE_STATUS);
  rows.sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status) || String(a.date_from).localeCompare(String(b.date_from)) || fold(a.person_name).localeCompare(fold(b.person_name)));
  const counts = Object.fromEntries(rank.map(status => [status, rows.filter(row => row.status === status).length]));
  return { rows, counts, pending: COMPARE_PENDING.reduce((total, status) => total + counts[status], 0), people: cards.length };
}
