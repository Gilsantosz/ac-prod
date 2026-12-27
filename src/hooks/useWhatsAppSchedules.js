import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { whatsappScheduleAction } from '@/lib/whatsappSchedules';

export function useWhatsAppSchedules({ enabled = true } = {}) {
  const { user } = useAuth();
  const context = getWorkspaceContext();
  const scopeKey = `${context?.id}:${context?.generation}:${user?.id}:${user?.permission_version}`;
  const query = useQuery({
    queryKey: ['whatsappSchedules', context?.id, user?.id, user?.permission_version, context?.generation],
    queryFn: () => whatsappScheduleAction('state'),
    enabled: Boolean(enabled && context?.id && user?.id), retry: false,
    refetchInterval: 30000, refetchIntervalInBackground: false,
  });
  return { ...query, scopeKey };
}
