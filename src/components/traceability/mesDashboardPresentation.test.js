import { describe, expect, it } from 'vitest';
import { mesDashboardPeriod, summaryInMesPeriod, mesLatestSlice, mesAlertResponsible } from './mesDashboardPresentation';

describe('MES dashboard presentation uses complete, bounded data', () => {
  const now = new Date('2026-11-02T01:00:00Z'); // 1 November in Brasília.
  it('uses seven Brasília calendar days including today, and an exclusive end', () => {
    expect(mesDashboardPeriod('7d', now)).toEqual({
      firstDay: '2026-10-26', lastDay: '2026-11-01', days: 7,
      from: '2026-10-26T00:00:00-03:00', until: '2026-11-02T00:00:00-03:00',
    });
    expect(mesDashboardPeriod('14d', now).firstDay).toBe('2026-10-19');
    expect(mesDashboardPeriod('today', now).firstDay).toBe('2026-11-01');
    expect(mesDashboardPeriod('all', now)).toBe(null);
  });
  it('filters complete daily groups without including older undated totals or inventing rows', () => {
    const groups = [
      { triggered_at: '2026-10-25T12:00:00Z', _count: 500 },
      { triggered_at: '2026-10-26T12:00:00Z', _count: 1200 },
      { triggered_at: '2026-11-01T12:00:00Z', _count: 3000 },
      { triggered_at: null, _count: 10000 },
    ];
    expect(summaryInMesPeriod(groups, mesDashboardPeriod('7d', now))).toEqual(groups.slice(1, 3));
    expect(summaryInMesPeriod(groups, null)).toBe(groups);
  });
  it('paginates each bounded forty-row server page without dropping occurrences at the boundary', () => {
    const rows = Array.from({ length: 40 }, (_, id) => ({ id }));
    expect(mesLatestSlice(rows, 7, 5).map(row => row.id)).toEqual([35, 36, 37, 38, 39]);
    expect(mesLatestSlice(rows, 8, 5).map(row => row.id)).toEqual([0, 1, 2, 3, 4]);
    expect(mesLatestSlice(rows, 1, 20)).toHaveLength(20);
  });
  it('never describes a last operator as the responsible person', () => {
    expect(mesAlertResponsible({ metadata: { last_operator: 'Operador teste' } })).toBe('');
    expect(mesAlertResponsible({ metadata: { responsible_name: 'Responsável atribuído' } })).toBe('Responsável atribuído');
  });
});
