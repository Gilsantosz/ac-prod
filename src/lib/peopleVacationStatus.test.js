import { describe, expect, it } from 'vitest';
import { vacationMatchesTab, vacationTiming, vacationStage, vacationTimingStatus } from './peopleVacationStatus';

describe('one vacation registry across period views and history', () => {
  it.each([
    ['approved', '2026-10-01', '2026-10-31', 'Em andamento', 'in_progress'],
    ['approved', '2026-09-01', '2026-09-30', 'Concluída', 'completed'],
    ['completed', '2026-09-01', '2026-09-30', 'Concluída', 'completed'],
    ['cancelled', '2026-11-01', '2026-11-30', 'Cancelado', 'cancelled'],
    ['approved', '2026-11-01', '2026-11-30', 'Agendado', 'scheduled'],
  ])('keeps readable period labels and color states for %s %s', (status, start_date, end_date, label, tone) => {
    const row = { status, start_date, end_date, control_confirmed: true };
    expect(vacationTiming(row, '2026-10-28')).toBe(label);
    expect(vacationTimingStatus(row, '2026-10-28')).toBe(tone);
  });
  const current = { id: 'current', status: 'approved', imported_schedule: true, control_confirmed: true, start_date: '2026-10-26', end_date: '2026-11-10' };
  const future = { id: 'future', status: 'draft', control_confirmed: true, start_date: '2027-01-11', end_date: '2027-01-30' };
  it('keeps future reservations, current imported dates and completed periods in the same history', () => {
    for (const row of [current, future, { ...current, status: 'completed', start_date: '2025-12-22', end_date: '2026-01-04' }, { ...future, control_confirmed: false }]) {
      expect(vacationMatchesTab(row, 'history', '2026-10-27')).toBe(true);
    }
  });
  it('shows an ongoing period without claiming a pending import has definitive approval', () => {
    expect(vacationTiming(current, '2026-10-27')).toBe('Em andamento');
    expect(vacationStage(current)).toBe('Importadas · conferir');
    expect(vacationMatchesTab(current, 'ongoing', '2026-10-27')).toBe(true);
    expect(vacationMatchesTab(current, 'approved', '2026-10-27')).toBe(false);
    expect(vacationTiming(future, '2026-10-27')).toBe('Agendado');
    expect(vacationMatchesTab(future, 'reserved', '2026-10-27')).toBe(true);
    expect(vacationTiming({ ...current, status: 'draft', control_confirmed: false, imported_schedule: false }, '2026-10-27')).toBe('Planejamento');
  });
});

