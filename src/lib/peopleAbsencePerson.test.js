import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { absencePeople, matchPeople, personDetails } from './peopleAbsencePerson';

const allocation = (id, shift, valid_from, valid_until = null) => ({ id, employee_id: 'a', employment_id: 'va', cell_id: 'c', cell_name: 'Embalagem', shift, valid_from, valid_until });
const data = { cells: [{ id: 'c', name: 'Embalagem' }], employees: [{ id: 'a', name: 'Ana Exemplo', corporate_id: '101', active: true }], employments: [{ id: 'va', employee_id: 'a', status: 'active' }], schedules: [] };

describe('pessoas que podem ser lançadas', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-28T15:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('mostra só o turno em vigor de quem já trocou de turno', () => {
    const [ana] = absencePeople({ ...data, allocations: [allocation('1', '1º Turno', '2026-01-01', '2026-11-30'), allocation('2', '2º Turno', '2026-12-01')] });
    expect(personDetails(ana)).toBe('Matrícula 101 · Embalagem · 2º Turno');
  });
  it('mantém os dois turnos quando as duas alocações estão em vigor', () => {
    const [ana] = absencePeople({ ...data, allocations: [allocation('1', '1º Turno', '2026-01-01'), allocation('2', '2º Turno', '2026-12-01')] });
    expect(personDetails(ana)).toBe('Matrícula 101 · Embalagem · 1º Turno, 2º Turno');
  });
  it('procura por pedaços do nome, sem acento, e pela matrícula', () => {
    const rows = [{ name: 'José da Silva', corporate_id: '4180' }, { name: 'Ana Exemplo', corporate_id: '101' }];
    expect(matchPeople(rows, 'silva jose')).toEqual([rows[0]]);
    expect(matchPeople(rows, '101')).toEqual([rows[1]]);
  });
});
