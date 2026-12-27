import { describe, expect, it } from 'vitest';
import {
  batchRequestId, buildSchedulePeriodPlan, capacityShiftTemplate, periodDates, scheduleBatches, shiftCandidates, shiftTemplate, suggestShiftTimes,
} from './peopleSchedulePeriod';

const data = () => ({
  employees: [
    { id: 'p1', name: 'Ana Teste' },
    { id: 'p2', name: 'Bruno Exemplo' },
    { id: 'p3', name: 'Carla Modelo' },
    { id: 'p4', name: 'Diego Fictício' },
  ],
  employments: [
    { id: 'e1', employee_id: 'p1', status: 'active', admission_date: '2020-01-01', calendar_id: 'cal' },
    { id: 'e2', employee_id: 'p2', status: 'active', admission_date: '2026-12-03' },
    { id: 'e3', employee_id: 'p3', status: 'active', admission_date: '2020-01-01' },
    { id: 'e4', employee_id: 'p4', status: 'terminated', admission_date: '2020-01-01' },
  ],
  calendars: [{ id: 'cal', validation_status: 'validated', days: [{ date: '2026-12-25', is_workday: false, holiday: true }] }],
  allocations: [
    { id: 'a1', employment_id: 'e1', employee_id: 'p1', cell_id: 'c1', cell_name: 'Montagem', shift: '2º Turno', valid_from: '2026-01-01', valid_until: null, allocation_fraction: 1 },
    { id: 'a2', employment_id: 'e2', employee_id: 'p2', cell_id: 'c1', cell_name: 'Montagem', shift: '2', valid_from: '2026-01-01', valid_until: '2026-12-04', allocation_fraction: 1 },
    { id: 'a3', employment_id: 'e3', employee_id: 'p3', cell_id: 'c2', cell_name: 'Pintura', shift: '1º Turno', valid_from: '2026-01-01', valid_until: null, allocation_fraction: 1 },
    { id: 'a4', employment_id: 'e4', employee_id: 'p4', cell_id: 'c1', cell_name: 'Montagem', shift: '2º Turno', valid_from: '2026-01-01', valid_until: null, allocation_fraction: 1 },
  ],
  schedules: [
    { id: 's1', employee_id: 'p1', work_date: '2026-12-02', shift: '2º Turno', starts_at: '2026-12-02T17:00:00.000Z', ends_at: '2026-12-03T01:00:00.000Z' },
  ],
});

const form = (extra = {}) => ({
  from: '2026-12-01', to: '2026-12-05', weekdays: [1, 2, 3, 4, 5], shift: '2º Turno',
  start: '14:00', end: '22:00', breakStart: '18:00', breakEnd: '19:00', employmentIds: ['e1', 'e2'], respectCalendar: true, ...extra,
});

describe('periodDates', () => {
  it('lista só os dias da semana escolhidos', () => {
    expect(periodDates('2026-12-01', '2026-12-07', [1, 2, 3, 4, 5])).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07']);
    expect(periodDates('2026-12-01', '2026-12-07', [6, 0])).toEqual(['2026-12-05', '2026-12-06']);
    expect(periodDates('2026-12-07', '2026-12-01', [1])).toEqual([]);
  });
});

describe('shiftTemplate', () => {
  it('calcula a jornada, inclusive a que cruza a meia-noite', () => {
    expect(shiftTemplate({ start: '06:00', end: '14:00' })).toMatchObject({ duration: 480, work: 480, pause: null });
    expect(shiftTemplate({ start: '22:00', end: '06:00', breakStart: '02:00', breakEnd: '03:00' })).toMatchObject({ duration: 480, work: 420, pause: { from: 240, to: 300 } });
  });
  it('recusa horários inválidos', () => {
    expect(shiftTemplate({ start: '08:00', end: '08:00' }).error).toMatch(/diferente/);
    expect(shiftTemplate({ start: '06:00', end: '14:00', breakStart: '05:00', breakEnd: '05:30' }).error).toMatch(/dentro da jornada/);
    expect(shiftTemplate({ start: '06:00', end: '14:00', breakStart: '10:00' }).error).toMatch(/início e o fim da pausa/);
    expect(shiftTemplate({ start: '00:00', end: '23:00' }).error).toMatch(/16 horas/);
    expect(shiftTemplate({ start: '6h', end: '14:00' }).error).toMatch(/hh:mm/);
  });
});

describe('buildSchedulePeriodPlan', () => {
  it('cria uma jornada por pessoa e dia, no formato do cadastro', () => {
    const plan = buildSchedulePeriodPlan(data(), form());
    expect(plan.error).toBeNull();
    const first = plan.days[0].records[0];
    expect(first).toEqual({
      employment_id: 'e1', allocation_id: 'a1', work_date: '2026-12-01', cell_id: 'c1', shift: '2º Turno',
      starts_at: '2026-12-01T17:00:00.000Z', ends_at: '2026-12-02T01:00:00.000Z', break_minutes: 60,
      break_intervals: [{ starts_at: '2026-12-01T21:00:00.000Z', ends_at: '2026-12-01T22:00:00.000Z' }],
    });
    // Ana: 01, 03, 04 (02 já tem jornada; 05 é sábado). Bruno: admitido em 03, alocação até 04.
    expect(plan.days.map((day) => [day.date, day.records.map((row) => row.employment_id)])).toEqual([
      ['2026-12-01', ['e1']], ['2026-12-03', ['e1', 'e2']], ['2026-12-04', ['e1', 'e2']],
    ]);
    expect(plan.totals).toEqual({ records: 5, people: 2, days: 3, minutes: 5 * 420 });
    expect(plan.skipped.map((row) => [row.name, row.reason, row.dates])).toEqual([
      ['Ana Teste', 'existing', ['2026-12-02']],
      ['Bruno Exemplo', 'before_admission', ['2026-12-01', '2026-12-02']],
    ]);
  });

  it('turno da noite termina no dia seguinte e pula feriado do calendário', () => {
    const plan = buildSchedulePeriodPlan(data(), form({ from: '2026-12-24', to: '2026-12-26', weekdays: [4, 5, 6], start: '22:00', end: '06:00', breakStart: '', breakEnd: '', employmentIds: ['e1'] }));
    expect(plan.days.map((day) => day.date)).toEqual(['2026-12-24', '2026-12-26']);
    expect(plan.days[0].records[0]).toMatchObject({ starts_at: '2026-12-25T01:00:00.000Z', ends_at: '2026-12-25T09:00:00.000Z', break_minutes: 0, break_intervals: [] });
    expect(plan.skipped).toEqual([expect.objectContaining({ reason: 'calendar', dates: ['2026-12-25'] })]);
    const ignoring = buildSchedulePeriodPlan(data(), form({ from: '2026-12-25', to: '2026-12-25', weekdays: [5], employmentIds: ['e1'], respectCalendar: false }));
    expect(ignoring.totals.records).toBe(1);
  });

  it('explica quem não tem alocação no turno e ignora vínculo encerrado', () => {
    const plan = buildSchedulePeriodPlan(data(), form({ employmentIds: ['e3', 'e4'] }));
    expect(plan.totals.records).toBe(0);
    expect(plan.skipped).toEqual([expect.objectContaining({ name: 'Carla Modelo', reason: 'no_allocation' })]);
  });

  it('não escolhe sozinho entre duas células com a mesma participação', () => {
    const base = data();
    base.allocations.push({ id: 'a5', employment_id: 'e1', employee_id: 'p1', cell_id: 'c9', cell_name: 'Solda', shift: '2º Turno', valid_from: '2026-01-01', allocation_fraction: 1 });
    expect(buildSchedulePeriodPlan(base, form({ employmentIds: ['e1'] })).skipped.map((row) => row.reason)).toContain('ambiguous');
    base.allocations[4].allocation_fraction = 0.5;
    expect(buildSchedulePeriodPlan(base, form({ employmentIds: ['e1'] })).days[0].records[0].cell_id).toBe('c1');
  });

  it('valida o formulário', () => {
    expect(buildSchedulePeriodPlan(data(), form({ to: '2026-11-30' })).error).toMatch(/posterior/);
    expect(buildSchedulePeriodPlan(data(), form({ to: '2027-03-01' })).error).toMatch(/até 62 dias/);
    expect(buildSchedulePeriodPlan(data(), form({ weekdays: [] })).error).toMatch(/dia da semana/);
    expect(buildSchedulePeriodPlan(data(), form({ employmentIds: [] })).error).toMatch(/colaborador/);
    expect(buildSchedulePeriodPlan(data(), form({ shift: '' })).error).toMatch(/turno/);
  });
});

describe('apoios do diálogo', () => {
  it('lista os alocados no turno com os dias sem jornada', () => {
    expect(shiftCandidates(data(), { from: '2026-12-01', to: '2026-12-05', shift: '2º Turno' })).toEqual([
      { employment_id: 'e1', employee_id: 'p1', name: 'Ana Teste', cells: ['Montagem'], allocated_days: 4, missing_days: 3 },
      { employment_id: 'e2', employee_id: 'p2', name: 'Bruno Exemplo', cells: ['Montagem'], allocated_days: 4, missing_days: 4 },
    ]);
  });

  it('sugere o horário mais comum do turno ou o padrão', () => {
    expect(suggestShiftTimes(data(), '2º Turno')).toMatchObject({ start: '14:00', end: '22:00', source: 'cadastro' });
    // Sem cadastro: jornada oficial do turno, com a ceia como intervalo.
    expect(suggestShiftTimes(data(), '3º Turno')).toEqual({ start: '21:45', end: '06:30', breakStart: '00:00', breakEnd: '00:45', weekdays: [1, 2, 3, 4, 5], source: 'padrao' });
  });

  it('usa primeiro o turno configurado na Capacidade: dias, horário e pausa no meio do turno', () => {
    const templates = [
      { code: 'T1', starts: '06:00:00', ends: '14:45:00', breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true },
      { code: 'T2', starts: '14:15:00', ends: '23:00:00', breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5, 6, 7], active: true },
      { code: 'T3', starts: '22:30:00', ends: '06:00:00', breaks: [], weekdays: [1, 2, 3, 4, 5], active: false },
    ];
    // Turno no horário oficial: a pausa vai para o almoço oficial (11:30–12:15).
    expect(capacityShiftTemplate(templates, '1º Turno')).toEqual({ start: '06:00', end: '14:45', breakStart: '11:30', breakEnd: '12:15', pauseMinutes: 45, weekdays: [1, 2, 3, 4, 5], code: 'T1' });
    // DS e DQ não é intervalo da jornada: com refeição + DS/DQ, a pausa continua sendo só a refeição.
    expect(capacityShiftTemplate([{ ...templates[0], breaks: [{ minutes: 45, kind: 'refeicao' }, { minutes: 15, kind: 'ds_dq' }] }], '1º Turno'))
      .toMatchObject({ breakStart: '11:30', breakEnd: '12:15', pauseMinutes: 45 });
    // Fora do horário oficial, a pausa continua no meio do turno.
    expect(capacityShiftTemplate([{ ...templates[0], ends: '14:00:00' }], '1º Turno')).toMatchObject({ breakStart: '09:45', breakEnd: '10:30' });
    const second = suggestShiftTimes(data(), '2', templates);
    expect(second).toMatchObject({ start: '14:15', end: '23:00', breakStart: '19:30', breakEnd: '20:15', weekdays: [1, 2, 3, 4, 5, 6, 0], source: 'capacidade' });
    expect(shiftTemplate(second).work).toBe(480);
    // Turno inativo na Capacidade não vale: volta para o padrão.
    expect(suggestShiftTimes(data(), '3º Turno', templates).source).toBe('padrao');
  });

  it('divide em lotes por dia e gera o mesmo identificador para o mesmo lote', async () => {
    const plan = buildSchedulePeriodPlan(data(), form());
    const batches = scheduleBatches(plan);
    expect(batches.map((batch) => [batch.date, batch.records.length])).toEqual([['2026-12-01', 1], ['2026-12-03', 2], ['2026-12-04', 2]]);
    const id = await batchRequestId('setor', batches[1].records);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await batchRequestId('setor', batches[1].records)).toBe(id);
    expect(await batchRequestId('setor', batches[2].records)).not.toBe(id);
  });
});
