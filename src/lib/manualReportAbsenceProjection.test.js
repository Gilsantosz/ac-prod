import { describe, expect, it } from 'vitest';
import { absencePersonName, manualAbsenceReportLink, manualAbsenceIntervals } from './manualReportAbsenceProjection';
const absence = { source: 'manual_daily_report', sector_id: 'sector', employee_id: 'person', cell_name: 'Corte', shift: '3º Turno', started_on: '2026-10-21', ended_on: '2026-10-22', interval_basis: 'work_date', type: 'falta', status: 'confirmed' };
const schedule = { date: '2026-10-21', employee_id: 'person', cell_name: 'Corte', shift: '3', starts_at: '2026-10-22T01:00:00Z', ends_at: '2026-10-22T09:00:00Z' };
describe('manual absence productive-day projection', () => {
  it('owns the whole night shift and never invents midnight working hours', () => {
    expect(manualAbsenceIntervals(absence, [schedule])).toEqual([{ start: schedule.starts_at, end: schedule.ends_at, kind: 'full', status: 'confirmed' }]);
  });
  it('uses the existing manual-report cell aliases without changing the employee allocation', () => {
    expect(manualAbsenceIntervals({ ...absence, cell_name: 'Seccionadora' }, [schedule])).toHaveLength(1);
  });
  it('keeps return day exclusive and an open leave spans only the matching schedules', () => {
    const next = { ...schedule, date: '2026-10-22' };
    expect(manualAbsenceIntervals({ ...absence, type: 'afastamento' }, [schedule, next])).toHaveLength(1);
    expect(manualAbsenceIntervals({ ...absence, type: 'afastamento', ended_on: null }, [schedule, next])).toHaveLength(2);
  });
  it('does not fabricate timing, identity, allocation or another shift', () => {
    expect(manualAbsenceIntervals({ ...absence, interval_basis: 'reported_hours', reported_hours: 2 }, [schedule])).toEqual([]);
    expect(manualAbsenceIntervals({ ...absence, employee_id: null }, [schedule])).toEqual([]);
    expect(manualAbsenceIntervals(absence, [{ ...schedule, employee_id: 'other' }, { ...schedule, cell_name: 'Bordo' }, { ...schedule, shift: '1' }])).toEqual([]);
  });
  it('preserves historical name and opens the latest saved source of the one leave', () => {
    expect(absencePersonName({ employees: [] }, { reported_name: 'Pessoa informada' })).toBe('Pessoa informada');
    const link = manualAbsenceReportLink({ ...absence, source_report_date: '2026-10-20', source_edit_date: '2026-10-24' });
    expect(link).toContain('date=2026-10-24');
    expect(link).toContain('manual=1');
    expect(link).toContain('sector=sector');
  });
});
