import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { canUserViewRoute } from '@/config/appRoutes';
import { supabase } from '@/lib/supabaseClient';
import { runOperationalAlertDiagnostics } from '@/lib/operationalAlertService';

export const ALERT_DIAGNOSTIC_INTERVAL = 300_000;
const CLAIM_INTERVAL_SECONDS = Math.floor(ALERT_DIAGNOSTIC_INTERVAL / 1000) - 60;

async function claimAlertDiagnostic() {
  try {
    const { data, error } = await supabase.rpc('claim_mes_alert_diagnostic_v1', { p_min_interval_seconds: CLAIM_INTERVAL_SECONDS });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

// All bell/central/dashboard mounts share one diagnostic per authorized scope.
export function useOperationalAlertDiagnostics({ enabled = true } = {}) {
  const { user } = useAuth();
  const { context } = useSectorWorkspace() || {};
  const client = useQueryClient();
  const scope = [user?.id, user?.permission_version, context?.id, context?.generation];
  const permitted = enabled && Boolean(user?.id && context) && user.active !== false && canUserViewRoute(user, '/alertas-mes');
  const access = useQuery({
    queryKey: ['mes-alert-diagnostic-access', ...scope],
    enabled: permitted,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('current_profile_has_global_cell_access');
      if (error) throw error;
      return data === true;
    },
    staleTime: ALERT_DIAGNOSTIC_INTERVAL,
    retry: false,
  });
  const diagnostic = useQuery({
    queryKey: ['mes-alert-diagnostic', ...scope],
    enabled: permitted && access.data === true,
    queryFn: async () => {
      // Um diagnóstico por setor a cada intervalo: as outras abas/TVs só leem os
      // alertas já gravados. Sem a reserva (versão antiga do banco), roda como antes.
      if (!(await claimAlertDiagnostic())) return { success: true, skipped: true };
      const result = await runOperationalAlertDiagnostics();
      if (!result.success) throw new Error(result.error || 'Não foi possível diagnosticar os alertas.');
      for (const key of ['all-alerts-list', 'unresolved-alerts-list', 'mes-hub-kpis', 'alert-action-history']) {
        void client.invalidateQueries({ queryKey: [key] });
      }
      return result;
    },
    staleTime: ALERT_DIAGNOSTIC_INTERVAL,
    refetchInterval: ALERT_DIAGNOSTIC_INTERVAL,
    refetchIntervalInBackground: false,
    refetchOnReconnect: 'always',
    retry: false,
  });
  return { ...diagnostic, canDiagnose: permitted && access.data === true, accessPending: permitted && access.isPending,
    error: access.error || diagnostic.error };
}
