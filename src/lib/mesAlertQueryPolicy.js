// A failed database read waits for an explicit retry instead of multiplying
// timeouts via polling, focus, reconnect and the global realtime watchdog.
export const MES_ALERT_QUERY_OPTIONS = {
  staleTime: 30_000,
  retry: false,
  retryOnMount: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchIntervalInBackground: false,
  refetchInterval: query => query.state.status === 'error' ? false : 30_000,
  meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 30_000 },
};
