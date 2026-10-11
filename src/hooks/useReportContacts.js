import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import { fetchReportGroupMembers } from '@/lib/reportAudience';

export function useReportContacts({enabled=true}={}) {
  const {user}=useAuth(), context=getWorkspaceContext();
  return useQuery({queryKey:['telegramReports',context?.id,user?.id,user?.permission_version],
    queryFn:()=>telegramReportAction({action:'state'}),enabled:Boolean(enabled && context?.id && user?.id),staleTime:10000,retry:false});
}
export function useReportGroupMembers(groups=[]) {
  const {user}=useAuth(), context=getWorkspaceContext();
  const ids=groups.map(g=>g.id).sort();
  return useQuery({queryKey:['reportGroupMembers',context?.id,user?.id,user?.permission_version,ids],
    queryFn:()=>fetchReportGroupMembers(ids),enabled:Boolean(context?.id && ids.length),retry:false});
}
