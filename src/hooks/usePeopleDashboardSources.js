import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import {
  canReadPeopleDashboardPcp, fetchPeopleDashboardPcp, fetchPeopleDashboardProduction,
  peopleDashboardAuthorizationKey, peopleDashboardSourceState,
} from '@/lib/peopleDashboardSources';

/** Mounted by the six-card people dashboard only. A slow/denied PCP does not
 * delay the production comparison, and no query from another screen is added. */
export function usePeopleDashboardSources({ from, to, enabled = true } = {}) {
  const { user } = useAuth();
  const userRef = useRef(user);
  userRef.current = user;
  const scope = getWorkspaceContext();
  const active = enabled && !!scope?.id && scope.active && !!user?.id
    && user.active !== false && scope.accountId === user.id && !!from && !!to;
  const key = [scope?.accountId, scope?.id, scope?.generation, user?.id,
    peopleDashboardAuthorizationKey(user), from, to];
  const shared = {
    enabled: active, staleTime: 30000, gcTime: 0, retry: false,
    refetchInterval: active ? 60000 : false, refetchIntervalInBackground: false,
    refetchOnWindowFocus: true, refetchOnReconnect: true,
  };
  const productionQuery = useQuery({
    ...shared, queryKey: ['people-dashboard-sources', 'production', ...key],
    queryFn: ({ signal }) => fetchPeopleDashboardProduction({
      from, to, signal, user, getUser: () => userRef.current,
    }),
  });
  const pcpQuery = useQuery({
    ...shared, queryKey: ['people-dashboard-sources', 'pcp', ...key],
    queryFn: ({ signal }) => fetchPeopleDashboardPcp({
      from, to, signal, user, getUser: () => userRef.current,
    }),
    enabled: active && canReadPeopleDashboardPcp(user),
  });
  const state = (query, pcp = false) => {
    const problem = !active
      ? { code: 'SOURCE_INACTIVE', message: 'Selecione e confirme o setor e o período para consultar.' }
      : pcp && !canReadPeopleDashboardPcp(user)
        ? { code: 'PCP_PERMISSION_REQUIRED', message: 'O perfil não possui acesso ao PCP.' }
        : query.isError
          ? { code: 'SOURCE_UNAVAILABLE', message: 'A consulta não confirmou esta fonte. Atualize para tentar novamente.' }
          : null;
    if (problem) return peopleDashboardSourceState(pcp && active && !canReadPeopleDashboardPcp(user)
      ? 'forbidden' : 'unavailable', { from, to, scope, issue: problem });
    if (query.data) return query.data;
    return peopleDashboardSourceState('loading', { from, to, scope });
  };
  const production = state(productionQuery);
  const pcp = state(pcpQuery, true);
  const sources = { production, comparison: production, pcp };
  return {
    data: sources, sources, production, comparison: production, pcp,
    isLoading: production.state === 'loading' || pcp.state === 'loading',
    isFetching: productionQuery.isFetching || pcpQuery.isFetching,
    error: productionQuery.error || pcpQuery.error || null,
    refetch: () => Promise.all([
      ...(active ? [productionQuery.refetch()] : []),
      ...(active && canReadPeopleDashboardPcp(user) ? [pcpQuery.refetch()] : []),
    ]),
  };
}
