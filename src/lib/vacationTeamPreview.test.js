import { describe, expect, it } from 'vitest';
import { ownVacationOverlap, vacationTeamPreview } from './vacationTeamPreview';

const person = (id, cell = 'Corte', shift = '1º Turno') => ({ id, name: `Pessoa ${id}`, active: true, source_details: { cell_name: cell, shift } });
const data = {
  sector_id: 's',
  employees: [person('a'), person('b'), person('c'), person('d'), person('x', 'Bordo')],
  vacations: [
    { id: 'v1', employee_id: 'b', start_date: '2026-12-05', end_date: '2026-12-20', status: 'approved' },
    { id: 'v2', employee_id: 'c', start_date: '2026-12-18', end_date: '2026-12-25', status: 'draft' },
    { id: 'v3', employee_id: 'd', start_date: '2026-12-01', end_date: '2026-12-31', status: 'cancelled' },
    { id: 'v4', employee_id: 'x', start_date: '2026-12-01', end_date: '2026-12-31', status: 'approved' },
  ],
};

describe('prévia das férias na equipe', () => {
  it('counts colleagues of the same cell and shift on the chosen dates and finds the worst day', () => {
    const preview = vacationTeamPreview(data, { employeeId: 'a', start: '2026-12-10', end: '2026-12-19' });
    expect(preview.teamSize).toBe(4);
    expect(preview.colleagues.map(row => row.employee_id)).toEqual(['b', 'c']);
    expect(preview.worst).toEqual({ date: '2026-12-18', available: 1, out: 3 });
    expect(preview.level).toBe('critical');
  });
  it('ignores cancelled vacations, other teams and the record being edited', () => {
    const preview = vacationTeamPreview(data, { employeeId: 'a', start: '2026-12-01', end: '2026-12-04', excludeId: 'v1' });
    expect(preview.colleagues).toEqual([]);
    expect(preview.worst.available).toBe(3);
    expect(preview.level).toBe('ok');
  });
  it('acha as férias que a própria pessoa já tem nas datas, menos a que está sendo editada e as canceladas', () => {
    expect(ownVacationOverlap(data, { employeeId: 'b', start: '2026-12-20', end: '2026-12-30' })?.id).toBe('v1');
    expect(ownVacationOverlap(data, { employeeId: 'b', start: '2026-12-21', end: '2026-12-30' })).toBeNull();
    expect(ownVacationOverlap(data, { employeeId: 'b', start: '2026-12-06', end: '2026-12-12', excludeId: 'v1' })).toBeNull();
    expect(ownVacationOverlap(data, { employeeId: 'd', start: '2026-12-06', end: '2026-12-12' })).toBeNull();
  });
});
