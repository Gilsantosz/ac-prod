import { describe, expect, it } from 'vitest';
import { peopleDashboardWindow, peoplePlanningWindow, peopleOriginUrl, validPeopleDateRange } from './peopleDashboardNavigation';

describe('origens do painel de pessoas', () => {
  it.each([
    ['2026-10-26', '2026-10-01', '2027-09-30'],
    ['2026-12-31', '2026-12-01', '2027-11-30'],
    ['2027-01-01', '2027-01-01', '2027-12-31'],
    ['2024-02-29', '2024-02-01', '2025-01-31'],
  ])('uses twelve valid calendar months across year boundaries for %s', (today, from, to) => {
    expect(peoplePlanningWindow(today)).toEqual({ from, to });
    expect(validPeopleDateRange(from, to)).toBe(true);
  });
  it('mantém múltiplas células/turnos, datas e o setor em um detalhe de risco', () => {
    const url = peopleOriginUrl('/pessoas-capacidade', { query: 'from=2026-10-12&to=2027-01-11&cell=Corte&cell=Bordo&shift=1%C2%BA+Turno&shift=2%C2%BA+Turno', sectorId: 'lsm', revision: 344, overrides: { detail: 'coverage' } });
    const params = new URLSearchParams(url.split('?')[1]);
    expect(params.getAll('cell')).toEqual(['Corte', 'Bordo']);
    expect(params.getAll('shift')).toEqual(['1º Turno', '2º Turno']);
    expect(params.get('from')).toBe('2026-10-12');
    expect(params.get('to')).toBe('2027-01-11');
    expect(params.get('sector')).toBe('lsm');
    expect(params.get('source_revision')).toBe('344');
    expect(params.get('detail')).toBe('coverage');
  });
  it('restringe a linha escolhida sem levar parâmetros desconhecidos para a origem', () => {
    const url = peopleOriginUrl('/capacidade-pessoas?tab=coverage', { query: 'cell=Corte&cell=Bordo&token=private&detail=coverage', overrides: { cell: 'Bordo', detail: null, from: '2026-10-15', to: '2026-10-15' } });
    const params = new URLSearchParams(url.split('?')[1]);
    expect(params.getAll('cell')).toEqual(['Bordo']);
    expect(params.has('token')).toBe(false);
    expect(params.has('detail')).toBe(false);
    expect(params.get('tab')).toBe('coverage');
    expect(params.get('from')).toEqual(params.get('to'));
  });
  it('usa semana civil de segunda a domingo e meses completos com fim inclusivo', () => {
    expect(peopleDashboardWindow('2026-10-12', 'week')).toEqual({ from: '2026-10-12', to: '2026-10-18' });
    expect(peopleDashboardWindow('2026-10-18', 'week')).toEqual({ from: '2026-10-12', to: '2026-10-18' });
    expect(peopleDashboardWindow('2026-10-12', 'months')).toEqual({ from: '2026-10-12', to: '2027-01-11' });
    expect(peopleDashboardWindow('2026-01-31', 'months')).toEqual({ from: '2026-01-31', to: '2026-04-29' });
  });
  it('recusa datas inexistentes, inversões e horizontes que não podem ser calculados', () => {
    expect(validPeopleDateRange('2026-02-30', '2026-03-01')).toBe(false);
    expect(validPeopleDateRange('2026-10-13', '2026-10-12')).toBe(false);
    expect(validPeopleDateRange('2026-01-01', '2027-12-31')).toBe(false);
    expect(validPeopleDateRange('2026-01-01', '2026-12-31')).toBe(true);
    expect(() => peopleOriginUrl('//external.example')).toThrow();
  });
});

