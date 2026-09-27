import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getSectors, getSectorAccessStatus } from '@/lib/sectorService';

export function useSectors() {
  const { user } = useAuth();
  const enabled = Boolean(user?.id && user?.active !== false);
  const query = useQuery({
    queryKey: ['sectors', user?.id || null],
    queryFn: async () => {
      const accessStatus = await getSectorAccessStatus();
      const sectors = await getSectors();
      return { accessStatus, sectors };
    },
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
  });
  return {
    // React Query retains the last success on a failed refresh. Authorization
    // must not: remove that scope from the render on any validation error.
    sectors: enabled && !query.error ? query.data?.sectors || [] : [],
    isLoading: enabled && query.isPending,
    error: query.error,
    refetch: query.refetch,
    isAdmin: enabled && !query.error && query.data?.accessStatus?.can_manage === true,
    accessStatus: enabled && !query.error ? query.data?.accessStatus : undefined,
    accessEnforced: enabled && !query.error ? query.data?.accessStatus?.enforced : undefined,
  };
}
