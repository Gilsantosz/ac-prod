import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { fetchMesAlertConfiguration } from '@/lib/mesAlertConfiguration';

export function useMesAlertConfiguration(enabled = true) {
  const scope = getWorkspaceContext();
  return useQuery({
    queryKey: [
      'mes-alert-configuration',
      scope?.accountId,
      scope?.id,
      scope?.generation,
    ],
    enabled: enabled && !!scope?.id,
    queryFn: () => fetchMesAlertConfiguration(supabase),
    staleTime: 30000,
  });
}
