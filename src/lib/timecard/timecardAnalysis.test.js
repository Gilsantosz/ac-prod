import { describe, expect, it } from 'vitest';
import { analyzeDay, analyzeTimecard, buildTimecardPeriods, noteKind, scheduleMinutes, summarizeTimecards } from './timecardAnalysis.js';
import { TIMECARD_COLUMNS } from './timecardParser.js';

const SCHEDULES = { '0241': ['14:30', '19:30', '20:00', '22:30'], '0242': ['09:30', '12:00', '12:30', '16:30'], '0300': ['22:00', '02:00', '03:00', '06:00'] };
const values = (partial = {}) => ({ ...Object.fromEntries(TIMECARD_COLUMNS.map(column => [column, 0])), ...partial });
const day = (overrides = {}) => ({ date: '2026-12-01', day: 1, weekday: 'TER', code: '0241', punches: [], note: '', values: values(), unread: [], ...overrides });

describe('analyzeDay', () => {
  it('calcula a jornada prevista, inclusive a que passa da meia-noite', () => {
    expect(scheduleMinutes(SCHEDULES['0241'])).toBe(450);
    expect(scheduleMinutes(SCHEDULES['0242'])).toBe(390);
    expect(scheduleMinutes(SCHEDULES['0300'])).toBe(420);
  });

  it('separa atraso, saída antecipada, minutos a menos e marcação incompleta', () => {
    const late = analyzeDay(day({ punches: ['18:48', '19:42', '20:10', '22:30'], values: values({ worked: 162, night: 30, bank_debit: 256 }) }), SCHEDULES);
    expect(late.occurrences[0]).toMatchObject({ type: 'atraso', impact: 'banco', minutes: 256, bank_minutes: 256, minor: false, detail: 'Entrada às 18:48 (previsto 14:30)' });
    const early = analyzeDay(day({ code: '0242', punches: ['09:24', '11:59', '12:36', '15:21'], values: values({ worked: 314, bank_debit: 76 }) }), SCHEDULES);
    expect(early.occurrences[0]).toMatchObject({ type: 'saida_antecipada', minutes: 76 });
    const interval = analyzeDay(day({ punches: ['14:29', '19:30', '20:48', '22:31'], values: values({ worked: 372, bank_debit: 48 }) }), SCHEDULES);
    expect(interval.occurrences[0]).toMatchObject({ type: 'debito_horas', minutes: 48 });
    const minor = analyzeDay(day({ punches: ['14:36', '19:30', '20:00', '22:30'], values: values({ bank_debit: 6 }) }), SCHEDULES);
    expect(minor.occurrences[0]).toMatchObject({ type: 'atraso', minor: true });
    const odd = analyzeDay(day({ punches: ['14:28', '19:34', '20:01'], values: values({ worked: 304, bank_debit: 146 }) }), SCHEDULES);
    expect(odd.occurrences[0]).toMatchObject({ type: 'marcacao_incompleta', impact: 'conferir', minutes: 146, minor: false });
  });

  it('distingue falta descontada, falta no banco, atestado, folga e dia sem marcação', () => {
    expect(analyzeDay(day({ values: values({ absence_late: 450 }) }), SCHEDULES).occurrences[0]).toMatchObject({ type: 'falta', impact: 'desconto', discount_minutes: 450, dsr_risk: true });
    expect(analyzeDay(day({ note: 'Debito Banco Horas', values: values({ bank_debit: 450 }) }), SCHEDULES).occurrences[0]).toMatchObject({ type: 'falta_banco', impact: 'banco', minutes: 450 });
    expect(analyzeDay(day({ note: 'Atestado Medico' }), SCHEDULES).occurrences[0]).toMatchObject({ type: 'atestado', impact: 'justificado', minutes: 450 });
    expect(analyzeDay(day({ punches: ['14:30', '18:30'], values: values({ worked: 240, certificate_afternoon: 210 }) }), SCHEDULES).occurrences[0]).toMatchObject({ type: 'atestado', minutes: 210 });
    expect(analyzeDay(day({ code: '9999', note: 'DSR' }), SCHEDULES)).toMatchObject({ status: 'folga', occurrences: [] });
    expect(analyzeDay(day({ code: '9997', punches: ['05:41', '14:36'], values: values({ overtime_100: 535 }) }), SCHEDULES)).toMatchObject({ status: 'trabalho_folga', occurrences: [] });
    expect(analyzeDay(day({ punches: ['14:34', '18:35'], values: values({ worked: 245, excused: 205 }) }), SCHEDULES).occurrences).toEqual([]);
    expect(analyzeDay(day(), SCHEDULES).occurrences[0]).toMatchObject({ type: 'sem_marcacao', impact: 'conferir' });
    expect(analyzeDay(day({ note: 'Férias' }), SCHEDULES)).toMatchObject({ status: 'ferias', occurrences: [] });
    expect(noteKind('Compensado')).toBe('folga');
    expect(noteKind('Suspensão disciplinar')).toBe('suspensao');
  });
});

const card = (code, name, { balance, credit = 0, debit = 0, absence = 0, late = 0, days = [] }) => ({
  id: `${code}|2026-11-15|2026-12-15`, source: 'ponto.pdf', period: { from: '2026-11-15', to: '2026-12-15' },
  employee: { code, name, role: 'OPERADOR', team: 'EQP', location: '', category: 'Mensalista' }, schedules: SCHEDULES,
  days, totals: { worked: 9000, night: 600, bank_credit: credit, bank_debit: debit, bank_balance: balance, absence, late, overtime_100: 0 },
});

describe('analyzeTimecard e summarizeTimecards', () => {
  it('calcula o saldo anterior, separa banco negativo e positivo e soma os descontos', () => {
    const negative = analyzeTimecard(card('1', 'ANA', { balance: -358, credit: 46, days: [day({ values: values({ bank_credit: 46 }), punches: ['14:30', '19:30', '20:00', '22:30'] })] }));
    expect(negative.bank).toMatchObject({ balance: -358, credit: 46, debit: 0, previous: -404, change: 46, status: 'negative' });
    expect(negative.warnings).toEqual([]);
    const positive = analyzeTimecard(card('2', 'BRUNO', { balance: 1050, credit: 36, debit: 37, absence: 450, late: 15, days: [
      day({ values: values({ absence_late: 450 }) }),
      day({ date: '2026-12-02', punches: ['14:45', '19:30', '20:00', '22:30'], values: values({ absence_late: 15 }) }),
    ] }));
    expect(positive.bank.status).toBe('positive');
    expect(positive.discount_minutes).toBe(465);
    expect(positive.warnings).toHaveLength(2);
    const summary = summarizeTimecards([positive, negative]);
    expect(summary.people.map(person => person.name)).toEqual(['ANA', 'BRUNO']);
    expect(summary.negative).toEqual({ count: 1, minutes: -358 });
    expect(summary.positive).toEqual({ count: 1, minutes: 1050 });
    expect(summary.discount).toEqual({ minutes: 465, people: 1 });
    expect(summary.full_absences).toMatchObject({ count: 1, people: 1 });
    expect(summary.byType.map(row => row.type)).toEqual(['falta', 'atraso']);
  });

  it('sem rodapé, deixa o saldo desconhecido e soma a coluna Falta/Atraso', () => {
    const person = analyzeTimecard({ ...card('3', 'CARLA', { balance: 0 }), totals: null, days: [day({ values: values({ absence_late: 30 }), punches: ['15:00', '19:30', '20:00', '22:30'] })] });
    expect(person.bank).toMatchObject({ balance: null, previous: null, status: 'unknown' });
    expect(person.discount_minutes).toBe(30);
    expect(person.warnings[0]).toMatch(/rodapé/);
  });

  it('avisa quando o saldo não foi lido ou as colunas vieram da posição padrão', () => {
    const person = analyzeTimecard({ ...card('4', 'DIEGO', { balance: null, days: [day({ punches: ['14:30', '19:30', '20:00', '22:30'] })] }), layout: { fromHeader: false } });
    expect(person.warnings).toEqual([expect.stringMatching(/saldo do banco de horas não foi lido/), expect.stringMatching(/cabeçalho da tabela não foi reconhecido/)]);
  });

  it('agrupa por período, do mais recente para o mais antigo', () => {
    const older = { ...card('1', 'ANA', { balance: 10 }), id: 'a', period: { from: '2026-10-15', to: '2026-11-14' } };
    const newer = card('1', 'ANA', { balance: -10 });
    const periods = buildTimecardPeriods([older, newer]);
    expect(periods.map(period => period.to)).toEqual(['2026-12-15', '2026-11-14']);
    expect(periods[0].summary.negative.count).toBe(1);
  });
});
