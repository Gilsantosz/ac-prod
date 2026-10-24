// This audit projection is more expensive than live collection counters.
// Ordinary scans must not restart it; explicit mutations/manual refresh bypass
// this budget, while shared recovery bounds the age of cross-client changes.
export const DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT = 'dashboard-external-completion';
export const DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS = 60_000;

// Day cards must not wait for the monthly audit ledger. Historical data ends
// before the selected day, so merging the two responses cannot double count it.
export function dashboardExternalCompletionRanges(period, historyRange) {
  const active = { from: period.from, to: period.to };
  if (!period.valid || period.mode !== 'day' || historyRange.startDate >= period.from) return { active, history: null };
  const previous = new Date(`${period.from}T12:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return { active, history: { from: historyRange.startDate, to: previous.toISOString().slice(0, 10) } };
}

export function dashboardExternalCompletionRefreshOptions({ annualMode = false } = {}) {
  return {
    staleTime: DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS,
    retry: false,
    retryOnMount: false,
    refetchOnMount: query => !query.state.error,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchInterval: false,
    meta: { revisionTracked:true, manualRecoveryOnError: true, minRefreshIntervalMs: DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS, recoveryStaleTimeMs: annualMode ? 15 * 60_000 : DASHBOARD_EXTERNAL_COMPLETION_FRESHNESS_MS },
  };
}

