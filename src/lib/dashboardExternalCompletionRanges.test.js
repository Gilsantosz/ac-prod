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
  it('não consulta histórico em um filtro inválido', () => {
    expect(dashboardExternalCompletionRanges({ mode: 'day', valid: false, from: '', to: '' }, {} ).history).toBeNull();
  });
});
