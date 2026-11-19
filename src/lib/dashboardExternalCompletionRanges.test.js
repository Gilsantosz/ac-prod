import { describe, expect, it } from 'vitest';
import { dashboardExternalCompletionRanges } from './dashboardExternalCompletionQuery';

describe('carregamento prioritário do painel', () => {
  it.each([
    ['2026-10-19', '2026-09-24', '2026-10-18'],
    ['2026-10-01', '2026-09-24', '2026-09-30'],
    ['2028-03-01', '2028-02-23', '2028-02-29'],
    ['2027-01-01', '2026-12-25', '2026-12-31'],
  ])('separa %s do histórico sem repetir o dia nem perder a virada do calendário', (day, start, previous) => {
    const ranges = dashboardExternalCompletionRanges({ mode: 'day', valid: true, from: day, to: day }, { startDate: start });
    expect(ranges).toEqual({ active: { from: day, to: day }, history: { from: start, to: previous } });
    expect(ranges.history.to < ranges.active.from).toBe(true);
  });
  it.each(['month', 'custom', 'year'])('preserva o período completo no modo %s, sem segunda RPC', mode => {
    const active = { from: '2026-01-01', to: '2026-12-31' };
    expect(dashboardExternalCompletionRanges({ ...active, mode, valid: true }, { startDate: active.from })).toEqual({ active, history: null });
  });
  it.each([
    ['2026-11-19', '2026-10-25', '2026-11-13', '2026-11-18'],
    ['2026-03-02', '2026-02-22', '2026-02-24', '2026-03-01'],
    ['2027-01-03', '2026-12-25', '2026-12-28', '2027-01-02'],
  ])('sem painel mensal, %s lê só os 6 dias dos minigráficos', (day, start, from, to) => {
    const ranges = dashboardExternalCompletionRanges({ mode: 'day', valid: true, from: day, to: day }, { startDate: start }, { monthly: false });
    expect(ranges).toEqual({ active: { from: day, to: day }, history: { from, to } });
  });
  it('sem painel mensal, nunca começa antes do histórico autorizado', () => {
    const ranges = dashboardExternalCompletionRanges({ mode: 'day', valid: true, from: '2026-11-03', to: '2026-11-03' }, { startDate: '2026-10-30' }, { monthly: false });
    expect(ranges.history).toEqual({ from: '2026-10-30', to: '2026-11-02' });
  });
  it('não consulta histórico em um filtro inválido', () => {
    expect(dashboardExternalCompletionRanges({ mode: 'day', valid: false, from: '', to: '' }, {} ).history).toBeNull();
  });
});
