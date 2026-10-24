import { describe, expect, it } from 'vitest';
import { newDailyReport } from './manualDailyReport';
import { applyManualProductionImport, automaticManualImportIssue, missingManualProductionImport, parseManualProductionSource } from './manualProductionImport';

import { cristianoExcerpt } from '../test/fixtures/manualProductionReport';
const base = () => newDailyReport('2026-10-19', [{ id: 'emb', name: 'Embalagem' }]);
const parse = text => parseManualProductionSource(text, { rows: base().rows });

describe('empty absenteeism in imported operator reports', () => {
  it('accepts the exact zero-absence block that blocked Cristiano’s report', () => {
    const analysis = parse(cristianoExcerpt);
    expect(analysis.errors).toEqual([]);
    expect(analysis.warnings).toEqual([]);
    expect(automaticManualImportIssue(analysis, base())).toBe('');
    const saved = applyManualProductionImport(base(), analysis);
    expect(saved.rows.find(row => row.key === 'atr_sec')).toMatchObject({ values: { '2º Turno': '72' }, total: '72' });
    expect(saved).toMatchObject({ date: '2026-10-19', atrLots: '15940', supervisors: { '2º Turno': 'Cristiano' }, absences: [] });
    expect(missingManualProductionImport(saved, analysis)).toMatchObject({ registered: 0, report: saved });
  });
  it.each(['Nenhuma falta registrada.', 'Nenhuma ausência registrada', 'Sem faltas', 'Sem ocorrências de absenteísmo', '0 faltas'])('accepts the explicit zero statement %s', text => {
    const analysis = parse(cristianoExcerpt.replace('Nenhuma falta registrada', text));
    expect(analysis.errors).toEqual([]);
    expect(analysis.absences).toEqual([]);
    expect(automaticManualImportIssue(analysis, base())).toBe('');
  });
  it('preserves previously recorded absences when another shift reports none', () => {
    const stored = base();
    stored.absences = [{ id: crypto.randomUUID(), name: 'Eliton', cell_name: 'Seccionadora', type: 'falta', shift: '1º Turno', reason: 'Falta informada', started_on: stored.date }];
    const result = missingManualProductionImport(stored, parse(cristianoExcerpt));
    expect(result.report.absences).toEqual(stored.absences);
    expect(result.report.rows.find(row => row.key === 'atr_sec').values['2º Turno']).toBe('72');
  });
  it('validates the absence totals within each block rather than against other shifts', () => {
    const analysis = parse('Data: 19/10/2026 | Turno: 1º\nAbsenteísmo\nCorte: 1 falta — Eliton · 1º Turno\nTotal: 1 falta\nTurno: 2º\nATR\nSec. Matic: 72 pçs\nAbsenteísmo\nNenhuma falta registrada\nTotal: 0 faltas');
    expect(analysis.errors).toEqual([]);
    expect(analysis.absences).toHaveLength(1);
    expect(automaticManualImportIssue(analysis, base())).toBe('');
  });
  it.each([
    'Nenhuma falta registrada\nTotal: 1 falta',
    'Nenhuma falta registrada\nCorte: 1 falta — Eliton\nTotal: 1 falta',
    'Nenhuma falta registrada\nTotal: 0 faltas\nTotal: 1 falta',
  ])('blocks contradictory zero claims: %s', block => {
    const analysis = parse(cristianoExcerpt.replace('▪️ Nenhuma falta registrada\n❌ *Total: 0 faltas*', block));
    expect(analysis.errors.some(message => message.includes('Absenteísmo'))).toBe(true);
    expect(automaticManualImportIssue(analysis, base())).not.toBe('');
  });
  it('does not drop an unsupported named occurrence as if it meant zero', () => {
    expect(parse(cristianoExcerpt.replace('Nenhuma falta registrada', 'Eliton faltou')).errors[0]).toContain('Confira o Absenteísmo');
  });
});
