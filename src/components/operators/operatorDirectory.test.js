import { describe, it, expect } from 'vitest';
import { operatorDirectorySummary, operatorInWorkPeriod, operatorSearchText } from './operatorDirectory';

const operator = { active: true, shift_start_time: '22:00:00', shift_end_time: '06:00:00' };
describe('operator directory work period', () => {
  it('counts a night shift on both sides of midnight in the workplace timezone', () => {
    expect(operatorInWorkPeriod(operator, new Date('2026-11-02T01:00:00Z'))).toBe(true);
    expect(operatorInWorkPeriod(operator, new Date('2026-11-02T08:59:59Z'))).toBe(true);
    expect(operatorInWorkPeriod(operator, new Date('2026-11-02T09:00:00Z'))).toBe(false);
  });
  it('never treats missing schedules, disabled or locked accounts as working', () => {
    const now = new Date('2026-11-02T02:00:00Z');
    expect(operatorDirectorySummary([operator, { active: true }, { ...operator, active: false }, { ...operator, locked_until: '2026-11-03T00:00:00Z' }], now)).toEqual({ total: 4, active: 2, working: 1, unavailable: 2 });
  });
  it('does not double count an account that is both inactive and locked', () => {
    expect(operatorDirectorySummary([{ ...operator, active: false, locked_until: '2026-11-03T00:00:00Z' }], new Date('2026-11-02T02:00:00Z')).unavailable).toBe(1);
  });
  it('finds Portuguese names with or without accents', () => {
    expect(operatorSearchText('Júlia CONCEIÇÃO')).toBe('julia conceicao');
    expect(operatorSearchText(501002)).toBe('501002');
  });
});
