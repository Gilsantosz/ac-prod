// Análise dos cartões de ponto lidos do PDF: ocorrências de ausência por dia, descontos em folha e banco de horas.
// Os números de horas vêm das colunas e do rodapé do próprio relatório (o sistema de ponto já aplicou tolerâncias
// e regras da empresa); a análise só classifica, soma e aponta o que precisa de conferência.
import { fold, TIMECARD_COLUMNS } from './timecardParser.js';

/** Abaixo disso, atrasos e saídas viram "minutos a menos" e ficam ocultos por padrão. */
export const MINOR_MINUTES = 10;
const TOLERANCE_MINUTES = 5;

export const OCCURRENCE_TYPES = Object.freeze({
  falta: { label: 'Falta', impact: 'desconto', full: true },
  falta_banco: { label: 'Falta compensada no banco', impact: 'banco', full: true },
  suspensao: { label: 'Suspensão', impact: 'desconto', full: true },
  atestado: { label: 'Atestado', impact: 'justificado', full: true },
  afastamento: { label: 'Afastamento ou licença', impact: 'justificado', full: true },
  atraso: { label: 'Atraso', impact: 'banco', full: false },
  saida_antecipada: { label: 'Saída antecipada', impact: 'banco', full: false },
  debito_horas: { label: 'Horas a menos', impact: 'banco', full: false },
  marcacao_incompleta: { label: 'Marcação incompleta', impact: 'conferir', full: false },
  sem_marcacao: { label: 'Dia sem marcação', impact: 'conferir', full: true },
});

export const IMPACT_LABELS = Object.freeze({
  desconto: 'Desconto em folha',
  banco: 'Banco de horas',
  justificado: 'Justificado',
  conferir: 'Conferir',
});

export const BANK_STATUS = Object.freeze({
  negative: { label: 'Negativo · cobrar' },
  positive: { label: 'Positivo · crédito' },
  zero: { label: 'Zerado' },
  unknown: { label: 'Sem saldo no relatório' },
});

const NON_WORK_CODES = Object.freeze({ '9997': 'Feriado', '9998': 'Compensado', '9999': 'DSR' });
const OVERTIME_KEYS = ['overtime_50', 'overtime_60', 'overtime_80', 'overtime_100'];

/** Classifica o texto que o relatório põe no lugar das marcações ("Feriado", "Debito Banco Horas"...). */
export function noteKind(note) {
  const text = fold(note);
  if (!text) return null;
  if (/atest|medic|declarac/.test(text)) return 'atestado';
  if (/ferias/.test(text)) return 'ferias';
  if (/afast|licenc|inss|auxilio|acident|matern|patern|nojo|gala|obito|casament|doacao/.test(text)) return 'afastamento';
  if (/suspens/.test(text)) return 'suspensao';
  if (/debito\s*(de\s*)?banco|folga\s*(de\s*)?banco|compensa\w*\s*(de\s*)?banco/.test(text)) return 'falta_banco';
  if (/falta/.test(text)) return 'falta';
  if (/feriado|dsr|descanso|compensad|folga|ponte/.test(text)) return 'folga';
  if (/abon/.test(text)) return 'abonado';
  return 'outro';
}

const clock = value => {
  const [hours, minutes] = String(value).split(':').map(Number);
  return hours * 60 + minutes;
};
/** Horários em minutos corridos; quem passa da meia-noite soma 24 h. */
function timeline(times) {
  const result = [];
  for (const time of times) {
    let value = clock(time);
    while (result.length && value < result[result.length - 1]) value += 1440;
    result.push(value);
  }
  return result;
}
/** Minutos previstos na jornada: soma dos pares entrada/saída do horário. */
export function scheduleMinutes(times) {
  const line = timeline(times || []);
  let total = 0;
  for (let index = 0; index + 1 < line.length; index += 2) total += line[index + 1] - line[index];
  return total || null;
}
const wrap = minutes => (minutes > 720 ? minutes - 1440 : minutes < -720 ? minutes + 1440 : minutes);

function occurrence(type, { discount = 0, bank = 0, minutes, detail = '', dsrRisk = false } = {}) {
  const config = OCCURRENCE_TYPES[type];
  const total = minutes ?? discount + bank;
  // Atestado e conferência mantêm o próprio impacto; nos demais, o que o relatório lançou decide.
  const impact = ['justificado', 'conferir'].includes(config.impact) ? config.impact : discount > 0 ? 'desconto' : bank > 0 ? 'banco' : config.impact;
  return { type, label: config.label, impact, minutes: total, discount_minutes: discount, bank_minutes: bank, detail, full_day: config.full,
    dsr_risk: dsrRisk && discount > 0, minor: !config.full && type !== 'marcacao_incompleta' && total < MINOR_MINUTES };
}

/** Situação de um dia e as ocorrências que ele gera. */
export function analyzeDay(day, schedules = {}) {
  const values = day.values || {};
  const schedule = schedules[day.code];
  const expected = schedule ? scheduleMinutes(schedule) : null;
  const kind = noteKind(day.note);
  const punches = day.punches || [];
  const discount = values.absence_late || 0;
  const bank = values.bank_debit || 0;
  const certificate = (values.certificate_morning || 0) + (values.certificate_afternoon || 0);
  const worked = (values.worked || 0) + (values.night || 0);
  const base = { status: 'trabalho', expected_minutes: expected, worked_minutes: worked, occurrences: [] };

  if (kind === 'ferias') return { ...base, status: 'ferias', expected_minutes: null };
  if (NON_WORK_CODES[day.code] || kind === 'folga') {
    return { ...base, status: punches.length || worked ? 'trabalho_folga' : 'folga', expected_minutes: null, label: NON_WORK_CODES[day.code] || day.note };
  }
  if (kind === 'atestado' || certificate > 0) {
    const occurrences = [occurrence('atestado', { minutes: certificate || values.excused || expected || 0, detail: day.note || 'Atestado de meio período' })];
    if (discount) occurrences.push(occurrence('falta', { discount, detail: 'Falta ou atraso além do atestado' }));
    return { ...base, status: 'justificado', occurrences };
  }
  if (kind === 'afastamento') return { ...base, status: 'justificado', occurrences: [occurrence('afastamento', { minutes: expected || 0, detail: day.note })] };
  if (kind === 'suspensao') return { ...base, status: 'ausente', occurrences: [occurrence('suspensao', { discount: discount || expected || 0, detail: day.note })] };
  if (kind === 'falta_banco') return { ...base, status: 'ausente', occurrences: [occurrence('falta_banco', { discount, bank: bank || (discount ? 0 : expected || 0), detail: `Dia inteiro debitado do banco ("${day.note}" no cartão)` })] };

  if (!punches.length) {
    if (kind === 'falta' || discount > 0) {
      return { ...base, status: 'ausente', occurrences: [occurrence('falta', { discount: discount || expected || 0, bank, detail: day.note || 'Sem marcações no dia de trabalho', dsrRisk: true })] };
    }
    if (bank > 0) return { ...base, status: 'ausente', occurrences: [occurrence('falta_banco', { bank, detail: day.note || 'Sem marcações; horas debitadas do banco' })] };
    if (values.excused > 0 || kind === 'abonado') return { ...base, status: 'abonado' };
    if (worked > 0) return base;
    if (!expected && !day.code) return { ...base, status: 'sem_jornada' };
    return { ...base, status: 'conferir', occurrences: [occurrence('sem_marcacao', { minutes: expected || 0, detail: day.note || 'Dia de trabalho sem marcações e sem horas no relatório' })] };
  }

  const occurrences = [];
  const deficit = discount + bank;
  if (punches.length % 2) {
    occurrences.push(occurrence('marcacao_incompleta', { discount, bank, detail: `${punches.length} marcação(ões): falta ${punches.length === 1 ? 'a saída' : 'uma batida'} no dia` }));
  } else if (deficit > 0) {
    const line = timeline(punches);
    const plan = schedule ? timeline(schedule) : [];
    const late = plan.length ? Math.max(0, wrap(line[0] - plan[0])) : 0;
    const early = plan.length ? Math.max(0, wrap(plan[plan.length - 1] - line[line.length - 1])) : 0;
    const type = late > TOLERANCE_MINUTES && late >= early ? 'atraso' : early > TOLERANCE_MINUTES ? 'saida_antecipada' : 'debito_horas';
    const detail = type === 'atraso' ? `Entrada às ${punches[0]} (previsto ${schedule[0]})`
      : type === 'saida_antecipada' ? `Saída às ${punches[punches.length - 1]} (previsto ${schedule[schedule.length - 1]})`
        : 'Intervalo maior ou minutos a menos na jornada';
    occurrences.push(occurrence(type, { discount, bank, detail }));
  }
  return { ...base, status: occurrences.length ? 'parcial' : 'trabalho', occurrences };
}

const sumDays = (days, key) => days.reduce((total, day) => total + (day.values?.[key] || 0), 0);

/** Resumo de um colaborador: banco de horas, descontos, extras e ocorrências dia a dia. */
export function analyzeTimecard(card) {
  const totals = card.totals || {};
  const days = card.days.map(day => ({ ...day, ...analyzeDay(day, card.schedules) }));
  const occurrences = days.flatMap(day => day.occurrences.map((item, index) => ({
    ...item, id: `${card.id}|${day.date || day.day}|${index}`, card_id: card.id, date: day.date, day: day.day, weekday: day.weekday,
    punches: day.punches, note: day.note, code: day.code,
  })));
  // Relatório só de banco de horas: não há dias para somar, e o que ele não traz fica sem valor (nunca zero).
  const bankOnly = card.kind === 'bank';
  const credit = totals.bank_credit ?? (bankOnly ? null : sumDays(card.days, 'bank_credit'));
  const debit = totals.bank_debit ?? (bankOnly ? null : sumDays(card.days, 'bank_debit'));
  const balance = totals.bank_balance ?? null;
  const change = credit != null && debit != null ? credit - debit : null;
  const previous = totals.bank_previous ?? (balance != null && change != null ? balance - change : null);
  const hasFooterDiscount = totals.absence != null || totals.late != null;
  const discount = hasFooterDiscount ? (totals.absence || 0) + (totals.late || 0) : sumDays(card.days, 'absence_late');
  const warnings = [];
  if (!card.totals) warnings.push('O rodapé com os totais não foi encontrado: o saldo do banco de horas fica sem valor.');
  else if (!bankOnly && balance == null) warnings.push('O saldo do banco de horas não foi lido no rodapé.');
  if (!bankOnly && card.layout?.fromHeader === false)
    warnings.push('O cabeçalho da tabela não foi reconhecido: as colunas foram lidas pela posição padrão. Confira os valores.');
  if (bankOnly && card.layout?.totalCheck === 'mismatch')
    warnings.push('A soma das linhas lidas não bate com o Total Geral do relatório: confira se todas as linhas foram lidas.');
  if (bankOnly && totals.bank_previous != null && change != null && balance != null && totals.bank_previous + change !== balance)
    warnings.push('No relatório, saldo anterior + créditos − débitos não dá o saldo atual. Confira no sistema de ponto.');
  // No histórico só ficam os dias com ocorrência: as somas por dia não fecham com o rodapé de propósito.
  if (!bankOnly && !card.compact) for (const [key, label] of [['bank_credit', 'créditos'], ['bank_debit', 'débitos']]) {
    if (totals[key] != null && totals[key] !== sumDays(card.days, key)) warnings.push(`A soma dos ${label} do banco nos dias não bate com o total do rodapé.`);
  }
  if (card.days.some(day => day.unread?.length)) warnings.push('Alguns valores da grade não foram associados a uma coluna.');
  const counts = {};
  for (const item of occurrences) counts[item.type] = (counts[item.type] || 0) + 1;
  return {
    id: card.id,
    code: card.employee.code,
    name: card.employee.name || `Matrícula ${card.employee.code}`,
    role: card.employee.role,
    team: card.employee.team,
    location: card.employee.location,
    category: card.employee.category,
    period: card.period,
    source: card.source,
    kind: bankOnly ? 'bank' : 'timecard',
    compact: !!card.compact,
    schedules: card.schedules,
    bank: {
      balance, credit, debit, change, previous,
      status: balance == null ? 'unknown' : balance < 0 ? 'negative' : balance > 0 ? 'positive' : 'zero',
    },
    // Como no rodapé do cartão: "Horas Trabalhadas" (diurnas) e "Hora Noturna" separadas.
    worked_minutes: totals.worked ?? (bankOnly ? null : sumDays(card.days, 'worked')),
    night_minutes: totals.night ?? (bankOnly ? null : sumDays(card.days, 'night')),
    excused_minutes: totals.excused ?? (bankOnly ? null : sumDays(card.days, 'excused')),
    absence_minutes: totals.absence ?? null,
    late_minutes: totals.late ?? null,
    discount_minutes: bankOnly && !hasFooterDiscount ? null : discount,
    overtime_minutes: OVERTIME_KEYS.reduce((total, key) => total + (totals[key] ?? sumDays(card.days, key)), 0),
    overtime: Object.fromEntries(OVERTIME_KEYS.map(key => [key, totals[key] ?? sumDays(card.days, key)])),
    days,
    occurrences,
    counts,
    absent_days: occurrences.filter(item => item.full_day && item.type !== 'sem_marcacao').length,
    warnings,
  };
}

const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');

/** Visão geral de todos os colaboradores de um período. */
export function summarizeTimecards(people) {
  const list = [...people].sort(byName);
  const negative = list.filter(person => person.bank.status === 'negative');
  const positive = list.filter(person => person.bank.status === 'positive');
  const occurrences = list.flatMap(person => person.occurrences.map(item => ({ ...item, person_name: person.name, person_code: person.code })));
  const relevant = occurrences.filter(item => !item.minor);
  const byType = Object.keys(OCCURRENCE_TYPES).map(type => {
    const rows = relevant.filter(item => item.type === type);
    return { type, label: OCCURRENCE_TYPES[type].label, impact: OCCURRENCE_TYPES[type].impact, count: rows.length, minutes: rows.reduce((total, item) => total + item.minutes, 0), people: new Set(rows.map(item => item.card_id)).size };
  }).filter(row => row.count > 0).sort((a, b) => b.count - a.count || b.minutes - a.minutes);
  const full = relevant.filter(item => item.full_day && item.type !== 'sem_marcacao');
  const partial = relevant.filter(item => ['atraso', 'saida_antecipada', 'debito_horas'].includes(item.type));
  const review = relevant.filter(item => item.impact === 'conferir');
  return {
    people: list,
    employees: list.length,
    negative: { count: negative.length, minutes: negative.reduce((total, person) => total + person.bank.balance, 0) },
    positive: { count: positive.length, minutes: positive.reduce((total, person) => total + person.bank.balance, 0) },
    zero: list.filter(person => person.bank.status === 'zero').length,
    unknown: list.filter(person => person.bank.status === 'unknown').length,
    bank_net: list.reduce((total, person) => total + (person.bank.balance || 0), 0),
    occurrences,
    full_absences: { count: full.length, people: new Set(full.map(item => item.card_id)).size, minutes: full.reduce((total, item) => total + item.minutes, 0) },
    partial: { count: partial.length, minutes: partial.reduce((total, item) => total + item.minutes, 0) },
    review: { count: review.length },
    minor: { count: occurrences.length - relevant.length },
    discount: { minutes: list.reduce((total, person) => total + (person.discount_minutes || 0), 0), people: list.filter(person => person.discount_minutes > 0).length },
    bank_debit: list.reduce((total, person) => total + (person.bank.debit || 0), 0),
    bank_credit: list.reduce((total, person) => total + (person.bank.credit || 0), 0),
    overtime: { minutes: list.reduce((total, person) => total + person.overtime_minutes, 0), people: list.filter(person => person.overtime_minutes > 0).length },
    byType,
    // Período com relatório só de banco de horas: a tela mostra saldos e esconde ausências e descontos.
    bank_only: list.length > 0 && list.every(person => person.kind === 'bank'),
    warnings: list.filter(person => person.warnings.length).length,
  };
}

/** Agrupa os cartões por período (pastas com mais de um mês) e analisa cada um. */
export function buildTimecardPeriods(cards) {
  const periods = new Map();
  for (const card of cards) {
    const key = `${card.period.from || '?'}|${card.period.to || '?'}`;
    if (!periods.has(key)) periods.set(key, { id: key, from: card.period.from, to: card.period.to, cards: [] });
    periods.get(key).cards.push(card);
  }
  return [...periods.values()]
    .map(period => ({ ...period, summary: summarizeTimecards(period.cards.map(analyzeTimecard)) }))
    .sort((a, b) => String(b.to || '').localeCompare(String(a.to || '')));
}

export const TIMECARD_VALUE_COLUMNS = TIMECARD_COLUMNS;
