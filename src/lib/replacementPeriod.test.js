import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));

import {
  replacementClosedAt,
  replacementClosedPeriodFilter,
  replacementPeriodLabel,
  replacementPeriodRange,
  replacementPlantYear,
} from './replacementPeriod.mjs';
import { replacementBackupDue } from './replacementHistoryBackupService';

describe('período do histórico de reposição', () => {
  it('usa o relógio da fábrica (UTC-3) nas viradas de mês e de ano', () => {
    expect(replacementPeriodRange({ year: 2026, month: 12 })).toEqual({
      year: 2026, month: 12, from: '2026-12-01T03:00:00Z', to: '2027-01-01T03:00:00Z',
    });
    expect(replacementPeriodRange({ year: 2026, month: 'all' })).toMatchObject({
      month: null, from: '2026-01-01T03:00:00Z', to: '2027-01-01T03:00:00Z',
    });
    expect(replacementPlantYear(new Date('2027-01-01T02:59:00Z'))).toBe(2026);
    expect(replacementPlantYear(new Date('2027-01-01T03:00:00Z'))).toBe(2027);
    expect(replacementPeriodLabel({ year: 2026, month: 3 })).toBe('Março de 2026');
    expect(replacementPeriodLabel({ year: 2026 })).toBe('Ano de 2026');
    expect(() => replacementPeriodRange({ year: 2026, month: 13 })).toThrow('Mês do histórico inválido.');
    expect(() => replacementPeriodRange({ year: 'x' })).toThrow('Ano do histórico inválido.');
  });

  it('filtra pela data de conclusão, depois cancelamento e por último atualização, mantendo a busca', () => {
    const filter = replacementClosedPeriodFilter({ year: 2026, month: 11 }, 'replacement_barcode.eq."R1"');
    expect(filter).toBe([
      'and(or(replacement_barcode.eq."R1"),completed_at.gte."2026-11-01T03:00:00Z",completed_at.lt."2026-12-01T03:00:00Z")',
      'and(or(replacement_barcode.eq."R1"),completed_at.is.null,cancelled_at.gte."2026-11-01T03:00:00Z",cancelled_at.lt."2026-12-01T03:00:00Z")',
      'and(or(replacement_barcode.eq."R1"),completed_at.is.null,cancelled_at.is.null,updated_at.gte."2026-11-01T03:00:00Z",updated_at.lt."2026-12-01T03:00:00Z")',
    ].join(','));
    expect(replacementClosedPeriodFilter({ year: 2026 })).not.toContain('or(');
    expect(replacementClosedAt({ completed_at: null, cancelled_at: 'c', updated_at: 'u' })).toBe('c');
    expect(replacementClosedAt({ updated_at: 'u' })).toBe('u');
  });
});

describe('quando salvar o histórico no Drive', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  const year = (value, extra = {}) => ({ year: value, rows: 10, complete_year: value < 2027, file: null, ...extra });

  it('salva primeiro o ano encerrado que ainda não tem a cópia completa', () => {
    const status = { drive: 'connected', years: [year(2026, { file: { complete: false, modifiedTime: '2026-12-30T10:00:00Z' } }), year(2027)] };
    expect(replacementBackupDue(status, now)).toBe(2026);
  });

  it('depois mantém o ano atual com cópia de no máximo 7 dias', () => {
    const closed = year(2026, { file: { complete: true, modifiedTime: '2027-01-01T04:00:00Z' } });
    expect(replacementBackupDue({ drive: 'connected', years: [closed, year(2027)] }, now)).toBe(2027);
    const fresh = year(2027, { file: { modifiedTime: '2026-12-28T12:00:00Z' } });
    expect(replacementBackupDue({ drive: 'connected', years: [closed, fresh] }, now)).toBeNull();
    const old = year(2027, { file: { modifiedTime: '2026-12-25T11:00:00Z' } });
    expect(replacementBackupDue({ drive: 'connected', years: [closed, old] }, now)).toBe(2027);
  });

  it('não tenta salvar sem Drive conectado nem ano sem histórico', () => {
    expect(replacementBackupDue({ drive: 'connection_required', years: [year(2026)] }, now)).toBeNull();
    expect(replacementBackupDue({ drive: 'connected', years: [year(2026, { rows: 0 }), year(2027, { rows: 0 })] }, now)).toBeNull();
    expect(replacementBackupDue(null, now)).toBeNull();
  });
});
