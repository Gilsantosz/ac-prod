import { beforeEach, describe, expect, it } from 'vitest';
import { activeShortcut, clearShiftCenterTrail, markShiftCenterTrail, readShiftCenterTrail } from './shiftCenterNavigation';

describe('trilha da Central do Turno', () => {
  beforeEach(() => sessionStorage.clear());
  it('vale para o mesmo usuário por até 12 horas e some ao fechar', () => {
    const t0 = Date.parse('2026-11-09T12:00:00Z');
    markShiftCenterTrail('u1', t0);
    expect(readShiftCenterTrail('u1', t0 + 60_000)).toBe(true);
    expect(readShiftCenterTrail('u2', t0 + 60_000)).toBe(false);
    expect(readShiftCenterTrail('u1', t0 + 13 * 3_600_000)).toBe(false);
    clearShiftCenterTrail();
    expect(readShiftCenterTrail('u1', t0)).toBe(false);
  });
  it('destaca o atalho da página atual, inclusive subpáginas', () => {
    expect(activeShortcut('/')).toBe('/');
    expect(activeShortcut('/qualidade/nao-conformidades')).toBe('/qualidade');
    expect(activeShortcut('/alertas-mes/dashboard')).toBe('/alertas-mes/dashboard');
    expect(activeShortcut('/reposicao/')).toBe('/reposicao');
    expect(activeShortcut('/coleta')).toBeNull();
  });
});
