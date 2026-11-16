import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { whatsappReportAction } from '@/lib/whatsappReports';

export function useWhatsAppReports({ enabled = true } = {}) {
  const { user } = useAuth();
  const context = getWorkspaceContext();
  return useQuery({
    queryKey: ['whatsappReports', context?.id, user?.id, user?.permission_version],
    queryFn: () => whatsappReportAction('state'),
    enabled: Boolean(enabled && context?.id && user?.id),
    retry: false,
    refetchInterval: query => ['waiting_for_qr', 'connecting', 'recovering'].includes(query.state.data?.state) ? 3000 : 15000,
    refetchIntervalInBackground: false,
  });
}
