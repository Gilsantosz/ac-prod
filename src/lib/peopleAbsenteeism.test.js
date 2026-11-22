import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { buildPeopleAbsenteeism } from './peopleAbsenteeism';
const day = '2026-11-02';
const filters = { from: day, to: day, cells: [], shifts: [] };
const schedule = (id, cell = 'c', shift = '1º Turno') => ({ id: `s-${id}`, employee_id: id, cell_id: cell, cell_name: cell === 'c' ? 'Corte' : 'Bordo', shift, work_date: day, starts_at: `${day}T09:00:00Z`, ends_at: `${day}T17:00:00Z`, break_minutes: 0, break_intervals: [] });
const absence = (id, overrides = {}) => ({ id: 'absence', employee_id: id, type: 'falta_parcial', status: 'confirmed', starts_at: `${day}T10:00:00Z`, ends_at: `${day}T12:00:00Z`, ...overrides });
const base = () => ({ sector_id: 'lsm', permissions: { manage_hr_records: true }, cells: [{ id: 'c', name: 'Corte' }, { id: 'b', name: 'Bordo' }], employees: [{ id: 'a', name: 'Ana', corporate_id: '001' }, { id: 'b', name: 'Bia' }], schedules: [schedule('a'), schedule('b')], absences: [absence('a')], vacations: [] });
describe('absenteeism from registered facts', () => {
  it('uses weighted hours and excludes vacations from the denominator', () => {
    const data = base(); data.vacations = [{ employee_id: 'b', start_date: day, end_date: day, status: 'approved' }];
    const result = buildPeopleAbsenteeism(data, filters);
    expect(result.totals).toMatchObject({ scheduled_hours: 16, expected_hours: 8, absence_hours: 2, absenteeism_pct: 25 });
    expect(result.byCellShift[0].absenteeism_pct).toBe(25);
    expect(result.byDay[0].absenteeism_pct).toBe(25);
  });
  it('unions overlapping absences and ignores cancelled entries', () => {
    const data = base(); data.absences.push(absence('a', { id: 'duplicate' }), absence('b', { id: 'cancelled', status: 'cancelled' }));
    const result = buildPeopleAbsenteeism(data, filters);
    expect(result.totals.absence_hours).toBe(2);
    expect(result.occurrences).toBe(2);
    expect(result.affected).toBe(1);
  });
  it('filters period, cell, shift and employee consistently', () => {
    const data = base(); data.schedules[1] = schedule('b', 'b', '2º Turno');
    expect(buildPeopleAbsenteeism(data, { ...filters, cells: ['Corte'], shifts: ['1º Turno'] }).totals.absenteeism_pct).toBe(25);
    expect(buildPeopleAbsenteeism(data, { ...filters, employee: 'b' }).totals.absenteeism_pct).toBe(0);
    expect(buildPeopleAbsenteeism(data, filters, { search: '001' }).totals.absenteeism_pct).toBe(25);
    expect(buildPeopleAbsenteeism(data, { ...filters, from: '2026-11-03', to: '2026-11-03' }).totals.absenteeism_pct).toBeNull();
  });
  it('does not turn missing schedules into zero', () => {
    const data = base(); data.schedules = [];
    expect(buildPeopleAbsenteeism(data, filters)).toMatchObject({ pending: true, totals: { absence_hours: null, absenteeism_pct: null } });
  });
  it('keeps incomplete allocation coverage unknown in the breakdown as well', () => {
    const data = base(); data.schedules.pop(); data.allocations = [{ employee_id: 'b', cell_id: 'c', cell_name: 'Corte', shift: '1º Turno', valid_from: day }];
    const result = buildPeopleAbsenteeism(data, filters);
    expect(result.totals.absenteeism_pct).toBeNull();
    expect(result.byCellShift[0].absenteeism_pct).toBeNull();
  });
  it('keeps redacted absence classifications unknown', () => {
    const data = base(); data.permissions.manage_hr_records = false;
    expect(buildPeopleAbsenteeism(data, filters).totals.absenteeism_pct).toBeNull();
  });
  it('separates leave from absence and subtracts pauses', () => {
    const data = base(); data.schedules = [schedule('a')]; data.schedules[0].break_minutes = 60; data.schedules[0].break_intervals = [{ start: `${day}T12:00:00Z`, end: `${day}T13:00:00Z` }];
    data.absences = [absence('a', { type: 'afastamento' })];
    expect(buildPeopleAbsenteeism(data, filters).totals).toMatchObject({ scheduled_hours: 7, leave_hours: 2, absence_hours: 0, absenteeism_pct: 0 });
  });
  it('marks ambiguous partial manual reports as pending instead of inventing hours', () => {
    const data = base(); data.absences = [{ ...absence('a'), source: 'manual_daily_report', sector_id: 'lsm', cell_name: 'Corte', shift: '1º Turno', started_on: day, ended_on: '2026-11-03', interval_basis: 'reported_hours', reported_hours: 2 }];
    expect(buildPeopleAbsenteeism(data, filters).totals.absenteeism_pct).toBeNull();
  });
});
