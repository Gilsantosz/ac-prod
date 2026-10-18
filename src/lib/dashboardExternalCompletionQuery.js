// This audit projection is more expensive than live collection counters.
// Ordinary scans must not restart it; explicit mutations/manual refresh bypass
// this budget, while shared recovery bounds the age of cross-client changes.
export const DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT = 'dashboard-external-completion';
export const DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS = 60_000;

export function dashboardExternalCompletionRefreshOptions({ annualMode = false } = {}) {
  return {
    staleTime: DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS,
    retry: false,
    retryOnMount: false,
    refetchOnMount: query => !query.state.error,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchInterval: query => annualMode || query.state.error ? false : DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS },
  };
}
