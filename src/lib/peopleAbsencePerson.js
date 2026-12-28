// Quem pode ser lançado em Ausências: a equipe do usuário, os outros cadastrados do setor (administrador)
// e quem não tem cadastro nenhum, só com o nome. As consultas e a gravação ficam em peopleAbsenceAnyoneService.
import { createRegisteredPeopleTeamReader } from './peopleRegisteredTeam';
import { planningShiftLabel } from './peopleAllocationPlanning';

export const UNLISTED_PERSON_SOURCE = 'absence_entry';
const ENDED = ['terminated', 'cancelled'];
export const personKey = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
const known = value => (value && value !== 'A definir' ? value : '');
const RANK = { active: 0, pending: 1, inactive: 2 };

/** Pessoas ativas da equipe, uma linha por pessoa (com o vínculo em vigor, quando há), com célula e turno do cadastro. */
export function absencePeople(data = {}, selectedEmploymentId = '') {
  // Só a alocação em vigor hoje: sem a data, quem já trocou de turno aparecia com os dois.
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const placement = new Map(createRegisteredPeopleTeamReader(data)({ from: today, to: today }).map(row => [row.id, row]));
  const people = new Map((data.employees || []).map(person => [person.id, person]));
  const byPerson = new Map();
  for (const employment of data.employments || []) {
    if (employment.id !== selectedEmploymentId && ENDED.includes(employment.status)) continue;
    const person = people.get(employment.employee_id);
    if (employment.id !== selectedEmploymentId && person?.active === false) continue;
    const previous = byPerson.get(employment.employee_id);
    const better = !previous || employment.id === selectedEmploymentId ||
      previous.employment_id !== selectedEmploymentId && (RANK[employment.status] ?? 3) < (RANK[previous.status] ?? 3);
    if (!better) continue;
    const place = placement.get(employment.employee_id);
    byPerson.set(employment.employee_id, {
      employment_id: employment.id, status: employment.status, employee_id: employment.employee_id,
      name: person?.name || 'Colaborador indisponível', corporate_id: person?.corporate_id || '',
      cell_name: known(place?.cell_name), shift: known(place?.shift),
      unlisted: person?.source === UNLISTED_PERSON_SOURCE && !person.operator_id,
    });
  }
  // Cadastro ativo ainda sem vínculo também entra: o banco cria o vínculo de referência ao salvar.
  const linked = new Set((data.employments || []).map(row => row.employee_id));
  for (const person of people.values()) if (person.active !== false && !linked.has(person.id)) {
    const place = placement.get(person.id);
    byPerson.set(person.id, { employment_id: '', employee_id: person.id, name: person.name, corporate_id: person.corporate_id || '',
      cell_name: known(place?.cell_name), shift: known(place?.shift), unlisted: person.source === UNLISTED_PERSON_SOURCE && !person.operator_id });
  }
  return [...byPerson.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Todas as palavras digitadas precisam aparecer no nome; números procuram na matrícula. */
export function matchPeople(rows, query) {
  const words = personKey(query).split(' ').filter(Boolean);
  if (!words.length) return rows;
  return rows.filter(row => {
    const text = `${personKey(row.name)} ${row.corporate_id || ''}`;
    return words.every(word => text.includes(word));
  });
}

export const personDetails = row => [row.corporate_id && `Matrícula ${row.corporate_id}`, row.cell_name, row.shift && planningShiftLabel(row.shift)].filter(Boolean).join(' · ');
