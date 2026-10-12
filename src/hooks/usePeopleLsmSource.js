import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export async function fetchPeopleLsmSource({ archive = false, signal, client = supabase } = {}) {
  const captured = getWorkspaceContext();
  if (!captured?.id) throw workspaceError();
  const query = client.rpc('get_hr_lsm_source_v1', { p_archive: archive });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  const current = getWorkspaceContext();
  if (current?.id !== captured.id || current?.generation !== captured.generation || current?.accountId !== captured.accountId) throw workspaceError();
  if (error) throw error;
  if (!data || data.sector_id !== captured.id) throw workspaceError();
  return data;
}
export function usePeopleLsmSource(enabled) {
  const { user } = useAuth(); const scope = getWorkspaceContext();
  return useQuery({ queryKey: ['people-lsm-source', scope?.accountId, scope?.id, scope?.generation, user?.id, user?.permission_version],
    queryFn: ({ signal }) => fetchPeopleLsmSource({ signal }), enabled: !!enabled && !!user?.id && !!scope?.id,
    staleTime: 60000, gcTime: 0, retry: 1 });
}
export async function excludeLsmIntention({source,key,requestId,client=supabase}) {
  const captured=getWorkspaceContext();
  if (!captured?.id || source.sector_id!==captured.id) throw workspaceError();
  const {data,error}=await client.rpc('exclude_hr_lsm_intention_v1',{p_request_id:requestId,p_workbook_id:source.id,p_intention_key:key,p_expected_revision:source.revision});
  const current=getWorkspaceContext();
  if (current?.id!==captured.id || current?.generation!==captured.generation || current?.accountId!==captured.accountId) throw workspaceError();
  if(error) throw error;
  if(!data || data.sector_id!==captured.id) throw workspaceError(); return data;
}
