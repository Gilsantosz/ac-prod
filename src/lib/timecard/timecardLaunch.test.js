import { describe, expect, it } from 'vitest';
import { analyzeTimecard, summarizeTimecards } from './timecardAnalysis.js';
import { TIMECARD_COLUMNS } from './timecardParser.js';
import { absenceWindow, buildLaunchPlan, employmentFor, launchPayload, launchRequestId, matchEmployee } from './timecardLaunch.js';

const SCHEDULES = { '0241': ['14:30', '19:30', '20:00', '22:30'], '0300': ['22:00', '02:00', '03:00', '06:00'] };
const values = (partial = {}) => ({ ...Object.fromEntries(TIMECARD_COLUMNS.map(column => [column, 0])), ...partial });
const day = (date, overrides = {}) => ({ date, day: Number(date.slice(8)), weekday: 'SEG', code: '0241', punches: [], note: '', values: values(), unread: [], ...overrides });
const card = (code, name, days) => ({
  id: `${code}|p`, source: 'ponto.pdf', period: { from: '2026-11-15', to: '2026-12-15' },
  employee: { code, name, role: 'OPERADOR', team: 'EQP', location: '', category: 'Mensalista' }, schedules: SCHEDULES, days,
  totals: { worked: 0, night: 0, bank_credit: 0, bank_debit: days.reduce((sum, item) => sum + item.values.bank_debit, 0), bank_balance: -60,
    absence: days.reduce((sum, item) => sum + item.values.absence_late, 0), late: 0 },
});

const DATA = {
  employees: [
    { id: 'ana', name: 'Ana Exemplo', corporate_id: '012345', active: true },
    { id: 'bruno', name: 'BRUNO TESTE', corporate_id: null, active: true },
    { id: 'old', name: 'Carla Antiga', corporate_id: '700', active: false },
  ],
  employments: [
    { id: 'ana-old', employee_id: 'ana', status: 'terminated', admission_date: '2020-01-01', termination_date: '2026-01-31' },
    { id: 'ana-job', employee_id: 'ana', status: 'active', admission_date: '2026-02-01', termination_date: null },
    { id: 'bruno-job', employee_id: 'bruno', status: 'active', admission_date: '2026-12-05', termination_date: null },
  ],
  absences: [{ id: 'hr-1', employee_id: 'ana', employment_id: 'ana-job', status: 'confirmed', type: 'falta', starts_at: '2026-12-03T17:30:00.000Z', ends_at: '2026-12-04T01:30:00.000Z' }],
};

describe('casamento com o cadastro do LeoFlow', () => {
  it('usa a matrícula sem zeros à esquerda e depois o nome completo', () => {
    expect(matchEmployee({ code: '12345', name: 'OUTRO NOME' }, DATA.employees)).toMatchObject({ employee: { id: 'ana' }, by: 'matricula' });
    expect(matchEmployee({ code: '500001', name: 'Bruno Teste' }, DATA.employees)).toMatchObject({ employee: { id: 'bruno' }, by: 'nome' });
    expect(matchEmployee({ code: '700', name: 'X' }, DATA.employees)).toMatchObject({ employee: { id: 'old' } });
    expect(matchEmployee({ code: '1', name: 'Ninguém' }, DATA.employees)).toBeNull();
    expect(matchEmployee({ code: '5', name: 'A' }, [{ id: 'x', corporate_id: '5' }, { id: 'y', corporate_id: '005' }])).toEqual({ ambiguous: true });
    expect(matchEmployee({ code: '42', name: 'ANA MARIA DE SOUZA EXEMPLO' }, DATA.employees)).toMatchObject({ employee: { id: 'ana' }, by: 'nome_parecido' });
    expect(matchEmployee({ code: '42', name: 'ANA EXEMPLO' }, [...DATA.employees, { id: 'ana2', name: 'Ana Paula Exemplo' }])).toMatchObject({ employee: { id: 'ana' }, by: 'nome' });
    expect(matchEmployee({ code: '42', name: 'ANA LUCIA EXEMPLO' }, [...DATA.employees, { id: 'ana2', name: 'Ana Paula Exemplo' }])).toBeNull();
  });

  it('escolhe o vínculo que cobre a data', () => {
    expect(employmentFor('ana', '2026-12-02', DATA.employments).id).toBe('ana-job');
    expect(employmentFor('ana', '2026-01-10', DATA.employments).id).toBe('ana-old');
    expect(employmentFor('bruno', '2026-11-20', DATA.employments)).toBeNull();
  });
});

describe('absenceWindow', () => {
  it('calcula o intervalo de falta, atraso, saída antecipada e turno que passa da meia-noite', () => {
    expect(absenceWindow({ type: 'falta', code: '0241', punches: [] }, SCHEDULES)).toEqual({ start: 870, end: 1350 });
    expect(absenceWindow({ type: 'atraso', code: '0241', punches: ['18:48', '19:42', '20:10', '22:30'] }, SCHEDULES)).toEqual({ start: 870, end: 1128 });
    expect(absenceWindow({ type: 'saida_antecipada', code: '0241', punches: ['14:30', '19:30', '20:00', '21:10'] }, SCHEDULES)).toEqual({ start: 1270, end: 1350 });
    expect(absenceWindow({ type: 'atraso', code: '0300', punches: ['00:10', '02:00', '03:00', '06:00'] }, SCHEDULES)).toEqual({ start: 1320, end: 1450 });
    expect(absenceWindow({ type: 'atestado', code: '0241', punches: ['14:30', '18:30'] }, SCHEDULES)).toEqual({ start: 1110, end: 1350 });
    expect(absenceWindow({ type: 'falta', code: '9999', punches: [] }, SCHEDULES)).toBeNull();
  });
});

describe('buildLaunchPlan', () => {
  const people = () => summarizeTimecards([
    analyzeTimecard(card('12345', 'ANA EXEMPLO', [
      day('2026-12-01', { values: values({ absence_late: 450 }) }),
      day('2026-12-02', { punches: ['18:48', '19:42', '20:10', '22:30'], values: values({ bank_debit: 256 }) }),
      day('2026-12-03', { note: 'Debito Banco Horas', values: values({ bank_debit: 450 }) }),
      day('2026-12-04', { punches: ['14:36', '19:30', '20:00', '22:30'], values: values({ bank_debit: 6 }) }),
      day('2026-12-07', { punches: ['14:28', '19:34', '20:01'], values: values({ bank_debit: 146 }) }),
    ])),
    analyzeTimecard(card('500001', 'BRUNO TESTE', [day('2026-11-20', { values: values({ absence_late: 450 }) }), day('2026-12-08', { note: 'Atestado Medico' })])),
    analyzeTimecard(card('999', 'DESCONHECIDO DA SILVA', [day('2026-12-01', { values: values({ absence_late: 450 }) })])),
  ]);

  it('monta cada ausência com tipo, vínculo e horário de Brasília e aponta o que não pode ser lançado', () => {
    const plan = buildLaunchPlan(people(), DATA);
    const byKey = Object.fromEntries(plan.items.map(item => [`${item.person_code}|${item.date}`, item]));
    expect(byKey['12345|2026-12-01']).toMatchObject({ status: 'ready', category: 'falta', absence_type: 'falta', employment_id: 'ana-job', starts_at: '2026-12-01T17:30:00.000Z', ends_at: '2026-12-02T01:30:00.000Z', start_label: '14:30', end_label: '22:30' });
    expect(byKey['12345|2026-12-02']).toMatchObject({ status: 'ready', category: 'atraso', absence_type: 'falta_parcial', starts_at: '2026-12-02T17:30:00.000Z', ends_at: '2026-12-02T21:48:00.000Z' });
    expect(byKey['12345|2026-12-03']).toMatchObject({ status: 'exists', category: 'falta_banco', absence_id: 'hr-1' });
    expect(byKey['12345|2026-12-04']).toMatchObject({ status: 'review' });
    expect(byKey['12345|2026-12-07']).toMatchObject({ status: 'review', occurrence_type: 'marcacao_incompleta' });
    expect(byKey['500001|2026-11-20']).toMatchObject({ status: 'no_employment', employee_id: 'bruno' });
    expect(byKey['500001|2026-12-08']).toMatchObject({ status: 'ready', category: 'justificado', absence_type: 'afastamento' });
    expect(byKey['999|2026-12-01']).toMatchObject({ status: 'no_person' });
    expect(plan).toMatchObject({ ready: 3, done: 1, blocked: 2, review: 2, categories: { falta: 1, atraso: 1, justificado: 1, falta_banco: 0, saida_antecipada: 0 } });
    expect(plan.items[0].status).toBe('ready');
    expect(plan.people.find(row => row.code === '999')).toMatchObject({ employee_id: null, match_by: null });
  });

  it('usa o cadastro escolhido à mão e deixa de fora quem foi marcado para não lançar', () => {
    const plan = buildLaunchPlan(people(), DATA, { links: { '999|p': 'bruno', '12345|p': '' } });
    expect(plan.items.find(row => row.person_code === '999')).toMatchObject({ status: 'no_employment', employee_id: 'bruno', match_by: 'manual' });
    expect(plan.items.filter(row => row.person_code === '12345' && row.status !== 'review').every(row => row.status === 'ignored')).toBe(true);
    expect(plan.people.find(row => row.code === '12345')).toMatchObject({ ignored: true });
  });

  it('marca o que já foi lançado nesta análise e monta o comando igual ao cadastro manual', async () => {
    const first = buildLaunchPlan(people(), DATA);
    const item = first.items.find(row => row.category === 'atraso');
    const plan = buildLaunchPlan(people(), DATA, { launched: { [item.id]: 'hr-9' } });
    expect(plan.items.find(row => row.id === item.id)).toMatchObject({ status: 'launched', absence_id: 'hr-9' });
    // Horas debitadas do banco viram ausência por banco de horas, até o tempo dela; afastamento nunca.
    expect(launchPayload({ ...item, bank_minutes: 500 })).toMatchObject({ type: 'falta_parcial', time_bank_minutes: 258 });
    expect(launchPayload({ ...item, bank_minutes: 60 }, { timeBank: false })).not.toHaveProperty('time_bank_minutes');
    expect(launchPayload({ ...item, absence_type: 'afastamento', bank_minutes: 60 })).not.toHaveProperty('time_bank_minutes');
    expect(launchPayload({ ...item, bank_minutes: 0 })).toEqual({ employment_id: 'ana-job', type: 'falta_parcial', starts_at: '2026-12-02T17:30:00.000Z', ends_at: '2026-12-02T21:48:00.000Z', status: 'confirmed', source: 'cartao_ponto' });
    const id = await launchRequestId('LSM', item);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await launchRequestId('LSM', item)).toBe(id);
    expect(await launchRequestId('OUTRO', item)).not.toBe(id);
  });
});
