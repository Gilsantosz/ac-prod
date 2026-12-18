import { describe, expect, it } from 'vitest';
import { analyzeTimecard, summarizeTimecards } from './timecardAnalysis.js';
import { TIMECARD_COLUMNS } from './timecardParser.js';
import { buildTimecardSchedulePlan, scheduleFromTimes } from './timecardSchedules.js';

const SCHEDULES = { '0241': ['14:30', '19:30', '20:00', '22:30'], '0300': ['22:00', '02:00', '03:00', '06:00'] };
const values = (partial = {}) => ({ ...Object.fromEntries(TIMECARD_COLUMNS.map((column) => [column, 0])), ...partial });
const day = (date, overrides = {}) => ({ date, day: Number(date.slice(8)), weekday: 'SEG', code: '0241', punches: ['14:30', '19:30', '20:00', '22:30'], note: '', values: values({ worked: 450 }), unread: [], ...overrides });
const card = (code, name, days) => ({
  id: `${code}|p`, source: 'ponto.pdf', period: { from: '2026-12-01', to: '2026-12-05' },
  employee: { code, name, role: 'OPERADOR', team: 'EQP', location: '', category: 'Mensalista' }, schedules: SCHEDULES, days,
  totals: { worked: 0, night: 0, bank_credit: 0, bank_debit: 0, bank_balance: 0, absence: 0, late: 0 },
});
const summary = (cards) => summarizeTimecards(cards.map(analyzeTimecard));

const DATA = {
  employees: [{ id: 'ana', name: 'Ana Exemplo', corporate_id: '012345', active: true }, { id: 'bruno', name: 'Bruno Teste', corporate_id: '900002', active: true }],
  employments: [{ id: 'ana-job', employee_id: 'ana', status: 'active', admission_date: '2020-01-01' }, { id: 'bruno-job', employee_id: 'bruno', status: 'active', admission_date: '2020-01-01' }],
  allocations: [{ id: 'a1', employment_id: 'ana-job', employee_id: 'ana', cell_id: 'c1', cell_name: 'Embalagem', shift: '2', valid_from: '2026-01-01', allocation_fraction: 1 }],
  schedules: [{ id: 's1', employee_id: 'ana', work_date: '2026-12-02', starts_at: '2026-12-02T17:30:00.000Z', ends_at: '2026-12-03T01:30:00.000Z' }],
};

describe('scheduleFromTimes', () => {
  it('lê entrada, intervalo e saída, inclusive o turno que passa da meia-noite', () => {
    expect(scheduleFromTimes(['14:30', '19:30', '20:00', '22:30'])).toEqual({ startMin: 870, duration: 480, breaks: [{ from: 300, to: 330 }], work: 450 });
    expect(scheduleFromTimes(['22:00', '02:00', '03:00', '06:00'])).toEqual({ startMin: 1320, duration: 480, breaks: [{ from: 240, to: 300 }], work: 420 });
    expect(scheduleFromTimes(['06:00', '14:00'])).toMatchObject({ duration: 480, breaks: [], work: 480 });
    expect(scheduleFromTimes(['06:00'])).toBeNull();
    expect(scheduleFromTimes(['06:00', 'x'])).toBeNull();
  });
});

describe('buildTimecardSchedulePlan', () => {
  const cards = [
    card('12345', 'ANA EXEMPLO', [
      day('2026-12-01'),
      day('2026-12-02'),
      day('2026-12-03', { punches: [], values: values({ absence_late: 450 }), note: 'Falta' }),
      day('2026-12-04', { code: '9999', punches: [], values: values(), note: 'DSR' }),
      day('2026-12-05', { code: '0300', punches: ['22:00', '02:00', '03:00', '06:00'] }),
    ]),
    card('900002', 'BRUNO TESTE', [day('2026-12-01')]),
    card('55', 'PESSOA SEM CADASTRO', [day('2026-12-01')]),
  ];

  it('cria a jornada prevista de cada dia de trabalho, inclusive os dias de falta', () => {
    const plan = buildTimecardSchedulePlan(summary(cards), DATA);
    expect(plan.days.map((row) => row.date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-05']);
    expect(plan.days[0].records[0]).toEqual({
      employment_id: 'ana-job', allocation_id: 'a1', work_date: '2026-12-01', cell_id: 'c1', shift: '2º Turno',
      starts_at: '2026-12-01T17:30:00.000Z', ends_at: '2026-12-02T01:30:00.000Z', break_minutes: 30,
      break_intervals: [{ starts_at: '2026-12-01T22:30:00.000Z', ends_at: '2026-12-01T23:00:00.000Z' }],
    });
    // Turno da noite: termina no dia seguinte, com o intervalo depois da meia-noite.
    expect(plan.days[2].records[0]).toMatchObject({ starts_at: '2026-12-06T01:00:00.000Z', ends_at: '2026-12-06T09:00:00.000Z', break_minutes: 60,
      break_intervals: [{ starts_at: '2026-12-06T05:00:00.000Z', ends_at: '2026-12-06T06:00:00.000Z' }] });
    expect(plan.totals).toMatchObject({ records: 3, people: 1, minutes: 450 + 450 + 420, existing: 1 });
  });

  it('explica quem fica de fora', () => {
    const plan = buildTimecardSchedulePlan(summary(cards), DATA);
    const byName = Object.fromEntries(plan.people.map((row) => [row.name, row]));
    expect(byName['ANA EXEMPLO']).toMatchObject({ status: 'ready', workdays: 4, planned: 3, existing: 1, places: ['Embalagem · 2º Turno'] });
    expect(byName['BRUNO TESTE']).toMatchObject({ status: 'no_allocation', planned: 0, skipped: { no_allocation: 1 } });
    expect(byName['PESSOA SEM CADASTRO']).toMatchObject({ status: 'no_person', skipped: { no_person: 1 } });
  });

  it('respeita o cadastro escolhido à mão e quem foi deixado de fora no lançamento', () => {
    const plan = buildTimecardSchedulePlan(summary(cards), DATA, { links: { '55|p': 'ana', '12345|p': '' } });
    const byName = Object.fromEntries(plan.people.map((row) => [row.name, row]));
    expect(byName['ANA EXEMPLO'].status).toBe('ignored');
    expect(byName['PESSOA SEM CADASTRO']).toMatchObject({ employee_id: 'ana', match_by: 'manual', planned: 1 });
  });
});
