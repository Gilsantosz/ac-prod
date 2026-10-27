import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { peopleErrorMessage } from './peopleWorkspaceService';

export async function savePeopleControlVacation({ payload, expectedRevision = null, requestId }) {
  const scope = getWorkspaceContext();
  if (!scope?.id) throw workspaceError();
  const { data, error } = await supabase.rpc('save_people_control_vacation_v1', { p_payload: payload, p_expected_revision: expectedRevision, p_request_id: requestId });
  const current = getWorkspaceContext();
  if (scope.id !== current?.id || scope.accountId !== current?.accountId || scope.generation !== current?.generation) throw workspaceError();
  if (error) throw new Error(peopleErrorMessage(error));
  if (!data?.record?.id) throw new Error('O servidor não confirmou o registro de férias.');
  return data;
}

export async function saveEmployeeSupervisor({ employeeId, supervisorId, expectedRevision = 0, requestId }) {
  const scope = getWorkspaceContext();
  if (!scope?.id) throw workspaceError();
  const { data, error } = await supabase.rpc('set_employee_supervisor_v1', { p_request_id: requestId, p_employee_id: employeeId, p_supervisor_id: supervisorId, p_expected_revision: expectedRevision });
  const current = getWorkspaceContext();
  if (scope.id !== current?.id || scope.accountId !== current?.accountId || scope.generation !== current?.generation) throw workspaceError();
  if (error) throw new Error(peopleErrorMessage(error));
  if (data?.sector_id !== scope.id || data.record?.employee_id !== employeeId || data.record.supervisor_id !== supervisorId) throw new Error('O servidor não confirmou o vínculo do supervisor. Atualize a equipe.');
  return data;
}

