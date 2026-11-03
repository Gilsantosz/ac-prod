import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { peopleQueryActive, peopleQueryKey } from '@/lib/peopleWorkspaceService';

export function usePeopleCapacityResources({ enabled = true, from, to, user } = {}) {
  const scope = getWorkspaceContext();
  const latest = useRef(user); latest.current = user;
  const active = peopleQueryActive(enabled, scope, user) && !!from && !!to;
  const query = useQuery({ queryKey: peopleQueryKey('people-resources', scope, user, from, to), enabled: active,
    queryFn: async ({ signal }) => {
      const { fetchPeopleCapacityResources } = await import('@/lib/peopleDashboardSources');
      return fetchPeopleCapacityResources({ from, to, user, getUser: () => latest.current, signal });
    },
    staleTime: 60000, gcTime: 600000, retry: false, refetchOnWindowFocus: true });
  const data = active && !query.isError && query.data?.sector_id === scope?.id && query.data.from === from && query.data.to === to ? query.data : null;
  return { ...query, data, rows: data?.state === 'ready' ? data.rows : [], isLoading: active && query.isLoading };
}
