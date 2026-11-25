import { describe, expect, it } from 'vitest';
import { buildPeopleDayOutlook, buildVacationDeadlineAlerts } from './peopleDayOutlook';

const data = {
  sector_id: 'lsm', cells: [{ id: 'cut', name: 'Corte' }, { id: 'pack', name: 'Embalagem' }],
  employees: [
    { id: 'a', name: 'Ana', source_details: { cell_name: 'Corte', shift: '1º Turno' } },
    { id: 'b', name: 'Bruno', source_details: { cell_name: 'Corte', shift: '1º Turno' } },
    { id: 'c', name: 'Carla', source_details: { cell_name: 'Embalagem', shift: '2º Turno' } },
    { id: 'd', name: 'Davi', source_details: { cell_name: 'Embalagem', shift: '2º Turno' } },
  ],
  vacations: [
    { id: 'v1', employee_id: 'a', start_date: '2026-11-20', end_date: '2026-11-30', status: 'approved' },
    { id: 'v2', employee_id: 'c', start_date: '2026-11-26', end_date: '2026-12-05', status: 'draft' },
  ],
  absences: [{ id: 'x', employee_id: 'b', type: 'falta_parcial', status: 'confirmed', starts_at: '2026-11-25T06:00:00-03:00', ends_at: '2026-11-25T08:00:00-03:00' }],
};

describe('hoje e amanhã', () => {
  it('lista quem está fora por célula e turno sem contar ausência parcial como pessoa perdida', () => {
    const today = buildPeopleDayOutlook(data, {}, '2026-11-25');
    expect(today).toMatchObject({ registered: 4, away: 2, available: 3, planned: 0 });
    const cut = today.rows.find(row => row.cell === 'Corte');
    expect(cut).toMatchObject({ registered: 2, available: 1 });
    expect(cut.away.map(item => [item.name, item.reason, item.partial || false])).toEqual([['Ana', 'Férias', false], ['Bruno', 'Falta parcial', true]]);
  });
  it('mostra férias em planejamento à parte, sem reduzir a equipe disponível', () => {
    const tomorrow = buildPeopleDayOutlook(data, {}, '2026-11-26');
    expect(tomorrow).toMatchObject({ away: 1, planned: 1, available: 3 });
    expect(tomorrow.rows.find(row => row.cell === 'Embalagem').planned[0]).toMatchObject({ name: 'Carla', reason: 'Férias em planejamento' });
  });
});

it('ausência com tipo restrito não vira parcial: conta como fora com disponibilidade em faixa', () => {
  const restricted = { ...data, vacations: [], absences: [{ id: 'r', employee_id: 'b', type: 'ausencia', status: 'confirmed', starts_at: '2026-11-25T00:00:00-03:00', ends_at: '2026-11-26T00:00:00-03:00' }] };
  const today = buildPeopleDayOutlook(restricted, {}, '2026-11-25');
  expect(today).toMatchObject({ away: 1, available: 3, uncertain: 1 });
  const cut = today.rows.find(row => row.cell === 'Corte');
  expect(cut).toMatchObject({ available: 1, uncertain: 1 });
  expect(cut.away[0]).toMatchObject({ reason: 'Ausência', partial: false, restricted: true });
});

describe('férias perto do limite', () => {
  const periods = [
    { id: 'p1', employee_id: 'b', acquisition_end: '2025-12-31', concession_end: '2026-12-31', available_days: 30 },
    { id: 'p2', employee_id: 'a', acquisition_end: '2025-12-15', concession_end: '2026-12-15', available_days: 30 },
    { id: 'p3', employee_id: 'c', acquisition_end: '2025-11-01', concession_end: '2026-11-01', available_days: null },
    { id: 'p4', employee_id: 'd', acquisition_end: '2026-06-01', concession_end: '2027-06-01', available_days: 30 },
    { id: 'p5', employee_id: 'd', acquisition_end: '2025-01-01', concession_end: '2026-12-01', available_days: 0 },
  ];
  it('avisa os períodos sem férias marcadas até o limite, vencidos primeiro', () => {
    const rows = buildVacationDeadlineAlerts({ ...data, vacation_periods: periods }, '2026-11-25');
    expect(rows.map(row => [row.name, row.days_left, row.overdue])).toEqual([['Carla', -24, true], ['Bruno', 36, false]]);
    expect(rows[0].available_days).toBeNull();
  });
  it('respeita o recorte de colaboradores', () => {
    expect(buildVacationDeadlineAlerts({ ...data, vacation_periods: periods }, '2026-11-25', { employeeIds: new Set(['b']) }).map(row => row.name)).toEqual(['Bruno']);
  });
});
