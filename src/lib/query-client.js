import { QueryClient } from '@tanstack/react-query';
import { QUERY_CLIENT_DEFAULT_OPTIONS } from '@/lib/queryDefaults';

export { QUERY_CLIENT_DEFAULT_OPTIONS, QUERY_STALE_TIME_MS, QUERY_GC_TIME_MS } from '@/lib/queryDefaults';

export const createAppQueryClient = () => new QueryClient({ defaultOptions: QUERY_CLIENT_DEFAULT_OPTIONS });

export const queryClientInstance = createAppQueryClient();
