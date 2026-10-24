import { describe, expect, it } from 'vitest';
import { buildManualReportText, newDailyReport, reportProductionRows } from './manualDailyReport';
import { applyManualProductionImport, automaticManualImportIssue, missingManualProductionImport, parseManualProductionSource } from './manualProductionImport';

// Operator's complete WhatsApp example: section totals are checks, not entries.
import { ricardoReport } from '../test/fixtures/manualProductionReport';

const base = () => newDailyReport('2026-10-19', [{ id: 'corte', name: 'Corte' }, { id: 'bordo', name: 'Bordo' }, { id: 'usinagem', name: 'Usinagem' }]);
const parse = source => parseManualProductionSource(source, { rows: base().rows });
const values = report => Object.fromEntries(report.rows.filter(row => row.values['1º Turno'] != null).map(row => [row.key, row.values['1º Turno']]));

describe('complete operator production scenarios', () => {
  it('recognizes every field in Ricardo’s exact report without unresolved items', () => {
    const analysis = parse(ricardoReport);
    expect(analysis.errors).toEqual([]); expect(analysis.warnings).toEqual([]);
    expect(automaticManualImportIssue(analysis, base())).toBe('');
    expect(analysis.entries).toHaveLength(20);
    const result = applyManualProductionImport(base(), analysis);
    expect(values(result)).toEqual({ c_homag1: '445', c_homag2: '1005', c_stefani: '242', c_nanxing: '95', c_biesse5: '1126', c_giben: '120',
      s2: '34', s2_sob: '8', s3: '41', s3_sob: '17', sn: '61', sn_sob: '10', sl: '126', ur: '115', ub: '219', un: '765', uz: '145', atr_sec: '114', atr_col: '103', atr_fur: '219' });
    expect(result).toMatchObject({ date: '2026-10-19', supervisors: { '1º Turno': 'Ricardo' }, atrLots: '15937 / 15940' });
    expect(result.absences).toMatchObject([{ name: 'Eliton', type: 'falta', cell_name: 'Seccionadora', shift: '1º Turno' }, { name: 'Adriano', cell_name: 'Marcenaria' }, { name: 'Rodrigo', cell_name: 'Movimentação' }]);
    expect(result.absences.every(item => /^[0-9a-f-]{36}$/i.test(item.id) && !item.employee_id && item.reason.includes('motivo não informado'))).toBe(true);
    expect(reportProductionRows(result, [{ id: 'corte', name: 'Corte' }]).filter(row => row.cell === 'Corte').reduce((sum, row) => sum + row.produced, 0)).toBe(262);
    expect(reportProductionRows(result, [{ id: 'usinagem', name: 'Usinagem' }]).filter(row => row.cell === 'Usinagem').reduce((sum, row) => sum + row.produced, 0)).toBe(1244);
  });
  it('is idempotent including absences, ATR lots and existing zero values', () => {
    const source = parse(ricardoReport), stored = applyManualProductionImport(base(), source);
    expect(missingManualProductionImport(stored, source)).toMatchObject({ registered: 0, skipped: 24, report: stored });
    stored.rows.find(row => row.key === 's2').values['1º Turno'] = '0';
    stored.rows.find(row => row.key === 's2').total = '0';
    expect(values(missingManualProductionImport(stored, source).report).s2).toBe('0');
  });
  it('fills only the missing second shift from the consolidated day', () => {
    const first = applyManualProductionImport(base(), parse(ricardoReport));
    const second = applyManualProductionImport(base(), parse('Data: 19/10/2026 | Turno: 2º\nSupervisor: Gil\nColadeira\nHomag 1: 100 m\nUsinagem\nNanxing: 50 peças'));
    const merged = { ...first, supervisors: { ...first.supervisors, ...second.supervisors, '1º Turno': 'Ricardo' }, rows: first.rows.map(row => {
      const next = second.rows.find(item => item.key === row.key);
      const values = { ...row.values, ...next.values };
      return { ...row, values, total: Object.keys(values).length ? String(Object.values(values).reduce((sum, value) => sum + Number(value), 0)) : '' };
    }) };
    const consolidated = parse(buildManualReportText(merged));
    expect(consolidated.errors).toEqual([]);
    const result = missingManualProductionImport(first, consolidated);
    expect(result.registered).toBe(2);
    expect(result.report.rows.find(row => row.key === 'c_homag1')).toMatchObject({ values: { '1º Turno': '445', '2º Turno': '100' }, total: '545' });
    expect(result.report.absences).toEqual(first.absences);
  });
  it.each(['3.034 mts', '3.033 chapas'])('blocks a mismatched section total or unit: %s', total => {
    expect(parse(ricardoReport.replace('3.033 mts', total)).errors[0]).toContain('total de Coladeira');
  });
  it('does not resolve a machine from a different explicit section', () => {
    const analysis = parse('Data: 19/10/2026 | Turno: 1º\nColadeira\nRover A: 12 metros');
    expect(analysis.entries[0].rowKey).toBe('');
    expect(automaticManualImportIssue(analysis, base())).toContain('item');
  });
  it('does not count orphan sobras, unknown machines, absent names or totals silently', () => {
    expect(automaticManualImportIssue(parse('Data: 19/10/2026 | Turno: 1º\nSeccionadora\nSobra: 8 chapas'), base())).toContain('item');
    expect(parse(ricardoReport.replace('Total: 3 faltas', 'Total: 4 faltas')).errors[0]).toContain('Absenteísmo');
    expect(parse(ricardoReport.replace('1 falta — Eliton', '2 faltas — Eliton / Outra pessoa')).errors[0]).toContain('Absenteísmo');
    expect(() => applyManualProductionImport(base(), parse(ricardoReport.replace('Movimentação: 1 falta — Rodrigo', 'Movimentação: 1 falta — Eliton')))).toThrow('mais de uma vez');
  });
  it('accepts an absence-only report, and requires hours for a partial absence', () => {
    const source = parse('Data: 19/10/2026 | Turno: 1º\nAbsenteísmo\nSeccionadora: 1 falta parcial — Eliton');
    expect(automaticManualImportIssue(source, base())).toContain('horas');
    source.absences[0].hours = '2';
    expect(automaticManualImportIssue(source, base())).toBe('');
    expect(applyManualProductionImport(base(), source).absences[0]).toMatchObject({ name: 'Eliton', hours: '2', type: 'parcial' });
  });
  it('keeps ATR names distinct from production machines', () => {
    const analysis = parse('Data: 19/10/2026 | Turno: 1º\nATR\nSCM: 103 peças\nBHX: 219 peças\nSeccionadora Matic: 114 peças');
    expect(analysis.entries.map(entry => entry.rowKey)).toEqual(['atr_col', 'atr_fur', 'atr_sec']);
  });
  it('accepts machine names without spacing and generic count units in section totals', () => {
    const source = parse('Data: 19/10/2026 | Turno: 1º\nColadeira\nHomag1: 12,5 m\nTotal: 12,5 metros\nSeccionadora-Leroy\nBiesse4: 10 un\nTotal: 10 chapas');
    expect(source.errors).toEqual([]);
    expect(values(applyManualProductionImport(base(), source))).toMatchObject({ c_homag1: '12.5', sl: '10' });
  });
  it('preserves explicit absence dates and requests review for ambiguous consolidated shifts', () => {
    const source = parse('Data: 19/10/2026 | Turno: 1º\nAbsenteísmo\nMarcenaria: 1 afastamento — Adriano · Início: 18/10/2026 · Retorno: 21/10/2026 · Motivo informado');
    expect(applyManualProductionImport(base(), source).absences[0]).toMatchObject({ started_on: '2026-10-18', ended_on: '2026-10-21', reason: 'Motivo informado' });
    const ambiguous = parse('Data: 19/10/2026\nTurno: 1º\nTurno: 2º\nAbsenteísmo\nCorte: 1 falta — Eliton');
    expect(automaticManualImportIssue(ambiguous, base())).toContain('turno das ausências');
  });
});
