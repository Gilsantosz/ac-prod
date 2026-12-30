import { describe, expect, it } from 'vitest';
import { buildManualReportText, newDailyReport } from './manualDailyReport';
import { applyManualProductionImport, automaticManualImportIssue, missingManualProductionImport, parseManualProductionSource } from './manualProductionImport';

import { cristianoExcerpt, jaderGroupedAbsences } from '../test/fixtures/manualProductionReport';
const base = () => newDailyReport('2026-10-19', [{ id: 'emb', name: 'Embalagem' }]);
const parse = text => parseManualProductionSource(text, { rows: base().rows });

describe('absences written by the system itself', () => {
  it('reads back late arrivals and time bank absences with the kind, the hours and the count', () => {
    const row = (name, shift, occurrence) => ({ id: name, source: 'hr_absence', source_refs: [{ id: `origin-${name}`, revision: 1 }], name, cell_name: 'Corte', shift, type: 'registered', occurrences: [occurrence] });
    const text = buildManualReportText({ ...newDailyReport('2026-12-22'), absences: [
      row('Ana Exemplo', '1º Turno', { kind: 'falta', time_bank: 480 }), row('Bruno Exemplo', '2º Turno', { kind: 'atraso', from: '14:15', until: '15:30', minutes: 75 }),
      row('Carla Exemplo', '1º Turno', { kind: 'parcial', from: '10:00', until: '11:00', minutes: 60, time_bank: 60 })] });
    expect(text).toContain('  Banco de horas: turno inteiro (8h)\n');
    const analysis = parse(text);
    expect(analysis.errors).toEqual([]);
    expect(analysis.absences.map(item => [item.name, item.type, item.hours, item.reason])).toEqual([
      ['Ana Exemplo', 'falta', '', 'Banco de horas: turno inteiro'], ['Bruno Exemplo', 'parcial', '1.25', 'Atraso: chegou às 15:30'], ['Carla Exemplo', 'parcial', '1', 'Banco de horas: das 10:00 às 11:00']]);
  });
  it('explains that a lot report brings nothing to import', () => {
    expect(parse('📦 *RELATÓRIO DO LOTE*\n▪️ *Lote 90001*\n  Andamento: 12,5%').errors.join(' ')).toContain('Este é o relatório do lote');
  });
});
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

describe('grouped absenteeism in production messages', () => {
  const fresh = () => ({ ...base(), date: '2026-10-21' });
  it('recognizes the screenshot with two names on separate lines as two individual absences', () => {
    const source = parse(jaderGroupedAbsences);
    expect(source.errors).toEqual([]);
    expect(source.warnings).toEqual([]);
    expect(source.absences).toMatchObject([{ name: 'Osmani', cell_name: 'Embalagem', type: 'falta', shift: '1º Turno' }, { name: 'Vanessa', cell_name: 'Embalagem', type: 'falta', shift: '1º Turno' }]);
    expect(automaticManualImportIssue(source, fresh())).toBe('');
    const saved = applyManualProductionImport(fresh(), source);
    expect(saved.supervisors['1º Turno']).toBe('Jader');
    expect(saved.absences.every(item => !item.employee_id && !item.operator_id && item.started_on === '2026-10-21')).toBe(true);
    expect(missingManualProductionImport(saved, source)).toMatchObject({ registered: 0, skipped: 2, report: saved });
  });
  it.each(['Osmani / Vanessa', 'Osmani; Vanessa', 'Osmani, Vanessa', 'Osmani e Vanessa', 'Osmani & Vanessa', 'Osmani\nVanessa', '1. Osmani\n2. Vanessa', 'Osmani /\nVanessa'])('accepts the explicit list %s without changing the message', names => {
    const source = parse(jaderGroupedAbsences.replace('—\nOsmani\nVanessa', '— ' + names));
    expect(source.errors).toEqual([]);
    expect(source.absences.map(item => item.name)).toEqual(['Osmani', 'Vanessa']);
    expect(automaticManualImportIssue(source, fresh())).toBe('');
  });
  it('handles several cells and preserves full names, individual metadata and group counts', () => {
    const source = parse('Data: 21/10/2026 | Turno: 1º\nAbsenteísmo\nEmbalagem: 2 faltas —\nOsmani da Silva · Atestado\nVanessa de Souza · Falta informada\nMarcenaria: 1 afastamento — Adriano · Início: 20/10/2026 · Retorno: 25/10/2026\nTotal: 3 ocorrências');
    expect(source.errors).toEqual([]);
    expect(source.absences).toMatchObject([{ name: 'Osmani da Silva', reason: 'Atestado' }, { name: 'Vanessa de Souza', reason: 'Falta informada' }, { name: 'Adriano', type: 'afastamento', started_on: '2026-10-20', ended_on: '2026-10-25' }]);
    expect(automaticManualImportIssue(source, fresh())).toBe('');
  });
  it('supports shared shift and partial-hour metadata without inferring missing hours', () => {
    const source = parse('Data: 21/10/2026\nAbsenteísmo\nEmbalagem: 2 faltas parciais — Osmani / Vanessa · 1º Turno (2 h) · Motivo informado\nTotal: 2 ocorrências');
    expect(source.errors).toEqual([]);
    expect(source.absences).toMatchObject([{ name: 'Osmani', type: 'parcial', hours: '2', shift: '1º Turno' }, { name: 'Vanessa', type: 'parcial', hours: '2', shift: '1º Turno' }]);
    expect(automaticManualImportIssue(source, fresh())).toBe('');
    expect(automaticManualImportIssue(parse(jaderGroupedAbsences.replace('2 faltas —', '2 faltas parciais —')), fresh())).toContain('horas');
  });
  it.each(['Osmani', 'Osmani / Vanessa / Adriano', 'Osmani Vanessa'])('blocks a missing or excess name in a declared group of two: %s', names => {
    const source = parse(jaderGroupedAbsences.replace('Osmani\nVanessa', names));
    expect(source.errors.some(error => error.includes('Embalagem') && error.includes('2'))).toBe(true);
    expect(automaticManualImportIssue(source, fresh())).not.toBe('');
  });
  it('blocks duplicate people even when the declared count matches', () => {
    const source = parse(jaderGroupedAbsences.replace('Vanessa', 'Osmani'));
    expect(() => applyManualProductionImport(fresh(), source)).toThrow('mais de uma vez');
  });
  it('checks an unfinished group before leaving the absence section', () => {
    const source = parse(jaderGroupedAbsences.replace('Osmani\nVanessa\n❌ *Total: 2 faltas*', 'Osmani\nEmbalagem\nPeças embaladas: 20 peças'));
    expect(source.errors.some(error => error.includes('Embalagem') && error.includes('2'))).toBe(true);
  });
  it('keeps a complete one-person name containing a conjunction as one person', () => {
    const source = parse('Data: 21/10/2026 | Turno: 1º\nAbsenteísmo\nEmbalagem: 1 falta — Maria e Silva\nTotal: 1 falta');
    expect(source.errors).toEqual([]);
    expect(source.absences.map(item => item.name)).toEqual(['Maria e Silva']);
  });
  it.each(['Maria Costa e Silva / Vanessa', 'Maria Costa e Silva\nVanessa'])('keeps compound surnames intact in a multi-person group: %s', names => {
    const source = parse(jaderGroupedAbsences.replace('Osmani\nVanessa', names));
    expect(source.errors).toEqual([]);
    expect(source.absences.map(person => person.name)).toEqual(['Maria Costa e Silva', 'Vanessa']);
  });
  it('does not combine an unfinished group with a later shift', () => {
    const source = parse('Data: 21/10/2026 | Turno: 1º\nAbsenteísmo\nEmbalagem: 2 faltas — Osmani\nTurno: 2º\nAbsenteísmo\nEmbalagem: 1 falta — Vanessa · 2º Turno\nTotal: 1 falta');
    expect(source.errors.some(error => error.includes('Embalagem') && error.includes('2'))).toBe(true);
  });
});
