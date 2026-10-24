import { describe, expect, it } from 'vitest';
import { newDailyReport } from './manualDailyReport';
import { parseManualProductionSource, applyManualProductionImport, missingManualProductionImport } from './manualProductionImport';
import { chooseManualImportPerson, resolveManualImportPeople, manualImportPeopleIssue } from './manualProductionImportPeople';
import { jaderGroupedAbsences } from '../test/fixtures/manualProductionReport';

const people = [
  { employee_id: 'osmani', operator_id: 'op-osmani', name: 'Osmani Silva Santos', registration: 'TEST-1', cell_name: 'ADM', cells: ['ADM'], shift: '1º Turno' },
  { employee_id: 'vanessa', operator_id: 'op-vanessa', name: 'Vanessa Targino Campos da Silva', registration: 'TEST-2', cell_name: 'Almoxarifado', cells: ['Almoxarifado'], shift: '1º Turno' },
];
const cells = [{ id: 'emb', name: 'Embalagem' }];
const base = () => newDailyReport('2026-10-21', cells);
const source = () => parseManualProductionSource(jaderGroupedAbsences, { rows: base().rows });
describe('registered people in imported absences', () => {
  it('finds unique first names in the source shift and keeps the reported work cell', () => {
    const result = resolveManualImportPeople(source(), { people, cells });
    expect(manualImportPeopleIssue(result)).toBe('');
    expect(result.absences).toMatchObject([{ name: people[0].name, employee_id: 'osmani', operator_id: 'op-osmani', registration: 'TEST-1', cell_name: 'Embalagem', cell_id: 'emb', registeredCell: 'ADM' }, { name: people[1].name, employee_id: 'vanessa', shift: '1º Turno', cell_name: 'Embalagem' }]);
    const saved = applyManualProductionImport(base(), result);
    expect(saved.absences[0]).not.toHaveProperty('personCandidates');
    expect(saved.absences[0]).not.toHaveProperty('sourceName');
    expect(missingManualProductionImport(saved, resolveManualImportPeople(source(), { people, cells })).registered).toBe(0);
  });
  it('does not select the same first name in a different shift', () => {
    const result = resolveManualImportPeople(source(), { cells, people: people.map(person => ({ ...person, shift: '2º Turno' })) });
    expect(result.absences.every(person => person.personMatch === 'missing')).toBe(true);
    expect(result.absences.every(person => person.personCandidates.length === 0)).toBe(true);
    expect(() => applyManualProductionImport(base(), result)).toThrow('1º Turno');
  });
  it('uses the work cell to distinguish two people with the same first name', () => {
    const other = { ...people[0], employee_id: 'other', operator_id: 'op-other', name: 'Osmani Outra Pessoa', cell_name: 'Embalagem', cells: ['Embalagem'] };
    const result = resolveManualImportPeople(source(), { people: [...people, other], cells });
    expect(result.absences[0]).toMatchObject({ employee_id: 'other', personMatch: 'matched' });
  });
  it('requires a choice for ambiguous names and verifies a chosen identity again', () => {
    const other = { ...people[0], employee_id: 'other', operator_id: 'op-other', name: 'Osmani Outra Pessoa' };
    let result = resolveManualImportPeople(source(), { people: [...people, other], cells });
    expect(result.absences[0].personMatch).toBe('ambiguous');
    expect(manualImportPeopleIssue(result)).toContain('mais de um');
    expect(() => applyManualProductionImport(base(), result)).toThrow('Escolha');
    result.absences[0] = chooseManualImportPerson(result.absences[0], result.absences[0].personCandidates.find(person => person.employee_id === 'other'));
    result = resolveManualImportPeople(result, { people: [...people, other], cells });
    expect(result.absences[0]).toMatchObject({ employee_id: 'other', operator_id: 'op-other', personMatch: 'matched' });
    expect(manualImportPeopleIssue(result)).toBe('');
  });
  it('does not replace an identity that disappeared from the authorized roster', () => {
    const old = resolveManualImportPeople(source(), { people, cells });
    const result = resolveManualImportPeople(old, { cells, people: [{ ...people[0], employee_id: 'replacement', operator_id: 'op-new' }, people[1]] });
    expect(result.absences[0].personMatch).toBe('missing');
    expect(() => applyManualProductionImport(base(), result)).toThrow('cadastro');
  });
  it('matches complete names before shorter prefixes and preserves names with accents', () => {
    const item = { ...source(), absences: [{ ...source().absences[0], name: 'JOSÉ DA SILVA' }] };
    const result = resolveManualImportPeople(item, { cells, people: [{ ...people[0], name: 'José da Silva' }, { ...people[1], name: 'José da Silva Filho' }] });
    expect(result.absences[0]).toMatchObject({ employee_id: 'osmani', name: 'José da Silva', personMatch: 'matched' });
  });
  it('does not duplicate an old unlinked first-name absence on the same shift', () => {
    const stored = applyManualProductionImport(base(), source());
    const resolved = resolveManualImportPeople(source(), { people, cells });
    expect(missingManualProductionImport(stored, resolved).registered).toBe(0);
  });
});
