// Ausência por banco de horas no formulário: de quem é o saldo e qual jornada vale para sugerir as horas.
import { absencePeople } from '@/lib/peopleAbsencePerson';
import { shiftWindows } from '@/lib/shiftClock';
import { timeBankHours } from '@/lib/timecard/timeBank';
import { localInstantInput } from './peoplePresentation';

/** Pessoa escolhida no formulário: a da equipe, a de outra equipe ou a digitada (sem id). */
export function timeBankPerson(form, data = {}) {
  if (form.person) return { id: form.person.employee_id || '', name: form.person.name, corporate_id: form.person.corporate_id, shift: form.person.shift || '' };
  if (!form.employment_id) return null;
  const row = absencePeople(data, form.employment_id).find(item => item.employment_id === form.employment_id);
  return row ? { id: row.employee_id, name: row.name, corporate_id: row.corporate_id, shift: row.shift } : null;
}

const localPause = (row, starts, ends) => {
  const pauses = (row.break_intervals || []).map(item => ({ from: localInstantInput(item.starts_at ?? item.start), to: localInstantInput(item.ends_at ?? item.end) }));
  if (pauses.length || !(Number(row.break_minutes) > 0)) return pauses;
  // Só a duração da pausa: ela entra no meio da jornada.
  const from = Date.parse(row.starts_at) + (Date.parse(row.ends_at) - Date.parse(row.starts_at) - row.break_minutes * 60000) / 2;
  return starts && ends ? [{ from: localInstantInput(new Date(from).toISOString()), to: localInstantInput(new Date(from + row.break_minutes * 60000).toISOString()) }] : [];
};

/** Turno e jornadas da pessoa no período, em horário de Brasília. */
export function timeBankContext(form, data = {}, person = timeBankPerson(form, data)) {
  const schedules = person?.id ? (data.schedules || []).filter(row => row.employee_id === person.id && row.starts_at && row.ends_at).map(row => {
    const starts_at = localInstantInput(row.starts_at), ends_at = localInstantInput(row.ends_at);
    return { starts_at, ends_at, breaks: localPause(row, starts_at, ends_at) };
  }) : [];
  return { shift: person?.shift || '', schedules, windows: shiftWindows() };
}

/** Horas a abater do formulário (digitadas ou sugeridas), com o motivo quando não dá para salvar. */
export const formTimeBank = (form, data) => timeBankHours(form, timeBankContext(form, data));
