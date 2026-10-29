import { loadPcpImageHistory } from '@/lib/pcpImageHistory';

export const PCP_IMAGE_HISTORY_QUERY_ROOT = 'pcp-history-images';
export const PCP_IMAGE_HISTORY_FRESHNESS_MS = 60_000;
export const PCP_IMAGE_HISTORY_REQUEST_MS = 8_000;

async function loadWithinBudget(ids, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('A consulta de imagens excedeu o tempo de espera.', 'TimeoutError')), PCP_IMAGE_HISTORY_REQUEST_MS);
  try {
    return await loadPcpImageHistory(ids, controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export function pcpImageHistoryQueryOptions({ active, user, context, batches }) {
  const batchIdentity = batches.map(batch => [batch.id, batch.status, batch.total_parts || 0])
    .sort(([left], [right]) => left.localeCompare(right));
  return {
    queryKey: [PCP_IMAGE_HISTORY_QUERY_ROOT, context?.id, user?.id, user?.permission_version, context?.generation, batchIdentity],
    queryFn: ({ signal }) => loadWithinBudget(batchIdentity.map(([id]) => id), signal),
    enabled: Boolean(active && user?.id && user.active !== false && context?.id && batches.length
      && (!context.accountId || context.accountId === user.id)),
    staleTime: PCP_IMAGE_HISTORY_FRESHNESS_MS,
    retry: false,
    retryOnMount: false,
    refetchOnMount: query => !query.state.error,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Missing files remain pending until an upload or explicit refresh changes them.
    refetchInterval: false,
    meta: { manualRecoveryOnError: true },
  };
}

// Capture the workspace's client at upload start; it survives navigation within that workspace.
export function notifyPcpImagesSaved({ accountId, sectorId, generation, batchId }, client) {
  if (!client || !accountId || !sectorId || generation == null || !batchId) return Promise.resolve();
  return client.invalidateQueries({
    predicate: query => {
      const key = query.queryKey;
      return (key[0] === PCP_IMAGE_HISTORY_QUERY_ROOT && key[1] === sectorId && key[2] === accountId
        && key[4] === generation && key[5]?.some(([id]) => id === batchId))
        || (key[0] === 'consultation-piece-drawing' && key[1] === accountId && key[2] === sectorId
          && key[3] === generation && key[5] === batchId);
    },
    refetchType: 'active',
  });
}

