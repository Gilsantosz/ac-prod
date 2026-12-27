import { peopleCommandRequest } from "./peopleCommandTransport";
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { peopleErrorMessage } from './peopleWorkspaceService';

export async function savePeopleBulk({ entity, records, approve = false, requestId, client = supabase }) {
  const scope = getWorkspaceContext();
  if (!scope?.id) throw workspaceError();
  const { data, error } = await peopleCommandRequest(client, 'save_people_bulk_v1', { p_request_id: requestId, p_entity: entity, p_records: records, p_approve: approve });
  const current = getWorkspaceContext();
  if (scope.id !== current?.id || scope.accountId !== current?.accountId || scope.generation !== current?.generation) throw workspaceError();
  if (error) throw Object.assign(new Error(peopleErrorMessage(error)), { code: error.code, cause: error });
  const identity = entity === 'vacation' ? 'employee_id' : 'employment_id';
  const expected = new Set(records.map(row => row[identity]));
  if (data?.request_id !== requestId || data?.sector_id !== scope.id || data?.entity !== entity ||
      !Array.isArray(data.records) || data.records.length !== records.length ||
      new Set(data.records.map(row => row.id)).size !== records.length ||
      new Set(data.records.map(row => row[identity])).size !== expected.size ||
      data.records.some(row => !row.id || !expected.has(row[identity])))
    throw new Error('O servidor não confirmou todos os cadastros. Tente novamente para conferir o mesmo envio.');
  return data;
}
