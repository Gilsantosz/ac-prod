// Consulta do setor inteiro e gravação da ausência de quem não está na lista (carregado sob demanda).
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { peopleCommandRequest } from './peopleCommandTransport';
import { peopleErrorMessage } from './peopleWorkspaceService';

/** Cadastrados ativos do setor inteiro. Só administradores consultam (get_people_team_directory_v1). */
export async function fetchSectorPeople({ client = supabase } = {}) {
  const scope = getWorkspaceContext();
  if (!scope?.id) throw workspaceError();
  const { data, error } = await client.rpc('get_people_team_directory_v1');
  if (error) throw error;
  if (data?.sector_id !== scope.id || getWorkspaceContext()?.id !== scope.id) throw workspaceError();
  return (data.employees || []).map(row => ({ employee_id: row.id, name: row.name, corporate_id: row.registration || '', cell_name: row.cell_name || '', shift: row.shift || '' }));
}

/** Pessoa, vínculo e ausência numa transação só; o reenvio com o mesmo identificador devolve o mesmo registro. */
export async function saveAbsenceForAnyone({ person, absence, requestId, client = supabase }) {
  const scope = getWorkspaceContext();
  if (!scope?.id) throw workspaceError();
  const body = person.employee_id ? { employee_id: person.employee_id } : {
    name: person.name, corporate_id: String(person.corporate_id || '').trim() || null, cell_id: person.cell_id || null, shift: person.shift || null,
  };
  const { data, error } = await peopleCommandRequest(client, 'register_absence_anyone_v1', { p_request_id: requestId, p_person: body, p_absence: absence });
  const current = getWorkspaceContext();
  if (scope.id !== current?.id || scope.accountId !== current?.accountId || scope.generation !== current?.generation) throw workspaceError();
  if (error) throw Object.assign(new Error(peopleErrorMessage(error)), { code: error.code, cause: error });
  if (!data?.record?.id || !data?.person?.id) throw new Error('O servidor não confirmou o salvamento. Tente de novo: o mesmo envio não duplica o registro.');
  return data;
}
