import { filterProductionOrigin } from '@/lib/productionOrigin';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { fetchProductionEntriesRange } from '@/lib/dailySummaryData';
import { fetchGoalProgressContext } from '@/lib/goalProgress';

export function useGoalProgressData(from, to, { annual = false, enabled: enabledOverride = true, origin = 'all' } = {}) {
  const { user } = useAuth();
  const enabled = enabledOverride && Boolean(user?.id) && user?.active !== false && Boolean(from && to);
  const scope = [getWorkspaceContext()?.id, user?.id, user?.permission_version, user?.role];
  const shared = { enabled, staleTime: 10_000, refetchOnMount: 'always', refetchOnReconnect: 'always', refetchOnWindowFocus: 'always',
    refetchIntervalInBackground: false, retry: 1 };
  const production = useQuery({ ...shared,
    queryKey: ['production', 'goal-progress', ...scope, from, to, origin],
    queryFn: ({ signal }) => fetchProductionEntriesRange(from, to, { signal, origin }),
    refetchInterval: annual ? false : 30_000,
  });
  // Prefix is already invalidated by the registry's mutation AND the global
  // postgres_changes subscription. No new per-reading request/subscription.
  const planning = useQuery({ ...shared,
    queryKey: ['productionDailyGoals', 'goal-progress', ...scope, from, to],
    queryFn: ({ signal }) => fetchGoalProgressContext(from, to, signal),
    refetchInterval: 30_000,
  });
  const error = production.error || planning.error;
  const status = !enabled || error ? 'unavailable' : production.isPending || planning.isPending ? 'loading' : 'ready';
  return { entries: enabled && !error ? filterProductionOrigin(production.data || [], origin) : [],
    context: enabled && !planning.isError ? planning.data || {} : {},
    error, status, isFetching: production.isFetching || planning.isFetching,
    updatedAt: Math.min(production.dataUpdatedAt || 0, planning.dataUpdatedAt || 0),
    refresh: () => Promise.all([production.refetch({ throwOnError: true }), planning.refetch({ throwOnError: true })]),
  };
}
