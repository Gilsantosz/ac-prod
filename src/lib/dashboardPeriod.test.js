import { describe, expect, it } from 'vitest';
import { buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';
import {
  ANNUAL_FILTER_DISABLED,
  buildAnnualProductionSummary,
  buildDashboardYearOptions,
  getDashboardPeriodRange,
  getDashboardWeekPeriod,
  matchesDashboardPeriod,
  resolveDashboardPeriod,
} from '@/lib/dashboardPeriod';

describe('dashboardPeriod', () => {
  it.each([
    ['0003-10-31', '0003-09-24', '0003-11-02'],
    ['0099-01-02', '0098-12-25', '0099-02-02'],
    ['0001-01-01', '0001-01-01', '0001-02-02'],
  ])('preserva o ano digitado sem deslocar a análise para 1900: %s', (date, startDate, endDate) => {
    const period = resolveDashboardPeriod({ date });
    expect(period.valid).toBe(true);
    const range = getDashboardPeriodRange(date, ANNUAL_FILTER_DISABLED, period);
    expect(range).toEqual({ startDate, endDate });
    expect(range.startDate <= period.to).toBe(true);
    expect(() => buildDashboardGoalAnalysis([], [], { period: { from: range.startDate, to: period.to } })).not.toThrow();
  });

  it('mantém a semana exportável durante a edição do ano e limita o início do calendário', () => {
    for (const date of ['0001-01-01', '0003-10-31', '0099-01-02', '2026-10-31']) {
      const period = getDashboardWeekPeriod(date);
      expect(period.to).toBe(date);
      expect(() => buildDashboardGoalAnalysis([], [], { period })).not.toThrow();
    }
    expect(getDashboardWeekPeriod('0001-01-01')).toEqual({ from:'0001-01-01', to:'0001-01-01' });
    expect(getDashboardWeekPeriod('2026-10-31')).toEqual({ from:'2026-10-25', to:'2026-10-31' });
    expect(getDashboardWeekPeriod('0000-01-01')).toBeNull();
    expect(getDashboardWeekPeriod('')).toBeNull();
  });

  it('resolve mês bissexto, virada do ano e intervalo inclusivo sem deslocar datas', () => {
    expect(resolveDashboardPeriod({ periodMode: 'month', month: '2024-02' })).toMatchObject({ from: '2024-02-01', to: '2024-02-29', valid: true });
    const december = resolveDashboardPeriod({ periodMode: 'month', month: '2026-12' });
    expect(getDashboardPeriodRange('2026-10-15', 'disabled', december)).toEqual({ startDate: '2026-12-01', endDate: '2027-01-01' });
    const custom = resolveDashboardPeriod({ periodMode: 'custom', from: '2026-09-28', to: '2026-10-02' });
    expect(getDashboardPeriodRange('2026-10-15', 'disabled', custom)).toEqual({ startDate: '2026-09-28', endDate: '2026-10-03' });
  });
  it.each([
    { periodMode: 'month', month: '' }, { periodMode: 'month', month: '2026-13' },
    { periodMode: 'custom', from: '0000-01-01', to: '0000-01-02' },
    { periodMode: 'custom', from: '2026-02-30', to: '2026-03-01' },
    { periodMode: 'custom', from: '2026-10-03', to: '2026-10-02' },
    { periodMode: 'custom', from: '2024-01-01', to: '2025-01-01' },
  ])('rejeita período inválido ou acima do limite suportado: %j', (filters) => {
    const period = resolveDashboardPeriod(filters);
    expect(period.valid).toBe(false);
    expect(() => getDashboardPeriodRange('2026-10-15', 'disabled', period)).toThrow();
  });
  it('usa o ano inteiro quando o filtro anual está ativo', () => {
    expect(getDashboardPeriodRange('2026-08-23', '2025')).toEqual({
      startDate: '2025-01-01',
      endDate: '2026-01-01',
    });
    expect(matchesDashboardPeriod('2025-12-31', '2026-08-23', '2025')).toBe(true);
    expect(matchesDashboardPeriod('2026-01-01', '2026-08-23', '2025')).toBe(false);
  });

  it('volta a considerar somente a data quando o filtro anual é desativado', () => {
    expect(matchesDashboardPeriod('2026-08-23', '2026-08-23', ANNUAL_FILTER_DISABLED)).toBe(true);
    expect(matchesDashboardPeriod('2026-08-22', '2026-08-23', ANNUAL_FILTER_DISABLED)).toBe(false);
  });

  it('oferece todos os anos entre o primeiro registro e o ano atual', () => {
    expect(buildDashboardYearOptions('2023-04-01', '2025-12-31', new Date('2026-08-23T12:00:00')))
      .toEqual(['2026', '2025', '2024', '2023']);
  });

  it('consolida produção e metas por mês e ignora registros estornados', () => {
    const summary = buildAnnualProductionSummary([
      { date: '2025-01-10', produced: 100, target: 90, scrap: 4, downtime: 5 },
      { date: '2025-01-11', produced: 50, target: 60, scrap: 1, downtime: 2 },
      { date: '2025-02-01', produced: 25, target: 30, approval_status: 'reversed' },
      { date: '2024-12-31', produced: 999, target: 999 },
    ], '2025');

    expect(summary.months[0]).toMatchObject({
      produced: 150,
      target: 150,
      records: 2,
      efficiency: 100,
      downtime: 7,
    });
    expect(summary.months[1]).toMatchObject({ produced: 0, target: 0, records: 0 });
    expect(summary.totals).toMatchObject({ produced: 150, target: 150, efficiency: 100, records: 2 });
  });
});
